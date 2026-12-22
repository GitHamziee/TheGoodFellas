# Task: Playwright E2E tests for the full lead lifecycle

Build an end-to-end suite that drives the real UI and checks, **after every step, what every
relevant role sees**: status, which page the lead is on (and is not on), allowed actions,
masked fields, and notifications.

## Rules

1. **The code is the source of truth, not CLAUDE.md or README.md.** Both are stale on parts of
   the lifecycle. Start from `server/src/services/lead.service.ts`, `server/src/routes/leads.routes.ts`,
   `services/notification.service.ts` (`PAGE_PATHS`), `client/src/app/app.routes.ts`,
   `core/nav-config.ts` and `shared/ui/ui.ts` (`StatusBadge`). Re-check the tables below against them.
2. **Do not change application code.** A test that shows wrong behaviour stays failing (or
   `test.fail` with a comment) and goes in the report. Adding `data-testid` needs my approval first.
3. **Never touch production or the dev database.** No commits unless I ask.
4. Do not weaken an assertion to make it pass.

## Environment

- Read `.claude/skills/run/SKILL.md` first. Postgres runs in the Docker container
  `goodfellas-smoke-pg` on port 15432.
- Create a separate database `thegoodfellas_e2e` in it. Point `DATABASE_URL` there, then
  `db:push` and `db:seed` (all passwords `Password1`; seed has every role, 2 Retention users).
- `server/.env` has a **real Google Sheet sync and Rollbar token**. Start the test server with
  `GOOGLE_SHEET_ID=''` and `ROLLBAR_ACCESS_TOKEN=''` (via Playwright `webServer.env`) and
  confirm neither starts.
- **IP whitelist:** every role except ADMIN and CLIENT gets 403 from an unlisted IP. In global
  setup, whitelist `127.0.0.1` and `::1`.
- The Angular proxy targets port 4000, so no other API server may be running there.
- Put the suite in a new top-level `e2e/` folder with its own `package.json`.

## Test design

- One browser context per role (saved `storageState`), so several roles are open at once.
- Each test creates its own lead with a unique customer name and a unique phone number.
  Seed leads exist, so never assert on global counts or "first row".
- Serial steps inside one lifecycle (`test.describe.serial`), one `test.step` per transition.
- Setup may use the API; **the transition being tested goes through the UI**. If the UI has no
  control for a transition, call the API and record that as a finding.
- Prefer role and label locators. The app has no `data-testid`.
- Admin list pages have day filters and tabs ("To do" / "History"). Account for them.
- Live refresh exists: for at least one step per lifecycle, check the other role's open page
  updates **without a reload**.
- No fixed sleeps.

## Statuses and labels

| Status | Badge |
|---|---|
| NEW | New |
| SUBMITTED | Submitted |
| ASSIGNED | Assigned |
| ACCEPTED | Approved |
| REJECTED | Declined |
| RETURNED_TO_JUNIOR | Sent back — Junior |
| RETURNED_TO_CLOSER | Sent back — Closer |
| RETURNED_TO_RETENTION | Sent back — Retention |
| ASSIGNED_EXTERNAL | Assigned — External |
| DRAFT | Draft |
| CHARGED_BACK | Charged Back |

Some pages hide "Approved"/"Declined" in favour of the tracking label (`adminStatus`), and
Retention history deliberately shows a different status in one case. Work out the expected text
per page from the templates.

## Lifecycles to cover

### A. CPA (Junior → Closer → Admin → Client)
1. Junior submits, picks a Closer → NEW. Closer is notified.
2. Closer saves a draft (reason required) → DRAFT, then submits → SUBMITTED. Admin and Manager notified.
3. Admin assigns to Client → ASSIGNED. Client notified; client sees full detail and can edit it.
4. Client accepts → ACCEPTED. Admin, Manager, Closer, Junior notified.
5. Admin marks paid (PKR amount required) → paymentStatus PAID, income appears on Expenses.
6. Revert to unpaid, then pay again.

### B. CPA branches
- Client rejects → **RETURNED_TO_CLOSER** (not REJECTED), client cleared, closer resubmits → SUBMITTED.
- Admin sends back to Junior, and separately to Closer → correct → SUBMITTED, `returnReason` cleared.
- Admin decides through the tracking-status dropdown: Approval Confirmed → ACCEPTED, Declined →
  returned as above. A paid lead cannot be declined.
