import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Pool, type PoolConfig } from 'pg';

type Gender = 'female' | 'male';

interface StoredCard {
  id: string;
  word: string;
  meaning: string;
  category: string | null;
  reviewCount: number;
  mastered: boolean;
  createdAt: number;
}

interface StoredUser {
  uid: string;
  username: string;
  usernameLower: string;
  passwordSalt: string;
  passwordHash: string;
  gender: Gender;
  categories: string[];
  cards: StoredCard[];
  createdAt: number;
}

interface StoredSession {
  uid: string;
  expiresAt: number;
}

interface DatabaseSchema {
  users: Record<string, StoredUser>;
  sessions: Record<string, StoredSession>;
}

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
const SESSION_COOKIE = 'auria_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const USERNAME_REGEX = /^[a-zA-Z0-9_.-]{3,30}$/;

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DATA_FILE = path.resolve(DATA_DIR, 'vocab-store.json');

// Session signing key from env or ephemeral strong random fallback
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

// Simple in-memory sliding-window rate limiter for auth routes
const authAttempts = new Map<string, number[]>();
const RATE_WINDOW_MS = 5 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 15;

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const prev = (authAttempts.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  prev.push(now);
  authAttempts.set(key, prev);
  return prev.length > RATE_MAX_ATTEMPTS;
}

// ============================================================================
// Storage Abstraction: PostgreSQL via DATABASE_URL (Render / Neon / Prod)
// with seamless local JSON fallback ONLY when DATABASE_URL is unset
// ============================================================================

interface StorageBackend {
  kind: 'postgres' | 'local-json';
  init(): Promise<void>;
  findUserByUsernameLower(usernameLower: string): Promise<StoredUser | null>;
  findUserByUid(uid: string): Promise<StoredUser | null>;
  createUser(user: Omit<StoredUser, 'cards'>): Promise<StoredUser>;
  createSession(uid: string): Promise<string>;
  getSession(sessionId: string): Promise<StoredSession | null>;
  deleteSession(sessionId: string): Promise<void>;
  updateUserGender(uid: string, gender: Gender): Promise<void>;
  addUserCategories(uid: string, names: string[]): Promise<string[]>;
  removeUserCategory(uid: string, name: string): Promise<StoredUser | null>;
  addCard(uid: string, card: StoredCard): Promise<StoredCard[]>;
  bulkAddCards(uid: string, cards: StoredCard[]): Promise<StoredCard[]>;
  updateCard(
    uid: string,
    cardId: string,
    patch: Partial<Pick<StoredCard, 'word' | 'meaning' | 'category' | 'reviewCount' | 'mastered'>>
  ): Promise<{ card: StoredCard; cards: StoredCard[] } | null>;
  deleteCard(uid: string, cardId: string): Promise<StoredCard[] | null>;
}

function shouldPreferSsl(connectionString: string): boolean {
  const lower = connectionString.toLowerCase();
  if (lower.includes('sslmode=disable')) return false;
  if (lower.includes('sslmode=require') || lower.includes('sslmode=verify')) return true;
  if (lower.includes('localhost') || lower.includes('127.0.0.1')) return false;
  return true;
}

function createPgPool(connectionString: string, useSsl: boolean): Pool {
  const config: PoolConfig = {
    connectionString,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  };
  return new Pool(config);
}

function mapCardRow(row: {
  id: string;
  word: string;
  meaning: string;
  category: string | null;
  review_count: number;
  mastered: boolean;
  created_at: string | number;
}): StoredCard {
  return {
    id: row.id,
    word: row.word,
    meaning: row.meaning,
    category: row.category ?? null,
    reviewCount: Number(row.review_count || 0),
    mastered: Boolean(row.mastered),
    createdAt: Number(row.created_at || Date.now()),
  };
}

