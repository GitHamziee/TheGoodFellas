# Lifecycle matrix

Derived by reading the code at commit `1fc19c0`. **Nothing here has been run yet**; the suite is what proves it.

Sources: `lead.service.ts`, `leads.routes.ts`, `notification.service.ts`, `app.routes.ts`, `nav-config.ts`, `ui.ts`, and the list-page components.

## 1. Disagreements with the plan

The status → badge label table in the plan matches `StatusBadge`. The differences are in what each page actually shows.

| # | Plan says | Code does |
|---|---|---|
| D1 | Each page shows a status badge | Admin/Manager **History** tab (CPA/Retention and CPL) has no status column, only Payment and Tracking. Status is visible there only in the lead detail popup. |
| D2 | Junior sees name, status, closer | `/junior/my-leads` maps every CPA lead past NEW/DRAFT to ACCEPTED and then hides it, so **no status badge** (only a tracking label, if set). The junior dashboard uses the real status, still hiding Approved/Declined. A CPL in flight shows "Submitted" on my-leads. |
| D3 | (implied) Junior sees all their leads | `/junior/my-leads` shows the current Pacific month only. |
| D4 | Retention history "still shows Approved / Approval confirmed" | Only "Approval Confirmed" is visible: the row shows the tracking badge instead of the status badge. An ACCEPTED lead with no tracking label shows an **empty** Outcome cell. |
| D5 | The held view lasts until paid again | `shapeRetentionHistory` does not hold `RETURNED_TO_RETENTION`. If the reassigned lead is declined before it is paid, Retention sees the real "Declined". |
| D6 | Client rejects a Retention lead → badge "Sent back — Retention" | Status is RETURNED_TO_RETENTION, but Retention pages show **"Declined"**. "Sent back — Retention" appears only for an admin send-back or a 1st-draft charge-back. |
| D7 | Admin batch accept / reject (tested through the UI) | **No UI control.** `batchDecide` exists in the client service and nothing calls it. API call, recorded as a finding. |
| D8 | Batch charge-back, "mixed drafts of eligibility" | One draft number applies to the whole batch. The test will mix eligible/ineligible leads, and mix lead types under one draft number. |
| D9 | Client sees a lead only while ASSIGNED or ACCEPTED | Holds for lists. `getLeadById` checks only `clientId`, which reject and charge-back clear, but admin "mark paid" also works on ASSIGNED, so a paid-but-undecided lead stays under "New leads". |
| D10 | Admin sees the lead after every transition | Sent-back leads (all three RETURNED_*) are on **neither tab** of either admin lead page. Retention NEW/DRAFT leads are excluded from the CPA & Retention page. |

## 2. Where a lead appears, by status

"—" means it must not appear on any of that role's lists.

### Admin and Manager (same pages; Manager has no Expenses and no PKR)

| Status | CPA & Retention (CPA, Retention) | CPL Leads (CPL) | Other pages |
|---|---|---|---|
| NEW | CPA: neither tab. Retention: excluded | — | Retention unassigned: Retention Imports |
| DRAFT | CPA: neither tab. Retention: excluded | — | Drafts |
| SUBMITTED | To do | To do | |
| ASSIGNED / ASSIGNED_EXTERNAL / ACCEPTED | History | History | |
| REJECTED | To do | To do | |
| CHARGED_BACK | To do **and** History | To do only | Charge Backs |
| RETURNED_TO_* | neither tab | neither tab | Charge Backs row, if ever charged back |

- History is filtered by the Pacific day of `updatedAt`, default today. To do ignores the day.
- To do: status badge (Approved/Declined hidden) plus tracking control; actions Assign, Send back, Assign to external, and Edit (REJECTED / CHARGED_BACK only).
- History: Mark Paid when unpaid, Charge Back when paid, Mark unpaid in the popup. **CPL page has no Charge Back.**

### Junior, Closer, Client, Team Lead

| Status | Junior | Closer | Client (own) | Team Lead (junior-originated) |
|---|---|---|---|---|
| NEW | My leads | Inbox (masked list, full on open) | — | listed |
| DRAFT | My leads | Drafts (full) | — | listed |
| SUBMITTED | My leads | History (masked) | — | listed |
| ASSIGNED | My leads | History | New CPA/CPL leads: Edit, Approve, Decline | listed |
| ACCEPTED | My leads | History | Approved list (period filter), Paid/Unpaid badge | listed |
| ASSIGNED_EXTERNAL, REJECTED, CHARGED_BACK | My leads | History | — | listed |
| RETURNED_TO_JUNIOR | Sent Back to Me + My leads | History | — | listed |
| RETURNED_TO_CLOSER | My leads | Re-Writes (full), not History | — | listed |

- Closer-created leads: no Junior, no Team Lead.
- Closer history and Team Lead: status badge with Approved/Declined hidden, plus tracking label.
- Client Retention leads appear under **CPA Leads**.

### Retention, Retention Manager

| Status | Retention (leads page; teammate filter defaults to "me") | Retention history | Retention Manager |
|---|---|---|---|
| NEW (assigned) | New Leads, no badge | — | — |
| DRAFT | Drafts, "Draft" | — | — |
| RETURNED_TO_RETENTION, no `rejectionReason` | New Leads, "Sent back — Retention" | Mine; Shared for teammates only if ever charged back | Retention Leads |
| RETURNED_TO_RETENTION, with `rejectionReason` | Declined, "Declined" | Mine "Declined"; Shared for teammates | Retention Leads |
| Callback held | Callbacks, holder only | not in Shared | Retention Leads |
| SUBMITTED, ASSIGNED, ASSIGNED_EXTERNAL, ACCEPTED | — | Mine | Retention Leads |
| CHARGED_BACK | — | Mine, held as "Approval Confirmed" | **My Queue**, Charge Backs, Retention Leads |

