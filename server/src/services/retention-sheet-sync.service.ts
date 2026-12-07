import { createHash } from "crypto";
import prisma from "../lib/prisma";
import { env } from "../lib/env";
import { readSheetColumn } from "../lib/google-sheets";
import { parseSheetLead, ROUTING_ERROR } from "../lib/sheet-lead-parser";
import { extractPhones } from "../lib/confirmed-sales";
import { emitDataChanged } from "../realtime/chat-gateway";
import { reportError } from "../lib/rollbar";
import * as leadService from "./lead.service";

export interface SheetSyncResult {
  imported: number;
  /** The leads this run created. */
  added: { row: number; name: string; phone: string }[];
  alreadyImported: number;
  /** Leads skipped because their phone is on the confirmed-sales tab (see docs/sheet-sync.md). */
  confirmedSales: number;
  /** Rows that couldn't become a lead. Name and phone only, so Admin can find them. */
  invalid: SheetSyncFailure[];
}

export interface SheetSyncFailure {
  row: number;
  name: string;
  phone: string;
  reason: string;
}

const DATE_HEADER = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/** A `mm/dd/yyyy` date row as noon UTC, which keeps the calendar day stable in any
 * timezone the admin views it from. */
function headerDate(cell: string | undefined): Date | null {
  const m = cell ? DATE_HEADER.exec(cell) : null;
  return m ? new Date(Date.UTC(+m[3], +m[1] - 1, +m[2], 12)) : null;
}

export function isSheetSyncConfigured(): boolean {
  return !!(env.googleSheetId && env.googleServiceAccountEmail && env.googlePrivateKey);
}

/** Identity of a lead across re-reads: editing a typo elsewhere in the cell must not
 * re-import it, so only name + phone + DOB are hashed. */
function sheetKeyFor(fields: Record<string, string | number>): string {
  const name = String(fields.customerName ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return createHash("sha256").update(`${name}|${fields.phone ?? ""}|${fields.dob ?? ""}`).digest("hex");
}

function identify(fields: Record<string, string | number>) {
  return { name: String(fields.customerName ?? ""), phone: String(fields.phone ?? "") };
}

let running: Promise<SheetSyncResult> | null = null;

/** Reads the sheet and imports every lead not seen before. Concurrent calls (timer + button)
 * share one run instead of racing each other on the unique key. */
export function syncRetentionSheet(): Promise<SheetSyncResult> {
  if (!running) running = runSync().finally(() => (running = null));
  return running;
}

async function runSync(): Promise<SheetSyncResult> {
  // Both reads must succeed: if the confirmed-sales tab can't be read the whole run fails,
  // rather than importing leads that may already be sold.
  const [cells, salesCells] = await Promise.all([
    readSheetColumn(),
    env.googleSheetSalesTab ? readSheetColumn(env.googleSheetSalesTab, env.googleSheetSalesColumn, true) : Promise.resolve([]),
  ]);
  const soldPhones = extractPhones(salesCells);
  const result: SheetSyncResult = { imported: 0, added: [], alreadyImported: 0, confirmedSales: 0, invalid: [] };

  // Pass 1: walk the column, tracking the black date-header rows, and parse each lead cell.
  const candidates: { row: number; key: string; fields: Record<string, string | number>; date: Date | null; error?: string }[] = [];
  // Leads above the sheet's first date row belong to that first day.
  let date: Date | null = headerDate(cells.map((c) => c.trim()).find((c) => DATE_HEADER.test(c)));
  const importFrom = env.googleSheetImportFrom ? new Date(`${env.googleSheetImportFrom}T00:00:00Z`) : null;

  cells.forEach((raw, i) => {
    const cell = raw.trim();
    if (!cell) return;

    if (DATE_HEADER.test(cell)) {
      date = headerDate(cell);
      return;
    }
    // Only a sheet with no date rows at all leaves a lead without a day — a cutoff can't apply.
    if (importFrom && (!date || date < importFrom)) return;

    const parsed = parseSheetLead(cell);
    if (!parsed) {
      result.invalid.push({ row: i + 1, name: "", phone: "", reason: "Unreadable" });
      return;
    }
    const missing = (["customerName", "phone", "state"] as const).filter((f) => !parsed.fields[f]);
    if (missing.length) {
      const reason = [`Missing ${missing.map((f) => (f === "customerName" ? "name" : f)).join(", ")}`, ...parsed.warnings.filter((w) => /^(Phone|State) /.test(w))].join(". ");
      result.invalid.push({ row: i + 1, ...identify(parsed.fields), reason });
      return;
    }
    if (soldPhones.has(String(parsed.fields.phone))) {
      result.confirmedSales++;
      return;
    }
    candidates.push({ row: i + 1, key: sheetKeyFor(parsed.fields), fields: parsed.fields, date, error: parsed.warnings.find((w) => w === ROUTING_ERROR) });
  });

  // Pass 2: drop what's already in the database, import the rest.
  const existing = new Set(
    (await prisma.lead.findMany({ where: { sheetKey: { in: candidates.map((c) => c.key) } }, select: { sheetKey: true } }))
      .map((l) => l.sheetKey)
  );

  for (const c of candidates) {
    if (existing.has(c.key)) {
      result.alreadyImported++;
      continue;
    }
    // Checked after the line above, so leads imported earlier aren't reported as failures.
    if (c.error) {
      result.invalid.push({ row: c.row, ...identify(c.fields), reason: c.error });
      continue;
    }
    existing.add(c.key); // the same person listed twice in one read
    const created = await leadService.submitRetentionIntake(c.fields, { sheetKey: c.key, createdAt: c.date ?? new Date() });
    if ("error" in created) result.invalid.push({ row: c.row, ...identify(c.fields), reason: created.error });
    else {
      result.imported++;
      result.added.push({ row: c.row, ...identify(c.fields) });
    }
  }

  if (result.imported > 0) emitDataChanged();
  return result;
}

/** Starts the recurring sync (no-op when the Google env vars aren't set). */
export function startSheetSyncTimer(): void {
  if (!isSheetSyncConfigured()) return;
  const run = () =>
    syncRetentionSheet()
      .then((r) => r.imported && console.log(`[sheet-sync] imported ${r.imported} lead(s)`))
      .catch((err) => {
        console.error("[sheet-sync] failed", err.message);
        reportError(err);
      });
  setInterval(run, Math.max(1, env.googleSheetSyncMinutes) * 60_000).unref();
  void run();
}
