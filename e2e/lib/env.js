// Everything points at a throwaway database and non-default ports, so the dev servers
// (4000 / 4200) and the dev database can stay as they are.
const DB_NAME = 'thegoodfellas_e2e';
module.exports = {
  DB_NAME,
  CONTAINER: 'goodfellas-smoke-pg',
  DATABASE_URL: `postgresql://postgres:devpass@localhost:15432/${DB_NAME}`,
  API_PORT: 4100,
  APP_PORT: 4300,
  API: 'http://localhost:4100/api',
  APP: 'http://localhost:4300',
};
