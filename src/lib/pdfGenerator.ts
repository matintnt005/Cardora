import type { Lang, VocabCard } from '../types/vocab';
import { formatCategoryName, translations } from './i18n';
import { splitMeanings } from './meanings';
import { sanitizePhonetic } from './speechAndUtils';

// A4 @ 150 DPI
const PAGE_WIDTH_PX = 1240;
const PAGE_HEIGHT_PX = 1754;
const PDF_PAGE_WIDTH_PT = 595.28;
const PDF_PAGE_HEIGHT_PT = 841.89;

const MARGIN_X = 72;
const MARGIN_TOP = 64;
const FOOTER_RESERVE = 78;
const CONTENT_WIDTH = PAGE_WIDTH_PX - MARGIN_X * 2;
const PAGE_BOTTOM_Y = PAGE_HEIGHT_PX - FOOTER_RESERVE;
const HEADER_HEIGHT_FIRST_PAGE = 152;
const HEADER_HEIGHT_CONT_PAGE = 42;
const BLOCK_GAP = 16;

const RTL_CHAR_REGEX =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

const FONT_HEADER_SERIF = '400 62px "Instrument Serif", Georgia, "Times New Roman", serif';
const FONT_WORD = '700 30px "DM Sans", "Vazirmatn", "Noto Sans", system-ui, sans-serif';
const FONT_INDEX = '600 22px "DM Sans", "Noto Sans", system-ui, sans-serif';
const FONT_IPA = '500 21px "Noto Sans", "Lucida Sans Unicode", "DejaVu Sans", system-ui, sans-serif';
const FONT_PILL = '600 17px "Vazirmatn", "DM Sans", "Noto Sans", system-ui, sans-serif';
const FONT_MEANING = '500 24px "Vazirmatn", "DM Sans", "Noto Sans", system-ui, sans-serif';
const FONT_EXTRA = '400 19px "Vazirmatn", "DM Sans", "Noto Sans", system-ui, sans-serif';
const FONT_EXAMPLE = 'italic 400 19px "Vazirmatn", "DM Sans", "Noto Sans", system-ui, sans-serif';
const FONT_META = '500 19px "Vazirmatn", "DM Sans", "Noto Sans", system-ui, sans-serif';
const FONT_FILTER = '500 17px "Vazirmatn", "DM Sans", "Noto Sans", system-ui, sans-serif';
const FONT_FOOTER = '500 17px "DM Sans", "Noto Sans", system-ui, sans-serif';

const COLOR_BG = '#FFFFFF';
const COLOR_INK = '#18181B';
const COLOR_MUTED = '#52525B';
const COLOR_SUBTLE = '#71717A';
const COLOR_GOLD = '#B45309';
const COLOR_GOLD_BG = '#FEF3C7';
const COLOR_GOLD_BORDER = '#F59E0B';
const COLOR_DIVIDER = '#E4E4E7';
const COLOR_CARD_BG = '#FAFAFA';
const COLOR_NEUTRAL_PILL_BG = '#F4F4F5';
const COLOR_BLUE_BG = '#E0F2FE';
const COLOR_BLUE_INK = '#0369A1';
const COLOR_GREEN_INK = '#047857';
const COLOR_ROSE_BG = '#FFE4E6';
const COLOR_ROSE_INK = '#BE123C';
const COLOR_GREEN_BG = '#ECFDF5';

export interface GeneratePdfOptions {
  lang: Lang;
  username: string | null;
  filterSummary?: string;
  onProgress?: (current: number, total: number) => void;
}

interface PillLayout {
  text: string;
  bg: string;
  fg: string;
  width: number;
}

interface MeasuredBlock {
  index: number;
  word: string;
  phonetic: string;
  pills: PillLayout[];
  meaningLines: string[];
  meaningIsRtl: boolean;
  synLines: string[];
  antLines: string[];
  exampleLines: string[];
  exampleIsRtl: boolean;
  height: number;
  wordLines: string[];
  pillsInline: boolean;
}

