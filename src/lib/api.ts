import type {
  DailyStudyMergeInput,
  DailyStudyRecord,
  Gender,
  StudyPrefs,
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
import {
  applyStudyPrefsToLocalStorage,
  buildMergedStudyPrefsPatch,
  buildStudyStatsFromHistory,
  loadNewCardsPerDay,
  loadStudyStats,
  mergeDailyHistories,
  readLocalStudyPrefsForMigration,
  saveStudyStatsToLocal,
} from './speechAndUtils';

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

export function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'fetch',
  };
  if (inMemoryBearerToken) {
    headers['Authorization'] = `Bearer ${inMemoryBearerToken}`;
  }
  return headers;
}
let workspaceFetchInFlight: Promise<{
  workspace: WorkspaceSnapshot | null;
  authExpired: boolean;
}> | null = null;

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

const OFFLINE_ERROR_RE =
  /load failed|failed to fetch|networkerror|network request failed|internet connection appears to be offline|offline|cancelled|fetch/i;

export function isOfflineOrNetworkError(err: unknown): boolean {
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
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') {
      return true;
    }
    return OFFLINE_ERROR_RE.test(err.message);
  }
  if (typeof err === 'string') {
    return OFFLINE_ERROR_RE.test(err);
  }
  return false;
}

function isNetworkFailure(err: unknown): boolean {
  return isOfflineOrNetworkError(err);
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
  options: { method?: string; body?: unknown; timeoutMs?: number } = {}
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

  const isAuthOrBoot = url.startsWith('/api/me') || url.startsWith('/api/auth/');
  const timeoutMs = options.timeoutMs ?? (isAuthOrBoot ? 25000 : 12000);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof setTimeout === 'function'
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;

  let res: Response;
  try {
    res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : undefined;
    throw new ApiAuthError('auth/network-request-failed', detail);
  } finally {
    if (timer !== null) clearTimeout(timer);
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
    ...(current.studyDailyHistory ? { studyDailyHistory: { ...current.studyDailyHistory } } : {}),
    ...(current.studyPrefs ? { studyPrefs: { ...current.studyPrefs } } : {}),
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
          } else if (op.type === 'SYNC_STUDY_STATS') {
            const res = await apiRequest<{
              studyDailyHistory: Record<string, DailyStudyRecord>;
              studyPrefs: StudyPrefs;
            }>('/api/stats/merge', {
              method: 'POST',
              body: op.payload,
            });
            const ws = await loadWorkspaceOffline(uid);
            if (ws) {
              const updatedWs: WorkspaceSnapshot = {
                ...ws,
                studyDailyHistory: res.studyDailyHistory,
                studyPrefs: res.studyPrefs,
              };
              await saveWorkspaceOffline(updatedWs);
            }
            saveStudyStatsToLocal(uid, buildStudyStatsFromHistory(res.studyDailyHistory));
            applyStudyPrefsToLocalStorage(uid, res.studyPrefs);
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

function isExplicitAuthExpiryError(err: unknown): boolean {
  if (!(err instanceof ApiAuthError)) return false;
  return (
    err.code === 'http/401' ||
    err.code === 'auth/unauthenticated' ||
    err.code === 'auth/invalid-session' ||
    err.code === 'auth/session-expired' ||
    err.code === 'auth/user-not-found'
  );
}

async function reconcileWorkspaceStatsAndPrefs(
  serverWs: WorkspaceSnapshot
): Promise<WorkspaceSnapshot> {
  const uid = serverWs.user.uid;
  const fallbackGoal =
    serverWs.studyPrefs?.newCardsPerDay &&
    (serverWs.studyPrefs.newCardsPerDay === 5 ||
      serverWs.studyPrefs.newCardsPerDay === 10 ||
      serverWs.studyPrefs.newCardsPerDay === 15 ||
      serverWs.studyPrefs.newCardsPerDay === 20 ||
      serverWs.studyPrefs.newCardsPerDay === 30)
      ? serverWs.studyPrefs.newCardsPerDay
      : loadNewCardsPerDay();

  const localStats = loadStudyStats(uid);
  const cachedWs = await loadWorkspaceOffline(uid);
  const { merged: combinedLocalHistory } = mergeDailyHistories(
    localStats.dailyHistory,
    cachedWs?.studyDailyHistory,
    fallbackGoal
  );

  const { merged, changedDays, hasLocalNewer } = mergeDailyHistories(
    combinedLocalHistory,
    serverWs.studyDailyHistory,
    fallbackGoal
  );

  const localPrefs = readLocalStudyPrefsForMigration(uid);
  const { merged: mergedPrefs, patchToUpload } = buildMergedStudyPrefsPatch(
    localPrefs,
    serverWs.studyPrefs
  );

  let finalHistory = merged;
  let finalPrefs = mergedPrefs;

  if (hasLocalNewer || patchToUpload) {
    try {
      const uploaded = await apiRequest<{
        studyDailyHistory: Record<string, DailyStudyRecord>;
        studyPrefs: StudyPrefs;
      }>('/api/stats/merge', {
        method: 'POST',
        body: {
          ...(changedDays.length > 0 ? { days: changedDays } : {}),
          ...(patchToUpload ? { prefs: patchToUpload } : {}),
        },
      });
      finalHistory = uploaded.studyDailyHistory || merged;
      finalPrefs = uploaded.studyPrefs || mergedPrefs;
    } catch (err) {
      if (isNetworkFailure(err)) {
        await enqueueSyncOperation({
          uid,
          type: 'SYNC_STUDY_STATS',
          payload: {
            ...(changedDays.length > 0 ? { days: changedDays } : {}),
            ...(patchToUpload ? { prefs: patchToUpload } : {}),
          },
        });
        await refreshPendingCount(uid);
      }
    }
  }

  saveStudyStatsToLocal(uid, buildStudyStatsFromHistory(finalHistory));
  applyStudyPrefsToLocalStorage(uid, finalPrefs);

  return {
    ...serverWs,
    studyDailyHistory: finalHistory,
    studyPrefs: finalPrefs,
  };
}

export async function loadCachedWorkspaceInstant(): Promise<WorkspaceSnapshot | null> {
  const uid = activeUid || (await getActiveOfflineUid());
  if (!uid) return null;
  const cached = await loadWorkspaceOffline(uid);
  if (!cached) return null;
  activeUid = cached.user.uid;
  await refreshPendingCount(cached.user.uid);
  return cached;
}

export async function fetchCurrentWorkspaceWithMeta(): Promise<{
  workspace: WorkspaceSnapshot | null;
  authExpired: boolean;
}> {
  if (workspaceFetchInFlight) {
    return workspaceFetchInFlight;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const cached = await loadCachedWorkspaceInstant();
    return { workspace: cached, authExpired: false };
  }

  workspaceFetchInFlight = (async () => {
    try {
      const serverWs = await apiRequest<WorkspaceSnapshot>('/api/me');
      activeUid = serverWs.user.uid;

      // Replay any queued offline changes BEFORE overwriting local state
      const pendingCount = await getSyncQueueCount(serverWs.user.uid);
      if (pendingCount > 0) {
        const synced = await flushSyncQueue(serverWs.user.uid);
        if (synced) {
          const reconciled = await reconcileWorkspaceStatsAndPrefs(synced);
          activeUid = reconciled.user.uid;
          await saveWorkspaceOffline(reconciled);
          return { workspace: reconciled, authExpired: false };
        }
        const cached = await loadWorkspaceOffline(serverWs.user.uid);
        await refreshPendingCount(serverWs.user.uid);
        return { workspace: cached || serverWs, authExpired: false };
      }

      const reconciled = await reconcileWorkspaceStatsAndPrefs(serverWs);
      await saveWorkspaceOffline(reconciled);
      await refreshPendingCount(reconciled.user.uid);
      return { workspace: reconciled, authExpired: false };
    } catch (err) {
      if (isExplicitAuthExpiryError(err)) {
        activeUid = null;
        await setActiveOfflineUid(null);
        await refreshPendingCount(null);
        return { workspace: null, authExpired: true };
      }

      // Network failure, timeout, or transient 5xx: keep cached offline workspace intact
      const offlineUid = activeUid || (await getActiveOfflineUid());
      if (offlineUid) {
        const cached = await loadWorkspaceOffline(offlineUid);
        if (cached) {
          activeUid = cached.user.uid;
          await refreshPendingCount(offlineUid);
          return { workspace: cached, authExpired: false };
        }
      }
      return { workspace: null, authExpired: false };
    } finally {
      workspaceFetchInFlight = null;
    }
  })();

  return workspaceFetchInFlight;
}

export async function fetchCurrentWorkspace(): Promise<WorkspaceSnapshot | null> {
  const { workspace } = await fetchCurrentWorkspaceWithMeta();
  return workspace;
}

export async function mergeStudyStats(payload: {
  days?: DailyStudyMergeInput[];
  prefs?: StudyPrefs;
}): Promise<{
  studyDailyHistory: Record<string, DailyStudyRecord>;
  studyPrefs: StudyPrefs;
} | null> {
  const uid = activeUid || (await getActiveOfflineUid());
  if (!uid) return null;

  const fallbackGoal = loadNewCardsPerDay();

  // Immediately persist merged history/prefs in IndexedDB for instant offline safety
  const existingWs = await loadWorkspaceOffline(uid);
  const incomingMap: Record<string, DailyStudyRecord> = {};
  for (const d of payload.days || []) {
    incomingMap[d.dateKey] = {
      reviewed: d.reviewed,
      scheduled: d.scheduled,
      newWords: d.newWords,
      extraNew: d.extraNew,
      goalAtTime: d.goalAtTime,
      mastered: d.mastered,
      wordIds: d.wordIds || [],
      updatedAt: d.updatedAt,
    };
  }
  const { merged: localHistory } = mergeDailyHistories(
    incomingMap,
    existingWs?.studyDailyHistory,
    fallbackGoal
  );
  const localPrefs: StudyPrefs = { ...(existingWs?.studyPrefs || {}) };
  if (payload.prefs) {
    if (payload.prefs.newCardsPerDay !== undefined) {
      localPrefs.newCardsPerDay = payload.prefs.newCardsPerDay;
    }
    if (payload.prefs.bonusNewDate !== undefined) {
      if (
        !localPrefs.bonusNewDate ||
        (payload.prefs.bonusNewDate && payload.prefs.bonusNewDate > localPrefs.bonusNewDate)
      ) {
        localPrefs.bonusNewDate = payload.prefs.bonusNewDate;
        localPrefs.bonusNewQuota = payload.prefs.bonusNewQuota ?? 0;
      } else if (payload.prefs.bonusNewDate === localPrefs.bonusNewDate) {
        localPrefs.bonusNewQuota = Math.max(
          localPrefs.bonusNewQuota || 0,
          payload.prefs.bonusNewQuota || 0
        );
      }
    }
    if (
      payload.prefs.heroDismissedDate &&
      (!localPrefs.heroDismissedDate ||
        payload.prefs.heroDismissedDate > localPrefs.heroDismissedDate)
    ) {
      localPrefs.heroDismissedDate = payload.prefs.heroDismissedDate;
    }
    if (Array.isArray(payload.prefs.categoryOrder)) {
      localPrefs.categoryOrder = payload.prefs.categoryOrder;
    }
  }

  if (existingWs) {
    await saveWorkspaceOffline({
      ...existingWs,
      studyDailyHistory: localHistory,
      studyPrefs: localPrefs,
    });
  }

  const enqueueOffline = async () => {
    await enqueueSyncOperation({
      uid,
      type: 'SYNC_STUDY_STATS',
      payload,
    });
    await refreshPendingCount(uid);
    return { studyDailyHistory: localHistory, studyPrefs: localPrefs };
  };

  if (await shouldQueueFirst(uid)) {
    return enqueueOffline();
  }

  try {
    const res = await apiRequest<{
      studyDailyHistory: Record<string, DailyStudyRecord>;
      studyPrefs: StudyPrefs;
    }>('/api/stats/merge', {
      method: 'POST',
      body: payload,
    });
    const latestWs = await loadWorkspaceOffline(uid);
    if (latestWs) {
      await saveWorkspaceOffline({
        ...latestWs,
        studyDailyHistory: res.studyDailyHistory,
        studyPrefs: res.studyPrefs,
      });
    }
    return res;
  } catch (err) {
    if (isNetworkFailure(err)) {
      return enqueueOffline();
    }
    return { studyDailyHistory: localHistory, studyPrefs: localPrefs };
  }
}

export async function signUpWithUsername(
  username: string,
  password: string,
  gender: Gender,
  email?: string
): Promise<WorkspaceSnapshot & { recoveryKey?: string }> {
  const res = await apiRequest<
    WorkspaceSnapshot & { token?: string; recoveryKey?: string }
  >('/api/auth/signup', {
    method: 'POST',
    body: {
      username,
      password,
      gender,
      ...(email ? { email } : {}),
    },
  });
  if (res.token) inMemoryBearerToken = res.token;
  const ws: WorkspaceSnapshot = {
    user: res.user,
    cards: res.cards,
    studyDailyHistory: res.studyDailyHistory || {},
    studyPrefs: res.studyPrefs || {},
  };
  activeUid = ws.user.uid;
  await saveWorkspaceOffline(ws);
  await refreshPendingCount(ws.user.uid);
  return {
    ...ws,
    ...(res.recoveryKey ? { recoveryKey: res.recoveryKey } : {}),
  };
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
  let ws: WorkspaceSnapshot = {
    user: res.user,
    cards: res.cards,
    studyDailyHistory: res.studyDailyHistory || {},
    studyPrefs: res.studyPrefs || {},
  };
  activeUid = ws.user.uid;

  const pending = await getSyncQueueCount(ws.user.uid);
  if (pending > 0) {
    const synced = await flushSyncQueue(ws.user.uid);
    if (synced) ws = synced;
  }
  ws = await reconcileWorkspaceStatsAndPrefs(ws);
  await saveWorkspaceOffline(ws);
  await refreshPendingCount(ws.user.uid);
  return ws;
}

export async function updateAccountEmail(
  password: string,
  email: string
): Promise<{ email: string | null }> {
  const res = await apiRequest<{ email: string | null }>('/api/account/email', {
    method: 'PATCH',
    body: { password, email },
  });
  const uid = activeUid || (await getActiveOfflineUid());
  if (uid) {
    const ws = await loadWorkspaceOffline(uid);
    if (ws) {
      await saveWorkspaceOffline({
        ...ws,
        user: { ...ws.user, email: res.email },
      });
    }
  }
  return res;
}

export async function regenerateRecoveryKey(
  password: string
): Promise<{ recoveryKey: string }> {
  const res = await apiRequest<{ recoveryKey: string }>('/api/account/recovery-key', {
    method: 'POST',
    body: { password },
  });
  const uid = activeUid || (await getActiveOfflineUid());
  if (uid) {
    const ws = await loadWorkspaceOffline(uid);
    if (ws) {
      await saveWorkspaceOffline({
        ...ws,
        user: { ...ws.user, hasRecoveryKey: true },
      });
    }
  }
  return res;
}

export async function changeAccountPassword(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>('/api/account/password', {
    method: 'PATCH',
    body: { currentPassword, newPassword },
  });
}

export async function recoverUsernameWithKey(
  recoveryKey: string
): Promise<{ username: string; maskedEmail: string | null }> {
  return apiRequest<{ username: string; maskedEmail: string | null }>(
    '/api/auth/recover-username',
    {
      method: 'POST',
      body: { recoveryKey },
    }
  );
}

export async function resetPasswordWithKey(
  recoveryKey: string,
  newPassword: string,
  identifier?: string
): Promise<{ username: string; recoveryKey: string }> {
  return apiRequest<{ username: string; recoveryKey: string }>(
    '/api/auth/reset-password/key',
    {
      method: 'POST',
      body: {
        recoveryKey,
        newPassword,
        ...(identifier ? { identifier } : {}),
      },
    }
  );
}

export function downloadRecoveryKeyBackup(
  username: string,
  recoveryKey: string
): void {
  const safeUser = username.replace(/[^a-zA-Z0-9_.-]/g, '') || 'account';
  const dateStr = new Date().toISOString().slice(0, 10);
  const content = [
    'Cardora — Account Recovery Backup',
    '=================================',
    `Username: ${username}`,
    `Recovery Key: ${recoveryKey}`,
    `Generated: ${dateStr}`,
    '',
    'Keep this file in a safe place (like a password manager or private folder).',
    'You can use this key on the login screen under "Forgot username or password?"',
    'to find your username or reset your password without email.',
    'Note: Resetting your password rotates this key to a new one.',
    '',
  ].join('\n');

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `cardora-recovery-${safeUser}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
      mnemonic: extras?.mnemonic ?? '',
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
      mnemonic: extras?.mnemonic ?? '',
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
      mnemonic: it.mnemonic ?? '',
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
    const CHUNK_SIZE = 250;
    let latestCards: VocabCard[] = [];
    for (let i = 0; i < normalizedItems.length; i += CHUNK_SIZE) {
      const chunk = normalizedItems.slice(i, i + CHUNK_SIZE);
      const res = await apiRequest<{ cards: VocabCard[] }>('/api/cards/bulk', {
        method: 'POST',
        body: { items: chunk },
      });
      latestCards = Array.isArray(res.cards) ? res.cards : latestCards;
    }
    if (uid && latestCards.length > 0) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        await saveWorkspaceOffline({ ...ws, cards: latestCards });
      }
    }
    return latestCards;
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
    const CHUNK_SIZE = 50;
    const allUpdated: VocabCard[] = [];
    for (let i = 0; i < stamped.length; i += CHUNK_SIZE) {
      const chunk = stamped.slice(i, i + CHUNK_SIZE);
      const res = await apiRequest<{ updatedCards: VocabCard[] }>('/api/cards/bulk', {
        method: 'PATCH',
        body: { items: chunk },
      });
      if (Array.isArray(res.updatedCards)) {
        allUpdated.push(...res.updatedCards);
      }
    }
    if (uid && allUpdated.length > 0) {
      const ws = await loadWorkspaceOffline(uid);
      if (ws) {
        const byId = new Map(allUpdated.map((c) => [c.id, c]));
        const nextCards = ws.cards.map((c) => byId.get(c.id) || c);
        await saveWorkspaceOffline({ ...ws, cards: nextCards });
      }
    }
    return allUpdated;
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
