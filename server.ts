import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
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
  nextReviewAt: number | null;
  lastReviewedAt: number | null;
  intervalDays: number;
  lapseCount: number;
  example: string | null;
  phonetic: string | null;
  partOfSpeech: string | null;
  synonyms: string[];
  antonyms: string[];
  notes: string | null;
  mnemonic: string;
  updatedAt: number;
}

type CardPatch = Partial<
  Pick<
    StoredCard,
    | 'word'
    | 'meaning'
    | 'category'
    | 'reviewCount'
    | 'mastered'
    | 'nextReviewAt'
    | 'lastReviewedAt'
    | 'intervalDays'
    | 'lapseCount'
    | 'example'
    | 'phonetic'
    | 'partOfSpeech'
    | 'synonyms'
    | 'antonyms'
    | 'notes'
    | 'mnemonic'
    | 'updatedAt'
  >
>;

interface DailyStudyRecord {
  reviewed: number;
  scheduled: number;
  newWords: number;
  extraNew: number;
  goalAtTime: number;
  mastered: number;
  wordIds?: string[];
  updatedAt?: number;
}

interface DailyStudyMergeInput {
  dateKey: string;
  reviewed: number;
  scheduled: number;
  newWords: number;
  extraNew: number;
  goalAtTime: number;
  mastered: number;
  wordIds?: string[];
  updatedAt: number;
}

interface StudyPrefs {
  newCardsPerDay?: number;
  bonusNewDate?: string | null;
  bonusNewQuota?: number;
  heroDismissedDate?: string | null;
  categoryOrder?: string[];
}

interface StoredUser {
  uid: string;
  username: string;
  usernameLower: string;
  email: string | null;
  emailLower: string | null;
  recoveryKeyLookup: string | null;
  recoveryKeySalt: string | null;
  recoveryKeyHash: string | null;
  passwordSalt: string;
  passwordHash: string;
  gender: Gender;
  categories: string[];
  cards: StoredCard[];
  studyDailyHistory: Record<string, DailyStudyRecord>;
  studyPrefs: StudyPrefs;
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
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DATA_FILE = path.resolve(DATA_DIR, 'vocab-store.json');

// Session signing key from env (required >= 32 chars in production) or ephemeral random fallback in dev
const MIN_PROD_SESSION_SECRET_LENGTH = 32;
const rawSessionSecret = process.env.SESSION_SECRET;
const trimmedSessionSecretLen = rawSessionSecret ? rawSessionSecret.trim().length : 0;
if (IS_PROD && trimmedSessionSecretLen < MIN_PROD_SESSION_SECRET_LENGTH) {
  console.error(
    `FATAL: SESSION_SECRET must be set and at least ${MIN_PROD_SESSION_SECRET_LENGTH} characters long in production.`
  );
  process.exit(1);
}
const HAS_SESSION_SECRET = trimmedSessionSecretLen >= 16;
const SESSION_SECRET = HAS_SESSION_SECRET
  ? rawSessionSecret!
  : crypto.randomBytes(32).toString('hex');

// Simple in-memory sliding-window rate limiter for auth and TTS routes (bounded Map size + expiry cleanup)
const authAttempts = new Map<string, number[]>();
const RATE_WINDOW_MS = 5 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 15;
const RATE_MAX_ENTRIES = 5000;
const RATE_PRUNE_INTERVAL_MS = 30 * 1000;
const CLOCK_SKEW_TOLERANCE_MS = 5000;
let lastAuthPruneAt = 0;

function pruneAuthAttempts(now = Date.now()): void {
  lastAuthPruneAt = now;
  for (const [k, timestamps] of authAttempts.entries()) {
    const valid = timestamps.filter((ts) => now - ts < RATE_WINDOW_MS);
    if (valid.length === 0) {
      authAttempts.delete(k);
    } else if (valid.length !== timestamps.length) {
      authAttempts.set(k, valid);
    }
  }
}

const authPruneTimer = setInterval(() => pruneAuthAttempts(), RATE_WINDOW_MS);
if (typeof authPruneTimer.unref === 'function') {
  authPruneTimer.unref();
}

function isRateLimited(key: string, maxAttempts = RATE_MAX_ATTEMPTS): boolean {
  const now = Date.now();
  if (authAttempts.size > 500 && now - lastAuthPruneAt >= RATE_PRUNE_INTERVAL_MS) {
    pruneAuthAttempts(now);
  }
  const prev = (authAttempts.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (prev.length >= maxAttempts) {
    if (prev.length > 0) {
      authAttempts.set(key, prev);
    }
    return true;
  }
  prev.push(now);
  if (!authAttempts.has(key) && authAttempts.size >= RATE_MAX_ENTRIES) {
    pruneAuthAttempts(now);
    while (authAttempts.size >= RATE_MAX_ENTRIES) {
      const oldestKey = authAttempts.keys().next().value;
      if (oldestKey === undefined) break;
      authAttempts.delete(oldestKey);
    }
  }
  authAttempts.set(key, prev);
  return false;
}

// ============================================================================
// Storage Abstraction: PostgreSQL via DATABASE_URL (Render / Neon / Prod)
// with seamless local JSON fallback ONLY when DATABASE_URL is unset
// ============================================================================

interface StorageBackend {
  kind: 'postgres' | 'local-json';
  init(): Promise<void>;
  findUserByUsernameLower(usernameLower: string): Promise<StoredUser | null>;
  findUserByEmailLower(emailLower: string): Promise<StoredUser | null>;
  findUserByRecoveryKeyLookup(lookup: string): Promise<StoredUser | null>;
  findUserByUid(uid: string): Promise<StoredUser | null>;
  createUser(
    user: Omit<StoredUser, 'cards' | 'studyDailyHistory' | 'studyPrefs'>
  ): Promise<StoredUser>;
  createSession(uid: string): Promise<string>;
  getSession(sessionId: string): Promise<StoredSession | null>;
  deleteSession(sessionId: string): Promise<void>;
  deleteUserSessions(uid: string, keepSessionId?: string): Promise<void>;
  updateUserGender(uid: string, gender: Gender): Promise<void>;
  updateUserEmail(uid: string, email: string | null, emailLower: string | null): Promise<void>;
  updateUserRecoveryKey(
    uid: string,
    lookup: string,
    salt: string,
    hash: string
  ): Promise<void>;
  updateUserPassword(
    uid: string,
    salt: string,
    hash: string,
    keepSessionId?: string
  ): Promise<void>;
  addUserCategories(uid: string, names: string[]): Promise<string[]>;
  removeUserCategory(uid: string, name: string): Promise<StoredUser | null>;
  mergeStudyStats(
    uid: string,
    days: DailyStudyMergeInput[],
    prefs?: StudyPrefs
  ): Promise<{ studyDailyHistory: Record<string, DailyStudyRecord>; studyPrefs: StudyPrefs }>;
  addCard(uid: string, card: StoredCard, skipList?: boolean): Promise<StoredCard[]>;
  bulkAddCards(uid: string, cards: StoredCard[]): Promise<StoredCard[]>;
  updateCard(
    uid: string,
    cardId: string,
    patch: CardPatch,
    skipList?: boolean
  ): Promise<{ card: StoredCard; cards?: StoredCard[] } | null>;
  bulkUpdateCards(
    uid: string,
    items: Array<{ cardId: string; patch: CardPatch }>
  ): Promise<StoredCard[]>;
  deleteCard(uid: string, cardId: string, skipList?: boolean): Promise<{ deleted: boolean; cards?: StoredCard[] }>;
}

type PgSslOption = false | { rejectUnauthorized: boolean };

// Resolve SSL explicitly and strip sslmode/ssl params from the connection string.
// pg-connection-string v2 treats sslmode=require as verify-full (with a deprecation warning),
// while pg v9 / pg-connection-string v3 switches it to weaker libpq semantics. Handling SSL
// here keeps the exact current behavior (strict verification for require/prefer/verify-*)
// on both pg v8 and pg v9 without relying on sslmode parsing inside pg.
function resolvePgConnection(connectionString: string): {
  connectionString: string;
  ssl: PgSslOption;
} {
  const lower = connectionString.toLowerCase();
  const isLocal =
    lower.includes('localhost') || lower.includes('127.0.0.1') || lower.includes('[::1]');
  let sslMode: string | null = null;
  let sslFlag: string | null = null;
  let cleaned = connectionString;

  try {
    const url = new URL(connectionString);
    const rawMode = url.searchParams.get('sslmode');
    const rawSsl = url.searchParams.get('ssl');
    sslMode = rawMode ? rawMode.toLowerCase() : null;
    sslFlag = rawSsl ? rawSsl.toLowerCase() : null;
    url.searchParams.delete('sslmode');
    url.searchParams.delete('uselibpqcompat');
    url.searchParams.delete('ssl');
    cleaned = url.toString();
  } catch {
    // Not a URL-style connection string; keep it as-is and fall back to the old heuristic.
    if (lower.includes('sslmode=disable')) return { connectionString, ssl: false };
    if (
      lower.includes('sslmode=require') ||
      lower.includes('sslmode=verify') ||
      lower.includes('sslmode=prefer')
    ) {
      return { connectionString, ssl: { rejectUnauthorized: true } };
    }
    if (lower.includes('sslmode=no-verify')) {
      return { connectionString, ssl: { rejectUnauthorized: false } };
    }
    return { connectionString, ssl: isLocal ? false : { rejectUnauthorized: true } };
  }

  if (sslMode === 'disable' || sslFlag === 'false' || sslFlag === '0') {
    return { connectionString: cleaned, ssl: false };
  }
  if (sslMode === 'no-verify') {
    return { connectionString: cleaned, ssl: { rejectUnauthorized: false } };
  }
  if (sslMode || sslFlag === 'true' || sslFlag === '1') {
    return { connectionString: cleaned, ssl: { rejectUnauthorized: true } };
  }
  // No explicit SSL request: no TLS for localhost, strict TLS verification for remote hosts.
  return { connectionString: cleaned, ssl: isLocal ? false : { rejectUnauthorized: true } };
}

function createPgPool(connectionString: string, ssl: PgSslOption): Pool {
  const config: PoolConfig = {
    connectionString,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl,
  };
  return new Pool(config);
}

function parseStringArray(val: unknown, maxItems = 24, maxLen = 80): string[] {
  let rawList: unknown[] = [];
  if (Array.isArray(val)) {
    rawList = val;
  } else if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) rawList = parsed;
      } catch {
        rawList = [];
      }
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, maxLen);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function parseOptionalNullableTimestamp(val: unknown): number | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return Math.min(8640000000000000, Math.floor(val));
  }
  return undefined;
}

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const VALID_NEW_PER_DAY = new Set([5, 10, 15, 20, 30]);
const MAX_DAILY_STAT_COUNT = 100000;

function clampInt(val: unknown, min: number, max: number, fallback = 0): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

function sanitizeStudyPrefs(raw: unknown): StudyPrefs {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const out: StudyPrefs = {};
  if (typeof obj.newCardsPerDay === 'number' && VALID_NEW_PER_DAY.has(obj.newCardsPerDay)) {
    out.newCardsPerDay = obj.newCardsPerDay;
  }
  if (obj.bonusNewDate === null) {
    out.bonusNewDate = null;
  } else if (typeof obj.bonusNewDate === 'string' && DATE_KEY_REGEX.test(obj.bonusNewDate)) {
    out.bonusNewDate = obj.bonusNewDate;
  }
  if (typeof obj.bonusNewQuota === 'number' && Number.isFinite(obj.bonusNewQuota)) {
    out.bonusNewQuota = clampInt(obj.bonusNewQuota, 0, 500, 0);
  }
  if (obj.heroDismissedDate === null) {
    out.heroDismissedDate = null;
  } else if (
    typeof obj.heroDismissedDate === 'string' &&
    DATE_KEY_REGEX.test(obj.heroDismissedDate)
  ) {
    out.heroDismissedDate = obj.heroDismissedDate;
  }
  if (Array.isArray(obj.categoryOrder)) {
    out.categoryOrder = parseStringArray(obj.categoryOrder, 200, 60);
  }
  return out;
}

function mergeStudyPrefsObjects(existing: StudyPrefs, incoming: StudyPrefs): StudyPrefs {
  const next: StudyPrefs = { ...existing };

  if (
    typeof incoming.newCardsPerDay === 'number' &&
    VALID_NEW_PER_DAY.has(incoming.newCardsPerDay)
  ) {
    next.newCardsPerDay = incoming.newCardsPerDay;
  }

  if (incoming.bonusNewDate !== undefined) {
    if (incoming.bonusNewDate === null) {
      if (!existing.bonusNewDate) {
        next.bonusNewDate = null;
        next.bonusNewQuota = 0;
      }
    } else if (DATE_KEY_REGEX.test(incoming.bonusNewDate)) {
      const incQuota = clampInt(incoming.bonusNewQuota, 0, 500, 0);
      if (!existing.bonusNewDate || incoming.bonusNewDate > existing.bonusNewDate) {
        next.bonusNewDate = incoming.bonusNewDate;
        next.bonusNewQuota = incQuota;
      } else if (incoming.bonusNewDate === existing.bonusNewDate) {
        next.bonusNewDate = existing.bonusNewDate;
        next.bonusNewQuota = Math.max(clampInt(existing.bonusNewQuota, 0, 500, 0), incQuota);
      }
    }
  } else if (typeof incoming.bonusNewQuota === 'number') {
    next.bonusNewQuota = Math.max(
      clampInt(existing.bonusNewQuota, 0, 500, 0),
      clampInt(incoming.bonusNewQuota, 0, 500, 0)
    );
  }

  if (incoming.heroDismissedDate !== undefined) {
    if (incoming.heroDismissedDate === null) {
      if (!existing.heroDismissedDate) {
        next.heroDismissedDate = null;
      }
    } else if (DATE_KEY_REGEX.test(incoming.heroDismissedDate)) {
      if (!existing.heroDismissedDate || incoming.heroDismissedDate > existing.heroDismissedDate) {
        next.heroDismissedDate = incoming.heroDismissedDate;
      }
    }
  }

  if (Array.isArray(incoming.categoryOrder)) {
    next.categoryOrder = parseStringArray(incoming.categoryOrder, 200, 60);
  }

  return next;
}