function hasRtlChars(text: string): boolean {
  return RTL_CHAR_REGEX.test(text);
}

function setCanvasTextDir(
  ctx: CanvasRenderingContext2D,
  dir: 'ltr' | 'rtl',
  align: CanvasTextAlign
): void {
  if ('direction' in ctx) {
    (ctx as CanvasRenderingContext2D & { direction: CanvasDirection }).direction = dir;
  }
  ctx.textAlign = align;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines?: number
): string[] {
  const clean = text.trim();
  if (!clean) return [];

  const paragraphs = clean.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmedPara = para.trim();
    if (!trimmedPara) continue;
    const words = trimmedPara.split(/\s+/);
    let current = '';

    for (const token of words) {
      const candidate = current ? `${current} ${token}` : token;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        continue;
      }

      if (current) {
        lines.push(current);
        current = '';
        if (maxLines && lines.length >= maxLines) return lines;
      }

      if (ctx.measureText(token).width <= maxWidth) {
        current = token;
      } else {
        // Hard-break an extra-long single token so it never overflows the page edge
        let chunk = '';
        for (const ch of token) {
          const nextChunk = chunk + ch;
          if (chunk && ctx.measureText(nextChunk).width > maxWidth) {
            lines.push(chunk);
            chunk = ch;
            if (maxLines && lines.length >= maxLines) return lines;
          } else {
            chunk = nextChunk;
          }
        }
        current = chunk;
      }
    }

    if (current) {
      lines.push(current);
      if (maxLines && lines.length >= maxLines) return lines;
    }
  }

  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function resolveLevelPill(
  card: VocabCard,
  lang: Lang
): { text: string; bg: string; fg: string } {
  const rc = Number(card.reviewCount || 0);
  const lapses = Number(card.lapseCount || 0);
  if (card.mastered) {
    return {
      text: lang === 'fa' ? 'مسلط (5/5)' : 'Mastered (5/5)',
      bg: COLOR_BLUE_BG,
      fg: COLOR_BLUE_INK,
    };
  }
  if (lapses >= 1) {
    return {
      text: lang === 'fa' ? `دشوار (${rc}/5)` : `Hard (${rc}/5)`,
      bg: COLOR_ROSE_BG,
      fg: COLOR_ROSE_INK,
    };
  }
  if (rc >= 3) {
    return {
      text: lang === 'fa' ? `آشنا (${rc}/5)` : `Familiar (${rc}/5)`,
      bg: COLOR_GREEN_BG,
      fg: COLOR_GREEN_INK,
    };
  }
  if (rc >= 1) {
    return {
      text: lang === 'fa' ? `در حال یادگیری (${rc}/5)` : `Learning (${rc}/5)`,
      bg: COLOR_GOLD_BG,
      fg: '#92400E',
    };
  }
  return {
    text: lang === 'fa' ? 'جدید (0/5)' : 'New (0/5)',
    bg: COLOR_NEUTRAL_PILL_BG,
    fg: COLOR_MUTED,
  };
}

