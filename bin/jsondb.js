#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
require('dotenv').config({ quiet: true });
const { Command, Help } = require('commander');
const pkg = require('../package.json');
const { SqliteDatabase, ContentService, createApi, JsonDB } = require('../index.js');

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, value) => color ? `\u001b[${code}m${value}\u001b[0m` : value;
const title = (text) => paint('1;96', text);
const good = (text) => paint('32', text);
const warn = (text) => paint('33', text);
const bad = (text) => paint('31', text);
const dim = (text) => paint('2', text);
const out = (text = '') => process.stdout.write(`${text}\n`);
const readConfig = () => {
  const file = path.resolve('jsondb.config.json');
  if (!fs.existsSync(file)) return {};
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('jsondb.config.json must contain an object');
  return config;
};
const dbPath = (explicit) => {
  const config = readConfig();
  if (explicit === ':memory:' || explicit === 'sqlite::memory:' ) return explicit;
  if (explicit) return path.resolve(explicit);
  if (config.database) return path.resolve(config.database);
  return path.resolve(config.dir || './data');
};
const openJsonDb = async (explicit) => {
  const dir = explicit && explicit !== ':memory:' ? path.resolve(explicit) : path.resolve(readConfig().dir || './data');
  return new JsonDB().connect({ dir, pretty: readConfig().pretty !== false });
};
const openDb = async (explicit, options = {}) => {
  const config = readConfig();
  if (options.sqlite || config.backend === 'sqlite' || explicit && (explicit.endsWith('.sqlite') || explicit.endsWith('.db'))) {
    return new SqliteDatabase({ filename: explicit === ':memory:' ? ':memory:' : dbPath(explicit) });
  }
  return openJsonDb(explicit);
};
const withDb = async (explicit, fn, options = {}) => {
  const db = await openDb(explicit, options);
  try { await fn(db); } finally { if (typeof db.close === 'function') await db.close(); }
};

const ensureParent = (target) => fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });

async function createProject(directory = '.', { force = false } = {}) {
  const root = path.resolve(directory);
  fs.mkdirSync(root, { recursive: true });
  const configFile = path.join(root, 'jsondb.config.json');
  if (fs.existsSync(configFile) && !force) throw new Error(`Refusing to overwrite ${configFile}; pass --force to replace it`);
  fs.writeFileSync(configFile, JSON.stringify({ backend: 'json', dir: './data', pretty: true }, null, 2) + '\n');
  const example = path.join(root, 'jsondb-example.js');
  if (!fs.existsSync(example) || force) {
    fs.writeFileSync(example, `const JsonDB = require('jsondb-lite-database');\n\nasync function main() {\n  const db = await new JsonDB().connect({ dir: './data' });\n  const posts = db.collection('posts');\n  await posts.insert({ title: 'Hello JsonDB', published: true });\n  console.log(await posts.find({ published: true }));\n}\n\nmain().catch((error) => { console.error(error); process.exitCode = 1; });\n`);
  }
  out(`${good('Created')} ${path.relative(process.cwd(), configFile) || 'jsondb.config.json'}`);
  out(`${good('Created')} ${path.relative(process.cwd(), example)}`);
}

const program = new Command();
program
  .name('jsondb')
  .description('JsonDB 2 — document storage and dynamic content for Node.js')
  .version(pkg.version, '-V, --version', 'Print version')
  .option('--create', 'Scaffold a JsonDB project; an optional following argument is the directory')
  .option('--migration', 'Run migration from JSON files; an optional following argument is the source directory')
  .option('--db <file>', 'Database path for global convenience flags')
  .option('--dry-run', 'Preview global migration without writing')
  .option('--force', 'Overwrite generated files when using --create')
  .allowExcessArguments()
  .showHelpAfterError('(use --help for available commands)');

program.command('create [directory]')
  .description('Scaffold configuration and a JavaScript example')
  .option('--force', 'Overwrite generated files')
  .action((directory, options) => createProject(directory, options));

program.command('status')
  .description('Show database file, size, and integrity')
  .option('--db <file>', 'SQLite database path')
  .option('--json', 'Print machine-readable JSON')
  .action(async (options) => {
    const filename = dbPath(options.db);
    if (!fs.existsSync(filename)) {
      const report = { status: 'not-initialized', database: filename };
      if (options.json) out(JSON.stringify(report, null, 2));
      else out(`${warn('Not initialized')} ${filename}\nRun ${title('jsondb create')} or connect from your application.`);
      return;
    }
    await withDb(filename, async (db) => {
      const integrity = db.raw.pragma('quick_check').map((row) => row.quick_check);
      const collections = db.raw.prepare('SELECT collection, count(*) AS records FROM documents GROUP BY collection ORDER BY collection').all();
      const report = { status: integrity.every((item) => item === 'ok') ? 'ok' : 'error', backend: 'sqlite', database: filename, bytes: fs.statSync(filename).size, integrity, collections };
      if (options.json) out(JSON.stringify(report, null, 2));
      else {
        out(title(' JsonDB status'));
        out(`  Backend    ${good('SQLite')}`);
        out(`  Database   ${filename}`);
        out(`  Size       ${report.bytes} bytes`);
        out(`  Integrity  ${integrity.every((item) => item === 'ok') ? good('OK') : bad(integrity.join(', '))}`);
        out(`  Collections ${collections.length ? collections.map((item) => `${item.collection} (${item.records})`).join(', ') : dim('none yet')}`);
      }
      if (report.status !== 'ok') process.exitCode = 1;
    });
  });