const MAX_DAILY_WORD_IDS = 500;

function sanitizeWordIdList(raw: unknown, extra?: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const id = item.trim();
      if (!id || id.length > 160 || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= MAX_DAILY_WORD_IDS) return;
    }
  };
  push(raw);
  if (out.length < MAX_DAILY_WORD_IDS) push(extra);
  return out;
}

function sanitizeDailyMergeDays(raw: unknown): DailyStudyMergeInput[] {
  if (!Array.isArray(raw)) return [];
  const byDate = new Map<string, DailyStudyMergeInput>();
  const slice = raw.slice(0, 120);
  for (const item of slice) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const dateKey = typeof r.dateKey === 'string' ? r.dateKey.trim() : '';
    if (!DATE_KEY_REGEX.test(dateKey)) continue;

    const goalAtTime = clampInt(r.goalAtTime, 1, 500, 15);
    const scheduled = clampInt(r.scheduled, 0, MAX_DAILY_STAT_COUNT, 0);
    const newWords = clampInt(r.newWords, 0, MAX_DAILY_STAT_COUNT, 0);
    const reviewed = Math.max(
      clampInt(r.reviewed, 0, MAX_DAILY_STAT_COUNT, 0),
      scheduled + newWords
    );
    const mastered = clampInt(r.mastered, 0, MAX_DAILY_STAT_COUNT, 0);
    const extraNew = Math.max(0, newWords - goalAtTime);
    const wordIds = sanitizeWordIdList(r.wordIds);
    const updatedAt = clampInt(r.updatedAt, 0, 8640000000000000, Date.now());

    const prev = byDate.get(dateKey);
    if (!prev) {
      byDate.set(dateKey, {
        dateKey,
        reviewed,
        scheduled,
        newWords,
        extraNew,
        goalAtTime,
        mastered,
        wordIds,
        updatedAt,
      });
    } else {
      const mergedNew = Math.max(prev.newWords, newWords);
      const mergedGoal = updatedAt >= prev.updatedAt ? goalAtTime : prev.goalAtTime;
      byDate.set(dateKey, {
        dateKey,
        reviewed: Math.max(prev.reviewed, reviewed),
        scheduled: Math.max(prev.scheduled, scheduled),
        newWords: mergedNew,
        extraNew: Math.max(0, mergedNew - mergedGoal),
        goalAtTime: mergedGoal,
        mastered: Math.max(prev.mastered, mastered),
        wordIds: sanitizeWordIdList(prev.wordIds, wordIds),
        updatedAt: Math.max(prev.updatedAt, updatedAt),
      });
    }
  }
  return Array.from(byDate.values());
}

function getCutoffDateKey(daysAgo = 120): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseOptionalStringField(val: unknown, maxLen: number): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim().slice(0, maxLen);
    return trimmed ? trimmed : null;
  }
  return undefined;
}

function normalizeCardDefaults(card: Partial<StoredCard> & Pick<StoredCard, 'id' | 'word' | 'meaning'>): StoredCard {
  return {
    id: card.id,
    word: card.word,
    meaning: card.meaning,
    category: card.category ?? null,
    reviewCount: typeof card.reviewCount === 'number' && Number.isFinite(card.reviewCount) ? card.reviewCount : 0,
    mastered: Boolean(card.mastered),
    createdAt: typeof card.createdAt === 'number' && Number.isFinite(card.createdAt) ? card.createdAt : Date.now(),
    nextReviewAt:
      card.nextReviewAt != null && Number.isFinite(Number(card.nextReviewAt))
        ? Number(card.nextReviewAt)
        : null,
    lastReviewedAt:
      card.lastReviewedAt != null && Number.isFinite(Number(card.lastReviewedAt))
        ? Number(card.lastReviewedAt)
        : null,
    intervalDays:
      typeof card.intervalDays === 'number' && Number.isFinite(card.intervalDays)
        ? Math.max(0, Math.floor(card.intervalDays))
        : 0,
    lapseCount:
      typeof card.lapseCount === 'number' && Number.isFinite(card.lapseCount)
        ? Math.max(0, Math.floor(card.lapseCount))
        : 0,
    example: typeof card.example === 'string' && card.example ? card.example : null,
    phonetic: typeof card.phonetic === 'string' && card.phonetic ? card.phonetic : null,
    partOfSpeech:
      typeof card.partOfSpeech === 'string' && card.partOfSpeech ? card.partOfSpeech : null,
    synonyms: parseStringArray(card.synonyms, 24),
    antonyms: parseStringArray(card.antonyms, 16),
    notes: typeof card.notes === 'string' && card.notes ? card.notes : null,
    mnemonic:
      typeof card.mnemonic === 'string' ? card.mnemonic.trim().slice(0, 300) : '',
    updatedAt:
      typeof card.updatedAt === 'number' && Number.isFinite(card.updatedAt)
        ? Math.max(0, Math.floor(card.updatedAt))
        : 0,
  };
}

interface CardDbRow {
  id: string;
  word: string;
  meaning: string;
  category: string | null;
  review_count: number;
  mastered: boolean;
  created_at: string | number;
  next_review_at?: string | number | null;
  last_reviewed_at?: string | number | null;
  interval_days?: number | null;
  lapse_count?: number | null;
  example?: string | null;
  phonetic?: string | null;
  part_of_speech?: string | null;
  synonyms?: unknown;
  antonyms?: unknown;
  notes?: string | null;
  mnemonic?: string | null;
  updated_at?: string | number | null;
}

function mapCardRow(row: CardDbRow): StoredCard {
  return {
    id: row.id,
    word: row.word,
    meaning: row.meaning,
    category: row.category ?? null,
    reviewCount: Number(row.review_count || 0),
    mastered: Boolean(row.mastered),
    createdAt: Number(row.created_at || Date.now()),
    nextReviewAt: row.next_review_at != null ? Number(row.next_review_at) : null,
    lastReviewedAt: row.last_reviewed_at != null ? Number(row.last_reviewed_at) : null,
    intervalDays: row.interval_days != null ? Number(row.interval_days) : 0,
    lapseCount: row.lapse_count != null ? Number(row.lapse_count) : 0,
    example: typeof row.example === 'string' && row.example ? row.example : null,
    phonetic: typeof row.phonetic === 'string' && row.phonetic ? row.phonetic : null,
    partOfSpeech:
      typeof row.part_of_speech === 'string' && row.part_of_speech ? row.part_of_speech : null,
    synonyms: parseStringArray(row.synonyms, 24),
    antonyms: parseStringArray(row.antonyms, 16),
    notes: typeof row.notes === 'string' && row.notes ? row.notes : null,
    mnemonic: typeof row.mnemonic === 'string' ? row.mnemonic : '',
    updatedAt: row.updated_at != null ? Number(row.updated_at) : 0,
  };
}

const CARD_SELECT_COLUMNS = `id, word, meaning, category, review_count, mastered, created_at,
  next_review_at, last_reviewed_at, interval_days, lapse_count,
  example, phonetic, part_of_speech, synonyms, antonyms, notes, mnemonic, updated_at`;