- Retention history is filtered by period (default: day).
- Held view: unpaid and (CHARGED_BACK, or latest charge-back draft > 1 while SUBMITTED / ASSIGNED / ASSIGNED_EXTERNAL / ACCEPTED).
- Retention Manager actions: Edit anywhere; "Submit to admin" on CHARGED_BACK only. No assign, no tracking changes. My History lists leads he submitted, edited or noted.

### QA review queues

| Queue | Enters when | Leaves when |
|---|---|---|
| QA Junior | on creation (`juniorCloserId` set), any status | reviewed |
| QA Closer | `closerId` set and status not NEW/DRAFT | reviewed |
| QA Retention | Retention lead with owner, status not NEW/DRAFT | reviewed |

## 3. Transitions and notifications

"Admin team" = every ADMIN and MANAGER account, including the one who acted. Anyone not listed gets nothing.

| Transition | Result | Notified (title → link) |
|---|---|---|
| Junior submits CPA | NEW | Closer ("New lead assigned to you" → inbox) |
| Junior submits CPL | SUBMITTED | Admin team ("New CPL lead submitted" → cpl-leads) |
| Closer saves draft / creates draft | DRAFT | nobody |
| Closer submits or creates from scratch | SUBMITTED | Admin team ("Lead submitted by a closer" → leads) |
| Assign to client | ASSIGNED | Client ("New lead for you" → cpa-leads / cpl-leads) |
| Assign to external | ASSIGNED_EXTERNAL | nobody |
| Client edits | ASSIGNED | nobody |
| Client accepts | ACCEPTED | Admin team ("Lead accepted"); Closer and Junior ("Your lead was accepted" → history) |
| Admin accepts (tracking "Approval Confirmed" / batch) | ACCEPTED | Closer and Junior only |
| Client rejects CPA with closer | RETURNED_TO_CLOSER | Closer ("Client rejected your lead"); Admin team ("Lead rejected by client") |
| Client rejects CPL | RETURNED_TO_JUNIOR | Junior; Admin team |
| Client rejects Retention | RETURNED_TO_RETENTION | Retention owner; Admin team |
| Admin declines | same targets as client reject | the target only ("Lead rejected — needs a re-write") |
| Admin send back | RETURNED_TO_* (tracking cleared) | the target only ("Lead sent back for correction") |
| Junior / Closer resubmits | SUBMITTED | Admin team ("Lead corrected and resubmitted" → leads) |
| Mark paid / mark unpaid / other tracking labels | status unchanged | nobody |
| Charge-back, Retention draft 1 | RETURNED_TO_RETENTION, tracking cleared | Retention owner ("Lead charged back") |
| Charge-back, Retention draft 2+ | CHARGED_BACK | every Retention Manager ("Lead charged back" → my queue) |
| Charge-back, CPA / CPL | CHARGED_BACK | **nobody** |
| Retention Manager submits to admin | SUBMITTED | Admin team ("Charged-back lead worked") |
| Public intake | NEW, unassigned | nobody |
| Assign to Retention | NEW | that person ("New retention lead"); batch sends one summary |
| Retention submits / creates | SUBMITTED | Admin team ("Retention lead submitted") |
| Retention draft, callback mark / remove | DRAFT / unchanged | nobody |
| Callback expires (48h) | DRAFT, holder owns it | holder ("Callback expired") |

Payment and charge-back details:
- Mark paid is allowed on ASSIGNED, ASSIGNED_EXTERNAL, ACCEPTED, REJECTED, not only ACCEPTED.
- Charge-back needs PAID **and** a `clientId`. It sets UNPAID and clears the client.
- Non-draft-1 charge-backs keep tracking labels such as "Approval Confirmed"; only "Client Paid" / "Client Unpaid" are cleared.

## 4. The plan's suspected problems (code reading only)

| # | Reading | Still to prove by test |
|---|---|---|
| 1 Manager 403 on junior-originated lead | Present: `getLeadById`, `lead.service.ts:2265` | API call |
| 2 Paid external lead cannot be charged back | Present. The UI still offers Charge Back, since eligibility there ignores `clientId` | UI + API |
| 3 CPL has no charge-back control | Present. The only caller is the CPA & Retention page, which excludes CPL | UI |
| 4 External assign sends no notification | Present | notification check |
| 5 CLAUDE.md says client reject → REJECTED | Confirmed stale. REJECTED is only reached when a lead has no one to return to | — |

## 5. New suspects found while reading

| # | Suspect |
|---|---|
| N1 | A client can **reject a paid** ASSIGNED lead (`rejectLead` ignores `paymentStatus`), leaving a sent-back lead still PAID. The admin decline path blocks this. |
| N2 | "Mark unpaid" keeps the `IncomePayment` row, so Expenses still counts it, and paying again records income twice. |
| N3 | CPL accept, reject and resubmit notifications link to `/admin/leads`, which does not list CPL leads. |
| N4 | CLIENT (and other full-detail) responses include `chargeBacks` with the **previous client's name, email and reason** after reassignment. |
| N5 | The held Retention view applies to history lists only. `GET /leads/:id` gives Retention the real status and full detail. |

## 6. Environment notes for step 2

- Ports **4000 and 4200 are already in use** by running servers. They must be stopped before the suite starts, so it cannot attach to the dev database.
- The test server also needs `TRUST_PROXY=''` and `CLIENT_ORIGIN=http://localhost:4200`; both are set in `server/.env`.
- `goodfellas-smoke-pg` is up on 15432. `thegoodfellas_e2e` has not been created yet.
- Empty `GOOGLE_SHEET_ID` keeps the sync off (`isSheetSyncConfigured`).
