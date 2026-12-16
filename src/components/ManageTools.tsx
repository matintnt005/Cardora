import { useMemo, useState } from 'react';
import {
  BookOpen,
  FileDown,
  Layers,
  Orbit,
  Pencil,
  Search,
  Tags,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  MASTERY_THRESHOLD,
  type DictionaryResult,
  type Lang,
  type VocabCard,
} from '../types/vocab';
import { formatCategoryName, translations } from '../lib/i18n';
import { lookupEnglishWord, parseBulkLine, speakWord } from '../lib/speechAndUtils';
import { getYellowStageStyle } from './OrbitalStage';

interface ManageToolsProps {
  lang: Lang;
  cards: VocabCard[];
  categories: string[];
  activeCategory: string;
  onAddCard: (word: string, meaning: string, category: string | null) => Promise<void>;
  onBulkAdd: (items: Array<{ word: string; meaning: string; category: string | null }>) => Promise<void>;
  onUpdateCard: (
    cardId: string,
    patch: { word: string; meaning: string; category: string | null }
  ) => Promise<void>;
  onDeleteCard: (cardId: string) => Promise<void>;
  onAutoCategorize: (
    onProgress: (done: number, total: number) => void
  ) => Promise<{ done: number; none: boolean }>;
  onExportPdf: () => void;
  onFocusCard: (cardId: string) => void;
}

