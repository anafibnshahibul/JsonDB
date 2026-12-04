import * as JsonDB from 'jsondb-lite-database';

async function main(): Promise<void> {
  const db = new JsonDB.SqliteDatabase({ filename: './data/example.sqlite' });
  const content = new JsonDB.ContentService(db);
  content.defineType('articles', {
    type: 'object',
    properties: {
      title: { type: 'string' },
      body: { type: 'string' },
    },
    required: ['title', 'body'],
  });
  const article = content.create('articles', { title: 'Typed article', body: 'Works with TypeScript.' });
  console.log(article._id);
  await db.close();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
