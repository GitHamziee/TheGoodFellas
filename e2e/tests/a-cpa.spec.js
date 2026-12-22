// Lifecycle A: Junior → Closer → Admin → Client → payment. See ../LIFECYCLE_MATRIX.md.
const { test, expect } = require('@playwright/test');
const { openRoles, closeRoles, apiGet, settle, visit, rowOf, badges, search, pick, expectNotifications } = require('../lib/app');

test.describe.serial('A. CPA lifecycle', () => {
  const stamp = String(Date.now()).slice(-6);
  const lead = {
    name: `E2E Alpha ${stamp}`,
    phone: `734${stamp}`, // junior/closer phone inputs take 9 digits
    ssn: `512${stamp}`,
    account: `99887${stamp}`,
    routing: `111${stamp}`,
    pkr: 700000 + Number(stamp.slice(-4)),
    id: '',
  };
  const ssnShown = `${lead.ssn.slice(0, 3)}-${lead.ssn.slice(3, 5)}-${lead.ssn.slice(5)}`;
  const phoneShown = `${lead.phone.slice(0, 3)}-${lead.phone.slice(3, 6)}-${lead.phone.slice(6)}`;
  const secrets = [lead.phone, phoneShown, lead.ssn, ssnShown, lead.account, lead.routing];
  const seen = new Set();
  let roles;

  test.beforeAll(async ({ browser }) => {
    roles = await openRoles(browser);
  });
  test.afterAll(() => closeRoles(roles));

  const noSecrets = (body, who) => {
    for (const s of secrets) expect(body.includes(s), `${who} response leaks ${s}`).toBeFalsy();
  };
  const noPkr = (body, who) => {
    expect(body.includes('pkrAmount'), `${who} response carries pkrAmount`).toBeFalsy();
    expect(body.includes(String(lead.pkr)), `${who} response carries the PKR amount`).toBeFalsy();
  };

  /** Presence (with exact badge texts) or absence of the lead on one list page. */
  async function list(key, path, expected, { masked = false, scope } = {}) {
    const role = roles[key];
    let body = await visit(role, path);
    const root = scope ? scope(role.page) : role.page.locator('body');
    await search(root, lead.name);
    const row = rowOf(root, lead.name);
    const where = `${key} ${path}`;
    if (expected === null) await expect(row, `${where}: must not appear`).toHaveCount(0);
    else {
      await expect(row, `${where}: should appear`).toHaveCount(1);
      if (expected !== true) await expect.poll(() => badges(row), { message: `${where}: badges` }).toEqual(expected);
    }
    if (masked) noSecrets(body, where);
    if (key === 'manager') noPkr(body, where);
  }

  async function adminTab(key, tab) {
    const { page } = roles[key];
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
    await search(page, lead.name);
    return rowOf(page, lead.name);
  }

  /** Admin and Manager: which tab of CPA & Retention Leads holds the lead, plus CPL and Drafts. */
  async function adminSide({ todo = null, history = null, drafts = null }) {
    for (const key of ['admin', 'manager']) {
      const base = `/${key}`;
      await list(key, `${base}/leads`, todo);
      const inHistory = await adminTab(key, 'History');
      if (history === null) await expect(inHistory, `${key} History: must not appear`).toHaveCount(0);
      else {
        await expect(inHistory, `${key} History: should appear`).toHaveCount(1);
        await expect(inHistory.locator('app-status-badge'), 'History has no status column (D1)').toHaveCount(0);
        await expect(inHistory.locator('.lp-pay')).toHaveText(history.pay);
      }
      await list(key, `${base}/cpl-leads`, null);
      await list(key, `${base}/drafts`, drafts);
    }
  }

  async function juniorSide({ dashboard, myLeads }) {
    await list('junior', '/junior/dashboard', dashboard, { masked: true });
    await list('junior', '/junior/my-leads', myLeads, { masked: true });
    await list('junior', '/junior/returned', null, { masked: true });
    await list('junior2', '/junior/my-leads', null, { masked: true });
  }

  async function closerSide({ inbox = null, drafts = null, history = null }) {
    await list('closer', '/closer/inbox', inbox);
    await list('closer', '/closer/drafts', drafts);
    await list('closer', '/closer/returned', null);
    await list('closer', '/closer/history', history, { masked: true });
    await list('closer2', '/closer/inbox', null, { masked: true });
    await list('closer2', '/closer/history', null, { masked: true });
  }

  /** Client approved/new sections, and nothing for the second client. */
  async function clientSide({ fresh = false, approved = null }) {
    const body = await visit(roles.client, '/client/cpa-leads');
    const { page } = roles.client;
    const newRows = page.locator('table').filter({ hasText: 'Decision' }).locator('tr').filter({ hasText: lead.name });
    const doneRows = page.locator('table').filter({ hasText: 'Status' }).locator('tr').filter({ hasText: lead.name });
    await expect(newRows).toHaveCount(fresh ? 1 : 0);
    await expect(doneRows).toHaveCount(approved ? 1 : 0);
    if (approved) await expect(doneRows.locator('app-payment-badge')).toHaveText(approved);
    if (!fresh && !approved) noSecrets(body, 'client');
    await list('client', '/client/cpl-leads', null);
    await list('client2', '/client/cpa-leads', null, { masked: true });
  }

  /** Everyone else: Team Lead, QA queues, Retention roles, and by-id access. */
  async function others({ teamLead, qaCloser, clientCanRead }) {
    await list('teamlead', '/team-lead/submitted-leads', teamLead, { masked: true });
    await list('qaJunior', '/qa-junior/review-queue', true);
    await list('qaCloser', '/qa-closer/review-queue', qaCloser ? true : null);
    await list('qaRetention', '/qa-retention/review-queue', null);
    await list('retention', '/retention/leads', null, { masked: true });
    await list('retentionManager', '/retention-manager/leads', null, { masked: true });

    const byId = async (key) => apiGet(roles[key], `/leads/${lead.id}`);
    for (const key of ['junior2', 'closer2', 'client2', 'retention', 'retentionManager', 'qaRetention']) {
      const res = await byId(key);
      expect([403, 404], `${key} GET by id`).toContain(res.status);
      noSecrets(res.text, `${key} by id`);
    }
    for (const key of ['junior', 'teamlead']) {
      const res = await byId(key);
      expect(res.status, `${key} GET by id`).toBe(200);
      noSecrets(res.text, `${key} by id`);
    }
    const client = await byId('client');
    expect(client.status, 'client GET by id').toBe(clientCanRead ? 200 : 403);
    for (const path of ['/leads/mine', '/leads/returned/mine']) noSecrets((await apiGet(roles.junior, path)).text, `junior ${path}`);
  }

  const notified = (expected) => expectNotifications(roles, lead.name, expected, seen);

  test('1-4: submit, draft, submit, assign, accept', async () => {
    const { junior, closer, admin, client } = roles;

    await test.step('1. Junior submits → NEW', async () => {
      const { page } = junior;
      await page.goto('/junior/submit-lead');
      await page.locator('.pick-card').filter({ hasText: closer.user.name }).click();
      await page.locator('input[name="customerName"]').fill(lead.name);
      await page.locator('input[name="phone"]').fill(lead.phone);
      await pick(page, 'state', 'Texas');
      const created = page.waitForResponse((r) => r.url().endsWith('/api/leads') && r.request().method() === 'POST');
      await page.locator('form button[type="submit"]').click();
      lead.id = (await (await created).json()).data.lead.id;

      const links = await notified({ closer: 'New lead assigned to you' });
      expect(links.closer).toBe(`/closer/inbox?highlight=${lead.id}`);
      await juniorSide({ dashboard: ['New'], myLeads: [] }); // D2
      await closerSide({ inbox: true });
      await adminSide({});
      await clientSide({});
      await others({ teamLead: ['New'], qaCloser: false, clientCanRead: false });
      const inboxBody = await visit(closer, '/closer/inbox');
      noSecrets(inboxBody, 'closer inbox list');
      expect((await apiGet(closer, `/leads/${lead.id}`)).text).toContain(lead.phone.slice(-4));
    });

    await test.step('2a. Closer saves a draft → DRAFT', async () => {
      const { page } = closer;
      await page.goto(`/closer/leads/${lead.id}`);
      await page.getByRole('button', { name: 'Save as draft' }).click();
      const modal = page.getByRole('dialog');
      await modal.getByRole('button', { name: 'Save draft' }).click();
      await expect(modal.getByText('Pick a reason to save this as a draft.')).toBeVisible();
      await pick(page, 'draftReason', 'Hungup', modal);
      await modal.getByRole('button', { name: 'Save draft' }).click();
      await page.waitForURL('**/closer/drafts');

      await notified({});
      await juniorSide({ dashboard: ['Draft'], myLeads: ['Draft'] });
      await closerSide({ drafts: true });
      await adminSide({ drafts: true });
      await clientSide({});
      await others({ teamLead: ['Draft'], qaCloser: false, clientCanRead: false });
    });

    await test.step('2b. Closer submits → SUBMITTED (admin page updates live)', async () => {
      await visit(admin, '/admin/leads');
      await search(admin.page, lead.name);
      await expect(rowOf(admin.page, lead.name)).toHaveCount(0);

      const { page } = closer;
      await page.goto(`/closer/leads/${lead.id}`);
      await settle(page);
      await page.locator('input[name="mailingAddress"]').fill('12 Test Street');
      await page.locator('input[name="ssn"]').fill(lead.ssn);
      await pick(page, 'paymentMethod', 'Bank account');
      await page.locator('input[name="routingNumber"]').fill(lead.routing);
      await page.locator('input[name="accountNumber"]').fill(lead.account);
      await page.getByRole('button', { name: 'Submit to admin' }).click();
      await page.waitForURL('**/closer/inbox');

      await expect(rowOf(admin.page, lead.name), 'live refresh, no reload').toHaveCount(1);

      await notified({ admin: 'Lead submitted by a closer', manager: 'Lead submitted by a closer' });
      await juniorSide({ dashboard: ['Submitted'], myLeads: [] });
      await closerSide({ history: ['Submitted'] });
      await adminSide({ todo: ['Submitted'] });
      await clientSide({});
      await others({ teamLead: ['Submitted'], qaCloser: true, clientCanRead: false });
    });

    await test.step('3. Admin assigns → ASSIGNED (client page updates live)', async () => {
      await visit(client, '/client/cpa-leads');
      await expect(rowOf(client.page, lead.name)).toHaveCount(0);

      const { page } = admin;
      await visit(admin, '/admin/leads');
      await search(page, lead.name);
      await rowOf(page, lead.name).getByRole('button', { name: 'Assign' }).click();
      const modal = page.getByRole('dialog').filter({ hasText: 'Assign lead' });
      await modal.locator('.pick-row').filter({ hasText: client.user.email }).click();
      await modal.getByRole('button', { name: 'Confirm assignment' }).click();
      await expect(page.getByRole('dialog').filter({ hasText: 'Lead assigned' })).toBeVisible();

      await expect(rowOf(client.page, lead.name), 'live refresh, no reload').toHaveCount(1);

      const links = await notified({ client: 'New lead for you' });
      expect(links.client).toBe(`/client/cpa-leads?highlight=${lead.id}`);
      await juniorSide({ dashboard: ['Assigned'], myLeads: [] });
      await closerSide({ history: ['Assigned'] });
      await adminSide({ history: { pay: 'Unpaid' } });
      await clientSide({ fresh: true });
      await others({ teamLead: ['Assigned'], qaCloser: true, clientCanRead: true });
    });

    await test.step('3b. Client sees full detail and can edit it', async () => {
      const { page } = client;
      const body = await visit(client, '/client/cpa-leads');
      for (const s of [lead.account, lead.routing, ssnShown]) expect(body, `client gets ${s}`).toContain(s);
      await rowOf(page, lead.name).getByRole('button', { name: 'Edit' }).click();
      await page.locator('input[name="mailingAddress"]').fill('99 Client Road');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
      const after = JSON.parse((await apiGet(client, `/leads/${lead.id}`)).text).data.lead;
      expect(after.mailingAddress).toBe('99 Client Road');
      expect(after.status).toBe('ASSIGNED');
      await notified({});
    });

    await test.step('4. Client approves → ACCEPTED', async () => {
      const { page } = client;
      await visit(client, '/client/cpa-leads');
      await rowOf(page, lead.name).getByRole('button', { name: 'Approve' }).click();
      await expect(page.locator('table').filter({ hasText: 'Status' }).locator('tr').filter({ hasText: lead.name })).toHaveCount(1);

      await notified({
        admin: 'Lead accepted', manager: 'Lead accepted',
        closer: 'Your lead was accepted', junior: 'Your lead was accepted',
      });
      await juniorSide({ dashboard: [], myLeads: [] });
      await closerSide({ history: [] }); // "Approved" is hidden here
      await adminSide({ history: { pay: 'Unpaid' } });
      await clientSide({ approved: 'Unpaid' });
      await others({ teamLead: [], qaCloser: true, clientCanRead: true });

      await visit(admin, '/admin/leads');
      const row = await adminTab('admin', 'History');
      await row.locator('.name-text').click();
      await expect(admin.page.getByRole('dialog').locator('app-status-badge')).toHaveText('Approved');
    });
  });

  const income = async () =>
    JSON.parse((await apiGet(roles.admin, '/expenses/income')).text).data.income.filter((i) => i.pkrAmount === lead.pkr);

  async function markPaid() {
    const { page } = roles.admin;
    await visit(roles.admin, '/admin/leads');
    const row = await adminTab('admin', 'History');
    await row.getByRole('checkbox').check();
    await page.getByRole('button', { name: /Mark Paid \(1\)/ }).click();
    const modal = page.getByRole('dialog').filter({ hasText: 'Mark leads paid' });
    await modal.getByRole('button', { name: 'Confirm' }).click();
    await expect(modal.getByText('Enter the PKR amount received.')).toBeVisible();
    await modal.locator('input[name="batchPkrAmount"]').fill(String(lead.pkr));
    await modal.getByRole('button', { name: 'Confirm' }).click();
    await expect(modal).toHaveCount(0);
  }

  async function afterPaymentChange(pay) {
    await notified({});
    await adminSide({ history: { pay } });
    await clientSide({ approved: pay });
    await closerSide({ history: [] });
    await juniorSide({ dashboard: [], myLeads: [] });
    await others({ teamLead: [], qaCloser: true, clientCanRead: true });
    for (const key of ['manager', 'client', 'closer', 'junior']) {
      noPkr((await apiGet(roles[key], `/leads/${lead.id}`)).text, `${key} by id`);
    }
  }

  test('5: admin marks paid → income on Expenses', async () => {
    await markPaid();
    await afterPaymentChange('Paid');
    expect(await income()).toHaveLength(1);
    await visit(roles.admin, '/admin/expenses');
    await expect(roles.admin.page.locator('.ledger-amt').filter({ hasText: lead.pkr.toLocaleString('en-US') })).toHaveCount(1);
    expect((await apiGet(roles.manager, '/expenses/income')).status).toBe(403);
  });

  test('6: revert to unpaid, then pay again', async () => {
    const { page } = roles.admin;
    await visit(roles.admin, '/admin/leads');
    const row = await adminTab('admin', 'History');
    await row.locator('.name-text').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Mark unpaid' }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Mark unpaid' })).toHaveCount(0);
    await afterPaymentChange('Unpaid');
    test.info().annotations.push({ type: 'observed', description: `income rows after revert: ${(await income()).length}` });

    await markPaid();
    await afterPaymentChange('Paid');
    test.info().annotations.push({ type: 'observed', description: `income rows after paying again: ${(await income()).length}` });
  });

  test('N2: one paid lead must be counted once in Expenses', async () => {
    test.fail(true, 'Bug N2: "Mark unpaid" keeps the IncomePayment row, so paying again records the income twice');
    expect(await income()).toHaveLength(1);
  });
});
