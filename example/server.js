'use strict';

require('dotenv').config({ path: require('node:path').join(__dirname, '.env'), quiet: true });
const path = require('node:path');
const express = require('express');
const { SqliteDatabase, ContentService, createApi } = require('../');

const port = Number(process.env.JSONDB_API_PORT || 3000);
const host = process.env.JSONDB_API_HOST || '127.0.0.1';
const filename = process.env.JSONDB_DATABASE
  ? path.resolve(__dirname, process.env.JSONDB_DATABASE)
  : path.join(__dirname, 'data', 'example.sqlite');

const db = new SqliteDatabase({ filename });
const content = new ContentService(db);
const app = express();

app.disable('x-powered-by');
app.use(express.urlencoded({ extended: true }));
app.use('/api', createApi({
  db,
  content,
  bodyLimit: '100kb',
  authenticate(req, res, next) {
    const token = process.env.JSONDB_API_TOKEN;
    if (!token) return res.status(503).json({ error: { code: 'SERVER_TOKEN_NOT_CONFIGURED' } });
    if (req.get('authorization') !== `Bearer ${token}`) return res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
    next();
  },
}));

app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.get('/partials/products', (req, res) => {
  const category = typeof req.query.category === 'string' ? req.query.category : 'all';
  const products = db.collection('products').find({ ...(category === 'all' ? {} : { category }) }, { sort: { name: 1 } });
  Promise.resolve(products).then((rows) => {
    res.type('html').send(rows.map((product) => `
      <article class="card product-card">
        <div>
          <span class="tag">${escapeHtml(product.category)}</span>
          <h3>${escapeHtml(product.name)}</h3>
        </div>
        <strong>$${Number(product.price).toFixed(2)}</strong>
      </article>
    `).join(''));
  }).catch(nextError(res));
});

app.get('/partials/articles', (req, res) => {
  const articles = content.list('articles', { publishedOnly: true, limit: 20 });
  res.type('html').send(articles.map((article) => `
    <article class="card article-card">
      <span class="tag">${escapeHtml(article.locale)}</span>
      <h3>${escapeHtml(article.title)}</h3>
      <p>${escapeHtml(article.body)}</p>
      <small>Version ${article.version} · ${escapeHtml(article.updatedAt)}</small>
    </article>
  `).join(''));
});

app.post('/partials/products', (req, res) => {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const category = typeof req.body.category === 'string' ? req.body.category.trim() : '';
  const price = Number(req.body.price);
  if (!name || !category || !Number.isFinite(price) || price < 0) {
    return res.status(422).type('html').send('<div class="notice error">Name, category, and a valid price are required.</div>');
  }
  db.collection('products').insert({ name, category, price, published: true })
    .then(() => res.status(201).type('html').send(`<div class="notice success">Added ${escapeHtml(name)}.</div><div hx-get="/partials/products?category=all" hx-trigger="load"></div>`))
    .catch(nextError(res));
});

app.get('/health', (req, res) => res.json({ status: 'ok', database: filename }));

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character]));
}

function nextError(res) {
  return (error) => {
    console.error(error);
    res.status(500).type('html').send('<div class="notice error">Unable to complete the request.</div>');
  };
}

const server = app.listen(port, host, () => {
  console.log(`JsonDB HTMX example: http://${host}:${port}`);
  console.log(`Database: ${filename}`);
});

async function close() {
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
}

process.on('SIGINT', close);
process.on('SIGTERM', close);