function createPostgresStorage(connectionString: string): StorageBackend {
  let pool = createPgPool(connectionString, shouldPreferSsl(connectionString));

  async function fetchCardsForUser(uid: string): Promise<StoredCard[]> {
    const res = await pool.query(
      `SELECT id, word, meaning, category, review_count, mastered, created_at
       FROM cards
       WHERE user_uid = $1
       ORDER BY created_at ASC`,
      [uid]
    );
    return res.rows.map(mapCardRow);
  }

  function mapUserRow(
    row: {
      uid: string;
      username: string;
      username_lower: string;
      password_salt: string;
      password_hash: string;
      gender: string;
      categories: unknown;
      created_at: string | number;
    },
    cards: StoredCard[]
  ): StoredUser {
    const cats = Array.isArray(row.categories)
      ? row.categories.filter((c): c is string => typeof c === 'string')
      : [];
    return {
      uid: row.uid,
      username: row.username,
      usernameLower: row.username_lower,
      passwordSalt: row.password_salt,
      passwordHash: row.password_hash,
      gender: row.gender === 'male' ? 'male' : 'female',
      categories: cats,
      cards,
      createdAt: Number(row.created_at || Date.now()),
    };
  }

  const backend: StorageBackend = {
    kind: 'postgres',

    async init(): Promise<void> {
      try {
        await pool.query('SELECT 1');
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        // Handle internal Render Postgres URLs that do not support SSL
        if (/does not support ssl/i.test(msg)) {
          await pool.end().catch(() => {});
          pool = createPgPool(connectionString, false);
          await pool.query('SELECT 1');
        } else {
          throw err;
        }
      }

      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          uid TEXT PRIMARY KEY,
          username TEXT NOT NULL,
          username_lower TEXT NOT NULL UNIQUE,
          password_salt TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          gender TEXT NOT NULL DEFAULT 'female',
          categories JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_at BIGINT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS cards (
          id TEXT PRIMARY KEY,
          user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
          word TEXT NOT NULL,
          meaning TEXT NOT NULL,
          category TEXT,
          review_count INTEGER NOT NULL DEFAULT 0,
          mastered BOOLEAN NOT NULL DEFAULT FALSE,
          created_at BIGINT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_cards_user_created ON cards(user_uid, created_at ASC);

        CREATE TABLE IF NOT EXISTS sessions (
          session_id TEXT PRIMARY KEY,
          uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
          expires_at BIGINT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
      `);
    },

    async findUserByUsernameLower(usernameLower: string): Promise<StoredUser | null> {
      const res = await pool.query(
        `SELECT uid, username, username_lower, password_salt, password_hash, gender, categories, created_at
         FROM users
         WHERE username_lower = $1
         LIMIT 1`,
        [usernameLower]
      );
      if (res.rows.length === 0) return null;
      const row = res.rows[0];
      const cards = await fetchCardsForUser(row.uid);
      return mapUserRow(row, cards);
    },

    async findUserByUid(uid: string): Promise<StoredUser | null> {
      const res = await pool.query(
        `SELECT uid, username, username_lower, password_salt, password_hash, gender, categories, created_at
         FROM users
         WHERE uid = $1
         LIMIT 1`,
        [uid]
      );
      if (res.rows.length === 0) return null;
      const row = res.rows[0];
      const cards = await fetchCardsForUser(row.uid);
      return mapUserRow(row, cards);
    },

    async createUser(user: Omit<StoredUser, 'cards'>): Promise<StoredUser> {
      await pool.query(
        `INSERT INTO users (uid, username, username_lower, password_salt, password_hash, gender, categories, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [
          user.uid,
          user.username,
          user.usernameLower,
          user.passwordSalt,
          user.passwordHash,
          user.gender,
          JSON.stringify(user.categories),
          user.createdAt,
        ]
      );
      return { ...user, cards: [] };
    },

    async createSession(uid: string): Promise<string> {
      const now = Date.now();
      await pool.query('DELETE FROM sessions WHERE expires_at <= $1', [now]);
      const sessionId = crypto.randomBytes(24).toString('base64url');
      await pool.query(
        'INSERT INTO sessions (session_id, uid, expires_at) VALUES ($1, $2, $3)',
        [sessionId, uid, now + SESSION_TTL_MS]
      );
      return signToken(sessionId);
    },

    async getSession(sessionId: string): Promise<StoredSession | null> {
      const res = await pool.query(
        'SELECT uid, expires_at FROM sessions WHERE session_id = $1 LIMIT 1',
        [sessionId]
      );
      if (res.rows.length === 0) return null;
      return {
        uid: res.rows[0].uid,
        expiresAt: Number(res.rows[0].expires_at),
      };
    },

    async deleteSession(sessionId: string): Promise<void> {
      await pool.query('DELETE FROM sessions WHERE session_id = $1', [sessionId]);
    },

    async updateUserGender(uid: string, gender: Gender): Promise<void> {
      await pool.query('UPDATE users SET gender = $1 WHERE uid = $2', [gender, uid]);
    },

    async addUserCategories(uid: string, names: string[]): Promise<string[]> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await client.query(
          'SELECT categories FROM users WHERE uid = $1 FOR UPDATE',
          [uid]
        );
        const existingRaw: unknown = res.rows[0]?.categories;
        const nextCats: string[] = Array.isArray(existingRaw)
          ? existingRaw.filter((c: unknown): c is string => typeof c === 'string')
          : [];
        names.forEach((cat) => {
          if (!nextCats.includes(cat)) {
            nextCats.push(cat);
          }
        });
        await client.query(
          'UPDATE users SET categories = $1::jsonb WHERE uid = $2',
          [JSON.stringify(nextCats), uid]
        );
        await client.query('COMMIT');
        return nextCats;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async removeUserCategory(uid: string, name: string): Promise<StoredUser | null> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const res = await client.query(
          'SELECT uid, username, username_lower, password_salt, password_hash, gender, categories, created_at FROM users WHERE uid = $1 FOR UPDATE',
          [uid]
        );
        if (res.rows.length === 0) {
          await client.query('ROLLBACK');
          return null;
        }
        const row = res.rows[0];
        const currentCats: string[] = Array.isArray(row.categories)
          ? row.categories.filter((c: unknown): c is string => typeof c === 'string')
          : [];
        const nextCats = currentCats.filter((c) => c !== name);

        await client.query(
          'UPDATE users SET categories = $1::jsonb WHERE uid = $2',
          [JSON.stringify(nextCats), uid]
        );
        await client.query(
          'UPDATE cards SET category = NULL WHERE user_uid = $1 AND category = $2',
          [uid, name]
        );
        await client.query('COMMIT');

        const cards = await fetchCardsForUser(uid);
        return mapUserRow({ ...row, categories: nextCats }, cards);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async addCard(uid: string, card: StoredCard): Promise<StoredCard[]> {
      await pool.query(
        `INSERT INTO cards (id, user_uid, word, meaning, category, review_count, mastered, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          card.id,
          uid,
          card.word,
          card.meaning,
          card.category,
          card.reviewCount,
          card.mastered,
          card.createdAt,
        ]
      );
      return fetchCardsForUser(uid);
    },

    async bulkAddCards(uid: string, cards: StoredCard[]): Promise<StoredCard[]> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const card of cards) {
          await client.query(
            `INSERT INTO cards (id, user_uid, word, meaning, category, review_count, mastered, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              card.id,
              uid,
              card.word,
              card.meaning,
              card.category,
              card.reviewCount,
              card.mastered,
              card.createdAt,
            ]
          );
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
      return fetchCardsForUser(uid);
    },

    async updateCard(
      uid: string,
      cardId: string,
      patch: Partial<Pick<StoredCard, 'word' | 'meaning' | 'category' | 'reviewCount' | 'mastered'>>
    ): Promise<{ card: StoredCard; cards: StoredCard[] } | null> {
      const existingRes = await pool.query(
        `SELECT id, word, meaning, category, review_count, mastered, created_at
         FROM cards
         WHERE id = $1 AND user_uid = $2
         LIMIT 1`,
        [cardId, uid]
      );
      if (existingRes.rows.length === 0) return null;

      const current = mapCardRow(existingRes.rows[0]);
      const next: StoredCard = {
        ...current,
        word: patch.word !== undefined ? patch.word : current.word,
        meaning: patch.meaning !== undefined ? patch.meaning : current.meaning,
        category: patch.category !== undefined ? patch.category : current.category,
        reviewCount:
          patch.reviewCount !== undefined ? patch.reviewCount : current.reviewCount,
        mastered: patch.mastered !== undefined ? patch.mastered : current.mastered,
      };

      await pool.query(
        `UPDATE cards
         SET word = $1, meaning = $2, category = $3, review_count = $4, mastered = $5
         WHERE id = $6 AND user_uid = $7`,
        [
          next.word,
          next.meaning,
          next.category,
          next.reviewCount,
          next.mastered,
          cardId,
          uid,
        ]
      );

      const cards = await fetchCardsForUser(uid);
      return { card: next, cards };
    },

    async deleteCard(uid: string, cardId: string): Promise<StoredCard[] | null> {
      const res = await pool.query(
        'DELETE FROM cards WHERE id = $1 AND user_uid = $2 RETURNING id',
        [cardId, uid]
      );
      if (res.rowCount === 0) return null;
      return fetchCardsForUser(uid);
    },
  };

  return backend;
}

function createLocalJsonStorage(): StorageBackend {
  let store: DatabaseSchema = { users: {}, sessions: {} };

  function loadStore(): DatabaseSchema {
    try {
      if (!fs.existsSync(DATA_FILE)) {
        return { users: {}, sessions: {} };
      }
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
      return {
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        sessions:
          parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
      };
    } catch {
      return { users: {}, sessions: {} };
    }
  }

  function saveStore(): void {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    }
    const tmpFile = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpFile, DATA_FILE);
  }

  return {
    kind: 'local-json',

    async init(): Promise<void> {
      store = loadStore();
    },

    async findUserByUsernameLower(usernameLower: string): Promise<StoredUser | null> {
      return (
        Object.values(store.users).find((u) => u.usernameLower === usernameLower) || null
      );
    },

    async findUserByUid(uid: string): Promise<StoredUser | null> {
      return store.users[uid] || null;
    },

    async createUser(user: Omit<StoredUser, 'cards'>): Promise<StoredUser> {
      const created: StoredUser = { ...user, cards: [] };
      store.users[created.uid] = created;
      saveStore();
      return created;
    },

    async createSession(uid: string): Promise<string> {
      const now = Date.now();
      for (const [sid, sess] of Object.entries(store.sessions)) {
        if (sess.expiresAt <= now) {
          delete store.sessions[sid];
        }
      }
      const sessionId = crypto.randomBytes(24).toString('base64url');
      store.sessions[sessionId] = { uid, expiresAt: now + SESSION_TTL_MS };
      saveStore();
      return signToken(sessionId);
    },

    async getSession(sessionId: string): Promise<StoredSession | null> {
      return store.sessions[sessionId] || null;
    },

    async deleteSession(sessionId: string): Promise<void> {
      if (store.sessions[sessionId]) {
        delete store.sessions[sessionId];
        saveStore();
      }
    },

    async updateUserGender(uid: string, gender: Gender): Promise<void> {
      const user = store.users[uid];
      if (!user) return;
      user.gender = gender;
      saveStore();
    },

    async addUserCategories(uid: string, names: string[]): Promise<string[]> {
      const user = store.users[uid];
      if (!user) return [];
      names.forEach((cat) => {
        if (!user.categories.includes(cat)) {
          user.categories.push(cat);
        }
      });
      saveStore();
      return user.categories;
    },

    async removeUserCategory(uid: string, name: string): Promise<StoredUser | null> {
      const user = store.users[uid];
      if (!user) return null;
      user.categories = user.categories.filter((c) => c !== name);
      user.cards.forEach((card) => {
        if (card.category === name) {
          card.category = null;
        }
      });
      saveStore();
      return user;
    },

    async addCard(uid: string, card: StoredCard): Promise<StoredCard[]> {
      const user = store.users[uid];
      if (!user) return [];
      user.cards.push(card);
      saveStore();
      return user.cards;
    },

    async bulkAddCards(uid: string, cards: StoredCard[]): Promise<StoredCard[]> {
      const user = store.users[uid];
      if (!user) return [];
      user.cards.push(...cards);
      saveStore();
      return user.cards;
    },

    async updateCard(
      uid: string,
      cardId: string,
      patch: Partial<Pick<StoredCard, 'word' | 'meaning' | 'category' | 'reviewCount' | 'mastered'>>
    ): Promise<{ card: StoredCard; cards: StoredCard[] } | null> {
      const user = store.users[uid];
      if (!user) return null;
      const card = user.cards.find((c) => c.id === cardId);
      if (!card) return null;
      if (patch.word !== undefined) card.word = patch.word;
      if (patch.meaning !== undefined) card.meaning = patch.meaning;
      if (patch.category !== undefined) card.category = patch.category;
      if (patch.reviewCount !== undefined) card.reviewCount = patch.reviewCount;
      if (patch.mastered !== undefined) card.mastered = patch.mastered;
      saveStore();
      return { card, cards: user.cards };
    },

    async deleteCard(uid: string, cardId: string): Promise<StoredCard[] | null> {
      const user = store.users[uid];
      if (!user) return null;
      const before = user.cards.length;
      user.cards = user.cards.filter((c) => c.id !== cardId);
      if (user.cards.length === before) return null;
      saveStore();
      return user.cards;
    },
  };
}

