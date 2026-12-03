import JsonDB = require('../index');

async function typeContract(): Promise<void> {
  const legacy = new JsonDB();
  const db = await legacy.connect({ dir: './tmp', pretty: true });
  const users = db.collection<{ name: string; active: boolean }>('users');
  const inserted = await users.insert({ name: 'Ada', active: true });
  const name: string | undefined = inserted.name;
  const sqlite = new JsonDB.SqliteDatabase({ filename: './data/test.sqlite' });
  const content = new JsonDB.ContentService(sqlite);
  content.defineType('posts', { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] });
  const router = JsonDB.createApi({ db: sqlite, authenticate: (_req, _res, next) => next() });
  void name;
  void router;
  await sqlite.close();
}

void typeContract;
