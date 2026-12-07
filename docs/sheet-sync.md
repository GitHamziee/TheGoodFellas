# Retention Sheet Sync

How leads get from the **TGF All Data Sheet** (Google Sheets) into the CRM, and how
confirmed sales are kept out.

## In one minute

- The CRM reads the Google Sheet **every 5 minutes**. Admins can also press **Sync sheet** on the Retention Imports page.
- New leads from the **lead tab** become Retention leads (status `NEW`, unassigned).
- Only leads dated on or after the **start date** are imported.
- Any lead whose phone number is listed on the **Submitted Leads** tab is a **confirmed sale** and is **never imported**.
- A lead is never imported twice. Editing a lead in the sheet does not create a duplicate.

## The sheet

| Tab | Column | What the sync does with it |
|---|---|---|
| Lead tab (`GOOGLE_SHEET_TAB`, or the first tab if blank; today the **ALL** tab) | A | One cell per lead. Date rows (`10/12/2026`) mark the day for every lead below them. |
| **Submitted Leads** | B | Confirmed-sale phone numbers. Used only to skip leads, never imported. |

### Lead cells

A lead cell can be either of these:

- **Labeled:** `Full Name: …`, `Phone Number: …`, `State: …` and so on, one per line.
- **Positional:** name, phone, address, DOB, SSN, carrier, coverage/premium, routing and account, one per line, without labels.

A lead needs at least a **name, phone and state**. If any of them is missing, the lead is
listed under **Failed** in the sync results with the reason, and nothing is imported.

### Submitted Leads (confirmed sales)

Put the customer's phone number in **column B**. Any common format works:

```
8126211846
(812) 621-1846
4067454515 / 4067454513 // 5093251693     ← several numbers in one cell are fine
```

Headers, month names, dates, notes and empty cells are ignored. The tab is read fresh
on every sync, so a number added here applies from the next sync on (within 5 minutes).

## Start date

Set by `GOOGLE_SHEET_IMPORT_FROM` (`yyyy-mm-dd`) in `server/.env`. The sync goes down the
lead tab and skips every lead under a date row earlier than this date. Leads above the
sheet's first date row count as that first day. Leave it blank to import the whole history.

Production is set to the sheet's first date row, **2026-06-24**, so every lead in the
sheet is imported except confirmed sales.

## What one sync run does

1. Read the lead tab (column A) and the Submitted Leads tab (column B) together.
   **If either read fails, the whole run stops and nothing is imported**, so a sold lead
   can't slip through while the sales tab is unreachable.
2. Go down the lead tab, keeping track of the current date row.
3. For each lead cell on or after the start date:
   - a lead above the first date row is treated as dated on that first day
   - unreadable or missing name/phone/state → **Failed**
   - phone is on Submitted Leads → **skipped as a confirmed sale** (counted, not imported)
   - already in the CRM → skipped
   - bad routing number → **Failed**
   - otherwise → **imported** as a new Retention lead, dated by its date row
4. The admin sees: `N new leads imported · N confirmed sales skipped · N failed`.

## Known limits

- **Leads already in the CRM are not removed.** The confirmed-sales check only stops new
  imports. If a lead was imported and then its number was added to Submitted Leads, it
  stays in the CRM until an admin deals with it.
- Phones are matched on the 10-digit number. A 9-digit (mistyped) phone on the lead tab
  will not match its 10-digit entry on Submitted Leads.
- "The same lead" means the same **name + phone + date of birth**. Changing any of these
  in the sheet makes it look like a new lead to the sync.

## Settings (`server/.env`)

| Variable | Default | Meaning |
|---|---|---|
| `GOOGLE_SHEET_ID` | — | Spreadsheet ID. Blank turns the sync off. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY` | — | Service account. Share the sheet with this email as **Viewer**. |
| `GOOGLE_SHEET_TAB` | first tab | Lead tab name. |
| `GOOGLE_SHEET_IMPORT_FROM` | — | Start date, `yyyy-mm-dd`. |
| `GOOGLE_SHEET_SYNC_MINUTES` | `5` | How often the sync runs. |
| `GOOGLE_SHEET_SALES_TAB` | `Submitted Leads` | Confirmed-sales tab. Set to blank (`GOOGLE_SHEET_SALES_TAB=`) to turn the check off. |
| `GOOGLE_SHEET_SALES_COLUMN` | `B` | Column of phone numbers on that tab. |

**If the Submitted Leads tab is renamed, update `GOOGLE_SHEET_SALES_TAB`**, or every sync
will fail until you do.

## Code

| File | Role |
|---|---|
| `server/src/services/retention-sheet-sync.service.ts` | The sync run and the 5-minute timer |
| `server/src/lib/google-sheets.ts` | Google auth and reading one column |
| `server/src/lib/sheet-lead-parser.ts` | Turns a lead cell into lead fields |
| `server/src/lib/confirmed-sales.ts` | Pulls phone numbers out of the Submitted Leads cells |
| `server/test/confirmed-sales.test.ts` | Tests for the above, using real cell shapes from the sheet |
| `POST /api/leads/retention/sync` | The manual **Sync sheet** button |
