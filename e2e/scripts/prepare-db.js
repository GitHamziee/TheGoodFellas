// Drops and recreates the e2e database, then pushes the schema, seeds and whitelists localhost.
const { execFileSync, execSync } = require('child_process');
const path = require('path');
const { CONTAINER, DB_NAME, DATABASE_URL } = require('../lib/env');

if (!DB_NAME.endsWith('_e2e') || !DATABASE_URL.endsWith(`/${DB_NAME}`)) throw new Error('Refusing: not an e2e database');
const psql = (db, sql) =>
  execFileSync('docker', ['exec', CONTAINER, 'psql', '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-c', sql], { stdio: 'inherit' });

psql('postgres', `DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
psql('postgres', `CREATE DATABASE ${DB_NAME}`);
const opts = { cwd: path.resolve(__dirname, '../../server'), env: { ...process.env, DATABASE_URL }, stdio: 'inherit' };
execSync('npx prisma db push --skip-generate', opts);
execSync('npx tsx prisma/seed.ts', opts);
psql(DB_NAME, `INSERT INTO "WhitelistedIp" (id, "ipAddress", label) VALUES ('e2e-v4','127.0.0.1','e2e'),('e2e-v6','::1','e2e')`);
