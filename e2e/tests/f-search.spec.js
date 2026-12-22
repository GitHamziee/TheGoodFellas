// Every lead search box finds a lead by phone (dashed or bare) and by Lead ID.
// Each screen gets its own target + decoy, inserted straight into the e2e database.
const { test, expect } = require('@playwright/test');
const path = require('path');
const env = require('../lib/env');
const { openRoles, closeRoles, settle } = require('../lib/app');
const { PrismaClient } = require(path.resolve(__dirname, '../../server/node_modules/@prisma/client'));

const prisma = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
const id = {};
let roles;
let n = 0;

async function pair(data, extra) {
  const out = [];
  for (const kind of ['Target', 'Decoy']) {
    n += 1;
    const tail = String(1000 + n * 37).slice(-4);
    const lead = await prisma.lead.create({
      data: {
        customerName: `Srch ${kind} ${n}`,
        phone: `${kind === 'Target' ? '415' : '628'}-${String(200 + n)}-${tail}`,
        clientLeadId: `${kind === 'Target' ? 'AG' : 'ZZ'}-LID${5000 + n}`,
        state: 'TX',
        ...data,
      },
    });
    if (extra) await extra(lead);
    out.push(lead);
  }
  return out;
}

const chargeBack = (lead) =>
  prisma.chargeBack.create({ data: { leadId: lead.id, clientId: id.client, pkrAmount: 1000, reason: 'e2e', chargeMonth: 2 } });
const review = (role, reviewer) => (lead) =>
  prisma.leadReview.create({ data: { leadId: lead.id, reviewerId: id[reviewer], role, outcome: 'PASS' } });

const retention = () => ({ leadType: 'RETENTION', retentionId: id.retention });
const cpa = () => ({ juniorCloserId: id.junior, closerId: id.closer });

const clickTab = (name) => async (page) => page.getByRole('tab', { name }).click();

// [title, role, path, seed, { phone: false } for masked lists, prepare]
const SCREENS = () => {
  const list = [];
  const add = (title, role, url, seed, opts = {}) => list.push({ title, role, url, seed, ...opts });
  const accepted = () => pair({ ...retention(), status: 'ACCEPTED', clientId: id.client });
  const charged = () => pair({ ...retention(), status: 'CHARGED_BACK' }, chargeBack);

  for (const r of ['admin', 'manager']) {
    add(`${r} Leads - To do`, r, `/${r}/leads`, () => pair({ ...cpa(), status: 'SUBMITTED' }));
    add(`${r} Leads - History`, r, `/${r}/leads`, () => pair({ ...cpa(), status: 'ACCEPTED', clientId: id.client }), { prepare: clickTab(/^History/), placeholder: 'Search name, phone, state or Lead ID' });
    add(`${r} CPL Leads`, r, `/${r}/cpl-leads`, () => pair({ leadType: 'CPL', juniorCloserId: id.junior, status: 'SUBMITTED' }));
    add(`${r} Callbacks`, r, `/${r}/callbacks`, () => pair({ ...retention(), status: 'NEW', callbackById: id.retention, callbackAt: new Date() }));
    add(`${r} Drafts`, r, `/${r}/drafts`, () => pair({ closerId: id.closer, status: 'DRAFT', draftReason: 'OTHER', draftReasonNote: 'e2e' }));
    add(`${r} Retention Leads`, r, `/${r}/retention`, () => pair({ leadType: 'RETENTION', status: 'NEW' }));
    add(`${r} Retention History`, r, `/${r}/retention-history`, accepted, { phone: false });
    add(`${r} Charge Backs`, r, `/${r}/charge-backs`, charged);
    add(`${r} QA transfer report (retention)`, r, `/${r}/qa-reports/transfer-retention`, () => pair({ ...retention(), status: 'SUBMITTED' }), {
      phone: false,
      prepare: (page) => page.getByText(/^Awaiting QA\s*\d+$/).last().click(),
      placeholder: 'Search customer, person, state or Lead ID…',
    });
  }

  add('retention Leads queue', 'retention', '/retention/leads', () => pair({ ...retention(), status: 'NEW' }), { phone: false });
  add('retention History', 'retention', '/retention/history', accepted, { phone: false });
  add('retention manager queue', 'retentionManager', '/retention-manager/queue', charged);
  add('retention manager charge backs', 'retentionManager', '/retention-manager/charge-backs', charged);
  add('retention manager My History', 'retentionManager', '/retention-manager/history', () =>
    pair({ ...retention(), status: 'SUBMITTED' }, (l) => prisma.leadEvent.create({ data: { leadId: l.id, type: 'EDITED', actorId: id.retentionManager } })), { phone: false });
  add('closer Drafts', 'closer', '/closer/drafts', () => pair({ closerId: id.closer, status: 'DRAFT', draftReason: 'OTHER', draftReasonNote: 'e2e' }));
  add('closer Re-Writes', 'closer', '/closer/returned', () => pair({ ...cpa(), status: 'RETURNED_TO_CLOSER', returnReason: 'e2e' }));
  add('client lead history', 'client', '/client/cpa-leads', () => pair({ ...cpa(), status: 'ACCEPTED', clientId: id.client }));
  add('QA retention review queue', 'qaRetention', '/qa-retention/review-queue', () => pair({ ...retention(), status: 'SUBMITTED' }));
  add('QA retention review history', 'qaRetention', '/qa-retention/review-history', () => pair({ ...retention(), status: 'SUBMITTED' }, review('QA_RETENTION', 'qaRetention')));
  add('admin Expenses', 'admin', '/admin/expenses', () =>
    pair({ ...retention(), status: 'ACCEPTED', clientId: id.client, paymentStatus: 'PAID' }, async (l) => {
      await prisma.lead.update({ where: { id: l.id }, data: { incomePayment: { create: { pkrAmount: 5000 } } } });
    }), { phone: false });
  return list;
};

