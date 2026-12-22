const { expect, request } = require('@playwright/test');
const { API, APP } = require('./env');

const USERS = {
  retention2: 'retention2',
  admin: 'admin', manager: 'manager', junior: 'junior', junior2: 'junior2', closer: 'closer', closer2: 'closer2',
  client: 'client', client2: 'client2', teamlead: 'teamlead', qaJunior: 'qa.junior', qaCloser: 'qa.closer',
  qaRetention: 'qa.retention', retention: 'retention', retentionManager: 'retention-manager',
};

/** One logged-in browser context + page + API client per role, so several roles stay open at once. */
async function openRoles(browser) {
  const anon = await request.newContext();
  const roles = {};
  for (const [key, mail] of Object.entries(USERS)) {
    const res = await anon.post(`${API}/auth/login`, { data: { email: `${mail}@thegoodfellas.dev`, password: 'Password1' } });
    expect(res.ok(), `login ${key}`).toBeTruthy();
    const { token, user } = (await res.json()).data;
    const context = await browser.newContext({
      baseURL: APP,
      viewport: { width: 1600, height: 1000 },
      storageState: {
        cookies: [],
        origins: [{ origin: APP, localStorage: [{ name: 'tgf_token', value: token }, { name: 'tgf_user', value: JSON.stringify(user) }] }],
      },
    });
    // Safety net: nothing may reach the dev API.
    await context.route(/\/\/(localhost|127\.0\.0\.1):4000\//, (route) => route.abort());
    const api = await request.newContext({ extraHTTPHeaders: { Authorization: `Bearer ${token}` } });
    roles[key] = { key, user, context, page: await context.newPage(), api };
  }
  await anon.dispose();
  return roles;
}

async function closeRoles(roles) {
  for (const r of Object.values(roles ?? {})) {
    await r.context.close();
    await r.api.dispose();
  }
}

async function apiGet(role, path) {
  const res = await role.api.get(`${API}${path}`);
  return { status: res.status(), text: await res.text() };
}

async function settle(page) {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('app-skeleton-rows')).toHaveCount(0);
}

/** Opens a page and keeps every API body it received, for masking checks. */
async function visit(role, path) {
  const bodies = [];
  const keep = (res) => {
    if (res.url().includes('/api/')) bodies.push(res.text().catch(() => ''));
  };
  role.page.on('response', keep);
  await role.page.goto(path);
  await settle(role.page);
  role.page.off('response', keep);
  expect(new URL(role.page.url()).pathname, `${role.key} stayed on ${path}`).toBe(path);
  return (await Promise.all(bodies)).join('\n');
}

const rowOf = (scope, name) => scope.locator('tr, .feed-row, .qq-row, .ledger-row').filter({ hasText: name });

/** Status + tracking badge texts inside a row, in order. */
const badges = async (row) =>
  (await row.locator('app-status-badge, app-admin-status-badge').allInnerTexts()).map((t) => t.trim()).filter(Boolean);

/** Narrows a list with its search box (so pagination can't hide the lead). */
async function search(scope, name) {
  const box = scope.locator('input[type="search"]');
  if (await box.count()) await box.first().fill(name);
}

async function pick(page, selectName, option, scope = page) {
  await scope.locator(`app-select[name="${selectName}"] button`).click();
  const menu = page.locator('.dropdown-menu');
  const find = menu.locator('.dropdown-search input');
  if (await find.count()) await find.fill(option);
  await menu.getByRole('option', { name: option, exact: typeof option === 'string' }).first().click();
}

async function notificationsFor(role, customerName) {
  const { text } = await apiGet(role, '/notifications');
  return JSON.parse(text).data.items.filter((n) => n.message.includes(customerName));
}

/**
 * Asserts exactly who was told what by this step. `expected` is { role: title }; every other
 * role must have received nothing new. `seen` carries ids across steps.
 */
async function expectNotifications(roles, name, expected, seen) {
  const fresh = async (key) => (await notificationsFor(roles[key], name)).filter((n) => !seen.has(n.id));
  for (const [key, title] of Object.entries(expected)) {
    await expect.poll(async () => (await fresh(key)).map((n) => n.title), { message: `notification to ${key}` }).toEqual([title]);
  }
  const links = {};
  for (const key of Object.keys(roles)) {
    const items = await fresh(key);
    expect(items.map((n) => n.title), `notifications to ${key}`).toEqual(expected[key] ? [expected[key]] : []);
    items.forEach((n) => seen.add(n.id));
    if (items[0]) links[key] = items[0].link;
  }
  return links;
}

module.exports = { openRoles, closeRoles, apiGet, settle, visit, rowOf, badges, search, pick, expectNotifications };
