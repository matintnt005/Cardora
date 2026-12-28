import type { Lang, VocabCard } from '../types/vocab';
import { formatCategoryName, translations } from './i18n';
import {
  buildCardsCsvExport,
  buildCardsJsonExport,
  sanitizePhonetic,
} from './speechAndUtils';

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

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isIosStandalonePwa(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  const navStandalone = Boolean((navigator as { standalone?: boolean }).standalone);
  const mqStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  return navStandalone || mqStandalone;
}

function buildPrintableHtmlDocument(
  cards: VocabCard[],
  opts: {
    lang: Lang;
    username: string | null;
    filterSummary?: string;
  }
): string {
  const { lang, username, filterSummary } = opts;
  const t = translations[lang];
  const dir = lang === 'fa' ? 'rtl' : 'ltr';

  const groups = new Map<string, VocabCard[]>();
  for (const c of cards) {
    const label = c.category ? formatCategoryName(c.category, lang) : t.noCategory;
    const list = groups.get(label) || [];
    list.push(c);
    groups.set(label, list);
  }

  const orderedKeys = Array.from(groups.keys()).sort((a, b) => {
    if (a === t.noCategory) return 1;
    if (b === t.noCategory) return -1;
    return a.localeCompare(b);
  });

  const sectionsHtml = orderedKeys
    .map((key) => {
      const groupCards = groups.get(key) || [];
      const rowsHtml = groupCards
        .map((c) => {
          const cleanPhon = sanitizePhonetic(c.phonetic);
          const metaParts = [cleanPhon, c.partOfSpeech ? String(c.partOfSpeech).trim() : ''].filter(
            Boolean
          );
          const metaHtml = metaParts.length
            ? `<div class="meta" dir="ltr">${
                cleanPhon ? `<span class="ipa">${escapeHtml(cleanPhon)}</span>` : ''
              }${
                cleanPhon && c.partOfSpeech ? ' · ' : ''
              }${
                c.partOfSpeech ? `<span>${escapeHtml(c.partOfSpeech)}</span>` : ''
              }</div>`
            : '';
          const exampleHtml = c.example
            ? `<div class="example" dir="auto">${escapeHtml(c.example)}</div>`
            : '';
          const extras: string[] = [];
          if (Array.isArray(c.synonyms) && c.synonyms.length) {
            extras.push(`<span class="tag-syn">≈ ${escapeHtml(c.synonyms.slice(0, 6).join(', '))}</span>`);
          }
          if (Array.isArray(c.antonyms) && c.antonyms.length) {
            extras.push(`<span class="tag-ant">≠ ${escapeHtml(c.antonyms.slice(0, 5).join(', '))}</span>`);
          }
          const extrasHtml = extras.length
            ? `<div class="extras" dir="ltr">${extras.join(' &nbsp; ')}</div>`
            : '';
          const statusLabel = c.mastered
            ? lang === 'fa'
              ? 'مسلط'
              : 'Mastered'
            : `${Math.min(5, Math.max(0, c.reviewCount || 0))}/5`;

          return `<tr>
            <td class="col-word">
              <div class="word-line" dir="ltr">
                <span class="word">${escapeHtml(c.word)}</span>
                <span class="stage">${escapeHtml(statusLabel)}</span>
              </div>
              ${metaHtml}
              ${exampleHtml}
            </td>
            <td class="col-meaning">
              <div class="meaning" dir="auto">${escapeHtml(c.meaning)}</div>
              ${extrasHtml}
              ${c.notes ? `<div class="notes" dir="auto">${escapeHtml(c.notes)}</div>` : ''}
            </td>
          </tr>`;
        })
        .join('');

      return `<section class="cat-block">
        <div class="cat-header">
          <span dir="auto">${escapeHtml(key)}</span>
          <span class="cat-count">${groupCards.length}</span>
        </div>
        <table>
          <tbody>${rowsHtml}</tbody>
        </table>
      </section>`;
    })
    .join('');

  const dateStr = new Date().toLocaleDateString(lang === 'fa' ? 'en-GB' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  return `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
  <meta charset="UTF-8" />
  <title>Cardora — Vocabulary Sheet</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Instrument+Serif:ital@0;1&family=Noto+Sans:wght@400;500&family=Vazirmatn:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    @page { size: auto; margin: 14mm 12mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #1A1715;
      font-family: 'Vazirmatn', 'DM Sans', 'Noto Sans', system-ui, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      max-width: 820px;
      margin: 0 auto;
      padding: 8px 4px 20px;
    }
    .header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      border-bottom: 2px solid #B45309;
      padding-bottom: 10px;
      margin-bottom: 16px;
    }
    .brand {
      font-family: 'Instrument Serif', 'DM Sans', Georgia, serif;
      font-size: 28px;
      font-weight: 400;
      letter-spacing: -0.015em;
      color: #1A1715;
      direction: ltr;
      unicode-bidi: isolate;
      line-height: 1;
    }
    .brand-sub {
      font-size: 12px;
      color: #625B54;
      margin-top: 4px;
    }
    .header-meta {
      text-align: ${dir === 'rtl' ? 'left' : 'right'};
      font-size: 11px;
      color: #625B54;
      line-height: 1.5;
    }
    .filter-line {
      font-size: 10.5px;
      color: #92400E;
      background: #FEF3C7;
      border: 1px solid #F59E0B55;
      border-radius: 6px;
      padding: 5px 9px;
      margin-bottom: 14px;
      display: inline-block;
    }
    .cat-block {
      margin-bottom: 18px;
      break-inside: auto;
    }
    .cat-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 13px;
      font-weight: 700;
      color: #1A1715;
      background: #F7F4EE;
      border-bottom: 1.5px solid #D9770688;
      padding: 6px 10px;
      border-radius: 6px 6px 0 0;
      break-after: avoid;
      page-break-after: avoid;
    }
    .cat-count {
      font-size: 10.5px;
      font-weight: 600;
      color: #92400E;
      direction: ltr;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }
    tr {
      break-inside: avoid;
      page-break-inside: avoid;
      border-bottom: 1px solid #E7E1D6;
    }
    td {
      padding: 8px 10px;
      vertical-align: top;
    }
    td.col-word { width: 42%; }
    td.col-meaning { width: 58%; }
    .word-line {
      display: flex;
      align-items: baseline;
      gap: 8px;
      flex-wrap: wrap;
    }
    .word {
      font-size: 13.5px;
      font-weight: 700;
      color: #1A1715;
    }
    .stage {
      font-size: 9.5px;
      color: #92400E;
      background: #FEF3C7;
      border-radius: 4px;
      padding: 1px 5px;
      font-weight: 600;
    }
    .meta {
      font-size: 10.5px;
      color: #625B54;
      margin-top: 2px;
    }
    .ipa {
      font-family: 'Noto Sans', 'Lucida Sans Unicode', 'DejaVu Sans', system-ui, sans-serif;
      direction: ltr;
      unicode-bidi: isolate;
      font-variant-ligatures: none;
      color: #B45309;
    }
    .example {
      font-size: 10.5px;
      font-style: italic;
      color: #4A443E;
      margin-top: 3px;
      line-height: 1.45;
    }
    .meaning {
      font-size: 12.5px;
      font-weight: 500;
      color: #1A1715;
      line-height: 1.55;
    }
    .extras {
      margin-top: 4px;
      font-size: 10px;
      line-height: 1.45;
    }
    .tag-syn { color: #047857; }
    .tag-ant { color: #0369A1; }
    .notes {
      margin-top: 3px;
      font-size: 10px;
      color: #625B54;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <header class="header">
      <div>
        <div class="brand" dir="ltr" lang="en">Cardora</div>
        <div class="brand-sub">${escapeHtml(t.printTitle)}${username ? ` — ${escapeHtml(username)}` : ''}</div>
      </div>
      <div class="header-meta">
        <div>${escapeHtml(t.printSub(cards.length))}</div>
        <div dir="ltr">${escapeHtml(dateStr)}</div>
      </div>
    </header>
    ${filterSummary ? `<div class="filter-line" dir="auto">${escapeHtml(filterSummary)}</div>` : ''}
    ${sectionsHtml || `<p style="text-align:center;color:#625B54;padding:32px 0;">${escapeHtml(t.exportNoMatch)}</p>`}
  </div>
</body>
</html>`;
}

export function exportCardsAsPdf(
  cards: VocabCard[],
  opts: {
    lang: Lang;
    username: string | null;
    filterSummary?: string;
    onFallbackPrint?: () => void;
  }
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // On iOS Standalone PWA, hidden iframe printing can be ignored by WebKit — use in-page @media print fallback sheet.
  if (isIosStandalonePwa() && opts.onFallbackPrint) {
    opts.onFallbackPrint();
    return;
  }

  try {
    const html = buildPrintableHtmlDocument(cards, opts);
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    let printed = false;
    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }, 300);
    };

    const runPrint = async () => {
      if (printed || cleaned) return;
      printed = true;
      const win = iframe.contentWindow;
      const doc = iframe.contentDocument;
      if (!win || !doc) {
        cleanup();
        opts.onFallbackPrint?.();
        return;
      }

      try {
        if (doc.fonts && doc.fonts.ready) {
          await Promise.race([
            doc.fonts.ready,
            new Promise((resolve) => window.setTimeout(resolve, 1800)),
          ]);
        }
      } catch {
        // Offline or font timeout — still print immediately
      }

      try {
        win.addEventListener('afterprint', cleanup, { once: true });
        win.focus();
        win.print();
      } catch {
        cleanup();
        opts.onFallbackPrint?.();
        return;
      }

      // Safety fallback cleanup in case browser doesn't fire afterprint
      window.setTimeout(cleanup, 60000);
    };

    iframe.onload = () => {
      void runPrint();
    };

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      cleanup();
      opts.onFallbackPrint?.();
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    // Ensure print triggers even if onload fired synchronously before assignment
    window.setTimeout(() => {
      void runPrint();
    }, 900);
  } catch {
    opts.onFallbackPrint?.();
  }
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
