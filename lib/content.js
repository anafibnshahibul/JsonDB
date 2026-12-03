'use strict';

const Ajv = require('ajv');
const crypto = require('node:crypto');

const ajv = new Ajv({ allErrors: true, strict: false });
const slug = /^[A-Za-z0-9_-]+$/;

class ContentService {
  constructor(database) {
    if (!database || !database.raw || typeof database.collection !== 'function') {
      throw new TypeError('ContentService requires a SqliteDatabase instance');
    }
    this.db = database;
  }

  _assertNoTransaction() {
    if (this.db._activeTransaction) {
      const error = new Error('ContentService operations cannot run while a SQLite transaction is active');
      error.code = 'TRANSACTION_BUSY';
      throw error;
    }
  }

  defineType(name, schema) {
    this._assertNoTransaction();
    if (typeof name !== 'string' || !slug.test(name)) throw new TypeError('Content type name must use letters, numbers, underscores, or hyphens');
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new TypeError('Content type schema must be a JSON Schema object');
    const validate = ajv.compile(schema);
    const now = new Date().toISOString();
    this.db.raw.prepare(`INSERT INTO content_types(name, schema, created_at, updated_at)
      VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET schema=excluded.schema, updated_at=excluded.updated_at`)
      .run(name, JSON.stringify(schema), now, now);
    return { name, schema, validate };
  }

  getType(name) {
    this._assertNoTransaction();
    const row = this.db.raw.prepare('SELECT name, schema, created_at AS createdAt, updated_at AS updatedAt FROM content_types WHERE name = ?').get(name);
    if (!row) return null;
    return { ...row, schema: JSON.parse(row.schema), validate: ajv.compile(JSON.parse(row.schema)) };
  }

  listTypes() {
    this._assertNoTransaction();
    return this.db.raw.prepare('SELECT name, schema, created_at AS createdAt, updated_at AS updatedAt FROM content_types ORDER BY name').all()
      .map((row) => ({ ...row, schema: JSON.parse(row.schema) }));
  }

  _validate(name, data) {
    const type = this.getType(name);
    if (!type) throw new Error(`Unknown content type: ${name}`);
    if (!type.validate(data)) {
      const error = new Error(`Content does not match schema for "${name}"`);
      error.code = 'VALIDATION_ERROR';
      error.details = type.validate.errors;
      throw error;
    }
  }

  _recordRevision(name, document, version) {
    this.db.raw.prepare(`INSERT INTO content_revisions(content_type, document_id, version, status, data, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(name, String(document._id), version, document.status, JSON.stringify(document), new Date().toISOString());
  }

  create(name, data, { locale = 'en' } = {}) {
    this._assertNoTransaction();
    this._validate(name, data);
    if (typeof locale !== 'string' || !locale.trim()) throw new TypeError('locale must be a non-empty string');
    const now = new Date().toISOString();
    const document = { ...data, _id: crypto.randomUUID(), locale, status: 'draft', version: 1, createdAt: now, updatedAt: now };
    const run = this.db.raw.transaction(() => {
      this.db.raw.prepare('INSERT INTO documents(collection, id, data) VALUES (?, ?, ?)').run(name, document._id, JSON.stringify(document));
      this._recordRevision(name, document, 1);
    });
    run();
    return document;
  }

  update(name, id, changes, { expectedVersion } = {}) {
    this._assertNoTransaction();
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new TypeError('changes must be an object');
    const run = this.db.raw.transaction(() => {
      const row = this.db.raw.prepare('SELECT data FROM documents WHERE collection = ? AND id = ?').get(name, String(id));
      if (!row) return null;
      const current = JSON.parse(row.data);
      if (expectedVersion != null && current.version !== expectedVersion) {
        const error = new Error(`Version conflict: expected ${expectedVersion}, found ${current.version}`);
        error.code = 'VERSION_CONFLICT';
        throw error;
      }
      const reserved = ['_id', 'createdAt', 'updatedAt', 'publishedAt', 'status', 'version', 'locale'];
      for (const key of reserved) if (Object.hasOwn(changes, key)) throw new Error(`Cannot directly update reserved field: ${key}`);
      const next = { ...current, ...changes, version: current.version + 1, updatedAt: new Date().toISOString() };
      const data = Object.fromEntries(Object.entries(next).filter(([key]) => !reserved.includes(key)));
      this._validate(name, data);
      this.db.raw.prepare('UPDATE documents SET data = ? WHERE collection = ? AND id = ?').run(JSON.stringify(next), name, String(id));
      this._recordRevision(name, next, next.version);
      return next;
    });
    return run();
  }

  setPublished(name, id, published) {
    this._assertNoTransaction();
    const run = this.db.raw.transaction(() => {
      const row = this.db.raw.prepare('SELECT data FROM documents WHERE collection = ? AND id = ?').get(name, String(id));
      if (!row) return null;
      const current = JSON.parse(row.data);
      const next = {
        ...current,
        status: published ? 'published' : 'draft',
        publishedAt: published ? new Date().toISOString() : null,
        version: current.version + 1,
        updatedAt: new Date().toISOString(),
      };
      this.db.raw.prepare('UPDATE documents SET data = ? WHERE collection = ? AND id = ?').run(JSON.stringify(next), name, String(id));
      this._recordRevision(name, next, next.version);
      return next;
    });
    return run();
  }

  get(name, id, { publishedOnly = false } = {}) {
    this._assertNoTransaction();
    const row = this.db.raw.prepare('SELECT data FROM documents WHERE collection = ? AND id = ?').get(name, String(id));
    if (!row) return null;
    const document = JSON.parse(row.data);
    return publishedOnly && document.status !== 'published' ? null : document;
  }

  list(name, { status, locale, limit = 50, offset = 0, publishedOnly = false } = {}) {
    this._assertNoTransaction();
    const records = this.db.collection(name)._rows({}, { sort: { updatedAt: -1 } });
    return records.filter((record) => (!publishedOnly || record.status === 'published')
      && (!status || record.status === status) && (!locale || record.locale === locale))
      .slice(Math.max(0, offset), Math.max(0, offset) + Math.max(1, Math.min(100, limit)));
  }

  history(name, id) {
    this._assertNoTransaction();
    return this.db.raw.prepare(`SELECT version, status, data, created_at AS createdAt FROM content_revisions
      WHERE content_type = ? AND document_id = ? ORDER BY version DESC`).all(name, String(id))
      .map((row) => ({ ...row, data: JSON.parse(row.data) }));
  }
}

module.exports = { ContentService };
