/**
 * On-demand word definitions with an in-memory + localStorage cache.
 * Uses the free Dictionary API (dictionaryapi.dev). The word list used for
 * gameplay is TWL06, so some valid Scrabble words will not have an entry;
 * that is reported as "not found" rather than an error.
 */

const CACHE_STORAGE_KEY = 'nigel_word_definitions_v1';
const CACHE_LIMIT = 300;
const REQUEST_TIMEOUT_MS = 8000;
const API_BASE = 'https://api.dictionaryapi.dev/api/v2/entries/en/';

export interface DefinitionItem {
  definition: string;
  example?: string;
}

export interface DefinitionMeaning {
  partOfSpeech: string;
  definitions: DefinitionItem[];
}

export interface DefinitionEntry {
  word: string;
  phonetic?: string;
  meanings: DefinitionMeaning[];
}

export type DefinitionStatus = 'loading' | 'found' | 'not-found' | 'offline' | 'error';

export interface DefinitionResult {
  word: string;
  status: DefinitionStatus;
  entries?: DefinitionEntry[];
  message?: string;
}

interface CachedDefinition {
  status: 'found' | 'not-found';
  entries?: DefinitionEntry[];
  timestamp: number;
}

type CacheStore = Record<string, CachedDefinition>;

const memoryCache = new Map<string, CachedDefinition>();
const inFlight = new Map<string, Promise<DefinitionResult>>();
let loadedFromStorage = false;

export function normalizeDefinitionWord(word: string): string {
  return word.trim().toUpperCase();
}

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function ensureLoaded(): void {
  if (loadedFromStorage) return;
  loadedFromStorage = true;
  if (!hasLocalStorage()) return;
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as CacheStore;
    if (!parsed || typeof parsed !== 'object') return;
    let added = 0;
    for (const [key, value] of Object.entries(parsed)) {
      if (value && (value.status === 'found' || value.status === 'not-found')) {
        memoryCache.set(key, value);
        added++;
        if (added >= CACHE_LIMIT) break;
      }
    }
  } catch {
    // Corrupt or unavailable storage is treated as an empty cache.
  }
}

function persistCache(): void {
  if (!hasLocalStorage()) return;
  try {
    const entries = Array.from(memoryCache.entries());
    if (entries.length > CACHE_LIMIT) {
      entries.sort((a, b) => a[1].timestamp - b[1].timestamp);
      const kept = entries.slice(entries.length - CACHE_LIMIT);
      memoryCache.clear();
      for (const [key, value] of kept) memoryCache.set(key, value);
    }
    const store: CacheStore = {};
    for (const [key, value] of memoryCache) store[key] = value;
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Quota exceeded or storage disabled — the in-memory cache still works.
  }
}

function storeCache(word: string, value: Omit<CachedDefinition, 'timestamp'>): void {
  memoryCache.set(word, { ...value, timestamp: Date.now() });
  persistCache();
}

function fromCache(word: string): DefinitionResult | null {
  ensureLoaded();
  const cached = memoryCache.get(word);
  if (!cached) return null;
  return {
    word,
    status: cached.status,
    entries: cached.entries,
  };
}

