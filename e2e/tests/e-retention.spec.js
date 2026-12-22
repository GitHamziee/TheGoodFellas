// Retention lifecycle and charge-backs, checked from Admin, Manager, Retention (owner A, teammate B)
// and Retention Manager. Client approve/reject only move the lead along, so they go through the API.
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const env = require('../lib/env');
const { openRoles, closeRoles, apiGet, settle, visit, rowOf, badges, search, pick, expectNotifications } = require('../lib/app');

const sql = (q) =>
  execFileSync('docker', ['exec', env.CONTAINER, 'psql', '-U', 'postgres', '-d', env.DB_NAME, '-v', 'ON_ERROR_STOP=1', '-At', '-c', q]).toString().trim();

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test.describe.serial('E/F. Retention lifecycle and charge-backs', () => {
  const stamp = String(Date.now()).slice(-6);
  const lead = { name: `E2E Retention ${stamp}`, phone: `3125${stamp}`, pkr: 800000 + Number(stamp.slice(-4)), id: '' };
  const phoneShown = `${lead.phone.slice(0, 3)}-${lead.phone.slice(3, 6)}-${lead.phone.slice(6)}`;
  const seen = new Set();
  let roles;

  test.beforeAll(async ({ browser }) => {
    roles = await openRoles(browser);
  });
  test.afterAll(() => closeRoles(roles));

  // Only these roles are in scope; the client is a driver, not a subject.
  const watched = () => Object.fromEntries(['admin', 'manager', 'retention', 'retention2', 'retentionManager'].map((k) => [k, roles[k]]));
  const notified = (expected) => expectNotifications(watched(), lead.name, expected, seen);

  const call = async (key, method, path, data) => {
    const res = await roles[key].api[method](`${env.API}${path}`, { data });
    return { status: res.status(), body: await res.json().catch(() => ({})) };
  };
  const ok = async (key, method, path, data) => {
    const res = await call(key, method, path, data);
    expect(res.status, `${method} ${path}: ${res.body.error ?? ''}`).toBeLessThan(300);
    return res.body.data;
  };
  const current = async () => (await ok('admin', 'get', `/leads/${lead.id}`)).lead;
  const expectStatus = (status) => expect.poll(async () => (await current()).status).toBe(status);

  const noPkr = (body, where) => {
    expect(body.includes('pkrAmount'), `${where}: carries pkrAmount`).toBeFalsy();
    expect(body.includes(String(lead.pkr)), `${where}: carries the PKR amount`).toBeFalsy();
  };

  /** null = must not appear, true = appears, array = appears with exactly these badges. */
  async function check(key, path, expected, { prepare, masked } = {}) {
    const role = roles[key];
    let body = await visit(role, path);
    if (prepare) await prepare(role.page);
    await search(role.page.locator('body'), lead.name);
    const row = rowOf(role.page, lead.name);
    const where = `${key} ${path}`;
    if (expected === null) await expect.soft(row, `${where}: must not appear`).toHaveCount(0);
    else {
      await expect.soft(row.first(), `${where}: should appear`).toBeVisible();
      if (Array.isArray(expected)) await expect.configure({ soft: true }).poll(() => badges(row.first()), { message: `${where}: badges` }).toEqual(expected);
    }
    if (key !== 'admin') noPkr(body, where);
    if (masked) {
      expect(body.includes(lead.phone) || body.includes(phoneShown), `${where}: list response carries the phone`).toBeFalsy();
    }
  }

  const pill = (name) => async (page) => page.locator('button.pill').filter({ hasText: new RegExp(`^\\s*${name}\\s*\\d`) }).click();
  const allTeammates = (tab) => async (page) => {
    await page.locator('app-select[name="teammateFilter"] button').click();
    await page.getByRole('option', { name: 'All teammates' }).click();
    if (tab) await pill(tab)(page);
  };
  const adminHistory = async (page) => page.getByRole('tab', { name: /^History/ }).click();

  /** Admin and Manager: To do / History of CPA & Retention Leads. */
  async function adminSide({ todo = null, history = null }) {
    for (const key of ['admin', 'manager']) {
      await check(key, `/${key}/leads`, todo);
      await check(key, `/${key}/leads`, history, { prepare: adminHistory });
    }
  }

  /** Retention queue for A. tab = pill name, or null for "not in any tab". */
  async function queueA(tab, badgeList = true) {
    for (const name of ['New Leads', 'Drafts', 'Callbacks', 'Declined']) {
      await check('retention', '/retention/leads', name === tab ? badgeList : null, { prepare: pill(name), masked: true });
    }
  }

  const rmSide = async ({ queue = null, list = true }) => {
    await check('retentionManager', '/retention-manager/queue', queue);
    await check('retentionManager', '/retention-manager/leads', list);
  };

  async function openEdit() {
    const { page } = roles.retention;
    await page.goto(`/retention/leads/${lead.id}`);
    await settle(page);
    await expect(page.locator('input[name="customerName"]')).toHaveValue(lead.name);
    return page;
  }

  async function submitFromEdit() {
    const page = await openEdit();
    await page.getByRole('button', { name: 'Submit to admin' }).click();
    await expectStatus('SUBMITTED');
  }

  /** Assign to the client through the To do tab, as Admin or Manager. */
  async function assignToClient(key) {
    const { page } = roles[key];
    await visit(roles[key], `/${key}/leads`);
    await search(page, lead.name);
    await rowOf(page, lead.name).getByRole('button', { name: 'Assign' }).click();
    const modal = page.getByRole('dialog').filter({ hasText: 'Assign lead' });
    // The suggested client may be preselected; picking it again is harmless.
    await modal.locator('.pick-row').filter({ hasText: roles.client.user.email }).click();
    await modal.getByRole('button', { name: 'Confirm assignment' }).click();
    await expectStatus('ASSIGNED');
  }

  async function selectInHistory(action) {
    const { page } = roles.admin;
    await visit(roles.admin, '/admin/leads');
    await adminHistory(page);
    await search(page, lead.name);
    await rowOf(page, lead.name).getByRole('checkbox').check();
    await page.getByRole('button', { name: action }).click();
    return page;
  }

  async function markPaid() {
    const page = await selectInHistory(/Mark Paid \(1\)/);
    const modal = page.getByRole('dialog').filter({ hasText: 'Mark leads paid' });
    await modal.locator('input[name="batchPkrAmount"]').fill(String(lead.pkr));
    await modal.getByRole('button', { name: 'Confirm' }).click();
    await expect(modal).toHaveCount(0);
  }

  async function chargeBack(draft) {
    const page = await selectInHistory(/Charge Back \(1\)/);
    const modal = page.getByRole('dialog').filter({ hasText: 'Charge back leads' });
    await modal.locator('input[name="chargeBackPkrAmount"]').fill(String(lead.pkr));
    await pick(page, 'chargeBackMonth', `Chargeback – ${draft} Draft`, modal);
    await modal.locator('app-select[name="chargeBackReasonChoice"] button').click();
    await page.locator('.dropdown-menu').getByRole('option').first().click();
    await modal.getByRole('button', { name: 'Confirm charge back' }).click();
    await expect(modal).toHaveCount(0);
  }

  const lifecycleState = async () => (await ok('manager', 'get', `/leads/retention/lifecycle/${lead.id}`)).lead;

  test('E1. public intake → NEW, admin assigns to Retention A', async ({ browser }) => {
    const anon = await browser.newContext({ baseURL: env.APP });
    const page = await anon.newPage();
    await page.goto('/retention-intake');
    await page.locator('input[name="customerName"]').fill(lead.name);
    await page.locator('input[name="phone"]').fill(lead.phone);
    await pick(page, 'state', 'Texas');
    const created = page.waitForResponse((r) => r.url().includes('/api/leads/retention/intake'));
    await page.locator('button[type="submit"]').click();
    lead.id = (await (await created).json()).data.lead.id;
    await anon.close();

    await notified({});
    await check('admin', '/admin/retention', true);
    await check('manager', '/manager/retention', true);
    await adminSide({});
    await queueA(null);

    const admin = roles.admin.page;
    await visit(roles.admin, '/admin/retention');
    await search(admin, lead.name);
    await rowOf(admin, lead.name).getByRole('button', { name: 'Assign' }).click();
    const modal = admin.getByRole('dialog').filter({ hasText: 'Assign to retention' });
    await modal.locator('.pick-row').filter({ hasText: roles.retention.user.email }).click();
    await modal.getByRole('button', { name: 'Confirm assignment' }).click();
    await expect(modal).toHaveCount(0);

    // The UI assigns through batch-assign even for one lead, so the message carries no customer name.
    await expect.poll(async () => JSON.parse((await apiGet(roles.retention, '/notifications')).text).data.items.map((n) => n.message))
      .toContain('1 lead was assigned to you.');
    await notified({});
    await check('admin', '/admin/retention', null);
    await adminSide({});
    await queueA('New Leads', []);
    await rmSide({ list: null }); // Retention Leads leaves out NEW and DRAFT
  });

  test('E2. only A sees it for 4 hours, then the team does', async () => {
    await check('retention2', '/retention/leads', null, { prepare: allTeammates('New Leads') });
    expect((await apiGet(roles.retention2, `/leads/${lead.id}`)).status).toBe(404);

    sql(`UPDATE "Lead" SET "retentionAssignedAt" = (now() at time zone 'utc') - interval '5 hours' WHERE id = '${lead.id}'`);

    await check('retention2', '/retention/leads', true, { prepare: allTeammates('New Leads'), masked: true });
    expect((await apiGet(roles.retention2, `/leads/${lead.id}`)).status).toBe(200);
  });

  test('E3. callback: private, removable, expires after 48h into drafts', async () => {
    test.setTimeout(240_000);
    let page = await openEdit();
    await page.getByRole('button', { name: 'Mark as Callback' }).click();
    await expect.poll(async () => !!(await current()).callbackById).toBeTruthy();

    await notified({});
    await queueA('Callbacks', []);
    await check('retention2', '/retention/leads', null, { prepare: allTeammates('New Leads') });
    await check('retention2', '/retention/leads', null, { prepare: pill('Callbacks') });
    expect((await apiGet(roles.retention2, `/leads/${lead.id}`)).status).toBe(404);
    await check('admin', '/admin/callbacks', true);
    await check('manager', '/manager/callbacks', true);

    page = await openEdit();
    await page.getByRole('button', { name: 'Remove Callback' }).click();
    await expect.poll(async () => !!(await current()).callbackById).toBeFalsy();
    await queueA('New Leads', []);
    await check('admin', '/admin/callbacks', null);

    page = await openEdit();
    await page.getByRole('button', { name: 'Mark as Callback' }).click();
    await expect.poll(async () => !!(await current()).callbackById).toBeTruthy();
    sql(`UPDATE "Lead" SET "callbackAt" = (now() at time zone 'utc') - interval '49 hours' WHERE id = '${lead.id}'`);
    await expect.poll(async () => (await current()).status, { timeout: 90_000, intervals: [5000] }).toBe('DRAFT');

    await notified({ retention: 'Callback expired' });
    await queueA('Drafts', ['Draft']);
    await check('retention2', '/retention/leads', null, { prepare: allTeammates('Drafts') }); // fresh exclusive window
    await check('admin', '/admin/drafts', true);
    await check('manager', '/manager/drafts', true);
  });

  test('E4. draft with a reason, then submit', async () => {
    const page = await openEdit();
    await page.getByRole('button', { name: 'Save as draft' }).click();
    const modal = page.getByRole('dialog');
    await pick(page, 'draftReason', 'Hungup', modal);
    await modal.getByRole('button', { name: 'Save draft' }).click();
    await expect(modal).toHaveCount(0);
    await expectStatus('DRAFT');
    await notified({});

    // Setup only: fill the ~35 required fields so the real Submit button can be used.
    await ok('retention', 'patch', `/leads/retention/${lead.id}/draft`, {
      draftReason: 'HUNGUP', customerName: lead.name, phone: lead.phone, state: 'TX', zipcode: '75001',
      mailingAddress: '1 Test Street', maritalStatus: 'Single', birthState: 'TX', gender: 'Male', dob: '1955-03-10', age: 71,
      ssn: `613${stamp}`, need: 'BURIAL', incomeSource: 'RETIRED', retiredIncomeType: 'SSI', height: "5'10", weight: 170,
      smoker: false, beneficiaryName: 'Ben Test', beneficiaryRelation: 'Son', suggestedClientId: roles.client.user.id,
      carrierName: 'Aetna', planType: 'LEVEL', coverageAmount: 10000, monthlyPremiums: 50, initialDraftDate: day(10),
      futureDraftDate: day(50), payer: 'SELF', paymentMethod: 'BANK_ACCOUNT', bankName: 'Test Bank', accountTitle: 'Test',
      accountType: 'CHECKING', accountOwnership: 'SINGLE', accountOpeningState: 'TX', routingNumber: '062000019', accountNumber: '123456789',
    });
    await submitFromEdit();

    await notified({ admin: 'Retention lead submitted', manager: 'Retention lead submitted' });
    await adminSide({ todo: ['Submitted'] });
    await queueA(null);
    await check('retention', '/retention/history', ['Submitted'], { masked: true });
    await check('retention2', '/retention/history', null);
    await rmSide({});
  });

  test('E5. client declines → back to the Retention team', async () => {
    await assignToClient('admin');
    await notified({});
    await adminSide({ history: true });
    await check('retention', '/retention/history', ['Assigned'], { masked: true });

    await ok('client', 'patch', `/leads/${lead.id}/reject`, { reason: 'E2E declined' });
    await expectStatus('RETURNED_TO_RETENTION');

    await notified({ retention: 'Client rejected your lead', admin: 'Lead rejected by client', manager: 'Lead rejected by client' });
    await queueA('Declined', ['Declined']); // D6
    await check('retention2', '/retention/leads', true, { prepare: allTeammates('Declined'), masked: true });
    await check('retention', '/retention/history', ['Declined'], { masked: true });
    await check('retention2', '/retention/history', ['Declined'], { prepare: pill('Shared'), masked: true });
    await adminSide({}); // D10: sent-back leads are on neither admin tab
    await rmSide({});
  });

  test('E6. resubmit, Manager reassigns, accepted, paid', async () => {
    await submitFromEdit();
    await notified({ admin: 'Retention lead submitted', manager: 'Retention lead submitted' });
    await adminSide({ todo: ['Submitted'] });

    await assignToClient('manager');
    await ok('client', 'patch', `/leads/${lead.id}/accept`);
    await notified({ admin: 'Lead accepted', manager: 'Lead accepted' });
    await adminSide({ history: true });
    await check('retention', '/retention/history', [], { masked: true }); // D4: empty outcome cell

    expect((await call('admin', 'patch', `/leads/${lead.id}/charge-back`, { pkrAmount: 1, reason: 'x', chargeMonth: 2 })).status,
      'unpaid lead cannot be charged back').toBe(400);

    await markPaid();
    expect((await current()).paymentStatus).toBe('PAID');
    await notified({});
    await adminSide({ history: true });
    expect((await lifecycleState()).state).toBe('ACTIVE');
  });

  const heldView = async () => {
    await check('retention', '/retention/history', ['Approval Confirmed'], { masked: true });
    await check('retention2', '/retention/history', null, { prepare: pill('Shared') });
    await queueA(null);
  };

  test('F1. draft 2 charge-back → Retention Manager; Retention still sees it approved', async () => {
    await chargeBack('2nd');
    await expectStatus('CHARGED_BACK');
    expect((await current()).paymentStatus).toBe('UNPAID');

    await notified({ retentionManager: 'Lead charged back' });
    await heldView();
    await rmSide({ queue: true });
    await adminSide({ todo: ['Charged Back'], history: true });
    await check('admin', '/admin/charge-backs', true);
    await check('manager', '/manager/charge-backs', true);
    await check('retentionManager', '/retention-manager/charge-backs', true);
    for (const key of ['manager', 'retentionManager', 'retention']) {
      noPkr((await apiGet(roles[key], `/leads/${lead.id}`)).text, `${key} by id`);
    }
    noPkr((await apiGet(roles.manager, '/admin/analytics/charge-backs')).text, 'manager analytics');
    expect((await lifecycleState()).state).toBe('CHARGED_BACK');
    await check('admin', '/admin/retention-history', true);
    await check('manager', '/manager/retention-history', true);
  });

  test('F2. Retention Manager notes, edits, cannot assign, submits to admin', async () => {
    const rm = roles.retentionManager.page;
    expect((await call('retentionManager', 'patch', `/leads/${lead.id}/assign`, { clientId: roles.client.user.id })).status).toBe(403);

    await visit(roles.retentionManager, '/retention-manager/queue');
    await search(rm, lead.name);
    await expect(rowOf(rm, lead.name).getByRole('button', { name: /Assign/ })).toHaveCount(0);
    await rowOf(rm, lead.name).locator('app-note-peek button').click();
    const notes = rm.getByRole('dialog').filter({ hasText: 'Notes' });
    await notes.locator('textarea[name="note"]').fill(`E2E note ${stamp}`);
    await notes.locator('button[type="submit"]').click();
    await expect(notes.getByText(`E2E note ${stamp}`)).toBeVisible();

    await rm.goto(`/retention-manager/leads/${lead.id}`);
    await settle(rm);
    await rm.locator('input[name="mailingAddress"]').fill('2 Manager Road');
    await rm.getByRole('button', { name: 'Save changes' }).click();
    await expect.poll(async () => (await current()).mailingAddress).toBe('2 Manager Road');

    await visit(roles.retentionManager, '/retention-manager/queue');
    await search(rm, lead.name);
    await rowOf(rm, lead.name).getByRole('button', { name: 'Submit to admin' }).click();
    await expectStatus('SUBMITTED');

    await notified({ admin: 'Charged-back lead worked', manager: 'Charged-back lead worked' });
    await heldView();
    await rmSide({ queue: null });
    await check('retentionManager', '/retention-manager/history', true);
    await adminSide({ todo: ['Submitted'] });
  });

  test('F3. reassigned and accepted stays held; paid again settles, history remains', async () => {
    await assignToClient('admin');
    await heldView();
    await ok('client', 'patch', `/leads/${lead.id}/accept`);
    await heldView();
    await notified({ admin: 'Lead accepted', manager: 'Lead accepted' });

    await markPaid();
    expect((await current()).paymentStatus).toBe('PAID');
    expect((await current()).chargeBacks).toHaveLength(1);
    expect((await lifecycleState()).state).toBe('RETAINED');
    await check('admin', '/admin/charge-backs', true);
  });

  test('F4. second charge-back on draft 1 → straight back to Retention A', async () => {
    await chargeBack('1st');
    await expectStatus('RETURNED_TO_RETENTION');
    const now = await current();
    expect(now.paymentStatus).toBe('UNPAID');
    expect(now.client).toBeNull();
    expect(now.chargeBacks).toHaveLength(2);

    await notified({ retention: 'Lead charged back' });
    await queueA('New Leads', ['Sent back — Retention']);
    await check('retention', '/retention/history', ['Sent back — Retention'], { masked: true });
    await check('retention2', '/retention/history', true, { prepare: pill('Shared'), masked: true });
    await rmSide({ queue: null });
    await adminSide({});
    expect((await lifecycleState()).chargeBackCount).toBe(2);
  });
});
