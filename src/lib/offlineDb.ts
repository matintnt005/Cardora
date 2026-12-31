import type {
  DailyStudyMergeInput,
  Gender,
  StudyPrefs,
  VocabCard,
  WorkspaceSnapshot,
} from '../types/vocab';

const DB_NAME = 'cardio_vocab_offline';
const DB_VERSION = 1;

const STORE_WORKSPACES = 'workspaces';
const STORE_META = 'meta';
const STORE_SYNC_QUEUE = 'syncQueue';

export type CardMutableFields = Partial<
  Pick<
    VocabCard,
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

export type QueuedAddCardItem = {
  tempId: string;
  word: string;
  meaning: string;
  category: string | null;
} & Partial<
  Pick<
    VocabCard,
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

export type SyncOperation =
  | {
      id: string;
      uid: string;
      createdAt: number;
      retryCount?: number;
      type: 'UPDATE_GENDER';
      payload: { gender: Gender };
    }
  | {
      id: string;
      uid: string;
      createdAt: number;
      retryCount?: number;
      type: 'ADD_CATEGORIES';
      payload: { names: string[] };
    }
  | {
      id: string;
      uid: string;
      createdAt: number;
      retryCount?: number;
      type: 'REMOVE_CATEGORY';
      payload: { name: string };
    }
  | {
      id: string;
      uid: string;
      createdAt: number;
      retryCount?: number;
      type: 'ADD_CARD';
      payload: QueuedAddCardItem;
    }
  | {
      id: string;
      uid: string;
      createdAt: number;
      retryCount?: number;
      type: 'BULK_ADD_CARDS';
      payload: {
        items: QueuedAddCardItem[];
      };
    }
  | {
      id: string;
      uid: string;
      createdAt: number;
      retryCount?: number;
      type: 'UPDATE_CARD';
      payload: {
        cardId: string;
        patch: CardMutableFields;
      };
    }
  | {
      id: string;
      uid: string;
      createdAt: number;
      retryCount?: number;
      type: 'DELETE_CARD';
      payload: { cardId: string };
    }
  | {
      id: string;
      uid: string;
      createdAt: number;
      retryCount?: number;
      type: 'SYNC_STUDY_STATS';
      payload: {
        days?: DailyStudyMergeInput[];
        prefs?: StudyPrefs;
      };
    };

export type NewSyncOperation =
  | { uid: string; type: 'UPDATE_GENDER'; payload: { gender: Gender } }
  | { uid: string; type: 'ADD_CATEGORIES'; payload: { names: string[] } }
  | { uid: string; type: 'REMOVE_CATEGORY'; payload: { name: string } }
  | {
      uid: string;
      type: 'ADD_CARD';
      payload: QueuedAddCardItem;
    }
  | {
      uid: string;
      type: 'BULK_ADD_CARDS';
      payload: {
        items: QueuedAddCardItem[];
      };
    }
  | {
      uid: string;
      type: 'UPDATE_CARD';
      payload: {
        cardId: string;
        patch: CardMutableFields;
      };
    }
  | { uid: string; type: 'DELETE_CARD'; payload: { cardId: string } }
  | {
      uid: string;
      type: 'SYNC_STUDY_STATS';
      payload: {
        days?: DailyStudyMergeInput[];
        prefs?: StudyPrefs;
      };
    };

interface StoredWorkspaceRecord extends WorkspaceSnapshot {
  uid: string;
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_WORKSPACES)) {
          db.createObjectStore(STORE_WORKSPACES, { keyPath: 'uid' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_SYNC_QUEUE)) {
          const queueStore = db.createObjectStore(STORE_SYNC_QUEUE, { keyPath: 'id' });
          queueStore.createIndex('by_uid', 'uid', { unique: false });
          queueStore.createIndex('by_createdAt', 'createdAt', { unique: false });
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function runIdbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function waitTx(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function saveWorkspaceOffline(ws: WorkspaceSnapshot): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  const tx = db.transaction([STORE_WORKSPACES, STORE_META], 'readwrite');
  const record: StoredWorkspaceRecord = {
    uid: ws.user.uid,
    user: ws.user,
    cards: ws.cards,
    ...(ws.studyDailyHistory ? { studyDailyHistory: ws.studyDailyHistory } : {}),
    ...(ws.studyPrefs ? { studyPrefs: ws.studyPrefs } : {}),
    updatedAt: Date.now(),
  };
  tx.objectStore(STORE_WORKSPACES).put(record);
  tx.objectStore(STORE_META).put({ key: 'activeUid', value: ws.user.uid });
  await waitTx(tx);
}

export async function loadWorkspaceOffline(uid: string): Promise<WorkspaceSnapshot | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  const tx = db.transaction(STORE_WORKSPACES, 'readonly');
  const rec = (await runIdbRequest(
    tx.objectStore(STORE_WORKSPACES).get(uid)
  )) as StoredWorkspaceRecord | undefined;
  if (!rec) return null;
  return {
    user: rec.user,
    cards: Array.isArray(rec.cards) ? rec.cards : [],
    ...(rec.studyDailyHistory && typeof rec.studyDailyHistory === 'object'
      ? { studyDailyHistory: rec.studyDailyHistory }
      : {}),
    ...(rec.studyPrefs && typeof rec.studyPrefs === 'object'
      ? { studyPrefs: rec.studyPrefs }
      : {}),
  };
}

export async function getActiveOfflineUid(): Promise<string | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  const tx = db.transaction(STORE_META, 'readonly');
  const rec = (await runIdbRequest(
    tx.objectStore(STORE_META).get('activeUid')
  )) as { key: string; value?: string | null } | undefined;
  return typeof rec?.value === 'string' && rec.value ? rec.value : null;
}

