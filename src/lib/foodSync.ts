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
  
  for (const local of localLists) {
    const existing = recordMap.get(local.id);
    if (!existing || local.timestamp > existing.timestamp) {
      recordMap.set(local.id, local);
      hasLocalChanges = true;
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
