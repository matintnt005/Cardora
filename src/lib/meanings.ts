const PERSIAN_ARABIC_RE = /[\u0600-\u06FF]/;
const DEFAULT_MAX_MEANINGS = 20;
const DEFAULT_MAX_LENGTH = 800;

/**
 * Split a stored or typed meaning string into individual clean meanings.
 * Supports Persian comma (،), comma (,), semicolon (;), Persian semicolon (؛),
 * forward slash (/), and newline (\n), while preserving delimiters inside parentheses
 * such as "bank (financial institution, lender), riverbank".
 */
export function splitMeanings(
  raw: string | null | undefined,
  max = DEFAULT_MAX_MEANINGS
): string[] {
  if (!raw) return [];
  const text = raw.trim();
  if (!text) return [];

  const parts: string[] = [];
  let current = '';
  let parenDepth = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(' || ch === '（') {
      parenDepth += 1;
      current += ch;
      continue;
    }
    if (ch === ')' || ch === '）') {
      if (parenDepth > 0) parenDepth -= 1;
      current += ch;
      continue;
    }

    if (
      parenDepth === 0 &&
      (ch === ',' ||
        ch === '،' ||
        ch === ';' ||
        ch === '؛' ||
        ch === '/' ||
        ch === '\n' ||
        ch === '\r')
    ) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current) {
    parts.push(current);
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const clean = part.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Deduplicate and join meanings cleanly for storage in the existing `meaning TEXT` column.
 * Uses Persian virgool ("، ") when any meaning contains Persian/Arabic script, otherwise ", ".
 */
export function joinMeanings(
  meanings: string[],
  maxLen = DEFAULT_MAX_LENGTH
): string {
  const seen = new Set<string>();
  const cleanList: string[] = [];

  for (const raw of meanings) {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleanList.push(clean);
  }

  if (cleanList.length === 0) return '';

  const sep = cleanList.some((m) => PERSIAN_ARABIC_RE.test(m)) ? '، ' : ', ';
  let result = '';
  for (const item of cleanList) {
    const candidate = result ? `${result}${sep}${item}` : item;
    if (candidate.length <= maxLen) {
      result = candidate;
    } else if (!result) {
      result = item.slice(0, maxLen).trim();
      break;
    } else {
      break;
    }
  }
  return result;
}

/**
 * Non-destructively combine existing and incoming meaning strings into a deduplicated union.
 */
export function mergeMeanings(
  existingRaw: string | null | undefined,
  incomingRaw: string | null | undefined,
  maxLen = DEFAULT_MAX_LENGTH
): string {
  const existing = splitMeanings(existingRaw);
  const incoming = splitMeanings(incomingRaw);
  if (existing.length === 0 && incoming.length === 0) return '';
  return joinMeanings([...existing, ...incoming], maxLen);
}

/**
 * Check whether a user-typed answer matches either the full stored meaning string
 * or any single meaning inside a multi-meaning card (normalized lowercase & trimmed).
 */
export function isMeaningAnswerMatch(
  candidate: string,
  storedMeaning: string
): boolean {
  const norm = candidate.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!norm) return false;
  const normFull = storedMeaning.replace(/\s+/g, ' ').trim().toLowerCase();
  if (norm === normFull) return true;
  return splitMeanings(storedMeaning).some((m) => m.toLowerCase() === norm);
}