function measureCardBlock(
  ctx: CanvasRenderingContext2D,
  card: VocabCard,
  index: number,
  lang: Lang
): MeasuredBlock {
  const t = translations[lang];
  const innerPadX = 24;
  const innerPadY = 18;
  const innerW = CONTENT_WIDTH - innerPadX * 2;

  ctx.font = FONT_INDEX;
  const indexLabel = `${index}.`;
  const indexW = ctx.measureText(indexLabel).width + 14;
  const phonetic = sanitizePhonetic(card.phonetic);

  // Measure pills first so we know whether they fit inline beside the word
  ctx.font = FONT_PILL;
  const pills: PillLayout[] = [];
  const catLabel = card.category ? formatCategoryName(card.category, lang) : t.noCategory;
  if (catLabel) {
    const cleanCat = catLabel.length > 26 ? `${catLabel.slice(0, 25)}…` : catLabel;
    pills.push({
      text: cleanCat,
      bg: COLOR_NEUTRAL_PILL_BG,
      fg: COLOR_MUTED,
      width: Math.ceil(ctx.measureText(cleanCat).width) + 24,
    });
  }
  const lvPill = resolveLevelPill(card, lang);
  pills.push({
    text: lvPill.text,
    bg: lvPill.bg,
    fg: lvPill.fg,
    width: Math.ceil(ctx.measureText(lvPill.text).width) + 24,
  });

  const pillsTotalW = pills.reduce((sum, p) => sum + p.width, 0) + Math.max(0, pills.length - 1) * 8;
  const maxInlineWordW = innerW - indexW - pillsTotalW - 20;
  const pillsInline = maxInlineWordW >= 260;

  ctx.font = FONT_WORD;
  setCanvasTextDir(ctx, 'ltr', 'left');
  const wordLines = wrapTextLines(
    ctx,
    card.word,
    pillsInline ? maxInlineWordW : Math.max(220, innerW - indexW),
    2
  );

  // Meanings
  const parsedMeanings = splitMeanings(card.meaning);
  const meaningIsRtl = hasRtlChars(card.meaning);
  const meaningJoined =
    parsedMeanings.length > 0
      ? parsedMeanings.join(meaningIsRtl ? ' ، ' : ', ')
      : card.meaning.trim();
  ctx.font = FONT_MEANING;
  setCanvasTextDir(ctx, meaningIsRtl ? 'rtl' : 'ltr', meaningIsRtl ? 'right' : 'left');
  const meaningLines = wrapTextLines(ctx, meaningJoined, innerW, 6);

  // Optional compact lines
  ctx.font = FONT_EXTRA;
  setCanvasTextDir(ctx, 'ltr', 'left');
  const synLines =
    Array.isArray(card.synonyms) && card.synonyms.length > 0
      ? wrapTextLines(ctx, `≈ ${card.synonyms.slice(0, 6).join(', ')}`, innerW, 2)
      : [];
  const antLines =
    Array.isArray(card.antonyms) && card.antonyms.length > 0
      ? wrapTextLines(ctx, `≠ ${card.antonyms.slice(0, 5).join(', ')}`, innerW, 2)
      : [];

  const exampleText = card.example?.trim() || '';
  const exampleIsRtl = exampleText ? hasRtlChars(exampleText) : false;
  ctx.font = FONT_EXAMPLE;
  setCanvasTextDir(ctx, exampleIsRtl ? 'rtl' : 'ltr', exampleIsRtl ? 'right' : 'left');
  const exampleLines = exampleText ? wrapTextLines(ctx, `“${exampleText}”`, innerW, 3) : [];

  // Calculate total block height
  let h = innerPadY;
  h += Math.max(1, wordLines.length) * 36;
  if (phonetic) h += 28;
  if (!pillsInline) h += 38;
  h += 10; // gap before meanings
  h += Math.max(1, meaningLines.length) * 34;
  if (synLines.length > 0) h += 8 + synLines.length * 26;
  if (antLines.length > 0) h += 4 + antLines.length * 26;
  if (exampleLines.length > 0) h += 8 + exampleLines.length * 27;
  h += innerPadY;

  return {
    index,
    word: card.word,
    phonetic,
    pills,
    meaningLines,
    meaningIsRtl,
    synLines,
    antLines,
    exampleLines,
    exampleIsRtl,
    height: h,
    wordLines: wordLines.length > 0 ? wordLines : [card.word],
    pillsInline,
  };
}

