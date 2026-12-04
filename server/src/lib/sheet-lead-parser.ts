/**
 * Reads one lead out of a Google Sheet cell. Each lead sits in a single cell of column A as
 * labeled lines ("Full Name: …\nPhone Number: …"); the output uses the same field names and
 * formats as the public retention intake form, so it goes straight into submitRetentionIntake.
 * Cells may also hold bare values in a fixed order (see POSITIONAL).
 * Server-side counterpart of client/src/app/core/lead-paste-parser.ts.
 */

const STATE_ABBREVIATIONS: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho',
  IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

const STATE_NAMES = new Map(Object.values(STATE_ABBREVIATIONS).map((n) => [n.toLowerCase(), n]));

/** Label (lower-cased, punctuation stripped) → field. "coverage" carries "amount / premium". */
const LABELS: Record<string, string> = {
  'full name': 'customerName',
  name: 'customerName',
  'phone number': 'phone',
  phone: 'phone',
  address: 'mailingAddress',
  state: 'state',
  dob: 'dob',
  'date of birth': 'dob',
  ssn: 'ssn',
  'carriers name': 'carrierName',
  'carrier name': 'carrierName',
  carrier: 'carrierName',
  coverage: 'coveragePair',
  'coverage premium': 'coveragePair',
  'coverage and premium': 'coveragePair',
  'coverage type': 'planType',
  beneficiary: 'beneficiaryName',
  'beneficiary name': 'beneficiaryName',
  'bank name': 'bankName',
  'account type': 'accountType',
  'routing number': 'routingNumber',
  'account number': 'accountNumber',
};

/** Line order of the unlabeled layouts. In the 9-line one the state is the last word of the
 * address; in the 11-line one coverage and premium are on separate lines. */
const POSITIONAL: Record<number, string[]> = {
  9: ['customerName', 'phone', 'mailingAddress', 'dob', 'ssn', 'carrierName', 'coveragePair', 'routingNumber', 'accountNumber'],
  10: ['customerName', 'phone', 'mailingAddress', 'dob', 'state', 'ssn', 'carrierName', 'coveragePair', 'routingNumber', 'accountNumber'],
  11: ['customerName', 'phone', 'mailingAddress', 'dob', 'state', 'ssn', 'carrierName', 'coverageAmount', 'monthlyPremiums', 'routingNumber', 'accountNumber'],
};

/** A lead with this problem is not imported at all. */
export const ROUTING_ERROR = "Routing number isn't 9 digits";

const EMPTY_VALUES = new Set(['', 'n/a', 'na', 'none', '-', '--', 'null']);

type Fields = Record<string, string | number>;

export interface SheetLeadResult {
  fields: Fields;
  warnings: string[];
}

