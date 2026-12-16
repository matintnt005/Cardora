import type { Gender, VocabCard } from '../types/vocab';

export interface WorkspaceUser {
  uid: string;
  username: string;
  gender: Gender;
  categories: string[];
}

export interface WorkspaceSnapshot {
  user: WorkspaceUser;
  cards: VocabCard[];
}

export class ApiAuthError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message || code);
    this.code = code;
  }
}

// Held strictly in JS memory (never written to localStorage/sessionStorage);
// HttpOnly cookie handles persistence across page reloads seamlessly.
let inMemoryBearerToken: string | null = null;

async function apiRequest<T>(
  url: string,
  options: { method?: string; body?: unknown } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'fetch',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryBearerToken) {
    headers['Authorization'] = `Bearer ${inMemoryBearerToken}`;
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiAuthError('auth/network-request-failed');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code =
      typeof data?.code === 'string'
        ? data.code
        : res.status === 401
        ? 'auth/unauthenticated'
        : `http/${res.status}`;
    throw new ApiAuthError(code, typeof data?.error === 'string' ? data.error : code);
  }
  return data as T;
}

export async function fetchCurrentWorkspace(): Promise<WorkspaceSnapshot | null> {
  try {
    return await apiRequest<WorkspaceSnapshot>('/api/me');
  } catch (err) {
    if (err instanceof ApiAuthError && err.code.startsWith('auth/')) {
      return null;
    }
    return null;
  }
}

export async function signUpWithUsername(
  username: string,
  password: string,
  gender: Gender
): Promise<WorkspaceSnapshot> {
  const res = await apiRequest<WorkspaceSnapshot & { token?: string }>(
    '/api/auth/signup',
    {
      method: 'POST',
      body: { username, password, gender },
    }
  );
  if (res.token) inMemoryBearerToken = res.token;
  return { user: res.user, cards: res.cards };
}

export async function signInWithUsername(
  username: string,
  password: string
): Promise<WorkspaceSnapshot> {
  const res = await apiRequest<WorkspaceSnapshot & { token?: string }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: { username, password },
    }
  );
  if (res.token) inMemoryBearerToken = res.token;
  return { user: res.user, cards: res.cards };
}

export async function logOutUser(): Promise<void> {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } finally {
    inMemoryBearerToken = null;
  }
}

export async function updateUserGender(gender: Gender): Promise<void> {
  await apiRequest('/api/profile/gender', {
    method: 'PATCH',
    body: { gender },
  });
}

export async function addUserCategory(name: string): Promise<string[]> {
  const res = await apiRequest<{ categories: string[] }>('/api/categories', {
    method: 'POST',
    body: { name },
  });
  return res.categories;
}

export async function addUserCategories(names: string[]): Promise<string[]> {
  if (!names.length) return [];
  const res = await apiRequest<{ categories: string[] }>('/api/categories', {
    method: 'POST',
    body: { names },
  });
  return res.categories;
}

export async function removeUserCategory(name: string): Promise<WorkspaceSnapshot> {
  return apiRequest<WorkspaceSnapshot>(
    `/api/categories/${encodeURIComponent(name)}`,
    { method: 'DELETE' }
  );
}

export async function addVocabCard(
  word: string,
  meaning: string,
  category: string | null
): Promise<VocabCard[]> {
  const res = await apiRequest<{ cards: VocabCard[] }>('/api/cards', {
    method: 'POST',
    body: { word, meaning, category },
  });
  return res.cards;
}

export async function bulkAddVocabCards(
  items: Array<{ word: string; meaning: string; category: string | null }>
): Promise<VocabCard[]> {
  const res = await apiRequest<{ cards: VocabCard[] }>('/api/cards/bulk', {
    method: 'POST',
    body: { items },
  });
  return res.cards;
}

export async function updateVocabCard(
  cardId: string,
  patch: Partial<
    Pick<VocabCard, 'word' | 'meaning' | 'category' | 'reviewCount' | 'mastered'>
  >
): Promise<VocabCard[]> {
  const res = await apiRequest<{ cards: VocabCard[] }>(
    `/api/cards/${encodeURIComponent(cardId)}`,
    {
      method: 'PATCH',
      body: patch,
    }
  );
  return res.cards;
}

export async function deleteVocabCard(cardId: string): Promise<VocabCard[]> {
  const res = await apiRequest<{ cards: VocabCard[] }>(
    `/api/cards/${encodeURIComponent(cardId)}`,
    {
      method: 'DELETE',
    }
  );
  return res.cards;
}
