# JsonDB 2.0.0-beta.3

JsonDB is a local-first JSON document database for Node.js. JSON files are the **default and primary storage format**. SQLite is an optional adapter for users who explicitly need it.

## Install

```powershell
npm install jsondb-lite-database@2.0.0-beta.3
```

## JSON database by default

```js
const JsonDB = require('jsondb-lite-database');

async function main() {
  const db = await new JsonDB().connect({ dir: './data' });
  const users = db.collection('users');
  await users.insert({ name: 'Ada', active: true });
  console.log(await users.find({ active: true }));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
```

Each collection is stored as a readable JSON file in the configured directory. Files support atomic writes, locking, indexes, queries, aggregation, backup/export workflows, and legacy migration.

## Optional SQLite

SQLite is not installed by default. Install it only when needed:

```powershell
npm install better-sqlite3
```

```js
const { SqliteDatabase } = require('jsondb-lite-database');
const db = new SqliteDatabase({ filename: './data/site.sqlite' });
const users = db.collection('users');
await users.insert({ name: 'Ada' });
await db.close();
```

Set `backend: "sqlite"` in configuration or pass `--sqlite` to SQLite-aware CLI commands.

## CLI

Run the published package with npx:

```powershell
npx --yes --package jsondb-lite-database@2.0.0-beta.3 jsondb --help
npx --yes --package jsondb-lite-database@2.0.0-beta.3 jsondb create ./my-site
npx --yes --package jsondb-lite-database@2.0.0-beta.3 jsondb status --json
npx --yes --package jsondb-lite-database@2.0.0-beta.3 jsondb doctor
npx --yes --package jsondb-lite-database@2.0.0-beta.3 jsondb migrate --from ./legacy --dry-run
npx --yes --package jsondb-lite-database@2.0.0-beta.3 jsondb backup ./backup.sqlite --db ./data/example.sqlite --sqlite
npx --yes --package jsondb-lite-database@2.0.0-beta.3 jsondb export ./exported --db ./data
npx --yes --package jsondb-lite-database@2.0.0-beta.3 jsondb import ./exported --db ./data
npx --yes --package jsondb-lite-database@2.0.0-beta.3 jsondb content:type articles --schema ./schema.json --sqlite --db ./data/example.sqlite
npx --yes --package jsondb-lite-database@2.0.0-beta.3 jsondb serve --db ./data --host 127.0.0.1 --port 3000
```

The help banner uses a dotted logo and limited terminal colors. Set `NO_COLOR=1` to disable ANSI colors.

## Configuration

Default JSON configuration:

```json
{
  "backend": "json",
  "dir": "./data",
  "pretty": true,
  "lock": {
    "timeoutMs": 5000,
    "staleMs": 10000,
    "retryMs": 15
  }
}
```

Optional SQLite configuration:

```json
{
  "backend": "sqlite",
  "database": "./data/site.sqlite",
  "busyTimeoutMs": 5000
}
```

## HTMX example

```powershell
cd example
npm install
npm run seed
npm start
```

Open `http://127.0.0.1:3000`. The example is server-rendered with HTMX fragments and defaults to JSON storage. Set `JSONDB_BACKEND=sqlite` only to test the optional adapter.

## Dynamic content

The SQLite adapter and JSON API support collections and content integrations. SQLite content revisions are available through `ContentService`; JSON users can store schema-driven documents using collection records and apply AJV validation in their application.

## Express security

Built-in API creation includes Helmet security headers and rate limiting. It still requires an application-provided authentication middleware and should be mounted behind HTTPS/rate limiting/authorization infrastructure for internet deployment.

```js
const helmet = require('helmet');
const express = require('express');
const { createApi } = require('jsondb-lite-database');

const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use('/api', createApi({
  db,
  authenticate(req, res, next) {
    if (req.get('authorization') !== `Bearer ${process.env.API_TOKEN}`) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
    }
    next();
  },
  bodyLimit: '100kb',
  maxPageSize: 100,
  rateLimitOptions: { windowMs: 60_000, limit: 100 },
}));
```

Never use a predictable bearer token, log secrets, expose the API without TLS/authentication, or trust the health endpoint as authorization.

## TypeScript

Type declarations are shipped in `index.d.ts`. Use CommonJS or NodeNext imports according to your project module mode:

```ts
import JsonDB = require('jsondb-lite-database');

async function main(): Promise<void> {
  const db = await new JsonDB().connect({ dir: './data' });
  const articles = db.collection<{ title: string; published: boolean }>('articles');
  await articles.insert({ title: 'Hello', published: true });
}
```

## Tests

```powershell
npm test
npm run typecheck
npm pack --dry-run
```

Beta.3 is a prerelease; APIs and storage formats may change.
