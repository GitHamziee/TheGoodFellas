import { Lead } from './models/lead.model';
import { US_STATE_OPTIONS } from './lead-options';

const STATE_KEYWORDS = new Map(US_STATE_OPTIONS.map((o) => [o.value, o.keywords]));
/** Lower-cased full name or postal code → full name. */
const STATE_BY_ALIAS = new Map(
  US_STATE_OPTIONS.flatMap((o) => [
    [o.value.toLowerCase(), o.value],
    [o.keywords.toLowerCase(), o.value],
  ]),
);

/** Sheet imports store a state as its code ("TX"), forms as its name ("Texas") — both group
 *  under the full name. Anything unrecognised is kept as typed. */
export const stateKey = (state: string | null | undefined): string => {
  const raw = state?.trim() ?? '';
  return STATE_BY_ALIAS.get(raw.toLowerCase()) ?? raw;
};

/** '' = every state, otherwise a state's full name (see stateKey). */
export const matchesState = (lead: Lead, state: string): boolean => !state || stateKey(lead.state) === state;

/** "All states" + only the states that appear on the given leads, so a pick never lands on an empty list. */
export function stateFilterOptions(leads: Lead[]) {
  const present = new Set<string>();
  for (const l of leads) {
    const key = stateKey(l.state);
    if (key) present.add(key);
  }
  return [
    { value: '', label: 'All states' },
    ...[...present]
      .sort((a, b) => a.localeCompare(b))
      .map((s) => ({ value: s, label: s, keywords: STATE_KEYWORDS.get(s) })),
  ];
}

/** Buyer filter value for leads with no suggested buyer. */
export const NO_BUYER = '-';

/** '' = every buyer, NO_BUYER = no suggested buyer, otherwise the buyer's id. */
export const matchesBuyer = (lead: Lead, buyer: string): boolean =>
  !buyer || (buyer === NO_BUYER ? !lead.suggestedClient : lead.suggestedClient?.id === buyer);

/** "All buyers" + only the suggested buyers on the given leads, plus "No buyer" when any lead has none. */
export function buyerFilterOptions(leads: Lead[]) {
  const present = new Map<string, string>();
  let anyUnset = false;
  for (const l of leads) {
    if (l.suggestedClient) present.set(l.suggestedClient.id, l.suggestedClient.name);
    else anyUnset = true;
  }
  return [
    { value: '', label: 'All buyers' },
    ...[...present].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label })),
    ...(anyUnset ? [{ value: NO_BUYER, label: 'No buyer' }] : []),
  ];
}
