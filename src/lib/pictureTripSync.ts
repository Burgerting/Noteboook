import { readFileContent, createFile, updateFile, resolveFileInSubpathOrRoot, DRIVE_PATHS } from './drive';
import type { TravelExpense } from './travelSync';
import { isOfflineCacheEnabled } from './offlineCache';

export interface PictureTripMeta {
  title: string;
  startDate: string;
  endDate: string;
  tags: string[];
  theme: string;
  tz: string;
  countdownAt?: string;
  countdownLabel?: string;
  endAt?: string;
  packNote?: string;
  footer?: string;
}

export interface PictureTrip {
  id: string;
  rev: number;
  updatedAt: string;
  meta: PictureTripMeta;
  flights: Array<{
    kind: string;
    label: string;
    date: string;
    fromCode: string;
    fromCity: string;
    fromTime: string;
    toCode: string;
    toCity: string;
    toTime: string;
    info: Array<{ k: string; v: string }>;
  }>;
  transport: Array<{
    color: string;
    label: string;
    date: string;
    rows: Array<{ k: string; v: string }>;
    hint?: string;
  }>;
  hotels: Array<{
    name: string;
    area: string;
    icon: string;
    in: string;
    out: string;
    bookingLabel?: string;
    bookingNo?: string;
    address?: string;
  }>;
  days: Array<{
    date: string;
    icon: string;
    title: string;
    area: string;
    badge?: string;
    stayNote?: string;
    items: Array<{
      time?: string;
      title: string;
      note?: string;
      tags?: string[];
      must?: boolean;
    }>;
  }>;
  todo: Array<{ group: string; items: Array<{ t: string; s?: string }> }>;
  prep: Array<{ group: string; items: Array<{ t: string; s?: string }> }>;
  pack: Array<{ group: string; items: Array<{ t: string; s?: string }> }>;
  checklistState?: Record<string, boolean>;
  budget?: number;
  expenses?: TravelExpense[];
}

export interface PictureTripSummary {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  theme: string;
  tags: string[];
  tz: string;
  days: number;
  updatedAt: string | null;
}

const FILE_NAME = 'syncapp_picture_trips.json';
const cacheKey = (folderId: string) => `pb_trips_cache:${folderId}`;

function readCache(folderId: string): PictureTrip[] | null {
  if (!isOfflineCacheEnabled()) return null;
  try {
    const raw = localStorage.getItem(cacheKey(folderId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeCache(folderId: string, trips: PictureTrip[]): void {
  if (!isOfflineCacheEnabled()) return;
  try {
    localStorage.setItem(cacheKey(folderId), JSON.stringify(trips));
  } catch {
    // Ignore quota errors
  }
}

export function summarizePictureTrip(t: PictureTrip): PictureTripSummary {
  const m = t.meta ?? ({} as PictureTripMeta);
  return {
    id: t.id,
    title: m.title || '未命名行程',
    startDate: m.startDate || '',
    endDate: m.endDate || '',
    theme: m.theme || 'auto',
    tags: Array.isArray(m.tags) ? m.tags : [],
    tz: m.tz || 'Asia/Taipei',
    days: Array.isArray(t.days) ? t.days.length : 0,
    updatedAt: t.updatedAt || null,
  };
}

/**
 * Reads picture-book trips strictly from the active Drive folder (`folderId`).
 * Falls back to the folder-isolated local cache if offline or network fails.
 */
export async function loadPictureTrips(
  token: string,
  folderId: string
): Promise<{ trips: PictureTrip[]; offline: boolean }> {
  try {
    const { file: fileInfo } = await resolveFileInSubpathOrRoot(token, folderId, DRIVE_PATHS.TRAVEL_TRIPS, FILE_NAME);

    let trips: PictureTrip[] = [];
    if (fileInfo) {
      const content = await readFileContent(token, fileInfo.id);
      try {
        const parsed = JSON.parse(content);
        if (Array.isArray(parsed)) {
          trips = parsed.filter((x) => x && typeof x === 'object' && x.id && x.meta);
        }
      } catch (e) {
        console.error('Failed to parse picture trips JSON', e);
      }
    }

    writeCache(folderId, trips);
    return { trips, offline: false };
  } catch (err: any) {
    if (err?.message === 'UNAUTHORIZED') {
      throw err;
    }
    const cached = readCache(folderId);
    if (cached) {
      return { trips: cached, offline: true };
    }
    throw err;
  }
}

/**
 * Persists the folder's full trip array to Google Drive (`syncapp_picture_trips.json`).
 */
export async function savePictureTrips(
  token: string,
  folderId: string,
  trips: PictureTrip[]
): Promise<void> {
  const payload = JSON.stringify(trips, null, 2);
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(token, folderId, DRIVE_PATHS.TRAVEL_TRIPS, FILE_NAME);

  if (fileInfo) {
    await updateFile(token, fileInfo.id, payload, 'application/json');
  } else {
    await createFile(token, targetFolderId, FILE_NAME, payload, 'application/json');
  }

  writeCache(folderId, trips);
}

/**
 * Validates and merges imported JSON trips (array or single trip object) into existing folder trips.
 */
export function mergeImportedTrips(existing: PictureTrip[], incomingRaw: unknown): PictureTrip[] {
  const arr = Array.isArray(incomingRaw)
    ? incomingRaw
    : incomingRaw && typeof incomingRaw === 'object' && Array.isArray((incomingRaw as any).trips)
      ? (incomingRaw as any).trips
      : incomingRaw && typeof incomingRaw === 'object' && (incomingRaw as any).meta
        ? [incomingRaw]
        : null;

  if (!arr) {
    throw new Error('匯入的 JSON 格式不正確（需要行程陣列或單筆行程物件）');
  }

  const map = new Map<string, PictureTrip>();
  for (const t of existing) {
    map.set(t.id, t);
  }

  const nowIso = new Date().toISOString();
  let importedCount = 0;

  for (const item of arr) {
    if (!item || typeof item !== 'object' || !item.meta || typeof item.meta.title !== 'string') {
      continue;
    }
    const rawId = typeof item.id === 'string' && /^[a-z0-9-]{3,40}$/.test(item.id)
      ? item.id
      : `t-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const prev = map.get(rawId);
    const nextRev = prev ? Math.max((prev.rev ?? 0) + 1, Number(item.rev) || 1) : (Number(item.rev) || 1);

    const normalized: PictureTrip = {
      flights: [],
      transport: [],
      hotels: [],
      days: [],
      todo: [],
      prep: [],
      pack: [],
      ...item,
      id: rawId,
      rev: nextRev,
      updatedAt: nowIso,
      budget: item.budget ?? prev?.budget ?? 0,
      expenses: Array.isArray(item.expenses) ? item.expenses : (prev?.expenses ?? []),
    };

    map.set(rawId, normalized);
    importedCount++;
  }

  if (importedCount === 0) {
    throw new Error('檔案裡沒有有效的行程資料');
  }

  return Array.from(map.values());
}
