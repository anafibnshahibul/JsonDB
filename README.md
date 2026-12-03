# JsonDB 2 (beta)

JsonDB is a local-first document database and dynamic-content toolkit for Node.js. Version 2 adds SQLite-backed collections, a project CLI, JSON Schema-defined content with draft/published revisions, an optional-configured Express API, and TypeScript declarations. The legacy JSON-file API remains available for compatibility.

**Beta:** APIs and on-disk schema may change. SQLite is a durable embedded database, not a distributed cluster. For multi-instance, high-write production sites, use a network database such as PostgreSQL when an adapter is available and validated; JsonDB 2.0.0-beta.1 does not claim PostgreSQL support or giant-site scale.

## Requirements

- Node.js 20 or newer

## Install from npm

Install JsonDB as a dependency in your Node.js project:

```sh
npm install jsondb-lite-database@beta
```

Use the SQLite-backed database directly from JavaScript. The database file and parent directory are created automatically:

```js
const { SqliteDatabase } = require('jsondb-lite-database');

async function main() {
  const db = new SqliteDatabase({ filename: './data/site.sqlite' });
  const users = db.collection('users');

  const created = await users.insert({ name: 'Ada', active: true });
  console.log(await users.find({ active: true }));

  await users.update({ _id: created._id }, { active: false });
  console.log(await users.count());
  await db.close();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
```

The legacy file-backed API remains available as `const JsonDB = require('jsondb-lite-database')` for existing applications. New applications should use `SqliteDatabase`. SQLite uses WAL mode; close the database cleanly when shutting down.

## CLI

The package installs the `jsondb` executable. Use it without a global install through npx:

```sh
npx --yes --package jsondb-lite-database@beta jsondb --help
npx --yes --package jsondb-lite-database@beta jsondb create ./my-site
```

Commands include `create`, `status`, `doctor`, `migrate` (alias `migration`), `backup`, `restore`, `import`, `export`, `content:type`, and `serve`. Most database commands accept `--db <file>`; `--json` is available for status automation. `create --force` replaces generated config/example files. Migration supports `--dry-run`, keeps source JSON unchanged, and refuses to import over non-empty collections.

The server is opt-in. Set `JSONDB_API_TOKEN` and bind to loopback by default:

```sh
$env:JSONDB_API_TOKEN = 'replace-with-a-long-random-secret'
npx --yes --package jsondb-lite-database@beta jsondb serve --host 127.0.0.1 --port 3000
```

For production, terminate TLS at a trusted proxy, store tokens in a secret manager, and add an application-specific authorization layer and rate limiting. The built-in bearer-token check is intentionally minimal and is not a complete internet-facing identity system.

## Dynamic content

Register content types with JSON Schema, then create drafts, revise with optimistic version checks, publish/unpublish, and read history:

```js
const { SqliteDatabase, ContentService } = require('jsondb-lite-database');

const db = new SqliteDatabase({ filename: './data/site.sqlite' });
const content = new ContentService(db);
content.defineType('articles', {
  type: 'object', additionalProperties: false,
  properties: { title: { type: 'string' }, body: { type: 'string' } },
  required: ['title', 'body'],
});

const draft = content.create('articles', { title: 'Welcome', body: 'Hello!' }, { locale: 'en' });
content.update('articles', draft._id, { title: 'Welcome to the site' }, { expectedVersion: 1 });
content.setPublished('articles', draft._id, true);
console.log(content.list('articles', { publishedOnly: true, limit: 20 }));
console.log(content.history('articles', draft._id));
await db.close();
```

Content documents have a `draft`/`published` status, locale, version, timestamps, and a revision history. JSON Schema validates user-defined content fields. Store large media externally and keep only URLs/metadata in the database.

## Express API

```js
const express = require('express');
const { SqliteDatabase, ContentService, createApi } = require('jsondb-lite-database');

const db = new SqliteDatabase({ filename: './data/site.sqlite' });
const app = express();
app.use('/api', createApi({
  db,
  content: new ContentService(db),
  authenticate(req, res, next) {
    if (req.get('authorization') !== `Bearer ${process.env.API_TOKEN}`) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
    }
    next();
  },
  maxPageSize: 100,
}));
app.listen(3000, '127.0.0.1');
```

`createApi()` requires an authentication middleware explicitly. It offers health and collection document routes plus content routes when a content service is passed. Mount it behind your own HTTPS, rate-limiting, and role-based authorization setup before exposing it publicly.

## TypeScript

Declarations are shipped in `index.d.ts`:

```ts
import JsonDB = require('jsondb-lite-database');

const db = new JsonDB.SqliteDatabase({ filename: './data/site.sqlite' });
const articles = new JsonDB.ContentService(db);
```

## Legacy JSON file API

Version 1.x users can continue with the `JsonDB` constructor and its `.connect()` / `.collection()` API. The CLI can import legacy `<collection>.json` files into SQLite:

```sh
npx --yes --package jsondb-lite-database@beta jsondb migrate --from ./data --db ./data/site.sqlite --dry-run
npx --yes --package jsondb-lite-database@beta jsondb migrate --from ./data --db ./data/site.sqlite
```

Original JSON files are retained. Back up data and inspect the dry-run report before applying. Migration currently imports collections into an empty destination; it is not an in-place conversion.

## Storage, backup, and limits

SQLite stores JSON documents in a single database file, with durable SQLite indexes, WAL mode, and SQLite transactions for individual collection operations. Use `db.backup('./backup.sqlite')` or the CLI backup command. This release has no PostgreSQL adapter, cluster replication, remote object storage, built-in CDN, or visual page editor. The HTTP API is a basic integration surface, not a scaling mechanism.

Available SQLite collection methods include `insert`, `find`, `findOne`, `count`, `update`, `delete`, `createIndex`, `dropIndex`, and `aggregate`. Query operators include exact matches, `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, and logical `$and`, `$or`, `$nor`.

Collection names may contain letters, numbers, underscores, and hyphens. JsonDB adds `_id`, `createdAt`, and `updatedAt` fields to inserted records.

## Tests

Run the built-in Node.js test suite with `npm test`.

## License

MIT
