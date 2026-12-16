import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MASTERY_THRESHOLD,
  type Gender,
  type Lang,
  type VocabCard,
} from './types/vocab';
import { STARTER_WORDS, formatCategoryName, translations } from './lib/i18n';
import {
  addUserCategories,
  addUserCategory,
  addVocabCard,
  bulkAddVocabCards,
  deleteVocabCard,
  fetchCurrentWorkspace,
  flushSyncQueue,
  logOutUser,
  removeUserCategory,
  updateUserGender,
  updateVocabCard,
  type WorkspaceSnapshot,
} from './lib/api';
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
  const [shuffledIds, setShuffledIds] = useState<string[] | null>(null);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);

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
    setShuffledIds(null);
    setSelectedCardId(null);
    setFlipped(false);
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
      setShuffledIds(null);
    }
  }, [categories, activeCategory]);

  // Active cards filtered by activeCategory
  const filteredActiveCards = useMemo(() => {
    return cards.filter((c) => {
      if (c.mastered) return false;
      if (activeCategory === '__all__') return true;
      if (activeCategory === '__nocat__') return !c.category;
      return c.category === activeCategory;
    });
  }, [cards, activeCategory]);

  // Ordered deck (respects user shuffle while cleanly keeping additions/removals)
  const orderedCards = useMemo(() => {
    if (!shuffledIds) return filteredActiveCards;
    const byId = new Map(filteredActiveCards.map((c) => [c.id, c]));
    const kept: VocabCard[] = [];
    const seen = new Set<string>();
    shuffledIds.forEach((id) => {
      const card = byId.get(id);
      if (card) {
        kept.push(card);
        seen.add(id);
      }
    });
    filteredActiveCards.forEach((c) => {
      if (!seen.has(c.id)) kept.push(c);
    });
    return kept;
  }, [filteredActiveCards, shuffledIds]);

  const currentIndex = useMemo(() => {
    if (!orderedCards.length) return 0;
    if (!selectedCardId) return 0;
    const idx = orderedCards.findIndex((c) => c.id === selectedCardId);
    return idx >= 0 ? idx : 0;
  }, [orderedCards, selectedCardId]);

  const effectiveSelectedId = orderedCards[currentIndex]?.id ?? null;
  const masteredCards = useMemo(
    () => cards.filter((c) => c.mastered),
    [cards]
  );
  const masteredCount = masteredCards.length;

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
    setShuffledIds(null);
    setActiveCategory('__all__');
    setMasteredOpen(false);
    setFlipped(false);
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
    setShuffledIds(null);
    setSelectedCardId(null);
    setFlipped(false);
  }, []);

  const handleSelectCard = useCallback(
    (cardId: string) => {
      const inCurrent = orderedCards.some((c) => c.id === cardId);
      if (!inCurrent) {
        setActiveCategory('__all__');
        setShuffledIds(null);
      }
      if (effectiveSelectedId === cardId) {
        setFlipped((f) => !f);
      } else {
        setSelectedCardId(cardId);
        setFlipped(false);
      }
    },
    [orderedCards, effectiveSelectedId]
  );

  const handlePrev = useCallback(() => {
    if (!orderedCards.length) return;
    const nextIdx =
      (currentIndex - 1 + orderedCards.length) % orderedCards.length;
    setSelectedCardId(orderedCards[nextIdx].id);
    setFlipped(false);
  }, [orderedCards, currentIndex]);

  const handleNext = useCallback(() => {
    if (!orderedCards.length) return;
    const wasLast = currentIndex === orderedCards.length - 1;
    const nextIdx = (currentIndex + 1) % orderedCards.length;
    setSelectedCardId(orderedCards[nextIdx].id);
    setFlipped(false);
    if (wasLast && orderedCards.length > 1) {
      setCelebrating(true);
    }
  }, [orderedCards, currentIndex]);

  const handleShuffle = useCallback(() => {
    const ids = filteredActiveCards.map((c) => c.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    setShuffledIds(ids);
    setSelectedCardId(ids[0] ?? null);
    setFlipped(false);
  }, [filteredActiveCards]);

  const handleMarkReviewed = useCallback(
    async (card: VocabCard) => {
      if (!uid) return;
      const newCount = (card.reviewCount || 0) + 1;
      const willMaster = newCount >= MASTERY_THRESHOLD;
      setFlipped(false);
      const nextCards = await updateVocabCard(card.id, {
        reviewCount: newCount,
        mastered: willMaster,
      });
      setCards(nextCards);
      if (!willMaster) {
        handleNext();
      }
    },
    [uid, handleNext]
  );

  const handleAddCategory = useCallback(
    async (name: string) => {
      if (!uid) return;
      const nextCats = await addUserCategory(name);
      setCategories(nextCats);
      setActiveCategory(name);
      setShuffledIds(null);
      setSelectedCardId(null);
      setFlipped(false);
    },
    [uid]
  );

  const handleRemoveCategory = useCallback(
    async (name: string) => {
      if (!uid) return;
      if (activeCategory === name) {
        setActiveCategory('__all__');
        setShuffledIds(null);
      }
      const ws = await removeUserCategory(name);
      setCategories(ws.user.categories);
      setCards(ws.cards);
    },
    [uid, activeCategory]
  );

  const handleAddCard = useCallback(
    async (word: string, meaning: string, category: string | null) => {
      if (!uid) return;
      const nextCards = await addVocabCard(word, meaning, category);
      setCards(nextCards);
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
    async (
      cardId: string,
      patch: { word: string; meaning: string; category: string | null }
    ) => {
      if (!uid) return;
      const nextCards = await updateVocabCard(cardId, patch);
      setCards(nextCards);
    },
    [uid]
  );

  const handleDeleteCard = useCallback(
    async (cardId: string) => {
      if (!uid) return;
      const nextCards = await deleteVocabCard(cardId);
      setCards(nextCards);
    },
    [uid]
  );

  const handleUnmaster = useCallback(
    async (cardId: string) => {
      if (!uid) return;
      const nextCards = await updateVocabCard(cardId, {
        mastered: false,
        reviewCount: 0,
      });
      setCards(nextCards);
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
          const nextCards = await updateVocabCard(c.id, { category: catName });
          setCards(nextCards);
        } catch {
          // Continue with remaining cards
        }
        done++;
        onProgress(done, targets.length);
        await new Promise((r) => setTimeout(r, 120));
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
        <main>
          <OrbitalStage
            lang={lang}
            onToggleLang={handleToggleLang}
            username={username || ''}
            activeCards={orderedCards}
            masteredCards={masteredCards}
            masteredCount={masteredCount}
            selectedCardId={effectiveSelectedId}
            onSelectCard={handleSelectCard}
            onMarkReviewed={handleMarkReviewed}
            onUnmaster={handleUnmaster}
            onOpenMastered={() => setMasteredOpen(true)}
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
            orderedCards={orderedCards}
            currentIndex={currentIndex}
            flipped={flipped}
            onToggleFlip={() => setFlipped((f) => !f)}
            onPrev={handlePrev}
            onNext={handleNext}
            onShuffle={handleShuffle}
            onMarkReviewed={handleMarkReviewed}
          />

          <ManageTools
            lang={lang}
            cards={cards}
            categories={categories}
            activeCategory={activeCategory}
            onAddCard={handleAddCard}
            onBulkAdd={handleBulkAdd}
            onUpdateCard={handleUpdateCard}
            onDeleteCard={handleDeleteCard}
            onAutoCategorize={handleAutoCategorize}
            onExportPdf={handleExportPdf}
            onFocusCard={handleSelectCard}
          />

          <MasteredModal
            open={masteredOpen}
            lang={lang}
            cards={cards}
            onClose={() => setMasteredOpen(false)}
            onUnmaster={handleUnmaster}
          />

          <CelebrationOverlay
            visible={celebrating}
            lang={lang}
            onDone={() => setCelebrating(false)}
          />
        </main>
      )}

      <PrintArea lang={lang} username={username} cards={cards} />
      <OfflineSyncIndicator lang={lang} onRetrySync={() => void handleSyncNow()} />
    </div>
  );
}
