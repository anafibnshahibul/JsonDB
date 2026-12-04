/// <reference types="node" />

import type { Request, Response, NextFunction, Router } from 'express';
import { EventEmitter } from 'node:events';

declare class JsonDB extends EventEmitter {
  static readonly SCHEMA: string;
  static readonly CONFIG_FILE: string;
  static readonly DEFAULT_CONFIG: JsonDB.Config;
  static readonly JsonDB: typeof JsonDB;
  static loadConfig(cwd?: string): Partial<JsonDB.Config>;
  static validateConfig(config: JsonDB.Config): JsonDB.Config;
  static inspect(directory: string): JsonDB.CollectionReport[];
  static migrate(directory: string): Promise<JsonDB.MigrationResult[]>;

  dir: string | null;
  pretty: boolean;
  connect(options?: Partial<JsonDB.Config>): Promise<this>;
  collection<T extends JsonDB.Document = JsonDB.Document>(name: string): JsonDB.JsonCollection<T>;
  transaction<T>(names: string[], callback: (tx: JsonDB.Transaction) => T | Promise<T>): Promise<T>;
}

declare namespace JsonDB {
  interface Document {
    _id?: string | number;
    createdAt?: string;
    updatedAt?: string;
    [key: string]: unknown;
  }

  interface Config {
    dir: string;
    pretty: boolean;
    backend?: 'json' | 'sqlite';
    lock: { timeoutMs: number; staleMs: number; retryMs: number };
  }

  interface FindOptions {
    sort?: Record<string, 1 | -1>;
    skip?: number;
    limit?: number;
  }

  interface JsonCollection<T extends Document = Document> {
    insert(document: T): Promise<T>;
    insert(documents: T[]): Promise<T[]>;
    find(query?: Record<string, unknown>, options?: FindOptions): Promise<T[]>;
    findOne(query?: Record<string, unknown>): Promise<T | null>;
    count(query?: Record<string, unknown>): Promise<number>;
    update(query: Record<string, unknown>, changes: Partial<T> | ((document: T) => Partial<T>), options?: { multi?: boolean }): Promise<number>;
    delete(query: Record<string, unknown>, options?: { multi?: boolean }): Promise<number>;
    createIndex(field: string): Promise<{ field: string; entries: number }>;
    dropIndex(field: string): boolean;
    aggregate(pipeline: Array<Record<string, unknown>>): Promise<Array<Record<string, unknown>>>;
  }

  interface Transaction {
    collection<T extends Document = Document>(name: string): Pick<JsonCollection<T>, 'insert' | 'find' | 'findOne' | 'count' | 'update' | 'delete'>;
  }

  interface SqliteOptions {
    filename?: string;
    dir?: string;
    busyTimeoutMs?: number;
  }

  interface SqliteCollection<T extends Document = Document> {
    insert(document: T): Promise<T>;
    insert(documents: T[]): Promise<T[]>;
    find(query?: Record<string, unknown>, options?: FindOptions): Promise<T[]>;
    findOne(query?: Record<string, unknown>): Promise<T | null>;
    count(query?: Record<string, unknown>): Promise<number>;
    update(query: Record<string, unknown>, changes: Partial<T> | ((document: T) => Partial<T>), options?: { multi?: boolean }): Promise<number>;
    delete(query: Record<string, unknown>, options?: { multi?: boolean }): Promise<number>;
    createIndex(field: string): Promise<{ field: string; name: string }>;
    dropIndex(field: string): Promise<boolean>;
  }

  class SqliteDatabase {
    constructor(options?: SqliteOptions);
    readonly filename: string;
    collection<T extends Document = Document>(name: string): SqliteCollection<T>;
    transaction<T>(names: string[], callback: (tx: Transaction) => T | Promise<T>): Promise<T>;
    close(): Promise<void>;
    backup(filename: string): Promise<string>;
    exportDirectory(directory: string): Promise<string[]>;
    importDirectory(directory: string, options?: { dryRun?: boolean }): Promise<Array<{ name: string; records: number; file: string }>>;
  }

  interface ContentType<T extends Record<string, unknown> = Record<string, unknown>> {
    name: string;
    schema: Record<string, unknown>;
    validate?: (data: T) => boolean;
  }

  interface ContentRecord<T extends Record<string, unknown> = Record<string, unknown>> extends Document {
    _id: string;
    locale: string;
    status: 'draft' | 'published';
    version: number;
    publishedAt?: string | null;
    data?: T;
  }

  class ContentService {
    constructor(database: SqliteDatabase);
    defineType<T extends Record<string, unknown>>(name: string, schema: Record<string, unknown>): ContentType<T>;
    getType<T extends Record<string, unknown>>(name: string): ContentType<T> | null;
    listTypes(): ContentType[];
    create<T extends Record<string, unknown>>(name: string, data: T, options?: { locale?: string }): ContentRecord<T>;
    update<T extends Record<string, unknown>>(name: string, id: string, changes: Partial<T>, options?: { expectedVersion?: number }): ContentRecord<T> | null;
    setPublished(name: string, id: string, published: boolean): ContentRecord | null;
    get<T extends Record<string, unknown>>(name: string, id: string, options?: { publishedOnly?: boolean }): ContentRecord<T> | null;
    list<T extends Record<string, unknown>>(name: string, options?: { status?: 'draft' | 'published'; locale?: string; limit?: number; offset?: number; publishedOnly?: boolean }): ContentRecord<T>[];
    history(name: string, id: string): Array<{ version: number; status: string; data: ContentRecord; createdAt: string }>;
  }

  interface ApiOptions {
    db: SqliteDatabase | JsonDB;
    content?: ContentService;
    authenticate: (req: Request, res: Response, next: NextFunction) => unknown;
    bodyLimit?: string | number;
    maxPageSize?: number;
    rateLimitOptions?: { windowMs?: number; limit?: number };
  }

  function createApi(options: ApiOptions): Router;

  interface CollectionReport {
    name: string;
    file: string;
    size: number;
    records: number;
    status: 'ok' | 'legacy' | 'invalid';
    problems: string[];
  }

  interface MigrationResult { name: string; action: 'migrated' | 'skipped' | 'unchanged'; detail: string }
}

export = JsonDB;
