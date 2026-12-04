'use strict';

const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('node:crypto');

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const parseObject = (value, label) => {
  if (!value) return {};
  let parsed;
  try { parsed = JSON.parse(value); } catch { throw Object.assign(new Error(`${label} must be valid JSON`), { status: 400 }); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Object.assign(new Error(`${label} must be a JSON object`), { status: 400 });
  return parsed;
};

function createApi({ db, content, authenticate, bodyLimit = '100kb', maxPageSize = 100, rateLimitOptions } = {}) {
  if (!db || typeof db.collection !== 'function') throw new TypeError('createApi() requires a database instance');
  if (typeof authenticate !== 'function') throw new TypeError('createApi() requires an authenticate middleware; configure auth explicitly');
  if (!Number.isInteger(maxPageSize) || maxPageSize < 1 || maxPageSize > 1000) throw new TypeError('maxPageSize must be an integer from 1 to 1000');

  const router = express.Router();
  router.use(express.json({ limit: bodyLimit, strict: true }));
  router.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  router.use(rateLimit({
    windowMs: rateLimitOptions?.windowMs || 60_000,
    limit: rateLimitOptions?.limit || 100,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  }));
  router.get('/health', (req, res) => res.json({ status: 'ok' }));
  router.use(authenticate);

  router.get('/collections/:name/documents', asyncRoute(async (req, res) => {
    if (!/^[A-Za-z0-9_-]+$/.test(req.params.name)) throw Object.assign(new Error('Invalid collection name'), { status: 400 });
    const limit = Math.min(maxPageSize, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const skip = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
    if (limit !== 50 && (limit < 1 || limit > 1000)) throw Object.assign(new Error('Invalid pagination value'), { status: 400 });
    const filter = parseObject(req.query.filter, 'filter');
    const sort = parseObject(req.query.sort, 'sort');
    const data = await db.collection(req.params.name).find(filter, { limit, skip, sort });
    res.json({ data, pagination: { limit, offset: skip, returned: data.length } });
  }));

  router.post('/collections/:name/documents', asyncRoute(async (req, res) => {
    if (!/^[A-Za-z0-9_-]+$/.test(req.params.name)) throw Object.assign(new Error('Invalid collection name'), { status: 400 });
    const result = await db.collection(req.params.name).insert(req.body);
    res.status(201).json({ data: result });
  }));

  router.get('/collections/:name/documents/:id', asyncRoute(async (req, res) => {
    const data = await db.collection(req.params.name).findOne({ _id: req.params.id });
    if (!data) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Document not found' } });
    res.json({ data });
  }));

  router.patch('/collections/:name/documents/:id', asyncRoute(async (req, res) => {
    const count = await db.collection(req.params.name).update({ _id: req.params.id }, req.body, { multi: false });
    if (!count) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Document not found' } });
    res.json({ data: await db.collection(req.params.name).findOne({ _id: req.params.id }) });
  }));

  router.delete('/collections/:name/documents/:id', asyncRoute(async (req, res) => {
    const deleted = await db.collection(req.params.name).delete({ _id: req.params.id }, { multi: false });
    if (!deleted) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Document not found' } });
    res.status(204).end();
  }));

  if (content) {
    router.get('/content-types', (req, res) => res.json({ data: content.listTypes() }));
    router.get('/content/:type', (req, res) => {
      const limit = Math.min(maxPageSize, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
      const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
      res.json({ data: content.list(req.params.type, { limit, offset, status: req.query.status, locale: req.query.locale, publishedOnly: req.query.public === 'true' }) });
    });
    router.post('/content/:type', (req, res) => res.status(201).json({ data: content.create(req.params.type, req.body, { locale: req.query.locale || 'en' }) }));
    router.get('/content/:type/:id', (req, res) => {
      const data = content.get(req.params.type, req.params.id, { publishedOnly: req.query.public === 'true' });
      if (!data) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Content not found' } });
      res.json({ data });
    });
    router.patch('/content/:type/:id', (req, res) => {
      const data = content.update(req.params.type, req.params.id, req.body, { expectedVersion: req.get('if-match') ? Number(req.get('if-match')) : undefined });
      if (!data) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Content not found' } });
      res.json({ data });
    });
    router.post('/content/:type/:id/publish', (req, res) => {
      const data = content.setPublished(req.params.type, req.params.id, true);
      if (!data) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Content not found' } });
      res.json({ data });
    });
    router.post('/content/:type/:id/unpublish', (req, res) => {
      const data = content.setPublished(req.params.type, req.params.id, false);
      if (!data) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Content not found' } });
      res.json({ data });
    });
  }

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status || (error.code === 'TRANSACTION_BUSY' ? 503 : error.code === 'VALIDATION_ERROR' ? 422 : error.code === 'VERSION_CONFLICT' ? 409 : error instanceof TypeError ? 400 : 500);
    const requestId = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const message = status >= 500 ? 'Internal server error' : error.message;
    res.status(status).json({ error: { code: error.code || (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'), message, requestId, ...(status < 500 && error.details ? { details: error.details } : {}) } });
  });
  return router;
}

module.exports = { createApi };
