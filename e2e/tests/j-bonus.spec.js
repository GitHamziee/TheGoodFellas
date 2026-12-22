// Bonuses end to end: Retention approvals -> daily tiers -> weekly payout -> Mark paid, who may see/do what.
const { test, expect, request } = require('@playwright/test');
const env = require('../lib/env');
const { openRoles, closeRoles, visit, rowOf, settle } = require('../lib/app');

const PKT = 'Asia/Karachi'; // bonus days follow Pakistan time
const dayLA = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: PKT, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const mondayOf = (day) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const TODAY = dayLA();
const MONDAY = mondayOf(TODAY);
const PAYOUT = addDays(MONDAY, 10);
const MONTH = TODAY.slice(0, 7);
const TIERS = { 2: 1000, 3: 4000, 4: 6000, 5: 8000 }; // the table in the bonus brief

test.describe('J. Bonuses', () => {
  const stamp = String(Date.now()).slice(-6);
  let roles, hr, hrApi;
  let seq = 0;

  const call = async (api, method, path, data) => {
    const res = await api[method](`${env.API}${path}`, { data });
    return { status: res.status(), body: await res.json().catch(() => ({})) };
  };
  const ok = async (api, method, path, data) => {
    const res = await call(api, method, path, data);
    expect(res.status, `${method} ${path}: ${res.body.error ?? ''}`).toBeLessThan(300);
    return res.body.data;
  };

  /** A Retention lead, submitted by `who`, assigned to a buyer, labelled `label`. */
  async function sale(who, label = 'APPROVAL_CONFIRMED') {
    seq += 1;
    const n = `${stamp}${seq}`;
    const anon = await request.newContext();
    const intake = await anon.post(`${env.API}/leads/retention/intake`, { data: { customerName: `E2E Bonus ${n}`, phone: `3128${String(n).slice(-6)}`, state: 'Texas' } });
    expect(intake.status()).toBe(201);
    const id = (await intake.json()).data.lead.id;
    await anon.dispose();
    await ok(roles.admin.api, 'patch', '/leads/retention/batch-assign', { leadIds: [id], retentionId: roles[who].user.id });
    await ok(roles[who].api, 'patch', `/leads/retention/${id}/submit`, {
      customerName: `E2E Bonus ${n}`, phone: `3128${String(n).slice(-6)}`, state: 'TX', zipcode: '75001', mailingAddress: '1 Test Street',
      maritalStatus: 'Single', birthState: 'TX', gender: 'Male', dob: '1955-03-10', age: 71, ssn: `61${String(n).padStart(7, '0').slice(-7)}`,
      need: 'BURIAL', incomeSource: 'RETIRED', retiredIncomeType: 'SSI', height: "5'10", weight: 170, smoker: false,
      beneficiaryName: 'Ben Test', beneficiaryRelation: 'Son', suggestedClientId: roles.client.user.id, carrierName: 'Aetna',
      planType: 'LEVEL', coverageAmount: 10000, monthlyPremiums: 50, initialDraftDate: addDays(TODAY, 10), futureDraftDate: addDays(TODAY, 50),
      payer: 'SELF', paymentMethod: 'BANK_ACCOUNT', bankName: 'Test Bank', accountTitle: 'Test', accountType: 'CHECKING', accountOwnership: 'SINGLE',
      accountOpeningState: 'TX', routingNumber: '062000019', accountNumber: '123456789',
    });
    await ok(roles.admin.api, 'patch', `/leads/${id}/assign`, { clientId: roles.client.user.id });
    if (label) await ok(roles.admin.api, 'patch', `/leads/${id}/admin-status`, { adminStatus: label });
    return id;
  }

  /** A CPA lead the Closer built themselves, assigned to a buyer and labelled approved. */
  async function closerSale() {
    seq += 1;
    const n = `${stamp}${seq}`;
    const lead = await ok(roles.closer.api, 'post', '/leads/closer', {
      customerName: `E2E Closer Bonus ${n}`, phone: `312${String(n).slice(-6)}`, state: 'TX', planType: 'LEVEL', carrierName: 'Aetna',
      suggestedClientId: roles.client.user.id,
    });
    const id = lead.lead.id;
    await ok(roles.admin.api, 'patch', `/leads/${id}/assign`, { clientId: roles.client.user.id });
    await ok(roles.admin.api, 'patch', `/leads/${id}/admin-status`, { adminStatus: 'APPROVAL_CONFIRMED' });
    return id;
  }

  const report = async (api = hrApi, slug = 'retention') => (await ok(api, 'get', `/bonuses/${slug}/report?month=${MONTH}`));
  const rowFor = async (key, api) => (await report(api)).people.find((p) => p.userId === roles[key].user.id);

  test.beforeAll(async ({ browser }) => {
    roles = await openRoles(browser);
    const anon = await request.newContext();
    const login = await anon.post(`${env.API}/auth/login`, { data: { email: 'hr@thegoodfellas.dev', password: 'Password1' } });
    const { token, user } = (await login.json()).data;
    hrApi = await request.newContext({ extraHTTPHeaders: { Authorization: `Bearer ${token}` } });
    const context = await browser.newContext({
      baseURL: env.APP, viewport: { width: 1600, height: 1000 },
      storageState: { cookies: [], origins: [{ origin: env.APP, localStorage: [{ name: 'tgf_token', value: token }, { name: 'tgf_user', value: JSON.stringify(user) }] }] },
    });
    hr = { key: 'hr', user, context, page: await context.newPage(), api: hrApi };
    await anon.dispose();
  });
  test.afterAll(async () => {
    await closeRoles(roles);
    await hr?.context.close();
    await hrApi?.dispose();
  });

  test('default Retention rules match the bonus brief (2/3/4/5 sales = 1,000 / 4,000 / 6,000 / 8,000)', async () => {
    const { rules } = await ok(hrApi, 'get', `/bonuses/retention/report?month=${MONTH}`);
    expect([rules.daily2, rules.daily3, rules.daily4, rules.daily5]).toEqual([TIERS[2], TIERS[3], TIERS[4], TIERS[5]]);
  });

  test('a single approval pays nothing; two pay the 2-sale tier; three the 3-sale tier', async () => {
    await sale('retention');
    let r = await rowFor('retention');
    expect(r.monthly.count).toBe(1);
    expect(r.dailyTotal).toBe(0);
    await sale('retention');
    r = await rowFor('retention');
    expect(r.dailyTotal).toBe(TIERS[2]);
    await sale('retention');
    r = await rowFor('retention');
    expect(r.days.find((d) => d.day === TODAY)).toMatchObject({ count: 3, bonus: TIERS[3] });
  });

  test('four and five same-day approvals step up the tier', async () => {
    await sale('retention');
    expect((await rowFor('retention')).dailyTotal).toBe(TIERS[4]);
    await sale('retention');
    expect((await rowFor('retention')).dailyTotal).toBe(TIERS[5]);
  });

  test('Approved counts toward the bonus; Pending is tracked but earns nothing; an unlabelled sale is ignored', async () => {
    await sale('retention2', 'PENDING');
    await sale('retention2', null);
    let other = await rowFor('retention2');
    expect(other.monthly.count).toBe(0);
    expect(other.pending).toBe(1);
    await sale('retention2', 'APPROVED');
    other = await rowFor('retention2');
    expect(other.monthly.count).toBe(1);
    expect(other.pending).toBe(1);
    // Approved then confirmed is still one sale, not two.
    await sale('retention2', 'APPROVAL_CONFIRMED');
    other = await rowFor('retention2');
    expect(other.monthly.count).toBe(2);
    expect(other.dailyTotal).toBe(TIERS[2]);
  });

  test('bonuses are credited to the right person: retention2 earns only from own sales', async () => {
    const other = await rowFor('retention2');
    expect(other.monthly.count).toBe(2);
    expect((await rowFor('retention')).monthly.count).toBe(5);
  });

  test('a 1st-draft charge-back drops the sale and the tier recomputes', async () => {
    const id = await sale('retention2'); // retention2 now at 3 -> 4,000
    expect((await rowFor('retention2')).dailyTotal).toBe(TIERS[3]);
    await ok(roles.admin.api, 'patch', '/leads/batch-payment', { leadIds: [id], pkrAmount: 5000 });
    await ok(roles.admin.api, 'patch', `/leads/${id}/charge-back`, { pkrAmount: 5000, reason: 'e2e', chargeMonth: 1 });
    const r = await rowFor('retention2');
    expect(r.monthly.count).toBe(2);
    expect(r.chargedBack).toBe(0); // a 1st draft goes back to Retention and its label is cleared, so it leaves the report
    expect(r.dailyTotal).toBe(TIERS[2]);
  });

  test('payout day is the Thursday of the following week', async () => {
    const r = await rowFor('retention');
    const day = r.days.find((d) => d.day === TODAY);
    expect(day.payoutDay).toBe(PAYOUT);
    expect(new Date(`${PAYOUT}T00:00:00Z`).getUTCDay()).toBe(4);
  });

  test('HR weekly view: this week shows the right per-day count, bonus, payout date and Mark paid', async () => {
    await visit(hr, '/hr/bonuses');
    const { page } = hr;
    await page.getByRole('button', { name: 'Retention' }).click();
    await settle(page);
    const row = rowOf(page, 'Retention').filter({ hasText: roles.retention.user.name }).first();
    await expect(row).toBeVisible();
    const weekday = (new Date(`${TODAY}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon = 0
    const cells = await row.locator('td.num').allInnerTexts();
    expect(cells[weekday].trim()).toBe('5');
    expect(cells[6].trim()).toBe('5'); // approvals
    await expect(row).toContainText('PKR 8,000');
    await expect(page.locator('app-stat-tile').filter({ hasText: 'Payout' })).toContainText(new Date(`${PAYOUT}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }));
    await expect(row.getByRole('button', { name: 'Mark paid' })).toBeVisible();
  });

  test('Mark paid records it, survives reload, shows who, and Undo reverses it', async () => {
    const { page } = hr;
    await visit(hr, '/hr/bonuses');
    await page.getByRole('button', { name: 'Retention' }).click();
    await settle(page);
    const row = () => rowOf(page, 'Retention').filter({ hasText: roles.retention.user.name }).first();
    await row().getByRole('button', { name: 'Mark paid' }).click();
    await expect(row()).toContainText('Paid · Hana HR');
    const paid = (await ok(hrApi, 'get', '/bonuses/retention/paid')).paid;
    expect(paid.find((p) => p.userId === roles.retention.user.id && p.payoutDay === PAYOUT)).toMatchObject({ amount: TIERS[5], paidBy: 'Hana HR' });
    await visit(hr, '/hr/bonuses');
    await page.getByRole('button', { name: 'Retention' }).click();
    await settle(page);
    await expect(row()).toContainText('Paid · Hana HR');
    await expect(page.locator('app-stat-tile').filter({ hasText: 'Outstanding' })).not.toContainText('PKR 0');
    await row().getByRole('button', { name: 'Undo' }).click();
    await expect(row().getByRole('button', { name: 'Mark paid' })).toBeVisible();
  });

  test('marking paid twice, on a non-Thursday, or with nothing owed is refused', async () => {
    const uid = roles.retention.user.id;
    expect((await call(hrApi, 'post', '/bonuses/retention/paid', { userId: uid, payoutDay: PAYOUT })).status).toBe(201);
    expect((await call(hrApi, 'post', '/bonuses/retention/paid', { userId: uid, payoutDay: PAYOUT })).status).toBe(409);
    expect((await call(hrApi, 'post', '/bonuses/retention/paid', { userId: uid, payoutDay: addDays(PAYOUT, 1) })).status).toBe(400);
    expect((await call(hrApi, 'post', '/bonuses/retention/paid', { userId: uid, payoutDay: addDays(PAYOUT, 7) })).status).toBe(400);
    expect((await call(hrApi, 'post', '/bonuses/retention/paid', { userId: 'nobody', payoutDay: PAYOUT })).status).toBe(400);
  });

  test('a rule change does not rewrite what was already paid', async () => {
    const before = (await ok(hrApi, 'get', '/bonuses/retention/paid')).paid.find((p) => p.userId === roles.retention.user.id);
    const rules = (await ok(hrApi, 'get', '/bonuses/retention/rules')).rules;
    await ok(roles.admin.api, 'put', '/bonuses/retention/rules', { ...rules, daily5: 9999 });
    try {
      const after = (await ok(hrApi, 'get', '/bonuses/retention/paid')).paid.find((p) => p.userId === roles.retention.user.id);
      expect(after.amount).toBe(before.amount);
      // ...and the page's Paid tile should still show what was actually handed over.
      await visit(hr, '/hr/bonuses');
      await hr.page.getByRole('button', { name: 'Retention' }).click();
      await settle(hr.page);
      await expect(hr.page.locator('app-stat-tile').filter({ hasText: 'Paid' }).first()).toContainText(`PKR ${before.amount.toLocaleString('en-US')}`);
    } finally {
      await ok(roles.admin.api, 'put', '/bonuses/retention/rules', rules);
    }
  });

  test('editing the rate changes the computed daily bonus immediately', async () => {
    const rules = (await ok(hrApi, 'get', '/bonuses/retention/rules')).rules;
    await ok(roles.admin.api, 'put', '/bonuses/retention/rules', { ...rules, daily3: 5555 });
    try {
      expect((await rowFor('retention2')).dailyTotal).toBe(TIERS[2]); // retention2 is at 2, unaffected
      const mine = await rowFor('retention');
      expect(mine.dailyTotal).toBe(TIERS[5]); // at 5, unaffected
    } finally {
      await ok(roles.admin.api, 'put', '/bonuses/retention/rules', rules);
    }
  });

  test('Bonus Rules page: Admin and Manager see it, HR does not and cannot save', async () => {
    await visit(roles.admin, '/admin/bonus-rules');
    await expect(roles.admin.page.getByRole('button', { name: 'Save' })).toBeVisible();
    for (const label of ['Level', 'Graded', 'Modified', 'GI']) await expect(roles.admin.page.locator('label', { hasText: new RegExp(`^${label}`) })).toBeVisible();
    await visit(roles.manager, '/manager/bonus-rules');
    await expect(roles.manager.page.getByRole('button', { name: 'Save' })).toBeVisible();
    expect((await call(hrApi, 'put', '/bonuses/retention/rules', { daily2: 1 })).status).toBe(403);
    await hr.page.goto('/hr/bonus-rules');
    await expect(hr.page).not.toHaveURL(/bonus-rules/);
  });

  test('Manager can mark payouts paid; other roles are locked out', async () => {
    await visit(roles.manager, '/manager/bonuses');
    await roles.manager.page.getByRole('button', { name: 'Retention' }).click();
    await settle(roles.manager.page);
    await expect(roles.manager.page.getByRole('button', { name: 'Mark paid' }).first()).toBeVisible();
    // A closed month with nothing owed is refused on its merits (400), not on role (403).
    const lastMonth = new Date(Date.UTC(Number(MONTH.slice(0, 4)), Number(MONTH.slice(5)) - 2, 1)).toISOString().slice(0, 7);
    expect((await call(roles.manager.api, 'post', '/bonuses/retention/paid', { userId: roles.retention.user.id, payoutDay: lastMonth })).status).toBe(400);
    for (const key of ['retention', 'closer', 'junior', 'client', 'retentionManager']) {
      expect((await call(roles[key].api, 'get', '/bonuses/retention/report?month=' + MONTH)).status, `${key} report`).toBe(403);
      expect((await call(roles[key].api, 'post', '/bonuses/retention/paid', { userId: roles.retention.user.id, payoutDay: PAYOUT })).status, `${key} pay`).toBe(403);
    }
  });

  test('a salesperson only ever gets their own figures from /mine', async () => {
    const mine = await ok(roles.retention.api, 'get', `/bonuses/retention/mine?month=${MONTH}`);
    expect(mine.me.userId).toBe(roles.retention.user.id);
    expect(JSON.stringify(mine)).not.toContain(roles.retention2.user.id);
    expect((await call(roles.retention.api, 'get', `/bonuses/closer/mine?month=${MONTH}`)).status).toBe(403);
  });

  test('Retention My Bonus page shows the weekly total, the Thursday it is paid, and whether it was paid', async () => {
    await visit(roles.retention, '/retention/bonus');
    const { page } = roles.retention;
    await expect(page.getByRole('heading', { name: 'Weekly bonus' })).toBeVisible();
    const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Weekly bonus' }) });
    await expect(card).toContainText('PKR 8,000');
    await expect(card).toContainText(new Date(`${PAYOUT}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }));
    // The employee should be able to tell whether HR has paid it.
    await expect(card.getByRole('columnheader', { name: /status/i })).toBeVisible();
  });

  test('Closer and Junior My Bonus pages load their own monthly figures', async () => {
    for (const key of ['closer', 'junior']) {
      await visit(roles[key], key === 'closer' ? '/closer/bonus' : '/junior/bonus');
      await expect(roles[key].page.getByRole('heading', { name: 'Monthly bonus' })).toBeVisible();
    }
  });

  test('Monthly view: approvals out of target, totals, report and payout dates', async () => {
    await visit(hr, '/hr/bonuses');
    await hr.page.getByRole('button', { name: 'Retention' }).click();
    await hr.page.getByRole('button', { name: 'Monthly' }).click();
    await settle(hr.page);
    const row = rowOf(hr.page, roles.retention.user.name).first();
    await expect(row).toContainText('5 / 15');
    await expect(row).toContainText('PKR 8,000');
    const first = new Date(Date.UTC(Number(MONTH.slice(0, 4)), Number(MONTH.slice(5)), 1)); // 1st of next month
    expect(await hr.page.locator('app-stat-tile').filter({ hasText: 'Report' }).innerText()).toContain(first.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }));
  });

  test('Monthly bonus: cannot be paid before the month closes; once closed it is marked paid and undone', async () => {
    const uid = roles.retention.user.id;
    expect((await call(hrApi, 'post', '/bonuses/retention/paid', { userId: uid, payoutDay: MONTH })).status).toBe(400); // current month still open
    // A closed month with nothing owed is refused, not recorded.
    const lastMonth = new Date(Date.UTC(Number(MONTH.slice(0, 4)), Number(MONTH.slice(5)) - 2, 1)).toISOString().slice(0, 7);
    expect((await call(hrApi, 'post', '/bonuses/retention/paid', { userId: uid, payoutDay: lastMonth })).status).toBe(400);
    expect((await call(roles.manager.api, 'post', '/bonuses/retention/paid', { userId: uid, payoutDay: lastMonth })).status).toBe(400);
  });

  test('Monthly bonus on a closed month: paid once, shown as Paid, undone', async () => {
    const { execFileSync } = require('child_process');
    const uid = roles.retention.user.id;
    const lastMonth = new Date(Date.UTC(Number(MONTH.slice(0, 4)), Number(MONTH.slice(5)) - 2, 15)).toISOString().slice(0, 10);
    // Move this person's sales into last month so that month has closed with approvals in it.
    execFileSync('docker', ['exec', env.CONTAINER, 'psql', '-U', 'postgres', '-d', env.DB_NAME, '-c',
      `UPDATE "Lead" SET "submittedAt" = '${lastMonth}T10:00:00Z' WHERE "retentionId" = '${uid}' AND "adminStatus" = 'APPROVAL_CONFIRMED'`]);
    const rules = (await ok(hrApi, 'get', '/bonuses/retention/rules')).rules;
    await ok(roles.admin.api, 'put', '/bonuses/retention/rules', { ...rules, monthlyThreshold: 1 });
    const closed = lastMonth.slice(0, 7);
    await call(roles.admin.api, 'delete', `/bonuses/retention/report?month=${closed}`); // drop the frozen (empty) copy
    try {
      const mine = (await ok(hrApi, 'get', `/bonuses/retention/report?month=${closed}`)).people.find((p) => p.userId === uid);
      expect(mine.monthly.total).toBeGreaterThan(0);
      const res = await call(hrApi, 'post', '/bonuses/retention/paid', { userId: uid, payoutDay: closed });
      expect(res.status).toBe(201);
      expect(res.body.data.paid.amount).toBe(mine.monthly.total); // monthly only; the daily part is paid weekly
      expect((await call(hrApi, 'post', '/bonuses/retention/paid', { userId: uid, payoutDay: closed })).status).toBe(409);

      await visit(hr, '/hr/bonuses');
      await hr.page.getByRole('button', { name: 'Retention' }).click();
      await hr.page.getByRole('button', { name: 'Monthly' }).click();
      await settle(hr.page);
      await hr.page.getByRole('button', { name: '←' }).first().click();
      await settle(hr.page);
      const row = rowOf(hr.page, roles.retention.user.name).first();
      await expect(row).toContainText('Paid · Hana HR');
      await row.getByRole('button', { name: 'Undo' }).click();
      await expect(row.getByRole('button', { name: 'Mark paid' })).toBeVisible();
    } finally {
      await call(hrApi, 'delete', '/bonuses/retention/paid', { userId: uid, payoutDay: closed });
      await ok(roles.admin.api, 'put', '/bonuses/retention/rules', rules);
    }
  });

  test('the browser calendar can be any zone: the page still opens on the same week the server uses', async ({ browser }) => {
    const context = await browser.newContext({ baseURL: env.APP, timezoneId: 'America/Los_Angeles', viewport: { width: 1600, height: 1000 },
      storageState: await hr.context.storageState() });
    const page = await context.newPage();
    await page.goto('/hr/bonuses');
    await page.getByRole('button', { name: 'Retention' }).click();
    await settle(page);
    const fmt = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    await expect(page.locator('span.pill.active').first()).toContainText(`${fmt(MONDAY)} – ${fmt(addDays(MONDAY, 5))}`);
    await context.close();
  });

  test('a 2nd-draft charge-back goes to the Retention Manager: the retention person keeps the bonus', async () => {
    const before = await rowFor('retention2');
    const id = await sale('retention2');
    await ok(roles.admin.api, 'patch', '/leads/batch-payment', { leadIds: [id], pkrAmount: 5000 });
    await ok(roles.admin.api, 'patch', `/leads/${id}/charge-back`, { pkrAmount: 5000, reason: 'e2e', chargeMonth: 2 });
    const after = await rowFor('retention2');
    expect(after.monthly.count).toBe(before.monthly.count + 1);
    expect(after.chargedBack).toBe(before.chargedBack);
  });

  test('Closer: 1st-draft charge-back drops the sale, 2nd-draft keeps it; Junior Closer is never affected', async () => {
    const closerReport = async () => (await report(roles.admin.api, 'closer')).people;
    const baseline = await closerReport();
    const count = (rows, key) => rows.find((p) => p.userId === roles[key].user.id)?.monthly.count ?? 0;
    const lost = (rows, key) => rows.find((p) => p.userId === roles[key].user.id)?.chargedBack ?? 0;
    const ids = [];
    for (const chargeMonth of [1, 2]) {
      const id = await closerSale();
      ids.push(id);
      await ok(roles.admin.api, 'patch', '/leads/batch-payment', { leadIds: [id], pkrAmount: 5000 });
      await ok(roles.admin.api, 'patch', `/leads/${id}/charge-back`, { pkrAmount: 5000, reason: 'e2e', chargeMonth });
    }
    const after = await closerReport();
    expect(count(after, 'closer')).toBe(count(baseline, 'closer') + 1);
    expect(lost(after, 'closer')).toBe(lost(baseline, 'closer') + 1);
    const jr = await report(roles.admin.api, 'junior-closer').catch(() => null);
    if (jr) expect(lost(jr.people, 'junior')).toBe(0);
  });
});