- Admin batch accept / reject.
- Closer creates a lead from scratch (no junior) → SUBMITTED.

### C. CPL
Junior submits → SUBMITTED directly → Admin assigns → Client rejects → **RETURNED_TO_JUNIOR**
→ resubmit → assign → accept → paid.

### D. External client
SUBMITTED → ASSIGNED_EXTERNAL → admin approves → ACCEPTED → paid. Also admin declines.

### E. Retention
1. Public `/retention-intake` → NEW, unassigned. Admin assigns to Retention A.
2. For 4 hours only A sees it; Retention B does not (backdate `retentionAssignedAt` in the DB to test the window).
3. Callback mark / remove; expiry after 48h → DRAFT (backdate `callbackAt`; the sweep runs every minute).
4. Draft, then submit → SUBMITTED; whoever submits becomes the owner.
5. Assign → client rejects → RETURNED_TO_RETENTION, visible to the whole team.
6. Resubmit → assign → accept → paid.
7. Retention creates a lead from scratch.

### F. Charge-backs (need a PAID lead with a client)
| Case | Expected |
|---|---|
| Retention, draft 1 | RETURNED_TO_RETENTION, UNPAID, client cleared, Retention owner notified |
| Retention, draft 2+ | CHARGED_BACK, Retention Manager notified |
| CPA / CPL, any draft | CHARGED_BACK |
| Batch, mixed drafts of eligibility | PKR total split across eligible leads, remainder on the first; ineligible skipped |
| Unpaid lead | refused |

Then:
- Draft 2+: Retention's own history **still shows Approved / Approval confirmed**, while Admin and
  Retention Manager see the real status. Check this at each following step until paid again.
- Retention Manager adds a note, edits the lead, uses "Submit to admin" → SUBMITTED. He cannot assign.
- Admin reassigns → accept → paid again. Charge-back history remains.
- Second charge-back on the same lead.
- Admin charge-back analytics and Retention History (state and timeline) after each stage.

## Who to check after every transition

Admin, Manager, the owning Junior / Closer / Retention person, the assigned Client, plus the
roles below where they apply. For each, assert presence **and absence**.

| Role | What to verify |
|---|---|
| Junior | Name, status, closer only. No phone. Full intake fields only while RETURNED_TO_JUNIOR, never closer-added data |
| Closer | Full detail while NEW, DRAFT, RETURNED_TO_CLOSER; masked afterwards |
| Client | Sees it only while ASSIGNED or ACCEPTED and theirs; gone after reject or charge-back; a second client never sees it |
| Manager | Same as Admin, but no PKR anywhere |
| Retention | Queue is masked; history is own leads only; Shared tab for teammates' returned leads |
| Retention Manager | RETENTION leads only, no PKR, 403 on CPA/CPL ids |
| Team Lead | Junior-originated leads, masked |
| QA (3 roles) | Lead enters the right review queue at the right time; a review never changes status |

Masking checks must inspect the **API response body** as well as the page: capture the responses
and assert the phone, SSN, account, routing and PKR values are absent.

## Negative checks (API level)
- Each role calling another role's transition endpoint → 403.
- Fetching another user's lead by id → 403 / 404.
- Repeating a transition, or two concurrent ones → one succeeds, the other 400 / 409.
- `PATCH /:id/payment-status` with `PAID` → 400.

## Suspected problems — confirm or rule out, and report each
These come from reading the code and have not been reproduced.
1. `getLeadById` returns 403 to MANAGER for any junior-originated lead, though list pages show
   those leads and CLAUDE.md says Manager has the same lead access as Admin.
2. Charge-back requires a `clientId`, so a paid External Client lead cannot be charged back.
3. The only charge-back control found in the UI is on the CPA & Retention leads page; CPL leads
   may have none.
4. Assigning to an external client sends no notification (possibly intended).
5. CLAUDE.md still says a client rejection produces REJECTED.

## Order of work
1. Verify the tables above against the code and write `e2e/LIFECYCLE_MATRIX.md`: transition ×
   role → page, badge, actions, notification. Show me any disagreement with this plan.
2. Set up the harness and get lifecycle A passing. Show me the result before continuing.
3. B to F, then negative checks.
4. Run the whole suite twice from a fresh database to catch flakiness.

## Report
`e2e/REPORT.md`: what passed, what failed with trace or screenshot, each suspected problem as
confirmed / not reproduced, application bugs separate from test problems, and anything not covered.