export async function setActiveOfflineUid(uid: string | null): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  const tx = db.transaction(STORE_META, 'readwrite');
  tx.objectStore(STORE_META).put({ key: 'activeUid', value: uid });
  await waitTx(tx);
}

let queueSeq = 0;

export async function enqueueSyncOperation(op: NewSyncOperation): Promise<SyncOperation> {
  const db = await openOfflineDb();
  const fullOp = {
    ...op,
    id:
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `sync_${Date.now()}_${++queueSeq}`,
    createdAt: Date.now() * 1000 + (++queueSeq % 1000),
    retryCount: 0,
  } as SyncOperation;

  if (!db) return fullOp;
  const tx = db.transaction(STORE_SYNC_QUEUE, 'readwrite');
  tx.objectStore(STORE_SYNC_QUEUE).put(fullOp);
  await waitTx(tx);
  return fullOp;
}

export async function getSyncQueue(uid: string): Promise<SyncOperation[]> {
  const db = await openOfflineDb();
  if (!db) return [];
  const tx = db.transaction(STORE_SYNC_QUEUE, 'readonly');
  const index = tx.objectStore(STORE_SYNC_QUEUE).index('by_uid');
  const items = (await runIdbRequest(index.getAll(uid))) as SyncOperation[];
  return (items || []).sort((a, b) => a.createdAt - b.createdAt);
}

export async function getSyncQueueCount(uid: string): Promise<number> {
  const db = await openOfflineDb();
  if (!db) return 0;
  const tx = db.transaction(STORE_SYNC_QUEUE, 'readonly');
  const index = tx.objectStore(STORE_SYNC_QUEUE).index('by_uid');
  return (await runIdbRequest(index.count(uid))) || 0;
}

export async function removeSyncOperation(id: string): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  const tx = db.transaction(STORE_SYNC_QUEUE, 'readwrite');
  tx.objectStore(STORE_SYNC_QUEUE).delete(id);
  await waitTx(tx);
}

export async function incrementSyncOperationRetry(id: string): Promise<number> {
  const db = await openOfflineDb();
  if (!db) return 0;
  const tx = db.transaction(STORE_SYNC_QUEUE, 'readwrite');
  const store = tx.objectStore(STORE_SYNC_QUEUE);
  const existing = (await runIdbRequest(store.get(id))) as SyncOperation | undefined;
  if (!existing) {
    await waitTx(tx);
    return 0;
  }
  const nextRetry = (existing.retryCount || 0) + 1;
  store.put({ ...existing, retryCount: nextRetry });
  await waitTx(tx);
  return nextRetry;
}

export async function rewriteTempCardIdInQueue(
  uid: string,
  tempId: string,
  realId: string
): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;
  const items = await getSyncQueue(uid);
  const toUpdate = items.filter(
    (item) =>
      (item.type === 'UPDATE_CARD' || item.type === 'DELETE_CARD') &&
      item.payload.cardId === tempId
  );
  if (!toUpdate.length) return;

  const tx = db.transaction(STORE_SYNC_QUEUE, 'readwrite');
  const store = tx.objectStore(STORE_SYNC_QUEUE);
  toUpdate.forEach((item) => {
    if (item.type === 'UPDATE_CARD' || item.type === 'DELETE_CARD') {
      store.put({
        ...item,
        payload: { ...item.payload, cardId: realId },
      });
    }
  });
  await waitTx(tx);
}
