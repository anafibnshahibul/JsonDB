import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import JsonDB from 'jsondb-lite-database';

const app = express();
const host = process.env.JSONDB_API_HOST || '127.0.0.1';
const port = Number(process.env.JSONDB_API_PORT || 3000);
const dir = path.resolve(process.cwd(), process.env.JSONDB_DATABASE || './data');
const sqliteMode = process.env.JSONDB_BACKEND === 'sqlite';

async function start(): Promise<void> {
  let db: InstanceType<typeof JsonDB.SqliteDatabase> | JsonDB;
  if (sqliteMode) db = new JsonDB.SqliteDatabase({ filename: path.join(dir, 'example.sqlite') });
  else db = await new JsonDB().connect({ dir });

  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(rateLimit({ windowMs: 60_000, limit: 100, standardHeaders: 'draft-8', legacyHeaders: false }));
  app.use(express.urlencoded({ extended: true, limit: '100kb' }));
  app.use(express.static(path.resolve(process.cwd(), 'public')));

  app.get('/', (_req: Request, res: Response) => res.sendFile(path.resolve(process.cwd(), 'public', 'index.html')));
  app.get('/health', (_req: Request, res: Response) => res.json({ status: 'ok', backend: sqliteMode ? 'sqlite' : 'json', dir }));

  app.get('/partials/products', async (req: Request, res: Response) => {
    const category = typeof req.query.category === 'string' ? req.query.category : 'all';
    const rows = await db.collection<{ name: string; category: string; price: number }>('products').find(category === 'all' ? {} : { category }, { sort: { name: 1 } });
    res.type('html').send(rows.map((row) => `<article class="card product-card"><div><span class="tag">${escapeHtml(row.category)}</span><h3>${escapeHtml(row.name)}</h3></div><strong>$${row.price.toFixed(2)}</strong></article>`).join(''));
  });

  app.post('/partials/products', async (req: Request, res: Response) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
    const category = typeof req.body.category === 'string' ? req.body.category.trim().slice(0, 40) : '';
    const price = Number(req.body.price);
    if (!name || !category || !Number.isFinite(price) || price < 0 || price > 1_000_000) {
      res.status(422).type('html').send('<div class="notice error">Name, category, and a valid price are required.</div>');
      return;
    }
    await db.collection('products').insert({ name, category, price, published: true });
    res.status(201).type('html').send(`<div class="notice success">Added ${escapeHtml(name)}.</div>`);
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(error);
    res.status(500).type('html').send('<div class="notice error">Unable to complete the request.</div>');
  });

  const server = app.listen(port, host, () => console.log(`JsonDB HTMX example: http://${host}:${port} (${sqliteMode ? 'SQLite' : 'JSON'})`));
  const close = async (): Promise<void> => {
    server.close(async () => {
      if ('close' in db && typeof db.close === 'function') await db.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => void close());
  process.on('SIGTERM', () => void close());
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character] ?? character);
}

start().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
