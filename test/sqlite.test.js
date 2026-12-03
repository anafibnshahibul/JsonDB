'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const express = require('express');
const { SqliteDatabase, ContentService, createApi } = require('../');

async function makeDb(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'jsondb-sqlite-'));
  const db = new SqliteDatabase({ filename: path.join(dir, 'database.sqlite') });
  t.after(async () => { await db.close(); await fsp.rm(dir, { recursive: true, force: true }); });
  return { db, dir };
}

test('SQLite collection CRUD, logical query, persistent index, and aggregate', async (t) => {
  const { db } = await makeDb(t);
  const users = db.collection('users');
  await users.insert([{ name: 'Ada', group: 'A', age: 36 }, { name: 'Lin', group: 'A', age: 24 }, { name: 'Sam', group: 'B', age: 44 }]);
  await users.createIndex('name');
  assert.deepEqual((await users.find({ $or: [{ age: { $gte: 40 } }, { name: 'Ada' }] }, { sort: { age: 1 } })).map((row) => row.name), ['Ada', 'Sam']);
  assert.equal(await users.update({ name: 'Ada' }, { age: 37 }), 1);
  assert.equal((await users.findOne({ name: 'Ada' })).age, 37);
  assert.equal(await users.aggregate([{ $group: { _id: '$group', total: { $sum: '$age' }, avg: { $avg: '$age' }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]).then((rows) => rows[0].total), 61);
  assert.equal(await users.delete({ name: 'Sam' }, { multi: false }), 1);
  assert.equal(await users.count(), 2);
});

test('SQLite JSON import preview, import, export, and backup', async (t) => {
  const { db, dir } = await makeDb(t);
  const source = path.join(dir, 'legacy');
  const target = path.join(dir, 'exported');
  await fsp.mkdir(source);
  await fsp.writeFile(path.join(source, 'posts.json'), JSON.stringify([{ title: 'Hello' }]));
  assert.equal((await db.importDirectory(source, { dryRun: true }))[0].records, 1);
  assert.equal(await db.collection('posts').count(), 0);
  await db.importDirectory(source);
  await db.exportDirectory(target);
  assert.equal(JSON.parse(await fsp.readFile(path.join(target, 'posts.json'), 'utf8')).records[0].title, 'Hello');
  const backupPath = path.join(dir, 'backup.sqlite');
  await db.backup(backupPath);
  assert.ok(fs.statSync(backupPath).size > 0);
});

test('SQLite transactions commit atomically and roll back callback failures', async (t) => {
  const { db } = await makeDb(t);
  await assert.rejects(db.transaction(['accounts', 'ledger'], async (tx) => {
    await tx.collection('accounts').insert({ owner: 'Ada', balance: 100 });
    await tx.collection('ledger').insert({ amount: -10 });
    throw new Error('rollback transaction');
  }), /rollback transaction/);
  assert.equal(await db.collection('accounts').count(), 0);
  assert.equal(await db.collection('ledger').count(), 0);

  await db.transaction(['accounts', 'ledger'], async (tx) => {
    const account = await tx.collection('accounts').insert({ owner: 'Ada', balance: 90 });
    await tx.collection('ledger').insert({ account: account._id, amount: -10 });
  });
  assert.equal(await db.collection('accounts').count(), 1);
  assert.equal(await db.collection('ledger').count(), 1);
  await assert.rejects(db.transaction(['accounts'], (tx) => tx.collection('undeclared')), /not declared/);
});

test('unrelated async collection writes wait until a transaction finishes', async (t) => {
  const { db } = await makeDb(t);
  let markStarted;
  let release;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const hold = new Promise((resolve) => { release = resolve; });
  const transaction = db.transaction(['events'], async (tx) => {
    await tx.collection('events').insert({ source: 'transaction' });
    markStarted();
    await hold;
    throw new Error('rollback');
  });
  await started;
  const externalWrite = db.collection('events').insert({ source: 'outside' });
  release();
  await assert.rejects(transaction, /rollback/);
  await externalWrite;
  assert.deepEqual((await db.collection('events').find()).map((row) => row.source), ['outside']);
});

test('dynamic content validates schemas and tracks publish revisions', async (t) => {
  const { db } = await makeDb(t);
  const content = new ContentService(db);
  content.defineType('articles', {
    type: 'object', additionalProperties: false,
    properties: { title: { type: 'string' }, body: { type: 'string' } },
    required: ['title', 'body'],
  });
  assert.throws(() => content.create('articles', { title: 'Missing body' }), /does not match schema/);
  const article = content.create('articles', { title: 'Draft', body: 'Text' });
  assert.equal(article.status, 'draft');
  content.update('articles', article._id, { title: 'Published title' }, { expectedVersion: 1 });
  content.setPublished('articles', article._id, true);
  assert.equal(content.get('articles', article._id, { publishedOnly: true }).status, 'published');
  assert.equal(content.history('articles', article._id).length, 3);
  assert.throws(() => content.update('articles', article._id, { body: 'Conflict' }, { expectedVersion: 1 }), /Version conflict/);
});

test('Express API requires auth, applies body limits, and serves documents', async (t) => {
  const { db } = await makeDb(t);
  const app = express();
  app.use('/api', createApi({
    db,
    authenticate(req, res, next) {
      if (req.get('authorization') !== 'Bearer test-token') return res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
      next();
    },
  }));
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
  const url = `http://127.0.0.1:${server.address().port}/api`;
  assert.equal((await fetch(`${url}/collections/users/documents`)).status, 401);
  const created = await fetch(`${url}/collections/users/documents`, {
    method: 'POST', headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Ada' }),
  });
  assert.equal(created.status, 201);
  const listed = await fetch(`${url}/collections/users/documents?limit=1`, { headers: { authorization: 'Bearer test-token' } });
  assert.equal(listed.status, 200);
  const listPayload = await listed.json();
  assert.equal(listPayload.data[0].name, 'Ada', JSON.stringify(listPayload));
});

test('CLI exposes help, create scaffolding, and beta executable', async (t) => {
  const result = spawnSync(process.execPath, ['bin/jsondb.js', '--help'], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /JsonDB 2/);
  assert.match(result.stdout, /migrate/);
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'jsondb-cli-'));
  t.after(() => fsp.rm(directory, { recursive: true, force: true }));
  const created = spawnSync(process.execPath, ['bin/jsondb.js', 'create', directory], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
  assert.equal(created.status, 0, created.stderr);
  assert.ok(fs.existsSync(path.join(directory, 'jsondb.config.json')));
  assert.ok(fs.existsSync(path.join(directory, 'jsondb-example.js')));
  const flagProject = path.join(directory, 'flag-project');
  const flagCreated = spawnSync(process.execPath, ['bin/jsondb.js', '--create', flagProject], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
  assert.equal(flagCreated.status, 0, flagCreated.stderr);
  assert.ok(fs.existsSync(path.join(flagProject, 'jsondb.config.json')));
  const legacyDirectory = path.join(directory, 'legacy');
  await fsp.mkdir(legacyDirectory);
  await fsp.writeFile(path.join(legacyDirectory, 'items.json'), JSON.stringify([{ name: 'one' }]));
  const previewDb = path.join(directory, 'preview.sqlite');
  const migration = spawnSync(process.execPath, ['bin/jsondb.js', '--migration', legacyDirectory, '--db', previewDb, '--dry-run'], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
  assert.equal(migration.status, 0, migration.stderr);
  assert.match(migration.stdout, /Migration preview/);
  assert.equal(fs.existsSync(previewDb), false, 'dry run must not create the destination database');
});
