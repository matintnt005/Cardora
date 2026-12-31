import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type Gender,
  type Lang,
  type Theme,
  type VocabCard,
} from './types/vocab';
import { STARTER_WORDS, formatCategoryName, translations } from './lib/i18n';
import {
  addUserCategories,
  addUserCategory,
  addVocabCardSingle,
  bulkAddVocabCards,
  bulkEnrichVocabCards,
  deleteVocabCardSingle,
  fetchCurrentWorkspaceWithMeta,
  flushSyncQueue,
  loadCachedWorkspaceInstant,
  logOutUser,
  mergeStudyStats,
  removeUserCategory,
  updateUserGender,
  updateVocabCardSingle,
  type CardExtrasInput,
  type WorkspaceSnapshot,
} from './lib/api';
import type { CardMutableFields } from './lib/offlineDb';
import { exportCardsAsPdf } from './lib/exportUtils';
import {
  loadCategoryOrder,
  sanitizeCategoryOrder,
  saveCategoryOrder,
  sortCategoriesByOrder,
} from './lib/categoryOrder';
import {
  addBonusNewQuota,
  applyStudyPrefsToLocalStorage,
  buildStudyStatsFromHistory,
  calculateSrsReviewUpdate,
  dismissHeroCtaToday,
  isCardNew,
  isCardScheduledDue,
  loadBonusNewQuota,
  loadHeroCtaDismissedToday,
  loadNewCardsPerDay,
  loadStudyStats,
  recordStudyActivity,
  saveNewCardsPerDay,
  toLocalDateKey,
  type NewCardsPerDay,
  type UserStudyStats,
} from './lib/speechAndUtils';
import { TopBar } from './components/TopBar';
import { OrbitalStage } from './components/OrbitalStage';
import { StudyDock } from './components/StudyDock';
import { PrintArea } from './components/PrintArea';
import { OfflineSyncIndicator } from './components/PWAControls';
import { SectionErrorBoundary } from './components/SectionErrorBoundary';

const AuthView = lazy(() =>
  import('./components/AuthView').then((m) => ({ default: m.AuthView }))
);
const ManageTools = lazy(() =>
  import('./components/ManageTools').then((m) => ({ default: m.ManageTools }))
);
const MasteredModal = lazy(() =>
  import('./components/MasteredModal').then((m) => ({ default: m.MasteredModal }))
);
const CelebrationOverlay = lazy(() =>
  import('./components/CelebrationOverlay').then((m) => ({
    default: m.CelebrationOverlay,
  }))
);
const AccountSecurityModal = lazy(() =>
  import('./components/AccountSecurityModal').then((m) => ({
    default: m.AccountSecurityModal,
  }))
);
const ReorderCategoriesModal = lazy(() =>
  import('./components/ReorderCategoriesModal').then((m) => ({
    default: m.ReorderCategoriesModal,
  }))
);

const POS_CATEGORY_KEY_MAP: Record<
  string,
  'catNoun' | 'catVerb' | 'catAdjective' | 'catAdverb'
> = {
  noun: 'catNoun',
  verb: 'catVerb',
  adjective: 'catAdjective',
  adverb: 'catAdverb',
};

function isValidNewCardsOption(val: unknown): val is NewCardsPerDay {
  return val === 5 || val === 10 || val === 15 || val === 20 || val === 30;
}

