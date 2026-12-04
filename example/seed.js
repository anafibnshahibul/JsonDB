'use strict';

require('dotenv').config({ path: require('node:path').join(__dirname, '.env'), quiet: true });
const path = require('node:path');
const { SqliteDatabase, ContentService } = require('../');

async function main() {
  const filename = process.env.JSONDB_DATABASE
    ? path.resolve(__dirname, process.env.JSONDB_DATABASE)
    : path.join(__dirname, 'data', 'example.sqlite');
  const db = new SqliteDatabase({ filename });

  const products = db.collection('products');
  await products.createIndex('category');
  const existing = await products.count();
  if (!existing) {
    await products.insert([
      { name: 'Mechanical Keyboard', category: 'hardware', price: 79, published: true },
      { name: 'Wireless Mouse', category: 'hardware', price: 49, published: true },
      { name: 'Desk Lamp', category: 'office', price: 35, published: false },
    ]);
  }

  const content = new ContentService(db);
  content.defineType('articles', {
    type: 'object', additionalProperties: false,
    properties: { title: { type: 'string' }, body: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } },
    required: ['title', 'body'],
  });
  content.defineType('pages', {
    type: 'object', additionalProperties: false,
    properties: { title: { type: 'string' }, slug: { type: 'string' }, body: { type: 'string' } },
    required: ['title', 'slug', 'body'],
  });

  if (!content.list('articles').length) {
    const article = content.create('articles', { title: 'Welcome to JsonDB', body: 'A local-first content example.', tags: ['jsondb', 'sqlite', 'htmx'] }, { locale: 'en' });
    content.setPublished('articles', article._id, true);
  }
  if (!content.list('pages').length) {
    content.create('pages', { title: 'About', slug: 'about', body: 'This example uses JsonDB 2 with HTMX and Express.' }, { locale: 'en' });
  }

  console.log(`Database: ${filename}`);
  console.log('Products:', await products.count());
  console.log('Published articles:', content.list('articles', { publishedOnly: true }).length);
  await db.close();
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
