# JsonDB 2 HTMX Example

A complete server-rendered example that uses JsonDB SQLite collections, dynamic JSON content, Express, HTMX fragments, dotenv, JavaScript, and TypeScript.

## Run

```powershell
cd E:\JsonDB\example
npm install
npm run seed
npm start
```

Open **http://127.0.0.1:3000**.

For a TypeScript entry point:

```powershell
npm run start:ts
```

## Available npm scripts

```powershell
npm run seed             # Seed products and draft/published content
npm start                # Start the HTMX site
npm run dev              # Start with Node watch mode
npm run start:ts         # Start the TypeScript server
npm run seed:ts          # Run the typed JsonDB demo
npm run typecheck        # Strictly typecheck server.ts and TypeScript demo
npm run check            # Typecheck and seed
npm run help             # Colorful JsonDB CLI help
npm run status           # JSON database status
npm run doctor           # SQLite integrity check
npm run backup           # Create a SQLite backup
npm run export           # Export collections as JSON
npm run import           # Import exported JSON
npm run content:articles # Register the article JSON schema
npm run content:pages    # Register the page JSON schema
npm run migrate:dry      # Preview JSON migration
npm run migrate          # Apply JSON migration
npm run restore          # Restore the backup
npm run serve            # Start the JsonDB API server
```

All CLI scripts use:

```powershell
npx --yes --package jsondb-lite-database@2.0.0-beta.1 jsondb
```

## Environment

Copy `.env.example` to `.env`:

```dotenv
JSONDB_DATABASE=./data/example.sqlite
JSONDB_API_HOST=127.0.0.1
JSONDB_API_PORT=3000
JSONDB_API_TOKEN=replace-with-a-long-random-secret
```

Never commit `.env`. It is ignored locally.

## HTMX features

- Server-rendered product cards
- Category filtering with `hx-get`
- Product creation with `hx-post`
- Draft/published article fragments
- Auto-loading health and article sections
- Small, progressive HTML responses

## CLI smoke tests

```powershell
npm run help
npm run version
npm run status
npm run doctor
npm run migrate:dry
npm run content:articles
npm run content:pages
npm run backup
npm run export
npm run import
npm run restore
```

The HTMX site is available at `http://127.0.0.1:3000`. The API health endpoint is available at `http://127.0.0.1:3000/health`.
