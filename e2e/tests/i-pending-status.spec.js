// "Pending" tracking label: Retention leads only, sent to the buyer with no answer yet.
// Admin sets it through the UI; the Retention person (and Retention Manager) see it read-only.
// Also checks the existing tracking behaviour still works around it.
const { test, expect } = require('@playwright/test');
const env = require('../lib/env');
const { openRoles, closeRoles, visit, rowOf, badges, search } = require('../lib/app');

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test.describe.serial('I. Pending tracking label', () => {
  const stamp = String(Date.now()).slice(-6);
  const lead = { name: `E2E Pending ${stamp}`, phone: `3127${stamp}`, id: '' };
  const cpa = { name: '', id: '' };
  let roles;

  test.beforeAll(async ({ browser }) => {
    roles = await openRoles(browser);
  });
  test.afterAll(() => closeRoles(roles));

  const call = async (key, method, path, data) => {
    const res = await roles[key].api[method](`${env.API}${path}`, { data });
    return { status: res.status(), body: await res.json().catch(() => ({})) };
  };
  const ok = async (key, method, path, data) => {
    const res = await call(key, method, path, data);
    expect(res.status, `${method} ${path}: ${res.body.error ?? ''}`).toBeLessThan(300);
    return res.body.data;
  };
  const current = async (id = lead.id) => (await ok('admin', 'get', `/leads/${id}`)).lead;

  /** Opens the tracking menu on a lead's row in Admin's CPA & Retention Leads and returns its item labels. */
  async function openTracking(name, tab) {
    const { page } = roles.admin;
    await visit(roles.admin, '/admin/leads');
    if (tab === 'History') await page.getByRole('tab', { name: /^History/ }).click();
    await search(page, name);
    const row = rowOf(page, name).first();
    await row.locator('app-admin-status-control button.trk').click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    return { page, row, menu, items: (await menu.locator('.menu-item').allInnerTexts()).map((t) => t.trim()) };
  }

  test('setup: a Retention lead assigned to a buyer, and a CPA lead in the admin queue', async ({ playwright }) => {
    const anon = await playwright.request.newContext();
    const intake = await anon.post(`${env.API}/leads/retention/intake`, { data: { customerName: lead.name, phone: lead.phone, state: 'Texas' } });
    expect(intake.status()).toBe(201);
    lead.id = (await intake.json()).data.lead.id;
    await anon.dispose();

    await ok('admin', 'patch', '/leads/retention/batch-assign', { leadIds: [lead.id], retentionId: roles.retention.user.id });
    await ok('retention', 'patch', `/leads/retention/${lead.id}/submit`, {
      customerName: lead.name, phone: lead.phone, state: 'TX', zipcode: '75001',
      mailingAddress: '1 Test Street', maritalStatus: 'Single', birthState: 'TX', gender: 'Male', dob: '1955-03-10', age: 71,
      ssn: `614${stamp}`, need: 'BURIAL', incomeSource: 'RETIRED', retiredIncomeType: 'SSI', height: "5'10", weight: 170,
      smoker: false, beneficiaryName: 'Ben Test', beneficiaryRelation: 'Son', suggestedClientId: roles.client.user.id,
      carrierName: 'Aetna', planType: 'LEVEL', coverageAmount: 10000, monthlyPremiums: 50, initialDraftDate: day(10),
      futureDraftDate: day(50), payer: 'SELF', paymentMethod: 'BANK_ACCOUNT', bankName: 'Test Bank', accountTitle: 'Test',
      accountType: 'CHECKING', accountOwnership: 'SINGLE', accountOpeningState: 'TX', routingNumber: '062000019', accountNumber: '123456789',
    });
    await ok('admin', 'patch', `/leads/${lead.id}/assign`, { clientId: roles.client.user.id });
    expect((await current()).status).toBe('ASSIGNED');

    // Any seeded CPA lead sitting in the admin queue.
    const queue = (await ok('admin', 'get', '/leads/queue')).leads;
    const found = queue.find((l) => l.leadType === 'CPA' && l.status === 'SUBMITTED');
    expect(found, 'a seeded CPA lead in SUBMITTED').toBeTruthy();
    Object.assign(cpa, { id: found.id, name: found.customerName });
  });

  test('Admin sets Pending from the History tab; the lead stays Assigned', async () => {
    const { page, row, items } = await openTracking(lead.name, 'History');
    expect(items).toContain('Pending');
    expect(items.indexOf('Pending')).toBe(items.indexOf('Approved') - 1);
    expect(items).not.toContain('Underwriting Review');

    const saved = page.waitForResponse((r) => r.url().includes(`/leads/${lead.id}/admin-status`));
    await page.getByRole('menu').getByRole('button', { name: 'Pending', exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(row.locator('button.trk')).toHaveText(/Pending/);
    await expect(row.locator('button.trk')).toHaveClass(/trk--pending/);

    const after = await current();
    expect(after.adminStatus).toBe('PENDING');
    expect(after.status).toBe('ASSIGNED'); // a label only, no transition
    expect(after.paymentStatus).toBe('UNPAID');

    // Survives a reload.
    await visit(roles.admin, '/admin/leads');
    await page.getByRole('tab', { name: /^History/ }).click();
    await search(page, lead.name);
    await expect(rowOf(page, lead.name).first().locator('button.trk')).toHaveText(/Pending/);
  });

  test('Retention person sees Pending on their history, read-only; cannot set it', async () => {
    const { page } = roles.retention;
    await visit(roles.retention, '/retention/history');
    await search(page, lead.name);
    const row = rowOf(page, lead.name).first();
    await expect(row).toBeVisible();
    await expect.poll(() => badges(row)).toEqual(['Pending']);
    await expect(row.locator('.badge--admin-pending')).toBeVisible();
    await expect(row.locator('button.trk')).toHaveCount(0);

    const attempt = await call('retention', 'patch', `/leads/${lead.id}/admin-status`, { adminStatus: 'APPROVED' });
    expect(attempt.status).toBe(403);
    expect((await current()).adminStatus).toBe('PENDING');
  });

  test('Retention Manager sees Pending as a plain label', async () => {
    const { page } = roles.retentionManager;
    await visit(roles.retentionManager, '/retention-manager/leads');
    await search(page, lead.name);
    const row = rowOf(page, lead.name).first();
    await expect(row).toBeVisible();
    await expect(row.locator('app-admin-status-control .trk--pending')).toHaveText(/Pending/);
    await expect(row.locator('app-admin-status-control button')).toHaveCount(0);
  });

  test('Pending is not offered on a CPA lead, and the API refuses it', async () => {
    const { page, items } = await openTracking(cpa.name, 'To do');
    expect(items).not.toContain('Pending');
    expect(items).toEqual(expect.arrayContaining(['Approved', 'Declined', 'Approval Confirmed']));
    await page.keyboard.press('Escape');

    const before = (await current(cpa.id)).adminStatus ?? null;
    const res = await call('admin', 'patch', `/leads/${cpa.id}/admin-status`, { adminStatus: 'PENDING' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/only available on Retention leads/);
    expect((await current(cpa.id)).adminStatus ?? null).toBe(before);
  });

  test('Existing behaviour: Approval Confirmed from Pending still accepts the lead', async () => {
    const { page, row } = await openTracking(lead.name, 'History');
    const saved = page.waitForResponse((r) => r.url().includes(`/leads/${lead.id}/admin-status`));
    await page.getByRole('menu').getByRole('button', { name: 'Approval Confirmed', exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(row.locator('button.trk')).toHaveText(/Approval Confirmed/);
    await expect.poll(async () => (await current()).status).toBe('ACCEPTED');
    expect((await current()).adminStatus).toBe('APPROVAL_CONFIRMED');

    await visit(roles.retention, '/retention/history');
    await search(roles.retention.page, lead.name);
    await expect.poll(() => badges(rowOf(roles.retention.page, lead.name).first())).toEqual(['Approval Confirmed']);
  });

  test('Once paid and Approval Confirmed, Pending is no longer offered or accepted', async () => {
    await ok('admin', 'patch', '/leads/batch-payment', { leadIds: [lead.id], pkrAmount: 1000 });
    expect((await current()).paymentStatus).toBe('PAID');

    const { page, items } = await openTracking(lead.name, 'History');
    for (const gone of ['Pending', 'Approved', 'Declined']) expect(items).not.toContain(gone);
    expect(items).toContain('Buyer Paid');
    await page.keyboard.press('Escape');

    const res = await call('admin', 'patch', `/leads/${lead.id}/admin-status`, { adminStatus: 'PENDING' });
    expect(res.status).toBe(400);
    expect((await current()).adminStatus).toBe('APPROVAL_CONFIRMED');
  });
});