export function parseSheetLead(cell: string): SheetLeadResult | null {
  const fields: Fields = {};
  const warnings: string[] = [];

  const lines = cell.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const labeled = lines.map((l) => /^([^:]{2,30}):\s*(.*)$/.exec(l));

  if (labeled.filter(Boolean).length >= Math.ceil(lines.length / 2)) {
    for (const m of labeled) {
      if (!m) continue;
      const key = LABELS[m[1].toLowerCase().replace(/[^a-z& ]/g, '').replace(/&/g, 'and').replace(/\s+/g, ' ').trim()];
      if (key) assign(fields, key, m[2], warnings);
    }
    // Some cells label every line except the name, which sits alone on the first one.
    if (!fields['customerName'] && lines.length > 1 && !lines[0].includes(':') && /^[\d.\s]*[A-Za-z][A-Za-z .,'-]*$/.test(lines[0])) {
      assign(fields, 'customerName', lines[0], warnings);
    }
  } else {
    assignPositional(fields, lines, warnings);
  }

  // Some rows fold the state into the end of the address instead of giving it its own line.
  if (!fields['state'] && typeof fields['mailingAddress'] === 'string') {
    const tail = /(?:^|\s)([A-Za-z]{2})\.?$/.exec(fields['mailingAddress']);
    if (tail) assign(fields, 'state', tail[1], []);
  }

  if (fields['routingNumber'] || fields['accountNumber'] || fields['bankName'] || fields['accountType']) {
    fields['paymentMethod'] = 'BANK_ACCOUNT';
  }

  if (Object.keys(fields).length === 0) return null;
  return { fields, warnings };
}

/** Unlabeled layouts. Often only the first line keeps its "Full Name:" label. */
function assignPositional(out: Fields, lines: string[], warnings: string[]): void {
  if (lines.length === 0) return;
  const values = [...lines];
  values[0] = values[0].replace(/^(full )?name\s*:\s*/i, '');

  // The date of birth is sometimes typed on the end of the address line ("12 Elm St, 1970-10-05").
  const joined = /^(.*?),\s*(\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{4})$/.exec(values[2] ?? '');
  if (joined) values.splice(2, 1, joined[1], joined[2]);

  // Phone and date of birth anchor the order: if either isn't where the layout expects it,
  // the lines are shifted, so keep only the name and let the sync report the row.
  const layout = POSITIONAL[values.length];
  if (!layout || !/^[\d\s()+.-]{9,}$/.test(values[1]) || toIsoDate(values[3]) === null) {
    assign(out, 'customerName', values[0], warnings);
    return;
  }
  layout.forEach((key, i) => assign(out, key, values[i], warnings));
}

function assign(out: Fields, key: string, rawValue: string, warnings: string[]): void {
  const value = rawValue.trim();
  if (EMPTY_VALUES.has(value.toLowerCase())) return;

  switch (key) {
    case 'customerName':
      out[key] = value.replace(/^\d+[.\s]+/, '').trim();
      break;
    case 'phone': {
      const digits = value.replace(/\D/g, '');
      if (digits.length === 9 || digits.length === 10) out[key] = digits;
      else warnings.push(`Phone has ${digits.length} digits — expected 10.`);
      break;
    }
    case 'state': {
      const name = STATE_ABBREVIATIONS[value.toUpperCase()] ?? STATE_NAMES.get(value.toLowerCase().replace(/^washington,? d\.?c\.?$/, 'district of columbia'));
      if (name) out[key] = name;
      else warnings.push(`State "${value}" wasn't recognised.`);
      break;
    }
    case 'dob': {
      const iso = toIsoDate(value);
      if (iso) out[key] = iso;
      else warnings.push(`Date of birth "${value}" wasn't recognised.`);
      break;
    }
    case 'ssn': {
      let digits = value.replace(/\D/g, '');
      if (digits.length === 8) digits = digits.padStart(9, '0'); // a sheet drops the leading zero
      if (digits.length === 9) out[key] = digits;
      else warnings.push("SSN isn't 9 digits — left blank.");
      break;
    }
    case 'routingNumber': {
      let digits = value.replace(/[^0-9]/g, '');
      if (digits.length === 8) digits = `0${digits}`; // a sheet drops the leading zero
      if (digits.length === 9) out[key] = digits;
      else warnings.push(ROUTING_ERROR);
      break;
    }
    case 'accountNumber':
      out[key] = value.replace(/\D/g, '').slice(0, 17);
      break;
    case 'planType': {
      const plan = value.toUpperCase().replace(/[^A-Z]/g, '');
      if (['LEVEL', 'GRADED', 'MODIFIED', 'GI'].includes(plan)) out[key] = plan;
      else warnings.push(`Coverage type "${value}" wasn't recognised.`);
      break;
    }
    case 'accountType': {
      const t = value.toUpperCase();
      if (t === 'CHECKING' || t === 'SAVINGS') out[key] = t;
      else warnings.push(`Account type "${value}" wasn't recognised.`);
      break;
    }
    case 'coveragePair': {
      const [amount, premium] = value.split('/');
      assign(out, 'coverageAmount', amount ?? '', warnings);
      assign(out, 'monthlyPremiums', premium ?? '', warnings);
      break;
    }
    case 'coverageAmount':
    case 'monthlyPremiums': {
      let n = parseFloat(value.replace(/[^0-9.]/g, ''));
      if (/k\s*$/i.test(value)) n *= 1000; // "20k"
      if (Number.isNaN(n)) warnings.push(`Amount "${value}" wasn't a number.`);
      else out[key] = Math.round(n); // money is whole dollars in this app
      break;
    }
    default:
      out[key] = value;
  }
}

/** m/d/yyyy, yyyy-mm-dd, yyyy.mm.dd, yyyy/mm/dd → yyyy-mm-dd, or null if not a real date. */
function toIsoDate(value: string): string | null {
  let y: number, m: number, d: number;
  let match = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(value);
  if (match) [y, m, d] = [+match[1], +match[2], +match[3]];
  else if ((match = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/.exec(value))) [m, d, y] = [+match[1], +match[2], +match[3]];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
