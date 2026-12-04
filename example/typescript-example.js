'use strict';
const { SqliteDatabase, ContentService } = require('../');

async function main() {
  const db = new SqliteDatabase({ filename: './data/example.sqlite' });
  const content = new ContentService(db);
  content.defineType('articles', {
    type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' } }, required: ['title', 'body'],
  });
  const article = content.create('articles', { title: 'Typed article', body: 'Works with JavaScript too.' });
  console.log(article._id);
  await db.close();
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