/** Synchronous cache read used to avoid a loading flash for repeated lookups. */
export function getCachedDefinition(word: string): DefinitionResult | null {
  return fromCache(normalizeDefinitionWord(word));
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

interface ApiDefinition {
  definition?: unknown;
  example?: unknown;
}
interface ApiMeaning {
  partOfSpeech?: unknown;
  definitions?: unknown;
}
interface ApiEntry {
  word?: unknown;
  phonetic?: unknown;
  meanings?: unknown;
}

function mapEntries(raw: unknown): DefinitionEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: DefinitionEntry[] = [];

  for (const rawEntry of raw as ApiEntry[]) {
    if (!rawEntry || typeof rawEntry !== 'object') continue;
    const rawMeanings = Array.isArray(rawEntry.meanings) ? (rawEntry.meanings as ApiMeaning[]) : [];
    const meanings: DefinitionMeaning[] = [];

    for (const rawMeaning of rawMeanings) {
      if (!rawMeaning || typeof rawMeaning !== 'object') continue;
      const rawDefinitions = Array.isArray(rawMeaning.definitions)
        ? (rawMeaning.definitions as ApiDefinition[])
        : [];
      const definitions: DefinitionItem[] = [];
      for (const rawDefinition of rawDefinitions.slice(0, 3)) {
        if (!rawDefinition || typeof rawDefinition.definition !== 'string') continue;
        const definition = rawDefinition.definition.trim();
        if (!definition) continue;
        const item: DefinitionItem = { definition };
        if (typeof rawDefinition.example === 'string' && rawDefinition.example.trim()) {
          item.example = rawDefinition.example.trim();
        }
        definitions.push(item);
      }
      if (definitions.length > 0) {
        meanings.push({
          partOfSpeech: typeof rawMeaning.partOfSpeech === 'string' ? rawMeaning.partOfSpeech : '',
          definitions,
        });
      }
    }

    if (meanings.length > 0) {
      const entry: DefinitionEntry = {
        word: typeof rawEntry.word === 'string' ? rawEntry.word : '',
        meanings,
      };
      if (typeof rawEntry.phonetic === 'string' && rawEntry.phonetic.trim()) {
        entry.phonetic = rawEntry.phonetic.trim();
      }
      entries.push(entry);
    }
  }

  return entries.slice(0, 2);
}

/**
 * Look up a word definition. Never throws — resolves to a status describing
 * found, not-found, offline, or unavailable so the UI can always render a state.
 */
export function lookupDefinition(wordInput: string): Promise<DefinitionResult> {
  const word = normalizeDefinitionWord(wordInput);
  if (!word) {
    return Promise.resolve({ word, status: 'not-found' });
  }

  const cached = fromCache(word);
  if (cached) return Promise.resolve(cached);

  const existing = inFlight.get(word);
  if (existing) return existing;

  if (isOffline()) {
    return Promise.resolve({
      word,
      status: 'offline',
      message: 'You appear to be offline. Definitions need an internet connection.',
    });
  }

  const request = (async (): Promise<DefinitionResult> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

    try {
      const response = await fetch(`${API_BASE}${encodeURIComponent(word.toLowerCase())}`, {
        signal: controller?.signal,
        headers: { Accept: 'application/json' },
      });

      if (response.status === 404) {
        storeCache(word, { status: 'not-found' });
        return { word, status: 'not-found' };
      }

      if (!response.ok) {
        return {
          word,
          status: 'error',
          message: response.status === 429
            ? 'The dictionary service is busy. Try again shortly.'
            : `Definition unavailable (HTTP ${response.status}).`,
        };
      }

      const data = await response.json();
      const entries = mapEntries(data);
      if (entries.length === 0) {
        storeCache(word, { status: 'not-found' });
        return { word, status: 'not-found' };
      }

      storeCache(word, { status: 'found', entries });
      return { word, status: 'found', entries };
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === 'AbortError';
      if (isOffline() || (!aborted && error instanceof TypeError)) {
        return {
          word,
          status: 'offline',
          message: 'Could not reach the dictionary service. Check your connection and try again.',
        };
      }
      return {
        word,
        status: 'error',
        message: aborted ? 'The dictionary request timed out.' : 'Definition unavailable right now.',
      };
    } finally {
      if (timer) clearTimeout(timer);
      inFlight.delete(word);
    }
  })();

  inFlight.set(word, request);
  return request;
}

/** Clear both caches (primarily for tests and debugging). */
export function clearDefinitionCache(): void {
  memoryCache.clear();
  inFlight.clear();
  loadedFromStorage = true;
  if (!hasLocalStorage()) return;
  try {
    localStorage.removeItem(CACHE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/** Testing helper: force re-reading localStorage on next access. */
export function resetDefinitionCacheMemory(): void {
  memoryCache.clear();
  inFlight.clear();
  loadedFromStorage = false;
}
