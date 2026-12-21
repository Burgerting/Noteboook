import { readFileContent, createFile, updateFile, resolveFileInSubpathOrRoot, DRIVE_PATHS } from './drive';
import { isOfflineCacheEnabled } from './offlineCache';

export type PlaceDomain = 'food' | 'kids_spots' | 'hotel' | 'shopping_other';

export interface FoodPlace {
  id: string;
  name: string;
  note?: string;
  url?: string;
  domain?: PlaceDomain;
  country?: string;
  subCategory?: string;
  aiClassified?: boolean;
}

export interface FoodList {
  id: string;
  name: string;
  places: FoodPlace[];
  deletedPlaces?: Record<string, number>;
  timestamp: number;
  isDeleted?: boolean;
}

const FOOD_LISTS_FILE_NAME = 'syncapp_food_lists.json';
const FOOD_LISTS_CACHE_PREFIX = 'junhouse_food_lists_';

export function loadCachedFoodLists(folderId: string): FoodList[] {
  if (!isOfflineCacheEnabled()) return [];
  try {
    const raw = localStorage.getItem(`${FOOD_LISTS_CACHE_PREFIX}${folderId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCachedFoodLists(folderId: string, lists: FoodList[]): void {
  if (!isOfflineCacheEnabled()) return;
  try {
    localStorage.setItem(`${FOOD_LISTS_CACHE_PREFIX}${folderId}`, JSON.stringify(lists));
  } catch {
    // ignore storage errors
  }
}

export async function syncFoodLists(
  token: string,
  folderId: string,
  localLists: FoodList[]
): Promise<FoodList[]> {
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.FOOD_LISTS,
    FOOD_LISTS_FILE_NAME
  );
  
  let remoteLists: FoodList[] = [];
  
  if (fileInfo) {
    const content = await readFileContent(token, fileInfo.id);
    try {
      remoteLists = JSON.parse(content);
    } catch (e) {
      console.error('Failed to parse remote food lists', e);
      remoteLists = [];
    }
  }

  const recordMap = new Map<string, FoodList>();
  
  for (const record of remoteLists) {
    recordMap.set(record.id, record);
  }
  
  let hasLocalChanges = false;

  const normName = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

  const mergeDeletedMap = (a?: Record<string, number>, b?: Record<string, number>): Record<string, number> | undefined => {
    if (!a && !b) return undefined;
    const out: Record<string, number> = { ...(a || {}) };
    for (const [k, ts] of Object.entries(b || {})) {
      if (!out[k] || ts > out[k]) out[k] = ts;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const mergePlacesByName = (base: FoodPlace[], incoming: FoodPlace[], deletedMap?: Record<string, number>): FoodPlace[] => {
    const map = new Map<string, FoodPlace>();
    for (const p of base) {
      const k = normName(p.name) || p.id;
      if (deletedMap && deletedMap[k]) continue;
      map.set(k, p);
    }
    for (const p of incoming) {
      const k = normName(p.name) || p.id;
      if (deletedMap && deletedMap[k]) continue;
      const prev = map.get(k);
      if (!prev || (p.aiClassified && !prev.aiClassified)) {
        map.set(k, { ...prev, ...p });
      }
    }
    return Array.from(map.values());
  };
  
  for (const local of localLists) {
    const existing = recordMap.get(local.id);
    if (!existing) {
      recordMap.set(local.id, local);
      hasLocalChanges = true;
    } else if (local.timestamp > existing.timestamp) {
      if (local.isDeleted || existing.isDeleted) {
        recordMap.set(local.id, local);
      } else {
        const deletedMap = mergeDeletedMap(existing.deletedPlaces, local.deletedPlaces);
        if (deletedMap) {
          for (const p of local.places) {
            const k = normName(p.name) || p.id;
            if (k && deletedMap[k]) delete deletedMap[k];
          }
        }
        recordMap.set(local.id, {
          ...local,
          deletedPlaces: deletedMap && Object.keys(deletedMap).length > 0 ? deletedMap : undefined,
          places: mergePlacesByName(existing.places, local.places, deletedMap),
        });
      }
      hasLocalChanges = true;
    } else if (!local.isDeleted && !existing.isDeleted && local.deletedPlaces && Object.keys(local.deletedPlaces).length > 0) {
      const deletedMap = mergeDeletedMap(existing.deletedPlaces, local.deletedPlaces);
      const filteredPlaces = mergePlacesByName(existing.places, [], deletedMap);
      if (filteredPlaces.length < existing.places.length) {
        recordMap.set(local.id, { ...existing, deletedPlaces: deletedMap, places: filteredPlaces, timestamp: Math.max(existing.timestamp, local.timestamp) });
        hasLocalChanges = true;
      }
    }
  }
  
  const mergedLists = Array.from(recordMap.values()).sort((a, b) => b.timestamp - a.timestamp);
  saveCachedFoodLists(folderId, mergedLists);

  if (hasLocalChanges) {
    const mergedJson = JSON.stringify(mergedLists, null, 2);
    if (fileInfo) {
      await updateFile(token, fileInfo.id, mergedJson, 'application/json');
    } else {
      await createFile(token, targetFolderId, FOOD_LISTS_FILE_NAME, mergedJson, 'application/json');
    }
  }

  return mergedLists;
}
