'use strict';

require('dotenv').config({ path: require('node:path').join(__dirname, '.env'), quiet: true });
const path = require('node:path');
const JsonDB = require('../');

async function main() {
  const dir = path.resolve(__dirname, process.env.JSONDB_DATABASE || './data');

  if (process.env.JSONDB_BACKEND === 'sqlite') {
    const db = new JsonDB.SqliteDatabase({ filename: path.join(dir, 'example.sqlite') });
    const products = db.collection('products');
    if (!await products.count()) {
      await products.insert([
        { name: 'Mechanical Keyboard', category: 'hardware', price: 79, published: true },
        { name: 'Wireless Mouse', category: 'hardware', price: 49, published: true },
        { name: 'Desk Lamp', category: 'office', price: 35, published: false },
      ]);
    }
    console.log(`SQLite database: ${path.join(dir, 'example.sqlite')}`);
    console.log('Products:', await products.count());
    await db.close();
    return;
  }

  const db = await new JsonDB().connect({ dir });
  const products = db.collection('products');
  await products.createIndex('category');
  if (!await products.count()) {
    await products.insert([
      { name: 'Mechanical Keyboard', category: 'hardware', price: 79, published: true },
      { name: 'Wireless Mouse', category: 'hardware', price: 49, published: true },
      { name: 'Desk Lamp', category: 'office', price: 35, published: false },
    ]);
  }
  const articles = db.collection('articles');
  if (!await articles.count()) {
    await articles.insert([
      { title: 'Welcome to JsonDB', body: 'A local-first JSON database for Node.js.', locale: 'en', status: 'published', version: 1 },
      { title: 'HTMX with JsonDB', body: 'Build server-rendered pages with small HTML fragments.', locale: 'en', status: 'published', version: 1 },
    ]);
  }
  console.log(`JSON database: ${dir}`);
  console.log('Products:', await products.count());
  console.log('Published articles:', (await articles.find({ status: 'published' })).length);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
