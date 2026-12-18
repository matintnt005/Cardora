import type {
  Gender,
  VocabCard,
  WorkspaceSnapshot,
  WorkspaceUser,
} from '../types/vocab';
import {
  enqueueSyncOperation,
  getActiveOfflineUid,
  getSyncQueue,
  getSyncQueueCount,
  incrementSyncOperationRetry,
  loadWorkspaceOffline,
  removeSyncOperation,
  rewriteTempCardIdInQueue,
  saveWorkspaceOffline,
  setActiveOfflineUid,
  type CardMutableFields,
  type NewSyncOperation,
  type QueuedAddCardItem,
} from './offlineDb';

export type { WorkspaceUser, WorkspaceSnapshot };

export interface SyncStatus {
  pendingCount: number;
  isSyncing: boolean;
  justSyncedAt: number | null;
}

export class ApiAuthError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message || code);
    this.code = code;
  }
}

// Held strictly in JS memory (never written to localStorage/sessionStorage);
// HttpOnly cookie handles persistence across page reloads seamlessly.
const MAX_SYNC_RETRIES = 5;

let inMemoryBearerToken: string | null = null;
let activeUid: string | null = null;
let flushInFlight: Promise<WorkspaceSnapshot | null> | null = null;

let syncStatus: SyncStatus = {
  pendingCount: 0,
  isSyncing: false,
  justSyncedAt: null,
};

const syncListeners = new Set<(status: SyncStatus) => void>();

function notifySyncListeners(): void {
  syncListeners.forEach((cb) => cb({ ...syncStatus }));
}

export function subscribeSyncStatus(cb: (status: SyncStatus) => void): () => void {
  syncListeners.add(cb);
  cb({ ...syncStatus });
  return () => {
    syncListeners.delete(cb);
  };
}

async function refreshPendingCount(uid: string | null): Promise<void> {
  const count = uid ? await getSyncQueueCount(uid) : 0;
  if (syncStatus.pendingCount !== count) {
    syncStatus = { ...syncStatus, pendingCount: count };
    notifySyncListeners();
  }
}

function isNetworkFailure(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof ApiAuthError) {
    return (
      err.code === 'auth/network-request-failed' ||
      err.code === 'http/408' ||
      err.code === 'http/429' ||
      err.code === 'http/502' ||
      err.code === 'http/503' ||
      err.code === 'http/504'
    );
  }
  return err instanceof TypeError;
}

function isPermanentClientError(err: unknown): boolean {
  if (!(err instanceof ApiAuthError)) return false;
  if (err.code.startsWith('auth/')) return false;
  if (err.code === 'http/401' || err.code === 'http/403' || err.code === 'http/408' || err.code === 'http/429') {
    return false;
  }
  return err.code.startsWith('http/4');
}

