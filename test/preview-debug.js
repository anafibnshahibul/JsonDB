'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SqliteDatabase } = require('../');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsondb-preview-'));
  const db = new SqliteDatabase({ filename: ':memory:' });
  try {
    console.log(await db.importDirectory(path.resolve('example/legacy'), { dryRun: true }));
  } catch (error) {
    console.error(error.stack);
  } finally {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