export function ManageTools({
  lang,
  cards,
  categories,
  activeCategory,
  onAddCard,
  onBulkAdd,
  onUpdateCard,
  onDeleteCard,
  onAutoCategorize,
  onExportPdf,
  onFocusCard,
}: ManageToolsProps) {
  const t = translations[lang];

  // Single add form state
  const [word, setWord] = useState('');
  const [meaning, setMeaning] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // Dictionary lookup state
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupData, setLookupData] = useState<DictionaryResult | null>(null);

  // Bulk add state
  const [showBulk, setShowBulk] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Auto categorize state
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoMsg, setAutoMsg] = useState<string | null>(null);

  // Library search & inline edit state
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editWord, setEditWord] = useState('');
  const [editMeaning, setEditMeaning] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const targetCategoryForAdd =
    activeCategory !== '__all__' && activeCategory !== '__nocat__'
      ? activeCategory
      : null;

  const handleAddSingle = async () => {
    setFormError(null);
    const w = word.trim();
    const m = meaning.trim();
    if (!w || !m) {
      setFormError(t.errNeedBoth);
      return;
    }
    setAdding(true);
    try {
      await onAddCard(w, m, targetCategoryForAdd);
      setWord('');
      setMeaning('');
      setLookupData(null);
      setLookupError(null);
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
    if (!w) {
      setLookupError(t.typeWordFirst);
      return;
    }
    setLookupLoading(true);
    try {
      const result = await lookupEnglishWord(w);
      if (!result.definitions.length && !result.synonyms.length) {
        setLookupError(t.nothingFound);
      } else {
        setLookupData(result);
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

  // Group active cards by category with optional search filtering
  const groupedCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const active = cards.filter((c) => {
      if (c.mastered) return false;
      if (!q) return true;
      const localizedCat = c.category ? formatCategoryName(c.category, lang) : '';
      return (
        c.word.toLowerCase().includes(q) ||
        c.meaning.toLowerCase().includes(q) ||
        (c.category || '').toLowerCase().includes(q) ||
        localizedCat.toLowerCase().includes(q)
      );
    });

    const map: Record<string, VocabCard[]> = {};
    active.forEach((c) => {
      const key = c.category ? formatCategoryName(c.category, lang) : t.noCategory;
      if (!map[key]) map[key] = [];
      map[key].push(c);
    });

    const orderedKeys = Object.keys(map).sort((a, b) => {
      if (a === t.noCategory) return 1;
      if (b === t.noCategory) return -1;
      return a.localeCompare(b);
    });

    return orderedKeys.map((key) => ({ category: key, items: map[key] }));
  }, [cards, searchQuery, t.noCategory, lang]);

  const startEdit = (card: VocabCard) => {
    setEditingId(card.id);
    setEditWord(card.word);
    setEditMeaning(card.meaning);
    setEditCategory(card.category || '');
    setEditError(null);
  };

  const saveEdit = async (cardId: string) => {
    const w = editWord.trim();
    const m = editMeaning.trim();
    if (!w || !m) {
      setEditError(t.errNeedBoth);
      return;
    }
    try {
      await onUpdateCard(cardId, {
        word: w,
        meaning: m,
        category: editCategory || null,
      });
      setEditingId(null);
      setEditError(null);
    } catch {
      setEditError(t.errNeedBoth);
    }
  };

  return (
    <section className="border-t border-white/[0.08] bg-black py-12 sm:py-16">
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 px-5 sm:px-8 lg:grid-cols-12 lg:items-start lg:gap-12">
        {/* Left Column: Add & Organize Studio */}
        <div
          id="add-section"
          className="liquid-glass rounded-3xl bg-white/[0.02] p-6 lg:col-span-5"
        >
          <div className="mb-5 flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">{t.addStudioTitle}</h2>
            <button
              type="button"
              onClick={onExportPdf}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-white/80 hover:bg-white/[0.09] hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>PDF</span>
            </button>
          </div>

          {/* Word Input + Dictionary Search */}
          <label
            htmlFor="word-input"
            className="mb-1.5 block text-xs font-medium text-white/60"
          >
            {t.wordFieldLabel}
          </label>
          <div className="mb-3 flex gap-2">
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
              className="w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#facc15] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleDictionaryLookup}
              disabled={lookupLoading}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-xs font-medium text-white/85 hover:bg-white/[0.1] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{lookupLoading ? '...' : t.dictionarySearch}</span>
            </button>
          </div>

          {/* Dictionary Lookup Panel */}
          {(lookupLoading || lookupError || lookupData) && (
            <div className="mb-4 max-h-52 overflow-y-auto rounded-xl border border-[#facc15]/30 bg-black/60 p-3.5 text-xs leading-relaxed text-white/80">
              {lookupLoading && <p className="text-white/55">{t.searching}</p>}
              {lookupError && <p className="text-[#fca5a5]">{lookupError}</p>}
              {lookupData && (
                <div className="space-y-2.5">
                  {(lookupData.phonetic || lookupData.audioUrl) && (
                    <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                      <span dir="ltr" className="font-mono-nums text-[#fde047]">
                        {lookupData.phonetic || word}
                      </span>
                      <button
                        type="button"
                        onClick={() => speakWord(word)}
                        aria-label={t.pronounceAria}
                        className="inline-flex items-center gap-1 text-white/70 hover:text-white cursor-pointer"
                      >
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <p className="text-[11px] text-white/45">{t.clickDefToFill}</p>

                  {lookupData.definitions.map((d, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setMeaning(d.definition)}
                      dir="ltr"
                      className="block w-full rounded-lg p-1.5 text-left hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <span className="font-semibold text-[#fde047]">
                        {formatCategoryName(d.partOfSpeech, lang)}:
                      </span>{' '}
                      <span className="text-white/80">{d.definition}</span>
                    </button>
                  ))}

                  {lookupData.synonyms.length > 0 && (
                    <div className="pt-1">
                      <span className="mb-1.5 block font-semibold text-white/70">
                        {t.synonyms}:
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {lookupData.synonyms.map((syn) => (
                          <button
                            key={syn}
                            type="button"
                            dir="ltr"
                            onClick={() => setWord(syn)}
                            className="rounded-md border border-[#facc15]/35 bg-[#facc15]/12 px-2 py-0.5 text-[11px] text-[#fef08a] hover:bg-[#facc15]/25 transition-colors cursor-pointer"
                          >
                            {syn}
                          </button>
                        ))}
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
            className="mb-1.5 block text-xs font-medium text-white/60"
          >
            {t.meaningFieldLabel}
          </label>
          <input
            id="meaning-input"
            type="text"
            value={meaning}
            onChange={(e) => setMeaning(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddSingle();
            }}
            placeholder={t.meaningPlaceholder}
            className="mb-2.5 w-full rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-[#facc15] focus:outline-none"
          />

          <p className="mb-4 text-[11px] text-white/45">
            {targetCategoryForAdd
              ? t.addingToCategory(formatCategoryName(targetCategoryForAdd, lang))
              : t.addingToAll}
          </p>

          <button
            type="button"
            disabled={adding}
            onClick={handleAddSingle}
            className="w-full rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] py-3 text-sm font-bold text-black hover:brightness-105 disabled:opacity-50 active:scale-[0.99] transition-all cursor-pointer"
          >
            {adding ? '...' : t.addCard}
          </button>

          {formError && (
            <p role="alert" className="mt-2.5 text-xs text-[#fca5a5]">
              {formError}
            </p>
          )}

          {/* Utility Actions: Bulk Add + Auto Categorize + Full PDF */}
          <div className="mt-5 space-y-2.5 border-t border-white/[0.08] pt-5">
            <button
              type="button"
              onClick={() => {
                setShowBulk((s) => !s);
                setBulkMessage(null);
              }}
              className="flex w-full items-center justify-center gap-2 rounded-full border border-dashed border-white/20 bg-white/[0.02] py-2.5 text-xs font-medium text-[#fef08a] hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.bulkToggle}</span>
            </button>

            {showBulk && (
              <div className="rounded-xl border border-white/10 bg-black/45 p-3.5">
                <p className="mb-2 text-[11px] leading-relaxed text-white/55">
                  {t.bulkFormatHint}
                </p>
                <textarea
                  rows={5}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder="apple - سیب&#10;resilient - تاب‌آور"
                  className="mb-2.5 w-full resize-y rounded-lg border border-white/10 bg-black/50 p-2.5 text-xs text-white placeholder:text-white/30 focus:border-[#facc15] focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={handleBulkSubmit}
                    className="rounded-full bg-white py-2 text-xs font-semibold text-black hover:bg-white/90 disabled:opacity-50 cursor-pointer"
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
                    className="rounded-full border border-white/10 bg-white/[0.04] py-2 text-xs text-white/75 hover:bg-white/[0.08] cursor-pointer"
                  >
                    {t.cancel}
                  </button>
                </div>
                {bulkMessage && (
                  <p className="mt-2.5 text-xs text-[#fde047]">{bulkMessage}</p>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={autoBusy}
              onClick={handleAutoCategorizeClick}
              className="flex w-full items-center justify-center gap-2 rounded-full border border-dashed border-white/20 bg-white/[0.02] py-2.5 text-xs font-medium text-[#fbbf24] hover:bg-white/[0.05] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Tags className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.autoCategorizeBtn}</span>
            </button>

            {autoMsg && (
              <p className="text-center text-xs text-white/60">{autoMsg}</p>
            )}

            <button
              type="button"
              onClick={onExportPdf}
              className="flex w-full items-center justify-center gap-2 rounded-full border border-white/10 bg-white/[0.03] py-2.5 text-xs font-medium text-white/75 hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
            >
              <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.exportPdf}</span>
            </button>
          </div>
        </div>

        {/* Right Column: Vocabulary Library */}
        <div id="library-section" className="lg:col-span-7">
          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">{t.libraryTitle}</h2>
              <p className="mt-0.5 text-xs text-white/45 font-mono-nums">
                {t.cardsCount(cards.filter((c) => !c.mastered).length)}
              </p>
            </div>

            {/* Instant Library Search */}
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute top-1/2 inset-inline-start-3 h-3.5 w-3.5 -translate-y-1/2 text-white/40"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="w-full rounded-full border border-white/12 bg-white/[0.04] py-2 ps-9 pe-3 text-xs text-white placeholder:text-white/40 focus:border-[#facc15] focus:outline-none"
              />
            </div>
          </div>

          {groupedCards.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-10 text-center text-sm text-white/45">
              {searchQuery.trim() ? t.searchNoResults : t.hintNoCards}
            </div>
          ) : (
            <div className="space-y-6">
              {groupedCards.map((group) => (
                <div key={group.category}>
                  <div className="mb-2 flex items-center justify-between border-b border-white/[0.08] pb-2 text-xs">
                    <span className="font-semibold text-[#fde047]">
                      {group.category}
                    </span>
                    <span className="font-mono-nums text-white/40">
                      {group.items.length}
                    </span>
                  </div>

                  <div className="divide-y divide-white/[0.06]">
                    {group.items.map((card) => {
                      if (editingId === card.id) {
                        return (
                          <div key={card.id} className="space-y-2.5 py-3.5">
                            <input
                              type="text"
                              dir="ltr"
                              value={editWord}
                              onChange={(e) => setEditWord(e.target.value)}
                              placeholder={t.wordFieldLabel}
                              className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-white focus:border-[#60a5fa] focus:outline-none"
                            />
                            <input
                              type="text"
                              value={editMeaning}
                              onChange={(e) => setEditMeaning(e.target.value)}
                              placeholder={t.meaningFieldLabel}
                              className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-white focus:border-[#60a5fa] focus:outline-none"
                            />
                            <select
                              value={editCategory}
                              onChange={(e) => setEditCategory(e.target.value)}
                              className="w-full rounded-lg border border-white/15 bg-[#090a15] px-3 py-2 text-xs text-white focus:border-[#60a5fa] focus:outline-none"
                            >
                              <option value="">{t.noCategory}</option>
                              {categories.map((cat) => (
                                <option key={cat} value={cat}>
                                  {formatCategoryName(cat, lang)}
                                </option>
                              ))}
                            </select>
                            {editError && (
                              <p className="text-xs text-[#fca5a5]">{editError}</p>
                            )}
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => saveEdit(card.id)}
                                className="flex-1 rounded-lg bg-white py-2 text-xs font-semibold text-[#070812] hover:bg-white/90 cursor-pointer"
                              >
                                {t.save}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="flex-1 rounded-lg border border-white/12 bg-white/[0.04] py-2 text-xs text-white/75 hover:bg-white/[0.08] cursor-pointer"
                              >
                                {t.cancel}
                              </button>
                            </div>
                          </div>
                        );
                      }

                      const rowStage = getYellowStageStyle(card.reviewCount);
                      return (
                        <div
                          key={card.id}
                          className="group flex items-center justify-between gap-3 py-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span
                                aria-hidden="true"
                                style={{
                                  backgroundColor: rowStage.mid,
                                  boxShadow: `0 0 8px ${rowStage.glow}`,
                                }}
                                className="h-2 w-2 shrink-0 rounded-full"
                              />
                              <span
                                dir="ltr"
                                className="font-semibold text-white text-sm sm:text-[15px]"
                              >
                                {card.word}
                              </span>
                              <span aria-hidden="true" className="text-white/25">
                                —
                              </span>
                              <span className="text-sm text-white/60">
                                {card.meaning}
                              </span>
                              <span
                                aria-hidden="true"
                                className="text-white/20 text-xs"
                              >
                                ·
                              </span>
                              <span className="font-mono-nums text-[11px] text-white/45">
                                {card.reviewCount || 0}/{MASTERY_THRESHOLD}
                              </span>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => speakWord(card.word)}
                              aria-label={t.pronounceAria}
                              className="rounded-lg p-2 text-white/40 hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
                            >
                              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onFocusCard(card.id);
                                document
                                  .getElementById('orbit-stage')
                                  ?.scrollIntoView({ behavior: 'smooth' });
                              }}
                              aria-label={t.focusAria}
                              className="rounded-lg p-2 text-white/40 hover:bg-white/[0.06] hover:text-[#fde047] transition-colors cursor-pointer"
                            >
                              <Orbit className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => startEdit(card)}
                              aria-label={t.editAria}
                              className="rounded-lg p-2 text-white/40 hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteCard(card.id)}
                              aria-label={t.deleteAria}
                              className="rounded-lg p-2 text-white/40 hover:bg-[#eb6052]/15 hover:text-[#fca5a5] transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
