import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  DatabaseBackup,
  FileDown,
  FileSpreadsheet,
  Layers,
  Loader2,
  Orbit,
  Pause,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tags,
  Trash2,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import {
  MASTERY_THRESHOLD,
  type DictionaryResult,
  type Lang,
  type VocabCard,
} from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';
import type { CardExtrasInput } from '../lib/api';
import type { CardMutableFields } from '../lib/offlineDb';
import {
  exportCardsAsCsv,
  exportCardsAsJson,
  isCardDueForReview,
  isCardMissingDetails,
  lookupEnglishWord,
  parseBulkLine,
  speakWord,
} from '../lib/speechAndUtils';
import { getYellowStageStyle } from './OrbitalStage';

interface ManageToolsProps {
  uid: string;
  lang: Lang;
  cards: VocabCard[];
  categories: string[];
  activeCategory: string;
  onAddCard: (
    word: string,
    meaning: string,
    category: string | null,
    extras?: CardExtrasInput
  ) => Promise<void>;
  onBulkAdd: (
    items: Array<{ word: string; meaning: string; category: string | null }>
  ) => Promise<void>;
  onUpdateCard: (cardId: string, patch: CardMutableFields) => Promise<void>;
  onBulkEnrich: (
    items: Array<{ cardId: string; patch: CardMutableFields }>
  ) => Promise<void>;
  onDeleteCard: (cardId: string) => Promise<void>;
  onAutoCategorize: (
    onProgress: (done: number, total: number) => void
  ) => Promise<{ done: number; none: boolean }>;
  onExportPdf: () => void;
  onFocusCard: (cardId: string) => void;
}

type StatusFilter = 'all' | 'due' | 'learning' | 'mastered' | 'hardest' | 'missing';
type SortOption = 'newest' | 'az' | 'least_reviewed' | 'most_missed';

function mergeUniqueWords(existing: string[], incoming: string[], max = 16): string[] {
  const seen = new Set(existing.map((w) => w.trim().toLowerCase()));
  const result = [...existing];
  for (const item of incoming) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= max) break;
  }
  return result;
}

