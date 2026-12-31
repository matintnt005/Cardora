const STORAGE_PREFIX = 'cardio_category_order_';
const MAX_CATEGORY_ORDER_ITEMS = 200;
const MAX_CATEGORY_NAME_LEN = 60;

export function sanitizeCategoryOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, MAX_CATEGORY_NAME_LEN);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= MAX_CATEGORY_ORDER_ITEMS) break;
  }
  return out;
}

/**
 * Sorts categories using the user's saved custom order:
 *   - Categories present in `savedOrder` appear first in that exact sequence.
 *   - New/unlisted categories are appended alphabetically at the end.
 *   - Case-insensitive deduplication preserves the first occurrence.
 */
export function sortCategoriesByOrder(
  categories: string[],
  savedOrder: string[]
): string[] {
  if (!categories.length) return [];

  // Deduplicate input categories case-insensitively while keeping original casing
  const uniqueMap = new Map<string, string>();
  for (const cat of categories) {
    const clean = cat.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, clean);
    }
  }

  const ordered: string[] = [];
  const placed = new Set<string>();

  for (const name of sanitizeCategoryOrder(savedOrder)) {
    const key = name.toLowerCase();
    const matched = uniqueMap.get(key);
    if (matched && !placed.has(key)) {
      ordered.push(matched);
      placed.add(key);
    }
  }

  const unlisted: string[] = [];
  for (const [key, value] of uniqueMap.entries()) {
    if (!placed.has(key)) {
      unlisted.push(value);
    }
  }
  unlisted.sort((a, b) => a.localeCompare(b));

  return [...ordered, ...unlisted];
}

export function loadCategoryOrder(uid: string | null): string[] {
  if (typeof window === 'undefined' || !uid) return [];
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${uid}`);
    if (!raw) return [];
    return sanitizeCategoryOrder(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveCategoryOrder(uid: string | null, order: string[]): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    const clean = sanitizeCategoryOrder(order);
    if (clean.length === 0) {
      localStorage.removeItem(`${STORAGE_PREFIX}${uid}`);
    } else {
      localStorage.setItem(`${STORAGE_PREFIX}${uid}`, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage quota errors
  }
}
