'use strict';

require('dotenv').config({ path: require('node:path').join(__dirname, '.env'), quiet: true });
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const JsonDB = require('../');

const port = Number(process.env.JSONDB_API_PORT || 3000);
const host = process.env.JSONDB_API_HOST || '127.0.0.1';
const dir = path.resolve(__dirname, process.env.JSONDB_DATABASE || './data');
const sqliteMode = process.env.JSONDB_BACKEND === 'sqlite';

let db;
let content;
let closeDatabase;

async function start() {
  if (sqliteMode) {
    db = new JsonDB.SqliteDatabase({ filename: path.join(dir, 'example.sqlite') });
    content = new JsonDB.ContentService(db);
    closeDatabase = () => db.close();
  } else {
    db = await new JsonDB().connect({ dir });
    closeDatabase = async () => {};
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(rateLimit({ windowMs: 60_000, limit: 100, standardHeaders: 'draft-8', legacyHeaders: false }));
  app.use(express.urlencoded({ extended: true, limit: '100kb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

  app.get('/health', (req, res) => res.json({ status: 'ok', backend: sqliteMode ? 'sqlite' : 'json', dir }));

  app.get('/partials/products', async (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : 'all';
    const rows = await db.collection('products').find(category === 'all' ? {} : { category }, { sort: { name: 1 } });
    res.type('html').send(rows.map((row) => `
      <article class="card product-card"><div><span class="tag">${escapeHtml(row.category)}</span><h3>${escapeHtml(row.name)}</h3></div><strong>$${Number(row.price).toFixed(2)}</strong></article>
    `).join(''));
  });

  app.get('/partials/articles', async (req, res) => {
    let rows;
    if (sqliteMode) rows = content.list('articles', { publishedOnly: true, limit: 20 });
    else rows = await db.collection('articles').find({ status: 'published' }, { sort: { title: 1 }, limit: 20 });
    res.type('html').send(rows.map((row) => `
      <article class="card article-card"><span class="tag">${escapeHtml(row.locale || 'en')}</span><h3>${escapeHtml(row.title)}</h3><p>${escapeHtml(row.body)}</p></article>
    `).join(''));
  });

  app.post('/partials/products', async (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
    const category = typeof req.body.category === 'string' ? req.body.category.trim().slice(0, 40) : '';
    const price = Number(req.body.price);
    if (!name || !category || !Number.isFinite(price) || price < 0 || price > 1_000_000) {
      return res.status(422).type('html').send('<div class="notice error">Name, category, and a valid price are required.</div>');
    }
    await db.collection('products').insert({ name, category, price, published: true });
    res.status(201).type('html').send(`<div class="notice success">Added ${escapeHtml(name)}.</div><div hx-get="/partials/products?category=all" hx-trigger="load"></div>`);
  });

  app.use((error, req, res, next) => {
    console.error(error);
    res.status(500).type('html').send('<div class="notice error">Unable to complete the request.</div>');
  });

  const server = app.listen(port, host, () => {
    console.log(`JsonDB HTMX example: http://${host}:${port}`);
    console.log(`Backend: ${sqliteMode ? 'SQLite (opt-in)' : 'JSON files (default)'}`);
    console.log(`Storage: ${dir}`);
  });

  async function close() {
    server.close(async () => { await closeDatabase(); process.exit(0); });
  }
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[character]));
}

start().catch((error) => { console.error(error); process.exitCode = 1; });
