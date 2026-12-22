const { defineConfig } = require('@playwright/test');
const path = require('path');
const env = require('./lib/env');

module.exports = defineConfig({
  testDir: './tests',
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: env.APP, trace: 'retain-on-failure', screenshot: 'only-on-failure', viewport: { width: 1600, height: 1000 } },
  webServer: [
    {
      command: 'npx tsx src/index.ts',
      cwd: path.resolve(__dirname, '../server'),
      url: `http://localhost:${env.API_PORT}/health`,
      reuseExistingServer: false,
      stdout: 'pipe',
      env: {
        PORT: String(env.API_PORT),
        DATABASE_URL: env.DATABASE_URL,
        CLIENT_ORIGIN: env.APP,
        TRUST_PROXY: '',
        // Empty values win over server/.env, keeping the real sheet sync and Rollbar off.
        GOOGLE_SHEET_ID: '',
        ROLLBAR_ACCESS_TOKEN: '',
      },
    },
    {
      command: `npx ng serve --port ${env.APP_PORT} --proxy-config ../e2e/proxy.conf.json`,
      cwd: path.resolve(__dirname, '../client'),
      url: env.APP,
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