const db: StorageBackend = DATABASE_URL
  ? createPostgresStorage(DATABASE_URL)
  : createLocalJsonStorage();

// ============================================================================
// Password & Session Security Helpers
// ============================================================================

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHashHex: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signToken(sessionId: string): string {
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(sessionId)
    .digest('base64url');
  return `${sessionId}.${sig}`;
}

function verifyTokenAndGetSessionId(token: string): string | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const sessionId = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!sessionId || !sig) return null;
  const expected = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(sessionId)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  if (!crypto.timingSafeEqual(a, b)) return null;
  return sessionId;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx <= 0) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  });
  return out;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isSecure = req.secure || req.get('x-forwarded-proto') === 'https';
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    'HttpOnly',
  ];
  if (isSecure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isSecure = req.secure || req.get('x-forwarded-proto') === 'https';
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'Max-Age=0', 'HttpOnly'];
  if (isSecure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function extractToken(req: Request): string | null {
  const authHeader = req.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] || null;
}

interface AuthedRequest extends Request {
  authUid?: string;
  authUser?: StoredUser;
  authSessionId?: string;
}

// CSRF guard for mutating routes: require either Bearer header or custom X-Requested-With header
function requireCsrfHeader(req: Request, res: Response, next: NextFunction): void {
  const hasBearer = Boolean(req.get('authorization')?.startsWith('Bearer '));
  const hasCustomHeader = req.get('x-requested-with') === 'fetch';
  if (!hasBearer && !hasCustomHeader) {
    res.status(403).json({ code: 'auth/csrf-rejected', error: 'Missing request header.' });
    return;
  }
  next();
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractToken(req);
    if (!token) {
      res.status(401).json({ code: 'auth/unauthenticated', error: 'Not authenticated.' });
      return;
    }
    const sessionId = verifyTokenAndGetSessionId(token);
    if (!sessionId) {
      res.status(401).json({ code: 'auth/invalid-session', error: 'Invalid session.' });
      return;
    }
    const session = await db.getSession(sessionId);
    if (!session || session.expiresAt <= Date.now()) {
      if (session) {
        await db.deleteSession(sessionId);
      }
      res.status(401).json({ code: 'auth/session-expired', error: 'Session expired.' });
      return;
    }
    const user = await db.findUserByUid(session.uid);
    if (!user) {
      res.status(401).json({ code: 'auth/user-not-found', error: 'User not found.' });
      return;
    }
    req.authUid = user.uid;
    req.authUser = user;
    req.authSessionId = sessionId;
    next();
  } catch (err) {
    next(err);
  }
}

