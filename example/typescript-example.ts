import JsonDB = require('jsondb-lite-database');

async function main(): Promise<void> {
  const db = await new JsonDB().connect({ dir: './data' });
  const articles = db.collection<{ title: string; body: string; locale: string; status: 'draft' | 'published' }>('articles');
  await articles.insert({ title: 'Typed JSON article', body: 'Uses the default JSON-file backend.', locale: 'en', status: 'draft' });
  console.log(await articles.find({ status: 'draft' }));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
