import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

// Run the production schema and actual SQL, adapting only the D1 method names.
export function makeDB() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'));
  return {
    sql,
    prepare(query) {
      const statement = sql.prepare(query);
      let values = [];
      return {
        bind(...params) { values = params; return this; },
        first: async () => statement.get(...values),
        execute: () => ({ results: statement.all(...values) }),
      };
    },
    async batch(stmts) {
      sql.exec('BEGIN');
      try {
        const output = stmts.map(s => s.execute());
        sql.exec('COMMIT');
        return output;
      } catch (err) {
        sql.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
export function mockEnv() {
  const records = new Map();
  return {
    ADMIN_KEY: 'local-test-admin', SIGNALS:makeDB(),
    ACCESS_KEYS: {
      put: async (id, v) => records.set(id, v),
      get: async id => records.get(id),
      delete: async id => records.delete(id),
      list: async () => ({ keys: [...records.keys()].map(name => ({name})) }),
    },
  };
}
export function request(body, path = '/signals') {
  return new Request('http://localhost' + path,
    {method:'POST', body:JSON.stringify(body),headers:{'content-type':'application/json'}});
}