function serializeUserWorkspace(user: StoredUser) {
  return {
    user: {
      uid: user.uid,
      username: user.username,
      gender: user.gender,
      categories: user.categories,
    },
    cards: user.cards,
  };
}

// ============================================================================
// Server Boot
// ============================================================================

async function startServer(): Promise<void> {
  await db.init();
  console.log(
    db.kind === 'postgres'
      ? 'Cardio Vocab storage connected to PostgreSQL (DATABASE_URL).'
      : 'Cardio Vocab storage running in local preview mode (set DATABASE_URL for PostgreSQL).'
  );

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // ---------- Auth Routes ----------
  app.post('/api/auth/signup', requireCsrfHeader, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const clientIp = req.ip || 'unknown';
      if (isRateLimited(`signup:${clientIp}`)) {
        res.status(429).json({ code: 'auth/too-many-requests' });
        return;
      }

      const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const rawGender: Gender = req.body?.gender === 'male' ? 'male' : 'female';

      if (!USERNAME_REGEX.test(rawUsername)) {
        res.status(400).json({ code: 'auth/invalid-username' });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ code: 'auth/weak-password' });
        return;
      }

      const lower = rawUsername.toLowerCase();
      const existing = await db.findUserByUsernameLower(lower);
      if (existing) {
        res.status(409).json({ code: 'auth/email-already-in-use' });
        return;
      }

      const uid = crypto.randomUUID();
      const { salt, hash } = hashPassword(password);
      const createdUser = await db.createUser({
        uid,
        username: rawUsername,
        usernameLower: lower,
        passwordSalt: salt,
        passwordHash: hash,
        gender: rawGender,
        categories: [],
        createdAt: Date.now(),
      });
      const token = await db.createSession(uid);
      setSessionCookie(req, res, token);

      res.status(201).json({
        token,
        ...serializeUserWorkspace(createdUser),
      });
    } catch (err: unknown) {
      const pgErr = err as { code?: string };
      if (pgErr?.code === '23505') {
        res.status(409).json({ code: 'auth/email-already-in-use' });
        return;
      }
      next(err);
    }
  });

  app.post('/api/auth/login', requireCsrfHeader, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const lower = rawUsername.toLowerCase();

      const clientIp = req.ip || 'unknown';
      if (isRateLimited(`login:${clientIp}:${lower}`)) {
        res.status(429).json({ code: 'auth/too-many-requests' });
        return;
      }

      if (!rawUsername || !password || password.length > 128) {
        res.status(400).json({ code: 'auth/invalid-credential' });
        return;
      }

      const user = await db.findUserByUsernameLower(lower);
      if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
        res.status(401).json({ code: 'auth/invalid-credential' });
        return;
      }

      const token = await db.createSession(user.uid);
      setSessionCookie(req, res, token);

      res.json({
        token,
        ...serializeUserWorkspace(user),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', requireCsrfHeader, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = extractToken(req);
      if (token) {
        const sid = verifyTokenAndGetSessionId(token);
        if (sid) {
          await db.deleteSession(sid);
        }
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ---------- Protected User Workspace Routes ----------
  app.get('/api/me', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json(serializeUserWorkspace(req.authUser!));
  });

  app.patch(
    '/api/profile/gender',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const gender = req.body?.gender;
        if (gender !== 'female' && gender !== 'male') {
          res.status(400).json({ error: 'Invalid gender' });
          return;
        }
        await db.updateUserGender(req.authUid!, gender);
        res.json({ gender });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/categories',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const names: string[] = Array.isArray(req.body?.names)
          ? req.body.names
          : typeof req.body?.name === 'string'
          ? [req.body.name]
          : [];

        const cleaned = names
          .filter((n): n is string => typeof n === 'string')
          .map((n) => n.trim())
          .filter((n) => n.length > 0 && n.length <= 60);

        if (!cleaned.length) {
          res.status(400).json({ error: 'Invalid category name' });
          return;
        }

        const categories = await db.addUserCategories(req.authUid!, cleaned);
        res.json({ categories });
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/categories/:name',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const name = String(req.params.name || '').trim();
        const updatedUser = await db.removeUserCategory(req.authUid!, name);
        if (!updatedUser) {
          res.status(404).json({ error: 'User not found.' });
          return;
        }
        res.json(serializeUserWorkspace(updatedUser));
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/cards',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const word = typeof req.body?.word === 'string' ? req.body.word.trim() : '';
        const meaning = typeof req.body?.meaning === 'string' ? req.body.meaning.trim() : '';
        const rawCategory =
          typeof req.body?.category === 'string' && req.body.category.trim()
            ? req.body.category.trim().slice(0, 60)
            : null;

        if (!word || !meaning || word.length > 140 || meaning.length > 300) {
          res.status(400).json({ error: 'Valid word and meaning are required.' });
          return;
        }

        const card: StoredCard = {
          id: crypto.randomUUID(),
          word,
          meaning,
          category: rawCategory,
          reviewCount: 0,
          mastered: false,
          createdAt: Date.now(),
        };
        const cards = await db.addCard(req.authUid!, card);
        res.status(201).json({ card, cards });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/cards/bulk',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const items = Array.isArray(req.body?.items) ? req.body.items : [];
        if (!items.length || items.length > 250) {
          res.status(400).json({ error: 'Provide between 1 and 250 cards.' });
          return;
        }

        const now = Date.now();
        const added: StoredCard[] = [];
        items.forEach((raw: unknown, idx: number) => {
          if (!raw || typeof raw !== 'object') return;
          const r = raw as { word?: unknown; meaning?: unknown; category?: unknown };
          const word = typeof r.word === 'string' ? r.word.trim() : '';
          const meaning = typeof r.meaning === 'string' ? r.meaning.trim() : '';
          const category =
            typeof r.category === 'string' && r.category.trim()
              ? r.category.trim().slice(0, 60)
              : null;
          if (!word || !meaning || word.length > 140 || meaning.length > 300) return;

          added.push({
            id: crypto.randomUUID(),
            word,
            meaning,
            category,
            reviewCount: 0,
            mastered: false,
            createdAt: now + idx,
          });
        });

        if (!added.length) {
          res.status(400).json({ error: 'No valid cards found.' });
          return;
        }
        const cards = await db.bulkAddCards(req.authUid!, added);
        res.status(201).json({ addedCount: added.length, cards });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/cards/:cardId',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const patch: Partial<
          Pick<StoredCard, 'word' | 'meaning' | 'category' | 'reviewCount' | 'mastered'>
        > = {};

        if (typeof req.body?.word === 'string') {
          const w = req.body.word.trim();
          if (!w || w.length > 140) {
            res.status(400).json({ error: 'Invalid word.' });
            return;
          }
          patch.word = w;
        }
        if (typeof req.body?.meaning === 'string') {
          const m = req.body.meaning.trim();
          if (!m || m.length > 300) {
            res.status(400).json({ error: 'Invalid meaning.' });
            return;
          }
          patch.meaning = m;
        }
        if (req.body?.category !== undefined) {
          patch.category =
            typeof req.body.category === 'string' && req.body.category.trim()
              ? req.body.category.trim().slice(0, 60)
              : null;
        }
        if (typeof req.body?.reviewCount === 'number' && Number.isFinite(req.body.reviewCount)) {
          patch.reviewCount = Math.max(0, Math.min(1000, Math.floor(req.body.reviewCount)));
        }
        if (typeof req.body?.mastered === 'boolean') {
          patch.mastered = req.body.mastered;
        }

        const result = await db.updateCard(req.authUid!, String(req.params.cardId), patch);
        if (!result) {
          res.status(404).json({ error: 'Card not found.' });
          return;
        }
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  app.delete(
    '/api/cards/:cardId',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const cards = await db.deleteCard(req.authUid!, String(req.params.cardId));
        if (!cards) {
          res.status(404).json({ error: 'Card not found.' });
          return;
        }
        res.json({ cards });
      } catch (err) {
        next(err);
      }
    }
  );

  // ---------- Reliable Pronunciation Audio Proxy (/api/tts) for Mobile & Desktop ----------
  const ttsCache = new Map<string, { contentType: string; buf: Buffer }>();
  const TTS_CACHE_MAX = 200;

  app.get('/api/tts', async (req: Request, res: Response) => {
    const rawWord = typeof req.query.word === 'string' ? req.query.word.trim() : '';
    if (!rawWord || rawWord.length > 120) {
      res.status(400).end();
      return;
    }

    const cacheKey = rawWord.toLowerCase();
    const cached = ttsCache.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Content-Length', String(cached.buf.length));
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Accept-Ranges', 'bytes');
      res.status(200).send(cached.buf);
      return;
    }

    const fetchWithTimeout = async (url: string, init?: RequestInit, ms = 4500) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ms);
      try {
        return await fetch(url, { ...init, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      let audioBuf: Buffer | null = null;
      let contentType = 'audio/mpeg';

      // 1. Try studio human pronunciation MP3 from dictionaryapi.dev for single words
      if (!rawWord.includes(' ')) {
        try {
          const dictRes = await fetchWithTimeout(
            `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(rawWord)}`
          );
          if (dictRes.ok) {
            const data = (await dictRes.json()) as Array<{
              phonetics?: Array<{ audio?: string }>;
            }>;
            const rawAudio = data?.[0]?.phonetics?.find((p) => Boolean(p?.audio))?.audio;
            if (rawAudio) {
              const audioUrl = rawAudio.startsWith('//') ? `https:${rawAudio}` : rawAudio;
              const mp3Res = await fetchWithTimeout(audioUrl);
              if (mp3Res.ok) {
                const arr = await mp3Res.arrayBuffer();
                if (arr.byteLength > 256) {
                  audioBuf = Buffer.from(arr);
                  contentType = mp3Res.headers.get('content-type') || 'audio/mpeg';
                }
              }
            }
          }
        } catch {
          // Fall through to TTS
        }
      }

      // 2. Fallback to crisp English TTS MP3 stream (works for any word or phrase)
      if (!audioBuf) {
        try {
          const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=en&client=tw-ob&q=${encodeURIComponent(rawWord)}`;
          const ttsRes = await fetchWithTimeout(ttsUrl, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
              Referer: 'https://translate.google.com/',
            },
          });
          if (ttsRes.ok) {
            const arr = await ttsRes.arrayBuffer();
            if (arr.byteLength > 256) {
              audioBuf = Buffer.from(arr);
              contentType = ttsRes.headers.get('content-type') || 'audio/mpeg';
            }
          }
        } catch {
          // Handled below
        }
      }

      if (!audioBuf) {
        res.status(404).end();
        return;
      }

      if (ttsCache.size >= TTS_CACHE_MAX) {
        const oldestKey = ttsCache.keys().next().value;
        if (oldestKey) ttsCache.delete(oldestKey);
      }
      ttsCache.set(cacheKey, { contentType, buf: audioBuf });

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(audioBuf.length));
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Accept-Ranges', 'bytes');
      res.status(200).send(audioBuf);
    } catch {
      res.status(502).end();
    }
  });

  // Centralized error responder (never leaks stack traces or DB credentials)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Server error:', err instanceof Error ? err.message : 'Unexpected error');
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error.' });
    }
  });

  // ---------- Frontend Serving (Vite Dev Middleware or Built Dist) ----------
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Cardio Vocab server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