const results = [];

test.beforeAll(async ({ browser }) => {
  roles = await openRoles(browser);
  for (const [k, r] of Object.entries(roles)) id[k] = r.user.id;
});
test.afterAll(async () => {
  await closeRoles(roles);
  await prisma.$disconnect();
});

test('every lead search box matches phone with or without dashes, and Lead ID', async () => {
  test.setTimeout(600_000);
  const screens = SCREENS();
  for (const s of screens) {
    await test.step(s.title, async () => {
      const [target, decoy] = await s.seed();
      const { page } = roles[s.role];
      await page.goto(s.url);
      await settle(page);
      if (s.prepare) await s.prepare(page);
      const box = s.placeholder
        ? page.getByPlaceholder(s.placeholder, { exact: true })
        : page.locator('input[type="search"]:visible').first();
      const terms = [target.clientLeadId, target.clientLeadId.toLowerCase()];
      if (s.phone !== false) terms.push(target.phone, target.phone.replace(/-/g, ''));
      const main = page.locator('body');
      try {
        await expect(box).toBeVisible();
        for (const term of terms) {
          await box.fill('');
          await box.fill(term);
          await expect(main.getByText(target.customerName).first(), `"${term}" finds target`).toBeVisible({ timeout: 5000 });
          await expect(main.getByText(decoy.customerName), `"${term}" hides decoy`).toHaveCount(0, { timeout: 5000 });
        }
        await box.fill('NOPE-999999');
        await expect(main.getByText(target.customerName), 'nonsense hides target').toHaveCount(0, { timeout: 5000 });
        results.push(`PASS  ${s.title} (${terms.length} terms)`);
      } catch (e) {
        results.push(`FAIL  ${s.title}: ${e.message.split('\n').slice(0, 3).join(' | ')}`);
        await page.screenshot({ path: `test-results/search-${s.title.replace(/\W+/g, '-')}.png`, fullPage: true });
      }
    });
  }
  console.log(results.join('\n'));
  expect(results.filter((r) => r.startsWith('FAIL'))).toEqual([]);
});

test('directory searches match a phone with or without dashes', async () => {
  const user = await prisma.user.update({ where: { id: id.client2 }, data: { phone: '737-555-014' } });
  const ext = await prisma.externalClient.create({ data: { name: 'Srch External', phone: '737-555-026' } });
  const staff = await prisma.user.update({ where: { id: id.junior }, data: { phone: '737-555-038' } });
  for (const [url, name, phone] of [
    ['/admin/clients', user.name, user.phone],
    ['/admin/team', staff.name, staff.phone],
    ['/admin/external-clients', ext.name, ext.phone],
  ]) {
    const { page } = roles.admin;
    await page.goto(url);
    await settle(page);
    for (const term of [phone, phone.replace(/-/g, '')]) {
      await page.locator('input[type="search"]:visible').first().fill(term);
      await expect(page.getByText(name).first(), `${url} "${term}"`).toBeVisible();
    }
  }
});

test('chat message search matches a number with or without dashes', async () => {
  await prisma.chatMessage.create({ data: { room: 'CLOSERS', senderId: id.closer, body: 'call back 909-555-7788 today' } });
  await prisma.chatMessage.create({ data: { room: 'CLOSERS', senderId: id.closer, body: 'bare number 9095551234 here' } });
  for (const [term, hit] of [['9095557788', '909-555-7788'], ['909-555-7788', '909-555-7788'], ['909-555-1234', '9095551234']]) {
    const res = await roles.closer.api.get(`${env.API}/chat/search?q=${term}`);
    const bodies = (await res.json()).data.results.map((m) => m.body);
    expect(bodies.some((b) => b.includes(hit)), `chat "${term}"`).toBeTruthy();
  }
});
