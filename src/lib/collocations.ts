import { getAuthHeaders } from './api';

export class CollocationsError extends Error {
  code: 'offline' | 'invalid-word' | 'network';

  constructor(code: 'offline' | 'invalid-word' | 'network', message?: string) {
    super(message || code);
    this.code = code;
  }
}

export async function fetchCollocations(word: string): Promise<string[]> {
  const clean = word.trim();
  if (!clean || clean.length > 64) {
    throw new CollocationsError('invalid-word');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new CollocationsError('offline');
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 6500)
      : null;

  try {
    const res = await fetch(
      `/api/collocations?word=${encodeURIComponent(clean)}`,
      {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
        ...(controller ? { signal: controller.signal } : {}),
      }
    );
    if (!res.ok) {
      throw new CollocationsError(res.status === 400 ? 'invalid-word' : 'network');
    }
    const data = (await res.json()) as { collocations?: unknown };
    if (!Array.isArray(data?.collocations)) return [];
    return data.collocations.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()));
  } catch (err) {
    if (err instanceof CollocationsError) throw err;
    throw new CollocationsError('network');
  } finally {
    if (timer !== null) {
      window.clearTimeout(timer);
    }
  }
}

export function appendCollocationsToNotes(
  existingNotes: string,
  collocations: string[]
): string {
  const cleanIncoming: string[] = [];
  const seenIncoming = new Set<string>();
  for (const item of collocations) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seenIncoming.has(key)) continue;
    seenIncoming.add(key);
    cleanIncoming.push(trimmed);
  }
  if (!cleanIncoming.length) return existingNotes;

  const lines = existingNotes ? existingNotes.split(/\r?\n/) : [];
  const collocLineIdx = lines.findIndex((line) => /^\s*Collocations\s*:/i.test(line));

  if (collocLineIdx >= 0) {
    const existingLine = lines[collocLineIdx];
    const afterColon = existingLine.replace(/^\s*Collocations\s*:/i, '');
    const existingItems = afterColon
      .split(/[,،]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const merged: string[] = [];
    const seen = new Set<string>();
    for (const item of [...existingItems, ...cleanIncoming]) {
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
    lines[collocLineIdx] = `Collocations: ${merged.join(', ')}`;
    return lines.join('\n').trim();
  }

  const nextLine = `Collocations: ${cleanIncoming.join(', ')}`;
  const base = existingNotes.trimEnd();
  return base ? `${base}\n${nextLine}` : nextLine;
}
