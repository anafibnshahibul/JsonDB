import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import { SqliteDatabase, ContentService, createApi } from 'jsondb-lite-database';

const app = express();
const host = process.env.JSONDB_API_HOST || '127.0.0.1';
const port = Number(process.env.JSONDB_API_PORT || 3000);
const databaseFile = path.resolve(process.cwd(), process.env.JSONDB_DATABASE || './data/example.sqlite');

const db = new SqliteDatabase({ filename: databaseFile });
const content = new ContentService(db);

app.disable('x-powered-by');
app.use(express.urlencoded({ extended: true }));
app.use('/api', createApi({
  db,
  content,
  authenticate(req: Request, res: Response, next: NextFunction): void {
    const token = process.env.JSONDB_API_TOKEN;
    if (!token) { res.status(503).json({ error: { code: 'SERVER_TOKEN_NOT_CONFIGURED' } }); return; }
    if (req.get('authorization') !== `Bearer ${token}`) { res.status(401).json({ error: { code: 'UNAUTHORIZED' } }); return; }
    next();
  },
}));
app.use(express.static(path.resolve(process.cwd(), 'public')));
app.get('/', (_req, res) => res.sendFile(path.resolve(process.cwd(), 'public', 'index.html')));

app.get('/partials/products', async (req, res, next) => {
  try {
    const category = typeof req.query.category === 'string' ? req.query.category : 'all';
    const rows = await db.collection<{ name: string; category: string; price: number }>('products').find(category === 'all' ? {} : { category }, { sort: { name: 1 } });
    res.type('html').send(rows.map((row) => `<article class="card product-card"><div><span class="tag">${escapeHtml(row.category)}</span><h3>${escapeHtml(row.name)}</h3></div><strong>$${row.price.toFixed(2)}</strong></article>`).join(''));
  } catch (error) { next(error); }
});

app.post('/partials/products', async (req, res) => {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const category = typeof req.body.category === 'string' ? req.body.category.trim() : '';
  const price = Number(req.body.price);
  if (!name || !category || !Number.isFinite(price) || price < 0) {
    res.status(422).type('html').send('<div class="notice error">Name, category, and a valid price are required.</div>');
    return;
  }
  await db.collection('products').insert({ name, category, price, published: true });
  res.status(201).type('html').send(`<div class="notice success">Added ${escapeHtml(name)}.</div><div hx-get="/partials/products?category=all" hx-trigger="load"></div>`);
});

app.get('/partials/articles', (_req, res) => {
  const rows = content.list<{ title: string; body: string; locale: string }>('articles', { publishedOnly: true });
  res.type('html').send(rows.map((row) => `<article class="card article-card"><span class="tag">${escapeHtml(row.locale)}</span><h3>${escapeHtml(row.title)}</h3><p>${escapeHtml(row.body)}</p></article>`).join(''));
});

app.get('/health', (_req, res) => res.json({ status: 'ok', database: databaseFile }));

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character] ?? character);
}

const server = app.listen(port, host, () => console.log(`JsonDB HTMX example: http://${host}:${port}`));

async function close(): Promise<void> {
  server.close(async () => { await db.close(); process.exit(0); });
}
process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());
