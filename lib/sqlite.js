'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
let Database;
function loadDatabaseDriver() {
  if (Database) return Database;
  try {
    Database = require('better-sqlite3');
    return Database;
  } catch (error) {
    throw new Error('SQLite support is optional. Install it with "npm install better-sqlite3".', { cause: error });
  }
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = (value) => JSON.parse(JSON.stringify(value));
const jsonPath = (field) => `$${field.split('.').map((part) => `.${JSON.stringify(part)}`).join('')}`;
const sqlString = (value) => `'${value.replace(/'/g, "''")}'`;
const getPath = (object, field) => field.split('.').reduce((value, part) => value == null ? undefined : value[part], object);
const expressionValue = (document, expression) => typeof expression === 'string' && expression.startsWith('$')
  ? getPath(document, expression.slice(1))
  : expression;

function compileQuery(query = {}) {
  if (!isObject(query)) throw new TypeError('Query must be an object');
  const clauses = [];
  const params = [];
  for (const [field, condition] of Object.entries(query)) {
    if (['$and', '$or', '$nor'].includes(field)) {
      if (!Array.isArray(condition)) throw new TypeError(`${field} expects an array`);
      const parts = condition.map((part) => compileQuery(part));
      const joined = parts.map((part) => `(${part.sql || '1'})`).join(field === '$and' ? ' AND ' : ' OR ') || (field === '$and' ? '1' : '0');
      clauses.push(field === '$nor' ? `NOT (${joined})` : `(${joined})`);
      for (const part of parts) params.push(...part.params);
      continue;
    }

    const expression = `json_extract(data, ${sqlString(jsonPath(field))})`;
    if ((isObject(condition) && !Object.keys(condition).every((key) => key.startsWith('$'))) || Array.isArray(condition)) {
      clauses.push(`json(${expression}) = json(?)`);
      params.push(JSON.stringify(condition));
      continue;
    }
    const operators = isObject(condition) && Object.keys(condition).length && Object.keys(condition).every((key) => key.startsWith('$'))
      ? Object.entries(condition)
      : [['$eq', condition]];
    for (const [operator, value] of operators) {
      switch (operator) {
        case '$eq':
          clauses.push(value === null ? `${expression} IS NULL` : `${expression} = ?`);
          if (value !== null) params.push(value);
          break;
        case '$ne':
          clauses.push(value === null ? `${expression} IS NOT NULL` : `(${expression} != ? OR ${expression} IS NULL)`);
          if (value !== null) params.push(value);
          break;
        case '$gt': case '$gte': case '$lt': case '$lte':
          clauses.push(`${expression} ${{ $gt: '>', $gte: '>=', $lt: '<', $lte: '<=' }[operator]} ?`);
          params.push(value);
          break;
        case '$in': case '$nin': {
          if (!Array.isArray(value)) throw new TypeError(`${operator} expects an array`);
          if (!value.length) clauses.push(operator === '$in' ? '0' : '1');
          else {
            clauses.push(`${expression} ${operator === '$nin' ? 'NOT IN' : 'IN'} (${value.map(() => '?').join(', ')})`);
            params.push(...value);
          }
          break;
        }
        default: throw new Error(`Unsupported SQLite query operator: ${operator}`);
      }
    }
  }
  return { sql: clauses.join(' AND '), params };
}

class SqliteCollection {
  constructor(db, name) {
    this.db = db;
    this.name = name;
  }

  _rows(query = {}, options = {}) {
    const where = compileQuery(query);
    let sql = 'SELECT data FROM documents WHERE collection = ?';
    const params = [this.name];
    if (where.sql) { sql += ` AND (${where.sql})`; params.push(...where.params); }
    if (options.sort && Object.keys(options.sort).length) {
      const order = Object.entries(options.sort).map(([field, direction]) => `json_extract(data, ${sqlString(jsonPath(field))}) ${direction < 0 ? 'DESC' : 'ASC'}`).join(', ');
      sql += ` ORDER BY ${order}`;
    }
    if (options.limit != null) { sql += ' LIMIT ?'; params.push(Math.max(0, Math.trunc(options.limit))); }
    if (options.skip) {
      if (options.limit == null) sql += ' LIMIT -1';
      sql += ' OFFSET ?'; params.push(Math.max(0, Math.trunc(options.skip)));
    }
    return this.db.raw.prepare(sql).all(...params).map((row) => JSON.parse(row.data));
  }

  insert(input) { return this.db._run(() => this._insert(input)); }
  async _insert(input) {
    const many = Array.isArray(input);
    const values = many ? input : [input];
    if (!values.length || !values.every(isObject)) throw new TypeError('insert() expects an object or a non-empty array of objects');
    const now = new Date().toISOString();
    const created = values.map((value) => ({
      ...clone(value),
      _id: value._id === undefined ? crypto.randomUUID() : value._id,
      createdAt: value.createdAt || now,
      updatedAt: now,
    }));
    const statement = this.db.raw.prepare('INSERT INTO documents(collection, id, data) VALUES (?, ?, ?)');
    const insertMany = this.db.raw.transaction(() => created.forEach((doc) => statement.run(this.name, String(doc._id), JSON.stringify(doc))));
    insertMany();
    return many ? created : created[0];
  }

  find(query = {}, options = {}) { return this.db._run(() => this._find(query, options)); }
  async _find(query = {}, options = {}) { return clone(this._rows(query, options)); }
  findOne(query = {}) { return this.db._run(async () => (await this._find(query, { limit: 1 }))[0] || null); }
  count(query = {}) { return this.db._run(() => this._count(query)); }
  async _count(query = {}) {
    const where = compileQuery(query);
    const sql = `SELECT count(*) AS count FROM documents WHERE collection = ?${where.sql ? ` AND (${where.sql})` : ''}`;
    return this.db.raw.prepare(sql).get(this.name, ...where.params).count;
  }

  update(query, changes, options = {}) { return this.db._run(() => this._update(query, changes, options)); }
  async _update(query, changes, { multi = true } = {}) {
    const where = compileQuery(query);
    const sql = `SELECT id, data FROM documents WHERE collection = ?${where.sql ? ` AND (${where.sql})` : ''}${multi ? '' : ' LIMIT 1'}`;
    const rows = this.db.raw.prepare(sql).all(this.name, ...where.params);
    const update = this.db.raw.prepare('UPDATE documents SET data = ? WHERE collection = ? AND id = ?');
    const now = new Date().toISOString();
    const run = this.db.raw.transaction(() => rows.forEach(({ id, data }) => {
      const current = JSON.parse(data);
      const patch = typeof changes === 'function' ? changes(clone(current)) : changes;
      if (!isObject(patch)) throw new TypeError('update changes must be an object or return an object');
      const next = { ...current, ...clone(patch), _id: current._id, createdAt: current.createdAt, updatedAt: now };
      update.run(JSON.stringify(next), this.name, id);
    }));
    run();
    return rows.length;
  }

  delete(query, options = {}) { return this.db._run(() => this._delete(query, options)); }
  async _delete(query, { multi = true } = {}) {
    const where = compileQuery(query);
    let sql = `DELETE FROM documents WHERE collection = ?${where.sql ? ` AND (${where.sql})` : ''}`;
    if (!multi) sql += ' AND id = (SELECT id FROM documents WHERE collection = ?' + (where.sql ? ` AND (${where.sql})` : '') + ' LIMIT 1)';
    const params = multi ? [this.name, ...where.params] : [this.name, ...where.params, this.name, ...where.params];
    return this.db.raw.prepare(sql).run(...params).changes;
  }

  aggregate(pipeline = []) { return this.db._run(() => this._aggregate(pipeline)); }
  async _aggregate(pipeline = []) {
    if (!Array.isArray(pipeline)) throw new TypeError('aggregate() expects a pipeline array');
    let rows = await this._find();
    for (const stage of pipeline) {
      if (!isObject(stage) || Object.keys(stage).length !== 1) throw new TypeError('Each aggregation stage must be a one-key object');
      const [operator, specification] = Object.entries(stage)[0];
      switch (operator) {
        case '$match': rows = rows.filter((doc) => this._matches(doc, specification)); break;
        case '$sort': rows.sort((a, b) => {
          for (const [field, direction] of Object.entries(specification)) {
            const left = getPath(a, field); const right = getPath(b, field);
            const compared = left > right ? 1 : left < right ? -1 : 0;
            if (compared) return compared * (direction < 0 ? -1 : 1);
          }
          return 0;
        }); break;
        case '$skip':
          if (!Number.isInteger(specification) || specification < 0) throw new TypeError('$skip must be a non-negative integer');
          rows = rows.slice(specification); break;
        case '$limit':
          if (!Number.isInteger(specification) || specification < 0) throw new TypeError('$limit must be a non-negative integer');
          rows = rows.slice(0, specification); break;
        case '$project':
          if (!isObject(specification)) throw new TypeError('$project expects an object');
          rows = rows.map((doc) => {
            const include = Object.entries(specification).some(([, value]) => value === 1 || value === true || typeof value === 'string' && value.startsWith('$'));
            if (!include) return Object.fromEntries(Object.entries(doc).filter(([field]) => !Object.hasOwn(specification, field) || specification[field] !== 0));
            const projected = {};
            if (specification._id !== 0 && doc._id !== undefined) projected._id = doc._id;
            for (const [field, value] of Object.entries(specification)) {
              if (field === '_id' || value === 0 || value === false) continue;
              const output = typeof value === 'string' && value.startsWith('$') ? expressionValue(doc, value) : getPath(doc, field);
              if (output !== undefined) projected[field] = output;
            }
            return projected;
          }); break;
        case '$unwind': {
          const field = (typeof specification === 'string' ? specification : specification.path).replace(/^\$/, '');
          const expanded = [];
          for (const doc of rows) {
            const values = getPath(doc, field);
            if (Array.isArray(values)) for (const value of values) {
              const copy = clone(doc); const parts = field.split('.'); const leaf = parts.pop();
              const parent = parts.reduce((node, key) => node[key], copy); parent[leaf] = value; expanded.push(copy);
            }
            else if (specification && specification.preserveNullAndEmptyArrays && values == null) expanded.push(doc);
          }
          rows = expanded; break;
        }
        case '$group': {
          if (!isObject(specification) || !Object.hasOwn(specification, '_id')) throw new TypeError('$group requires _id');
          const groups = new Map();
          for (const doc of rows) {
            const key = expressionValue(doc, specification._id);
            const encoded = JSON.stringify(key);
            if (!groups.has(encoded)) groups.set(encoded, { _id: key, __counts: {} });
            const group = groups.get(encoded);
            for (const [field, accumulator] of Object.entries(specification)) {
              if (field === '_id') continue;
              if (!isObject(accumulator) || Object.keys(accumulator).length !== 1) throw new TypeError(`Invalid accumulator for ${field}`);
              const [op, expression] = Object.entries(accumulator)[0];
              const value = expressionValue(doc, expression);
              switch (op) {
                case '$sum': group[field] = (group[field] || 0) + (Number(value) || 0); break;
                case '$avg': group[field] = (group[field] || 0) + (Number(value) || 0); group.__counts[field] = (group.__counts[field] || 0) + 1; break;
                case '$min': if (!Object.hasOwn(group, field) || value < group[field]) group[field] = value; break;
                case '$max': if (!Object.hasOwn(group, field) || value > group[field]) group[field] = value; break;
                case '$first': if (!Object.hasOwn(group, field)) group[field] = value; break;
                case '$last': group[field] = value; break;
                case '$push': (group[field] ||= []).push(value); break;
                case '$addToSet': group[field] ||= []; if (!group[field].some((item) => JSON.stringify(item) === JSON.stringify(value))) group[field].push(value); break;
                default: throw new Error(`Unknown aggregation accumulator: ${op}`);
              }
            }
          }
          rows = [...groups.values()].map((group) => {
            for (const [field, accumulator] of Object.entries(specification)) if (accumulator && accumulator.$avg) {
              group[field] = group.__counts[field] ? group[field] / group.__counts[field] : null;
            }
            delete group.__counts;
            return group;
          });
          break;
        }
        default: throw new Error(`Unknown aggregation stage: ${operator}`);
      }
    }
    return rows;
  }

  _matches(document, query) {
    if (!isObject(query)) throw new TypeError('Aggregation $match expects an object');
    return Object.entries(query).every(([field, condition]) => {
      if (field === '$and') return condition.every((part) => this._matches(document, part));
      if (field === '$or') return condition.some((part) => this._matches(document, part));
      if (field === '$nor') return !condition.some((part) => this._matches(document, part));
      const value = getPath(document, field);
      const operations = isObject(condition) && Object.keys(condition).length > 0 && Object.keys(condition).every((key) => key.startsWith('$')) ? Object.entries(condition) : [['$eq', condition]];
      return operations.every(([operator, expected]) => {
        switch (operator) {
          case '$eq': return JSON.stringify(value) === JSON.stringify(expected);
          case '$ne': return JSON.stringify(value) !== JSON.stringify(expected);
          case '$gt': return value > expected;
          case '$gte': return value >= expected;
          case '$lt': return value < expected;
          case '$lte': return value <= expected;
          case '$in': return expected.includes(value);
          case '$nin': return !expected.includes(value);
          default: throw new Error(`Unsupported query operator: ${operator}`);
        }
      });
    });
  }

  createIndex(field) { return this.db._run(() => this._createIndex(field)); }
  async _createIndex(field) {
    if (typeof field !== 'string' || !field || field.split('.').some((part) => !part)) throw new TypeError('createIndex() expects a field path');
    const name = `idx_${crypto.createHash('sha1').update(`${this.name}:${field}`).digest('hex').slice(0, 16)}`;
    this.db.raw.exec(`CREATE INDEX IF NOT EXISTS ${name} ON documents(collection, json_extract(data, ${sqlString(jsonPath(field))}))`);
    this.db.raw.prepare('INSERT OR IGNORE INTO indexes(collection, field, name) VALUES (?, ?, ?)').run(this.name, field, name);
    return { field, name };
  }

  dropIndex(field) { return this.db._run(() => this._dropIndex(field)); }
  async _dropIndex(field) {
    const row = this.db.raw.prepare('SELECT name FROM indexes WHERE collection = ? AND field = ?').get(this.name, field);
    if (!row) return false;
    this.db.raw.exec(`DROP INDEX IF EXISTS ${row.name}`);
    this.db.raw.prepare('DELETE FROM indexes WHERE collection = ? AND field = ?').run(this.name, field);
    return true;
  }
}

class SqliteDatabase {
  constructor(options = {}) {
    const requested = options.filename || options.dir && path.join(options.dir, 'jsondb.sqlite') || './data/jsondb.sqlite';
    const filename = requested === ':memory:' ? requested : path.resolve(requested);
    if (filename !== ':memory:') fs.mkdirSync(path.dirname(filename), { recursive: true });
    this.filename = filename;
    this.raw = new (loadDatabaseDriver())(filename);
    this._als = new AsyncLocalStorage();
    this._queue = Promise.resolve();
    this._activeTransaction = false;
    this.raw.pragma('journal_mode = WAL');
    this.raw.pragma(`busy_timeout = ${Math.max(1, Math.trunc(options.busyTimeoutMs || 5000))}`);
    this.raw.pragma('foreign_keys = ON');
    const schemaVersion = this.raw.pragma('user_version', { simple: true });
    if (schemaVersion > 1) {
      this.raw.close();
      throw new Error(`Database schema version ${schemaVersion} is newer than this JsonDB release supports`);
    }
    this.raw.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        data TEXT NOT NULL CHECK(json_valid(data)),
        PRIMARY KEY(collection, id)
      );
      CREATE TABLE IF NOT EXISTS indexes (
        collection TEXT NOT NULL,
        field TEXT NOT NULL,
        name TEXT NOT NULL UNIQUE,
        PRIMARY KEY(collection, field)
      );
      CREATE TABLE IF NOT EXISTS content_types (
        name TEXT PRIMARY KEY,
        schema TEXT NOT NULL CHECK(json_valid(schema)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS content_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content_type TEXT NOT NULL,
        document_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL,
        data TEXT NOT NULL CHECK(json_valid(data)),
        created_at TEXT NOT NULL,
        UNIQUE(content_type, document_id, version)
      );
      CREATE INDEX IF NOT EXISTS idx_content_revisions_lookup ON content_revisions(content_type, document_id, version DESC);
    `);
    if (schemaVersion === 0) this.raw.pragma('user_version = 1');
    this._collections = new Map();
  }

  collection(name) {
    if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new TypeError('Collection name must use letters, numbers, underscores, or hyphens');
    if (!this._collections.has(name)) this._collections.set(name, new SqliteCollection(this, name));
    return this._collections.get(name);
  }

  _run(task) {
    if (this._als.getStore() === this) return Promise.resolve().then(task);
    const result = this._queue.then(task, task);
    this._queue = result.catch(() => {});
    return result;
  }

  async transaction(names, callback) {
    if (!Array.isArray(names) || !names.length || !names.every((name) => typeof name === 'string' && /^[A-Za-z0-9_-]+$/.test(name))) {
      throw new TypeError('transaction() expects a non-empty array of valid collection names');
    }
    if (typeof callback !== 'function') throw new TypeError('transaction() expects a callback');
    if (this._als.getStore() === this) throw new Error('Nested SQLite transactions are not supported');
    const declared = new Set(names);
    const tx = {
      collection: (name) => {
        if (!declared.has(name)) throw new Error(`Collection "${name}" was not declared in this transaction`);
        return this.collection(name);
      },
    };
    return this._run(async () => {
      this._activeTransaction = true;
      try {
        this.raw.exec('BEGIN IMMEDIATE');
        const result = await this._als.run(this, () => callback(tx));
        this.raw.exec('COMMIT');
        return result;
      } catch (error) {
        try { this.raw.exec('ROLLBACK'); } catch {}
        throw error;
      } finally {
        this._activeTransaction = false;
      }
    });
  }

  async close() { await this._queue; this.raw.close(); }

  backup(filename) { return this._run(() => this._backup(filename)); }
  async _backup(filename) {
    const destination = path.resolve(filename);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    await this.raw.backup(destination);
    return destination;
  }

  exportDirectory(directory) { return this._run(() => this._exportDirectory(directory)); }
  async _exportDirectory(directory) {
    fs.mkdirSync(directory, { recursive: true });
    const names = this.raw.prepare('SELECT DISTINCT collection FROM documents ORDER BY collection').all().map((row) => row.collection);
    for (const name of names) {
      const records = this.collection(name)._rows();
      fs.writeFileSync(path.join(directory, `${name}.json`), JSON.stringify({ $schema: 'jsondb/2', name, records }, null, 2) + '\n');
    }
    return names;
  }

  importDirectory(directory, options = {}) { return this._run(() => this._importDirectory(directory, options)); }
  async _importDirectory(directory, { dryRun = false } = {}) {
    if (!fs.existsSync(directory)) throw new Error(`Import directory does not exist: ${directory}`);
    const files = fs.readdirSync(directory).filter((file) => file.endsWith('.json') && file !== 'jsondb.config.json');
    const report = [];
    const imports = [];
    for (const file of files) {
      const full = path.join(directory, file);
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
      const name = path.basename(file, '.json');
      if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new Error(`Invalid collection name in file: ${file}`);
      const records = Array.isArray(parsed) ? parsed : parsed.records;
      if (!Array.isArray(records) || !records.every(isObject)) throw new Error(`Invalid collection file: ${file}`);
      const existing = this.raw.prepare('SELECT count(*) AS count FROM documents WHERE collection = ?').get(name).count;
      if (!dryRun && existing) throw new Error(`Collection already contains records: ${name}`);
      report.push({ name, records: records.length, file: full });
      imports.push({ name, records });
    }
    if (!dryRun) this.raw.transaction(() => {
      const statement = this.raw.prepare('INSERT INTO documents(collection, id, data) VALUES (?, ?, ?)');
      for (const { name, records } of imports) for (const record of records) {
        const now = new Date().toISOString();
        const document = { ...clone(record), _id: record._id === undefined ? crypto.randomUUID() : record._id, createdAt: record.createdAt || now, updatedAt: now };
        statement.run(name, String(document._id), JSON.stringify(document));
      }
    })();
    return report;
  }
}

module.exports = { SqliteDatabase, SqliteCollection, compileQuery };