function makeTempCardId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `offline_${crypto.randomUUID()}`;
  }
  return `offline_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function apiRequest<T>(
  url: string,
  options: { method?: string; body?: unknown } = {}
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiAuthError('auth/network-request-failed');
  }

  const headers: Record<string, string> = {
    'X-Requested-With': 'fetch',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryBearerToken) {
    headers['Authorization'] = `Bearer ${inMemoryBearerToken}`;
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiAuthError('auth/network-request-failed');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code =
      typeof data?.code === 'string'
        ? data.code
        : res.status === 401
        ? 'auth/unauthenticated'
        : `http/${res.status}`;
    throw new ApiAuthError(code, typeof data?.error === 'string' ? data.error : code);
  }
  return data as T;
}

async function getCurrentOfflineWorkspace(): Promise<WorkspaceSnapshot> {
  const uid = activeUid || (await getActiveOfflineUid());
  if (!uid) {
    throw new ApiAuthError('auth/unauthenticated');
  }
  const ws = await loadWorkspaceOffline(uid);
  if (!ws) {
    throw new ApiAuthError('auth/unauthenticated');
  }
  activeUid = ws.user.uid;
  return ws;
}

async function queueOfflineMutation(
  mutator: (ws: WorkspaceSnapshot) => WorkspaceSnapshot,
  opBuilder: (uid: string) => NewSyncOperation
): Promise<WorkspaceSnapshot> {
  const current = await getCurrentOfflineWorkspace();
  const next = mutator({
    user: { ...current.user, categories: [...current.user.categories] },
    cards: current.cards.map((c) => ({ ...c })),
  });
  await saveWorkspaceOffline(next);
  await enqueueSyncOperation(opBuilder(current.user.uid));
  await refreshPendingCount(current.user.uid);
  return next;
}

export async function flushSyncQueue(targetUid?: string): Promise<WorkspaceSnapshot | null> {
  const uid = targetUid || activeUid || (await getActiveOfflineUid());
  if (!uid) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    await refreshPendingCount(uid);
    return null;
  }

  if (flushInFlight) {
    return flushInFlight;
  }

  flushInFlight = (async () => {
    const queue = await getSyncQueue(uid);
    if (!queue.length) {
      await refreshPendingCount(uid);
      return null;
    }

    syncStatus = { ...syncStatus, isSyncing: true, pendingCount: queue.length };
    notifySyncListeners();

    let syncedAny = false;

    try {
      while (true) {
        const remaining = await getSyncQueue(uid);
        if (!remaining.length) break;
        const op = remaining[0];

        try {
          if (op.type === 'UPDATE_GENDER') {
            await apiRequest('/api/profile/gender', {
              method: 'PATCH',
              body: { gender: op.payload.gender },
            });
          } else if (op.type === 'ADD_CATEGORIES') {
            await apiRequest('/api/categories', {
              method: 'POST',
              body: { names: op.payload.names },
            });
          } else if (op.type === 'REMOVE_CATEGORY') {
            await apiRequest(
              `/api/categories/${encodeURIComponent(op.payload.name)}`,
              { method: 'DELETE' }
            );
          } else if (op.type === 'ADD_CARD') {
            const { tempId, ...cardPayload } = op.payload;
            const res = await apiRequest<{ card: VocabCard; cards: VocabCard[] }>(
              '/api/cards',
              {
                method: 'POST',
                body: cardPayload,
              }
            );
            if (res.card?.id) {
              await rewriteTempCardIdInQueue(uid, tempId, res.card.id);
            }
          } else if (op.type === 'BULK_ADD_CARDS') {
            const res = await apiRequest<{
              addedCount: number;
              addedCards?: VocabCard[];
              cards: VocabCard[];
            }>('/api/cards/bulk', {
              method: 'POST',
              body: {
                items: op.payload.items.map(({ tempId: _tempId, ...rest }) => rest),
              },
            });
            const inserted = Array.isArray(res.addedCards)
              ? res.addedCards
              : Array.isArray(res.cards) && res.addedCount > 0
              ? res.cards.slice(-res.addedCount)
              : [];
            for (let i = 0; i < Math.min(op.payload.items.length, inserted.length); i++) {
              const tempId = op.payload.items[i]?.tempId;
              const realId = inserted[i]?.id;
              if (tempId && realId) {
                await rewriteTempCardIdInQueue(uid, tempId, realId);
              }
            }
          } else if (op.type === 'UPDATE_CARD') {
            try {
              await apiRequest(
                `/api/cards/${encodeURIComponent(op.payload.cardId)}?single=1`,
                {
                  method: 'PATCH',
                  body: op.payload.patch,
                }
              );
            } catch (err) {
              // If card no longer exists on server, drop stale patch cleanly
              if (!(err instanceof ApiAuthError && err.code === 'http/404')) {
                throw err;
              }
            }
          } else if (op.type === 'DELETE_CARD') {
            try {
              await apiRequest(
                `/api/cards/${encodeURIComponent(op.payload.cardId)}?single=1`,
                { method: 'DELETE' }
              );
            } catch (err) {
              if (!(err instanceof ApiAuthError && err.code === 'http/404')) {
                throw err;
              }
            }
          }

          await removeSyncOperation(op.id);
          syncedAny = true;
          const leftCount = await getSyncQueueCount(uid);
          syncStatus = { ...syncStatus, pendingCount: leftCount };
          notifySyncListeners();
        } catch (err) {
          // Non-network permanent 4xx error on an individual queued item:
          // drop bad entry so subsequent operations keep syncing cleanly.
          if (isPermanentClientError(err)) {
            await removeSyncOperation(op.id);
            continue;
          }
          if (isNetworkFailure(err)) {
            await incrementSyncOperationRetry(op.id).catch(() => 0);
            break;
          }
          const retries = await incrementSyncOperationRetry(op.id).catch(() => 0);
          if (retries >= MAX_SYNC_RETRIES) {
            // Stop a persistently failing server-error item from blocking the entire queue forever
            await removeSyncOperation(op.id);
            continue;
          }
          break;
        }
      }

      const finalPending = await getSyncQueueCount(uid);
      if (syncedAny && finalPending === 0) {
        const fresh = await apiRequest<WorkspaceSnapshot>('/api/me');
        await saveWorkspaceOffline(fresh);
        syncStatus = {
          pendingCount: 0,
          isSyncing: false,
          justSyncedAt: Date.now(),
        };
        notifySyncListeners();
        return fresh;
      }
      return null;
    } finally {
      const left = await getSyncQueueCount(uid);
      syncStatus = {
        ...syncStatus,
        pendingCount: left,
        isSyncing: false,
      };
      notifySyncListeners();
      flushInFlight = null;
    }
  })();

  return flushInFlight;
}

export async function fetchCurrentWorkspace(): Promise<WorkspaceSnapshot | null> {
  try {
    const serverWs = await apiRequest<WorkspaceSnapshot>('/api/me');
    activeUid = serverWs.user.uid;

    // Replay any queued offline changes BEFORE overwriting local state
    const pendingCount = await getSyncQueueCount(serverWs.user.uid);
    if (pendingCount > 0) {
      const synced = await flushSyncQueue(serverWs.user.uid);
      if (synced) {
        activeUid = synced.user.uid;
        await saveWorkspaceOffline(synced);
        return synced;
      }
      const cached = await loadWorkspaceOffline(serverWs.user.uid);
      await refreshPendingCount(serverWs.user.uid);
      return cached || serverWs;
    }

    await saveWorkspaceOffline(serverWs);
    await refreshPendingCount(serverWs.user.uid);
    return serverWs;
  } catch (err) {
    if (isNetworkFailure(err)) {
      const offlineUid = activeUid || (await getActiveOfflineUid());
      if (offlineUid) {
        const cached = await loadWorkspaceOffline(offlineUid);
        if (cached) {
          activeUid = cached.user.uid;
          await refreshPendingCount(offlineUid);
          return cached;
        }
      }
      return null;
    }

    // Explicit 401 from reachable server: clear active offline pointer
    if (err instanceof ApiAuthError && err.code.startsWith('auth/')) {
      activeUid = null;
      await setActiveOfflineUid(null);
      await refreshPendingCount(null);
      return null;
    }
    return null;
  }
}

export async function signUpWithUsername(
  username: string,
  password: string,
  gender: Gender
): Promise<WorkspaceSnapshot> {
  const res = await apiRequest<WorkspaceSnapshot & { token?: string }>(
    '/api/auth/signup',
    {
      method: 'POST',
      body: { username, password, gender },
    }
  );
  if (res.token) inMemoryBearerToken = res.token;
  const ws: WorkspaceSnapshot = { user: res.user, cards: res.cards };
  activeUid = ws.user.uid;
  await saveWorkspaceOffline(ws);
  await refreshPendingCount(ws.user.uid);
  return ws;
}

export async function signInWithUsername(
  username: string,
  password: string
): Promise<WorkspaceSnapshot> {
  const res = await apiRequest<WorkspaceSnapshot & { token?: string }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: { username, password },
    }
  );
  if (res.token) inMemoryBearerToken = res.token;
  let ws: WorkspaceSnapshot = { user: res.user, cards: res.cards };
  activeUid = ws.user.uid;

  const pending = await getSyncQueueCount(ws.user.uid);
  if (pending > 0) {
    const synced = await flushSyncQueue(ws.user.uid);
    if (synced) ws = synced;
  }
  await saveWorkspaceOffline(ws);
  await refreshPendingCount(ws.user.uid);
  return ws;
}

export async function logOutUser(): Promise<void> {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch {
    // Allow signing out cleanly even while offline
  } finally {
    inMemoryBearerToken = null;
    activeUid = null;
    await setActiveOfflineUid(null);
    await refreshPendingCount(null);
  }
}

async function shouldQueueFirst(uid: string | null): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!uid) return false;
  return (await getSyncQueueCount(uid)) > 0;
}

export async function updateUserGender(gender: Gender): Promise<void> {
  const uid = activeUid || (await getActiveOfflineUid());
  const applyOffline = () =>
    queueOfflineMutation(
      (ws) => ({ ...ws, user: { ...ws.user, gender } }),
      (u) => ({ uid: u, type: 'UPDATE_GENDER', payload: { gender } })
    );

  if (await shouldQueueFirst(uid)) {
    await applyOffline();
    return;
  }

  try {
    await apiRequest('/api/profile/gender', {
      method: 'PATCH',
      body: { gender },
    });
    if (uid) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        await saveWorkspaceOffline({ ...ws, user: { ...ws.user, gender } });
      }
    }
  } catch (err) {
    if (isNetworkFailure(err)) {
      await applyOffline();
      return;
    }
    throw err;
  }
}

export async function addUserCategory(name: string): Promise<string[]> {
  return addUserCategories([name]);
}

export async function addUserCategories(names: string[]): Promise<string[]> {
  if (!names.length) return [];
  const uid = activeUid || (await getActiveOfflineUid());

  const applyOffline = async () => {
    const next = await queueOfflineMutation(
      (ws) => {
        const cats = [...ws.user.categories];
        names.forEach((n) => {
          if (!cats.includes(n)) cats.push(n);
        });
        return { ...ws, user: { ...ws.user, categories: cats } };
      },
      (u) => ({ uid: u, type: 'ADD_CATEGORIES', payload: { names } })
    );
    return next.user.categories;
  };

  if (await shouldQueueFirst(uid)) {
    return applyOffline();
  }

  try {
    const res = await apiRequest<{ categories: string[] }>('/api/categories', {
      method: 'POST',
      body: { names },
    });
    if (uid) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        await saveWorkspaceOffline({
          ...ws,
          user: { ...ws.user, categories: res.categories },
        });
      }
    }
    return res.categories;
  } catch (err) {
    if (isNetworkFailure(err)) {
      return applyOffline();
    }
    throw err;
  }
}

export async function removeUserCategory(name: string): Promise<WorkspaceSnapshot> {
  const uid = activeUid || (await getActiveOfflineUid());

  const applyOffline = () =>
    queueOfflineMutation(
      (ws) => ({
        user: {
          ...ws.user,
          categories: ws.user.categories.filter((c) => c !== name),
        },
        cards: ws.cards.map((c) =>
          c.category === name ? { ...c, category: null } : c
        ),
      }),
      (u) => ({ uid: u, type: 'REMOVE_CATEGORY', payload: { name } })
    );

  if (await shouldQueueFirst(uid)) {
    return applyOffline();
  }

  try {
    const ws = await apiRequest<WorkspaceSnapshot>(
      `/api/categories/${encodeURIComponent(name)}`,
      { method: 'DELETE' }
    );
    await saveWorkspaceOffline(ws);
    return ws;
  } catch (err) {
    if (isNetworkFailure(err)) {
      return applyOffline();
    }
    throw err;
  }
}

export type CardExtrasInput = Partial<
  Omit<VocabCard, 'id' | 'word' | 'meaning' | 'category' | 'createdAt'>
>;

export async function addVocabCard(
  word: string,
  meaning: string,
  category: string | null,
  extras?: CardExtrasInput
): Promise<VocabCard[]> {
  const uid = activeUid || (await getActiveOfflineUid());
  const now = Date.now();
  const payloadBody = {
    word,
    meaning,
    category,
    ...(extras || {}),
    updatedAt: extras?.updatedAt ?? now,
  };

  const applyOffline = async () => {
    const tempId = makeTempCardId();
    const newCard: VocabCard = {
      id: tempId,
      word,
      meaning,
      category,
      reviewCount: extras?.reviewCount ?? 0,
      mastered: extras?.mastered ?? false,
      createdAt: now,
      nextReviewAt: extras?.nextReviewAt ?? null,
      lastReviewedAt: extras?.lastReviewedAt ?? null,
      intervalDays: extras?.intervalDays ?? 0,
      lapseCount: extras?.lapseCount ?? 0,
      example: extras?.example ?? null,
      phonetic: extras?.phonetic ?? null,
      partOfSpeech: extras?.partOfSpeech ?? null,
      synonyms: extras?.synonyms ?? [],
      antonyms: extras?.antonyms ?? [],
      notes: extras?.notes ?? null,
      updatedAt: payloadBody.updatedAt,
    };
    const next = await queueOfflineMutation(
      (ws) => ({ ...ws, cards: [...ws.cards, newCard] }),
      (u) => ({
        uid: u,
        type: 'ADD_CARD',
        payload: {
          tempId,
          ...payloadBody,
        },
      })
    );
    return next.cards;
  };

  if (await shouldQueueFirst(uid)) {
    return applyOffline();
  }

  try {
    const res = await apiRequest<{ card: VocabCard }>('/api/cards?single=1', {
      method: 'POST',
      body: payloadBody,
    });
    if (uid) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        const nextCards = ws.cards.some((c) => c.id === res.card.id)
          ? ws.cards.map((c) => (c.id === res.card.id ? res.card : c))
          : [...ws.cards, res.card];
        await saveWorkspaceOffline({ ...ws, cards: nextCards });
        return nextCards;
      }
    }
    return [res.card];
  } catch (err) {
    if (isNetworkFailure(err)) {
      return applyOffline();
    }
    throw err;
  }
}

export async function addVocabCardSingle(
  word: string,
  meaning: string,
  category: string | null,
  extras?: CardExtrasInput
): Promise<VocabCard> {
  const uid = activeUid || (await getActiveOfflineUid());
  const now = Date.now();
  const payloadBody = {
    word,
    meaning,
    category,
    ...(extras || {}),
    updatedAt: extras?.updatedAt ?? now,
  };

  const applyOffline = async () => {
    const tempId = makeTempCardId();
    const newCard: VocabCard = {
      id: tempId,
      word,
      meaning,
      category,
      reviewCount: extras?.reviewCount ?? 0,
      mastered: extras?.mastered ?? false,
      createdAt: now,
      nextReviewAt: extras?.nextReviewAt ?? null,
      lastReviewedAt: extras?.lastReviewedAt ?? null,
      intervalDays: extras?.intervalDays ?? 0,
      lapseCount: extras?.lapseCount ?? 0,
      example: extras?.example ?? null,
      phonetic: extras?.phonetic ?? null,
      partOfSpeech: extras?.partOfSpeech ?? null,
      synonyms: extras?.synonyms ?? [],
      antonyms: extras?.antonyms ?? [],
      notes: extras?.notes ?? null,
      updatedAt: payloadBody.updatedAt,
    };
    await queueOfflineMutation(
      (ws) => ({ ...ws, cards: [...ws.cards, newCard] }),
      (u) => ({
        uid: u,
        type: 'ADD_CARD',
        payload: { tempId, ...payloadBody },
      })
    );
    return newCard;
  };

  if (await shouldQueueFirst(uid)) {
    return applyOffline();
  }

  try {
    const res = await apiRequest<{ card: VocabCard }>('/api/cards?single=1', {
      method: 'POST',
      body: payloadBody,
    });
    if (uid) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        const nextCards = ws.cards.some((c) => c.id === res.card.id)
          ? ws.cards.map((c) => (c.id === res.card.id ? res.card : c))
          : [...ws.cards, res.card];
        await saveWorkspaceOffline({ ...ws, cards: nextCards });
      }
    }
    return res.card;
  } catch (err) {
    if (isNetworkFailure(err)) {
      return applyOffline();
    }
    throw err;
  }
}

export async function bulkAddVocabCards(
  items: Array<{ word: string; meaning: string; category: string | null } & CardExtrasInput>
): Promise<VocabCard[]> {
  const uid = activeUid || (await getActiveOfflineUid());
  const now = Date.now();
  const normalizedItems = items.map((it, idx) => ({
    ...it,
    updatedAt: it.updatedAt ?? now + idx,
  }));

  const applyOffline = async () => {
    const queuedItems: QueuedAddCardItem[] = normalizedItems.map((it) => ({
      ...it,
      tempId: makeTempCardId(),
    }));
    const newCards: VocabCard[] = queuedItems.map((it, idx) => ({
      id: it.tempId,
      word: it.word,
      meaning: it.meaning,
      category: it.category,
      reviewCount: it.reviewCount ?? 0,
      mastered: it.mastered ?? false,
      createdAt: now + idx,
      nextReviewAt: it.nextReviewAt ?? null,
      lastReviewedAt: it.lastReviewedAt ?? null,
      intervalDays: it.intervalDays ?? 0,
      lapseCount: it.lapseCount ?? 0,
      example: it.example ?? null,
      phonetic: it.phonetic ?? null,
      partOfSpeech: it.partOfSpeech ?? null,
      synonyms: it.synonyms ?? [],
      antonyms: it.antonyms ?? [],
      notes: it.notes ?? null,
      updatedAt: it.updatedAt ?? now + idx,
    }));
    const next = await queueOfflineMutation(
      (ws) => ({ ...ws, cards: [...ws.cards, ...newCards] }),
      (u) => ({
        uid: u,
        type: 'BULK_ADD_CARDS',
        payload: { items: queuedItems },
      })
    );
    return next.cards;
  };

  if (await shouldQueueFirst(uid)) {
    return applyOffline();
  }

  try {
    const res = await apiRequest<{ cards: VocabCard[] }>('/api/cards/bulk', {
      method: 'POST',
      body: { items: normalizedItems },
    });
    if (uid) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        await saveWorkspaceOffline({ ...ws, cards: res.cards });
      }
    }
    return res.cards;
  } catch (err) {
    if (isNetworkFailure(err)) {
      return applyOffline();
    }
    throw err;
  }
}

export async function updateVocabCard(
  cardId: string,
  patch: CardMutableFields
): Promise<VocabCard[]> {
  const uid = activeUid || (await getActiveOfflineUid());
  const stampedPatch: CardMutableFields = {
    ...patch,
    updatedAt: patch.updatedAt ?? Date.now(),
  };

  const applyOffline = async () => {
    const next = await queueOfflineMutation(
      (ws) => ({
        ...ws,
        cards: ws.cards.map((c) => (c.id === cardId ? { ...c, ...stampedPatch } : c)),
      }),
      (u) => ({
        uid: u,
        type: 'UPDATE_CARD',
        payload: { cardId, patch: stampedPatch },
      })
    );
    return next.cards;
  };

  if (await shouldQueueFirst(uid)) {
    return applyOffline();
  }

  try {
    const res = await apiRequest<{ card: VocabCard }>(
      `/api/cards/${encodeURIComponent(cardId)}?single=1`,
      {
        method: 'PATCH',
        body: stampedPatch,
      }
    );
    if (uid) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        const nextCards = ws.cards.map((c) => (c.id === res.card.id ? res.card : c));
        await saveWorkspaceOffline({ ...ws, cards: nextCards });
        return nextCards;
      }
    }
    return [res.card];
  } catch (err) {
    if (isNetworkFailure(err)) {
      return applyOffline();
    }
    throw err;
  }
}

export async function updateVocabCardSingle(
  cardId: string,
  patch: CardMutableFields
): Promise<VocabCard> {
  const uid = activeUid || (await getActiveOfflineUid());
  const stampedPatch: CardMutableFields = {
    ...patch,
    updatedAt: patch.updatedAt ?? Date.now(),
  };

  const applyOffline = async () => {
    const next = await queueOfflineMutation(
      (ws) => ({
        ...ws,
        cards: ws.cards.map((c) => (c.id === cardId ? { ...c, ...stampedPatch } : c)),
      }),
      (u) => ({
        uid: u,
        type: 'UPDATE_CARD',
        payload: { cardId, patch: stampedPatch },
      })
    );
    const updated = next.cards.find((c) => c.id === cardId);
    if (updated) return updated;
    return {
      id: cardId,
      word: stampedPatch.word || '',
      meaning: stampedPatch.meaning || '',
      category: stampedPatch.category ?? null,
      reviewCount: stampedPatch.reviewCount ?? 0,
      mastered: stampedPatch.mastered ?? false,
      ...stampedPatch,
    };
  };

  if (await shouldQueueFirst(uid)) {
    return applyOffline();
  }

  try {
    const res = await apiRequest<{ card: VocabCard }>(
      `/api/cards/${encodeURIComponent(cardId)}?single=1`,
      {
        method: 'PATCH',
        body: stampedPatch,
      }
    );
    if (uid) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        const nextCards = ws.cards.map((c) => (c.id === res.card.id ? res.card : c));
        await saveWorkspaceOffline({ ...ws, cards: nextCards });
      }
    }
    return res.card;
  } catch (err) {
    if (isNetworkFailure(err)) {
      return applyOffline();
    }
    throw err;
  }
}

export async function bulkEnrichVocabCards(
  items: Array<{ cardId: string; patch: CardMutableFields }>
): Promise<VocabCard[]> {
  if (!items.length) return [];
  const uid = activeUid || (await getActiveOfflineUid());
  const now = Date.now();
  const stamped = items.map((it, idx) => ({
    cardId: it.cardId,
    patch: {
      ...it.patch,
      updatedAt: it.patch.updatedAt ?? now + idx,
    },
  }));

  const applyOffline = async () => {
    const patchMap = new Map(stamped.map((it) => [it.cardId, it.patch]));
    const current = await getCurrentOfflineWorkspace();
    const nextCards = current.cards.map((c) => {
      const p = patchMap.get(c.id);
      return p ? { ...c, ...p } : c;
    });
    await saveWorkspaceOffline({ ...current, cards: nextCards });
    for (const item of stamped) {
      await enqueueSyncOperation({
        uid: current.user.uid,
        type: 'UPDATE_CARD',
        payload: { cardId: item.cardId, patch: item.patch },
      });
    }
    await refreshPendingCount(current.user.uid);
    return nextCards.filter((c) => patchMap.has(c.id));
  };

  if (await shouldQueueFirst(uid)) {
    return applyOffline();
  }

  try {
    const res = await apiRequest<{ updatedCards: VocabCard[] }>('/api/cards/bulk', {
      method: 'PATCH',
      body: { items: stamped },
    });
    const updatedList = Array.isArray(res.updatedCards) ? res.updatedCards : [];
    if (uid && updatedList.length > 0) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        const byId = new Map(updatedList.map((c) => [c.id, c]));
        const nextCards = ws.cards.map((c) => byId.get(c.id) || c);
        await saveWorkspaceOffline({ ...ws, cards: nextCards });
      }
    }
    return updatedList;
  } catch (err) {
    if (isNetworkFailure(err)) {
      return applyOffline();
    }
    throw err;
  }
}

export async function deleteVocabCard(cardId: string): Promise<VocabCard[]> {
  const uid = activeUid || (await getActiveOfflineUid());

  const applyOffline = async () => {
    const next = await queueOfflineMutation(
      (ws) => ({
        ...ws,
        cards: ws.cards.filter((c) => c.id !== cardId),
      }),
      (u) => ({
        uid: u,
        type: 'DELETE_CARD',
        payload: { cardId },
      })
    );
    return next.cards;
  };

  if (await shouldQueueFirst(uid)) {
    return applyOffline();
  }

  try {
    const res = await apiRequest<{ deletedId: string }>(
      `/api/cards/${encodeURIComponent(cardId)}?single=1`,
      {
        method: 'DELETE',
      }
    );
    const deletedId = res.deletedId || cardId;
    if (uid) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        const nextCards = ws.cards.filter((c) => c.id !== deletedId);
        await saveWorkspaceOffline({ ...ws, cards: nextCards });
        return nextCards;
      }
    }
    return [];
  } catch (err) {
    if (isNetworkFailure(err)) {
      return applyOffline();
    }
    throw err;
  }
}

export async function deleteVocabCardSingle(cardId: string): Promise<string> {
  const uid = activeUid || (await getActiveOfflineUid());

  const applyOffline = async () => {
    await queueOfflineMutation(
      (ws) => ({
        ...ws,
        cards: ws.cards.filter((c) => c.id !== cardId),
      }),
      (u) => ({
        uid: u,
        type: 'DELETE_CARD',
        payload: { cardId },
      })
    );
    return cardId;
  };

  if (await shouldQueueFirst(uid)) {
    return applyOffline();
  }

  try {
    const res = await apiRequest<{ deletedId: string }>(
      `/api/cards/${encodeURIComponent(cardId)}?single=1`,
      {
        method: 'DELETE',
      }
    );
    const deletedId = res.deletedId || cardId;
    if (uid) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        await saveWorkspaceOffline({
          ...ws,
          cards: ws.cards.filter((c) => c.id !== deletedId),
        });
      }
    }
    return deletedId;
  } catch (err) {
    if (isNetworkFailure(err)) {
      return applyOffline();
    }
    throw err;
  }
}
