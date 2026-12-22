// Resources > Carriers: create / read / update / delete, validation, search, and who may do what.
const { test, expect, request } = require('@playwright/test');
const env = require('../lib/env');
const { openRoles, closeRoles, settle } = require('../lib/app');

test.describe.configure({ mode: 'serial' });

const NAME = 'E2E Securico';
let roles;
const pageErrors = [];

test.beforeAll(async ({ browser }) => {
  roles = await openRoles(browser);
  for (const r of Object.values(roles)) r.page.on('pageerror', (e) => pageErrors.push(`${r.key}: ${e.message}`));
});
test.afterAll(async () => closeRoles(roles));

const open = async (role, path) => {
  await role.page.goto(path);
  await settle(role.page);
};
const modal = (page) => page.locator('app-modal');
const save = (page) => modal(page).getByRole('button', { name: 'Save', exact: true });
const choice = (page, label) => modal(page).locator('.choice').filter({ hasText: label });
const chip = (page, code) => modal(page).locator('.state-chip').getByText(code, { exact: true });
const mode = (page, m) => modal(page).locator(`.paint button[data-mode="${m}"]`).click();
const panel = (page, name = NAME) => page.locator('.panel').filter({ hasText: name });
const expand = async (page, name = NAME) => {
  const head = panel(page, name).locator('.panel-head');
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
};

async function addProduct(page, heading, comment) {
  const editors = modal(page).locator('.editor');
  const before = await editors.count();
  await modal(page).locator('.editor-add').click();
  await expect(editors).toHaveCount(before + 1);
  await editors.nth(before).getByLabel('Product heading').fill(heading);
  await editors.nth(before).getByLabel('Product comment').fill(comment);
}

const apiCarriers = async (role) => (await (await role.api.get(`${env.API}/carriers`)).json()).data.carriers;

test('admin: starts empty and reaches the page from the Resources menu', async () => {
  const { page } = roles.admin;
  await open(roles.admin, '/admin/dashboard');
  await page.getByText('Resources', { exact: true }).click();
  await page.getByRole('link', { name: 'Carriers' }).click();
  await expect(page).toHaveURL(/\/admin\/carriers$/);
  await expect(page.getByText('No carriers yet')).toBeVisible();
});

test('admin: creates a carrier with every field', async () => {
  const { page } = roles.admin;
  await page.getByRole('button', { name: 'Add Carrier' }).click();
  await expect(save(page)).toBeDisabled();
  await modal(page).getByLabel('Carrier name').fill('   ');
  await expect(save(page)).toBeDisabled();
  await modal(page).getByLabel('Carrier name').fill(NAME);

  for (const label of ['Voice Authorization', 'OTP', 'Email Signature', 'Text Signature']) await choice(page, label).click();
  await choice(page, 'Text Signature').click(); // toggled back off
  await expect(choice(page, 'Text Signature')).toHaveAttribute('aria-pressed', 'false');
  await choice(page, 'Routing and Account number').click();
  await choice(page, 'Direct Express card').click();

  await addProduct(page, 'Preferred', 'Age 50-80\nFace Amount: $5,000 – $30,000');
  await addProduct(page, 'Graded', '');
  await addProduct(page, '', ''); // an untouched row is dropped, not rejected

  await chip(page, 'AL').click();
  await chip(page, 'TX').click();
  await mode(page, 'denied');
  await chip(page, 'CA').click();
  await chip(page, 'NY').click();
  await chip(page, 'NY').click(); // same mode again unsets
  await mode(page, 'approved');
  await chip(page, 'CA').click(); // moves denied -> approved
  await mode(page, 'denied');
  await chip(page, 'CA').click(); // and back
  await expect(modal(page).locator('.block-head')).toContainText('2 approved');
  await expect(modal(page).locator('.block-head')).toContainText('1 denied');

  await modal(page).getByLabel('Additional notes').fill('<img src=x onerror=alert(1)> California unavailable.');
  await save(page).click();
  await expect(modal(page)).toHaveCount(0);

  const [saved] = await apiCarriers(roles.admin);
  expect(saved).toMatchObject({
    name: NAME,
    authorizationTypes: ['VOICE', 'OTP', 'EMAIL_SIGNATURE'],
    approvedStates: ['Alabama', 'Texas'],
    deniedStates: ['California'],
    acceptedPayments: ['ROUTING_ACCOUNT', 'DIRECT_EXPRESS'],
    products: [
      { heading: 'Preferred', comment: 'Age 50-80\nFace Amount: $5,000 – $30,000' },
      { heading: 'Graded', comment: '' },
    ],
  });
});