function createdAtTimestamp(card: VocabCard): number {
  const raw = card.createdAt;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

const INITIAL_VISIBLE_COUNT = 50;

function loadNoExtraSet(uid: string): Set<string> {
  if (typeof window === 'undefined' || !uid) return new Set();
  try {
    const raw = localStorage.getItem(`cardio_enrich_no_extra_${uid}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((v): v is string => typeof v === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function saveNoExtraSet(uid: string, set: Set<string>): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    if (set.size === 0) {
      localStorage.removeItem(`cardio_enrich_no_extra_${uid}`);
    } else {
      localStorage.setItem(
        `cardio_enrich_no_extra_${uid}`,
        JSON.stringify(Array.from(set))
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

export const ManageTools = memo(function ManageTools({
  uid,
  lang,
  cards,
  categories,
  activeCategory,
  onAddCard,
  onBulkAdd,
  onUpdateCard,
  onBulkEnrich,
  onDeleteCard,
  onAutoCategorize,
  onExportPdf,
  onFocusCard,
}: ManageToolsProps) {
  const t = translations[lang];

  // Single add form state
  const [word, setWord] = useState('');
  const [meaning, setMeaning] = useState('');
  const [selectedAddCategory, setSelectedAddCategory] = useState<string>(() =>
    activeCategory !== '__all__' && activeCategory !== '__nocat__' ? activeCategory : ''
  );
  const [categoryTouched, setCategoryTouched] = useState(false);

  // Rich details for Add form
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [phonetic, setPhonetic] = useState('');
  const [partOfSpeech, setPartOfSpeech] = useState('');
  const [example, setExample] = useState('');
  const [synonyms, setSynonyms] = useState<string[]>([]);
  const [synInput, setSynInput] = useState('');
  const [antonyms, setAntonyms] = useState<string[]>([]);
  const [antInput, setAntInput] = useState('');
  const [notes, setNotes] = useState('');

  const [formError, setFormError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // Dictionary lookup state
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupData, setLookupData] = useState<DictionaryResult | null>(null);
  const [selectedDictSyns, setSelectedDictSyns] = useState<string[]>([]);
  const [selectedDictAnts, setSelectedDictAnts] = useState<string[]>([]);
  const [appliedDictNotice, setAppliedDictNotice] = useState<string | null>(null);
  const [quickAddTarget, setQuickAddTarget] = useState<string | null>(null);
  const [quickAddMeaning, setQuickAddMeaning] = useState('');
  const [quickAdding, setQuickAdding] = useState(false);

  // Bulk add state
  const [showBulk, setShowBulk] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Auto categorize state
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoMsg, setAutoMsg] = useState<string | null>(null);

  // Library filter, sort, progressive rendering & row enrich state
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [libCategoryFilter, setLibCategoryFilter] = useState<string>('__all__');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortOption, setSortOption] = useState<SortOption>('newest');
  const [visibleCount, setVisibleCount] = useState<number>(INITIAL_VISIBLE_COUNT);
  const [enrichingRowId, setEnrichingRowId] = useState<string | null>(null);

  // Debounce Library search filtering so typing stays smooth across 631+ cards
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Bulk auto-enrich state
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [noExtraIds, setNoExtraIds] = useState<Set<string>>(() => loadNoExtraSet(uid));
  const [bulkEnrichRunning, setBulkEnrichRunning] = useState(false);
  const [bulkEnrichDone, setBulkEnrichDone] = useState(0);
  const [bulkEnrichTotal, setBulkEnrichTotal] = useState(0);
  const [bulkEnrichEnriched, setBulkEnrichEnriched] = useState(0);
  const [bulkEnrichSkipped, setBulkEnrichSkipped] = useState(0);
  const [bulkEnrichWaitSecs, setBulkEnrichWaitSecs] = useState(0);
  const [bulkEnrichNotice, setBulkEnrichNotice] = useState<string | null>(null);
  const enrichAbortRef = useRef(false);
  const unmountedRef = useRef(false);

  // Card Edit Modal state
  const [editingCard, setEditingCard] = useState<VocabCard | null>(null);
  const [editWord, setEditWord] = useState('');
  const [editMeaning, setEditMeaning] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editPhonetic, setEditPhonetic] = useState('');
  const [editPos, setEditPos] = useState('');
  const [editExample, setEditExample] = useState('');
  const [editSynonyms, setEditSynonyms] = useState<string[]>([]);
  const [editSynInput, setEditSynInput] = useState('');
  const [editAntonyms, setEditAntonyms] = useState<string[]>([]);
  const [editAntInput, setEditAntInput] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editEnriching, setEditEnriching] = useState(false);
  const [editEnrichMsg, setEditEnrichMsg] = useState<string | null>(null);

  // Keep Add category selector synced with StudyDock selection unless user overrode it manually
  useEffect(() => {
    if (categoryTouched) return;
    if (activeCategory !== '__all__' && activeCategory !== '__nocat__') {
      setSelectedAddCategory(activeCategory);
    } else {
      setSelectedAddCategory('');
    }
  }, [activeCategory, categoryTouched]);

  // Reset category filter if deleted
  useEffect(() => {
    if (
      libCategoryFilter !== '__all__' &&
      libCategoryFilter !== '__nocat__' &&
      !categories.includes(libCategoryFilter)
    ) {
      setLibCategoryFilter('__all__');
    }
  }, [categories, libCategoryFilter]);

  // Track online status for offline-guarded bulk enrichment
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Reload skipped no-extra cache if user switches
  useEffect(() => {
    setNoExtraIds(loadNoExtraSet(uid));
  }, [uid]);

  // Abort bulk enrich loop cleanly on unmount
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      enrichAbortRef.current = true;
    };
  }, []);

  // Reset progressive list window when filters/sort change
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  }, [debouncedSearchQuery, libCategoryFilter, statusFilter, sortOption]);

  // Close edit modal on Escape
  useEffect(() => {
    if (!editingCard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditingCard(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editingCard]);

  // Case-insensitive duplicate detection
  const duplicateCard = useMemo(() => {
    const clean = word.trim().toLowerCase();
    if (!clean) return null;
    return cards.find((c) => c.word.trim().toLowerCase() === clean) || null;
  }, [cards, word]);

  const targetCategoryForAdd = selectedAddCategory.trim() || null;

  const commitSynTag = () => {
    const clean = synInput.trim();
    if (!clean) return;
    setSynonyms((prev) => mergeUniqueWords(prev, [clean], 16));
    setSynInput('');
  };

  const commitAntTag = () => {
    const clean = antInput.trim();
    if (!clean) return;
    setAntonyms((prev) => mergeUniqueWords(prev, [clean], 12));
    setAntInput('');
  };

  const handleAddSingle = async () => {
    setFormError(null);
    const w = word.trim();
    const m = meaning.trim();
    if (!w || !m) {
      setFormError(t.errNeedBoth);
      return;
    }

    const pendingSyn = synInput.trim();
    const finalSyns = pendingSyn
      ? mergeUniqueWords(synonyms, [pendingSyn], 16)
      : synonyms;
    const pendingAnt = antInput.trim();
    const finalAnts = pendingAnt
      ? mergeUniqueWords(antonyms, [pendingAnt], 12)
      : antonyms;

    const extras: CardExtrasInput = {};
    if (phonetic.trim()) extras.phonetic = phonetic.trim();
    if (partOfSpeech.trim()) extras.partOfSpeech = partOfSpeech.trim();
    if (example.trim()) extras.example = example.trim();
    if (finalSyns.length) extras.synonyms = finalSyns;
    if (finalAnts.length) extras.antonyms = finalAnts;
    if (notes.trim()) extras.notes = notes.trim();

    setAdding(true);
    try {
      await onAddCard(w, m, targetCategoryForAdd, extras);
      setWord('');
      setMeaning('');
      setPhonetic('');
      setPartOfSpeech('');
      setExample('');
      setSynonyms([]);
      setSynInput('');
      setAntonyms([]);
      setAntInput('');
      setNotes('');
      setLookupData(null);
      setLookupError(null);
      setSelectedDictSyns([]);
      setSelectedDictAnts([]);
      setAppliedDictNotice(null);
      setQuickAddTarget(null);
      setCategoryTouched(false);
    } catch {
      setFormError(t.errNeedBoth);
    } finally {
      setAdding(false);
    }
  };

  const handleDictionaryLookup = async () => {
    const w = word.trim();
    setLookupError(null);
    setLookupData(null);
    setSelectedDictSyns([]);
    setSelectedDictAnts([]);
    setAppliedDictNotice(null);
    setQuickAddTarget(null);
    if (!w) {
      setLookupError(t.typeWordFirst);
      return;
    }
    setLookupLoading(true);
    try {
      const result = await lookupEnglishWord(w);
      if (
        !result.definitions.length &&
        !result.synonyms.length &&
        !result.antonyms.length &&
        !result.examples.length
      ) {
        setLookupError(t.nothingFound);
      } else {
        setLookupData(result);
        // Pre-populate empty phonetic / partOfSpeech right away for convenience
        if (result.phonetic && !phonetic.trim()) {
          setPhonetic(result.phonetic);
        }
        if (result.definitions[0]?.partOfSpeech && !partOfSpeech.trim()) {
          setPartOfSpeech(result.definitions[0].partOfSpeech);
        }
      }
    } catch (e: unknown) {
      if (e instanceof TypeError) {
        setLookupError(t.dictNetworkBlocked);
      } else {
        setLookupError(t.notFoundDict);
      }
    } finally {
      setLookupLoading(false);
    }
  };

  const toggleDictSyn = (syn: string) => {
    setAppliedDictNotice(null);
    setSelectedDictSyns((prev) =>
      prev.includes(syn) ? prev.filter((item) => item !== syn) : [...prev, syn]
    );
  };

  const toggleDictAnt = (ant: string) => {
    setAppliedDictNotice(null);
    setSelectedDictAnts((prev) =>
      prev.includes(ant) ? prev.filter((item) => item !== ant) : [...prev, ant]
    );
  };

  const handleSelectTopSix = () => {
    if (!lookupData) return;
    setSelectedDictSyns(lookupData.synonyms.slice(0, 6));
    setAppliedDictNotice(null);
  };

  const handleApplySelectedFromDict = () => {
    if (!lookupData) return;
    const count = selectedDictSyns.length + selectedDictAnts.length;
    if (selectedDictSyns.length) {
      setSynonyms((prev) => mergeUniqueWords(prev, selectedDictSyns, 16));
    }
    if (selectedDictAnts.length) {
      setAntonyms((prev) => mergeUniqueWords(prev, selectedDictAnts, 12));
    }
    if (lookupData.phonetic && !phonetic.trim()) {
      setPhonetic(lookupData.phonetic);
    }
    if (lookupData.definitions[0]?.partOfSpeech && !partOfSpeech.trim()) {
      setPartOfSpeech(lookupData.definitions[0].partOfSpeech);
    }
    if (lookupData.examples[0] && !example.trim()) {
      setExample(lookupData.examples[0]);
    }
    setShowMoreDetails(true);
    setAppliedDictNotice(t.appliedToCardCount(count));
  };

  const handleQuickAddRelatedWord = async (relatedWord: string) => {
    const cleanMeaning = quickAddMeaning.trim();
    if (!cleanMeaning) return;
    setQuickAdding(true);
    try {
      await onAddCard(relatedWord, cleanMeaning, targetCategoryForAdd, {
        synonyms: word.trim() ? [word.trim()] : [],
      });
      setQuickAddTarget(null);
      setQuickAddMeaning('');
    } finally {
      setQuickAdding(false);
    }
  };

  const handleBulkSubmit = async () => {
    const lines = bulkText.split('\n');
    const parsed: Array<{ word: string; meaning: string; category: string | null }> = [];
    let skipped = 0;

    lines.forEach((line) => {
      if (!line.trim()) return;
      const item = parseBulkLine(line);
      if (item) parsed.push({ ...item, category: targetCategoryForAdd });
      else skipped++;
    });

    if (!parsed.length) {
      setBulkMessage(t.bulkEmptyError);
      return;
    }
    setBulkBusy(true);
    try {
      await onBulkAdd(parsed);
      setBulkText('');
      setBulkMessage(
        t.bulkAddedCount(parsed.length) +
          (skipped ? t.bulkSkippedCount(skipped) : '')
      );
    } catch {
      setBulkMessage(t.bulkFailed);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleAutoCategorizeClick = async () => {
    setAutoBusy(true);
    setAutoMsg(null);
    try {
      const res = await onAutoCategorize((done, total) => {
        setAutoMsg(t.autoCategorizeProgress(done, total));
      });
      if (res.none) {
        setAutoMsg(t.autoCategorizeNone);
      } else {
        setAutoMsg(t.autoCategorizeDone(res.done));
      }
    } finally {
      setAutoBusy(false);
    }
  };

  const openEditModal = (card: VocabCard) => {
    setEditingCard(card);
    setEditWord(card.word);
    setEditMeaning(card.meaning);
    setEditCategory(card.category || '');
    setEditPhonetic(card.phonetic || '');
    setEditPos(card.partOfSpeech || '');
    setEditExample(card.example || '');
    setEditSynonyms(Array.isArray(card.synonyms) ? [...card.synonyms] : []);
    setEditSynInput('');
    setEditAntonyms(Array.isArray(card.antonyms) ? [...card.antonyms] : []);
    setEditAntInput('');
    setEditNotes(card.notes || '');
    setEditError(null);
    setEditEnrichMsg(null);
  };

  const commitEditSyn = () => {
    const clean = editSynInput.trim();
    if (!clean) return;
    setEditSynonyms((prev) => mergeUniqueWords(prev, [clean], 16));
    setEditSynInput('');
  };

  const commitEditAnt = () => {
    const clean = editAntInput.trim();
    if (!clean) return;
    setEditAntonyms((prev) => mergeUniqueWords(prev, [clean], 12));
    setEditAntInput('');
  };

  const handleAutoEnrichInModal = async () => {
    const targetWord = editWord.trim();
    if (!targetWord || editEnriching) return;
    setEditEnriching(true);
    setEditEnrichMsg(null);
    try {
      const result = await lookupEnglishWord(targetWord);
      let changed = false;
      if (result.phonetic && !editPhonetic.trim()) {
        setEditPhonetic(result.phonetic);
        changed = true;
      }
      if (result.definitions[0]?.partOfSpeech && !editPos.trim()) {
        setEditPos(result.definitions[0].partOfSpeech);
        changed = true;
      }
      if (result.examples[0] && !editExample.trim()) {
        setEditExample(result.examples[0]);
        changed = true;
      }
      if (result.synonyms.length) {
        setEditSynonyms((prev) => {
          const merged = mergeUniqueWords(prev, result.synonyms.slice(0, 8), 12);
          if (merged.length > prev.length) changed = true;
          return merged;
        });
      }
      if (result.antonyms.length) {
        setEditAntonyms((prev) => {
          const merged = mergeUniqueWords(prev, result.antonyms.slice(0, 6), 8);
          if (merged.length > prev.length) changed = true;
          return merged;
        });
      }
      setEditEnrichMsg(changed ? t.autoEnrichedDone : t.autoEnrichFailed);
    } catch {
      setEditEnrichMsg(t.autoEnrichFailed);
    } finally {
      setEditEnriching(false);
    }
  };

  const handleSaveEditModal = async () => {
    if (!editingCard) return;
    const w = editWord.trim();
    const m = editMeaning.trim();
    if (!w || !m) {
      setEditError(t.errNeedBoth);
      return;
    }

    const pendingSyn = editSynInput.trim();
    const finalSyns = pendingSyn
      ? mergeUniqueWords(editSynonyms, [pendingSyn], 16)
      : editSynonyms;
    const pendingAnt = editAntInput.trim();
    const finalAnts = pendingAnt
      ? mergeUniqueWords(editAntonyms, [pendingAnt], 12)
      : editAntonyms;

    setEditSaving(true);
    setEditError(null);
    try {
      await onUpdateCard(editingCard.id, {
        word: w,
        meaning: m,
        category: editCategory || null,
        phonetic: editPhonetic.trim() || null,
        partOfSpeech: editPos.trim() || null,
        example: editExample.trim() || null,
        synonyms: finalSyns,
        antonyms: finalAnts,
        notes: editNotes.trim() || null,
      });
      setEditingCard(null);
    } catch {
      setEditError(t.errNeedBoth);
    } finally {
      setEditSaving(false);
    }
  };

  const handleQuickEnrichRow = async (card: VocabCard) => {
    if (enrichingRowId) return;
    setEnrichingRowId(card.id);
    try {
      const result = await lookupEnglishWord(card.word);
      const patch: CardMutableFields = {};
      if (!card.phonetic && result.phonetic) patch.phonetic = result.phonetic;
      if (!card.partOfSpeech && result.definitions[0]?.partOfSpeech) {
        patch.partOfSpeech = result.definitions[0].partOfSpeech;
      }
      if (!card.example && result.examples[0]) patch.example = result.examples[0];
      if (result.synonyms.length) {
        patch.synonyms = mergeUniqueWords(
          card.synonyms || [],
          result.synonyms.slice(0, 8),
          12
        );
      }
      if (result.antonyms.length) {
        patch.antonyms = mergeUniqueWords(
          card.antonyms || [],
          result.antonyms.slice(0, 6),
          8
        );
      }
      if (Object.keys(patch).length > 0) {
        await onUpdateCard(card.id, patch);
      }
    } catch {
      // Silently ignore lookup errors on background row quick-enrich
    } finally {
      setEnrichingRowId(null);
    }
  };

  const bulkEnrichCandidates = useMemo(
    () => cards.filter((c) => !noExtraIds.has(c.id) && isCardMissingDetails(c)),
    [cards, noExtraIds]
  );

  const waitWithAbort = useCallback(async (ms: number): Promise<boolean> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (enrichAbortRef.current || unmountedRef.current) return false;
      const slice = Math.min(120, end - Date.now());
      await new Promise((r) => setTimeout(r, slice));
    }
    return !enrichAbortRef.current && !unmountedRef.current;
  }, []);

  const handleStartBulkEnrich = useCallback(async () => {
    if (bulkEnrichRunning) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setBulkEnrichNotice(t.bulkEnrichOfflineNotice);
      return;
    }

    const targets = cards.filter((c) => !noExtraIds.has(c.id) && isCardMissingDetails(c));
    if (!targets.length) {
      setBulkEnrichNotice(t.bulkEnrichAllDone);
      return;
    }

    enrichAbortRef.current = false;
    setBulkEnrichRunning(true);
    setBulkEnrichDone(0);
    setBulkEnrichTotal(targets.length);
    setBulkEnrichEnriched(0);
    setBulkEnrichSkipped(0);
    setBulkEnrichWaitSecs(0);
    setBulkEnrichNotice(null);

    let doneCount = 0;
    let enrichedCount = 0;
    let skippedCount = 0;
    let rateLimitHits = 0;
    let pausedForRateLimit = false;
    const nextNoExtra = new Set(noExtraIds);
    let pendingBatch: Array<{ cardId: string; patch: CardMutableFields }> = [];

    const flushBatch = async () => {
      if (!pendingBatch.length) return;
      const toSend = pendingBatch;
      pendingBatch = [];
      try {
        await onBulkEnrich(toSend);
      } catch {
        // Keep loop progressing; offline queue or server will surface transient failures
      }
    };

    try {
      for (let i = 0; i < targets.length; i++) {
        if (enrichAbortRef.current || unmountedRef.current) break;
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          if (!unmountedRef.current) {
            setBulkEnrichNotice(t.bulkEnrichOfflineNotice);
          }
          break;
        }

        const card = targets[i];
        if (i > 0) {
          const ok = await waitWithAbort(450);
          if (!ok) break;
        }

        let result: DictionaryResult | null = null;
        try {
          result = await lookupEnglishWord(card.word);
          rateLimitHits = 0;
        } catch (err) {
          if (err instanceof Error && err.message === 'RATE_LIMITED') {
            rateLimitHits += 1;
            if (rateLimitHits >= 3) {
              pausedForRateLimit = true;
              break;
            }
            const waitSecs = rateLimitHits === 1 ? 10 : 20;
            let completedWait = true;
            for (let s = waitSecs; s > 0; s--) {
              if (!unmountedRef.current) setBulkEnrichWaitSecs(s);
              const ok = await waitWithAbort(1000);
              if (!ok) {
                completedWait = false;
                break;
              }
            }
            if (!unmountedRef.current) setBulkEnrichWaitSecs(0);
            if (!completedWait) break;
            // Retry the same card once after backing off
            i -= 1;
            continue;
          }
          result = null;
        }

        if (enrichAbortRef.current || unmountedRef.current) break;

        const patch: CardMutableFields = {};
        if (result) {
          if (!card.phonetic?.trim() && result.phonetic?.trim()) {
            patch.phonetic = result.phonetic.trim();
          }
          const firstPos = result.definitions[0]?.partOfSpeech?.trim();
          if (!card.partOfSpeech?.trim() && firstPos) {
            patch.partOfSpeech = firstPos;
          }
          const firstExample = result.examples[0]?.trim();
          if (!card.example?.trim() && firstExample) {
            patch.example = firstExample;
          }
          if (result.synonyms.length) {
            const existingSyns = card.synonyms || [];
            const mergedSyns = mergeUniqueWords(
              existingSyns,
              result.synonyms.slice(0, 12),
              12
            );
            if (mergedSyns.length > existingSyns.length) {
              patch.synonyms = mergedSyns;
            }
          }
          if (result.antonyms.length) {
            const existingAnts = card.antonyms || [];
            const mergedAnts = mergeUniqueWords(
              existingAnts,
              result.antonyms.slice(0, 8),
              8
            );
            if (mergedAnts.length > existingAnts.length) {
              patch.antonyms = mergedAnts;
            }
          }
        }

        if (Object.keys(patch).length > 0) {
          pendingBatch.push({ cardId: card.id, patch });
          enrichedCount += 1;
          if (pendingBatch.length >= 10) {
            await flushBatch();
          }
        } else {
          nextNoExtra.add(card.id);
          skippedCount += 1;
        }

        doneCount += 1;
        if (!unmountedRef.current) {
          setBulkEnrichDone(doneCount);
          setBulkEnrichEnriched(enrichedCount);
          setBulkEnrichSkipped(skippedCount);
        }
      }

      await flushBatch();
      saveNoExtraSet(uid, nextNoExtra);
      if (!unmountedRef.current) {
        setNoExtraIds(new Set(nextNoExtra));
        setBulkEnrichWaitSecs(0);
        if (pausedForRateLimit) {
          setBulkEnrichNotice(t.bulkEnrichRateLimitedPaused);
        } else if (doneCount > 0) {
          setBulkEnrichNotice(t.bulkEnrichSummary(enrichedCount, skippedCount));
        }
      }
    } finally {
      if (!unmountedRef.current) {
        setBulkEnrichRunning(false);
        setBulkEnrichWaitSecs(0);
      }
    }
  }, [bulkEnrichRunning, cards, noExtraIds, onBulkEnrich, t, uid, waitWithAbort]);

  const handlePauseBulkEnrich = useCallback(() => {
    enrichAbortRef.current = true;
  }, []);

  const handleRetrySkippedEnrich = useCallback(() => {
    const empty = new Set<string>();
    saveNoExtraSet(uid, empty);
    setNoExtraIds(empty);
    setBulkEnrichNotice(null);
  }, [uid]);

  const hasFiltersActive =
    Boolean(debouncedSearchQuery.trim()) ||
    libCategoryFilter !== '__all__' ||
    statusFilter !== 'all';

  // Filtered + sorted + grouped library cards
  const { filteredCount, groupedCards } = useMemo(() => {
    const q = debouncedSearchQuery.trim().toLowerCase();
    const filtered = cards.filter((c) => {
      if (libCategoryFilter === '__nocat__' && c.category) return false;
      if (
        libCategoryFilter !== '__all__' &&
        libCategoryFilter !== '__nocat__' &&
        c.category !== libCategoryFilter
      ) {
        return false;
      }

      if (statusFilter === 'due' && !isCardDueForReview(c)) return false;
      if (statusFilter === 'learning' && c.mastered) return false;
      if (statusFilter === 'mastered' && !c.mastered) return false;
      if (statusFilter === 'hardest' && (c.lapseCount || 0) <= 0) return false;
      if (statusFilter === 'missing' && !isCardMissingDetails(c)) {
        return false;
      }

      if (!q) return true;
      const localizedCat = c.category ? formatCategoryName(c.category, lang) : '';
      return (
        c.word.toLowerCase().includes(q) ||
        c.meaning.toLowerCase().includes(q) ||
        (c.category || '').toLowerCase().includes(q) ||
        localizedCat.toLowerCase().includes(q) ||
        (c.example || '').toLowerCase().includes(q) ||
        (c.notes || '').toLowerCase().includes(q)
      );
    });

    const sorted = [...filtered].sort((a, b) => {
      if (sortOption === 'az') {
        return a.word.localeCompare(b.word);
      }
      if (sortOption === 'least_reviewed') {
        return (a.reviewCount || 0) - (b.reviewCount || 0) || a.word.localeCompare(b.word);
      }
      if (sortOption === 'most_missed') {
        return (b.lapseCount || 0) - (a.lapseCount || 0) || a.word.localeCompare(b.word);
      }
      // newest
      return createdAtTimestamp(b) - createdAtTimestamp(a);
    });

    const map: Record<string, VocabCard[]> = {};
    sorted.forEach((c) => {
      const key = c.category ? formatCategoryName(c.category, lang) : t.noCategory;
      if (!map[key]) map[key] = [];
      map[key].push(c);
    });

    const orderedKeys = Object.keys(map).sort((a, b) => {
      if (a === t.noCategory) return 1;
      if (b === t.noCategory) return -1;
      return a.localeCompare(b);
    });

    return {
      filteredCount: sorted.length,
      groupedCards: orderedKeys.map((key) => ({ category: key, items: map[key] })),
    };
  }, [cards, debouncedSearchQuery, libCategoryFilter, statusFilter, sortOption, lang, t.noCategory]);

  // Slice visible rows across groups for smooth 60fps progressive rendering
  const visibleGroups = useMemo(() => {
    let remaining = visibleCount;
    const out: Array<{ category: string; total: number; items: VocabCard[] }> = [];
    for (const g of groupedCards) {
      if (remaining <= 0) break;
      const slice = g.items.slice(0, remaining);
      out.push({ category: g.category, total: g.items.length, items: slice });
      remaining -= slice.length;
    }
    return out;
  }, [groupedCards, visibleCount]);
  const hiddenCount = Math.max(0, filteredCount - visibleCount);

  return (
    <section className="border-t border-[#1A1715]/10 bg-[#F7F4EE] dark:border-white/[0.08] dark:bg-black py-12 sm:py-16">
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 px-4 sm:px-8 lg:grid-cols-12 lg:items-start lg:gap-12">
        {/* Left Column: Add & Organize Studio */}
        <div
          id="add-section"
          className="liquid-glass scroll-mt-24 rounded-3xl bg-[#FFFDF9] dark:bg-white/[0.02] p-5 sm:p-6 lg:col-span-5"
        >
          <div className="mb-5 flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#1A1715] dark:text-white">{t.addStudioTitle}</h2>
          </div>

          {/* Word Input + Dictionary Search */}
          <label
            htmlFor="word-input"
            className="mb-1.5 block text-xs font-medium text-[#625B54] dark:text-white/80"
          >
            {t.wordFieldLabel}
          </label>
          <div className="mb-2.5 flex gap-2">
            <input
              id="word-input"
              type="text"
              dir="ltr"
              value={word}
              onChange={(e) => setWord(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddSingle();
              }}
              placeholder={t.wordPlaceholder}
              className="w-full rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3.5 py-2.5 text-sm text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/50 dark:focus:border-[#facc15] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleDictionaryLookup}
              disabled={lookupLoading}
              data-loading={lookupLoading ? 'true' : 'false'}
              className="dict-cosmic-btn tactile-btn group inline-flex shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/80 dark:focus-visible:ring-[#facc15]/80 disabled:cursor-wait"
            >
              <span className="dict-cosmic-inner inline-flex min-h-[40px] items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1A1715] dark:text-white whitespace-nowrap">
                <span aria-hidden="true" className="dict-cosmic-sheen" />
                <span className="relative inline-flex items-center justify-center">
                  <BookOpen
                    className={`h-3.5 w-3.5 transition-all duration-200 ${
                      lookupLoading
                        ? 'animate-pulse text-[#B45309] dark:text-[#fef08a] drop-shadow-[0_0_8px_rgba(217,119,6,0.55)] dark:drop-shadow-[0_0_8px_rgba(250,204,21,0.8)]'
                        : 'text-[#B45309] group-hover:text-[#92400E] dark:text-[#fef08a]/85 dark:group-hover:text-[#fef08a] dark:group-hover:drop-shadow-[0_0_8px_rgba(250,204,21,0.75)]'
                    }`}
                    aria-hidden="true"
                  />
                  {/* Floating golden stardust sparkles above icon */}
                  <span
                    aria-hidden="true"
                    style={{ top: '-5px', left: '-2px', '--sp-delay': '0s' } as React.CSSProperties}
                    className="dict-sparkle-dot"
                  />
                  <span
                    aria-hidden="true"
                    style={{ top: '-7px', left: '6px', '--sp-delay': '0.42s' } as React.CSSProperties}
                    className="dict-sparkle-dot"
                  />
                  <span
                    aria-hidden="true"
                    style={{ top: '-4px', left: '13px', '--sp-delay': '0.85s' } as React.CSSProperties}
                    className="dict-sparkle-dot"
                  />
                </span>
                <span className={lookupLoading ? 'dict-shimmer-text' : ''}>
                  {lookupLoading ? t.searching : t.dictionarySearch}
                </span>
              </span>
            </button>
          </div>

          {/* Non-blocking Duplicate Detection Badge */}
          {duplicateCard && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B45309]/30 bg-[#FEF3C7] px-3 py-2 text-xs text-[#92400E] dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200">
              <span className="inline-flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#B45309] dark:text-amber-300" aria-hidden="true" />
                <span>
                  {t.duplicateFound(
                    duplicateCard.category
                      ? formatCategoryName(duplicateCard.category, lang)
                      : t.noCategory
                  )}
                </span>
              </span>
              <button
                type="button"
                onClick={() => openEditModal(duplicateCard)}
                className="tactile-btn-sm font-semibold text-[#B45309] underline decoration-[#B45309]/50 underline-offset-2 hover:text-[#1A1715] dark:text-[#fef08a] dark:decoration-[#fde047]/60 dark:hover:text-white cursor-pointer whitespace-nowrap"
              >
                {t.viewEditDuplicate}
              </button>
            </div>
          )}

          {/* Upgraded Interactive Dictionary Lookup Panel */}
          {(lookupLoading || lookupError || lookupData) && (
            <div className="mb-4 max-h-80 overflow-y-auto rounded-xl border border-[#B45309]/30 bg-[#FFFDF9] p-3.5 text-xs leading-relaxed text-[#1A1715]/90 shadow-sm dark:border-[#facc15]/35 dark:bg-black/70 dark:text-white/90">
              {lookupLoading && <p className="text-[#625B54] dark:text-white/70">{t.searching}</p>}
              {lookupError && <p className="text-rose-700 dark:text-[#fca5a5]">{lookupError}</p>}
              {lookupData && (
                <div className="space-y-3">
                  {/* Phonetic + Audio */}
                  {(lookupData.phonetic || lookupData.audioUrl || word.trim()) && (
                    <div className="flex items-center justify-between border-b border-[#1A1715]/10 dark:border-white/[0.1] pb-2">
                      <span dir="ltr" className="font-mono-nums font-medium text-[#B45309] dark:text-[#fde047]">
                        {lookupData.phonetic || word.trim()}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          speakWord(word, { preferredAudioUrl: lookupData.audioUrl })
                        }
                        aria-label={t.pronounceAria}
                        className="tactile-btn-sm inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#1A1715]/15 bg-[#F1ECE1]/70 text-[#1A1715]/85 hover:bg-[#E7DFCE] hover:text-[#1A1715] dark:border-white/15 dark:bg-white/[0.06] dark:text-white/85 dark:hover:bg-white/[0.15] dark:hover:text-white cursor-pointer"
                      >
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  {/* Definitions */}
                  {lookupData.definitions.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[11px] text-[#625B54] dark:text-white/60">{t.clickDefToFill}</p>
                      {lookupData.definitions.map((d, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setMeaning(d.definition);
                            if (d.partOfSpeech && !partOfSpeech.trim()) {
                              setPartOfSpeech(d.partOfSpeech);
                            }
                            if (d.example && !example.trim()) {
                              setExample(d.example);
                            }
                          }}
                          dir="ltr"
                          className="block w-full rounded-lg p-1.5 text-left hover:bg-[#F1ECE1]/80 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                        >
                          <span className="font-semibold text-[#B45309] dark:text-[#fde047]">
                            {formatCategoryName(d.partOfSpeech, lang)}:
                          </span>{' '}
                          <span className="text-[#1A1715]/90 dark:text-white/90">{d.definition}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Clickable Examples (up to 4) */}
                  {lookupData.examples.length > 0 && (
                    <div className="border-t border-[#1A1715]/10 dark:border-white/[0.08] pt-2.5">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#1A1715]/85 dark:text-white/85">
                          {t.examplesHeader}
                        </span>
                        <span className="text-[10px] text-[#8A8177] dark:text-white/55">
                          {t.clickExampleToFill}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {lookupData.examples.slice(0, 4).map((ex, idx) => {
                          const isChosen = example.trim() === ex;
                          return (
                            <button
                              key={idx}
                              type="button"
                              dir="ltr"
                              onClick={() => {
                                setExample(ex);
                                setShowMoreDetails(true);
                              }}
                              className={`block w-full rounded-lg border px-2.5 py-1.5 text-left text-[11px] italic transition-colors cursor-pointer ${
                                isChosen
                                  ? 'border-[#B45309]/45 bg-[#FEF3C7] text-[#92400E] dark:border-[#facc15]/60 dark:bg-[#facc15]/15 dark:text-[#fefce8]'
                                  : 'border-[#1A1715]/10 bg-[#F1ECE1]/55 text-[#625B54] hover:bg-[#F1ECE1] dark:border-white/10 dark:bg-white/[0.03] dark:text-white/80 dark:hover:bg-white/[0.08]'
                              }`}
                            >
                              “{ex}”
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Interactive Synonyms (up to 12) + Antonyms (up to 6) */}
                  {(lookupData.synonyms.length > 0 ||
                    lookupData.antonyms.length > 0) && (
                    <div className="space-y-2.5 border-t border-[#1A1715]/10 dark:border-white/[0.08] pt-2.5">
                      <p className="text-[10px] text-[#625B54] dark:text-white/60">
                        {t.clickSynAntToToggle}
                      </p>

                      {lookupData.synonyms.length > 0 && (
                        <div>
                          <span className="mb-1.5 block font-semibold text-[#1A1715]/85 dark:text-white/85">
                            {t.synonyms}:
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {lookupData.synonyms.slice(0, 12).map((syn) => {
                              const selected =
                                selectedDictSyns.includes(syn) ||
                                synonyms.some(
                                  (existing) =>
                                    existing.toLowerCase() === syn.toLowerCase()
                                );
                              return (
                                <span
                                  key={syn}
                                  className="inline-flex items-center overflow-hidden rounded-md border border-[#B45309]/25 bg-[#FEF3C7] dark:border-[#facc15]/35 dark:bg-[#facc15]/10"
                                >
                                  <button
                                    type="button"
                                    dir="ltr"
                                    onClick={() => toggleDictSyn(syn)}
                                    className={`tactile-btn-sm inline-flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer ${
                                      selected
                                        ? 'bg-[#D97706] font-semibold text-[#FFFDF9] dark:bg-[#facc15] dark:text-black'
                                        : 'text-[#92400E] hover:bg-[#FDE68A]/70 dark:text-[#fef08a] dark:hover:bg-[#facc15]/20'
                                    }`}
                                  >
                                    {selected && (
                                      <Check className="tactile-icon-pop h-3 w-3" aria-hidden="true" />
                                    )}
                                    <span>{syn}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQuickAddTarget(syn);
                                      setQuickAddMeaning('');
                                    }}
                                    aria-label={t.quickAddWordAria(syn)}
                                    title={t.quickAddWordAria(syn)}
                                    className="tactile-btn-sm border-s border-[#B45309]/20 px-1.5 py-1 text-[11px] text-[#92400E]/85 hover:bg-[#FDE68A]/80 hover:text-[#1A1715] dark:border-[#facc15]/25 dark:text-[#fef08a]/85 dark:hover:bg-[#facc15]/25 dark:hover:text-white cursor-pointer"
                                  >
                                    <Plus className="h-3 w-3" aria-hidden="true" />
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {lookupData.antonyms.length > 0 && (
                        <div>
                          <span className="mb-1.5 block font-semibold text-[#0369A1] dark:text-sky-200">
                            {t.antonymsLabel}:
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {lookupData.antonyms.slice(0, 6).map((ant) => {
                              const selected =
                                selectedDictAnts.includes(ant) ||
                                antonyms.some(
                                  (existing) =>
                                    existing.toLowerCase() === ant.toLowerCase()
                                );
                              return (
                                <span
                                  key={ant}
                                  className="inline-flex items-center overflow-hidden rounded-md border border-[#0369A1]/25 bg-[#E0F2FE] dark:border-sky-400/35 dark:bg-sky-400/10"
                                >
                                  <button
                                    type="button"
                                    dir="ltr"
                                    onClick={() => toggleDictAnt(ant)}
                                    className={`tactile-btn-sm inline-flex items-center gap-1 px-2 py-1 text-[11px] cursor-pointer ${
                                      selected
                                        ? 'bg-[#0369A1] font-semibold text-[#FFFDF9] dark:bg-sky-300 dark:text-black'
                                        : 'text-[#0369A1] hover:bg-[#BAE6FD]/80 dark:text-sky-200 dark:hover:bg-sky-400/20'
                                    }`}
                                  >
                                    {selected && (
                                      <Check className="tactile-icon-pop h-3 w-3" aria-hidden="true" />
                                    )}
                                    <span>{ant}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQuickAddTarget(ant);
                                      setQuickAddMeaning('');
                                    }}
                                    aria-label={t.quickAddWordAria(ant)}
                                    title={t.quickAddWordAria(ant)}
                                    className="tactile-btn-sm border-s border-[#0369A1]/20 px-1.5 py-1 text-[11px] text-[#0369A1]/85 hover:bg-[#BAE6FD]/85 hover:text-[#1A1715] dark:border-sky-400/25 dark:text-sky-200/85 dark:hover:bg-sky-400/25 dark:hover:text-white cursor-pointer"
                                  >
                                    <Plus className="h-3 w-3" aria-hidden="true" />
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Inline Quick-Add mini prompt when + is clicked on a synonym/antonym */}
                      {quickAddTarget && (
                        <div className="rounded-lg border border-[#1A1715]/12 bg-[#F1ECE1]/70 p-2.5 dark:border-white/15 dark:bg-white/[0.05]">
                          <div className="mb-1.5 flex items-center justify-between text-[11px]">
                            <span dir="ltr" className="font-semibold text-[#B45309] dark:text-[#fef08a]">
                              + {quickAddTarget}
                            </span>
                            <button
                              type="button"
                              onClick={() => setQuickAddTarget(null)}
                              className="tactile-btn-sm text-[#625B54] hover:text-[#1A1715] dark:text-white/60 dark:hover:text-white cursor-pointer"
                              aria-label={t.cancel}
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              dir="auto"
                              value={quickAddMeaning}
                              onChange={(e) => setQuickAddMeaning(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleQuickAddRelatedWord(quickAddTarget);
                                }
                              }}
                              placeholder={t.quickAddMeaningPlaceholder}
                              className="flex-1 rounded-md border border-[#1A1715]/15 bg-[#FFFDF9] px-2.5 py-1.5 text-[11px] text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/60 dark:text-white dark:placeholder:text-white/50 dark:focus:border-[#facc15] focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={quickAdding || !quickAddMeaning.trim()}
                              onClick={() =>
                                void handleQuickAddRelatedWord(quickAddTarget)
                              }
                              className="tactile-btn-sm rounded-md bg-[#D97706] px-3 py-1.5 text-[11px] font-semibold text-[#FFFDF9] dark:bg-[#facc15] dark:text-black hover:brightness-105 disabled:opacity-45 cursor-pointer"
                            >
                              {quickAdding ? '...' : t.quickAddSave}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Batch Apply Selected Actions */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {lookupData.synonyms.length > 0 && (
                          <button
                            type="button"
                            onClick={handleSelectTopSix}
                            className="tactile-btn-sm rounded-lg border border-[#1A1715]/15 bg-[#F1ECE1]/70 px-2.5 py-1 text-[11px] font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/20 dark:bg-white/[0.06] dark:text-white/90 dark:hover:bg-white/[0.12] cursor-pointer"
                          >
                            {t.selectTopSyns}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={
                            selectedDictSyns.length === 0 &&
                            selectedDictAnts.length === 0
                          }
                          onClick={handleApplySelectedFromDict}
                          className="tactile-btn-sm rounded-lg bg-[#D97706] px-3 py-1 text-[11px] font-semibold text-[#FFFDF9] dark:bg-[#facc15] dark:text-black hover:brightness-105 disabled:opacity-40 cursor-pointer"
                        >
                          {t.applySelectedToCard}
                        </button>
                        {appliedDictNotice && (
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                            {appliedDictNotice}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Meaning Input */}
          <label
            htmlFor="meaning-input"
            className="mb-1.5 block text-xs font-medium text-[#625B54] dark:text-white/80"
          >
            {t.meaningFieldLabel}
          </label>
          <input
            id="meaning-input"
            type="text"
            dir="auto"
            value={meaning}
            onChange={(e) => setMeaning(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddSingle();
            }}
            placeholder={t.meaningPlaceholder}
            className="mb-3 w-full rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3.5 py-2.5 text-sm text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/50 dark:focus:border-[#facc15] focus:outline-none"
          />

          {/* Explicit Category Selector inside Add & Organize */}
          <div className="mb-3">
            <label
              htmlFor="add-category-select"
              className="mb-1.5 block text-xs font-medium text-[#625B54] dark:text-white/80"
            >
              {t.categorySelectLabel}
            </label>
            <select
              id="add-category-select"
              value={selectedAddCategory}
              onChange={(e) => {
                setCategoryTouched(true);
                setSelectedAddCategory(e.target.value);
              }}
              className="w-full rounded-xl border border-[#1A1715]/16 bg-[#FFFDF9] px-3.5 py-2.5 text-xs font-medium text-[#1A1715] focus:border-[#B45309] dark:border-white/20 dark:bg-[#0b0d14] dark:text-white dark:focus:border-[#facc15] focus:outline-none"
            >
              <option value="">{t.noCategory}</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {formatCategoryName(cat, lang)}
                </option>
              ))}
            </select>
          </div>

          {/* Collapsible Rich Fields (Phonetic, POS, Example, Synonyms, Antonyms, Notes) */}
          <div className="mb-4">
            <button
              type="button"
              onClick={() => setShowMoreDetails((s) => !s)}
              className="tactile-btn-sm flex w-full items-center justify-between rounded-xl border border-[#1A1715]/12 bg-[#F1ECE1]/60 px-3.5 py-2 text-xs font-medium text-[#1A1715]/85 hover:bg-[#E7DFCE] dark:border-white/12 dark:bg-white/[0.03] dark:text-white/85 dark:hover:bg-white/[0.07] cursor-pointer"
            >
              <span>{showMoreDetails ? t.hideDetails : t.moreDetails}</span>
              {showMoreDetails ? (
                <ChevronUp className="h-4 w-4 text-[#625B54] dark:text-white/70" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[#625B54] dark:text-white/70" aria-hidden="true" />
              )}
            </button>

            {showMoreDetails && (
              <div className="mt-2.5 space-y-3 rounded-xl border border-[#1A1715]/12 bg-[#F1ECE1]/45 p-3.5 text-xs dark:border-white/12 dark:bg-black/50">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="add-phonetic"
                      className="mb-1 block text-[11px] text-[#625B54] dark:text-white/75"
                    >
                      {t.phoneticLabel}
                    </label>
                    <input
                      id="add-phonetic"
                      type="text"
                      dir="ltr"
                      value={phonetic}
                      onChange={(e) => setPhonetic(e.target.value)}
                      placeholder={t.phoneticPlaceholder}
                      className="w-full rounded-lg border border-[#1A1715]/15 bg-[#FFFDF9] px-3 py-2 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/60 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="add-pos"
                      className="mb-1 block text-[11px] text-[#625B54] dark:text-white/75"
                    >
                      {t.partOfSpeechLabel}
                    </label>
                    <input
                      id="add-pos"
                      type="text"
                      dir="ltr"
                      value={partOfSpeech}
                      onChange={(e) => setPartOfSpeech(e.target.value)}
                      placeholder={t.partOfSpeechPlaceholder}
                      className="w-full rounded-lg border border-[#1A1715]/15 bg-[#FFFDF9] px-3 py-2 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/60 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="add-example"
                    className="mb-1 block text-[11px] text-[#625B54] dark:text-white/75"
                  >
                    {t.exampleLabel}
                  </label>
                  <input
                    id="add-example"
                    type="text"
                    dir="auto"
                    value={example}
                    onChange={(e) => setExample(e.target.value)}
                    placeholder={t.examplePlaceholder}
                    className="w-full rounded-lg border border-[#1A1715]/15 bg-[#FFFDF9] px-3 py-2 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/60 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                  />
                </div>

                {/* Synonyms chips */}
                <div>
                  <label
                    htmlFor="add-syn-input"
                    className="mb-1 block text-[11px] text-[#625B54] dark:text-white/75"
                  >
                    {t.synonyms}
                  </label>
                  {synonyms.length > 0 && (
                    <div className="mb-1.5 flex flex-wrap gap-1.5">
                      {synonyms.map((syn) => (
                        <span
                          key={syn}
                          dir="ltr"
                          className="inline-flex items-center gap-1 rounded-md border border-[#B45309]/25 bg-[#FEF3C7] px-2 py-0.5 text-[11px] text-[#92400E] dark:border-[#facc15]/35 dark:bg-[#facc15]/12 dark:text-[#fef08a]"
                        >
                          <span>{syn}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setSynonyms((prev) => prev.filter((x) => x !== syn))
                            }
                            aria-label={`${t.deleteAria} ${syn}`}
                            className="tactile-btn-sm text-[#92400E]/75 hover:text-[#1A1715] dark:text-[#fef08a]/75 dark:hover:text-white cursor-pointer"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    <input
                      id="add-syn-input"
                      type="text"
                      dir="ltr"
                      value={synInput}
                      onChange={(e) => setSynInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitSynTag();
                        }
                      }}
                      placeholder={t.synonymsInputPlaceholder}
                      className="flex-1 rounded-lg border border-[#1A1715]/15 bg-[#FFFDF9] px-3 py-1.5 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/60 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={commitSynTag}
                      className="tactile-btn-sm rounded-lg border border-[#1A1715]/15 bg-[#F1ECE1] px-2.5 py-1.5 text-[11px] font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/20 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12] cursor-pointer"
                    >
                      {t.addTagBtn}
                    </button>
                  </div>
                </div>

                {/* Antonyms chips */}
                <div>
                  <label
                    htmlFor="add-ant-input"
                    className="mb-1 block text-[11px] text-[#625B54] dark:text-white/75"
                  >
                    {t.antonymsLabel}
                  </label>
                  {antonyms.length > 0 && (
                    <div className="mb-1.5 flex flex-wrap gap-1.5">
                      {antonyms.map((ant) => (
                        <span
                          key={ant}
                          dir="ltr"
                          className="inline-flex items-center gap-1 rounded-md border border-[#0369A1]/25 bg-[#E0F2FE] px-2 py-0.5 text-[11px] text-[#0369A1] dark:border-sky-400/35 dark:bg-sky-400/12 dark:text-sky-200"
                        >
                          <span>{ant}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setAntonyms((prev) => prev.filter((x) => x !== ant))
                            }
                            aria-label={`${t.deleteAria} ${ant}`}
                            className="tactile-btn-sm text-[#0369A1]/75 hover:text-[#1A1715] dark:text-sky-200/75 dark:hover:text-white cursor-pointer"
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    <input
                      id="add-ant-input"
                      type="text"
                      dir="ltr"
                      value={antInput}
                      onChange={(e) => setAntInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitAntTag();
                        }
                      }}
                      placeholder={t.antonymsInputPlaceholder}
                      className="flex-1 rounded-lg border border-[#1A1715]/15 bg-[#FFFDF9] px-3 py-1.5 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/60 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={commitAntTag}
                      className="tactile-btn-sm rounded-lg border border-[#1A1715]/15 bg-[#F1ECE1] px-2.5 py-1.5 text-[11px] font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/20 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12] cursor-pointer"
                    >
                      {t.addTagBtn}
                    </button>
                  </div>
                </div>

                {/* Personal notes */}
                <div>
                  <label
                    htmlFor="add-notes"
                    className="mb-1 block text-[11px] text-[#625B54] dark:text-white/75"
                  >
                    {t.notesLabel}
                  </label>
                  <textarea
                    id="add-notes"
                    rows={2}
                    dir="auto"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={t.notesPlaceholder}
                    className="w-full resize-y rounded-lg border border-[#1A1715]/15 bg-[#FFFDF9] px-3 py-2 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/60 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={adding}
            onClick={handleAddSingle}
            className="tactile-btn min-h-[46px] w-full rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] py-3 text-sm font-bold text-[#1A1715] dark:text-black hover:brightness-105 disabled:opacity-50 cursor-pointer"
          >
            {adding ? '...' : t.addCard}
          </button>

          {formError && (
            <p role="alert" className="mt-2.5 text-xs text-rose-700 dark:text-[#fca5a5]">
              {formError}
            </p>
          )}

          {/* Utility Actions: Bulk Add + Auto Categorize + PDF + JSON + CSV */}
          <div className="mt-5 space-y-2.5 border-t border-[#1A1715]/10 dark:border-white/[0.08] pt-5">
            <button
              type="button"
              onClick={() => {
                setShowBulk((s) => !s);
                setBulkMessage(null);
              }}
              className="tactile-btn flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-dashed border-[#1A1715]/22 bg-[#F1ECE1]/55 py-2.5 text-xs font-medium text-[#B45309] hover:bg-[#FEF3C7]/70 dark:border-white/25 dark:bg-white/[0.03] dark:text-[#fef08a] dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.bulkToggle}</span>
            </button>

            {showBulk && (
              <div className="rounded-xl border border-[#1A1715]/12 bg-[#F1ECE1]/55 p-3.5 dark:border-white/15 dark:bg-black/55">
                <p className="mb-2 text-[11px] leading-relaxed text-[#625B54] dark:text-white/75">
                  {t.bulkFormatHint}
                </p>
                <textarea
                  rows={5}
                  dir="auto"
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder="apple - سیب&#10;resilient - تاب‌آور"
                  className="mb-2.5 w-full resize-y rounded-lg border border-[#1A1715]/15 bg-[#FFFDF9] p-2.5 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/15 dark:bg-black/60 dark:text-white dark:placeholder:text-white/40 dark:focus:border-[#facc15] focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={handleBulkSubmit}
                    className="tactile-btn-sm min-h-[38px] rounded-full bg-[#1A1715] py-2 text-xs font-semibold text-[#FFFDF9] hover:bg-[#1A1715]/90 dark:bg-white dark:text-black dark:hover:bg-white/90 disabled:opacity-50 cursor-pointer"
                  >
                    {bulkBusy ? '...' : t.bulkConfirm}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowBulk(false);
                      setBulkText('');
                      setBulkMessage(null);
                    }}
                    className="tactile-btn-sm min-h-[38px] rounded-full border border-[#1A1715]/15 bg-[#FFFDF9] py-2 text-xs text-[#625B54] hover:bg-[#E7DFCE] hover:text-[#1A1715] dark:border-white/15 dark:bg-white/[0.05] dark:text-white/85 dark:hover:bg-white/[0.1] cursor-pointer"
                  >
                    {t.cancel}
                  </button>
                </div>
                {bulkMessage && (
                  <p className="mt-2.5 text-xs text-[#B45309] dark:text-[#fde047]">{bulkMessage}</p>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={autoBusy}
              onClick={handleAutoCategorizeClick}
              className="tactile-btn flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-dashed border-[#1A1715]/22 bg-[#F1ECE1]/55 py-2.5 text-xs font-medium text-[#92400E] hover:bg-[#FEF3C7]/70 dark:border-white/25 dark:bg-white/[0.03] dark:text-[#fbbf24] dark:hover:bg-white/[0.06] disabled:opacity-50 cursor-pointer"
            >
              <Tags className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.autoCategorizeBtn}</span>
            </button>

            {autoMsg && (
              <p className="text-center text-xs text-[#625B54] dark:text-white/75">{autoMsg}</p>
            )}

            {/* Bulk Auto-Enrich Incomplete Cards */}
            <div className="space-y-2 rounded-2xl border border-[#B45309]/22 bg-[#FEF3C7]/45 p-3 dark:border-[#facc15]/20 dark:bg-[#facc15]/[0.04]">
              {!bulkEnrichRunning ? (
                <button
                  type="button"
                  disabled={!isOnline || bulkEnrichCandidates.length === 0}
                  onClick={() => void handleStartBulkEnrich()}
                  className="tactile-btn flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-[#B45309]/30 bg-[#FEF3C7] px-3 py-2 text-xs font-semibold text-[#92400E] hover:bg-[#FDE68A]/80 dark:border-[#facc15]/35 dark:bg-[#facc15]/10 dark:text-[#fef08a] dark:hover:bg-[#facc15]/20 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {bulkEnrichCandidates.length > 0
                      ? t.bulkEnrichBtn(bulkEnrichCandidates.length)
                      : t.bulkEnrichAllDone}
                  </span>
                </button>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#92400E] dark:text-[#fef08a] font-mono-nums">
                      {t.bulkEnrichProgress(bulkEnrichDone, bulkEnrichTotal)}
                    </span>
                    <button
                      type="button"
                      onClick={handlePauseBulkEnrich}
                      className="tactile-btn-sm inline-flex min-h-[30px] items-center gap-1 rounded-full border border-[#1A1715]/15 bg-[#FFFDF9] px-2.5 py-1 text-[11px] font-medium text-[#1A1715] hover:bg-[#F1ECE1] dark:border-white/20 dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.15] cursor-pointer"
                    >
                      <Pause className="h-3 w-3" aria-hidden="true" />
                      <span>{t.bulkEnrichPause}</span>
                    </button>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1A1715]/10 dark:bg-white/10">
                    <div
                      style={{
                        width: `${
                          bulkEnrichTotal > 0
                            ? Math.min(100, Math.round((bulkEnrichDone / bulkEnrichTotal) * 100))
                            : 0
                        }%`,
                      }}
                      className="h-full rounded-full bg-gradient-to-r from-[#D97706] to-[#F59E0B] dark:from-[#fde047] dark:to-[#f59e0b] transition-all duration-300"
                    />
                  </div>
                  <p className="text-[11px] text-[#625B54] dark:text-white/75 font-mono-nums">
                    {bulkEnrichWaitSecs > 0
                      ? t.bulkEnrichRateLimitWait(bulkEnrichWaitSecs)
                      : t.bulkEnrichCounts(bulkEnrichEnriched, bulkEnrichSkipped)}
                  </p>
                </div>
              )}

              {!isOnline && (
                <p className="text-center text-[11px] text-[#92400E] dark:text-amber-300/90">
                  {t.bulkEnrichOfflineNotice}
                </p>
              )}

              {bulkEnrichNotice && (
                <p className="text-center text-[11px] text-[#625B54] dark:text-white/80">
                  {bulkEnrichNotice}
                </p>
              )}

              {!bulkEnrichRunning && noExtraIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleRetrySkippedEnrich}
                  className="tactile-btn-sm flex min-h-[32px] w-full items-center justify-center gap-1.5 rounded-full border border-[#1A1715]/12 bg-[#FFFDF9]/80 px-3 py-1 text-[11px] text-[#625B54] hover:bg-[#F1ECE1] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.03] dark:text-white/75 dark:hover:bg-white/[0.08] dark:hover:text-white cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>{t.bulkEnrichRetrySkipped(noExtraIds.size)}</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onExportPdf}
              className="tactile-btn flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-[#1A1715]/15 bg-[#F1ECE1]/60 py-2.5 text-xs font-medium text-[#1A1715]/90 hover:bg-[#E7DFCE] hover:text-[#1A1715] dark:border-white/15 dark:bg-white/[0.04] dark:text-white/90 dark:hover:bg-white/[0.1] dark:hover:text-white cursor-pointer"
            >
              <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.exportPdf}</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={cards.length === 0}
                onClick={() => exportCardsAsJson(cards)}
                className="tactile-btn-sm flex min-h-[38px] items-center justify-center gap-1.5 rounded-full border border-[#1A1715]/15 bg-[#F1ECE1]/60 px-3 py-2 text-xs font-medium text-[#1A1715]/90 hover:bg-[#E7DFCE] hover:text-[#1A1715] dark:border-white/15 dark:bg-white/[0.04] dark:text-white/90 dark:hover:bg-white/[0.1] dark:hover:text-white disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <DatabaseBackup className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.backupJson}</span>
              </button>
              <button
                type="button"
                disabled={cards.length === 0}
                onClick={() => exportCardsAsCsv(cards)}
                className="tactile-btn-sm flex min-h-[38px] items-center justify-center gap-1.5 rounded-full border border-[#1A1715]/15 bg-[#F1ECE1]/60 px-3 py-2 text-xs font-medium text-[#1A1715]/90 hover:bg-[#E7DFCE] hover:text-[#1A1715] dark:border-white/15 dark:bg-white/[0.04] dark:text-white/90 dark:hover:bg-white/[0.1] dark:hover:text-white disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.exportCsv}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: High-Contrast Vocabulary Library + Power Filters */}
        <div id="library-section" className="scroll-mt-24 lg:col-span-7">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-[#1A1715] dark:text-white">{t.libraryTitle}</h2>
              <p className="mt-0.5 text-xs font-medium text-[#625B54] dark:text-white/75 font-mono-nums">
                {t.cardsCount(filteredCount)}
                {filteredCount !== cards.length ? ` / ${cards.length}` : ''}
              </p>
            </div>

            {/* Instant Library Search with Cosmic Focus Glow */}
            <div
              className="library-search-wrap group w-full sm:w-64"
              data-active={searchQuery.trim().length > 0 ? 'true' : 'false'}
            >
              <div className="relative rounded-full bg-[#FFFDF9] dark:bg-[#090c14]">
                <Search
                  className={`pointer-events-none absolute top-1/2 start-3 h-3.5 w-3.5 -translate-y-1/2 transition-all duration-200 ${
                    searchQuery.trim().length > 0
                      ? 'scale-105 text-[#B45309] dark:text-[#fde047] drop-shadow-[0_0_6px_rgba(217,119,6,0.45)] dark:drop-shadow-[0_0_6px_rgba(250,204,21,0.7)]'
                      : 'text-[#8A8177] group-focus-within:scale-105 group-focus-within:text-[#B45309] dark:text-white/65 dark:group-focus-within:text-[#fde047] dark:group-focus-within:drop-shadow-[0_0_6px_rgba(250,204,21,0.7)]'
                  }`}
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.searchPlaceholder}
                  className="min-h-[38px] w-full rounded-full bg-[#F1ECE1]/45 py-2 ps-9 pe-3 text-xs text-[#1A1715] placeholder:text-[#8A8177] dark:bg-white/[0.04] dark:text-white dark:placeholder:text-white/60 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Filter & Sort Bar */}
          <div className="mb-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <select
              aria-label={t.categoryFieldLabel}
              value={libCategoryFilter}
              onChange={(e) => setLibCategoryFilter(e.target.value)}
              className="min-h-[38px] rounded-xl border border-[#1A1715]/16 bg-[#FFFDF9] px-3 py-1.5 text-xs font-medium text-[#1A1715] focus:border-[#B45309] dark:border-white/20 dark:bg-[#0c0e16] dark:text-white dark:focus:border-[#facc15] focus:outline-none"
            >
              <option value="__all__">{t.filterCategoryAll}</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {formatCategoryName(cat, lang)}
                </option>
              ))}
              <option value="__nocat__">{t.noCategory}</option>
            </select>

            <select
              aria-label={t.statusAll}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="min-h-[38px] rounded-xl border border-[#1A1715]/16 bg-[#FFFDF9] px-3 py-1.5 text-xs font-medium text-[#1A1715] focus:border-[#B45309] dark:border-white/20 dark:bg-[#0c0e16] dark:text-white dark:focus:border-[#facc15] focus:outline-none"
            >
              <option value="all">{t.statusAll}</option>
              <option value="due">{t.statusDue}</option>
              <option value="learning">{t.statusLearning}</option>
              <option value="mastered">{t.statusMastered}</option>
              <option value="hardest">{t.statusHardest}</option>
              <option value="missing">{t.statusMissing}</option>
            </select>

            <select
              aria-label={t.sortNewest}
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value as SortOption)}
              className="min-h-[38px] rounded-xl border border-[#1A1715]/16 bg-[#FFFDF9] px-3 py-1.5 text-xs font-medium text-[#1A1715] focus:border-[#B45309] dark:border-white/20 dark:bg-[#0c0e16] dark:text-white dark:focus:border-[#facc15] focus:outline-none"
            >
              <option value="newest">{t.sortNewest}</option>
              <option value="az">{t.sortAZ}</option>
              <option value="least_reviewed">{t.sortLeastReviewed}</option>
              <option value="most_missed">{t.sortMostMissed}</option>
            </select>
          </div>

          {groupedCards.length === 0 ? (
            <div className="rounded-2xl border border-[#1A1715]/10 bg-[#FFFDF9] p-10 text-center text-sm text-[#625B54] dark:border-white/12 dark:bg-white/[0.03] dark:text-white/75">
              {hasFiltersActive ? t.searchNoResults : t.hintNoCards}
            </div>
          ) : (
            <div className="space-y-6">
              {visibleGroups.map((group) => (
                <div key={group.category}>
                  <div className="mb-2 flex items-center justify-between border-b border-[#1A1715]/14 dark:border-white/15 pb-2 text-xs">
                    <span className="font-semibold text-[#B45309] dark:text-[#fef08a]">
                      {group.category}
                    </span>
                    <span className="font-mono-nums font-medium text-[#625B54] dark:text-white/80">
                      {group.total}
                    </span>
                  </div>

                  <div className="divide-y divide-[#1A1715]/[0.08] dark:divide-white/[0.08]">
                    {group.items.map((card) => {
                      const rowStage = getYellowStageStyle(card.reviewCount);
                      const isMastered = Boolean(card.mastered);
                      const isDue = !isMastered && isCardDueForReview(card);
                      const missingDetails = isCardMissingDetails(card);

                      return (
                        <div
                          key={card.id}
                          className="group flex items-center justify-between gap-2.5 py-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span
                                aria-hidden="true"
                                style={{
                                  backgroundColor: isMastered
                                    ? '#0284c7'
                                    : rowStage.mid,
                                  boxShadow: isMastered
                                    ? '0 0 8px rgba(56,189,248,0.65)'
                                    : `0 0 8px ${rowStage.glow}`,
                                }}
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                              />
                              <span
                                dir="ltr"
                                className="font-semibold text-[#1A1715] dark:text-white text-sm sm:text-[15px]"
                              >
                                {card.word}
                              </span>
                              {card.phonetic && (
                                <span
                                  dir="ltr"
                                  className="font-mono-nums text-[11px] text-[#8A8177] dark:text-white/65"
                                >
                                  {card.phonetic}
                                </span>
                              )}
                              <span aria-hidden="true" className="text-[#8A8177]/65 dark:text-white/40">
                                —
                              </span>
                              <span dir="auto" className="text-sm text-[#625B54] dark:text-white/85">
                                {card.meaning}
                              </span>
                              <span aria-hidden="true" className="text-[#8A8177]/60 dark:text-white/35 text-xs">
                                ·
                              </span>
                              <span
                                className={`font-mono-nums text-xs font-semibold ${
                                  isMastered ? 'text-[#0369A1] dark:text-sky-300' : 'text-[#B45309] dark:text-[#fde047]'
                                }`}
                              >
                                {isMastered
                                  ? `${MASTERY_THRESHOLD}/${MASTERY_THRESHOLD}`
                                  : `${card.reviewCount || 0}/${MASTERY_THRESHOLD}`}
                              </span>
                              {isMastered && (
                                <span className="text-[11px] font-medium text-[#0369A1] dark:text-sky-300">
                                  · {t.masteredBadge}
                                </span>
                              )}
                              {isDue && (
                                <span className="text-[11px] font-medium text-[#92400E] dark:text-amber-300">
                                  · {t.dueNowBadge}
                                </span>
                              )}
                              {(card.lapseCount || 0) > 0 && (
                                <span className="text-[11px] text-rose-700 dark:text-rose-300 font-mono-nums">
                                  · {t.lapsesCount(card.lapseCount || 0)}
                                </span>
                              )}
                            </div>

                            {card.example && (
                              <p
                                dir="auto"
                                className="mt-1 truncate text-xs text-[#8A8177] dark:text-white/60 italic"
                              >
                                “{card.example}”
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => speakWord(card.word)}
                              aria-label={t.pronounceAria}
                              className="tactile-btn-sm inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#625B54] hover:bg-[#1A1715]/[0.06] hover:text-[#1A1715] dark:text-white/75 dark:hover:bg-white/[0.08] dark:hover:text-white cursor-pointer"
                            >
                              <Volume2 className="h-4 w-4" aria-hidden="true" />
                            </button>

                            {missingDetails && (
                              <button
                                type="button"
                                disabled={enrichingRowId === card.id}
                                onClick={() => void handleQuickEnrichRow(card)}
                                aria-label={t.enrichRowAria}
                                title={t.enrichRowAria}
                                className="tactile-btn-sm inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#B45309] hover:bg-[#FEF3C7] hover:text-[#92400E] dark:text-[#fde047]/85 dark:hover:bg-white/[0.08] dark:hover:text-[#fef08a] disabled:opacity-50 cursor-pointer"
                              >
                                {enrichingRowId === card.id ? (
                                  <Loader2
                                    className="h-4 w-4 animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Wand2 className="h-4 w-4" aria-hidden="true" />
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                onFocusCard(card.id);
                                document
                                  .getElementById('orbit-stage')
                                  ?.scrollIntoView({ behavior: 'smooth' });
                              }}
                              aria-label={t.focusAria}
                              className="tactile-btn-sm inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#625B54] hover:bg-[#1A1715]/[0.06] hover:text-[#B45309] dark:text-white/75 dark:hover:bg-white/[0.08] dark:hover:text-[#fde047] cursor-pointer"
                            >
                              <Orbit className="h-4 w-4" aria-hidden="true" />
                            </button>

                            <button
                              type="button"
                              onClick={() => openEditModal(card)}
                              aria-label={t.editAria}
                              className="tactile-btn-sm inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#625B54] hover:bg-[#1A1715]/[0.06] hover:text-[#1A1715] dark:text-white/75 dark:hover:bg-white/[0.08] dark:hover:text-white cursor-pointer"
                            >
                              <Pencil className="h-4 w-4" aria-hidden="true" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void onDeleteCard(card.id)}
                              aria-label={t.deleteAria}
                              className="tactile-btn-sm inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#625B54] hover:bg-rose-500/12 hover:text-rose-700 dark:text-white/75 dark:hover:bg-[#eb6052]/20 dark:hover:text-[#fca5a5] cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}

              {hiddenCount > 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() =>
                      setVisibleCount((prev) => prev + INITIAL_VISIBLE_COUNT)
                    }
                    className="tactile-btn min-h-[40px] rounded-full border border-[#1A1715]/16 bg-[#FFFDF9] px-5 py-2 text-xs font-semibold text-[#1A1715] hover:bg-[#F1ECE1] dark:border-white/20 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12] cursor-pointer"
                  >
                    {t.showMoreRemaining(hiddenCount)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleCount(filteredCount)}
                    className="tactile-btn-sm min-h-[40px] rounded-full border border-[#B45309]/30 bg-[#FEF3C7] px-4 py-2 text-xs font-medium text-[#92400E] hover:bg-[#FDE68A]/85 dark:border-[#facc15]/35 dark:bg-[#facc15]/10 dark:text-[#fef08a] dark:hover:bg-[#facc15]/20 cursor-pointer"
                  >
                    {t.showAllBtn}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Rich Card Edit Modal */}
      {editingCard && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.editCardTitle}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setEditingCard(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A1715]/45 dark:bg-black/75 p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] backdrop-blur-sm"
        >
          <div className="liquid-glass max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-[#FFFDF9]/98 p-5 sm:p-6 shadow-[0_24px_80px_rgba(26,23,21,0.22)] dark:bg-[#090b12]/95 dark:shadow-[0_24px_80px_rgba(0,0,0,0.9)]">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-[#1A1715] dark:text-white">
                {t.editCardTitle}
              </h3>
              <button
                type="button"
                onClick={() => setEditingCard(null)}
                aria-label={t.closeCard}
                className="tactile-btn-sm inline-flex h-9 w-9 items-center justify-center rounded-full text-[#625B54] hover:bg-[#1A1715]/[0.06] hover:text-[#1A1715] dark:text-white/75 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Auto-enrich button inside modal */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B45309]/25 bg-[#FEF3C7]/70 px-3 py-2 dark:border-[#facc15]/25 dark:bg-[#facc15]/10">
              <button
                type="button"
                disabled={editEnriching || !editWord.trim()}
                onClick={() => void handleAutoEnrichInModal()}
                className="tactile-btn-sm inline-flex items-center gap-1.5 text-xs font-semibold text-[#92400E] hover:text-[#1A1715] dark:text-[#fef08a] dark:hover:text-white disabled:opacity-50 cursor-pointer"
              >
                {editEnriching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {editEnriching ? t.autoEnriching : t.autoEnrichBtn}
                </span>
              </button>
              {editEnrichMsg && (
                <span className="text-[11px] text-[#625B54] dark:text-white/85">{editEnrichMsg}</span>
              )}
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="edit-word"
                    className="mb-1 block text-[#625B54] dark:text-white/80"
                  >
                    {t.wordFieldLabel}
                  </label>
                  <input
                    id="edit-word"
                    type="text"
                    dir="ltr"
                    value={editWord}
                    onChange={(e) => setEditWord(e.target.value)}
                    className="w-full rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3 py-2 text-sm text-[#1A1715] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:focus:border-[#facc15] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-category"
                    className="mb-1 block text-[#625B54] dark:text-white/80"
                  >
                    {t.categoryFieldLabel}
                  </label>
                  <select
                    id="edit-category"
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    className="w-full rounded-xl border border-[#1A1715]/16 bg-[#FFFDF9] px-3 py-2.5 text-xs text-[#1A1715] focus:border-[#B45309] dark:border-white/20 dark:bg-[#0b0d14] dark:text-white dark:focus:border-[#facc15] focus:outline-none"
                  >
                    <option value="">{t.noCategory}</option>
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {formatCategoryName(cat, lang)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="edit-meaning"
                  className="mb-1 block text-[#625B54] dark:text-white/80"
                >
                  {t.meaningFieldLabel}
                </label>
                <input
                  id="edit-meaning"
                  type="text"
                  dir="auto"
                  value={editMeaning}
                  onChange={(e) => setEditMeaning(e.target.value)}
                  className="w-full rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3 py-2 text-sm text-[#1A1715] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:focus:border-[#facc15] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="edit-phonetic"
                    className="mb-1 block text-[#625B54] dark:text-white/80"
                  >
                    {t.phoneticLabel}
                  </label>
                  <input
                    id="edit-phonetic"
                    type="text"
                    dir="ltr"
                    value={editPhonetic}
                    onChange={(e) => setEditPhonetic(e.target.value)}
                    placeholder={t.phoneticPlaceholder}
                    className="w-full rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3 py-2 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-pos"
                    className="mb-1 block text-[#625B54] dark:text-white/80"
                  >
                    {t.partOfSpeechLabel}
                  </label>
                  <input
                    id="edit-pos"
                    type="text"
                    dir="ltr"
                    value={editPos}
                    onChange={(e) => setEditPos(e.target.value)}
                    placeholder={t.partOfSpeechPlaceholder}
                    className="w-full rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3 py-2 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="edit-example"
                  className="mb-1 block text-[#625B54] dark:text-white/80"
                >
                  {t.exampleLabel}
                </label>
                <input
                  id="edit-example"
                  type="text"
                  dir="auto"
                  value={editExample}
                  onChange={(e) => setEditExample(e.target.value)}
                  placeholder={t.examplePlaceholder}
                  className="w-full rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3 py-2 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                />
              </div>

              {/* Edit Synonyms */}
              <div>
                <label
                  htmlFor="edit-syn-input"
                  className="mb-1 block text-[#625B54] dark:text-white/80"
                >
                  {t.synonyms}
                </label>
                {editSynonyms.length > 0 && (
                  <div className="mb-1.5 flex flex-wrap gap-1.5">
                    {editSynonyms.map((syn) => (
                      <span
                        key={syn}
                        dir="ltr"
                        className="inline-flex items-center gap-1 rounded-md border border-[#B45309]/25 bg-[#FEF3C7] px-2 py-0.5 text-[11px] text-[#92400E] dark:border-[#facc15]/35 dark:bg-[#facc15]/12 dark:text-[#fef08a]"
                      >
                        <span>{syn}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditSynonyms((prev) => prev.filter((x) => x !== syn))
                          }
                          aria-label={`${t.deleteAria} ${syn}`}
                          className="tactile-btn-sm text-[#92400E]/75 hover:text-[#1A1715] dark:text-[#fef08a]/75 dark:hover:text-white cursor-pointer"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex gap-1.5">
                  <input
                    id="edit-syn-input"
                    type="text"
                    dir="ltr"
                    value={editSynInput}
                    onChange={(e) => setEditSynInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitEditSyn();
                      }
                    }}
                    placeholder={t.synonymsInputPlaceholder}
                    className="flex-1 rounded-lg border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3 py-1.5 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={commitEditSyn}
                    className="tactile-btn-sm rounded-lg border border-[#1A1715]/16 bg-[#F1ECE1] px-2.5 py-1.5 text-[11px] font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/20 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12] cursor-pointer"
                  >
                    {t.addTagBtn}
                  </button>
                </div>
              </div>

              {/* Edit Antonyms */}
              <div>
                <label
                  htmlFor="edit-ant-input"
                  className="mb-1 block text-[#625B54] dark:text-white/80"
                >
                  {t.antonymsLabel}
                </label>
                {editAntonyms.length > 0 && (
                  <div className="mb-1.5 flex flex-wrap gap-1.5">
                    {editAntonyms.map((ant) => (
                      <span
                        key={ant}
                        dir="ltr"
                        className="inline-flex items-center gap-1 rounded-md border border-[#0369A1]/25 bg-[#E0F2FE] px-2 py-0.5 text-[11px] text-[#0369A1] dark:border-sky-400/35 dark:bg-sky-400/12 dark:text-sky-200"
                      >
                        <span>{ant}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditAntonyms((prev) => prev.filter((x) => x !== ant))
                          }
                          aria-label={`${t.deleteAria} ${ant}`}
                          className="tactile-btn-sm text-[#0369A1]/75 hover:text-[#1A1715] dark:text-sky-200/75 dark:hover:text-white cursor-pointer"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex gap-1.5">
                  <input
                    id="edit-ant-input"
                    type="text"
                    dir="ltr"
                    value={editAntInput}
                    onChange={(e) => setEditAntInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitEditAnt();
                      }
                    }}
                    placeholder={t.antonymsInputPlaceholder}
                    className="flex-1 rounded-lg border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3 py-1.5 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={commitEditAnt}
                    className="tactile-btn-sm rounded-lg border border-[#1A1715]/16 bg-[#F1ECE1] px-2.5 py-1.5 text-[11px] font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/20 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12] cursor-pointer"
                  >
                    {t.addTagBtn}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="edit-notes"
                  className="mb-1 block text-[#625B54] dark:text-white/80"
                >
                  {t.notesLabel}
                </label>
                <textarea
                  id="edit-notes"
                  rows={2}
                  dir="auto"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder={t.notesPlaceholder}
                  className="w-full resize-y rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3 py-2 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                />
              </div>

              {editError && (
                <p role="alert" className="text-xs text-rose-700 dark:text-[#fca5a5]">
                  {editError}
                </p>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={editSaving}
                  onClick={() => void handleSaveEditModal()}
                  className="tactile-btn min-h-[42px] flex-1 rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] py-2 text-xs font-bold text-[#1A1715] dark:text-black hover:brightness-105 disabled:opacity-50 cursor-pointer"
                >
                  {editSaving ? '...' : t.save}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingCard(null)}
                  className="tactile-btn min-h-[42px] flex-1 rounded-full border border-[#1A1715]/16 bg-[#F1ECE1]/70 py-2 text-xs font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/20 dark:bg-white/[0.05] dark:text-white dark:hover:bg-white/[0.1] cursor-pointer"
                >
                  {t.cancel}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
});