function createPostgresStorage(connectionString: string): StorageBackend {
  const pgConnection = resolvePgConnection(connectionString);
  let pool = createPgPool(pgConnection.connectionString, pgConnection.ssl);

  async function fetchCardsForUser(uid: string): Promise<StoredCard[]> {
    const res = await pool.query(
      `SELECT ${CARD_SELECT_COLUMNS}
       FROM cards
       WHERE user_uid = $1
       ORDER BY created_at ASC`,
      [uid]
    );
    return res.rows.map(mapCardRow);
  }

  async function fetchStudyDailyHistoryForUser(
    uid: string
  ): Promise<Record<string, DailyStudyRecord>> {
    const cutoffKey = getCutoffDateKey(120);
    const res = await pool.query(
      `SELECT date_key, reviewed, scheduled, new_words, extra_new, goal_at_time, mastered, word_ids, updated_at
       FROM study_daily_stats
       WHERE user_uid = $1 AND date_key >= $2
       ORDER BY date_key ASC`,
      [uid, cutoffKey]
    );
    const out: Record<string, DailyStudyRecord> = {};
    for (const row of res.rows) {
      const key = typeof row.date_key === 'string' ? row.date_key : '';
      if (!DATE_KEY_REGEX.test(key)) continue;
      const newWords = Number(row.new_words || 0);
      const goalAtTime = Math.max(1, Number(row.goal_at_time || 15));
      out[key] = {
        reviewed: Number(row.reviewed || 0),
        scheduled: Number(row.scheduled || 0),
        newWords,
        extraNew: Math.max(0, Number(row.extra_new ?? Math.max(0, newWords - goalAtTime))),
        goalAtTime,
        mastered: Number(row.mastered || 0),
        wordIds: sanitizeWordIdList(row.word_ids),
        updatedAt: Number(row.updated_at || 0),
      };
    }
    return out;
  }

  function mapUserRow(
    row: {
      uid: string;
      username: string;
      username_lower: string;
      email?: string | null;
      email_lower?: string | null;
      recovery_key_lookup?: string | null;
      recovery_key_salt?: string | null;
      recovery_key_hash?: string | null;
      password_salt: string;
      password_hash: string;
      gender: string;
      categories: unknown;
      study_prefs?: unknown;
      created_at: string | number;
    },
    cards: StoredCard[],
    studyDailyHistory: Record<string, DailyStudyRecord> = {}
  ): StoredUser {
    const cats = Array.isArray(row.categories)
      ? row.categories.filter((c): c is string => typeof c === 'string')
      : [];
    return {
      uid: row.uid,
      username: row.username,
      usernameLower: row.username_lower,
      email: typeof row.email === 'string' && row.email.trim() ? row.email.trim() : null,
      emailLower:
        typeof row.email_lower === 'string' && row.email_lower.trim()
          ? row.email_lower.trim()
          : null,
      recoveryKeyLookup:
        typeof row.recovery_key_lookup === 'string' && row.recovery_key_lookup
          ? row.recovery_key_lookup
          : null,
      recoveryKeySalt:
        typeof row.recovery_key_salt === 'string' && row.recovery_key_salt
          ? row.recovery_key_salt
          : null,
      recoveryKeyHash:
        typeof row.recovery_key_hash === 'string' && row.recovery_key_hash
          ? row.recovery_key_hash
          : null,
      passwordSalt: row.password_salt,
      passwordHash: row.password_hash,
      gender: row.gender === 'male' ? 'male' : 'female',
      categories: cats,
      cards,
      studyDailyHistory,
      studyPrefs: sanitizeStudyPrefs(row.study_prefs),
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
        // Handle local/non-prod Postgres URLs that do not support SSL; never downgrade in production.
        if (!IS_PROD && /does not support ssl/i.test(msg)) {
          await pool.end().catch(() => {});
          pool = createPgPool(pgConnection.connectionString, false);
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

        ALTER TABLE users ADD COLUMN IF NOT EXISTS study_prefs JSONB NOT NULL DEFAULT '{}'::jsonb;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT DEFAULT NULL;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS email_lower TEXT DEFAULT NULL;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_key_lookup TEXT DEFAULT NULL;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_key_salt TEXT DEFAULT NULL;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_key_hash TEXT DEFAULT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower_unique ON users(email_lower) WHERE email_lower IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_users_recovery_lookup ON users(recovery_key_lookup) WHERE recovery_key_lookup IS NOT NULL;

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

        ALTER TABLE cards ADD COLUMN IF NOT EXISTS next_review_at BIGINT DEFAULT NULL;
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS last_reviewed_at BIGINT DEFAULT NULL;
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS interval_days INTEGER DEFAULT 0;
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS lapse_count INTEGER DEFAULT 0;
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS example TEXT DEFAULT NULL;
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS phonetic TEXT DEFAULT NULL;
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS part_of_speech TEXT DEFAULT NULL;
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS synonyms JSONB DEFAULT '[]'::jsonb;
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS antonyms JSONB DEFAULT '[]'::jsonb;
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT NULL;
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS mnemonic TEXT NOT NULL DEFAULT '';
        ALTER TABLE cards ADD COLUMN IF NOT EXISTS updated_at BIGINT DEFAULT 0;

        CREATE INDEX IF NOT EXISTS idx_cards_user_created ON cards(user_uid, created_at ASC);
        CREATE INDEX IF NOT EXISTS idx_cards_user_next_review ON cards(user_uid, next_review_at);

        CREATE TABLE IF NOT EXISTS study_daily_stats (
          user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
          date_key TEXT NOT NULL,
          reviewed INTEGER NOT NULL DEFAULT 0,
          scheduled INTEGER NOT NULL DEFAULT 0,
          new_words INTEGER NOT NULL DEFAULT 0,
          extra_new INTEGER NOT NULL DEFAULT 0,
          goal_at_time INTEGER NOT NULL DEFAULT 15,
          mastered INTEGER NOT NULL DEFAULT 0,
          word_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
          updated_at BIGINT NOT NULL DEFAULT 0,
          PRIMARY KEY (user_uid, date_key)
        );
        ALTER TABLE study_daily_stats ADD COLUMN IF NOT EXISTS word_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
        CREATE INDEX IF NOT EXISTS idx_study_daily_user_date ON study_daily_stats(user_uid, date_key DESC);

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
        `SELECT uid, username, username_lower, email, email_lower, recovery_key_lookup, recovery_key_salt, recovery_key_hash,
                password_salt, password_hash, gender, categories, study_prefs, created_at
         FROM users
         WHERE username_lower = $1
         LIMIT 1`,
        [usernameLower]
      );
      if (res.rows.length === 0) return null;
      const row = res.rows[0];
      const [cards, studyDailyHistory] = await Promise.all([
        fetchCardsForUser(row.uid),
        fetchStudyDailyHistoryForUser(row.uid),
      ]);
      return mapUserRow(row, cards, studyDailyHistory);
    },

    async findUserByEmailLower(emailLower: string): Promise<StoredUser | null> {
      const res = await pool.query(
        `SELECT uid, username, username_lower, email, email_lower, recovery_key_lookup, recovery_key_salt, recovery_key_hash,
                password_salt, password_hash, gender, categories, study_prefs, created_at
         FROM users
         WHERE email_lower = $1
         LIMIT 1`,
        [emailLower]
      );
      if (res.rows.length === 0) return null;
      const row = res.rows[0];
      const [cards, studyDailyHistory] = await Promise.all([
        fetchCardsForUser(row.uid),
        fetchStudyDailyHistoryForUser(row.uid),
      ]);
      return mapUserRow(row, cards, studyDailyHistory);
    },

    async findUserByRecoveryKeyLookup(lookup: string): Promise<StoredUser | null> {
      const res = await pool.query(
        `SELECT uid, username, username_lower, email, email_lower, recovery_key_lookup, recovery_key_salt, recovery_key_hash,
                password_salt, password_hash, gender, categories, study_prefs, created_at
         FROM users
         WHERE recovery_key_lookup = $1
         LIMIT 1`,
        [lookup]
      );
      if (res.rows.length === 0) return null;
      const row = res.rows[0];
      const [cards, studyDailyHistory] = await Promise.all([
        fetchCardsForUser(row.uid),
        fetchStudyDailyHistoryForUser(row.uid),
      ]);
      return mapUserRow(row, cards, studyDailyHistory);
    },

    async findUserByUid(uid: string): Promise<StoredUser | null> {
      const res = await pool.query(
        `SELECT uid, username, username_lower, email, email_lower, recovery_key_lookup, recovery_key_salt, recovery_key_hash,
                password_salt, password_hash, gender, categories, study_prefs, created_at
         FROM users
         WHERE uid = $1
         LIMIT 1`,
        [uid]
      );
      if (res.rows.length === 0) return null;
      const row = res.rows[0];
      const [cards, studyDailyHistory] = await Promise.all([
        fetchCardsForUser(row.uid),
        fetchStudyDailyHistoryForUser(row.uid),
      ]);
      return mapUserRow(row, cards, studyDailyHistory);
    },

    async createUser(
      user: Omit<StoredUser, 'cards' | 'studyDailyHistory' | 'studyPrefs'>
    ): Promise<StoredUser> {
      await pool.query(
        `INSERT INTO users (
           uid, username, username_lower, email, email_lower,
           recovery_key_lookup, recovery_key_salt, recovery_key_hash,
           password_salt, password_hash, gender, categories, study_prefs, created_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, '{}'::jsonb, $13)`,
        [
          user.uid,
          user.username,
          user.usernameLower,
          user.email,
          user.emailLower,
          user.recoveryKeyLookup,
          user.recoveryKeySalt,
          user.recoveryKeyHash,
          user.passwordSalt,
          user.passwordHash,
          user.gender,
          JSON.stringify(user.categories),
          user.createdAt,
        ]
      );
      return { ...user, cards: [], studyDailyHistory: {}, studyPrefs: {} };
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

    async deleteUserSessions(uid: string, keepSessionId?: string): Promise<void> {
      if (keepSessionId) {
        await pool.query('DELETE FROM sessions WHERE uid = $1 AND session_id <> $2', [
          uid,
          keepSessionId,
        ]);
      } else {
        await pool.query('DELETE FROM sessions WHERE uid = $1', [uid]);
      }
    },

    async updateUserGender(uid: string, gender: Gender): Promise<void> {
      await pool.query('UPDATE users SET gender = $1 WHERE uid = $2', [gender, uid]);
    },

    async updateUserEmail(uid: string, email: string | null, emailLower: string | null): Promise<void> {
      await pool.query('UPDATE users SET email = $1, email_lower = $2 WHERE uid = $3', [
        email,
        emailLower,
        uid,
      ]);
    },

    async updateUserRecoveryKey(
      uid: string,
      lookup: string,
      salt: string,
      hash: string
    ): Promise<void> {
      await pool.query(
        'UPDATE users SET recovery_key_lookup = $1, recovery_key_salt = $2, recovery_key_hash = $3 WHERE uid = $4',
        [lookup, salt, hash, uid]
      );
    },

    async updateUserPassword(
      uid: string,
      salt: string,
      hash: string,
      keepSessionId?: string
    ): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          'UPDATE users SET password_salt = $1, password_hash = $2 WHERE uid = $3',
          [salt, hash, uid]
        );
        if (keepSessionId) {
          await client.query('DELETE FROM sessions WHERE uid = $1 AND session_id <> $2', [
            uid,
            keepSessionId,
          ]);
        } else {
          await client.query('DELETE FROM sessions WHERE uid = $1', [uid]);
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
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
          'SELECT uid, username, username_lower, email, email_lower, recovery_key_lookup, recovery_key_salt, recovery_key_hash, password_salt, password_hash, gender, categories, study_prefs, created_at FROM users WHERE uid = $1 FOR UPDATE',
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
          'UPDATE cards SET category = NULL, updated_at = $3 WHERE user_uid = $1 AND category = $2',
          [uid, name, Date.now()]
        );
        await client.query('COMMIT');

        const [cards, studyDailyHistory] = await Promise.all([
          fetchCardsForUser(uid),
          fetchStudyDailyHistoryForUser(uid),
        ]);
        return mapUserRow({ ...row, categories: nextCats }, cards, studyDailyHistory);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async mergeStudyStats(
      uid: string,
      days: DailyStudyMergeInput[],
      prefs?: StudyPrefs
    ): Promise<{ studyDailyHistory: Record<string, DailyStudyRecord>; studyPrefs: StudyPrefs }> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        for (const day of days) {
          const safeWordIds = sanitizeWordIdList(day.wordIds);
          await client.query(
            `INSERT INTO study_daily_stats (
               user_uid, date_key, reviewed, scheduled, new_words, extra_new, goal_at_time, mastered, word_ids, updated_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
             ON CONFLICT (user_uid, date_key) DO UPDATE SET
               reviewed = GREATEST(study_daily_stats.reviewed, EXCLUDED.reviewed),
               scheduled = GREATEST(study_daily_stats.scheduled, EXCLUDED.scheduled),
               new_words = GREATEST(study_daily_stats.new_words, EXCLUDED.new_words),
               goal_at_time = CASE
                 WHEN EXCLUDED.updated_at >= study_daily_stats.updated_at THEN EXCLUDED.goal_at_time
                 ELSE study_daily_stats.goal_at_time
               END,
               extra_new = GREATEST(
                 0,
                 GREATEST(study_daily_stats.new_words, EXCLUDED.new_words) -
                 CASE
                   WHEN EXCLUDED.updated_at >= study_daily_stats.updated_at THEN EXCLUDED.goal_at_time
                   ELSE study_daily_stats.goal_at_time
                 END
               ),
               mastered = GREATEST(study_daily_stats.mastered, EXCLUDED.mastered),
               word_ids = COALESCE(
                 (
                   SELECT jsonb_agg(val)
                   FROM (
                     SELECT val
                     FROM (
                       SELECT value AS val, ord
                       FROM jsonb_array_elements_text(COALESCE(study_daily_stats.word_ids, '[]'::jsonb)) WITH ORDINALITY AS a(value, ord)
                       UNION ALL
                       SELECT value AS val, 100000 + ord
                       FROM jsonb_array_elements_text(COALESCE(EXCLUDED.word_ids, '[]'::jsonb)) WITH ORDINALITY AS b(value, ord)
                     ) u
                     GROUP BY val
                     ORDER BY MIN(ord)
                     LIMIT 500
                   ) dedup
                 ),
                 '[]'::jsonb
               ),
               updated_at = GREATEST(study_daily_stats.updated_at, EXCLUDED.updated_at)`,
            [
              uid,
              day.dateKey,
              day.reviewed,
              day.scheduled,
              day.newWords,
              day.extraNew,
              day.goalAtTime,
              day.mastered,
              JSON.stringify(safeWordIds),
              day.updatedAt,
            ]
          );
        }

        const userRes = await client.query(
          'SELECT study_prefs FROM users WHERE uid = $1 FOR UPDATE',
          [uid]
        );
        const existingPrefs = sanitizeStudyPrefs(userRes.rows[0]?.study_prefs);
        const nextPrefs = prefs ? mergeStudyPrefsObjects(existingPrefs, prefs) : existingPrefs;

        if (prefs) {
          await client.query(
            'UPDATE users SET study_prefs = $1::jsonb WHERE uid = $2',
            [JSON.stringify(nextPrefs), uid]
          );
        }

        const cutoffKey = getCutoffDateKey(120);
        const historyRes = await client.query(
          `SELECT date_key, reviewed, scheduled, new_words, extra_new, goal_at_time, mastered, word_ids, updated_at
           FROM study_daily_stats
           WHERE user_uid = $1 AND date_key >= $2
           ORDER BY date_key ASC`,
          [uid, cutoffKey]
        );
        await client.query('COMMIT');

        const studyDailyHistory: Record<string, DailyStudyRecord> = {};
        for (const row of historyRes.rows) {
          const key = typeof row.date_key === 'string' ? row.date_key : '';
          if (!DATE_KEY_REGEX.test(key)) continue;
          const newWords = Number(row.new_words || 0);
          const goalAtTime = Math.max(1, Number(row.goal_at_time || 15));
          studyDailyHistory[key] = {
            reviewed: Number(row.reviewed || 0),
            scheduled: Number(row.scheduled || 0),
            newWords,
            extraNew: Math.max(0, Number(row.extra_new ?? Math.max(0, newWords - goalAtTime))),
            goalAtTime,
            mastered: Number(row.mastered || 0),
            wordIds: sanitizeWordIdList(row.word_ids),
            updatedAt: Number(row.updated_at || 0),
          };
        }
        return { studyDailyHistory, studyPrefs: nextPrefs };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async addCard(uid: string, card: StoredCard, skipList = false): Promise<StoredCard[]> {
      await pool.query(
        `INSERT INTO cards (
           id, user_uid, word, meaning, category, review_count, mastered, created_at,
           next_review_at, last_reviewed_at, interval_days, lapse_count,
           example, phonetic, part_of_speech, synonyms, antonyms, notes, mnemonic, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17::jsonb, $18, $19, $20)`,
        [
          card.id,
          uid,
          card.word,
          card.meaning,
          card.category,
          card.reviewCount,
          card.mastered,
          card.createdAt,
          card.nextReviewAt,
          card.lastReviewedAt,
          card.intervalDays,
          card.lapseCount,
          card.example,
          card.phonetic,
          card.partOfSpeech,
          JSON.stringify(card.synonyms),
          JSON.stringify(card.antonyms),
          card.notes,
          card.mnemonic,
          card.updatedAt,
        ]
      );
      if (skipList) return [card];
      return fetchCardsForUser(uid);
    },

    async bulkAddCards(uid: string, cards: StoredCard[]): Promise<StoredCard[]> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const card of cards) {
          await client.query(
            `INSERT INTO cards (
               id, user_uid, word, meaning, category, review_count, mastered, created_at,
               next_review_at, last_reviewed_at, interval_days, lapse_count,
               example, phonetic, part_of_speech, synonyms, antonyms, notes, mnemonic, updated_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17::jsonb, $18, $19, $20)`,
            [
              card.id,
              uid,
              card.word,
              card.meaning,
              card.category,
              card.reviewCount,
              card.mastered,
              card.createdAt,
              card.nextReviewAt,
              card.lastReviewedAt,
              card.intervalDays,
              card.lapseCount,
              card.example,
              card.phonetic,
              card.partOfSpeech,
              JSON.stringify(card.synonyms),
              JSON.stringify(card.antonyms),
              card.notes,
              card.mnemonic,
              card.updatedAt,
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
      patch: CardPatch,
      skipList = false
    ): Promise<{ card: StoredCard; cards?: StoredCard[] } | null> {
      const existingRes = await pool.query(
        `SELECT ${CARD_SELECT_COLUMNS}
         FROM cards
         WHERE id = $1 AND user_uid = $2
         LIMIT 1`,
        [cardId, uid]
      );
      if (existingRes.rows.length === 0) return null;

      const current = mapCardRow(existingRes.rows[0]);
      if (
        typeof patch.updatedAt === 'number' &&
        patch.updatedAt > 0 &&
        current.updatedAt > 0 &&
        patch.updatedAt + CLOCK_SKEW_TOLERANCE_MS < current.updatedAt
      ) {
        if (skipList) return { card: current };
        const cards = await fetchCardsForUser(uid);
        return { card: current, cards };
      }

      const next: StoredCard = {
        ...current,
        word: patch.word !== undefined ? patch.word : current.word,
        meaning: patch.meaning !== undefined ? patch.meaning : current.meaning,
        category: patch.category !== undefined ? patch.category : current.category,
        reviewCount:
          patch.reviewCount !== undefined ? patch.reviewCount : current.reviewCount,
        mastered: patch.mastered !== undefined ? patch.mastered : current.mastered,
        nextReviewAt:
          patch.nextReviewAt !== undefined ? patch.nextReviewAt : current.nextReviewAt,
        lastReviewedAt:
          patch.lastReviewedAt !== undefined
            ? patch.lastReviewedAt
            : current.lastReviewedAt,
        intervalDays:
          patch.intervalDays !== undefined ? patch.intervalDays : current.intervalDays,
        lapseCount:
          patch.lapseCount !== undefined ? patch.lapseCount : current.lapseCount,
        example: patch.example !== undefined ? patch.example : current.example,
        phonetic: patch.phonetic !== undefined ? patch.phonetic : current.phonetic,
        partOfSpeech:
          patch.partOfSpeech !== undefined ? patch.partOfSpeech : current.partOfSpeech,
        synonyms: patch.synonyms !== undefined ? patch.synonyms : current.synonyms,
        antonyms: patch.antonyms !== undefined ? patch.antonyms : current.antonyms,
        notes: patch.notes !== undefined ? patch.notes : current.notes,
        mnemonic: patch.mnemonic !== undefined ? patch.mnemonic : current.mnemonic,
        updatedAt:
          typeof patch.updatedAt === 'number' && patch.updatedAt > 0
            ? Math.max(patch.updatedAt, current.updatedAt)
            : Date.now(),
      };

      await pool.query(
        `UPDATE cards
         SET word = $1,
             meaning = $2,
             category = $3,
             review_count = $4,
             mastered = $5,
             next_review_at = $6,
             last_reviewed_at = $7,
             interval_days = $8,
             lapse_count = $9,
             example = $10,
             phonetic = $11,
             part_of_speech = $12,
             synonyms = $13::jsonb,
             antonyms = $14::jsonb,
             notes = $15,
             mnemonic = $16,
             updated_at = $17
         WHERE id = $18 AND user_uid = $19`,
        [
          next.word,
          next.meaning,
          next.category,
          next.reviewCount,
          next.mastered,
          next.nextReviewAt,
          next.lastReviewedAt,
          next.intervalDays,
          next.lapseCount,
          next.example,
          next.phonetic,
          next.partOfSpeech,
          JSON.stringify(next.synonyms),
          JSON.stringify(next.antonyms),
          next.notes,
          next.mnemonic,
          next.updatedAt,
          cardId,
          uid,
        ]
      );

      if (skipList) return { card: next };
      const cards = await fetchCardsForUser(uid);
      return { card: next, cards };
    },

    async bulkUpdateCards(
      uid: string,
      items: Array<{ cardId: string; patch: CardPatch }>
    ): Promise<StoredCard[]> {
      if (!items.length) return [];
      const ids = Array.from(new Set(items.map((it) => it.cardId)));
      const client = await pool.connect();
      const updatedMap = new Map<string, StoredCard>();
      try {
        await client.query('BEGIN');
        const existingRes = await client.query(
          `SELECT ${CARD_SELECT_COLUMNS}
           FROM cards
           WHERE user_uid = $1 AND id = ANY($2::text[])
           FOR UPDATE`,
          [uid, ids]
        );
        const byId = new Map<string, StoredCard>();
        for (const row of existingRes.rows) {
          const mapped = mapCardRow(row);
          byId.set(mapped.id, mapped);
        }

        const now = Date.now();
        for (const { cardId, patch } of items) {
          const current = byId.get(cardId);
          if (!current) continue;

          const hasSrsPatch =
            patch.reviewCount !== undefined ||
            patch.mastered !== undefined ||
            patch.nextReviewAt !== undefined ||
            patch.lastReviewedAt !== undefined ||
            patch.intervalDays !== undefined ||
            patch.lapseCount !== undefined;
          const isStale =
            typeof patch.updatedAt === 'number' &&
            patch.updatedAt > 0 &&
            current.updatedAt > 0 &&
            patch.updatedAt + CLOCK_SKEW_TOLERANCE_MS < current.updatedAt;

          // Conflict-safe merge: metadata-only patches (e.g. bulk auto-enrich) never
          // clobber newer SRS fields or existing non-empty metadata.
          const next: StoredCard = {
            ...current,
            word: patch.word !== undefined ? patch.word : current.word,
            meaning: patch.meaning !== undefined ? patch.meaning : current.meaning,
            category: patch.category !== undefined ? patch.category : current.category,
            reviewCount:
              hasSrsPatch && !isStale && patch.reviewCount !== undefined
                ? patch.reviewCount
                : current.reviewCount,
            mastered:
              hasSrsPatch && !isStale && patch.mastered !== undefined
                ? patch.mastered
                : current.mastered,
            nextReviewAt:
              hasSrsPatch && !isStale && patch.nextReviewAt !== undefined
                ? patch.nextReviewAt
                : current.nextReviewAt,
            lastReviewedAt:
              hasSrsPatch && !isStale && patch.lastReviewedAt !== undefined
                ? patch.lastReviewedAt
                : current.lastReviewedAt,
            intervalDays:
              hasSrsPatch && !isStale && patch.intervalDays !== undefined
                ? patch.intervalDays
                : current.intervalDays,
            lapseCount:
              hasSrsPatch && !isStale && patch.lapseCount !== undefined
                ? patch.lapseCount
                : current.lapseCount,
            example: patch.example !== undefined ? patch.example : current.example,
            phonetic: patch.phonetic !== undefined ? patch.phonetic : current.phonetic,
            partOfSpeech:
              patch.partOfSpeech !== undefined ? patch.partOfSpeech : current.partOfSpeech,
            synonyms: patch.synonyms !== undefined ? patch.synonyms : current.synonyms,
            antonyms: patch.antonyms !== undefined ? patch.antonyms : current.antonyms,
            notes: patch.notes !== undefined ? patch.notes : current.notes,
            mnemonic: patch.mnemonic !== undefined ? patch.mnemonic : current.mnemonic,
            updatedAt:
              typeof patch.updatedAt === 'number' && patch.updatedAt > 0
                ? Math.max(patch.updatedAt, current.updatedAt)
                : Math.max(now, current.updatedAt),
          };

          await client.query(
            `UPDATE cards
             SET word = $1,
                 meaning = $2,
                 category = $3,
                 review_count = $4,
                 mastered = $5,
                 next_review_at = $6,
                 last_reviewed_at = $7,
                 interval_days = $8,
                 lapse_count = $9,
                 example = $10,
                 phonetic = $11,
                 part_of_speech = $12,
                 synonyms = $13::jsonb,
                 antonyms = $14::jsonb,
                 notes = $15,
                 mnemonic = $16,
                 updated_at = $17
             WHERE id = $18 AND user_uid = $19`,
            [
              next.word,
              next.meaning,
              next.category,
              next.reviewCount,
              next.mastered,
              next.nextReviewAt,
              next.lastReviewedAt,
              next.intervalDays,
              next.lapseCount,
              next.example,
              next.phonetic,
              next.partOfSpeech,
              JSON.stringify(next.synonyms),
              JSON.stringify(next.antonyms),
              next.notes,
              next.mnemonic,
              next.updatedAt,
              cardId,
              uid,
            ]
          );

          byId.set(cardId, next);
          updatedMap.set(cardId, next);
        }

        await client.query('COMMIT');
        return Array.from(updatedMap.values());
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },

    async deleteCard(
      uid: string,
      cardId: string,
      skipList = false
    ): Promise<{ deleted: boolean; cards?: StoredCard[] }> {
      const res = await pool.query(
        'DELETE FROM cards WHERE id = $1 AND user_uid = $2 RETURNING id',
        [cardId, uid]
      );
      if (res.rowCount === 0) return { deleted: false };
      if (skipList) return { deleted: true };
      const cards = await fetchCardsForUser(uid);
      return { deleted: true, cards };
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
      const user =
        Object.values(store.users).find((u) => u.usernameLower === usernameLower) || null;
      if (!user) return null;
      user.email = user.email ?? null;
      user.emailLower = user.emailLower ?? null;
      user.recoveryKeyLookup = user.recoveryKeyLookup ?? null;
      user.recoveryKeySalt = user.recoveryKeySalt ?? null;
      user.recoveryKeyHash = user.recoveryKeyHash ?? null;
      user.cards = (user.cards || []).map((c) => normalizeCardDefaults(c));
      if (!user.studyDailyHistory || typeof user.studyDailyHistory !== 'object') {
        user.studyDailyHistory = {};
      }
      user.studyPrefs = sanitizeStudyPrefs(user.studyPrefs);
      return user;
    },

    async findUserByEmailLower(emailLower: string): Promise<StoredUser | null> {
      const user =
        Object.values(store.users).find((u) => u.emailLower === emailLower) || null;
      if (!user) return null;
      user.email = user.email ?? null;
      user.emailLower = user.emailLower ?? null;
      user.recoveryKeyLookup = user.recoveryKeyLookup ?? null;
      user.recoveryKeySalt = user.recoveryKeySalt ?? null;
      user.recoveryKeyHash = user.recoveryKeyHash ?? null;
      user.cards = (user.cards || []).map((c) => normalizeCardDefaults(c));
      if (!user.studyDailyHistory || typeof user.studyDailyHistory !== 'object') {
        user.studyDailyHistory = {};
      }
      user.studyPrefs = sanitizeStudyPrefs(user.studyPrefs);
      return user;
    },

    async findUserByRecoveryKeyLookup(lookup: string): Promise<StoredUser | null> {
      const user =
        Object.values(store.users).find((u) => u.recoveryKeyLookup === lookup) || null;
      if (!user) return null;
      user.email = user.email ?? null;
      user.emailLower = user.emailLower ?? null;
      user.recoveryKeyLookup = user.recoveryKeyLookup ?? null;
      user.recoveryKeySalt = user.recoveryKeySalt ?? null;
      user.recoveryKeyHash = user.recoveryKeyHash ?? null;
      user.cards = (user.cards || []).map((c) => normalizeCardDefaults(c));
      if (!user.studyDailyHistory || typeof user.studyDailyHistory !== 'object') {
        user.studyDailyHistory = {};
      }
      user.studyPrefs = sanitizeStudyPrefs(user.studyPrefs);
      return user;
    },

    async findUserByUid(uid: string): Promise<StoredUser | null> {
      const user = store.users[uid] || null;
      if (!user) return null;
      user.email = user.email ?? null;
      user.emailLower = user.emailLower ?? null;
      user.recoveryKeyLookup = user.recoveryKeyLookup ?? null;
      user.recoveryKeySalt = user.recoveryKeySalt ?? null;
      user.recoveryKeyHash = user.recoveryKeyHash ?? null;
      user.cards = (user.cards || []).map((c) => normalizeCardDefaults(c));
      if (!user.studyDailyHistory || typeof user.studyDailyHistory !== 'object') {
        user.studyDailyHistory = {};
      }
      user.studyPrefs = sanitizeStudyPrefs(user.studyPrefs);
      return user;
    },

    async createUser(
      user: Omit<StoredUser, 'cards' | 'studyDailyHistory' | 'studyPrefs'>
    ): Promise<StoredUser> {
      const created: StoredUser = {
        ...user,
        cards: [],
        studyDailyHistory: {},
        studyPrefs: {},
      };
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

    async deleteUserSessions(uid: string, keepSessionId?: string): Promise<void> {
      let changed = false;
      for (const [sid, sess] of Object.entries(store.sessions)) {
        if (sess.uid === uid && (!keepSessionId || sid !== keepSessionId)) {
          delete store.sessions[sid];
          changed = true;
        }
      }
      if (changed) saveStore();
    },

    async updateUserGender(uid: string, gender: Gender): Promise<void> {
      const user = store.users[uid];
      if (!user) return;
      user.gender = gender;
      saveStore();
    },

    async updateUserEmail(uid: string, email: string | null, emailLower: string | null): Promise<void> {
      const user = store.users[uid];
      if (!user) return;
      user.email = email;
      user.emailLower = emailLower;
      saveStore();
    },

    async updateUserRecoveryKey(
      uid: string,
      lookup: string,
      salt: string,
      hash: string
    ): Promise<void> {
      const user = store.users[uid];
      if (!user) return;
      user.recoveryKeyLookup = lookup;
      user.recoveryKeySalt = salt;
      user.recoveryKeyHash = hash;
      saveStore();
    },

    async updateUserPassword(
      uid: string,
      salt: string,
      hash: string,
      keepSessionId?: string
    ): Promise<void> {
      const user = store.users[uid];
      if (!user) return;
      user.passwordSalt = salt;
      user.passwordHash = hash;
      for (const [sid, sess] of Object.entries(store.sessions)) {
        if (sess.uid === uid && (!keepSessionId || sid !== keepSessionId)) {
          delete store.sessions[sid];
        }
      }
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
      const now = Date.now();
      user.cards.forEach((card) => {
        if (card.category === name) {
          card.category = null;
          card.updatedAt = now;
        }
      });
      saveStore();
      return user;
    },

    async mergeStudyStats(
      uid: string,
      days: DailyStudyMergeInput[],
      prefs?: StudyPrefs
    ): Promise<{ studyDailyHistory: Record<string, DailyStudyRecord>; studyPrefs: StudyPrefs }> {
      const user = store.users[uid];
      if (!user) return { studyDailyHistory: {}, studyPrefs: {} };
      if (!user.studyDailyHistory || typeof user.studyDailyHistory !== 'object') {
        user.studyDailyHistory = {};
      }
      let changed = false;

      for (const day of days) {
        const prev = user.studyDailyHistory[day.dateKey];
        if (!prev) {
          user.studyDailyHistory[day.dateKey] = {
            reviewed: day.reviewed,
            scheduled: day.scheduled,
            newWords: day.newWords,
            extraNew: day.extraNew,
            goalAtTime: day.goalAtTime,
            mastered: day.mastered,
            wordIds: sanitizeWordIdList(day.wordIds),
            updatedAt: day.updatedAt,
          };
          changed = true;
        } else {
          const prevUpdated = typeof prev.updatedAt === 'number' ? prev.updatedAt : 0;
          const nextNew = Math.max(prev.newWords || 0, day.newWords);
          const nextGoal = day.updatedAt >= prevUpdated ? day.goalAtTime : prev.goalAtTime || 15;
          user.studyDailyHistory[day.dateKey] = {
            reviewed: Math.max(prev.reviewed || 0, day.reviewed),
            scheduled: Math.max(prev.scheduled || 0, day.scheduled),
            newWords: nextNew,
            extraNew: Math.max(0, nextNew - nextGoal),
            goalAtTime: nextGoal,
            mastered: Math.max(prev.mastered || 0, day.mastered),
            wordIds: sanitizeWordIdList(prev.wordIds, day.wordIds),
            updatedAt: Math.max(prevUpdated, day.updatedAt),
          };
          changed = true;
        }
      }

      const existingPrefs = sanitizeStudyPrefs(user.studyPrefs);
      const nextPrefs = prefs ? mergeStudyPrefsObjects(existingPrefs, prefs) : existingPrefs;
      if (prefs) {
        user.studyPrefs = nextPrefs;
        changed = true;
      }

      if (changed) saveStore();

      const cutoffKey = getCutoffDateKey(120);
      const studyDailyHistory: Record<string, DailyStudyRecord> = {};
      for (const [k, v] of Object.entries(user.studyDailyHistory)) {
        if (DATE_KEY_REGEX.test(k) && k >= cutoffKey) {
          studyDailyHistory[k] = v;
        }
      }
      return { studyDailyHistory, studyPrefs: nextPrefs };
    },

    async addCard(uid: string, card: StoredCard, skipList = false): Promise<StoredCard[]> {
      const user = store.users[uid];
      if (!user) return [];
      const normalized = normalizeCardDefaults(card);
      user.cards.push(normalized);
      saveStore();
      return skipList ? [normalized] : user.cards;
    },

    async bulkAddCards(uid: string, cards: StoredCard[]): Promise<StoredCard[]> {
      const user = store.users[uid];
      if (!user) return [];
      user.cards.push(...cards.map((c) => normalizeCardDefaults(c)));
      saveStore();
      return user.cards;
    },

    async updateCard(
      uid: string,
      cardId: string,
      patch: CardPatch,
      skipList = false
    ): Promise<{ card: StoredCard; cards?: StoredCard[] } | null> {
      const user = store.users[uid];
      if (!user) return null;
      const idx = user.cards.findIndex((c) => c.id === cardId);
      if (idx === -1) return null;
      const card = normalizeCardDefaults(user.cards[idx]);
      if (
        typeof patch.updatedAt === 'number' &&
        patch.updatedAt > 0 &&
        card.updatedAt > 0 &&
        patch.updatedAt + CLOCK_SKEW_TOLERANCE_MS < card.updatedAt
      ) {
        user.cards[idx] = card;
        return skipList ? { card } : { card, cards: user.cards };
      }
      if (patch.word !== undefined) card.word = patch.word;
      if (patch.meaning !== undefined) card.meaning = patch.meaning;
      if (patch.category !== undefined) card.category = patch.category;
      if (patch.reviewCount !== undefined) card.reviewCount = patch.reviewCount;
      if (patch.mastered !== undefined) card.mastered = patch.mastered;
      if (patch.nextReviewAt !== undefined) card.nextReviewAt = patch.nextReviewAt;
      if (patch.lastReviewedAt !== undefined) card.lastReviewedAt = patch.lastReviewedAt;
      if (patch.intervalDays !== undefined) card.intervalDays = patch.intervalDays;
      if (patch.lapseCount !== undefined) card.lapseCount = patch.lapseCount;
      if (patch.example !== undefined) card.example = patch.example;
      if (patch.phonetic !== undefined) card.phonetic = patch.phonetic;
      if (patch.partOfSpeech !== undefined) card.partOfSpeech = patch.partOfSpeech;
      if (patch.synonyms !== undefined) card.synonyms = patch.synonyms;
      if (patch.antonyms !== undefined) card.antonyms = patch.antonyms;
      if (patch.notes !== undefined) card.notes = patch.notes;
      if (patch.mnemonic !== undefined) card.mnemonic = patch.mnemonic;
      card.updatedAt =
        typeof patch.updatedAt === 'number' && patch.updatedAt > 0
          ? Math.max(patch.updatedAt, card.updatedAt)
          : Date.now();
      user.cards[idx] = card;
      saveStore();
      return skipList ? { card } : { card, cards: user.cards };
    },

    async bulkUpdateCards(
      uid: string,
      items: Array<{ cardId: string; patch: CardPatch }>
    ): Promise<StoredCard[]> {
      const user = store.users[uid];
      if (!user) return [];
      const updatedMap = new Map<string, StoredCard>();
      const now = Date.now();
      for (const { cardId, patch } of items) {
        const idx = user.cards.findIndex((c) => c.id === cardId);
        if (idx === -1) continue;
        const card = normalizeCardDefaults(user.cards[idx]);
        const hasSrsPatch =
          patch.reviewCount !== undefined ||
          patch.mastered !== undefined ||
          patch.nextReviewAt !== undefined ||
          patch.lastReviewedAt !== undefined ||
          patch.intervalDays !== undefined ||
          patch.lapseCount !== undefined;
        const isStale =
          typeof patch.updatedAt === 'number' &&
          patch.updatedAt > 0 &&
          card.updatedAt > 0 &&
          patch.updatedAt + CLOCK_SKEW_TOLERANCE_MS < card.updatedAt;
        if (patch.word !== undefined) card.word = patch.word;
        if (patch.meaning !== undefined) card.meaning = patch.meaning;
        if (patch.category !== undefined) card.category = patch.category;
        if (hasSrsPatch && !isStale) {
          if (patch.reviewCount !== undefined) card.reviewCount = patch.reviewCount;
          if (patch.mastered !== undefined) card.mastered = patch.mastered;
          if (patch.nextReviewAt !== undefined) card.nextReviewAt = patch.nextReviewAt;
          if (patch.lastReviewedAt !== undefined) card.lastReviewedAt = patch.lastReviewedAt;
          if (patch.intervalDays !== undefined) card.intervalDays = patch.intervalDays;
          if (patch.lapseCount !== undefined) card.lapseCount = patch.lapseCount;
        }
        if (patch.example !== undefined) card.example = patch.example;
        if (patch.phonetic !== undefined) card.phonetic = patch.phonetic;
        if (patch.partOfSpeech !== undefined) card.partOfSpeech = patch.partOfSpeech;
        if (patch.synonyms !== undefined) card.synonyms = patch.synonyms;
        if (patch.antonyms !== undefined) card.antonyms = patch.antonyms;
        if (patch.notes !== undefined) card.notes = patch.notes;
        if (patch.mnemonic !== undefined) card.mnemonic = patch.mnemonic;
        card.updatedAt =
          typeof patch.updatedAt === 'number' && patch.updatedAt > 0
            ? Math.max(patch.updatedAt, card.updatedAt)
            : Math.max(now, card.updatedAt);
        user.cards[idx] = card;
        updatedMap.set(cardId, card);
      }
      if (updatedMap.size > 0) saveStore();
      return Array.from(updatedMap.values());
    },

    async deleteCard(
      uid: string,
      cardId: string,
      skipList = false
    ): Promise<{ deleted: boolean; cards?: StoredCard[] }> {
      const user = store.users[uid];
      if (!user) return { deleted: false };
      const before = user.cards.length;
      user.cards = user.cards.filter((c) => c.id !== cardId);
      if (user.cards.length === before) return { deleted: false };
      saveStore();
      return skipList ? { deleted: true } : { deleted: true, cards: user.cards };
    },
  };
}

const db: StorageBackend = DATABASE_URL
  ? createPostgresStorage(DATABASE_URL)
  : createLocalJsonStorage();

// ============================================================================
// Password & Session Security Helpers
// ============================================================================

// Same format as the previous scryptSync implementation: 16-byte hex salt, 64-byte derived key
// (default N=16384, r=8, p=1) stored as hex, so existing password/recovery hashes stay valid.
function deriveScryptKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

async function hashPassword(password: string, saltHex?: string): Promise<{ salt: string; hash: string }> {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = (await deriveScryptKey(password, salt)).toString('hex');
  return { salt, hash: derived };
}

const DUMMY_PASSWORD_HASH = '0'.repeat(128);

async function verifyPassword(password: string, salt: string, expectedHashHex: string): Promise<boolean> {
  try {
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (expected.length !== 64) return false;
    const derived = await deriveScryptKey(password, salt);
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function generateRecoveryKey(): string {
  const bytes = crypto.randomBytes(16);
  let chars = '';
  for (let i = 0; i < 16; i++) {
    chars += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `CV-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

function normalizeRecoveryKey(raw: string): string | null {
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (cleaned.length === 18 && cleaned.startsWith('CV')) {
    return cleaned;
  }
  if (cleaned.length === 16) {
    return `CV${cleaned}`;
  }
  return null;
}

function hashRecoveryKeyLookup(normalizedKey: string): string {
  return crypto.createHash('sha256').update(normalizedKey).digest('hex');
}

function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const atIdx = email.indexOf('@');
  if (atIdx <= 0) return null;
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  if (!domain) return null;
  return `${local.slice(0, 1)}***@${domain}`;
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

// `req.secure` respects `trust proxy` (one proxy hop, e.g. Render) so Secure is added whenever
// the request reached us over HTTPS through the reverse proxy. SameSite=Lax keeps the cookie on
// same-site API/PWA requests and top-level navigations.
function buildSessionCookie(req: Request, value: string, maxAgeSeconds: number): string {
  const parts = [
    `${SESSION_COOKIE}=${value}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (req.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  res.setHeader(
    'Set-Cookie',
    buildSessionCookie(req, encodeURIComponent(token), Math.floor(SESSION_TTL_MS / 1000))
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader('Set-Cookie', buildSessionCookie(req, '', 0));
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
      email: user.email || null,
      hasRecoveryKey: Boolean(user.recoveryKeyHash),
      gender: user.gender,
      categories: user.categories,
    },
    cards: user.cards,
    studyDailyHistory: user.studyDailyHistory || {},
    studyPrefs: sanitizeStudyPrefs(user.studyPrefs),
  };
}

const COMPRESSIBLE_MIME_REGEX =
  /^(?:text\/|application\/(?:json|javascript|xml|xhtml\+xml|manifest\+json)|image\/svg\+xml)/i;

function createCompressionMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'HEAD' || req.path === '/api/tts') {
      next();
      return;
    }
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const useBr = /\bbr\b/i.test(acceptEncoding);
    const useGzip = /\bgzip\b/i.test(acceptEncoding);
    if (!useBr && !useGzip) {
      next();
      return;
    }

    const originalSend = res.send.bind(res);
    res.send = function compressedSend(body: unknown): Response {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return originalSend(body);
      }
      const cacheControl = String(res.getHeader('Cache-Control') || '');
      if (/\bno-transform\b/i.test(cacheControl)) {
        return originalSend(body);
      }

      const isBuf = Buffer.isBuffer(body);
      const isStr = typeof body === 'string';
      if (!isBuf && !isStr) {
        return originalSend(body);
      }

      let contentType = String(res.getHeader('Content-Type') || '');
      if (!contentType) {
        contentType = isStr
          ? /^\s*</.test(body)
            ? 'text/html'
            : 'text/plain'
          : '';
      }
      if (!COMPRESSIBLE_MIME_REGEX.test(contentType)) {
        return originalSend(body);
      }

      const rawBuf = isBuf ? body : Buffer.from(body, 'utf8');
      if (rawBuf.length < 1024) {
        return originalSend(body);
      }

      try {
        const encoded = useBr
          ? zlib.brotliCompressSync(rawBuf, {
              params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
            })
          : zlib.gzipSync(rawBuf, { level: 6 });

        if (encoded.length >= rawBuf.length) {
          return originalSend(body);
        }

        res.setHeader('Content-Encoding', useBr ? 'br' : 'gzip');
        res.append('Vary', 'Accept-Encoding');
        res.removeHeader('Content-Length');
        return originalSend(encoded);
      } catch {
        return originalSend(body);
      }
    };

    next();
  };
}

// ============================================================================
// Security Headers (PWA + PDF iframe compatible, zero-cost)
// ============================================================================

const TTS_AUDIO_SOURCE_HOSTS = ['api.dictionaryapi.dev', 'ssl.gstatic.com'] as const;
const TTS_AUDIO_SOURCE_CSP = TTS_AUDIO_SOURCE_HOSTS.map((host) => `https://${host}`).join(' ');

// Computes CSP hashes for inline <script> blocks (e.g. the theme bootstrap in index.html) so the
// production CSP can stay `script-src 'self' <hash>` instead of allowing all inline scripts.
function collectInlineScriptHashes(indexHtmlPath: string): string {
  try {
    const html = fs.readFileSync(indexHtmlPath, 'utf8');
    const hashes: string[] = [];
    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let match: RegExpExecArray | null;
    while ((match = scriptRe.exec(html)) !== null) {
      const attrs = match[1] || '';
      const body = match[2] || '';
      if (/\bsrc\s*=/i.test(attrs) || !body.trim()) continue;
      // HTML input-stream preprocessing normalizes CRLF/CR to LF before the parser creates the
      // script text node, and browsers hash that normalized text. Hash the LF form (and the raw
      // form too if it differs, e.g. CRLF checkouts on Windows).
      const normalizedBody = body.replace(/\r\n?/g, '\n');
      const variants = normalizedBody === body ? [body] : [normalizedBody, body];
      for (const variant of variants) {
        const digest = crypto.createHash('sha256').update(variant, 'utf8').digest('base64');
        const token = `'sha256-${digest}'`;
        if (!hashes.includes(token)) hashes.push(token);
      }
    }
    return hashes.join(' ');
  } catch {
    return '';
  }
}

function buildContentSecurityPolicy(): string {
  const styleSources = "'self' 'unsafe-inline' https://fonts.googleapis.com";
  const fontSources = "'self' data: https://fonts.gstatic.com";
  let scriptSources = "'self'";
  let connectSources =
    "'self' https://api.dictionaryapi.dev https://api.datamuse.com https://fonts.googleapis.com https://fonts.gstatic.com";

  if (IS_PROD) {
    const inlineHashes = collectInlineScriptHashes(
      path.resolve(process.cwd(), 'dist', 'index.html')
    );
    if (inlineHashes) {
      scriptSources = `'self' ${inlineHashes}`;
    } else {
      // Only if dist/index.html cannot be read: keep the app booting (theme script still runs).
      scriptSources = "'self' 'unsafe-inline'";
    }
  } else {
    // Vite dev server injects inline scripts (React refresh) and uses a websocket for HMR.
    scriptSources = "'self' 'unsafe-inline'";
    connectSources += ' ws: wss:';
  }

  return [
    "default-src 'self'",
    `script-src ${scriptSources}`,
    `style-src ${styleSources}`,
    `font-src ${fontSources}`,
    "img-src 'self' data: blob:",
    `media-src 'self' blob: data: ${TTS_AUDIO_SOURCE_CSP}`,
    `connect-src ${connectSources}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'self' blob: data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

function createSecurityHeadersMiddleware() {
  const csp = buildContentSecurityPolicy();
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // SAMEORIGIN (not DENY) so the same-origin hidden PDF-export iframe keeps working.
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    // microphone is kept for same-origin so browser Speech APIs remain available.
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    res.setHeader('X-XSS-Protection', '0');
    if (IS_PROD && req.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    // Authenticated API responses must not be stored by shared caches; /api/tts overrides this
    // with its own public cache header on success.
    if (req.path.startsWith('/api/') && !res.getHeader('Cache-Control')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  };
}

// ============================================================================
// Server Boot
// ============================================================================

async function startServer(): Promise<void> {
  await db.init();
  console.log(
    db.kind === 'postgres'
      ? 'Cardora storage connected to PostgreSQL (DATABASE_URL).'
      : 'Cardora storage running in local preview mode (set DATABASE_URL for PostgreSQL).'
  );

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(createSecurityHeadersMiddleware());
  app.use(createCompressionMiddleware());

  // Keep the strict 256kb JSON limit for normal routes, but allow 4mb on bulk card writes
  // (250 cards with full metadata) and study-stats merges (120 days of history + word ids).
  const defaultJsonParser = express.json({ limit: '256kb' });
  const bulkJsonParser = express.json({ limit: '4mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const usesBulkLimit =
      (req.method === 'POST' &&
        (req.path === '/api/cards/bulk' || req.path === '/api/stats/merge')) ||
      (req.method === 'PATCH' && req.path === '/api/cards/bulk');
    if (usesBulkLimit) {
      bulkJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  // ---------- Auth Routes ----------
  app.post('/api/auth/signup', requireCsrfHeader, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const clientIp = req.ip || 'unknown';
      if (isRateLimited(`signup:${clientIp}`)) {
        res.status(429).json({ code: 'auth/too-many-requests' });
        return;
      }

      const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const rawGender: Gender = req.body?.gender === 'male' ? 'male' : 'female';

      if (!USERNAME_REGEX.test(rawUsername)) {
        res.status(400).json({ code: 'auth/invalid-username' });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({ code: 'auth/weak-password' });
        return;
      }

      let email: string | null = null;
      let emailLower: string | null = null;
      if (rawEmail) {
        if (rawEmail.length > 120 || !EMAIL_REGEX.test(rawEmail)) {
          res.status(400).json({ code: 'auth/invalid-email' });
          return;
        }
        email = rawEmail;
        emailLower = rawEmail.toLowerCase();
      }

      const lower = rawUsername.toLowerCase();
      const existing = await db.findUserByUsernameLower(lower);
      if (existing) {
        res.status(409).json({ code: 'auth/email-already-in-use' });
        return;
      }
      if (emailLower) {
        const existingEmail = await db.findUserByEmailLower(emailLower);
        if (existingEmail) {
          res.status(409).json({ code: 'auth/email-already-taken' });
          return;
        }
      }

      const uid = crypto.randomUUID();
      const { salt, hash } = await hashPassword(password);
      const recoveryKey = generateRecoveryKey();
      const normalizedRecoveryKey = normalizeRecoveryKey(recoveryKey)!;
      const recoveryKeyLookup = hashRecoveryKeyLookup(normalizedRecoveryKey);
      const { salt: recoveryKeySalt, hash: recoveryKeyHash } = await hashPassword(normalizedRecoveryKey);

      const createdUser = await db.createUser({
        uid,
        username: rawUsername,
        usernameLower: lower,
        email,
        emailLower,
        recoveryKeyLookup,
        recoveryKeySalt,
        recoveryKeyHash,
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
        recoveryKey,
        ...serializeUserWorkspace(createdUser),
      });
    } catch (err: unknown) {
      const pgErr = err as { code?: string; constraint?: string };
      if (pgErr?.code === '23505') {
        const isEmailConstraint =
          typeof pgErr.constraint === 'string' && pgErr.constraint.includes('email');
        res
          .status(409)
          .json({ code: isEmailConstraint ? 'auth/email-already-taken' : 'auth/email-already-in-use' });
        return;
      }
      next(err);
    }
  });

  app.post('/api/auth/login', requireCsrfHeader, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawIdentifier = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const lower = rawIdentifier.toLowerCase();

      const clientIp = req.ip || 'unknown';
      if (isRateLimited(`login:${clientIp}:${lower}`)) {
        res.status(429).json({ code: 'auth/too-many-requests' });
        return;
      }

      if (!rawIdentifier || rawIdentifier.length > 120 || !password || password.length > 128) {
        res.status(400).json({ code: 'auth/invalid-credential' });
        return;
      }

      const user = rawIdentifier.includes('@')
        ? await db.findUserByEmailLower(lower)
        : await db.findUserByUsernameLower(lower);

      if (!user) {
        // Run one scrypt derivation for unknown accounts so response timing does not reveal
        // whether a username/email exists.
        await verifyPassword(password, 'cardora-timing-equalization-salt', DUMMY_PASSWORD_HASH);
        res.status(401).json({ code: 'auth/invalid-credential' });
        return;
      }
      if (!(await verifyPassword(password, user.passwordSalt, user.passwordHash))) {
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

  // ---------- Public Account Recovery Routes (Zero SMTP / $0) ----------
  app.post(
    '/api/auth/recover-username',
    requireCsrfHeader,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const clientIp = req.ip || 'unknown';
        if (isRateLimited(`recover-user:${clientIp}`, 8)) {
          res.status(429).json({ code: 'auth/too-many-requests' });
          return;
        }

        const rawKey = typeof req.body?.recoveryKey === 'string' ? req.body.recoveryKey.trim() : '';
        const normalizedKey = normalizeRecoveryKey(rawKey);
        if (!normalizedKey) {
          res.status(401).json({ code: 'auth/invalid-recovery-key' });
          return;
        }

        const lookup = hashRecoveryKeyLookup(normalizedKey);
        const user = await db.findUserByRecoveryKeyLookup(lookup);
        if (
          !user ||
          !user.recoveryKeySalt ||
          !user.recoveryKeyHash ||
          !(await verifyPassword(normalizedKey, user.recoveryKeySalt, user.recoveryKeyHash))
        ) {
          res.status(401).json({ code: 'auth/invalid-recovery-key' });
          return;
        }

        res.json({
          username: user.username,
          maskedEmail: maskEmail(user.email),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  app.post(
    '/api/auth/reset-password/key',
    requireCsrfHeader,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const clientIp = req.ip || 'unknown';
        if (isRateLimited(`reset-key:${clientIp}`, 8)) {
          res.status(429).json({ code: 'auth/too-many-requests' });
          return;
        }

        const rawKey = typeof req.body?.recoveryKey === 'string' ? req.body.recoveryKey.trim() : '';
        const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
        const rawIdentifier =
          typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';

        if (newPassword.length < 8 || newPassword.length > 128) {
          res.status(400).json({ code: 'auth/weak-password' });
          return;
        }

        const normalizedKey = normalizeRecoveryKey(rawKey);
        if (!normalizedKey) {
          res.status(401).json({ code: 'auth/invalid-recovery-key' });
          return;
        }

        const lookup = hashRecoveryKeyLookup(normalizedKey);
        const user = await db.findUserByRecoveryKeyLookup(lookup);
        if (
          !user ||
          !user.recoveryKeySalt ||
          !user.recoveryKeyHash ||
          !(await verifyPassword(normalizedKey, user.recoveryKeySalt, user.recoveryKeyHash))
        ) {
          res.status(401).json({ code: 'auth/invalid-recovery-key' });
          return;
        }

        if (rawIdentifier) {
          const idLower = rawIdentifier.toLowerCase();
          const matchesUsername = user.usernameLower === idLower;
          const matchesEmail = Boolean(user.emailLower && user.emailLower === idLower);
          if (!matchesUsername && !matchesEmail) {
            res.status(401).json({ code: 'auth/invalid-recovery-key' });
            return;
          }
        }

        const { salt: newPassSalt, hash: newPassHash } = await hashPassword(newPassword);
        await db.updateUserPassword(user.uid, newPassSalt, newPassHash);

        // Rotate the recovery key immediately after use so old key cannot be reused
        const newRecoveryKey = generateRecoveryKey();
        const normalizedNewKey = normalizeRecoveryKey(newRecoveryKey)!;
        const newLookup = hashRecoveryKeyLookup(normalizedNewKey);
        const { salt: newKeySalt, hash: newKeyHash } = await hashPassword(normalizedNewKey);
        await db.updateUserRecoveryKey(user.uid, newLookup, newKeySalt, newKeyHash);

        res.json({
          username: user.username,
          recoveryKey: newRecoveryKey,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // ---------- Protected Account Security Routes ----------
  app.patch(
    '/api/account/email',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const clientIp = req.ip || 'unknown';
        if (isRateLimited(`acct-email:${clientIp}:${req.authUid}`, 12)) {
          res.status(429).json({ code: 'auth/too-many-requests' });
          return;
        }

        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
        const user = req.authUser!;

        if (!password || !(await verifyPassword(password, user.passwordSalt, user.passwordHash))) {
          res.status(401).json({ code: 'auth/wrong-password' });
          return;
        }

        if (!rawEmail) {
          await db.updateUserEmail(user.uid, null, null);
          res.json({ email: null });
          return;
        }

        if (rawEmail.length > 120 || !EMAIL_REGEX.test(rawEmail)) {
          res.status(400).json({ code: 'auth/invalid-email' });
          return;
        }

        const emailLower = rawEmail.toLowerCase();
        const existing = await db.findUserByEmailLower(emailLower);
        if (existing && existing.uid !== user.uid) {
          res.status(409).json({ code: 'auth/email-already-taken' });
          return;
        }

        await db.updateUserEmail(user.uid, rawEmail, emailLower);
        res.json({ email: rawEmail });
      } catch (err: unknown) {
        const pgErr = err as { code?: string };
        if (pgErr?.code === '23505') {
          res.status(409).json({ code: 'auth/email-already-taken' });
          return;
        }
        next(err);
      }
    }
  );

  app.post(
    '/api/account/recovery-key',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const clientIp = req.ip || 'unknown';
        if (isRateLimited(`acct-rkey:${clientIp}:${req.authUid}`, 10)) {
          res.status(429).json({ code: 'auth/too-many-requests' });
          return;
        }

        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        const user = req.authUser!;

        if (!password || !(await verifyPassword(password, user.passwordSalt, user.passwordHash))) {
          res.status(401).json({ code: 'auth/wrong-password' });
          return;
        }

        const recoveryKey = generateRecoveryKey();
        const normalizedKey = normalizeRecoveryKey(recoveryKey)!;
        const lookup = hashRecoveryKeyLookup(normalizedKey);
        const { salt, hash } = await hashPassword(normalizedKey);

        await db.updateUserRecoveryKey(user.uid, lookup, salt, hash);
        res.json({ recoveryKey });
      } catch (err) {
        next(err);
      }
    }
  );

  app.patch(
    '/api/account/password',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const clientIp = req.ip || 'unknown';
        if (isRateLimited(`acct-pass:${clientIp}:${req.authUid}`, 10)) {
          res.status(429).json({ code: 'auth/too-many-requests' });
          return;
        }

        const currentPassword =
          typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
        const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
        const user = req.authUser!;

        if (
          !currentPassword ||
          !(await verifyPassword(currentPassword, user.passwordSalt, user.passwordHash))
        ) {
          res.status(401).json({ code: 'auth/wrong-password' });
          return;
        }
        if (newPassword.length < 8 || newPassword.length > 128) {
          res.status(400).json({ code: 'auth/weak-password' });
          return;
        }

        const { salt, hash } = await hashPassword(newPassword);
        await db.updateUserPassword(user.uid, salt, hash, req.authSessionId);
        res.json({ ok: true });
      } catch (err) {
        next(err);
      }
    }
  );

  // ---------- Protected User Workspace Routes ----------
  app.get('/api/me', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json(serializeUserWorkspace(req.authUser!));
  });

  app.post(
    '/api/stats/merge',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
          string,
          unknown
        >;
        if (Array.isArray(body.days) && body.days.length > 120) {
          res.status(400).json({ error: 'Too many daily stat records (max 120).' });
          return;
        }
        const days = sanitizeDailyMergeDays(body.days);
        const prefs =
          body.prefs && typeof body.prefs === 'object'
            ? sanitizeStudyPrefs(body.prefs)
            : undefined;

        const merged = await db.mergeStudyStats(req.authUid!, days, prefs);
        res.json(merged);
      } catch (err) {
        next(err);
      }
    }
  );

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

  function extractOptionalCardMetadata(raw: Record<string, unknown>, defaultUpdatedAt = 0) {
    const nextReviewAt = parseOptionalNullableTimestamp(raw.nextReviewAt);
    const lastReviewedAt = parseOptionalNullableTimestamp(raw.lastReviewedAt);
    const intervalDays =
      typeof raw.intervalDays === 'number' && Number.isFinite(raw.intervalDays)
        ? Math.max(0, Math.min(36500, Math.floor(raw.intervalDays)))
        : undefined;
    const lapseCount =
      typeof raw.lapseCount === 'number' && Number.isFinite(raw.lapseCount)
        ? Math.max(0, Math.min(10000, Math.floor(raw.lapseCount)))
        : undefined;
    const example = parseOptionalStringField(raw.example, 800);
    const phonetic = parseOptionalStringField(raw.phonetic, 120);
    const partOfSpeech = parseOptionalStringField(raw.partOfSpeech, 60);
    const synonyms = raw.synonyms !== undefined ? parseStringArray(raw.synonyms, 24) : undefined;
    const antonyms = raw.antonyms !== undefined ? parseStringArray(raw.antonyms, 16) : undefined;
    const notes = parseOptionalStringField(raw.notes, 2000);
    const mnemonic =
      raw.mnemonic === undefined
        ? undefined
        : typeof raw.mnemonic === 'string'
        ? raw.mnemonic.trim().slice(0, 300)
        : raw.mnemonic === null
        ? ''
        : undefined;
    const updatedAt =
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt >= 0
        ? Math.min(8640000000000000, Math.floor(raw.updatedAt))
        : defaultUpdatedAt;

    return {
      nextReviewAt,
      lastReviewedAt,
      intervalDays,
      lapseCount,
      example,
      phonetic,
      partOfSpeech,
      synonyms,
      antonyms,
      notes,
      mnemonic,
      updatedAt,
    };
  }

  app.post(
    '/api/cards',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
          string,
          unknown
        >;
        const word = typeof body.word === 'string' ? body.word.trim() : '';
        const meaning = typeof body.meaning === 'string' ? body.meaning.trim() : '';
        const rawCategory =
          typeof body.category === 'string' && body.category.trim()
            ? body.category.trim().slice(0, 60)
            : null;

        if (!word || !meaning || word.length > 200 || meaning.length > 800) {
          res.status(400).json({ error: 'Valid word and meaning are required.' });
          return;
        }

        const now = Date.now();
        const meta = extractOptionalCardMetadata(body, now);
        const reviewCount =
          typeof body.reviewCount === 'number' && Number.isFinite(body.reviewCount)
            ? Math.max(0, Math.min(1000, Math.floor(body.reviewCount)))
            : 0;
        const mastered = typeof body.mastered === 'boolean' ? body.mastered : false;

        const card: StoredCard = {
          id: crypto.randomUUID(),
          word,
          meaning,
          category: rawCategory,
          reviewCount,
          mastered,
          createdAt: now,
          nextReviewAt: meta.nextReviewAt ?? null,
          lastReviewedAt: meta.lastReviewedAt ?? null,
          intervalDays: meta.intervalDays ?? 0,
          lapseCount: meta.lapseCount ?? 0,
          example: meta.example ?? null,
          phonetic: meta.phonetic ?? null,
          partOfSpeech: meta.partOfSpeech ?? null,
          synonyms: meta.synonyms ?? [],
          antonyms: meta.antonyms ?? [],
          notes: meta.notes ?? null,
          mnemonic: meta.mnemonic ?? '',
          updatedAt: meta.updatedAt || now,
        };
        const single = req.query.single === '1';
        const cards = await db.addCard(req.authUid!, card, single);
        res.status(201).json(single ? { card } : { card, cards });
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
          const r = raw as Record<string, unknown>;
          const word = typeof r.word === 'string' ? r.word.trim() : '';
          const meaning = typeof r.meaning === 'string' ? r.meaning.trim() : '';
          const category =
            typeof r.category === 'string' && r.category.trim()
              ? r.category.trim().slice(0, 60)
              : null;
          if (!word || !meaning || word.length > 200 || meaning.length > 800) return;

          const meta = extractOptionalCardMetadata(r, now + idx);
          const reviewCount =
            typeof r.reviewCount === 'number' && Number.isFinite(r.reviewCount)
              ? Math.max(0, Math.min(1000, Math.floor(r.reviewCount)))
              : 0;
          const mastered = typeof r.mastered === 'boolean' ? r.mastered : false;

          added.push({
            id: crypto.randomUUID(),
            word,
            meaning,
            category,
            reviewCount,
            mastered,
            createdAt: now + idx,
            nextReviewAt: meta.nextReviewAt ?? null,
            lastReviewedAt: meta.lastReviewedAt ?? null,
            intervalDays: meta.intervalDays ?? 0,
            lapseCount: meta.lapseCount ?? 0,
            example: meta.example ?? null,
            phonetic: meta.phonetic ?? null,
            partOfSpeech: meta.partOfSpeech ?? null,
            synonyms: meta.synonyms ?? [],
            antonyms: meta.antonyms ?? [],
            notes: meta.notes ?? null,
            mnemonic: meta.mnemonic ?? '',
            updatedAt: meta.updatedAt || now + idx,
          });
        });

        if (!added.length) {
          res.status(400).json({ error: 'No valid cards found.' });
          return;
        }
        const cards = await db.bulkAddCards(req.authUid!, added);
        res.status(201).json({ addedCount: added.length, addedCards: added, cards });
      } catch (err) {
        next(err);
      }
    }
  );

  // Build a validated CardPatch from a raw request payload
  function buildValidatedCardPatch(
    body: Record<string, unknown>
  ): { patch?: CardPatch; error?: string } {
    const patch: CardPatch = {};

    if (typeof body.word === 'string') {
      const w = body.word.trim();
      if (!w || w.length > 200) {
        return { error: 'Invalid word.' };
      }
      patch.word = w;
    }
    if (typeof body.meaning === 'string') {
      const m = body.meaning.trim();
      if (!m || m.length > 800) {
        return { error: 'Invalid meaning.' };
      }
      patch.meaning = m;
    }
    if (body.category !== undefined) {
      patch.category =
        typeof body.category === 'string' && body.category.trim()
          ? body.category.trim().slice(0, 60)
          : null;
    }
    if (typeof body.reviewCount === 'number' && Number.isFinite(body.reviewCount)) {
      patch.reviewCount = Math.max(0, Math.min(1000, Math.floor(body.reviewCount)));
    }
    if (typeof body.mastered === 'boolean') {
      patch.mastered = body.mastered;
    }

    const meta = extractOptionalCardMetadata(body, 0);
    if (meta.nextReviewAt !== undefined) patch.nextReviewAt = meta.nextReviewAt;
    if (meta.lastReviewedAt !== undefined) patch.lastReviewedAt = meta.lastReviewedAt;
    if (meta.intervalDays !== undefined) patch.intervalDays = meta.intervalDays;
    if (meta.lapseCount !== undefined) patch.lapseCount = meta.lapseCount;
    if (meta.example !== undefined) patch.example = meta.example;
    if (meta.phonetic !== undefined) patch.phonetic = meta.phonetic;
    if (meta.partOfSpeech !== undefined) patch.partOfSpeech = meta.partOfSpeech;
    if (meta.synonyms !== undefined) patch.synonyms = meta.synonyms;
    if (meta.antonyms !== undefined) patch.antonyms = meta.antonyms;
    if (meta.notes !== undefined) patch.notes = meta.notes;
    if (meta.mnemonic !== undefined) patch.mnemonic = meta.mnemonic;
    if (typeof body.updatedAt === 'number' && Number.isFinite(body.updatedAt) && body.updatedAt > 0) {
      patch.updatedAt = meta.updatedAt;
    }

    return { patch };
  }

  // Must be registered BEFORE /api/cards/:cardId so "/bulk" isn't treated as a cardId
  app.patch(
    '/api/cards/bulk',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
        if (!rawItems.length || rawItems.length > 50) {
          res.status(400).json({ error: 'Provide between 1 and 50 card updates.' });
          return;
        }

        const validated: Array<{ cardId: string; patch: CardPatch }> = [];
        for (const item of rawItems) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const cardId =
            typeof r.cardId === 'string' && r.cardId.trim()
              ? r.cardId.trim()
              : typeof r.id === 'string' && r.id.trim()
              ? r.id.trim()
              : '';
          if (!cardId || cardId.length > 120) continue;

          const patchSource =
            r.patch && typeof r.patch === 'object'
              ? (r.patch as Record<string, unknown>)
              : r;
          const { patch, error } = buildValidatedCardPatch(patchSource);
          if (error || !patch || Object.keys(patch).length === 0) continue;
          validated.push({ cardId, patch });
        }

        if (!validated.length) {
          res.status(400).json({ error: 'No valid card updates found.' });
          return;
        }

        const updatedCards = await db.bulkUpdateCards(req.authUid!, validated);
        res.json({ updatedCards });
      } catch (err) {
        next(err);
      }
    }
  );

  const handleUpdateCard = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const { patch, error } = buildValidatedCardPatch(body);
      if (error || !patch) {
        res.status(400).json({ error: error || 'Invalid patch.' });
        return;
      }

      const single = req.query.single === '1';
      const result = await db.updateCard(req.authUid!, String(req.params.cardId), patch, single);
      if (!result) {
        res.status(404).json({ error: 'Card not found.' });
        return;
      }
      res.json(single ? { card: result.card } : result);
    } catch (err) {
      next(err);
    }
  };

  app.patch('/api/cards/:cardId', requireCsrfHeader, requireAuth, handleUpdateCard);
  app.put('/api/cards/:cardId', requireCsrfHeader, requireAuth, handleUpdateCard);

  app.delete(
    '/api/cards/:cardId',
    requireCsrfHeader,
    requireAuth,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const cardId = String(req.params.cardId);
        const single = req.query.single === '1';
        const result = await db.deleteCard(req.authUid!, cardId, single);
        if (!result.deleted) {
          res.status(404).json({ error: 'Card not found.' });
          return;
        }
        res.json(single ? { deletedId: cardId } : { cards: result.cards });
      } catch (err) {
        next(err);
      }
    }
  );

  // ---------- Free Datamuse Collocation Proxy (GET /api/collocations) ----------
  const COLLOCATION_WORD_REGEX = /^[a-zA-Z\s-]{1,64}$/;
  const COLLOCATION_STOPWORDS = new Set([
    'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'as',
    'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did',
    'a', 'an', 'that', 'this', 'these', 'those', 'it', 'its', 'he', 'she', 'they', 'we', 'you',
    'i', 'not', 'no', 'but', 'if', 'so', 'than', 'then', 'when', 'where', 'which', 'who',
    'whom', 'whose', 'what', 'why', 'how', 'can', 'could', 'will', 'would', 'shall', 'should',
    'may', 'might', 'must', 'into', 'onto', 'upon', 'about', 'after', 'before', 'over', 'under',
  ]);
  const collocationCache = new Map<string, { collocations: string[]; expiresAt: number }>();
  const COLLOC_CACHE_MAX = 500;
  const COLLOC_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

  app.get(
    '/api/collocations',
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const clientIp = req.ip || 'unknown';
      if (isRateLimited(`colloc:${clientIp}:${req.authUid}`, 60)) {
        res.status(429).json({ error: 'Too many requests.' });
        return;
      }

      const rawWord = typeof req.query.word === 'string' ? req.query.word.trim().replace(/\s+/g, ' ') : '';
      if (!rawWord || !/[a-zA-Z]/.test(rawWord) || !COLLOCATION_WORD_REGEX.test(rawWord)) {
        res.status(400).json({ error: 'Invalid word.' });
        return;
      }

      const base = rawWord.toLowerCase();
      const now = Date.now();
      const cached = collocationCache.get(base);
      if (cached && cached.expiresAt > now) {
        res.json({ word: rawWord, collocations: cached.collocations });
        return;
      }

      const enc = encodeURIComponent(base);
      const isSingle = !base.includes(' ');
      const queries: Array<{ url: string; position: 'before' | 'after' }> = isSingle
        ? [
            { url: `https://api.datamuse.com/words?rel_jjb=${enc}&max=10`, position: 'before' },
            { url: `https://api.datamuse.com/words?rel_jja=${enc}&max=10`, position: 'after' },
            { url: `https://api.datamuse.com/words?rc=${enc}&max=12`, position: 'before' },
            { url: `https://api.datamuse.com/words?lc=${enc}&max=12`, position: 'after' },
          ]
        : [
            { url: `https://api.datamuse.com/words?rc=${enc}&max=10`, position: 'before' },
            { url: `https://api.datamuse.com/words?lc=${enc}&max=10`, position: 'after' },
          ];

      let anySucceeded = false;
      const scoredCandidates: Array<{ phrase: string; score: number }> = [];

      const results = await Promise.allSettled(
        queries.map(async ({ url, position }) => {
          const upstream = await fetch(url, {
            redirect: 'manual',
            signal: AbortSignal.timeout(5000),
          });
          if (!upstream.ok) return;
          anySucceeded = true;
          const json = (await upstream.json()) as Array<{ word?: unknown; score?: unknown }>;
          if (!Array.isArray(json)) return;

          for (const item of json) {
            if (typeof item?.word !== 'string') continue;
            const partner = item.word.trim().toLowerCase();
            if (!/^[a-z]{2,24}$/.test(partner)) continue;
            if (partner === base || COLLOCATION_STOPWORDS.has(partner)) continue;
            const score = typeof item.score === 'number' && Number.isFinite(item.score) ? item.score : 1;
            const phrase = position === 'before' ? `${partner} ${base}` : `${base} ${partner}`;
            scoredCandidates.push({ phrase, score });
          }
        })
      );

      if (!anySucceeded && results.every((r) => r.status === 'rejected')) {
        res.status(502).json({ error: 'Collocation lookup unavailable.' });
        return;
      }

      scoredCandidates.sort((a, b) => b.score - a.score);
      const collocations: string[] = [];
      const seen = new Set<string>();
      for (const c of scoredCandidates) {
        if (seen.has(c.phrase)) continue;
        seen.add(c.phrase);
        collocations.push(c.phrase);
        if (collocations.length >= 6) break;
      }

      while (collocationCache.size >= COLLOC_CACHE_MAX) {
        const oldestKey = collocationCache.keys().next().value;
        if (!oldestKey) break;
        collocationCache.delete(oldestKey);
      }
      collocationCache.set(base, {
        collocations,
        expiresAt: now + (collocations.length > 0 ? COLLOC_CACHE_TTL_MS : 10 * 60 * 1000),
      });

      res.json({ word: rawWord, collocations });
    }
  );

  // ---------- Reliable Pronunciation Audio Proxy (/api/tts) for Mobile & Desktop ----------
  const ttsCache = new Map<string, { contentType: string; buf: Buffer }>();
  const TTS_CACHE_MAX = 200;
  const TTS_CACHE_MAX_BYTES = 12 * 1024 * 1024;
  const TTS_MAX_AUDIO_BYTES = 2 * 1024 * 1024;
  const TTS_RATE_MAX_ATTEMPTS = 120;
  const ttsAudioHosts = new Set<string>(TTS_AUDIO_SOURCE_HOSTS);
  let ttsCacheBytes = 0;
  type FetchResult = Awaited<ReturnType<typeof fetch>>;

  const deleteTtsCacheEntry = (key: string): void => {
    const entry = ttsCache.get(key);
    if (!entry) return;
    ttsCacheBytes -= entry.buf.length;
    ttsCache.delete(key);
  };

  const storeTtsCacheEntry = (key: string, value: { contentType: string; buf: Buffer }): void => {
    deleteTtsCacheEntry(key);
    while (
      ttsCache.size >= TTS_CACHE_MAX ||
      ttsCacheBytes + value.buf.length > TTS_CACHE_MAX_BYTES
    ) {
      const oldestKey = ttsCache.keys().next().value;
      if (!oldestKey) break;
      deleteTtsCacheEntry(oldestKey);
    }
    ttsCache.set(key, value);
    ttsCacheBytes += value.buf.length;
  };

  // Anti-SSRF: only audio URLs on an explicit HTTPS allowlist are fetched. Credentials, custom
  // ports and non-HTTPS schemes are rejected, redirects are disabled below, and only real audio
  // responses within a size cap are accepted.
  const resolveAllowedAudioUrl = (raw: string): string | null => {
    try {
      const candidate = raw.startsWith('//') ? `https:${raw}` : raw;
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'https:') return null;
      if (parsed.username || parsed.password) return null;
      if (parsed.port && parsed.port !== '443') return null;
      if (!ttsAudioHosts.has(parsed.hostname.toLowerCase())) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  };

  const readAudioResponse = async (
    upstream: FetchResult
  ): Promise<{ buf: Buffer; contentType: string } | null> => {
    if (!upstream.ok) return null;
    const contentType = (upstream.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!contentType.startsWith('audio/')) return null;
    const declaredLength = Number(upstream.headers.get('content-length') || 0);
    if (Number.isFinite(declaredLength) && declaredLength > TTS_MAX_AUDIO_BYTES) return null;
    const data = await upstream.arrayBuffer();
    if (data.byteLength <= 256 || data.byteLength > TTS_MAX_AUDIO_BYTES) return null;
    return { buf: Buffer.from(data), contentType };
  };

  app.get('/api/tts', async (req: Request, res: Response) => {
    const rawWord = typeof req.query.word === 'string' ? req.query.word.trim() : '';
    if (
      !rawWord ||
      rawWord.length > 120 ||
      /[\u0000-\u001f\u007f]/.test(rawWord)
    ) {
      res.status(400).end();
      return;
    }

    const accent: 'US' | 'UK' =
      typeof req.query.accent === 'string' && req.query.accent.toUpperCase() === 'UK'
        ? 'UK'
        : 'US';
    const cacheKey = `${accent}:${rawWord.toLowerCase()}`;
    const cached = ttsCache.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Content-Length', String(cached.buf.length));
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Accept-Ranges', 'bytes');
      res.status(200).send(cached.buf);
      return;
    }

    // Rate limit only upstream (cache-miss) auto-enrich/proxy work, so repeat/cached
    // pronunciations stay fast and never consume a client's budget.
    const clientIp = req.ip || 'unknown';
    if (isRateLimited(`tts:${clientIp}`, TTS_RATE_MAX_ATTEMPTS)) {
      res.status(429).end();
      return;
    }

    const fetchWithTimeout = async (url: string, init?: RequestInit, ms = 4500) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ms);
      try {
        // redirect: 'manual' ensures a 3xx response is never followed to another host (SSRF).
        return await fetch(url, { redirect: 'manual', ...init, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      let audio: { buf: Buffer; contentType: string } | null = null;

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
            const audioUrls: string[] = [];
            if (Array.isArray(data)) {
              for (const entry of data) {
                for (const p of entry?.phonetics || []) {
                  if (typeof p?.audio === 'string' && p.audio.trim()) {
                    const allowed = resolveAllowedAudioUrl(p.audio.trim());
                    if (allowed) audioUrls.push(allowed);
                  }
                }
              }
            }
            const preferPattern = accent === 'UK' ? /[-_]uk(\.|\b|-)/i : /[-_]us(\.|\b|-)/i;
            const matchedUrl = audioUrls.find((u) => preferPattern.test(u));
            // For UK/US, only use an explicit accent match from dictionaryapi.dev or fall back to Google TTS with exact accent locale
            const candidateUrl = matchedUrl || (accent === 'US' ? audioUrls[0] : undefined);
            if (candidateUrl) {
              const mp3Res = await fetchWithTimeout(candidateUrl);
              audio = await readAudioResponse(mp3Res);
            }
          }
        } catch {
          // Fall through to TTS
        }
      }

      // 2. Fallback to crisp English TTS MP3 stream matching requested accent (then generic en)
      if (!audio) {
        const locales = accent === 'UK' ? ['en-GB', 'en'] : ['en-US', 'en'];
        for (const tl of locales) {
          if (audio) break;
          try {
            const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${tl}&client=tw-ob&q=${encodeURIComponent(rawWord)}`;
            const ttsRes = await fetchWithTimeout(ttsUrl, {
              headers: {
                'User-Agent':
                  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
                Referer: 'https://translate.google.com/',
              },
            });
            audio = await readAudioResponse(ttsRes);
          } catch {
            // Try next locale
          }
        }
      }

      if (!audio) {
        res.status(404).end();
        return;
      }

      storeTtsCacheEntry(cacheKey, audio);

      res.setHeader('Content-Type', audio.contentType);
      res.setHeader('Content-Length', String(audio.buf.length));
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Accept-Ranges', 'bytes');
      res.status(200).send(audio.buf);
    } catch {
      res.status(502).end();
    }
  });

  const httpServer = http.createServer(app);

  // ---------- Frontend Serving (Vite Dev Middleware or Built Dist) ----------
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      plugins: disableHmr
        ? [
            {
              name: 'disable-vite-client-ws',
              transform(code: string, id: string) {
                if (id.replace(/\\/g, '/').endsWith('vite/dist/client/client.mjs')) {
                  return {
                    code: code.replace(
                      'transport.connect(createHMRHandler(handleMessage));',
                      '/* HMR WebSocket disabled via DISABLE_HMR */'
                    ),
                    map: null,
                  };
                }
                return null;
              },
            },
          ]
        : [],
      server: {
        middlewareMode: true,
        hmr: !disableHmr,
        ws: disableHmr ? false : { server: httpServer },
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.type('application/javascript').send('export default function registerDevSW() {}\n');
    });
    app.get('/dev-sw.js', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res
        .type('application/javascript')
        .send(
          "self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', () => { self.registration.unregister().catch(() => {}); });\n"
        );
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const assetsDir = path.join(distDir, 'assets') + path.sep;
    const staticMimeByExt: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.svg': 'image/svg+xml; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.webmanifest': 'application/manifest+json; charset=utf-8',
    };

    const swBypassRe = /^\/(?:sw\.js|registerSW\.js|workbox-[^/]+\.js)$/i;

    const setStaticCacheHeader = (res: Response, normalized: string) => {
      const base = path.basename(normalized);
      if (base === 'sw.js') {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Service-Worker-Allowed', '/');
      } else if (base === 'registerSW.js' || /^workbox-[^/]+\.js$/i.test(base)) {
        // Workbox runtime chunks imported by sw.js must never be cached stale.
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (normalized.startsWith(assetsDir)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (base === 'index.html' || base === 'manifest.webmanifest') {
        res.setHeader('Cache-Control', 'no-cache');
      }
    };

    const sendCompressedStaticFile = (
      req: Request,
      res: Response,
      targetPath: string,
      next: NextFunction
    ) => {
      const normalized = path.resolve(targetPath);
      if (!normalized.startsWith(distDir + path.sep)) {
        next();
        return;
      }
      const ext = path.extname(normalized).toLowerCase();
      const mime = staticMimeByExt[ext];
      if (!mime) {
        next();
        return;
      }
      const acceptEncoding = String(req.headers['accept-encoding'] || '');
      const useBr = /\bbr\b/i.test(acceptEncoding);
      const useGzip = /\bgzip\b/i.test(acceptEncoding);
      if (!useBr && !useGzip) {
        next();
        return;
      }

      fs.stat(normalized, (statErr, stat) => {
        if (statErr || !stat.isFile() || stat.size < 1024 || stat.size > 5 * 1024 * 1024) {
          next();
          return;
        }
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Encoding', useBr ? 'br' : 'gzip');
        res.append('Vary', 'Accept-Encoding');
        setStaticCacheHeader(res, normalized);

        const srcStream = fs.createReadStream(normalized);
        const encoder = useBr
          ? zlib.createBrotliCompress({
              params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
            })
          : zlib.createGzip({ level: 6 });

        const cleanup = () => {
          srcStream.destroy();
          encoder.destroy();
        };
        res.on('close', cleanup);
        srcStream.on('error', () => {
          cleanup();
          if (!res.headersSent) next();
          else res.end();
        });
        encoder.on('error', () => {
          cleanup();
          if (!res.headersSent) next();
          else res.end();
        });

        srcStream.pipe(encoder).pipe(res);
      });
    };

    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      let relPath = req.path;
      try {
        relPath = decodeURIComponent(req.path);
      } catch {
        next();
        return;
      }
      if (swBypassRe.test(relPath)) {
        next();
        return;
      }
      const candidate =
        relPath === '/' ? path.join(distDir, 'index.html') : path.join(distDir, relPath);
      sendCompressedStaticFile(req, res, candidate, next);
    });

    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          setStaticCacheHeader(res, path.resolve(filePath));
        },
      })
    );

    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found.' });
        return;
      }
      const indexPath = path.join(distDir, 'index.html');
      sendCompressedStaticFile(req, res, indexPath, () => {
        if (!res.headersSent) {
          res.setHeader('Cache-Control', 'no-cache');
          res.sendFile(indexPath, (err) => {
            if (err) next(err);
          });
        }
      });
    });
  }

  // Centralized error responder (placed after all API, static, and SPA routes).
  // Production responses never include stack traces or internal messages, and production logs
  // record only the error name/code (no message, SQL fragments, paths, or user data).
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const info = err as {
      type?: unknown;
      status?: unknown;
      statusCode?: unknown;
      code?: unknown;
      name?: unknown;
    };
    const rawStatus =
      typeof info?.status === 'number'
        ? info.status
        : typeof info?.statusCode === 'number'
          ? info.statusCode
          : 500;

    if (info?.type === 'entity.too.large' || rawStatus === 413) {
      if (!res.headersSent) {
        res.status(413).json({ error: 'Request body is too large.' });
      }
      return;
    }
    if (
      info?.type === 'entity.parse.failed' ||
      (err instanceof SyntaxError && rawStatus === 400)
    ) {
      if (!res.headersSent) {
        res.status(400).json({ error: 'Invalid JSON body.' });
      }
      return;
    }

    if (IS_PROD) {
      const errorName =
        typeof info?.name === 'string' && info.name
          ? info.name
          : err instanceof Error
            ? err.name
            : 'Error';
      const errorCode =
        typeof info?.code === 'string' && info.code ? `:${info.code}` : '';
      console.error(`Server error [${errorName}${errorCode}]`);
    } else {
      console.error('Server error:', err);
    }
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error.' });
    }
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Cardora server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
