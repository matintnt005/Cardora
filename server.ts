import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';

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

let store: DatabaseSchema = loadStore();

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

function createSession(uid: string): string {
  // Prune expired sessions opportunistically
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
}

interface AuthedRequest extends Request {
  authUid?: string;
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

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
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
  const session = store.sessions[sessionId];
  if (!session || session.expiresAt <= Date.now()) {
    if (session) {
      delete store.sessions[sessionId];
      saveStore();
    }
    res.status(401).json({ code: 'auth/session-expired', error: 'Session expired.' });
    return;
  }
  const user = store.users[session.uid];
  if (!user) {
    res.status(401).json({ code: 'auth/user-not-found', error: 'User not found.' });
    return;
  }
  req.authUid = user.uid;
  req.authSessionId = sessionId;
  next();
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

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // ---------- Auth Routes ----------
  app.post('/api/auth/signup', requireCsrfHeader, (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(`signup:${clientIp}`)) {
      res.status(429).json({ code: 'auth/too-many-requests' });
      return;
    }

    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawGender = req.body?.gender === 'male' ? 'male' : 'female';

    if (!USERNAME_REGEX.test(rawUsername)) {
      res.status(400).json({ code: 'auth/invalid-username' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ code: 'auth/weak-password' });
      return;
    }

    const lower = rawUsername.toLowerCase();
    const exists = Object.values(store.users).some((u) => u.usernameLower === lower);
    if (exists) {
      res.status(409).json({ code: 'auth/email-already-in-use' });
      return;
    }

    const uid = crypto.randomUUID();
    const { salt, hash } = hashPassword(password);
    const newUser: StoredUser = {
      uid,
      username: rawUsername,
      usernameLower: lower,
      passwordSalt: salt,
      passwordHash: hash,
      gender: rawGender,
      categories: [],
      cards: [],
      createdAt: Date.now(),
    };
    store.users[uid] = newUser;
    const token = createSession(uid);
    setSessionCookie(req, res, token);

    res.status(201).json({
      token,
      ...serializeUserWorkspace(newUser),
    });
  });

  app.post('/api/auth/login', requireCsrfHeader, (req: Request, res: Response) => {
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

    const user = Object.values(store.users).find((u) => u.usernameLower === lower);
    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      res.status(401).json({ code: 'auth/invalid-credential' });
      return;
    }

    const token = createSession(user.uid);
    setSessionCookie(req, res, token);

    res.json({
      token,
      ...serializeUserWorkspace(user),
    });
  });

  app.post('/api/auth/logout', requireCsrfHeader, (req: Request, res: Response) => {
    const token = extractToken(req);
    if (token) {
      const sid = verifyTokenAndGetSessionId(token);
      if (sid && store.sessions[sid]) {
        delete store.sessions[sid];
        saveStore();
      }
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // ---------- Protected User Workspace Routes ----------
  app.get('/api/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = store.users[req.authUid!];
    res.json(serializeUserWorkspace(user));
  });

  app.patch(
    '/api/profile/gender',
    requireCsrfHeader,
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const gender = req.body?.gender;
      if (gender !== 'female' && gender !== 'male') {
        res.status(400).json({ error: 'Invalid gender' });
        return;
      }
      const user = store.users[req.authUid!];
      user.gender = gender;
      saveStore();
      res.json({ gender: user.gender });
    }
  );

  app.post(
    '/api/categories',
    requireCsrfHeader,
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const user = store.users[req.authUid!];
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

      cleaned.forEach((cat) => {
        if (!user.categories.includes(cat)) {
          user.categories.push(cat);
        }
      });
      saveStore();
      res.json({ categories: user.categories });
    }
  );

  app.delete(
    '/api/categories/:name',
    requireCsrfHeader,
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const user = store.users[req.authUid!];
      const name = String(req.params.name || '').trim();
      user.categories = user.categories.filter((c) => c !== name);
      user.cards.forEach((card) => {
        if (card.category === name) {
          card.category = null;
        }
      });
      saveStore();
      res.json(serializeUserWorkspace(user));
    }
  );

  app.post(
    '/api/cards',
    requireCsrfHeader,
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const user = store.users[req.authUid!];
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
      user.cards.push(card);
      saveStore();
      res.status(201).json({ card, cards: user.cards });
    }
  );

  app.post(
    '/api/cards/bulk',
    requireCsrfHeader,
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const user = store.users[req.authUid!];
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

        const card: StoredCard = {
          id: crypto.randomUUID(),
          word,
          meaning,
          category,
          reviewCount: 0,
          mastered: false,
          createdAt: now + idx,
        };
        user.cards.push(card);
        added.push(card);
      });

      if (!added.length) {
        res.status(400).json({ error: 'No valid cards found.' });
        return;
      }
      saveStore();
      res.status(201).json({ addedCount: added.length, cards: user.cards });
    }
  );

  app.patch(
    '/api/cards/:cardId',
    requireCsrfHeader,
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const user = store.users[req.authUid!];
      const card = user.cards.find((c) => c.id === req.params.cardId);
      if (!card) {
        res.status(404).json({ error: 'Card not found.' });
        return;
      }

      if (typeof req.body?.word === 'string') {
        const w = req.body.word.trim();
        if (!w || w.length > 140) {
          res.status(400).json({ error: 'Invalid word.' });
          return;
        }
        card.word = w;
      }
      if (typeof req.body?.meaning === 'string') {
        const m = req.body.meaning.trim();
        if (!m || m.length > 300) {
          res.status(400).json({ error: 'Invalid meaning.' });
          return;
        }
        card.meaning = m;
      }
      if (req.body?.category !== undefined) {
        card.category =
          typeof req.body.category === 'string' && req.body.category.trim()
            ? req.body.category.trim().slice(0, 60)
            : null;
      }
      if (typeof req.body?.reviewCount === 'number' && Number.isFinite(req.body.reviewCount)) {
        card.reviewCount = Math.max(0, Math.min(1000, Math.floor(req.body.reviewCount)));
      }
      if (typeof req.body?.mastered === 'boolean') {
        card.mastered = req.body.mastered;
      }

      saveStore();
      res.json({ card, cards: user.cards });
    }
  );

  app.delete(
    '/api/cards/:cardId',
    requireCsrfHeader,
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const user = store.users[req.authUid!];
      const before = user.cards.length;
      user.cards = user.cards.filter((c) => c.id !== req.params.cardId);
      if (user.cards.length === before) {
        res.status(404).json({ error: 'Card not found.' });
        return;
      }
      saveStore();
      res.json({ cards: user.cards });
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
    console.log(`Auria Vocab server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