function drawFirstPageHeader(
  ctx: CanvasRenderingContext2D,
  opts: {
    lang: Lang;
    username: string | null;
    filterSummary?: string;
    totalCount: number;
    dateStr: string;
  }
): void {
  const { lang, username, filterSummary, totalCount, dateStr } = opts;
  const topY = MARGIN_TOP;

  // Brand title in Instrument Serif
  ctx.font = FONT_HEADER_SERIF;
  ctx.fillStyle = COLOR_INK;
  ctx.textBaseline = 'top';
  setCanvasTextDir(ctx, 'ltr', 'left');
  ctx.fillText('Cardora', MARGIN_X, topY - 8);

  // Subtle subtitle below brand
  ctx.font = FONT_META;
  ctx.fillStyle = COLOR_SUBTLE;
  const subParts = [
    lang === 'fa' ? 'Vocabulary Sheet' : 'Vocabulary Sheet',
    username ? username : '',
  ].filter(Boolean);
  ctx.fillText(subParts.join(' · '), MARGIN_X, topY + 56);

  // Right-side metadata (English digits 0-9)
  ctx.font = FONT_META;
  ctx.fillStyle = COLOR_MUTED;
  setCanvasTextDir(ctx, 'ltr', 'right');
  ctx.fillText(dateStr, PAGE_WIDTH_PX - MARGIN_X, topY + 8);
  ctx.fillStyle = COLOR_GOLD;
  ctx.font = '600 20px "DM Sans", "Vazirmatn", "Noto Sans", system-ui, sans-serif';
  ctx.fillText(`${totalCount} ${totalCount === 1 ? 'word' : 'words'}`, PAGE_WIDTH_PX - MARGIN_X, topY + 36);

  // Active filter summary chip (if present)
  if (filterSummary) {
    ctx.font = FONT_FILTER;
    const isRtlFilter = hasRtlChars(filterSummary);
    const maxFilterW = CONTENT_WIDTH - 24;
    const cleanFilter =
      ctx.measureText(filterSummary).width > maxFilterW
        ? `${filterSummary.slice(0, 88)}…`
        : filterSummary;
    const chipW = Math.min(CONTENT_WIDTH, Math.ceil(ctx.measureText(cleanFilter).width) + 28);
    drawRoundedRect(ctx, MARGIN_X, topY + 90, chipW, 34, 8);
    ctx.fillStyle = COLOR_GOLD_BG;
    ctx.fill();
    ctx.strokeStyle = 'rgba(180, 83, 9, 0.25)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#92400E';
    ctx.textBaseline = 'middle';
    if (isRtlFilter) {
      setCanvasTextDir(ctx, 'rtl', 'right');
      ctx.fillText(cleanFilter, MARGIN_X + chipW - 14, topY + 107);
    } else {
      setCanvasTextDir(ctx, 'ltr', 'left');
      ctx.fillText(cleanFilter, MARGIN_X + 14, topY + 107);
    }
  }

  // Editorial antique-gold divider line
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, topY + HEADER_HEIGHT_FIRST_PAGE - 14);
  ctx.lineTo(PAGE_WIDTH_PX - MARGIN_X, topY + HEADER_HEIGHT_FIRST_PAGE - 14);
  ctx.strokeStyle = COLOR_GOLD;
  ctx.lineWidth = 2.5;
  ctx.stroke();
}

function drawContinuationHeader(ctx: CanvasRenderingContext2D): void {
  ctx.textBaseline = 'top';
  ctx.font = '600 18px "Instrument Serif", Georgia, serif';
  ctx.fillStyle = COLOR_SUBTLE;
  setCanvasTextDir(ctx, 'ltr', 'left');
  ctx.fillText('Cardora', MARGIN_X, 34);

  ctx.beginPath();
  ctx.moveTo(MARGIN_X, MARGIN_TOP + 12);
  ctx.lineTo(PAGE_WIDTH_PX - MARGIN_X, MARGIN_TOP + 12);
  ctx.strokeStyle = COLOR_DIVIDER;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  pageNumber: number,
  totalPages: number
): void {
  const lineY = PAGE_HEIGHT_PX - 54;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, lineY);
  ctx.lineTo(PAGE_WIDTH_PX - MARGIN_X, lineY);
  ctx.strokeStyle = COLOR_DIVIDER;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.font = FONT_FOOTER;
  ctx.fillStyle = COLOR_SUBTLE;
  ctx.textBaseline = 'middle';
  setCanvasTextDir(ctx, 'ltr', 'center');
  ctx.fillText(
    `Cardora · Page ${pageNumber} of ${totalPages}`,
    PAGE_WIDTH_PX / 2,
    PAGE_HEIGHT_PX - 30
  );
}

