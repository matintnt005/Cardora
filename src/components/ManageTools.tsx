import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowUpDown,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  DatabaseBackup,
  FileDown,
  FileSpreadsheet,
  HelpCircle,
  Layers,
  Lightbulb,
  Link2,
  Loader2,
  Orbit,
  Pause,
  Pencil,
  Plus,
  RefreshCw,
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
  isCardDueForReview,
  isCardMissingDetails,
  lookupEnglishWord,
  mergeMeanings,
  needsEnrichment,
  parseBulkEntry,
  sanitizePhonetic,
  type ParsedBulkEntry,
} from '../lib/speechAndUtils';
import { speakWord, stopAllAudio } from '../lib/audioController';
import {
  appendCollocationsToNotes,
  CollocationsError,
  fetchCollocations,
} from '../lib/collocations';
import {
  ALL_EXPORT_LEVELS,
  UNCATEGORIZED_KEY,
  exportFilteredCardsAsCsv,
  exportFilteredCardsAsJson,
  filterExportCards,
  type ExportLevelKey,
} from '../lib/exportUtils';
import { getYellowStageStyle } from './OrbitalStage';
import { CardoraWheelSelect } from './CardoraWheelSelect';
import { MorphingSearchBar } from './MorphingSearchBar';
import { MeaningChipField, MeaningDisplay } from './MeaningPills';
import { joinMeanings, splitMeanings } from '../lib/meanings';

interface ManageToolsProps {
  uid: string;
  lang: Lang;
  voiceGender?: 'female' | 'male';
  cards: VocabCard[];
  categories: string[];
  activeCategory: string;
  onAddCard: (
    word: string,
    meaning: string,
    category: string | null,
    extras?: CardExtrasInput
  ) => Promise<void>;
  onAddCategories: (names: string[]) => Promise<string[]>;
  onBulkAdd: (
    items: Array<
      { word: string; meaning: string; category: string | null } & CardExtrasInput
    >
  ) => Promise<void>;
  onUpdateCard: (cardId: string, patch: CardMutableFields) => Promise<void>;
  onBulkEnrich: (
    items: Array<{ cardId: string; patch: CardMutableFields }>
  ) => Promise<void>;
  onDeleteCard: (cardId: string) => Promise<void>;
  onAutoCategorize: (
    onProgress: (done: number, total: number) => void
  ) => Promise<{ done: number; none: boolean }>;
  onExportPdf: (
    filteredCards: VocabCard[],
    filterSummary?: string,
    onProgress?: (current: number, total: number) => void
  ) => Promise<void>;
  onFocusCard: (cardId: string) => void;
  onOpenReorderCategories?: () => void;
  editCardRequest?: { cardId: string; tick: number } | null;
}