function BootSkeleton() {
  return (
    <div
      className="min-h-screen overflow-x-clip bg-[#F7F4EE] text-[#1A1715] dark:bg-black dark:text-[#f5f4f0]"
      aria-busy="true"
      aria-label="Loading Cardora"
    >
      {/* Floating Pill TopBar Silhouette */}
      <div className="fixed inset-x-0 top-0 z-50 px-3 pt-[calc(0.75rem+env(safe-area-inset-top))] sm:px-6">
        <div className="liquid-glass mx-auto flex h-[54px] max-w-5xl items-center justify-between rounded-full bg-[#FFFDF9]/85 dark:bg-[#090c14]/75 px-4 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="skeleton-shimmer h-7 w-7 rounded-full border border-[#B45309]/20 dark:border-[#fde047]/15" />
            <div className="skeleton-shimmer h-3.5 w-24 rounded-full" />
          </div>
          <div className="flex items-center gap-2">
            <div className="skeleton-shimmer h-7 w-14 rounded-full" />
            <div className="skeleton-shimmer hidden h-7 w-20 rounded-full sm:block" />
          </div>
        </div>
      </div>

      {/* Hero Vista Silhouette with subtle warm gold ambient pulse */}
      <div className="relative flex h-[62vh] min-h-[420px] w-full flex-col items-center justify-center overflow-hidden bg-[#F7F4EE] dark:bg-black px-6 pt-20">
        <div
          aria-hidden="true"
          className="skeleton-gold-pulse pointer-events-none absolute top-1/2 left-1/2 h-[320px] w-[320px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#D97706]/10 dark:bg-[#fde047]/10 blur-[90px]"
        />
        <div className="skeleton-shimmer mb-4 h-3 w-28 rounded-full" />
        <div className="skeleton-shimmer mb-3 h-10 w-64 rounded-2xl sm:h-12 sm:w-80" />
        <div className="skeleton-shimmer mb-7 h-4 w-48 rounded-full sm:w-64" />
        <div className="flex items-center gap-3">
          <div className="skeleton-shimmer h-10 w-36 rounded-full border border-[#B45309]/25 dark:border-[#fde047]/20" />
          <div className="skeleton-shimmer h-10 w-28 rounded-full" />
        </div>
      </div>

      {/* Study Card Dock Silhouette */}
      <div className="mx-auto max-w-4xl px-4 pb-16 sm:px-6">
        <div className="liquid-glass mx-auto rounded-3xl bg-[#FFFDF9]/90 dark:bg-[#070910]/85 p-5 sm:p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="skeleton-shimmer h-8 w-44 rounded-xl" />
            <div className="skeleton-shimmer h-8 w-32 rounded-xl" />
          </div>
          <div className="skeleton-shimmer mx-auto h-52 w-full max-w-xl rounded-3xl border border-[#1A1715]/[0.08] dark:border-white/[0.06]" />
        </div>
      </div>
    </div>
  );
}

function SectionSuspenseFallback() {
  return (
    <div className="mx-auto my-8 max-w-4xl px-4 sm:px-6">
      <div className="liquid-glass rounded-3xl bg-[#FFFDF9]/90 dark:bg-[#070910]/85 p-6">
        <div className="skeleton-shimmer mb-4 h-5 w-40 rounded-lg" />
        <div className="skeleton-shimmer h-28 w-full rounded-2xl" />
      </div>
    </div>
  );
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem('cardora_theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem('auria_vocab_lang');
    return saved === 'en' ? 'en' : 'fa';
  });
  const [gender, setGender] = useState<Gender>(() => {
    const saved = localStorage.getItem('auria_vocab_gender');
    return saved === 'male' ? 'male' : 'female';
  });
  const [voiceGender, setVoiceGender] = useState<'female' | 'male'>(() => {
    const saved = localStorage.getItem('cardio_audio_gender');
    return saved === 'male' ? 'male' : 'female';
  });

  const [authReady, setAuthReady] = useState(false);
  const [uid, setUid] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [hasRecoveryKey, setHasRecoveryKey] = useState<boolean>(true);
  const [securityOpen, setSecurityOpen] = useState(false);

  const [cards, setCards] = useState<VocabCard[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [categoryOrder, setCategoryOrder] = useState<string[]>([]);
  const [reorderOpen, setReorderOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string>('__all__');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [studyStats, setStudyStats] = useState<UserStudyStats>(() =>
    loadStudyStats(null)
  );
  const [newCardsPerDay, setNewCardsPerDay] = useState<NewCardsPerDay>(() =>
    loadNewCardsPerDay()
  );
  const [bonusNewQuota, setBonusNewQuota] = useState<number>(0);
  const [heroDismissedToday, setHeroDismissedToday] = useState<boolean>(false);
  const [dueQueueRequestTick, setDueQueueRequestTick] = useState(0);
  const [focusRequest, setFocusRequest] = useState<{
    cardId: string;
    tick: number;
  } | null>(null);
  const [editCardRequest, setEditCardRequest] = useState<{
    cardId: string;
    tick: number;
  } | null>(null);
  const cardsRef = useRef<VocabCard[]>(cards);
  cardsRef.current = cards;
  const needsOnlineRefreshRef = useRef(false);

  const [masteredOpen, setMasteredOpen] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [addingStarter, setAddingStarter] = useState(false);

  const applyWorkspace = useCallback(
    (ws: WorkspaceSnapshot, options?: { preserveSelection?: boolean }) => {
      const targetUid = ws.user.uid;
      setUid(targetUid);
      setUsername(ws.user.username);
      setUserEmail(ws.user.email ?? null);
      setHasRecoveryKey(Boolean(ws.user.hasRecoveryKey));
      setGender(ws.user.gender === 'male' ? 'male' : 'female');
      setCategories(ws.user.categories);
      setCards(ws.cards);
      if (!options?.preserveSelection) {
        setActiveCategory('__all__');
        setSelectedCardId(null);
      }

      if (ws.studyPrefs) {
        applyStudyPrefsToLocalStorage(targetUid, ws.studyPrefs);
      }

      if (Array.isArray(ws.studyPrefs?.categoryOrder)) {
        const cleanOrder = sanitizeCategoryOrder(ws.studyPrefs.categoryOrder);
        setCategoryOrder(cleanOrder);
      } else {
        setCategoryOrder(loadCategoryOrder(targetUid));
      }

      const todayKey = toLocalDateKey();
      const nextStats =
        ws.studyDailyHistory && Object.keys(ws.studyDailyHistory).length > 0
          ? buildStudyStatsFromHistory(ws.studyDailyHistory, todayKey)
          : loadStudyStats(targetUid);
      setStudyStats(nextStats);

      if (ws.studyPrefs && isValidNewCardsOption(ws.studyPrefs.newCardsPerDay)) {
        setNewCardsPerDay(ws.studyPrefs.newCardsPerDay);
      } else {
        setNewCardsPerDay(loadNewCardsPerDay());
      }

      if (
        ws.studyPrefs?.bonusNewDate === todayKey &&
        typeof ws.studyPrefs.bonusNewQuota === 'number' &&
        Number.isFinite(ws.studyPrefs.bonusNewQuota)
      ) {
        setBonusNewQuota(
          Math.max(loadBonusNewQuota(targetUid), Math.floor(ws.studyPrefs.bonusNewQuota))
        );
      } else {
        setBonusNewQuota(loadBonusNewQuota(targetUid));
      }

      setHeroDismissedToday(
        ws.studyPrefs?.heroDismissedDate === todayKey ||
          loadHeroCtaDismissedToday(targetUid)
      );
    },
    []
  );

  // Sync theme attribute, dark class, localStorage, and iOS/PWA theme-color meta tag
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('cardora_theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'light' ? '#F7F4EE' : '#000000');
    }
  }, [theme]);

  // Sync HTML lang and dir attributes
  useEffect(() => {
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.setAttribute('dir', lang === 'fa' ? 'rtl' : 'ltr');
    localStorage.setItem('auria_vocab_lang', lang);
  }, [lang]);

  // Persist local voice gender preference immediately
  useEffect(() => {
    localStorage.setItem('cardio_audio_gender', voiceGender);
  }, [voiceGender]);

  // Persist local gender immediately
  useEffect(() => {
    localStorage.setItem('auria_vocab_gender', gender);
  }, [gender]);

  // Instant offline-first boot: hydrate IndexedDB cache immediately, then validate/reconcile /api/me silently
  useEffect(() => {
    let active = true;
    let hydratedFromCache = false;

    const clearWorkspaceToSignedOut = () => {
      setUid(null);
      setUsername(null);
      setUserEmail(null);
      setHasRecoveryKey(true);
      setSecurityOpen(false);
      setCards([]);
      setCategories([]);
      setCategoryOrder([]);
      setReorderOpen(false);
      setSelectedCardId(null);
      setActiveCategory('__all__');
      setMasteredOpen(false);
      setStudyStats(loadStudyStats(null));
      setBonusNewQuota(0);
      setHeroDismissedToday(false);
    };

    const boot = async () => {
      try {
        const cached = await loadCachedWorkspaceInstant();
        if (!active) return;
        if (cached) {
          hydratedFromCache = true;
          applyWorkspace(cached);
          setAuthReady(true);
        }
      } catch {
        // Proceed to network session check
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        needsOnlineRefreshRef.current = true;
        setAuthReady(true);
        return;
      }

      const { workspace, authExpired } = await fetchCurrentWorkspaceWithMeta();
      if (!active) return;

      if (authExpired) {
        needsOnlineRefreshRef.current = false;
        clearWorkspaceToSignedOut();
      } else if (workspace) {
        needsOnlineRefreshRef.current = false;
        applyWorkspace(workspace, { preserveSelection: hydratedFromCache });
      }
      setAuthReady(true);
    };

    void boot();
    return () => {
      active = false;
    };
  }, [applyWorkspace]);

  const handleSyncNow = useCallback(async () => {
    if (!uid) return;
    const synced = await flushSyncQueue(uid);
    if (synced) {
      applyWorkspace(synced, { preserveSelection: true });
    }
  }, [uid, applyWorkspace]);

  // Automatically flush queued offline mutations and refresh after offline boot when connection returns
  useEffect(() => {
    const reconcileOnReconnect = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (uid) {
        await handleSyncNow();
      }
      if (needsOnlineRefreshRef.current) {
        const { workspace, authExpired } = await fetchCurrentWorkspaceWithMeta();
        if (authExpired) {
          needsOnlineRefreshRef.current = false;
          setUid(null);
          setUsername(null);
          setUserEmail(null);
          setHasRecoveryKey(true);
          setSecurityOpen(false);
          setCards([]);
          setCategories([]);
          setCategoryOrder([]);
          setReorderOpen(false);
          setSelectedCardId(null);
          setActiveCategory('__all__');
          setMasteredOpen(false);
          setStudyStats(loadStudyStats(null));
          setBonusNewQuota(0);
          setHeroDismissedToday(false);
        } else if (workspace) {
          needsOnlineRefreshRef.current = false;
          applyWorkspace(workspace, { preserveSelection: Boolean(uid) });
        }
      }
    };

    const onOnline = () => {
      void reconcileOnReconnect();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void reconcileOnReconnect();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [uid, handleSyncNow, applyWorkspace]);

  // Reset activeCategory if a category gets deleted
  useEffect(() => {
    if (
      activeCategory !== '__all__' &&
      activeCategory !== '__nocat__' &&
      !categories.includes(activeCategory)
    ) {
      setActiveCategory('__all__');
    }
  }, [categories, activeCategory]);

  const orderedCategories = useMemo(
    () => sortCategoriesByOrder(categories, categoryOrder),
    [categories, categoryOrder]
  );

  // Active cards filtered by activeCategory (for OrbitalStage particles)
  const filteredActiveCards = useMemo(() => {
    return cards.filter((c) => {
      if (c.mastered) return false;
      if (activeCategory === '__all__') return true;
      if (activeCategory === '__nocat__') return !c.category;
      return c.category === activeCategory;
    });
  }, [cards, activeCategory]);

  const masteredCards = useMemo(
    () => cards.filter((c) => c.mastered),
    [cards]
  );
  const masteredCount = masteredCards.length;
  const scheduledDueCount = useMemo(
    () => cards.filter((c) => isCardScheduledDue(c)).length,
    [cards]
  );
  const backlogNewCount = useMemo(
    () => cards.filter((c) => isCardNew(c)).length,
    [cards]
  );
  const remainingNewQuota = Math.max(
    0,
    newCardsPerDay + bonusNewQuota - studyStats.newStudiedToday
  );
  const remainingNewTodayCount = Math.min(remainingNewQuota, backlogNewCount);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const handleToggleLang = useCallback(() => {
    setLang((prev) => (prev === 'fa' ? 'en' : 'fa'));
  }, []);

  const handleLogout = useCallback(async () => {
    await logOutUser();
    setUid(null);
    setUsername(null);
    setUserEmail(null);
    setHasRecoveryKey(true);
    setSecurityOpen(false);
    setCards([]);
    setCategories([]);
    setCategoryOrder([]);
    setReorderOpen(false);
    setSelectedCardId(null);
    setActiveCategory('__all__');
    setMasteredOpen(false);
    setStudyStats(loadStudyStats(null));
    setBonusNewQuota(0);
    setHeroDismissedToday(false);
  }, []);

  const handleChangeGender = useCallback(
    (next: Gender) => {
      setGender(next);
      if (uid) {
        updateUserGender(next).catch(() => {
          // Local state already updated
        });
      }
    },
    [uid]
  );

  const handleSelectCategory = useCallback((cat: string) => {
    setActiveCategory(cat);
    setSelectedCardId(null);
  }, []);

  const handleFocusCardInDeck = useCallback(
    (cardId: string) => {
      const target = cardsRef.current.find((c) => c.id === cardId);
      if (
        target &&
        activeCategory !== '__all__' &&
        ((activeCategory === '__nocat__' && target.category) ||
          (activeCategory !== '__nocat__' && target.category !== activeCategory))
      ) {
        setActiveCategory('__all__');
      }
      setSelectedCardId(cardId);
      setFocusRequest((prev) => ({
        cardId,
        tick: (prev?.tick ?? 0) + 1,
      }));
    },
    [activeCategory]
  );

  const handleStartDueReview = useCallback(() => {
    if (uid) {
      const todayKey = toLocalDateKey();
      dismissHeroCtaToday(uid);
      setHeroDismissedToday(true);
      void mergeStudyStats({ prefs: { heroDismissedDate: todayKey } });
    }
    setDueQueueRequestTick((n) => n + 1);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const el =
          document.getElementById('flashcard-stage') ||
          document.getElementById('study-section');
        if (el) {
          const y = Math.max(0, el.getBoundingClientRect().top + window.scrollY - 96);
          window.scrollTo({ top: y, behavior: 'smooth' });
        }
      });
    });
  }, [uid]);

  const handleChangeNewCardsPerDay = useCallback(
    (value: NewCardsPerDay) => {
      setNewCardsPerDay(value);
      saveNewCardsPerDay(value);
      if (uid) {
        void mergeStudyStats({ prefs: { newCardsPerDay: value } });
      }
    },
    [uid]
  );

  const handleLearnMoreNew = useCallback(
    (delta = 10) => {
      if (!uid) return;
      const todayKey = toLocalDateKey();
      const next = addBonusNewQuota(uid, delta);
      setBonusNewQuota(next);
      void mergeStudyStats({
        prefs: { bonusNewDate: todayKey, bonusNewQuota: next },
      });
    },
    [uid]
  );

  const handleReorderCategories = useCallback(
    (nextOrder: string[]) => {
      const cleaned = sanitizeCategoryOrder(nextOrder);
      setCategoryOrder(cleaned);
      if (uid) {
        saveCategoryOrder(uid, cleaned);
        void mergeStudyStats({ prefs: { categoryOrder: cleaned } });
      }
    },
    [uid]
  );

  const handleResetCategoryOrderAZ = useCallback(() => {
    setCategoryOrder([]);
    if (uid) {
      saveCategoryOrder(uid, []);
      void mergeStudyStats({ prefs: { categoryOrder: [] } });
    }
  }, [uid]);

  const handleOpenReorder = useCallback(() => setReorderOpen(true), []);
  const handleCloseReorder = useCallback(() => setReorderOpen(false), []);

  const handleOpenMastered = useCallback(() => setMasteredOpen(true), []);
  const handleCloseMastered = useCallback(() => setMasteredOpen(false), []);
  const handleCloseCelebrating = useCallback(() => setCelebrating(false), []);
  const handleRetrySync = useCallback(() => {
    void handleSyncNow();
  }, [handleSyncNow]);

  const syncTodayStatsInBackground = useCallback((stats: UserStudyStats) => {
    const todayKey = stats.date;
    const rec = stats.dailyHistory[todayKey];
    if (!rec) return;
    void mergeStudyStats({
      days: [
        {
          dateKey: todayKey,
          reviewed: rec.reviewed,
          scheduled: rec.scheduled,
          newWords: rec.newWords,
          extraNew: rec.extraNew,
          goalAtTime: rec.goalAtTime,
          mastered: rec.mastered,
          wordIds: rec.wordIds || [],
          updatedAt: rec.updatedAt || Date.now(),
        },
      ],
    });
  }, []);

  const handleSrsReview = useCallback(
    async (card: VocabCard, outcome: 'pass' | 'again') => {
      if (!uid) return;
      const wasNew = isCardNew(card);
      const patch = calculateSrsReviewUpdate(card, outcome);
      const becameMastered = outcome === 'pass' && Boolean(patch.mastered && !card.mastered);

      // Optimistic 0ms update for instant card transition
      const optimisticCard: VocabCard = { ...card, ...patch };
      const optimisticList = cardsRef.current.map((c) =>
        c.id === card.id ? optimisticCard : c
      );
      setCards((prev) =>
        prev.map((c) => (c.id === card.id ? { ...c, ...patch } : c))
      );
      const nextStats = recordStudyActivity(uid, {
        isNew: wasNew,
        outcome,
        becameMastered,
        newCardsPerDay,
        cardId: card.id,
      });
      setStudyStats(nextStats);
      if (becameMastered && optimisticList.filter((c) => !c.mastered).length === 0) {
        setCelebrating(true);
      }

      syncTodayStatsInBackground(nextStats);

      // Persist in background; reconcile server card if returned newer
      updateVocabCardSingle(card.id, patch)
        .then((updated) => {
          setCards((prev) =>
            prev.map((c) =>
              c.id === updated.id && (updated.updatedAt ?? 0) >= (c.updatedAt ?? 0)
                ? updated
                : c
            )
          );
        })
        .catch(() => {
          // Offline queue already handled inside updateVocabCardSingle for network failures
        });
    },
    [uid, newCardsPerDay, syncTodayStatsInBackground]
  );

  const handleAlreadyKnow = useCallback(
    async (card: VocabCard) => {
      if (!uid) return;
      const wasNew = isCardNew(card);
      const now = Date.now();
      const patch: CardMutableFields = {
        mastered: true,
        reviewCount: 5,
        intervalDays: 30,
        nextReviewAt: now + 30 * 24 * 60 * 60 * 1000,
        lastReviewedAt: now,
        updatedAt: now,
      };

      // Optimistic 0ms update for instant card transition
      const optimisticList = cardsRef.current.map((c) =>
        c.id === card.id ? { ...c, ...patch } : c
      );
      setCards((prev) =>
        prev.map((c) => (c.id === card.id ? { ...c, ...patch } : c))
      );
      const nextStats = recordStudyActivity(uid, {
        isNew: wasNew,
        outcome: 'known',
        becameMastered: !card.mastered,
        newCardsPerDay,
        cardId: card.id,
      });
      setStudyStats(nextStats);
      if (optimisticList.filter((c) => !c.mastered).length === 0) {
        setCelebrating(true);
      }

      syncTodayStatsInBackground(nextStats);

      updateVocabCardSingle(card.id, patch)
        .then((updated) => {
          setCards((prev) =>
            prev.map((c) =>
              c.id === updated.id && (updated.updatedAt ?? 0) >= (c.updatedAt ?? 0)
                ? updated
                : c
            )
          );
        })
        .catch(() => {
          // Offline queue already handled inside updateVocabCardSingle for network failures
        });
    },
    [uid, newCardsPerDay, syncTodayStatsInBackground]
  );

  const handleOrbitMarkReviewed = useCallback(
    async (card: VocabCard) => {
      await handleSrsReview(card, 'pass');
    },
    [handleSrsReview]
  );

  const handleAddCategory = useCallback(
    async (name: string) => {
      if (!uid) return;
      const nextCats = await addUserCategory(name);
      setCategories(nextCats);
      setActiveCategory(name);
      setSelectedCardId(null);
    },
    [uid]
  );

  const handleRemoveCategory = useCallback(
    async (name: string) => {
      if (!uid) return;
      if (activeCategory === name) {
        setActiveCategory('__all__');
      }
      const ws = await removeUserCategory(name);
      setCategories(ws.user.categories);
      setCards(ws.cards);
    },
    [uid, activeCategory]
  );

  const handleAddCard = useCallback(
    async (
      word: string,
      meaning: string,
      category: string | null,
      extras?: CardExtrasInput
    ) => {
      if (!uid) return;
      const created = await addVocabCardSingle(word, meaning, category, extras);
      setCards((prev) =>
        prev.some((c) => c.id === created.id) ? prev : [...prev, created]
      );
    },
    [uid]
  );

  const handleAddCategories = useCallback(
    async (names: string[]): Promise<string[]> => {
      if (!uid || !names.length) return categories;
      const cleanNames = Array.from(
        new Set(names.map((n) => n.trim().slice(0, 60)).filter(Boolean))
      );
      if (!cleanNames.length) return categories;
      const nextCats = await addUserCategories(cleanNames);
      setCategories(nextCats);
      return nextCats;
    },
    [uid, categories]
  );

  const handleBulkAdd = useCallback(
    async (
      items: Array<
        { word: string; meaning: string; category: string | null } & CardExtrasInput
      >
    ) => {
      if (!uid) return;
      const nextCards = await bulkAddVocabCards(items);
      setCards(nextCards);
    },
    [uid]
  );

  const handleAddStarterPack = useCallback(async () => {
    if (!uid) return;
    setAddingStarter(true);
    try {
      const starter = STARTER_WORDS[lang];
      const uniqueCats = Array.from(new Set(starter.map((s) => s.category)));
      const nextCats = await addUserCategories(uniqueCats);
      setCategories(nextCats);
      const nextCards = await bulkAddVocabCards(starter);
      setCards(nextCards);
    } finally {
      setAddingStarter(false);
    }
  }, [uid, lang]);

  const handleUpdateCard = useCallback(
    async (cardId: string, patch: CardMutableFields) => {
      if (!uid) return;
      const updated = await updateVocabCardSingle(cardId, patch);
      setCards((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
    },
    [uid]
  );

  const handleBulkEnrich = useCallback(
    async (items: Array<{ cardId: string; patch: CardMutableFields }>) => {
      if (!uid || !items.length) return;
      const updatedList = await bulkEnrichVocabCards(items);
      if (!updatedList.length) return;
      const byId = new Map(updatedList.map((c) => [c.id, c]));
      setCards((prev) => prev.map((c) => byId.get(c.id) || c));
    },
    [uid]
  );

  const handleDeleteCard = useCallback(
    async (cardId: string) => {
      if (!uid) return;
      const deletedId = await deleteVocabCardSingle(cardId);
      setCards((prev) => prev.filter((c) => c.id !== deletedId));
    },
    [uid]
  );

  const handleUnmaster = useCallback(
    async (cardId: string) => {
      if (!uid) return;
      const updated = await updateVocabCardSingle(cardId, {
        mastered: false,
        reviewCount: 0,
        intervalDays: 0,
        nextReviewAt: null,
      });
      setCards((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
    },
    [uid]
  );

  const handleAutoCategorize = useCallback(
    async (onProgress: (done: number, total: number) => void) => {
      if (!uid) return { done: 0, none: true };
      const t = translations[lang];
      const targets = cards.filter((c) => !c.mastered && !c.category);
      if (!targets.length) return { done: 0, none: true };

      const newCatNames = new Set<string>();
      let done = 0;

      for (const c of targets) {
        onProgress(done, targets.length);
        let catKey:
          | 'catNoun'
          | 'catVerb'
          | 'catAdjective'
          | 'catAdverb'
          | 'catIdiom'
          | 'catMisc' = 'catMisc';

        if (c.word.trim().includes(' ')) {
          catKey = 'catIdiom';
        } else {
          try {
            const res = await fetch(
              'https://api.dictionaryapi.dev/api/v2/entries/en/' +
                encodeURIComponent(c.word.trim())
            );
            if (res.ok) {
              const data = await res.json();
              const pos = data?.[0]?.meanings?.[0]?.partOfSpeech as
                | string
                | undefined;
              if (pos && POS_CATEGORY_KEY_MAP[pos]) {
                catKey = POS_CATEGORY_KEY_MAP[pos];
              }
            }
          } catch {
            // Keep as misc on network error
          }
        }

        const preferred = t[catKey];
        const existingMatch = categories.find(
          (existing) => formatCategoryName(existing, lang) === preferred
        );
        const catName = existingMatch || preferred;
        newCatNames.add(catName);
        try {
          const updated = await updateVocabCardSingle(c.id, { category: catName });
          setCards((prev) =>
            prev.map((card) => (card.id === updated.id ? updated : card))
          );
        } catch {
          // Continue with remaining cards
        }
        done++;
        onProgress(done, targets.length);
        await new Promise((r) => setTimeout(r, 300));
      }

      if (newCatNames.size) {
        try {
          const nextCats = await addUserCategories(Array.from(newCatNames));
          setCategories(nextCats);
        } catch {
          // Non-critical
        }
      }

      return { done, none: false };
    },
    [uid, cards, categories, lang]
  );

  const handleRequestEditCard = useCallback((card: VocabCard) => {
    setEditCardRequest((prev) => ({
      cardId: card.id,
      tick: (prev?.tick ?? 0) + 1,
    }));
  }, []);

  const handleExportPdf = useCallback(
    async (
      filteredCards: VocabCard[],
      filterSummary?: string,
      onProgress?: (current: number, total: number) => void
    ) => {
      const targetCards = filteredCards.length > 0 ? filteredCards : cards;
      await exportCardsAsPdf(targetCards, {
        lang,
        username,
        filterSummary,
        onProgress,
      });
    },
    [cards, lang, username]
  );

  if (!authReady) {
    return <BootSkeleton />;
  }

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F7F4EE] text-[#1A1715] dark:bg-black dark:text-[#f5f4f0] transition-colors duration-300">
      <TopBar
        theme={theme}
        onToggleTheme={handleToggleTheme}
        lang={lang}
        onToggleLang={handleToggleLang}
        currentUser={username}
        hasRecoveryKey={hasRecoveryKey}
        onOpenSecurity={() => setSecurityOpen(true)}
        onLogout={handleLogout}
      />

      {!uid ? (
        <Suspense fallback={<BootSkeleton />}>
          <AuthView
            lang={lang}
            gender={gender}
            onChangeGender={handleChangeGender}
            onAuthenticated={applyWorkspace}
          />
        </Suspense>
      ) : (
        <main className="pb-[env(safe-area-inset-bottom)]">
          <OrbitalStage
            lang={lang}
            voiceGender={voiceGender}
            username={username || ''}
            activeCards={filteredActiveCards}
            masteredCards={masteredCards}
            masteredCount={masteredCount}
            scheduledDueCount={scheduledDueCount}
            remainingNewTodayCount={remainingNewTodayCount}
            heroDismissedToday={heroDismissedToday}
            selectedCardId={selectedCardId}
            onSelectCard={handleFocusCardInDeck}
            onMarkReviewed={handleOrbitMarkReviewed}
            onUnmaster={handleUnmaster}
            onOpenMastered={handleOpenMastered}
            onStartDueReview={handleStartDueReview}
            onAddStarterPack={handleAddStarterPack}
            addingStarter={addingStarter}
          />

          <StudyDock
            lang={lang}
            voiceGender={voiceGender}
            onChangeVoiceGender={setVoiceGender}
            hasCustomCategoryOrder={categoryOrder.length > 0}
            cards={cards}
            categories={orderedCategories}
            activeCategory={activeCategory}
            onSelectCategory={handleSelectCategory}
            onAddCategory={handleAddCategory}
            onRemoveCategory={handleRemoveCategory}
            onOpenReorderCategories={handleOpenReorder}
            selectedCardId={selectedCardId}
            onSelectCardId={setSelectedCardId}
            onSrsReview={handleSrsReview}
            onAlreadyKnow={handleAlreadyKnow}
            onEditCard={handleRequestEditCard}
            onUpdateCard={handleUpdateCard}
            studyStats={studyStats}
            newCardsPerDay={newCardsPerDay}
            onChangeNewCardsPerDay={handleChangeNewCardsPerDay}
            bonusNewQuota={bonusNewQuota}
            onLearnMoreNew={handleLearnMoreNew}
            dueQueueRequestTick={dueQueueRequestTick}
            focusRequest={focusRequest}
          />

          <SectionErrorBoundary lang={lang}>
            <Suspense fallback={<SectionSuspenseFallback />}>
              <ManageTools
                uid={uid}
                lang={lang}
                voiceGender={voiceGender}
                cards={cards}
                categories={orderedCategories}
                activeCategory={activeCategory}
                onAddCard={handleAddCard}
                onAddCategories={handleAddCategories}
                onBulkAdd={handleBulkAdd}
                onUpdateCard={handleUpdateCard}
                onBulkEnrich={handleBulkEnrich}
                onDeleteCard={handleDeleteCard}
                onAutoCategorize={handleAutoCategorize}
                onExportPdf={handleExportPdf}
                onFocusCard={handleFocusCardInDeck}
                onOpenReorderCategories={handleOpenReorder}
                editCardRequest={editCardRequest}
              />
            </Suspense>
          </SectionErrorBoundary>

          {masteredOpen && (
            <SectionErrorBoundary lang={lang} variant="modal" onDismiss={handleCloseMastered}>
              <Suspense fallback={null}>
                <MasteredModal
                  open={masteredOpen}
                  lang={lang}
                  masteredCards={masteredCards}
                  onClose={handleCloseMastered}
                  onUnmaster={handleUnmaster}
                />
              </Suspense>
            </SectionErrorBoundary>
          )}

          {celebrating && (
            <Suspense fallback={null}>
              <CelebrationOverlay
                visible={celebrating}
                lang={lang}
                onDone={handleCloseCelebrating}
              />
            </Suspense>
          )}

          {securityOpen && (
            <SectionErrorBoundary
              lang={lang}
              variant="modal"
              onDismiss={() => setSecurityOpen(false)}
            >
              <Suspense fallback={null}>
                <AccountSecurityModal
                  open={securityOpen}
                  onClose={() => setSecurityOpen(false)}
                  lang={lang}
                  username={username || ''}
                  email={userEmail}
                  hasRecoveryKey={hasRecoveryKey}
                  onEmailUpdated={(nextEmail) => setUserEmail(nextEmail)}
                  onRecoveryKeyGenerated={() => setHasRecoveryKey(true)}
                />
              </Suspense>
            </SectionErrorBoundary>
          )}

          {reorderOpen && (
            <SectionErrorBoundary
              lang={lang}
              variant="modal"
              onDismiss={handleCloseReorder}
            >
              <Suspense fallback={null}>
                <ReorderCategoriesModal
                  open={reorderOpen}
                  lang={lang}
                  categories={orderedCategories}
                  cards={cards}
                  onClose={handleCloseReorder}
                  onReorder={handleReorderCategories}
                  onResetAZ={handleResetCategoryOrderAZ}
                />
              </Suspense>
            </SectionErrorBoundary>
          )}
        </main>
      )}

      <PrintArea lang={lang} username={username} cards={cards} />
      <OfflineSyncIndicator lang={lang} onRetrySync={handleRetrySync} />
    </div>
  );
}