function drawCardBlock(
  ctx: CanvasRenderingContext2D,
  block: MeasuredBlock,
  topY: number
): void {
  const innerPadX = 24;
  const innerPadY = 18;
  const leftX = MARGIN_X + innerPadX;
  const rightX = PAGE_WIDTH_PX - MARGIN_X - innerPadX;

  // Editorial card surface
  drawRoundedRect(ctx, MARGIN_X, topY, CONTENT_WIDTH, block.height, 14);
  ctx.fillStyle = COLOR_CARD_BG;
  ctx.fill();
  ctx.strokeStyle = COLOR_DIVIDER;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // Subtle gold left accent stripe
  drawRoundedRect(ctx, MARGIN_X, topY + 14, 4, Math.max(20, block.height - 28), 2);
  ctx.fillStyle = COLOR_GOLD_BORDER;
  ctx.fill();

  let cursorY = topY + innerPadY;
  ctx.textBaseline = 'top';

  // Top row: Index + Word (left) and Category / Level pills (right)
  ctx.font = FONT_INDEX;
  ctx.fillStyle = COLOR_GOLD;
  setCanvasTextDir(ctx, 'ltr', 'left');
  const indexLabel = `${block.index}.`;
  const indexW = ctx.measureText(indexLabel).width + 12;
  ctx.fillText(indexLabel, leftX, cursorY + 6);

  // Pills right-aligned on first line when space allows; otherwise placed neatly below word/IPA
  if (block.pillsInline) {
    let pillRight = rightX;
    ctx.font = FONT_PILL;
    for (let i = block.pills.length - 1; i >= 0; i--) {
      const p = block.pills[i];
      const px = pillRight - p.width;
      const py = cursorY + 2;
      drawRoundedRect(ctx, px, py, p.width, 30, 15);
      ctx.fillStyle = p.bg;
      ctx.fill();
      ctx.fillStyle = p.fg;
      ctx.textBaseline = 'middle';
      setCanvasTextDir(ctx, hasRtlChars(p.text) ? 'rtl' : 'ltr', 'center');
      ctx.fillText(p.text, px + p.width / 2, py + 15.5);
      pillRight = px - 8;
    }
  }

  // Word lines
  ctx.textBaseline = 'top';
  ctx.font = FONT_WORD;
  ctx.fillStyle = COLOR_INK;
  setCanvasTextDir(ctx, 'ltr', 'left');
  for (const wLine of block.wordLines) {
    ctx.fillText(wLine, leftX + indexW, cursorY);
    cursorY += 36;
  }

  // Phonetic IPA
  if (block.phonetic) {
    ctx.font = FONT_IPA;
    ctx.fillStyle = COLOR_GOLD;
    setCanvasTextDir(ctx, 'ltr', 'left');
    ctx.fillText(block.phonetic, leftX + indexW, cursorY);
    cursorY += 28;
  }

  if (!block.pillsInline) {
    let pillLeft = leftX + indexW;
    ctx.font = FONT_PILL;
    const py = cursorY + 4;
    for (const p of block.pills) {
      drawRoundedRect(ctx, pillLeft, py, p.width, 30, 15);
      ctx.fillStyle = p.bg;
      ctx.fill();
      ctx.fillStyle = p.fg;
      ctx.textBaseline = 'middle';
      setCanvasTextDir(ctx, hasRtlChars(p.text) ? 'rtl' : 'ltr', 'center');
      ctx.fillText(p.text, pillLeft + p.width / 2, py + 15.5);
      pillLeft += p.width + 8;
    }
    cursorY += 38;
  }

  cursorY += 10;

  // Meanings (RTL right-aligned automatically when Persian/Arabic chars exist)
  ctx.font = FONT_MEANING;
  ctx.fillStyle = COLOR_INK;
  setCanvasTextDir(
    ctx,
    block.meaningIsRtl ? 'rtl' : 'ltr',
    block.meaningIsRtl ? 'right' : 'left'
  );
  const meaningAnchorX = block.meaningIsRtl ? rightX : leftX;
  for (const line of block.meaningLines) {
    ctx.fillText(line, meaningAnchorX, cursorY);
    cursorY += 34;
  }

  // Optional synonyms
  if (block.synLines.length > 0) {
    cursorY += 8;
    ctx.font = FONT_EXTRA;
    ctx.fillStyle = COLOR_GREEN_INK;
    setCanvasTextDir(ctx, 'ltr', 'left');
    for (const line of block.synLines) {
      ctx.fillText(line, leftX, cursorY);
      cursorY += 26;
    }
  }

  // Optional antonyms
  if (block.antLines.length > 0) {
    cursorY += 4;
    ctx.font = FONT_EXTRA;
    ctx.fillStyle = COLOR_BLUE_INK;
    setCanvasTextDir(ctx, 'ltr', 'left');
    for (const line of block.antLines) {
      ctx.fillText(line, leftX, cursorY);
      cursorY += 26;
    }
  }

  // Optional example sentence
  if (block.exampleLines.length > 0) {
    cursorY += 8;
    ctx.font = FONT_EXAMPLE;
    ctx.fillStyle = COLOR_MUTED;
    setCanvasTextDir(
      ctx,
      block.exampleIsRtl ? 'rtl' : 'ltr',
      block.exampleIsRtl ? 'right' : 'left'
    );
    const exAnchorX = block.exampleIsRtl ? rightX : leftX;
    for (const line of block.exampleLines) {
      ctx.fillText(line, exAnchorX, cursorY);
      cursorY += 27;
    }
  }
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function buildPdfBlobFromJpegs(
  pages: Array<{ bytes: Uint8Array; width: number; height: number }>
): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let byteOffset = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    byteOffset += bytes.byteLength;
  };
  const pushStr = (str: string) => {
    pushBytes(encoder.encode(str));
  };

  // PDF 1.4 binary header
  pushBytes(
    new Uint8Array([
      0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a,
      0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
    ])
  );

  const totalObjects = 2 + pages.length * 3;
  const offsets = new Array<number>(totalObjects + 1).fill(0);
  const pageObjIds: number[] = [];

  for (let i = 0; i < pages.length; i++) {
    pageObjIds.push(5 + i * 3);
  }

  // 1: Catalog
  offsets[1] = byteOffset;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  offsets[2] = byteOffset;
  const kidsRef = pageObjIds.map((id) => `${id} 0 R`).join(' ');
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [ ${kidsRef} ] /Count ${pages.length} >>\nendobj\n`);

  // Image XObject, content stream, and Page object per page
  for (let i = 0; i < pages.length; i++) {
    const imgId = 3 + i * 3;
    const contentId = 4 + i * 3;
    const pageId = 5 + i * 3;
    const page = pages[i];

    offsets[imgId] = byteOffset;
    pushStr(
      `${imgId} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ` +
        `/Length ${page.bytes.byteLength} >>\nstream\n`
    );
    pushBytes(page.bytes);
    pushStr('\nendstream\nendobj\n');

    const contentCmd = `q\n${PDF_PAGE_WIDTH_PT} 0 0 ${PDF_PAGE_HEIGHT_PT} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = encoder.encode(contentCmd);
    offsets[contentId] = byteOffset;
    pushStr(
      `${contentId} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`
    );
    pushBytes(contentBytes);
    pushStr('endstream\nendobj\n');

    offsets[pageId] = byteOffset;
    pushStr(
      `${pageId} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PAGE_WIDTH_PT} ${PDF_PAGE_HEIGHT_PT}] ` +
        `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\n` +
        `endobj\n`
    );
  }

  // Exact byte-offset xref table
  const xrefOffset = byteOffset;
  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id++) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  return new Blob(chunks as BlobPart[], { type: 'application/pdf' });
}

