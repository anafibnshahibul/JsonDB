'use strict';

const JsonDB = require('./lib/index.js');
const { SqliteDatabase } = require('./lib/sqlite.js');
const { ContentService } = require('./lib/content.js');
const { createApi } = require('./lib/api.js');

module.exports = Object.assign(JsonDB, {
  JsonDB,
  SqliteDatabase,
  ContentService,
  createApi,
});