type ActionHubPanel = 'bulk' | 'smart' | 'export' | null;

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
  voiceGender = 'female',
  cards,
  categories,
  activeCategory,
  onAddCard,
  onAddCategories,
  onBulkAdd,
  onUpdateCard,
  onBulkEnrich,
  onDeleteCard,
  onAutoCategorize,
  onExportPdf,
  onFocusCard,
  onOpenReorderCategories,
  editCardRequest,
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
  const [mnemonic, setMnemonic] = useState('');
  const [addCollocStatus, setAddCollocStatus] = useState<
    'idle' | 'loading' | 'added' | 'none' | 'offline' | 'error'
  >('idle');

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

  // Action Hub active panel (all closed by default)
  const [activeHubPanel, setActiveHubPanel] = useState<ActionHubPanel>(null);

  // Bulk add state
  const [bulkText, setBulkText] = useState('');
  const [bulkDefaultCat, setBulkDefaultCat] = useState<string>(() =>
    activeCategory !== '__all__' && activeCategory !== '__nocat__' ? activeCategory : ''
  );
  const [bulkCatTouched, setBulkCatTouched] = useState(false);
  const [bulkAddingNewCat, setBulkAddingNewCat] = useState(false);
  const [bulkNewCatName, setBulkNewCatName] = useState('');
  const [bulkNewCatBusy, setBulkNewCatBusy] = useState(false);
  const [bulkMergeExisting, setBulkMergeExisting] = useState(true);
  const [bulkShowGuide, setBulkShowGuide] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<{
    text: string;
    kind: 'success' | 'error' | 'info';
  } | null>(null);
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
  const [includeAlreadyEnriched, setIncludeAlreadyEnriched] = useState(false);
  const enrichAbortRef = useRef(false);
  const unmountedRef = useRef(false);

  // Unified Export Filter Panel state
  const [exportPanelOpen, setExportPanelOpen] = useState(false);
  const [exportSelectedCats, setExportSelectedCats] = useState<'all' | string[]>('all');
  const [exportSelectedLevels, setExportSelectedLevels] = useState<'all' | ExportLevelKey[]>('all');
  const [pdfExporting, setPdfExporting] = useState(false);
  const [pdfProgress, setPdfProgress] = useState<{ current: number; total: number } | null>(null);

  // Library highlight state for "Show in Library"
  const [highlightedCardId, setHighlightedCardId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const lastHandledEditTickRef = useRef<number>(0);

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
  const [editMnemonic, setEditMnemonic] = useState('');
  const [editCollocStatus, setEditCollocStatus] = useState<
    'idle' | 'loading' | 'added' | 'none' | 'offline' | 'error'
  >('idle');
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

  // Keep Bulk Add default category synced unless user changed it manually
  useEffect(() => {
    if (bulkCatTouched) return;
    if (activeCategory !== '__all__' && activeCategory !== '__nocat__') {
      setBulkDefaultCat(activeCategory);
    } else {
      setBulkDefaultCat('');
    }
  }, [activeCategory, bulkCatTouched]);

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

  // Abort bulk enrich loop and stop audio cleanly on unmount
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      enrichAbortRef.current = true;
      stopAllAudio();
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
    };
  }, []);

  // Reset progressive list window when filters/sort change
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  }, [debouncedSearchQuery, libCategoryFilter, statusFilter, sortOption]);

  // Close edit modal on Escape and stop any active audio
  useEffect(() => {
    if (!editingCard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopAllAudio();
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
    const m = joinMeanings(splitMeanings(meaning));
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
    if (mnemonic.trim()) extras.mnemonic = mnemonic.trim().slice(0, 300);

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
      setMnemonic('');
      setAddCollocStatus('idle');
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

  const bulkAnalysis = useMemo(() => {
    const defaultCat = bulkDefaultCat.trim() || null;
    const cardByWord = new Map<string, VocabCard>();
    for (const c of cards) {
      const k = c.word.trim().toLowerCase();
      if (k && !cardByWord.has(k)) cardByWord.set(k, c);
    }

    const lines = bulkText.split('\n');
    const consolidatedMap = new Map<
      string,
      {
        entry: ParsedBulkEntry;
        mode: 'new' | 'update';
        matchedCard?: VocabCard;
      }
    >();
    const consolidatedOrder: string[] = [];
    const newCats = new Set<string>();
    let skipped = 0;

    for (const line of lines) {
      if (!line.trim()) continue;
      const entry = parseBulkEntry(line, defaultCat);
      if (!entry) {
        skipped++;
        continue;
      }
      const key = entry.word.trim().toLowerCase();
      const matchedCard = bulkMergeExisting ? cardByWord.get(key) : undefined;

      const existingBatch = consolidatedMap.get(key);
      if (existingBatch) {
        const mergedMeaning = mergeMeanings(existingBatch.entry.meaning, entry.meaning);
        const mergedMeanings = splitMeanings(mergedMeaning);
        const mergedSyns = mergeUniqueWords(existingBatch.entry.synonyms, entry.synonyms, 24);
        const mergedAnts = mergeUniqueWords(existingBatch.entry.antonyms, entry.antonyms, 16);
        const chosenCat = entry.hasInlineCategory
          ? entry.category
          : existingBatch.entry.hasInlineCategory
          ? existingBatch.entry.category
          : entry.category || existingBatch.entry.category;
        existingBatch.entry = {
          word: existingBatch.entry.word,
          meaning: mergedMeaning,
          meanings: mergedMeanings,
          synonyms: mergedSyns,
          antonyms: mergedAnts,
          category: chosenCat,
          hasInlineCategory:
            existingBatch.entry.hasInlineCategory || entry.hasInlineCategory,
        };
        if (chosenCat) newCats.add(chosenCat);
        continue;
      }

      if (!matchedCard && !entry.meaning) {
        skipped++;
        continue;
      }

      if (entry.category) newCats.add(entry.category);
      consolidatedMap.set(key, {
        entry,
        mode: matchedCard ? 'update' : 'new',
        matchedCard,
      });
      consolidatedOrder.push(key);
    }

    const previewItems = consolidatedOrder.map((k) => consolidatedMap.get(k)!);
    let newCount = 0;
    let updateCount = 0;
    let meanCount = 0;
    let hasMultiMeaning = false;
    let synCount = 0;
    let antCount = 0;

    for (const item of previewItems) {
      if (item.mode === 'update') updateCount++;
      else newCount++;
      meanCount += item.entry.meanings.length;
      if (item.entry.meanings.length > 1) hasMultiMeaning = true;
      synCount += item.entry.synonyms.length;
      antCount += item.entry.antonyms.length;
    }

    return {
      previewItems,
      newCount,
      updateCount,
      meanCount,
      hasMultiMeaning,
      skipped,
      synCount,
      antCount,
      catCount: newCats.size,
      categoriesUsed: Array.from(newCats),
      totalValid: newCount + updateCount,
    };
  }, [bulkText, bulkDefaultCat, cards, bulkMergeExisting]);

  const handleCommitBulkNewCategory = async () => {
    const clean = bulkNewCatName.trim().slice(0, 60);
    if (!clean) {
      setBulkAddingNewCat(false);
      setBulkNewCatName('');
      return;
    }
    setBulkNewCatBusy(true);
    try {
      const existing = categories.find(
        (c) => c.trim().toLowerCase() === clean.toLowerCase()
      );
      if (existing) {
        setBulkDefaultCat(existing);
      } else {
        await onAddCategories([clean]);
        setBulkDefaultCat(clean);
      }
      setBulkCatTouched(true);
      setBulkAddingNewCat(false);
      setBulkNewCatName('');
    } finally {
      setBulkNewCatBusy(false);
    }
  };

  const handlePasteBulkSample = () => {
    const sample =
      lang === 'fa'
        ? [
            'luminous | درخشان، نورانی، تابناک | shining, vivid | dark, dim | IELTS',
            'ephemeral - زودگذر، کوتاه‌مدت | syn: brief, transient | ant: permanent | cat: IELTS',
            'luminous | radiant, تابناک | syn: glowing | ant: dull',
          ].join('\n')
        : [
            'luminous | glowing, radiant, bright | shining, vivid | dark, dim | IELTS',
            'ephemeral - short-lived, fleeting | syn: brief, transient | ant: permanent | cat: IELTS',
            'luminous | radiant, shining | syn: glowing | ant: dull',
          ].join('\n');
    setBulkText(sample);
    setBulkMessage(null);
  };

  const handleBulkSubmit = async () => {
    if (!bulkAnalysis.previewItems.length) {
      setBulkMessage({ text: t.bulkEmptyError, kind: 'error' });
      return;
    }

    setBulkBusy(true);
    setBulkMessage(null);
    try {
      // 1. Auto-create any new default/inline categories before cards are saved
      const existingLower = new Set(categories.map((c) => c.trim().toLowerCase()));
      const catsToCreate = bulkAnalysis.categoriesUsed.filter(
        (c) => c.trim() && !existingLower.has(c.trim().toLowerCase())
      );
      if (catsToCreate.length > 0) {
        await onAddCategories(catsToCreate);
      }

      // 2. Build merged updates for matched existing cards & new cards list
      const updateMap = new Map<
        string,
        { card: VocabCard; patch: CardMutableFields }
      >();
      const toAdd: Array<
        { word: string; meaning: string; category: string | null } & CardExtrasInput
      > = [];

      for (const item of bulkAnalysis.previewItems) {
        const { entry, mode, matchedCard } = item;
        if (mode === 'update' && matchedCard) {
          const existingRecord = updateMap.get(matchedCard.id);
          const baseSyns = existingRecord
            ? existingRecord.patch.synonyms ?? matchedCard.synonyms ?? []
            : matchedCard.synonyms ?? [];
          const baseAnts = existingRecord
            ? existingRecord.patch.antonyms ?? matchedCard.antonyms ?? []
            : matchedCard.antonyms ?? [];
          const nextPatch: CardMutableFields = existingRecord
            ? { ...existingRecord.patch }
            : {};

          if (entry.synonyms.length > 0) {
            const mergedSyns = mergeUniqueWords(baseSyns, entry.synonyms, 24);
            if (mergedSyns.length > (matchedCard.synonyms?.length ?? 0)) {
              nextPatch.synonyms = mergedSyns;
            }
          }
          if (entry.antonyms.length > 0) {
            const mergedAnts = mergeUniqueWords(baseAnts, entry.antonyms, 16);
            if (mergedAnts.length > (matchedCard.antonyms?.length ?? 0)) {
              nextPatch.antonyms = mergedAnts;
            }
          }
          if (entry.category && entry.category !== matchedCard.category) {
            nextPatch.category = entry.category;
          }
          const baseMeaning = existingRecord
            ? existingRecord.patch.meaning ?? matchedCard.meaning
            : matchedCard.meaning;
          if (entry.meaning) {
            const mergedMeaning = mergeMeanings(baseMeaning, entry.meaning);
            if (mergedMeaning && mergedMeaning !== matchedCard.meaning) {
              nextPatch.meaning = mergedMeaning;
            }
          }

          if (Object.keys(nextPatch).length > 0) {
            updateMap.set(matchedCard.id, { card: matchedCard, patch: nextPatch });
          }
        } else {
          toAdd.push({
            word: entry.word,
            meaning: entry.meaning,
            category: entry.category,
            ...(entry.synonyms.length > 0 ? { synonyms: entry.synonyms } : {}),
            ...(entry.antonyms.length > 0 ? { antonyms: entry.antonyms } : {}),
          });
        }
      }

      const updates = Array.from(updateMap.entries()).map(([cardId, { patch }]) => ({
        cardId,
        patch,
      }));

      if (!toAdd.length && !updates.length) {
        setBulkMessage({ text: t.bulkNoChangesNotice, kind: 'info' });
        return;
      }

      if (updates.length > 0) {
        await onBulkEnrich(updates);
      }
      if (toAdd.length > 0) {
        await onBulkAdd(toAdd);
      }

      setBulkText('');
      setBulkMessage({
        text: t.bulkResultSummary(toAdd.length, updates.length, bulkAnalysis.skipped),
        kind: 'success',
      });
    } catch {
      setBulkMessage({ text: t.bulkFailed, kind: 'error' });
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

  const closeEditModal = useCallback(() => {
    stopAllAudio();
    setEditingCard(null);
  }, []);

  const openEditModal = useCallback((card: VocabCard) => {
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
    setEditMnemonic(card.mnemonic || '');
    setEditCollocStatus('idle');
    setEditError(null);
    setEditEnrichMsg(null);
  }, []);

  // Open Edit Card Modal directly when requested from active flashcard quick-edit button
  useEffect(() => {
    if (!editCardRequest || editCardRequest.tick <= lastHandledEditTickRef.current) return;
    lastHandledEditTickRef.current = editCardRequest.tick;
    const target = cards.find((c) => c.id === editCardRequest.cardId);
    if (target) {
      openEditModal(target);
    }
  }, [editCardRequest, cards, openEditModal]);

  const handleShowInLibrary = useCallback(
    (card: VocabCard) => {
      stopAllAudio();
      setEditingCard(null);

      // Reset any restrictive category/status filters so the target card is guaranteed visible
      const hiddenByCat =
        (libCategoryFilter === '__nocat__' && Boolean(card.category)) ||
        (libCategoryFilter !== '__all__' &&
          libCategoryFilter !== '__nocat__' &&
          card.category !== libCategoryFilter);
      if (hiddenByCat) {
        setLibCategoryFilter('__all__');
      }

      const hiddenByStatus =
        (statusFilter === 'due' && !isCardDueForReview(card)) ||
        (statusFilter === 'learning' && Boolean(card.mastered)) ||
        (statusFilter === 'mastered' && !card.mastered) ||
        (statusFilter === 'hardest' && (card.lapseCount || 0) <= 0) ||
        (statusFilter === 'missing' && !isCardMissingDetails(card));
      if (hiddenByStatus) {
        setStatusFilter('all');
      }

      // Immediately sync both search inputs so the row appears without debounce delay
      setSearchQuery(card.word);
      setDebouncedSearchQuery(card.word);

      setHighlightedCardId(card.id);
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedCardId((prev) => (prev === card.id ? null : prev));
        highlightTimerRef.current = null;
      }, 1800);

      const scrollToRow = (attemptsLeft: number) => {
        const nodes = document.querySelectorAll<HTMLElement>('#library-section [data-card-id]');
        let match: HTMLElement | null = null;
        for (const el of nodes) {
          if (el.dataset.cardId === card.id) {
            match = el;
            break;
          }
        }
        if (match) {
          match.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else if (attemptsLeft > 0) {
          window.setTimeout(() => scrollToRow(attemptsLeft - 1), 60);
        } else {
          document.getElementById('library-section')?.scrollIntoView({ behavior: 'smooth' });
        }
      };

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          scrollToRow(4);
        });
      });
    },
    [libCategoryFilter, statusFilter]
  );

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
    const m = joinMeanings(splitMeanings(editMeaning));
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
        mnemonic: editMnemonic.trim().slice(0, 300),
      });
      closeEditModal();
    } catch {
      setEditError(t.errNeedBoth);
    } finally {
      setEditSaving(false);
    }
  };

  const handleFetchCollocations = async (
    targetWord: string,
    getCurrentNotes: () => string,
    applyNotes: (next: string) => void,
    setStatus: (s: 'idle' | 'loading' | 'added' | 'none' | 'offline' | 'error') => void
  ) => {
    const clean = targetWord.trim();
    if (!clean) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStatus('offline');
      window.setTimeout(() => {
        if (!unmountedRef.current) setStatus('idle');
      }, 2400);
      return;
    }
    setStatus('loading');
    try {
      const list = await fetchCollocations(clean);
      if (unmountedRef.current) return;
      if (list.length === 0) {
        setStatus('none');
      } else {
        applyNotes(appendCollocationsToNotes(getCurrentNotes(), list));
        setStatus('added');
      }
    } catch (err) {
      if (unmountedRef.current) return;
      if (
        err instanceof CollocationsError &&
        err.message.toLowerCase().includes('network')
      ) {
        setStatus('offline');
      } else {
        setStatus('error');
      }
    }
    window.setTimeout(() => {
      if (!unmountedRef.current) setStatus('idle');
    }, 2400);
  };

  const handleQuickEnrichRow = async (card: VocabCard) => {
    if (enrichingRowId) return;
    setEnrichingRowId(card.id);
    try {
      const result = await lookupEnglishWord(card.word);
      const patch: CardMutableFields = {};
      const cleanPhon = sanitizePhonetic(result.phonetic);
      if (!sanitizePhonetic(card.phonetic) && cleanPhon) patch.phonetic = cleanPhon;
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

  const bulkEnrichSkippedAlready = useMemo(
    () => cards.filter((c) => !needsEnrichment(c)).length,
    [cards]
  );

  const bulkEnrichCandidates = useMemo(
    () =>
      includeAlreadyEnriched
        ? cards
        : cards.filter((c) => !noExtraIds.has(c.id) && needsEnrichment(c)),
    [cards, noExtraIds, includeAlreadyEnriched]
  );

  const exportCategoryOptions = useMemo(() => {
    const hasUncat = cards.some((c) => !c.category || !c.category.trim());
    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const cat of categories) {
      if (cat && !seen.has(cat)) {
        seen.add(cat);
        ordered.push(cat);
      }
    }
    const extra: string[] = [];
    for (const c of cards) {
      if (c.category && c.category.trim() && !seen.has(c.category)) {
        seen.add(c.category);
        extra.push(c.category);
      }
    }
    extra.sort((a, b) => a.localeCompare(b));
    return { list: [...ordered, ...extra], hasUncat };
  }, [cards, categories]);

  const exportMatchedCards = useMemo(
    () =>
      filterExportCards(cards, {
        categories: exportSelectedCats,
        levels: exportSelectedLevels,
      }),
    [cards, exportSelectedCats, exportSelectedLevels]
  );

  const exportActiveFilterCount = useMemo(() => {
    let count = 0;
    if (exportSelectedCats !== 'all') count += exportSelectedCats.length;
    if (exportSelectedLevels !== 'all') count += exportSelectedLevels.length;
    return count;
  }, [exportSelectedCats, exportSelectedLevels]);

  const exportFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (exportSelectedCats !== 'all') {
      const catNames = exportSelectedCats.map((c) =>
        c === UNCATEGORIZED_KEY ? t.exportUncategorized : formatCategoryName(c, lang)
      );
      parts.push(`${t.exportCategoriesLabel}: ${catNames.join(', ')}`);
    }
    if (exportSelectedLevels !== 'all') {
      const labelMap: Record<ExportLevelKey, string> = {
        new: t.exportLevelNew,
        learning: t.exportLevelLearning,
        familiar: t.exportLevelFamiliar,
        mastered: t.exportLevelMastered,
        hard: t.exportLevelHard,
      };
      parts.push(
        `${t.exportLevelsLabel}: ${exportSelectedLevels.map((lv) => labelMap[lv]).join(', ')}`
      );
    }
    return parts.length ? parts.join(' · ') : undefined;
  }, [exportSelectedCats, exportSelectedLevels, lang, t]);

  const toggleExportCategory = useCallback(
    (catKey: string) => {
      const allKeys = exportCategoryOptions.hasUncat
        ? [...exportCategoryOptions.list, UNCATEGORIZED_KEY]
        : [...exportCategoryOptions.list];
      setExportSelectedCats((prev) => {
        if (catKey === '__all__') return 'all';
        const base = prev === 'all' ? [] : prev;
        const exists = base.includes(catKey);
        const next = exists ? base.filter((x) => x !== catKey) : [...base, catKey];
        if (next.length === 0 || (allKeys.length > 0 && next.length === allKeys.length)) {
          return 'all';
        }
        return next;
      });
    },
    [exportCategoryOptions]
  );

  const toggleExportLevel = useCallback((lv: ExportLevelKey | '__all__') => {
    setExportSelectedLevels((prev) => {
      if (lv === '__all__') return 'all';
      const base = prev === 'all' ? [] : prev;
      const exists = base.includes(lv);
      const next = exists ? base.filter((x) => x !== lv) : [...base, lv];
      if (next.length === 0 || next.length === ALL_EXPORT_LEVELS.length) {
        return 'all';
      }
      return next;
    });
  }, []);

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

    const targets = includeAlreadyEnriched
      ? cards
      : cards.filter((c) => !noExtraIds.has(c.id) && needsEnrichment(c));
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
          const cleanIncomingPhonetic = sanitizePhonetic(result.phonetic);
          if (!sanitizePhonetic(card.phonetic) && cleanIncomingPhonetic) {
            patch.phonetic = cleanIncomingPhonetic;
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

    const orderMap = new Map<string, number>();
    categories.forEach((cat, idx) => {
      const label = formatCategoryName(cat, lang);
      if (!orderMap.has(label)) {
        orderMap.set(label, idx);
      }
    });
    const orderedKeys = Object.keys(map).sort((a, b) => {
      if (a === t.noCategory) return 1;
      if (b === t.noCategory) return -1;
      const ai = orderMap.has(a) ? orderMap.get(a)! : Number.MAX_SAFE_INTEGER;
      const bi = orderMap.has(b) ? orderMap.get(b)! : Number.MAX_SAFE_INTEGER;
      return ai - bi || a.localeCompare(b);
    });

    return {
      filteredCount: sorted.length,
      groupedCards: orderedKeys.map((key) => ({ category: key, items: map[key] })),
    };
  }, [cards, categories, debouncedSearchQuery, libCategoryFilter, statusFilter, sortOption, lang, t.noCategory]);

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
                      <span
                        dir="ltr"
                        className={`${
                          lookupData.phonetic ? 'font-phonetic' : 'font-mono-nums'
                        } font-medium text-[#B45309] dark:text-[#fde047]`}
                      >
                        {sanitizePhonetic(lookupData.phonetic) || word.trim()}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          speakWord(word, { audioUrl: lookupData.audioUrl || null, voiceGender })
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
          <div className="mb-3">
            <MeaningChipField
              id="meaning-input"
              lang={lang}
              value={meaning}
              onChange={setMeaning}
              onEnter={handleAddSingle}
              placeholder={t.meaningPlaceholder}
            />
          </div>

          {/* Explicit Category Selector inside Add & Organize */}
          <div className="mb-3">
            <label
              htmlFor="add-category-select"
              className="mb-1.5 block text-xs font-medium text-[#625B54] dark:text-white/80"
            >
              {t.categorySelectLabel}
            </label>
            <CardoraWheelSelect
              id="add-category-select"
              lang={lang}
              value={selectedAddCategory}
              onChange={(nextVal) => {
                setCategoryTouched(true);
                setSelectedAddCategory(nextVal);
              }}
              ariaLabel={t.categorySelectLabel}
              className="w-full"
              options={[
                { value: '', label: t.noCategory },
                ...categories.map((cat) => ({
                  value: cat,
                  label: formatCategoryName(cat, lang),
                })),
              ]}
            />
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

                {/* Personal notes + 1-click Collocations */}
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label
                      htmlFor="add-notes"
                      className="text-[11px] text-[#625B54] dark:text-white/75"
                    >
                      {t.notesLabel}
                    </label>
                    <button
                      type="button"
                      disabled={!word.trim() || addCollocStatus === 'loading'}
                      onClick={() =>
                        void handleFetchCollocations(
                          word,
                          () => notes,
                          setNotes,
                          setAddCollocStatus
                        )
                      }
                      className={`tactile-btn-sm inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors disabled:opacity-45 cursor-pointer ${
                        addCollocStatus === 'added'
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-400/15 dark:text-emerald-200'
                          : addCollocStatus === 'offline' || addCollocStatus === 'error'
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:border-amber-400/40 dark:bg-amber-400/15 dark:text-amber-200'
                          : 'border-[#1A1715]/15 bg-[#F1ECE1]/70 text-[#625B54] hover:border-[#B45309]/40 hover:text-[#B45309] dark:border-white/15 dark:bg-white/[0.05] dark:text-white/75 dark:hover:border-[#fde047]/40 dark:hover:text-[#fde047]'
                      }`}
                    >
                      {addCollocStatus === 'loading' ? (
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      ) : addCollocStatus === 'added' ? (
                        <Check className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Link2 className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>
                        {addCollocStatus === 'loading'
                          ? t.collocationsLoading
                          : addCollocStatus === 'added'
                          ? t.collocationsAdded
                          : addCollocStatus === 'none'
                          ? t.collocationsNone
                          : addCollocStatus === 'offline'
                          ? t.collocationsOffline
                          : addCollocStatus === 'error'
                          ? t.collocationsError
                          : t.collocationsBtn}
                      </span>
                    </button>
                  </div>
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

                {/* Optional Personal Memory Hook */}
                <div>
                  <label
                    htmlFor="add-mnemonic"
                    className="mb-1 flex items-center gap-1.5 text-[11px] text-[#625B54] dark:text-white/75"
                  >
                    <Lightbulb
                      className="h-3 w-3 text-[#B45309] dark:text-[#fde047]"
                      aria-hidden="true"
                    />
                    <span>{t.mnemonicLabel}</span>
                  </label>
                  <input
                    id="add-mnemonic"
                    type="text"
                    dir="auto"
                    maxLength={300}
                    value={mnemonic}
                    onChange={(e) => setMnemonic(e.target.value)}
                    placeholder={t.mnemonicPlaceholder}
                    className="w-full rounded-lg border border-[#1A1715]/15 bg-[#FFFDF9] px-3 py-1.5 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/60 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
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

          {/* Compact Expandable Action Hub (Bulk Add · Smart Tools · Export) */}
          <div className="mt-5 space-y-3 border-t border-[#1A1715]/10 dark:border-white/[0.08] pt-5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={activeHubPanel === 'bulk'}
                onClick={() => {
                  setActiveHubPanel((prev) => (prev === 'bulk' ? null : 'bulk'));
                  setBulkMessage(null);
                }}
                className={`tactile-btn-sm inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeHubPanel === 'bulk'
                    ? 'border-[#B45309]/45 bg-[#FEF3C7] text-[#92400E] shadow-sm dark:border-[#fde047]/55 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                    : 'border-[#1A1715]/12 bg-[#F1ECE1]/60 text-[#1A1715]/85 hover:border-[#B45309]/30 hover:bg-[#FEF3C7]/60 hover:text-[#92400E] dark:border-white/14 dark:bg-white/[0.04] dark:text-white/85 dark:hover:border-[#fde047]/35 dark:hover:bg-white/[0.08] dark:hover:text-white'
                }`}
              >
                <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t.bulkAddShort}</span>
              </button>

              <button
                type="button"
                aria-expanded={activeHubPanel === 'smart'}
                onClick={() => setActiveHubPanel((prev) => (prev === 'smart' ? null : 'smart'))}
                className={`tactile-btn-sm inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeHubPanel === 'smart'
                    ? 'border-[#B45309]/45 bg-[#FEF3C7] text-[#92400E] shadow-sm dark:border-[#fde047]/55 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                    : 'border-[#1A1715]/12 bg-[#F1ECE1]/60 text-[#1A1715]/85 hover:border-[#B45309]/30 hover:bg-[#FEF3C7]/60 hover:text-[#92400E] dark:border-white/14 dark:bg-white/[0.04] dark:text-white/85 dark:hover:border-[#fde047]/35 dark:hover:bg-white/[0.08] dark:hover:text-white'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#B45309] dark:text-[#fde047]" aria-hidden="true" />
                <span>{t.smartToolsBtn}</span>
                {bulkEnrichCandidates.length > 0 && (
                  <span className="rounded-full bg-[#B45309]/15 px-1.5 py-0.5 font-mono-nums text-[10px] font-bold leading-none text-[#92400E] dark:bg-[#facc15]/20 dark:text-[#fef08a]">
                    {bulkEnrichCandidates.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                aria-expanded={activeHubPanel === 'export'}
                onClick={() => setActiveHubPanel((prev) => (prev === 'export' ? null : 'export'))}
                className={`tactile-btn-sm inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeHubPanel === 'export'
                    ? 'border-[#B45309]/45 bg-[#FEF3C7] text-[#92400E] shadow-sm dark:border-[#fde047]/55 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                    : 'border-[#1A1715]/12 bg-[#F1ECE1]/60 text-[#1A1715]/85 hover:border-[#B45309]/30 hover:bg-[#FEF3C7]/60 hover:text-[#92400E] dark:border-white/14 dark:bg-white/[0.04] dark:text-white/85 dark:hover:border-[#fde047]/35 dark:hover:bg-white/[0.08] dark:hover:text-white'
                }`}
              >
                <FileDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t.exportBtn}</span>
              </button>
            </div>

            <AnimatePresence initial={false} mode="wait">
              {activeHubPanel === 'bulk' && (
                <motion.div
                  key="hub-bulk"
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.98 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.7 }}
                  className="space-y-3 rounded-2xl border border-[#1A1715]/12 bg-[#F1ECE1]/55 p-3.5 sm:p-4 dark:border-white/15 dark:bg-black/55"
                >
                {/* Default Category Selector + Inline "+ New" */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label
                      htmlFor="bulk-default-category"
                      className="text-[11px] font-medium text-[#625B54] dark:text-white/75"
                    >
                      {t.bulkDefaultCategoryLabel}
                    </label>
                    {!bulkAddingNewCat && (
                      <button
                        type="button"
                        onClick={() => setBulkAddingNewCat(true)}
                        className="tactile-btn-sm inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-[#B45309]/30 bg-[#FEF3C7]/80 px-2 py-0.5 text-[11px] font-semibold text-[#92400E] hover:bg-[#FEF3C7] dark:border-[#fde047]/35 dark:bg-[#facc15]/10 dark:text-[#fef08a] dark:hover:bg-[#facc15]/20 cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        <span>{t.bulkNewCatBtn}</span>
                      </button>
                    )}
                  </div>

                  {bulkAddingNewCat ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        dir="auto"
                        autoFocus
                        value={bulkNewCatName}
                        onChange={(e) => setBulkNewCatName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleCommitBulkNewCategory();
                          } else if (e.key === 'Escape') {
                            setBulkAddingNewCat(false);
                            setBulkNewCatName('');
                          }
                        }}
                        placeholder={t.bulkNewCatPlaceholder}
                        className="min-h-[40px] flex-1 rounded-xl border border-[#B45309] bg-[#FFFDF9] px-3 py-2 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:outline-none dark:border-[#facc15] dark:bg-[#0b0d14] dark:text-white dark:placeholder:text-white/45"
                      />
                      <button
                        type="button"
                        disabled={bulkNewCatBusy || !bulkNewCatName.trim()}
                        onClick={() => void handleCommitBulkNewCategory()}
                        aria-label={t.save}
                        className="tactile-btn-sm inline-flex min-h-[40px] w-10 shrink-0 items-center justify-center rounded-xl bg-[#D97706] text-[#FFFDF9] hover:brightness-105 disabled:opacity-45 dark:bg-[#facc15] dark:text-black cursor-pointer"
                      >
                        {bulkNewCatBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Check className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setBulkAddingNewCat(false);
                          setBulkNewCatName('');
                        }}
                        aria-label={t.cancel}
                        className="tactile-btn-sm inline-flex min-h-[40px] w-10 shrink-0 items-center justify-center rounded-xl border border-[#1A1715]/15 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/15 dark:bg-white/[0.06] dark:text-white/75 dark:hover:text-white cursor-pointer"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <CardoraWheelSelect
                      id="bulk-default-category"
                      lang={lang}
                      value={bulkDefaultCat}
                      onChange={(nextVal) => {
                        setBulkCatTouched(true);
                        setBulkDefaultCat(nextVal);
                      }}
                      ariaLabel={t.bulkDefaultCategoryLabel}
                      className="w-full"
                      options={[
                        { value: '', label: t.noCategory },
                        ...categories.map((cat) => ({
                          value: cat,
                          label: formatCategoryName(cat, lang),
                        })),
                      ]}
                    />
                  )}
                </div>

                {/* Format Guide Toggle + Paste Sample */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <button
                      type="button"
                      aria-expanded={bulkShowGuide}
                      onClick={() => setBulkShowGuide((v) => !v)}
                      className="tactile-btn-sm inline-flex min-h-[30px] items-center gap-1 text-[#B45309] hover:text-[#92400E] dark:text-[#fef08a] dark:hover:text-white cursor-pointer"
                    >
                      <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="font-medium underline decoration-[#B45309]/40 underline-offset-2 dark:decoration-[#fde047]/40">
                        {t.bulkFormatGuideToggle}
                      </span>
                    </button>

                    {!bulkText.trim() && (
                      <button
                        type="button"
                        onClick={handlePasteBulkSample}
                        className="tactile-btn-sm inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[#1A1715]/14 bg-[#FFFDF9] px-2.5 py-1 text-[11px] font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/15 dark:bg-white/[0.06] dark:text-white/85 dark:hover:bg-white/[0.12] cursor-pointer whitespace-nowrap"
                      >
                        <Sparkles className="h-3 w-3 text-[#B45309] dark:text-[#fde047]" aria-hidden="true" />
                        <span>{t.bulkPasteSample}</span>
                      </button>
                    )}
                  </div>

                  {bulkShowGuide && (
                    <div className="space-y-2 rounded-xl border border-[#1A1715]/10 bg-[#FFFDF9]/90 p-2.5 text-[11px] text-[#625B54] dark:border-white/12 dark:bg-[#090c14] dark:text-white/75">
                      <p className="leading-relaxed">{t.bulkFormatHint}</p>
                      <div>
                        <div className="mb-0.5 text-[10px] font-semibold text-[#1A1715] dark:text-white/90">
                          {t.bulkFormatGuidePipeLabel}
                        </div>
                        <code
                          dir="ltr"
                          className="block overflow-x-auto rounded-lg border border-[#1A1715]/10 bg-[#F1ECE1]/70 px-2 py-1 font-mono text-[10px] text-[#92400E] dark:border-white/10 dark:bg-white/[0.04] dark:text-[#fef08a]"
                        >
                          luminous | glowing, radiant, bright | shining, vivid | dark, dim | IELTS
                        </code>
                      </div>
                      <div>
                        <div className="mb-0.5 text-[10px] font-semibold text-[#1A1715] dark:text-white/90">
                          {t.bulkFormatGuideTaggedLabel}
                        </div>
                        <code
                          dir="ltr"
                          className="block overflow-x-auto rounded-lg border border-[#1A1715]/10 bg-[#F1ECE1]/70 px-2 py-1 font-mono text-[10px] text-[#0369A1] dark:border-white/10 dark:bg-white/[0.04] dark:text-sky-200"
                        >
                          ephemeral - short-lived, fleeting | syn: brief, transient | ant: permanent | cat: IELTS
                        </code>
                      </div>
                      <div>
                        <div className="mb-0.5 text-[10px] font-semibold text-[#1A1715] dark:text-white/90">
                          {t.bulkFormatGuideEnrichLabel}
                        </div>
                        <code
                          dir="ltr"
                          className="block overflow-x-auto rounded-lg border border-[#1A1715]/10 bg-[#F1ECE1]/70 px-2 py-1 font-mono text-[10px] text-[#625B54] dark:border-white/10 dark:bg-white/[0.04] dark:text-white/80"
                        >
                          luminous | radiant, تابناک | syn: glowing | ant: dull
                        </code>
                      </div>
                    </div>
                  )}
                </div>

                {/* Bulk Textarea */}
                <textarea
                  rows={5}
                  dir="auto"
                  value={bulkText}
                  onChange={(e) => {
                    setBulkText(e.target.value);
                    if (bulkMessage) setBulkMessage(null);
                  }}
                  placeholder={
                    lang === 'fa'
                      ? 'luminous | درخشان، نورانی، تابناک | shining, vivid | dark, dim | IELTS\nephemeral - زودگذر، کوتاه‌مدت | syn: brief, transient | ant: permanent | cat: IELTS'
                      : 'luminous | glowing, radiant, bright | shining, vivid | dark, dim | IELTS\nephemeral - short-lived, fleeting | syn: brief, transient | ant: permanent | cat: IELTS'
                  }
                  className="w-full resize-y rounded-xl border border-[#1A1715]/15 bg-[#FFFDF9] p-3 text-xs leading-relaxed text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/15 dark:bg-black/60 dark:text-white dark:placeholder:text-white/40 dark:focus:border-[#facc15] focus:outline-none"
                />

                {/* Live Parsed Preview Strip */}
                {bulkText.trim().length > 0 &&
                  (bulkAnalysis.totalValid > 0 || bulkAnalysis.skipped > 0) && (
                    <div className="liquid-glass space-y-2.5 rounded-xl border border-[#1A1715]/10 bg-[#FFFDF9]/90 p-3 dark:border-white/12 dark:bg-[#090c14]/90">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#1A1715] dark:text-white">
                          {t.bulkPreviewTitle}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono-nums text-[10px] font-semibold">
                          {bulkAnalysis.newCount > 0 && (
                            <span className="rounded-md border border-[#B45309]/25 bg-[#FEF3C7] px-1.5 py-0.5 text-[#92400E] dark:border-[#facc15]/35 dark:bg-[#facc15]/15 dark:text-[#fef08a]">
                              {t.bulkPreviewNew(bulkAnalysis.newCount)}
                            </span>
                          )}
                          {bulkAnalysis.updateCount > 0 && (
                            <span className="rounded-md border border-[#0369A1]/25 bg-[#E0F2FE] px-1.5 py-0.5 text-[#0369A1] dark:border-sky-400/35 dark:bg-sky-400/15 dark:text-sky-200">
                              {t.bulkPreviewUpdates(bulkAnalysis.updateCount)}
                            </span>
                          )}
                          {bulkAnalysis.hasMultiMeaning && (
                            <span className="rounded-md border border-amber-600/25 bg-amber-50 px-1.5 py-0.5 text-amber-800 dark:border-amber-400/35 dark:bg-amber-500/12 dark:text-amber-200">
                              {t.bulkPreviewMeanings(bulkAnalysis.meanCount)}
                            </span>
                          )}
                          {bulkAnalysis.synCount > 0 && (
                            <span className="rounded-md border border-emerald-600/25 bg-emerald-50 px-1.5 py-0.5 text-emerald-800 dark:border-emerald-400/35 dark:bg-emerald-500/12 dark:text-emerald-200">
                              {t.bulkPreviewSyns(bulkAnalysis.synCount)}
                            </span>
                          )}
                          {bulkAnalysis.antCount > 0 && (
                            <span className="rounded-md border border-rose-600/25 bg-rose-50 px-1.5 py-0.5 text-rose-800 dark:border-rose-400/35 dark:bg-rose-500/12 dark:text-rose-200">
                              {t.bulkPreviewAnts(bulkAnalysis.antCount)}
                            </span>
                          )}
                          {bulkAnalysis.catCount > 0 && (
                            <span className="text-[#625B54] dark:text-white/70">
                              · {t.bulkPreviewCats(bulkAnalysis.catCount)}
                            </span>
                          )}
                          {bulkAnalysis.skipped > 0 && (
                            <span className="text-rose-700 dark:text-rose-300">
                              · {t.bulkPreviewSkipped(bulkAnalysis.skipped)}
                            </span>
                          )}
                        </div>
                      </div>

                      {bulkAnalysis.previewItems.length > 0 && (
                        <div className="max-h-44 space-y-1.5 overflow-y-auto pe-1">
                          {bulkAnalysis.previewItems.slice(0, 5).map((item, idx) => (
                            <div
                              key={`${item.entry.word}-${idx}`}
                              className="space-y-1 rounded-lg border border-[#1A1715]/8 bg-[#F1ECE1]/50 px-2.5 py-2 text-[11px] dark:border-white/8 dark:bg-white/[0.03]"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <div className="flex min-w-0 flex-wrap items-baseline gap-1.5">
                                  <span
                                    dir="ltr"
                                    className="font-semibold text-[#1A1715] dark:text-white"
                                  >
                                    {item.entry.word}
                                  </span>
                                  {item.entry.meanings.length > 1 ? (
                                    <span
                                      dir="auto"
                                      className="inline-flex flex-wrap items-center gap-1"
                                    >
                                      {item.entry.meanings.map((m, mIdx) => (
                                        <span
                                          key={`m-${mIdx}-${m}`}
                                          className="rounded border border-[#B45309]/20 bg-[#FEF3C7]/75 px-1.5 py-0.5 text-[10px] font-medium text-[#92400E] dark:border-[#fde047]/25 dark:bg-[#facc15]/10 dark:text-[#fef08a]"
                                        >
                                          {m}
                                        </span>
                                      ))}
                                    </span>
                                  ) : item.entry.meaning ? (
                                    <span
                                      dir="auto"
                                      className="truncate text-[#625B54] dark:text-white/75"
                                    >
                                      — {item.entry.meaning}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5 text-[10px]">
                                  {item.entry.category && (
                                    <span className="text-[#625B54] dark:text-white/60">
                                      {formatCategoryName(item.entry.category, lang)}
                                    </span>
                                  )}
                                  <span
                                    className={`font-semibold ${
                                      item.mode === 'update'
                                        ? 'text-[#0369A1] dark:text-sky-300'
                                        : 'text-[#B45309] dark:text-[#fde047]'
                                    }`}
                                  >
                                    {item.mode === 'update'
                                      ? t.bulkBadgeUpdate
                                      : t.bulkBadgeNew}
                                  </span>
                                </div>
                              </div>

                              {(item.entry.synonyms.length > 0 ||
                                item.entry.antonyms.length > 0) && (
                                <div
                                  dir="ltr"
                                  className="flex flex-wrap items-center gap-1 text-[10px]"
                                >
                                  {item.entry.synonyms.slice(0, 6).map((s) => (
                                    <span
                                      key={`syn-${s}`}
                                      className="rounded border border-emerald-600/20 bg-emerald-50/90 px-1.5 py-0.5 text-emerald-800 dark:border-[#facc15]/30 dark:bg-[#facc15]/10 dark:text-[#fef08a]"
                                    >
                                      = {s}
                                    </span>
                                  ))}
                                  {item.entry.antonyms.slice(0, 5).map((a) => (
                                    <span
                                      key={`ant-${a}`}
                                      className="rounded border border-rose-600/20 bg-rose-50/90 px-1.5 py-0.5 text-rose-800 dark:border-rose-400/30 dark:bg-rose-500/12 dark:text-rose-200"
                                    >
                                      ≠ {a}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                          {bulkAnalysis.previewItems.length > 5 && (
                            <p className="pt-0.5 text-center font-mono-nums text-[10px] text-[#8A8177] dark:text-white/55">
                              {t.bulkPreviewMore(bulkAnalysis.previewItems.length - 5)}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                {/* Existing-word merge toggle */}
                <label className="flex min-h-[40px] cursor-pointer items-start gap-2.5 rounded-xl border border-[#1A1715]/10 bg-[#FFFDF9]/75 px-3 py-2 text-[11px] dark:border-white/10 dark:bg-white/[0.03]">
                  <input
                    type="checkbox"
                    checked={bulkMergeExisting}
                    onChange={(e) => setBulkMergeExisting(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#1A1715]/30 accent-[#D97706] dark:accent-[#facc15] cursor-pointer"
                  />
                  <span className="leading-snug">
                    <span className="block font-medium text-[#1A1715] dark:text-white/90">
                      {t.bulkMergeToggleLabel}
                    </span>
                    <span className="block text-[10px] text-[#625B54] dark:text-white/55">
                      {t.bulkMergeToggleHint}
                    </span>
                  </span>
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={bulkBusy || bulkAnalysis.totalValid === 0}
                    onClick={handleBulkSubmit}
                    className="tactile-btn min-h-[40px] rounded-full bg-gradient-to-r from-[#F59E0B] to-[#D97706] py-2 text-xs font-bold text-[#FFFDF9] hover:brightness-105 dark:from-[#fef08a] dark:to-[#f59e0b] dark:text-black disabled:opacity-45 cursor-pointer"
                  >
                    {bulkBusy ? '...' : t.bulkConfirm}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveHubPanel(null);
                      setBulkText('');
                      setBulkMessage(null);
                      setBulkAddingNewCat(false);
                      setBulkNewCatName('');
                    }}
                    className="tactile-btn-sm min-h-[40px] rounded-full border border-[#1A1715]/15 bg-[#FFFDF9] py-2 text-xs font-medium text-[#625B54] hover:bg-[#E7DFCE] hover:text-[#1A1715] dark:border-white/15 dark:bg-white/[0.05] dark:text-white/85 dark:hover:bg-white/[0.1] cursor-pointer"
                  >
                    {t.cancel}
                  </button>
                </div>

                {bulkMessage && (
                  <p
                    role="status"
                    className={`flex items-center gap-1.5 text-xs font-medium ${
                      bulkMessage.kind === 'error'
                        ? 'text-rose-700 dark:text-[#fca5a5]'
                        : bulkMessage.kind === 'success'
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-[#B45309] dark:text-[#fde047]'
                    }`}
                  >
                    {bulkMessage.kind === 'success' && (
                      <Check
                        className="tactile-icon-pop h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span>{bulkMessage.text}</span>
                  </p>
                )}
              </motion.div>
              )}

              {activeHubPanel === 'smart' && (
                <motion.div
                  key="hub-smart"
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.98 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.7 }}
                  className="liquid-glass space-y-3 rounded-2xl border border-[#B45309]/22 bg-[#FEF3C7]/40 p-3.5 dark:border-[#facc15]/22 dark:bg-[#facc15]/[0.04]"
                >
                  {/* Bulk Auto-Enrich Incomplete Cards */}
                  <div className="space-y-2">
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

                    {!bulkEnrichRunning && (
                      <div className="space-y-1.5 px-1">
                        <p className="text-center font-mono-nums text-[11px] text-[#625B54] dark:text-white/70">
                          {t.bulkEnrichSummaryCounts(
                            bulkEnrichCandidates.length,
                            includeAlreadyEnriched ? 0 : bulkEnrichSkippedAlready
                          )}
                        </p>
                        <label className="flex cursor-pointer items-center justify-center gap-2 text-[11px] text-[#625B54] hover:text-[#1A1715] dark:text-white/75 dark:hover:text-white select-none">
                          <input
                            type="checkbox"
                            checked={includeAlreadyEnriched}
                            onChange={(e) => setIncludeAlreadyEnriched(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#B45309] dark:accent-[#facc15] rounded cursor-pointer"
                          />
                          <span>{t.bulkEnrichIncludeDone}</span>
                        </label>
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

                  {/* Auto-categorize uncategorized words */}
                  <div className="space-y-2 border-t border-[#1A1715]/10 pt-3 dark:border-white/10">
                    <button
                      type="button"
                      disabled={autoBusy}
                      onClick={handleAutoCategorizeClick}
                      className="tactile-btn flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full border border-dashed border-[#1A1715]/22 bg-[#FFFDF9]/75 py-2.5 text-xs font-medium text-[#92400E] hover:bg-[#FEF3C7]/70 dark:border-white/25 dark:bg-white/[0.03] dark:text-[#fbbf24] dark:hover:bg-white/[0.06] disabled:opacity-50 cursor-pointer"
                    >
                      <Tags className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.autoCategorizeBtn}</span>
                    </button>

                    {autoMsg && (
                      <p className="text-center text-xs text-[#625B54] dark:text-white/75">{autoMsg}</p>
                    )}
                  </div>
                </motion.div>
              )}

              {activeHubPanel === 'export' && (
                <motion.div
                  key="hub-export"
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.98 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.7 }}
                  className="liquid-glass space-y-2.5 rounded-2xl border border-[#1A1715]/12 bg-[#F1ECE1]/45 p-3.5 dark:border-white/12 dark:bg-white/[0.025]"
                >
                  {/* Primary Dominant CTA: Export PDF (N) */}
                  <button
                    type="button"
                    disabled={exportMatchedCards.length === 0 || pdfExporting}
                    onClick={async () => {
                      if (pdfExporting || exportMatchedCards.length === 0) return;
                      setPdfExporting(true);
                      setPdfProgress(null);
                      try {
                        await onExportPdf(exportMatchedCards, exportFilterSummary, (cur, total) => {
                          setPdfProgress({ current: cur, total });
                        });
                      } finally {
                        setPdfExporting(false);
                        setPdfProgress(null);
                      }
                    }}
                    className="tactile-btn flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F59E0B] via-[#D97706] to-[#B45309] py-2.5 text-xs font-bold text-[#FFFDF9] shadow-[0_6px_20px_rgba(180,83,9,0.22)] hover:brightness-105 dark:from-[#fef08a] dark:via-[#facc15] dark:to-[#f59e0b] dark:text-black dark:shadow-[0_6px_22px_rgba(250,204,21,0.24)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {pdfExporting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span className="font-mono-nums">
                          {pdfProgress
                            ? t.generatingPdfProgress(pdfProgress.current, pdfProgress.total)
                            : t.generatingPdf}
                        </span>
                      </>
                    ) : (
                      <>
                        <FileDown className="h-4 w-4" aria-hidden="true" />
                        <span>{t.exportBtn} PDF</span>
                        <span className="font-mono-nums opacity-90">({exportMatchedCards.length})</span>
                      </>
                    )}
                  </button>

                  {/* Secondary Compact Row: Export CSV & Backup JSON */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={exportMatchedCards.length === 0}
                      onClick={() => exportFilteredCardsAsCsv(exportMatchedCards)}
                      className="tactile-btn-sm flex min-h-[38px] items-center justify-center gap-1.5 rounded-full border border-[#1A1715]/14 bg-[#FFFDF9] px-3 py-2 text-xs font-medium text-[#1A1715]/90 hover:bg-[#E7DFCE] hover:text-[#1A1715] dark:border-white/14 dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.1] dark:hover:text-white disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.exportCsv}</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportMatchedCards.length === 0}
                      onClick={() => exportFilteredCardsAsJson(exportMatchedCards)}
                      className="tactile-btn-sm flex min-h-[38px] items-center justify-center gap-1.5 rounded-full border border-[#1A1715]/14 bg-[#FFFDF9] px-3 py-2 text-xs font-medium text-[#1A1715]/90 hover:bg-[#E7DFCE] hover:text-[#1A1715] dark:border-white/14 dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.1] dark:hover:text-white disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      <DatabaseBackup className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.backupJson}</span>
                    </button>
                  </div>

                  {/* Collapsible Filters Accordion (closed by default) */}
                  <div className="border-t border-[#1A1715]/10 pt-2 dark:border-white/10">
                    <button
                      type="button"
                      onClick={() => setExportPanelOpen((prev) => !prev)}
                      aria-expanded={exportPanelOpen}
                      className="tactile-btn-sm flex w-full items-center justify-between gap-2 rounded-xl px-1.5 py-1.5 text-[11px] font-medium text-[#625B54] hover:text-[#1A1715] dark:text-white/75 dark:hover:text-white cursor-pointer"
                    >
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <span className="font-semibold text-[#1A1715] dark:text-white/90">
                          {t.exportFiltersToggle}
                        </span>
                        <span className="truncate rounded-full border border-[#1A1715]/10 bg-[#FFFDF9]/80 px-2 py-0.5 font-mono-nums text-[10px] text-[#625B54] dark:border-white/10 dark:bg-white/[0.05] dark:text-white/65">
                          {exportActiveFilterCount > 0
                            ? t.exportFiltersActiveCount(exportActiveFilterCount)
                            : t.exportFiltersAllSummary}
                        </span>
                      </span>
                      {exportPanelOpen ? (
                        <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                    </button>

                    {exportPanelOpen && (
                      <div className="mt-2 space-y-3 border-t border-[#1A1715]/8 pt-2.5 dark:border-white/8">
                        {/* Categories multi-select (in custom order) */}
                        <div>
                          <p className="mb-1.5 text-[11px] font-medium text-[#625B54] dark:text-white/70">
                            {t.exportCategoriesLabel}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleExportCategory('__all__')}
                              className={`tactile-btn-sm rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                                exportSelectedCats === 'all'
                                  ? 'border-[#B45309]/50 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047]/60 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                                  : 'border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.04] dark:text-white/75 dark:hover:text-white'
                              }`}
                            >
                              {t.exportAllCategories}
                            </button>
                            {exportCategoryOptions.list.map((cat) => {
                              const selected =
                                exportSelectedCats !== 'all' && exportSelectedCats.includes(cat);
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  onClick={() => toggleExportCategory(cat)}
                                  className={`tactile-btn-sm rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                                    selected
                                      ? 'border-[#B45309]/50 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047]/60 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                                      : 'border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.04] dark:text-white/75 dark:hover:text-white'
                                  }`}
                                >
                                  {formatCategoryName(cat, lang)}
                                </button>
                              );
                            })}
                            {exportCategoryOptions.hasUncat && (
                              <button
                                type="button"
                                onClick={() => toggleExportCategory(UNCATEGORIZED_KEY)}
                                className={`tactile-btn-sm rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                                  exportSelectedCats !== 'all' &&
                                  exportSelectedCats.includes(UNCATEGORIZED_KEY)
                                    ? 'border-[#B45309]/50 bg-[#FEF3C7] text-[#92400E] dark:border-[#fde047]/60 dark:bg-[#fde047]/15 dark:text-[#fef08a]'
                                    : 'border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.04] dark:text-white/75 dark:hover:text-white'
                                }`}
                              >
                                {t.exportUncategorized}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Levels multi-select */}
                        <div>
                          <p className="mb-1.5 text-[11px] font-medium text-[#625B54] dark:text-white/70">
                            {t.exportLevelsLabel}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleExportLevel('__all__')}
                              className={`tactile-btn-sm rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                                exportSelectedLevels === 'all'
                                  ? 'border-[#0369A1]/45 bg-[#E0F2FE] text-[#0369A1] dark:border-sky-400/55 dark:bg-sky-400/15 dark:text-sky-200'
                                  : 'border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.04] dark:text-white/75 dark:hover:text-white'
                              }`}
                            >
                              {t.exportAllLevels}
                            </button>
                            {(
                              [
                                ['new', t.exportLevelNew],
                                ['learning', t.exportLevelLearning],
                                ['familiar', t.exportLevelFamiliar],
                                ['mastered', t.exportLevelMastered],
                                ['hard', t.exportLevelHard],
                              ] as Array<[ExportLevelKey, string]>
                            ).map(([lv, label]) => {
                              const selected =
                                exportSelectedLevels !== 'all' && exportSelectedLevels.includes(lv);
                              return (
                                <button
                                  key={lv}
                                  type="button"
                                  onClick={() => toggleExportLevel(lv)}
                                  className={`tactile-btn-sm rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                                    selected
                                      ? 'border-[#0369A1]/45 bg-[#E0F2FE] text-[#0369A1] dark:border-sky-400/55 dark:bg-sky-400/15 dark:text-sky-200'
                                      : 'border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:text-[#1A1715] dark:border-white/12 dark:bg-white/[0.04] dark:text-white/75 dark:hover:text-white'
                                  }`}
                                >
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <p className="text-center font-mono-nums text-[11px] font-medium text-[#625B54] dark:text-white/75">
                          {exportMatchedCards.length > 0
                            ? t.exportMatchedCount(exportMatchedCards.length)
                            : t.exportNoMatch}
                        </p>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Right Column: High-Contrast Vocabulary Library + Power Filters */}
        <div id="library-section" className="scroll-mt-24 lg:col-span-7">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <div>
                <h2 className="text-base font-semibold text-[#1A1715] dark:text-white">{t.libraryTitle}</h2>
                <p className="mt-0.5 text-xs font-medium text-[#625B54] dark:text-white/75 font-mono-nums">
                  {t.cardsCount(filteredCount)}
                  {filteredCount !== cards.length ? ` / ${cards.length}` : ''}
                </p>
              </div>
              {onOpenReorderCategories && categories.length >= 2 && (
                <button
                  type="button"
                  onClick={onOpenReorderCategories}
                  aria-label={t.reorderCategoriesAria}
                  title={t.reorderCategoriesAria}
                  className="tactile-btn-sm mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#1A1715]/12 bg-[#FFFDF9] text-[#625B54] hover:border-[#B45309]/40 hover:text-[#B45309] dark:border-white/12 dark:bg-white/[0.04] dark:text-white/60 dark:hover:border-[#fde047]/40 dark:hover:text-[#fef08a] cursor-pointer"
                >
                  <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Collapsible Morphing Library Search with Glowing Gold-to-Cyan Border */}
            <MorphingSearchBar
              lang={lang}
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder={t.searchPlaceholder}
              ariaLabel={t.searchPlaceholder}
            />
          </div>

          {/* Filter & Sort Bar */}
          <div className="mb-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <CardoraWheelSelect
              lang={lang}
              size="sm"
              ariaLabel={t.categoryFieldLabel}
              value={libCategoryFilter}
              onChange={setLibCategoryFilter}
              className="w-full"
              options={[
                { value: '__all__', label: t.filterCategoryAll },
                ...categories.map((cat) => ({
                  value: cat,
                  label: formatCategoryName(cat, lang),
                })),
                { value: '__nocat__', label: t.noCategory },
              ]}
            />

            <CardoraWheelSelect<StatusFilter>
              lang={lang}
              size="sm"
              ariaLabel={t.statusAll}
              value={statusFilter}
              onChange={setStatusFilter}
              className="w-full"
              options={[
                { value: 'all', label: t.statusAll },
                { value: 'due', label: t.statusDue },
                { value: 'learning', label: t.statusLearning },
                { value: 'mastered', label: t.statusMastered },
                { value: 'hardest', label: t.statusHardest },
                { value: 'missing', label: t.statusMissing },
              ]}
            />

            <CardoraWheelSelect<SortOption>
              lang={lang}
              size="sm"
              ariaLabel={t.sortNewest}
              value={sortOption}
              onChange={setSortOption}
              className="w-full"
              options={[
                { value: 'newest', label: t.sortNewest },
                { value: 'az', label: t.sortAZ },
                { value: 'least_reviewed', label: t.sortLeastReviewed },
                { value: 'most_missed', label: t.sortMostMissed },
              ]}
            />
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
                          data-card-id={card.id}
                          className={`group flex items-center justify-between gap-2.5 py-3 transition-all duration-300 ${
                            highlightedCardId === card.id
                              ? 'rounded-xl bg-[#FEF3C7]/45 px-2 -mx-2 ring-2 ring-[#B45309]/55 dark:bg-[#facc15]/10 dark:ring-[#facc15]/55'
                              : ''
                          }`}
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
                              {sanitizePhonetic(card.phonetic) && (
                                <span
                                  dir="ltr"
                                  className="font-phonetic text-[11px] text-[#8A8177] dark:text-white/65"
                                >
                                  {sanitizePhonetic(card.phonetic)}
                                </span>
                              )}
                              <span aria-hidden="true" className="text-[#8A8177]/65 dark:text-white/40">
                                —
                              </span>
                              <MeaningDisplay
                                meaning={card.meaning}
                                variant="library"
                                className="text-sm text-[#625B54] dark:text-white/85"
                              />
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
                              onClick={() => speakWord(card.word, { voiceGender })}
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
              closeEditModal();
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A1715]/45 dark:bg-black/75 p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] backdrop-blur-sm"
        >
          <div className="liquid-glass flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-[#FFFDF9]/98 shadow-[0_24px_80px_rgba(26,23,21,0.22)] dark:bg-[#090b12]/95 dark:shadow-[0_24px_80px_rgba(0,0,0,0.9)]">
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#1A1715]/10 px-5 py-4 sm:px-6 dark:border-white/10">
              <h3 className="text-base font-semibold text-[#1A1715] dark:text-white">
                {t.editCardTitle}
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleShowInLibrary(editingCard)}
                  className="tactile-btn-sm inline-flex items-center gap-1.5 rounded-full border border-[#1A1715]/12 bg-transparent px-3 py-1.5 text-[11px] font-medium text-[#625B54] hover:border-[#B45309]/35 hover:bg-[#FEF3C7]/60 hover:text-[#92400E] dark:border-white/12 dark:bg-transparent dark:text-white/70 dark:hover:border-[#facc15]/35 dark:hover:bg-[#facc15]/10 dark:hover:text-[#fef08a] cursor-pointer whitespace-nowrap"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.showInLibrary}</span>
                </button>
                <button
                  type="button"
                  onClick={closeEditModal}
                  aria-label={t.closeCard}
                  className="tactile-btn-sm inline-flex h-9 w-9 items-center justify-center rounded-full text-[#625B54] hover:bg-[#1A1715]/[0.06] hover:text-[#1A1715] dark:text-white/75 dark:hover:bg-white/10 dark:hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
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
                  <CardoraWheelSelect
                    id="edit-category"
                    lang={lang}
                    size="sm"
                    value={editCategory}
                    onChange={setEditCategory}
                    ariaLabel={t.categoryFieldLabel}
                    className="w-full"
                    options={[
                      { value: '', label: t.noCategory },
                      ...categories.map((cat) => ({
                        value: cat,
                        label: formatCategoryName(cat, lang),
                      })),
                    ]}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="edit-meaning"
                  className="mb-1 block text-[#625B54] dark:text-white/80"
                >
                  {t.meaningFieldLabel}
                </label>
                <MeaningChipField
                  id="edit-meaning"
                  lang={lang}
                  compact
                  value={editMeaning}
                  onChange={setEditMeaning}
                  placeholder={t.meaningPlaceholder}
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
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label
                    htmlFor="edit-notes"
                    className="text-[#625B54] dark:text-white/80"
                  >
                    {t.notesLabel}
                  </label>
                  <button
                    type="button"
                    disabled={!editWord.trim() || editCollocStatus === 'loading'}
                    onClick={() =>
                      void handleFetchCollocations(
                        editWord,
                        () => editNotes,
                        setEditNotes,
                        setEditCollocStatus
                      )
                    }
                    className={`tactile-btn-sm inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors disabled:opacity-45 cursor-pointer ${
                      editCollocStatus === 'added'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-400/15 dark:text-emerald-200'
                        : editCollocStatus === 'offline' || editCollocStatus === 'error'
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:border-amber-400/40 dark:bg-amber-400/15 dark:text-amber-200'
                        : 'border-[#1A1715]/16 bg-[#F1ECE1]/70 text-[#625B54] hover:border-[#B45309]/40 hover:text-[#B45309] dark:border-white/15 dark:bg-white/[0.06] dark:text-white/75 dark:hover:border-[#fde047]/40 dark:hover:text-[#fde047]'
                    }`}
                  >
                    {editCollocStatus === 'loading' ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : editCollocStatus === 'added' ? (
                      <Check className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <Link2 className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>
                      {editCollocStatus === 'loading'
                        ? t.collocationsLoading
                        : editCollocStatus === 'added'
                        ? t.collocationsAdded
                        : editCollocStatus === 'none'
                        ? t.collocationsNone
                        : editCollocStatus === 'offline'
                        ? t.collocationsOffline
                        : editCollocStatus === 'error'
                        ? t.collocationsError
                        : t.collocationsBtn}
                    </span>
                  </button>
                </div>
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

              <div>
                <label
                  htmlFor="edit-mnemonic"
                  className="mb-1 flex items-center gap-1.5 text-[#625B54] dark:text-white/80"
                >
                  <Lightbulb
                    className="h-3.5 w-3.5 text-[#B45309] dark:text-[#fde047]"
                    aria-hidden="true"
                  />
                  <span>{t.mnemonicLabel}</span>
                </label>
                <input
                  id="edit-mnemonic"
                  type="text"
                  dir="auto"
                  maxLength={300}
                  value={editMnemonic}
                  onChange={(e) => setEditMnemonic(e.target.value)}
                  placeholder={t.mnemonicPlaceholder}
                  className="w-full rounded-xl border border-[#1A1715]/16 bg-[#F1ECE1]/60 px-3 py-2 text-xs text-[#1A1715] placeholder:text-[#8A8177] focus:border-[#B45309] dark:border-white/20 dark:bg-black/55 dark:text-white dark:placeholder:text-white/45 dark:focus:border-[#facc15] focus:outline-none"
                />
              </div>

              {editError && (
                <p role="alert" className="text-xs text-rose-700 dark:text-[#fca5a5]">
                  {editError}
                </p>
              )}
              </div>
            </div>

            <div className="flex shrink-0 gap-2.5 border-t border-[#1A1715]/10 bg-[#FFFDF9]/98 px-5 py-3.5 sm:px-6 dark:border-white/10 dark:bg-[#090b12]/95">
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
                onClick={closeEditModal}
                className="tactile-btn min-h-[42px] flex-1 rounded-full border border-[#1A1715]/16 bg-[#F1ECE1]/70 py-2 text-xs font-medium text-[#1A1715] hover:bg-[#E7DFCE] dark:border-white/20 dark:bg-white/[0.05] dark:text-white dark:hover:bg-white/[0.1] cursor-pointer"
              >
                {t.cancel}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
});