test('admin: details survive a reload, and typed markup stays text', async () => {
  const { page } = roles.admin;
  await open(roles.admin, '/admin/carriers');
  await expect(panel(page).locator('.coverage')).toContainText('2 approved');
  await expect(panel(page).locator('.chip-product')).toHaveText(['Preferred', 'Graded']);
  await expand(page);
  const body = panel(page).locator('.panel-body');
  await expect(body.locator('.tag--auth')).toHaveText(['Voice Authorization', 'OTP', 'Email Signature']);
  await expect(body.locator('app-state-map [aria-label="Texas: approved"]')).toBeVisible();
  await expect(body.locator('app-state-map [aria-label="California: denied"]')).toBeVisible();
  await expect(body.locator('app-state-map [aria-label="New York: not set"]')).toBeVisible();
  await expect(body.locator('.product h4')).toHaveText([/Preferred/, /Graded/]);
  await expect(body.locator('.pay-group').first().locator('li')).toHaveCount(2);
  await expect(body.locator('.pay-group--no li')).toHaveCount(3);
  await expect(body.locator('.notes')).toContainText('<img src=x onerror=alert(1)>');
  await expect(body.locator('.notes img')).toHaveCount(0);
});

test('admin: duplicate name and headingless product are refused with a message', async () => {
  const { page } = roles.admin;
  await page.getByRole('button', { name: 'Add Carrier' }).click();
  await modal(page).getByLabel('Carrier name').fill(NAME.toUpperCase());
  await save(page).click();
  await expect(modal(page).locator('.error')).toHaveText('A carrier with this name already exists');

  await modal(page).getByLabel('Carrier name').fill('E2E Other');
  await addProduct(page, '', 'comment without a heading');
  await save(page).click();
  await expect(modal(page).locator('.error')).toHaveText('Every product needs a heading');
  await modal(page).getByRole('button', { name: 'Cancel' }).click();
  expect(await apiCarriers(roles.admin)).toHaveLength(1);
});

test('admin: cancel discards edits; save applies them', async () => {
  const { page } = roles.admin;
  await expand(page);
  const edit = panel(page).getByRole('button', { name: 'Edit' });

  await edit.click();
  await expect(modal(page).getByLabel('Carrier name')).toHaveValue(NAME);
  await expect(modal(page).locator('.editor')).toHaveCount(2);
  await expect(choice(page, 'OTP')).toHaveAttribute('aria-pressed', 'true');
  await modal(page).getByRole('button', { name: 'Reset' }).click();
  await modal(page).getByRole('button', { name: 'Remove product' }).first().click();
  await choice(page, 'OTP').click();
  await modal(page).getByRole('button', { name: 'Cancel' }).click();
  expect((await apiCarriers(roles.admin))[0]).toMatchObject({ approvedStates: ['Alabama', 'Texas'] });
  await expect(panel(page).locator('.tag--auth')).toHaveCount(3);

  await edit.click();
  await expect(modal(page).locator('.editor')).toHaveCount(2);
  await modal(page).getByRole('button', { name: 'Approve rest' }).click();
  await expect(modal(page).locator('.block-head')).toContainText('49 approved');
  await modal(page).getByRole('button', { name: 'Reset' }).click();
  await modal(page).getByRole('button', { name: 'Deny rest' }).click();
  await expect(modal(page).locator('.block-head')).toContainText('50 denied');
  await modal(page).getByRole('button', { name: 'Remove product' }).first().click();
  await save(page).click();
  await expect(modal(page)).toHaveCount(0);
  const [saved] = await apiCarriers(roles.admin);
  expect(saved.deniedStates).toHaveLength(50);
  expect(saved.approvedStates).toHaveLength(0);
  expect(saved.products.map((p) => p.heading)).toEqual(['Graded']);
});

test('manager: can add; search matches carrier name and product heading', async () => {
  const { page } = roles.manager;
  await open(roles.manager, '/manager/carriers');
  await page.getByRole('button', { name: 'Add Carrier' }).click();
  await modal(page).getByLabel('Carrier name').fill('E2E TransAmerica');
  await addProduct(page, 'Express Select', 'Age 18-80');
  await save(page).click();
  await expect(page.locator('.panel')).toHaveCount(2);

  const box = page.getByRole('searchbox');
  await box.fill('transam');
  await expect(page.locator('.panel')).toHaveCount(1);
  await box.fill('graded');
  await expect(page.locator('.panel')).toContainText(NAME);
  await box.fill('zzz-nothing');
  await expect(page.getByText('No carriers match')).toBeVisible();
});