export async function generateVocabularyPdf(
  cards: VocabCard[],
  opts: GeneratePdfOptions
): Promise<Blob> {
  if (typeof document === 'undefined') {
    throw new Error('PDF generation requires a browser environment.');
  }

  // Wait for custom web fonts (Instrument Serif, Noto Sans, Vazirmatn, DM Sans) without hanging offline
  try {
    if (document.fonts?.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise<void>((resolve) => window.setTimeout(resolve, 2000)),
      ]);
    }
  } catch {
    // Proceed with fallback system fonts
  }

  const canvas = document.createElement('canvas');
  canvas.width = PAGE_WIDTH_PX;
  canvas.height = PAGE_HEIGHT_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable.');
  }

  // Phase 1: measure all word entries and paginate without splitting any entry across pages
  const paginatedPages: MeasuredBlock[][] = [[]];
  let currentY = MARGIN_TOP + HEADER_HEIGHT_FIRST_PAGE;

  for (let i = 0; i < cards.length; i++) {
    const block = measureCardBlock(ctx, cards[i], i + 1, opts.lang);
    const currentPage = paginatedPages[paginatedPages.length - 1];
    if (currentPage.length > 0 && currentY + block.height > PAGE_BOTTOM_Y) {
      paginatedPages.push([block]);
      currentY = MARGIN_TOP + HEADER_HEIGHT_CONT_PAGE + block.height + BLOCK_GAP;
    } else {
      currentPage.push(block);
      currentY += block.height + BLOCK_GAP;
    }

    // Yield periodically while measuring very large decks (1000+ words)
    if (i > 0 && i % 150 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  const totalPages = paginatedPages.length;
  const now = new Date();
  const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;

  // Phase 2: render each page onto the single reusable canvas and encode to JPEG
  const pageImages: Array<{ bytes: Uint8Array; width: number; height: number }> = [];
  for (let p = 0; p < totalPages; p++) {
    opts.onProgress?.(p + 1, totalPages);

    ctx.fillStyle = COLOR_BG;
    ctx.fillRect(0, 0, PAGE_WIDTH_PX, PAGE_HEIGHT_PX);

    let y = MARGIN_TOP;
    if (p === 0) {
      drawFirstPageHeader(ctx, {
        lang: opts.lang,
        username: opts.username,
        filterSummary: opts.filterSummary,
        totalCount: cards.length,
        dateStr,
      });
      y = MARGIN_TOP + HEADER_HEIGHT_FIRST_PAGE;
    } else {
      drawContinuationHeader(ctx);
      y = MARGIN_TOP + HEADER_HEIGHT_CONT_PAGE;
    }

    const blocks = paginatedPages[p];
    if (blocks.length === 0) {
      ctx.font = FONT_MEANING;
      ctx.fillStyle = COLOR_SUBTLE;
      ctx.textBaseline = 'middle';
      const emptyMsg = translations[opts.lang].exportNoMatch;
      const isRtlEmpty = hasRtlChars(emptyMsg);
      setCanvasTextDir(ctx, isRtlEmpty ? 'rtl' : 'ltr', 'center');
      ctx.fillText(emptyMsg, PAGE_WIDTH_PX / 2, y + 120);
    } else {
      for (const block of blocks) {
        drawCardBlock(ctx, block, y);
        y += block.height + BLOCK_GAP;
      }
    }

    drawFooter(ctx, p + 1, totalPages);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    pageImages.push({
      bytes: dataUrlToUint8Array(dataUrl),
      width: PAGE_WIDTH_PX,
      height: PAGE_HEIGHT_PX,
    });

    // Yield between pages so iPhone Safari stays responsive
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  // Release canvas memory immediately
  canvas.width = 0;
  canvas.height = 0;

  return buildPdfBlobFromJpegs(pageImages);
}
