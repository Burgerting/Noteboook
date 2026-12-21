import { getNotesList, getNotesWorkspaceMeta, getNoteContent } from './notesSync';
import { syncAllAccountingRecords } from './accountingSync';
import { loadPictureTrips } from './pictureTripSync';
import { syncFoodLists } from './foodSync';

const OFFLINE_ENABLED_KEY = 'junhouse_offline_cache_enabled';
const OFFLINE_LAST_PREFETCH_KEY = 'junhouse_offline_last_prefetch_at';
export const OFFLINE_SETTING_EVENT = 'junhouse-offline-setting-changed';

const OFFLINE_CACHE_PREFIXES = [
  'syncapp_acct_cache_v1_',
  'junhouse_notes_meta_',
  'junhouse_notes_list_',
  'junhouse_note_content_',
  'junhouse_pinned_notes_',
  'pb_trips_cache:',
  'tp:',
  'credit_cards_',
  'junhouse_food_lists_',
  'junhouse_food_history_',
  'junhouse_food_dirty_',
];

export function isOfflineCacheEnabled(): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    return localStorage.getItem(OFFLINE_ENABLED_KEY) !== '0';
  } catch {
    return true;
  }
}

export function clearAllOfflineDataCaches(): number {
  if (typeof localStorage === 'undefined') return 0;
  let removed = 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k === OFFLINE_LAST_PREFETCH_KEY || OFFLINE_CACHE_PREFIXES.some(p => k.startsWith(p))) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
      removed += 1;
    }
  } catch {
    // ignore storage errors
  }
  return removed;
}

export function setOfflineCacheEnabled(enabled: boolean): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(OFFLINE_ENABLED_KEY, enabled ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }
  if (!enabled) {
    clearAllOfflineDataCaches();
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(OFFLINE_SETTING_EVENT));
  }
}

export function getOfflineCacheStats(): {
  totalKeys: number;
  totalBytes: number;
  lastPrefetchAt: string | null;
} {
  if (typeof localStorage === 'undefined') {
    return { totalKeys: 0, totalBytes: 0, lastPrefetchAt: null };
  }
  let totalKeys = 0;
  let totalBytes = 0;
  let lastPrefetchAt: string | null = null;
  try {
    lastPrefetchAt = localStorage.getItem(OFFLINE_LAST_PREFETCH_KEY);
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (OFFLINE_CACHE_PREFIXES.some(p => k.startsWith(p))) {
        const val = localStorage.getItem(k) || '';
        totalKeys += 1;
        totalBytes += (k.length + val.length) * 2;
      }
    }
  } catch {
    // ignore storage errors
  }
  return { totalKeys, totalBytes, lastPrefetchAt };
}

export async function prefetchAllOfflineData(
  token: string,
  folderId: string,
  onProgress?: (step: string) => void
): Promise<{ notes: number; accounting: number; trips: number; food: number }> {
  if (!isOfflineCacheEnabled()) {
    throw new Error('請先開啟「離線存取」開關');
  }

  onProgress?.('正在快取記事本...');
  await getNotesWorkspaceMeta(token, folderId);
  const noteList = await getNotesList(token, folderId);
  const notesToFetch = noteList.slice(0, 60);
  let cachedNoteCount = 0;
  for (let i = 0; i < notesToFetch.length; i += 6) {
    const chunk = notesToFetch.slice(i, i + 6);
    await Promise.all(
      chunk.map(async (n) => {
        try {
          await getNoteContent(token, n.id);
          cachedNoteCount += 1;
        } catch {
          // skip individual note error
        }
      })
    );
  }

  onProgress?.('正在快取記帳本與旅遊帳本...');
  const acctRecords = await syncAllAccountingRecords(token, folderId, []);

  onProgress?.('正在快取旅遊行程...');
  const tripRes = await loadPictureTrips(token, folderId);

  onProgress?.('正在快取吃什麼清單...');
  const foodLists = await syncFoodLists(token, folderId, []);

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(OFFLINE_LAST_PREFETCH_KEY, new Date().toISOString());
    } catch {
      // ignore storage errors
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(OFFLINE_SETTING_EVENT));
  }

  return {
    notes: cachedNoteCount,
    accounting: acctRecords.length,
    trips: tripRes.trips.length,
    food: foodLists.filter(l => !l.isDeleted).length,
  };
}