test('closer and retention: view only', async () => {
  for (const [key, path] of [['closer', '/closer/carriers'], ['retention', '/retention/carriers']]) {
    const { page } = roles[key];
    await open(roles[key], path);
    await expect(page.locator('.panel')).toHaveCount(2);
    await expand(page);
    await expect(panel(page).locator('.panel-body')).toBeVisible();
    for (const name of ['Add Carrier', 'Edit', 'Delete']) await expect(page.getByRole('button', { name })).toHaveCount(0);
  }
});

test('an open page picks up a new carrier without a reload', async () => {
  const res = await roles.admin.api.post(`${env.API}/carriers`, { data: { name: 'E2E Live' } });
  expect(res.status()).toBe(201);
  await expect(roles.closer.page.locator('.panel')).toHaveCount(3);
  const { id } = (await res.json()).data.carrier;
  expect((await roles.admin.api.delete(`${env.API}/carriers/${id}`)).status()).toBe(200);
  await expect(roles.closer.page.locator('.panel')).toHaveCount(2);
});

test('API: permissions are enforced by the server', async () => {
  const [{ id }] = await apiCarriers(roles.admin);
  const anon = await request.newContext();
  expect((await anon.get(`${env.API}/carriers`)).status()).toBe(401);
  await anon.dispose();

  for (const key of ['junior', 'client', 'teamlead', 'qaJunior', 'qaCloser', 'qaRetention', 'retentionManager']) {
    expect((await roles[key].api.get(`${env.API}/carriers`)).status(), `${key} read`).toBe(403);
  }
  for (const key of ['closer', 'retention', 'junior', 'client']) {
    const { api } = roles[key];
    expect((await api.post(`${env.API}/carriers`, { data: { name: 'nope' } })).status(), `${key} create`).toBe(403);
    expect((await api.patch(`${env.API}/carriers/${id}`, { data: { name: 'nope' } })).status(), `${key} update`).toBe(403);
    expect((await api.delete(`${env.API}/carriers/${id}`)).status(), `${key} delete`).toBe(403);
  }
  expect(await apiCarriers(roles.admin)).toHaveLength(2);
});

test('API: bad input is rejected, never a server error', async () => {
  const bad = [
    {},
    { name: 42 },
    { name: 'x'.repeat(81) },
    { name: 'A', authorizationTypes: ['FAX'] },
    { name: 'A', authorizationTypes: 'OTP' },
    { name: 'A', acceptedPayments: ['CASH'] },
    { name: 'A', approvedStates: ['Narnia'] },
    { name: 'A', approvedStates: ['Texas'], deniedStates: ['Texas'] },
    { name: 'A', products: [null] },
    { name: 'A', products: [{ heading: 'h', comment: 5 }] },
    { name: 'A', products: Array(31).fill({ heading: 'h' }) },
    { name: 'A', notes: 'x'.repeat(4001) },
  ];
  for (const data of bad) {
    const res = await roles.admin.api.post(`${env.API}/carriers`, { data });
    expect(res.status(), JSON.stringify(data).slice(0, 80)).toBe(400);
  }
  expect((await roles.admin.api.patch(`${env.API}/carriers/missing`, { data: { name: 'A' } })).status()).toBe(404);
  expect((await roles.admin.api.delete(`${env.API}/carriers/missing`)).status()).toBe(404);
  expect(await apiCarriers(roles.admin)).toHaveLength(2);
});

test('narrow screen: nothing spills sideways', async () => {
  const { page } = roles.admin;
  await page.setViewportSize({ width: 390, height: 800 });
  await open(roles.admin, '/admin/carriers');
  const overflow = (selector) => page.locator(selector).evaluate((e) => e.scrollWidth - e.clientWidth);
  await expand(page);
  expect(await overflow('.page'), 'page').toBeLessThanOrEqual(1);
  await panel(page).getByRole('button', { name: 'Edit' }).click();
  expect(await overflow('app-modal .body'), 'form').toBeLessThanOrEqual(1);
  await modal(page).getByRole('button', { name: 'Cancel' }).click();
  await page.setViewportSize({ width: 1600, height: 1000 });
});

test('admin: delete asks first, then removes', async () => {
  const { page } = roles.admin;
  await open(roles.admin, '/admin/carriers');
  await expand(page);
  const del = panel(page).getByRole('button', { name: 'Delete' });
  page.once('dialog', (d) => d.dismiss());
  await del.click();
  await expect(page.locator('.panel')).toHaveCount(2);
  page.once('dialog', (d) => d.accept());
  await del.click();
  await expect(page.locator('.panel')).toHaveCount(1);
  expect((await apiCarriers(roles.admin)).map((c) => c.name)).toEqual(['E2E TransAmerica']);
});

test('no uncaught page errors along the way', () => {
  expect(pageErrors).toEqual([]);
});