program.command('doctor')
  .description('Check config, SQLite integrity, and filesystem access')
  .option('--db <file>', 'SQLite database path')
  .action(async (options) => {
    const filename = dbPath(options.db);
    if (!fs.existsSync(filename)) {
      out(`${warn('Database not found:')} ${filename}`);
      out('This is normal for a new project. Run jsondb create or open the SDK to initialize it.');
      return;
    }
    await withDb(filename, async (db) => {
      const check = db.raw.pragma('integrity_check').map((row) => row.integrity_check);
      if (check.length === 1 && check[0] === 'ok') out(`${good('✓')} SQLite integrity check passed`);
      else { out(`${bad('✗')} Integrity check failed: ${check.join('; ')}`); process.exitCode = 1; }
      fs.accessSync(path.dirname(filename), fs.constants.R_OK | fs.constants.W_OK);
      out(`${good('✓')} Database directory is readable and writable`);
    });
  });

program.command('migrate')
  .alias('migration')
  .description('Import JSON collection files into SQLite; source files are left untouched')
  .option('--from <directory>', 'JSON collection directory', './data')
  .option('--db <file>', 'SQLite database path')
  .option('--dry-run', 'Validate and report without writing')
  .action(async (options) => {
    const preview = Boolean(options.dryRun || process.argv.includes('--dry-run'));
    await withDb(preview ? ':memory:' : options.db, async (db) => {
      const report = await db.importDirectory(path.resolve(options.from), { dryRun: preview });
      out(preview ? title('Migration preview') : title('Migration complete'));
      report.forEach((item) => out(`  ${good('✓')} ${item.name}: ${item.records} records`));
      if (!report.length) out(dim('No JSON collection files found.'));
      out(dim('Original JSON files are retained. Back up the SQLite database before production migration.'));
    });
  });

program.command('backup <file>')
  .description('Create a consistent SQLite backup')
  .option('--db <file>', 'Source SQLite database path')
  .action(async (file, options) => withDb(options.db, async (db) => {
    const target = await db.backup(file);
    out(`${good('Backup created')} ${target}`);
  }));

program.command('restore <file>')
  .description('Restore a SQLite database from a backup file')
  .option('--db <file>', 'Destination database path')
  .option('--force', 'Replace existing destination')
  .action(async (file, options) => {
    const source = path.resolve(file);
    const dbIndex = process.argv.indexOf('--db');
    const target = dbIndex >= 0 && process.argv[dbIndex + 1]
      ? path.resolve(process.argv[dbIndex + 1])
      : dbPath(options.db);
    if (!fs.existsSync(source)) throw new Error(`Backup does not exist: ${source}`);
    if (fs.existsSync(target) && !options.force) throw new Error(`Destination exists; pass --force to replace ${target}`);
    const check = new (require('better-sqlite3'))(source, { readonly: true });
    try {
      const integrity = check.pragma('quick_check').map((row) => row.quick_check);
      if (integrity.length !== 1 || integrity[0] !== 'ok') throw new Error('Backup failed SQLite integrity check');
    } finally { check.close(); }
    ensureParent(target);
    fs.copyFileSync(source, target);
    out(`${good('Restored')} ${target}`);
  });

program.command('export <directory>')
  .description('Export each collection as portable JSON')
  .option('--db <file>', 'SQLite database path')
  .action(async (directory, options) => withDb(options.db, async (db) => {
    const names = await db.exportDirectory(path.resolve(directory));
    out(`${good('Exported')} ${names.length} collection(s) to ${path.resolve(directory)}`);
  }));

program.command('import <directory>')
  .description('Import portable JSON collection files')
  .option('--db <file>', 'SQLite database path')
  .option('--dry-run', 'Validate and report without writing')
  .action(async (directory, options) => {
    const preview = Boolean(options.dryRun || process.argv.includes('--dry-run'));
    await withDb(preview ? ':memory:' : options.db, async (db) => {
      const report = await db.importDirectory(path.resolve(directory), { dryRun: preview });
      report.forEach((item) => out(`${good(preview ? 'Valid' : 'Imported')} ${item.name}: ${item.records} records`));
    });
  });

