import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type Gender,
  type Lang,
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
  fetchCurrentWorkspace,
  flushSyncQueue,
  logOutUser,
  removeUserCategory,
  updateUserGender,
  updateVocabCardSingle,
  type CardExtrasInput,
  type WorkspaceSnapshot,
} from './lib/api';
import type { CardMutableFields } from './lib/offlineDb';
import {
  addBonusNewQuota,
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
  type NewCardsPerDay,
  type UserStudyStats,
} from './lib/speechAndUtils';
import { TopBar } from './components/TopBar';
import { AuthView } from './components/AuthView';
import { OrbitalStage } from './components/OrbitalStage';
import { StudyDock } from './components/StudyDock';
import { ManageTools } from './components/ManageTools';
import { MasteredModal } from './components/MasteredModal';
import { CelebrationOverlay } from './components/CelebrationOverlay';
import { PrintArea } from './components/PrintArea';
import { OfflineSyncIndicator } from './components/PWAControls';

const POS_CATEGORY_KEY_MAP: Record<
  string,
  'catNoun' | 'catVerb' | 'catAdjective' | 'catAdverb'
> = {
  noun: 'catNoun',
  verb: 'catVerb',
  adjective: 'catAdjective',
  adverb: 'catAdverb',
};

export default function App() {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem('auria_vocab_lang');
    return saved === 'en' ? 'en' : 'fa';
  });
  const [gender, setGender] = useState<Gender>(() => {
    const saved = localStorage.getItem('auria_vocab_gender');
    return saved === 'male' ? 'male' : 'female';
  });

  const [authReady, setAuthReady] = useState(false);
  const [uid, setUid] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);

  const [cards, setCards] = useState<VocabCard[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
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
  const cardsRef = useRef<VocabCard[]>(cards);
  cardsRef.current = cards;

  const [masteredOpen, setMasteredOpen] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [addingStarter, setAddingStarter] = useState(false);

  const applyWorkspace = useCallback((ws: WorkspaceSnapshot) => {
    setUid(ws.user.uid);
    setUsername(ws.user.username);
    setGender(ws.user.gender === 'male' ? 'male' : 'female');
    setCategories(ws.user.categories);
    setCards(ws.cards);
    setActiveCategory('__all__');
    setSelectedCardId(null);
    setStudyStats(loadStudyStats(ws.user.uid));
    setBonusNewQuota(loadBonusNewQuota(ws.user.uid));
    setHeroDismissedToday(loadHeroCtaDismissedToday(ws.user.uid));
  }, []);

  // Sync HTML lang and dir attributes
  useEffect(() => {
    document.documentElement.setAttribute('lang', lang);
    document.documentElement.setAttribute('dir', lang === 'fa' ? 'rtl' : 'ltr');
    localStorage.setItem('auria_vocab_lang', lang);
  }, [lang]);

  // Persist local gender immediately
  useEffect(() => {
    localStorage.setItem('auria_vocab_gender', gender);
  }, [gender]);

  // Check active server session on mount
  useEffect(() => {
    let active = true;
    fetchCurrentWorkspace()
      .then((ws) => {
        if (!active) return;
        if (ws) {
          applyWorkspace(ws);
        }
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });
    return () => {
      active = false;
    };
  }, [applyWorkspace]);

  const handleSyncNow = useCallback(async () => {
    if (!uid) return;
    const synced = await flushSyncQueue(uid);
    if (synced) {
      setGender(synced.user.gender === 'male' ? 'male' : 'female');
      setCategories(synced.user.categories);
      setCards(synced.cards);
    }
  }, [uid]);

  // Automatically flush queued offline mutations when connection returns or app regains focus
  useEffect(() => {
    if (!uid) return;
    const onOnline = () => {
      void handleSyncNow();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void handleSyncNow();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [uid, handleSyncNow]);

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

  const handleToggleLang = useCallback(() => {
    setLang((prev) => (prev === 'fa' ? 'en' : 'fa'));
  }, []);

  const handleLogout = useCallback(async () => {
    await logOutUser();
    setUid(null);
    setUsername(null);
    setCards([]);
    setCategories([]);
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
      dismissHeroCtaToday(uid);
      setHeroDismissedToday(true);
    }
    setDueQueueRequestTick((n) => n + 1);
    document.getElementById('study-section')?.scrollIntoView({ behavior: 'smooth' });
  }, [uid]);

  const handleChangeNewCardsPerDay = useCallback((value: NewCardsPerDay) => {
    setNewCardsPerDay(value);
    saveNewCardsPerDay(value);
  }, []);

  const handleLearnMoreNew = useCallback(
    (delta = 10) => {
      if (!uid) return;
      const next = addBonusNewQuota(uid, delta);
      setBonusNewQuota(next);
    },
    [uid]
  );

  const handleOpenMastered = useCallback(() => setMasteredOpen(true), []);
  const handleCloseMastered = useCallback(() => setMasteredOpen(false), []);
  const handleCloseCelebrating = useCallback(() => setCelebrating(false), []);
  const handleRetrySync = useCallback(() => {
    void handleSyncNow();
  }, [handleSyncNow]);

  const handleSrsReview = useCallback(
    async (card: VocabCard, outcome: 'pass' | 'again') => {
      if (!uid) return;
      const wasNew = isCardNew(card);
      const patch = calculateSrsReviewUpdate(card, outcome);
      const updated = await updateVocabCardSingle(card.id, patch);
      const nextCards = cardsRef.current.map((c) =>
        c.id === updated.id ? updated : c
      );
      setCards((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
      const becameMastered = outcome === 'pass' && Boolean(patch.mastered && !card.mastered);
      setStudyStats(
        recordStudyActivity(uid, {
          isNew: wasNew,
          outcome,
          becameMastered,
          newCardsPerDay,
        })
      );
      if (becameMastered && nextCards.filter((c) => !c.mastered).length === 0) {
        setCelebrating(true);
      }
    },
    [uid, newCardsPerDay]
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
      const updated = await updateVocabCardSingle(card.id, patch);
      const nextCards = cardsRef.current.map((c) =>
        c.id === updated.id ? updated : c
      );
      setCards((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
      setStudyStats(
        recordStudyActivity(uid, {
          isNew: wasNew,
          outcome: 'known',
          becameMastered: !card.mastered,
          newCardsPerDay,
        })
      );
      if (nextCards.filter((c) => !c.mastered).length === 0) {
        setCelebrating(true);
      }
    },
    [uid, newCardsPerDay]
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

  const handleBulkAdd = useCallback(
    async (
      items: Array<{ word: string; meaning: string; category: string | null }>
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

  const handleExportPdf = useCallback(() => {
    window.print();
  }, []);

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/15 border-t-[#facc15]" />
      </div>
    );
  }

  return (
    <div className="min-h-screen overflow-x-clip bg-black text-[#f5f4f0]">
      <TopBar
        lang={lang}
        onToggleLang={handleToggleLang}
        currentUser={username}
        onLogout={handleLogout}
      />

      {!uid ? (
        <AuthView
          lang={lang}
          gender={gender}
          onChangeGender={handleChangeGender}
          onAuthenticated={applyWorkspace}
        />
      ) : (
        <main className="pb-[env(safe-area-inset-bottom)]">
          <OrbitalStage
            lang={lang}
            onToggleLang={handleToggleLang}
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
            cards={cards}
            categories={categories}
            activeCategory={activeCategory}
            onSelectCategory={handleSelectCategory}
            onAddCategory={handleAddCategory}
            onRemoveCategory={handleRemoveCategory}
            selectedCardId={selectedCardId}
            onSelectCardId={setSelectedCardId}
            onSrsReview={handleSrsReview}
            onAlreadyKnow={handleAlreadyKnow}
            studyStats={studyStats}
            newCardsPerDay={newCardsPerDay}
            onChangeNewCardsPerDay={handleChangeNewCardsPerDay}
            bonusNewQuota={bonusNewQuota}
            onLearnMoreNew={handleLearnMoreNew}
            dueQueueRequestTick={dueQueueRequestTick}
            focusRequest={focusRequest}
          />

          <ManageTools
            uid={uid}
            lang={lang}
            cards={cards}
            categories={categories}
            activeCategory={activeCategory}
            onAddCard={handleAddCard}
            onBulkAdd={handleBulkAdd}
            onUpdateCard={handleUpdateCard}
            onBulkEnrich={handleBulkEnrich}
            onDeleteCard={handleDeleteCard}
            onAutoCategorize={handleAutoCategorize}
            onExportPdf={handleExportPdf}
            onFocusCard={handleFocusCardInDeck}
          />

          <MasteredModal
            open={masteredOpen}
            lang={lang}
            masteredCards={masteredCards}
            onClose={handleCloseMastered}
            onUnmaster={handleUnmaster}
          />

          <CelebrationOverlay
            visible={celebrating}
            lang={lang}
            onDone={handleCloseCelebrating}
          />
        </main>
      )}

      <PrintArea lang={lang} username={username} cards={cards} />
      <OfflineSyncIndicator lang={lang} onRetrySync={handleRetrySync} />
    </div>
  );
}
