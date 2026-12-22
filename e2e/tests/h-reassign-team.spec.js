// Admin / Manager move an assigned Retention lead to a different Retention person after a
// mistaken pick. Reassigning lives on Retention Imports only. Setup goes through the API;
// every reassignment under test goes through the UI.
const { test, expect } = require('@playwright/test');
const env = require('../lib/env');
const { openRoles, closeRoles, apiGet, visit, rowOf, search, expectNotifications } = require('../lib/app');

test.describe.serial('H. Reassign a retention lead on Retention Imports', () => {
  const stamp = String(Date.now()).slice(-6);
  const ret = { name: `E2E Reassign Ret ${stamp}`, phone: `424${stamp}`, id: '' };
  const seen = new Set();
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
  const current = async () => (await ok('admin', 'get', `/leads/${ret.id}`)).lead;

  const TEAM = ['admin', 'manager', 'retention', 'retention2', 'retentionManager'];
  const notified = (expected) => expectNotifications(Object.fromEntries(TEAM.map((k) => [k, roles[k]])), ret.name, expected, seen);

  const queuePill = (name) => async (page) => page.locator('button.pill').filter({ hasText: new RegExp(`^\\s*${name}\\s*\\d`) }).click();
  async function inQueue(key) {
    const role = roles[key];
    await visit(role, '/retention/leads');
    await queuePill('New Leads')(role.page);
    await search(role.page.locator('body'), ret.name);
    return rowOf(role.page, ret.name);
  }

  /** Retention Imports → Assigned tile → the lead's row. */
  async function assignedRow(key) {
    const role = roles[key];
    await visit(role, `/${key}/retention`);
    await role.page.getByRole('button', { name: /^\d+ Assigned$/ }).click();
    await search(role.page.locator('body'), ret.name);
    return rowOf(role.page, ret.name);
  }

  async function pickAndConfirm(page, from, to) {
    const modal = page.getByRole('dialog').filter({ hasText: 'Reassign to retention' });
    await expect(modal).toBeVisible();
    await expect(modal.locator('.pick-row').filter({ hasText: from.user.email }), 'current person is not offered').toHaveCount(0);
    await modal.locator('.pick-row').filter({ hasText: to.user.email }).click();
    await modal.getByRole('button', { name: 'Confirm assignment' }).click();
    await expect(modal).toHaveCount(0);
  }

  test('H1. manager reassigns from the Assigned list: A → B', async () => {
    const { retention, retention2, manager } = roles;
    const res = await roles.admin.api.post(`${env.API}/leads/retention/intake`, { data: { customerName: ret.name, phone: ret.phone, state: 'TX' } });
    expect(res.status()).toBeLessThan(300);
    ret.id = (await res.json()).data.lead.id;
    await ok('admin', 'patch', `/leads/retention/${ret.id}/assign`, { retentionId: retention.user.id });
    await notified({ retention: 'New retention lead' });
    await expect(await inQueue('retention')).toHaveCount(1);

    const row = await assignedRow('manager');
    await expect(row).toContainText(retention.user.name);
    await row.getByRole('button', { name: 'Reassign' }).click();
    await pickAndConfirm(manager.page, retention, retention2);
    await expect(rowOf(manager.page, ret.name)).toContainText(retention2.user.name);

    expect((await current()).retentionId).toBe(retention2.user.id);
    await notified({ retention2: 'Lead reassigned to you', retention: 'Lead reassigned' });
    await expect(await inQueue('retention2')).toHaveCount(1);
    // Inside B's fresh exclusive window, A no longer sees it.
    await expect(await inQueue('retention')).toHaveCount(0);
  });

  test('H2. admin reassigns from the lead details: B → A, with lifecycle entries', async () => {
    const { retention, retention2, admin } = roles;
    const row = await assignedRow('admin');
    await row.click();
    const details = admin.page.getByRole('dialog').filter({ hasText: 'Lead details' });
    await details.getByRole('button', { name: 'Reassign' }).click();
    await pickAndConfirm(admin.page, retention2, retention);

    const lead = await current();
    expect(lead.retentionId).toBe(retention.user.id);
    expect(Date.now() - new Date(lead.retentionAssignedAt).getTime()).toBeLessThan(60_000);
    await notified({ retention: 'Lead reassigned to you', retention2: 'Lead reassigned' });
    await expect(await inQueue('retention')).toHaveCount(1);
    await expect(await inQueue('retention2')).toHaveCount(0);

    const { timeline } = await ok('admin', 'get', `/leads/retention/lifecycle/${ret.id}`);
    const handoffs = timeline.filter((e) => e.kind === 'ASSIGNED_TO_RETENTION').map((e) => e.target);
    expect(handoffs).toEqual([retention.user.name, retention2.user.name, retention.user.name]);
  });

  test('H3. reassigning is only on Retention Imports, only for Admin / Manager', async () => {
    const { retention2 } = roles;
    // The CPA & Retention Leads page has no reassign controls.
    await visit(roles.admin, '/admin/leads');
    await expect(roles.admin.page.getByRole('tab', { name: /With team/ })).toHaveCount(0);
    await expect(roles.admin.page.getByRole('button', { name: /Reassign/ })).toHaveCount(0);

    for (const key of ['retention', 'retentionManager', 'closer', 'client']) {
      const res = await call(key, 'patch', `/leads/retention/${ret.id}/reassign`, { retentionId: retention2.user.id });
      expect(res.status, `${key} may not reassign`).toBe(403);
    }
    expect((await call('admin', 'patch', `/leads/retention/${ret.id}/reassign`, { retentionId: roles.retention.user.id })).body.error)
      .toBe('Lead is already with this retention person');
    expect((await call('admin', 'patch', `/leads/retention/${ret.id}/reassign`, { retentionId: roles.closer.user.id })).body.error)
      .toBe('Selected retention person is invalid');

    const cpa = (await ok('junior', 'post', '/leads', { closerId: roles.closer.user.id, customerName: `E2E Reassign CPA ${stamp}`, phone: `415${stamp}`, state: 'TX' })).lead;
    expect((await call('admin', 'patch', `/leads/retention/${cpa.id}/reassign`, { retentionId: retention2.user.id })).body.error)
      .toBe('Not a retention lead');
    expect((await current()).retentionId).toBe(roles.retention.user.id);
  });
});