program.command('content:type <name>')
  .description('Register or update a content type from a JSON Schema file')
  .requiredOption('--schema <file>', 'JSON Schema file')
  .option('--db <file>', 'SQLite database path')
  .action(async (name, options) => withDb(options.db, async (db) => {
    const schema = JSON.parse(fs.readFileSync(path.resolve(options.schema), 'utf8'));
    const type = new ContentService(db).defineType(name, schema);
    out(`${good('Content type saved')} ${type.name}`);
  }));

program.command('serve')
  .description('Start the Express API (requires JSONDB_API_TOKEN)')
  .option('--db <file>', 'SQLite database path')
  .option('--host <host>', 'Bind address', '127.0.0.1')
  .option('--port <port>', 'Port', '3000')
  .action(async (options) => {
    const token = process.env.JSONDB_API_TOKEN;
    if (!token) throw new Error('Set JSONDB_API_TOKEN before serving the API');
    const db = openDb(options.db);
    const app = require('express')();
    const content = new ContentService(db);
    app.use('/api', createApi({
      db,
      content,
      authenticate(req, res, next) {
        const supplied = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
        const a = Buffer.from(supplied);
        const b = Buffer.from(token);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Valid bearer token required' } });
        next();
      },
    }));
    app.listen(Number(options.port), options.host, () => out(`${good('JsonDB API listening')} http://${options.host}:${options.port}/api`));
    const close = () => { db.close().finally(() => process.exit(0)); };
    process.on('SIGINT', close);
    process.on('SIGTERM', close);
  });

const LOGO = [
  '     ██╗███████╗ ██████╗ ███╗   ██╗██████╗ ██████╗ ',
  '     ██║██╔════╝██╔═══██╗████╗  ██║██╔══██╗██╔══██╗',
  '     ██║███████╗██║   ██║██╔██╗ ██║██║  ██║██████╔╝',
  '██   ██║╚════██║██║   ██║██║╚██╗██║██║  ██║██╔══██╗',
  '╚█████╔╝███████║╚██████╔╝██║ ╚████║██████╔╝██████╔╝',
  ' ╚════╝ ╚══════╝ ╚═════╝ ╚═╝  ╚═══╝╚═════╝ ╚═════╝ ',
];
const DOTTED_RULE = '  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·';
const italic = (text) => paint('3', text);
const magenta = (text) => paint('35', text);
const banner = () => {
  const lines = [];
  lines.push(magenta(DOTTED_RULE));
  LOGO.forEach((line, index) => lines.push(paint(index % 2 ? '1;96' : '1;95', line)));
  lines.push(`  ${italic(paint('1;97', 'JsonDB'))}  ${paint('33', '◆')}  ${paint('36', '2.0.0-beta.1')}  ${paint('32', '●')}  ${dim('documents · content · local-first')}`);
  lines.push(magenta(DOTTED_RULE));
  return lines.join('\n');
};

program.configureHelp({
  styleTitle: (titleText) => paint('1;93', titleText),
  styleCommandText: (text) => paint('1;36', text),
  styleDescriptionText: (text) => paint('37', text),
  styleOptionText: (text) => paint('32', text),
  styleArgumentText: (text) => paint('35', text),
});

program.addHelpText('before', `${banner()}\n\n`);

async function handleGlobalAliases(args) {
  if (args.includes('--create')) {
    const index = args.indexOf('--create');
    const directory = args[index + 1] && !args[index + 1].startsWith('-') ? args[index + 1] : '.';
    await createProject(directory, { force: args.includes('--force') });
    return true;
  }
  if (args.includes('--migration')) {
    const index = args.indexOf('--migration');
    const source = args[index + 1] && !args[index + 1].startsWith('-') ? args[index + 1] : './data';
    let database;
    const dbIndex = args.indexOf('--db');
    if (dbIndex !== -1) database = args[dbIndex + 1];
    const dryRun = args.includes('--dry-run');
    await withDb(dryRun && database && !fs.existsSync(path.resolve(database)) ? ':memory:' : database, async (db) => {
      const report = await db.importDirectory(path.resolve(source), { dryRun });
      out(dryRun ? title('Migration preview') : title('Migration complete'));
      report.forEach((item) => out(`  ${good(dryRun ? 'Valid' : '✓')} ${item.name}: ${item.records} records`));
    });
    return true;
  }
  return false;
}

async function main() {
  try {
    const args = process.argv.slice(2);
    if (await handleGlobalAliases(args)) return;
    await program.parseAsync(process.argv);
  } catch (error) {
    process.stderr.write(`${bad('Error')} ${error.message}\n`);
    process.exitCode = 1;
  }
}

main();
