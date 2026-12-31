import type { Lang, VocabCard } from '../types/vocab';
import { generateVocabularyPdf } from './pdfGenerator';
import { buildCardsCsvExport, buildCardsJsonExport } from './speechAndUtils';

export const UNCATEGORIZED_KEY = '__uncategorized__';

export type ExportLevelKey = 'new' | 'learning' | 'familiar' | 'mastered' | 'hard';

export const ALL_EXPORT_LEVELS: ExportLevelKey[] = [
  'new',
  'learning',
  'familiar',
  'mastered',
  'hard',
];

export interface ExportFilterOptions {
  /** 'all' or array of category names (use UNCATEGORIZED_KEY for cards without category) */
  categories: 'all' | string[];
  /** 'all' or array of ExportLevelKey */
  levels: 'all' | ExportLevelKey[];
}

export function cardMatchesExportLevel(card: VocabCard, level: ExportLevelKey): boolean {
  const rc = Number(card.reviewCount || 0);
  const lapses = Number(card.lapseCount || 0);
  const isMastered = Boolean(card.mastered);

  switch (level) {
    case 'mastered':
      return isMastered;
    case 'new':
      return !isMastered && rc === 0 && !card.lastReviewedAt;
    case 'learning':
      return !isMastered && rc >= 1 && rc <= 2;
    case 'familiar':
      return !isMastered && rc >= 3;
    case 'hard':
      return !isMastered && lapses >= 1;
    default:
      return true;
  }
}

export function filterExportCards(
  cards: VocabCard[],
  options: ExportFilterOptions
): VocabCard[] {
  const catSet = options.categories === 'all' ? null : new Set(options.categories);
  const levelList = options.levels === 'all' ? null : options.levels;

  if (catSet !== null && catSet.size === 0) return [];
  if (levelList !== null && levelList.length === 0) return [];

  return cards.filter((card) => {
    if (catSet !== null) {
      const key = card.category && card.category.trim() ? card.category : UNCATEGORIZED_KEY;
      if (!catSet.has(key)) return false;
    }
    if (levelList !== null) {
      const matched = levelList.some((lv) => cardMatchesExportLevel(card, lv));
      if (!matched) return false;
    }
    return true;
  });
}

function isMobileOrStandalonePwa(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isMobile = isIos || /Android|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const navStandalone = Boolean((navigator as { standalone?: boolean }).standalone);
  const mqStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return isMobile || navStandalone || mqStandalone;
}

function triggerBlobDownload(blob: Blob, filename: string, revokeDelayMs = 60000): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), revokeDelayMs);
}

export async function exportCardsAsPdf(
  cards: VocabCard[],
  opts: {
    lang: Lang;
    username: string | null;
    filterSummary?: string;
    onProgress?: (current: number, total: number) => void;
    onFallbackPrint?: () => void;
  }
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `cardora-vocabulary-${dateStamp}.pdf`;

  const pdfBlob = await generateVocabularyPdf(cards, {
    lang: opts.lang,
    username: opts.username,
    filterSummary: opts.filterSummary,
    onProgress: opts.onProgress,
  });

  // On mobile / iOS / Standalone PWA: share native PDF file via Web Share API when supported
  if (isMobileOrStandalonePwa() && typeof File !== 'undefined' && typeof navigator !== 'undefined') {
    try {
      const pdfFile = new File([pdfBlob], filename, { type: 'application/pdf' });
      const canShareFiles =
        typeof navigator.canShare === 'function' && navigator.canShare({ files: [pdfFile] });
      if (canShareFiles && typeof navigator.share === 'function') {
        await navigator.share({
          files: [pdfFile],
          title: 'Cardora Vocabulary PDF',
        });
        return;
      }
    } catch (err) {
      // User dismissed share sheet — exit silently without triggering a fallback download
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (
        err &&
        typeof err === 'object' &&
        'name' in err &&
        (err as { name?: unknown }).name === 'AbortError'
      ) {
        return;
      }
      // Otherwise fall through to blob download link
    }
  }

  triggerBlobDownload(pdfBlob, filename, 60000);
}

export function exportFilteredCardsAsJson(cards: VocabCard[], filenamePrefix = 'cardora'): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const dateStamp = new Date().toISOString().slice(0, 10);
  const blob = new Blob([buildCardsJsonExport(cards)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}-${dateStamp}.json`;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportFilteredCardsAsCsv(cards: VocabCard[], filenamePrefix = 'cardora'): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const dateStamp = new Date().toISOString().slice(0, 10);
  const blob = new Blob([buildCardsCsvExport(cards)], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}-${dateStamp}.csv`;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
