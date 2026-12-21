import {
  readFileContent,
  createFile,
  updateFile,
  resolveFileInSubpathOrRoot,
  listFilesInSubpathWithFallback,
  DRIVE_PATHS,
} from './drive';
import type { DriveFile } from './drive';
import { isOfflineCacheEnabled } from './offlineCache';

export interface AccountingRecord {
  id: string; // Unique ID, e.g., uuid or timestamp + random
  date: string; // YYYY-MM-DD
  type: 'income' | 'expense';
  amount: number;
  category: string;
  note: string;
  details?: string[];
  timestamp: number; // For merging resolution
  isFixed?: boolean;
  isCreditCard?: boolean;
  creator?: string;
  isDeleted?: boolean;
  dedupIgnored?: boolean;
  account?: string;
  receiptFileId?: string;
  receiptFileName?: string;
  tripId?: string;
  tripName?: string;
  travelSubCategory?: string;
  tripExcluded?: boolean;
}

export const TRAVEL_SUB_CATEGORIES = [
  '機票與交通',
  '住宿',
  '餐飲美食',
  '門票與體驗',
  '購物伴手禮',
  '保險與通訊',
] as const;

export interface TravelTripMeta {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  country?: string;
  source?: string;
  customTitle?: boolean;
}

export interface AccountItem {
  id: string;
  name: string;
  type: 'cash' | 'bank' | 'credit_card' | 'other';
  initialBalance: number;
  note?: string;
}

export const DEFAULT_ACCOUNTS: AccountItem[] = [
  { id: 'acc-cash', name: '現金', type: 'cash', initialBalance: 0 },
  { id: 'acc-bank', name: '銀行帳戶', type: 'bank', initialBalance: 0 },
  { id: 'acc-card', name: '信用卡', type: 'credit_card', initialBalance: 0 },
];

export type CategoryBudgets = Record<string, number>;

export interface ChartOption {
  id: string;
  keyword: string;
  matchType: 'category' | 'note';
  enabled: boolean;
}

export interface SyncIndexEntry {
  fileId: string;
  fileName: string;
  modifiedTime: string;
  md5Checksum?: string;
  rev: number;
  updatedAt: string;
  source: 'web' | 'android' | 'nas';
  recordCount?: number;
}

export interface SyncIndexTable {
  version: 1;
  updatedAt: string;
  files: Record<string, SyncIndexEntry>;
}

export interface SyncRunStats {
  totalFiles: number;
  downloadedFiles: number;
  skippedFiles: number;
  removedFiles: number;
  syncedAt: string;
  mode: 'incremental' | 'full';
}

interface CachedMonthBucket {
  fileId: string;
  modifiedTime: string;
  md5Checksum?: string;
  rev?: number;
  records: AccountingRecord[];
}

interface CachedSettingsBucket<T = unknown> {
  fileId: string;
  modifiedTime: string;
  md5Checksum?: string;
  data: T;
}

interface LocalAccountingCache {
  version: 1;
  lastSyncedAt: string;
  monthly: Record<string, CachedMonthBucket>;
  settings: Record<string, CachedSettingsBucket>;
}

const LOCAL_CACHE_PREFIX = 'syncapp_acct_cache_v1_';
const SYNC_INDEX_FILENAME = 'sync_index.json';

function createEmptyCache(): LocalAccountingCache {
  return { version: 1, lastSyncedAt: '', monthly: {}, settings: {} };
}

function getCacheStorageKey(folderId: string): string {
  return `${LOCAL_CACHE_PREFIX}${folderId}`;
}

function loadLocalAccountingCache(folderId: string): LocalAccountingCache {
  if (!isOfflineCacheEnabled() || typeof localStorage === 'undefined' || !folderId) return createEmptyCache();
  try {
    const raw = localStorage.getItem(getCacheStorageKey(folderId));
    if (!raw) return createEmptyCache();
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1) return createEmptyCache();
    return {
      version: 1,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : '',
      monthly: parsed.monthly && typeof parsed.monthly === 'object' ? parsed.monthly : {},
      settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
    };
  } catch {
    return createEmptyCache();
  }
}

function saveLocalAccountingCache(folderId: string, cache: LocalAccountingCache): void {
  if (!isOfflineCacheEnabled() || typeof localStorage === 'undefined' || !folderId) return;
  try {
    localStorage.setItem(getCacheStorageKey(folderId), JSON.stringify(cache));
  } catch (e) {
    console.warn('Failed to persist local accounting cache:', e);
  }
}

export function clearLocalAccountingCache(folderId: string): void {
  if (typeof localStorage === 'undefined' || !folderId) return;
  try {
    localStorage.removeItem(getCacheStorageKey(folderId));
  } catch {
    // ignore storage errors
  }
}

function getDefaultChartOptions(): ChartOption[] {
  return [
    { id: 'def-1', keyword: '汽車加油', matchType: 'note', enabled: true },
    { id: 'def-2', keyword: '機車加油', matchType: 'note', enabled: true },
    { id: 'def-3', keyword: '小孩', matchType: 'category', enabled: true },
  ];
}

function parseChartOptionsPayload(parsed: unknown): ChartOption[] {
  if (Array.isArray(parsed) && parsed.length > 0) {
    if (typeof parsed[0] === 'string') {
      return parsed.map((str: string, idx: number) => ({
        id: `migrated-${idx}`,
        keyword: str,
        matchType: str === '汽車加油' || str === '機車加油' ? 'note' : 'category',
        enabled: true,
      }));
    }
    return parsed as ChartOption[];
  }
  return getDefaultChartOptions();
}

export function getCachedAccountingSnapshot(folderId: string): {
  records: AccountingRecord[];
  fixedExpenses: FixedExpense[];
  installments: Installment[];
  chartOptions: ChartOption[];
  accounts: AccountItem[];
  travelTrips: TravelTripMeta[];
  categoryBudgets: CategoryBudgets;
  lastSyncedAt: string;
} {
  const cache = loadLocalAccountingCache(folderId);
  const recMap = new Map<string, AccountingRecord>();
  for (const bucket of Object.values(cache.monthly)) {
    if (!bucket || !Array.isArray(bucket.records)) continue;
    for (const r of bucket.records) {
      if (!r || !r.id) continue;
      const existing = recMap.get(r.id);
      if (!existing || r.timestamp > existing.timestamp) {
        recMap.set(r.id, r);
      }
    }
  }
  const records = Array.from(recMap.values()).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.timestamp - a.timestamp;
  });

  const fixedData = cache.settings['fixed_expenses.json']?.data;
  const instData = cache.settings['installments.json']?.data;
  const chartData = cache.settings['chart_options.json']?.data;
  const accountsData = cache.settings['accounts.json']?.data;
  const travelTripsData = cache.settings['travel_trips.json']?.data;
  const budgetsData = cache.settings['budgets.json']?.data;

  return {
    records,
    fixedExpenses: Array.isArray(fixedData) ? (fixedData as FixedExpense[]) : [],
    installments: Array.isArray(instData) ? (instData as Installment[]) : [],
    chartOptions: Array.isArray(chartData) ? parseChartOptionsPayload(chartData) : [],
    accounts: Array.isArray(accountsData) && accountsData.length > 0 ? (accountsData as AccountItem[]) : DEFAULT_ACCOUNTS,
    travelTrips: Array.isArray(travelTripsData) ? (travelTripsData as TravelTripMeta[]) : [],
    categoryBudgets:
      budgetsData && typeof budgetsData === 'object' && !Array.isArray(budgetsData)
        ? (budgetsData as CategoryBudgets)
        : {},
    lastSyncedAt: cache.lastSyncedAt,
  };
}

export function shouldDownloadRemoteFile(
  remote: Pick<DriveFile, 'id' | 'modifiedTime' | 'md5Checksum'>,
  cached: { fileId: string; modifiedTime: string; md5Checksum?: string; rev?: number } | undefined,
  indexEntry: Pick<SyncIndexEntry, 'rev' | 'md5Checksum' | 'modifiedTime'> | undefined,
  forceFull: boolean
): boolean {
  if (forceFull || !cached) return true;
  if (cached.fileId !== remote.id) return true;
  if (remote.md5Checksum && cached.md5Checksum) {
    if (remote.md5Checksum !== cached.md5Checksum) return true;
  } else if (!remote.modifiedTime || cached.modifiedTime !== remote.modifiedTime) {
    return true;
  }
  if (indexEntry) {
    if (indexEntry.md5Checksum && cached.md5Checksum) {
      if (indexEntry.md5Checksum !== cached.md5Checksum) return true;
    } else if (typeof indexEntry.rev === 'number' && (cached.rev ?? 0) < indexEntry.rev) {
      return true;
    }
  }
  return false;
}

async function readSyncIndexTable(
  token: string,
  folderId: string
): Promise<{ table: SyncIndexTable; fileInfo?: DriveFile; targetFolderId: string }> {
  const empty: SyncIndexTable = { version: 1, updatedAt: '', files: {} };
  const { targetFolderId, file } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    SYNC_INDEX_FILENAME
  );
  if (!file) return { table: empty, targetFolderId };
  try {
    const content = await readFileContent(token, file.id);
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed === 'object' && parsed.files && typeof parsed.files === 'object') {
      return {
        table: {
          version: 1,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
          files: parsed.files as Record<string, SyncIndexEntry>,
        },
        fileInfo: file,
        targetFolderId,
      };
    }
  } catch (e) {
    console.warn('Failed to parse sync_index.json:', e);
  }
  return { table: empty, fileInfo: file, targetFolderId };
}

async function upsertSyncIndexEntries(
  token: string,
  folderId: string,
  updates: Array<{
    file: DriveFile;
    recordCount?: number;
  }>,
  source: 'web' | 'android' | 'nas' = 'web'
): Promise<SyncIndexTable | null> {
  if (updates.length === 0) return null;
  try {
    const { table, fileInfo, targetFolderId } = await readSyncIndexTable(token, folderId);
    const nowIso = new Date().toISOString();
    let changed = false;

    for (const item of updates) {
      const f = item.file;
      if (!f?.name || !f?.id) continue;
      const prev = table.files[f.name];
      const nextMod = f.modifiedTime || prev?.modifiedTime || nowIso;
      const nextMd5 = f.md5Checksum || prev?.md5Checksum;
      const sameVersion =
        prev &&
        prev.fileId === f.id &&
        (nextMd5 && prev.md5Checksum ? nextMd5 === prev.md5Checksum : prev.modifiedTime === nextMod) &&
        (item.recordCount === undefined || prev.recordCount === item.recordCount);

      if (sameVersion) continue;

      table.files[f.name] = {
        fileId: f.id,
        fileName: f.name,
        modifiedTime: nextMod,
        ...(nextMd5 ? { md5Checksum: nextMd5 } : {}),
        rev: (prev?.rev || 0) + 1,
        updatedAt: nowIso,
        source,
        ...(item.recordCount !== undefined ? { recordCount: item.recordCount } : {}),
      };
      changed = true;
    }

    if (!changed && fileInfo) return table;
    table.updatedAt = nowIso;
    const jsonStr = JSON.stringify(table, null, 2);
    if (fileInfo) {
      await updateFile(token, fileInfo.id, jsonStr, 'application/json');
    } else {
      await createFile(token, targetFolderId, SYNC_INDEX_FILENAME, jsonStr, 'application/json');
    }
    return table;
  } catch (e) {
    console.warn('upsertSyncIndexEntries skipped due to error:', e);
    return null;
  }
}


// Generate filename based on date (e.g., "2026-07-accounting.json")
export function getMonthFileName(dateStr: string) {
  const [year, month] = dateStr.split('-');
  return `${year}-${month}-accounting.json`;
}

// Incremental sync function for all months: checks remote file fingerprints + sync_index.json and downloads only changed files
export async function syncAllAccountingRecordsWithStats(
  token: string,
  folderId: string,
  localRecords: AccountingRecord[] = [],
  options: { forceFull?: boolean } = {}
): Promise<{ records: AccountingRecord[]; stats: SyncRunStats }> {
  const forceFull = Boolean(options.forceFull);
  const localCache = forceFull ? createEmptyCache() : loadLocalAccountingCache(folderId);

  const [{ files: accountingFiles }, syncIndexRes] = await Promise.all([
    listFilesInSubpathWithFallback(
      token,
      folderId,
      DRIVE_PATHS.ACCOUNTING_MONTHLY,
      f => f.name.endsWith('-accounting.json')
    ),
    readSyncIndexTable(token, folderId).catch(() => ({
      table: { version: 1 as const, updatedAt: '', files: {} as Record<string, SyncIndexEntry> } as SyncIndexTable,
      targetFolderId: folderId,
      fileInfo: undefined,
    })),
  ]);

  const syncIndex = syncIndexRes.table;
  const remoteNames = new Set(accountingFiles.map(f => f.name));
  let removedFiles = 0;
  for (const cachedName of Object.keys(localCache.monthly)) {
    if (!remoteNames.has(cachedName)) {
      delete localCache.monthly[cachedName];
      removedFiles += 1;
    }
  }

  const filesToDownload: DriveFile[] = [];
  for (const fileInfo of accountingFiles) {
    const cachedBucket = localCache.monthly[fileInfo.name];
    const hasValidCache = Boolean(cachedBucket && Array.isArray(cachedBucket.records));
    const idxEntry = syncIndex.files[fileInfo.name];
    if (!hasValidCache || shouldDownloadRemoteFile(fileInfo, cachedBucket, idxEntry, forceFull)) {
      filesToDownload.push(fileInfo);
    }
  }

  const downloadedMetaUpdates: Array<{ file: DriveFile; recordCount: number }> = [];
  const batchSize = 6;
  for (let i = 0; i < filesToDownload.length; i += batchSize) {
    const batch = filesToDownload.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (fileInfo) => {
        try {
          const content = await readFileContent(token, fileInfo.id);
          const parsed = JSON.parse(content);
          const recs: AccountingRecord[] = Array.isArray(parsed) ? parsed : [];
          const idxEntry = syncIndex.files[fileInfo.name];
          localCache.monthly[fileInfo.name] = {
            fileId: fileInfo.id,
            modifiedTime: fileInfo.modifiedTime || '',
            md5Checksum: fileInfo.md5Checksum,
            rev: idxEntry?.rev ?? 1,
            records: recs,
          };
          downloadedMetaUpdates.push({ file: fileInfo, recordCount: recs.length });
        } catch (e) {
          console.error('Failed to parse remote records from', fileInfo.name, e);
        }
      })
    );
  }

  // Ensure all remote files exist in sync_index.json (backfills table for older months without re-downloading skipped files)
  const indexBackfillUpdates: Array<{ file: DriveFile; recordCount?: number }> = [...downloadedMetaUpdates];
  const downloadedNameSet = new Set(downloadedMetaUpdates.map(u => u.file.name));
  for (const fileInfo of accountingFiles) {
    if (downloadedNameSet.has(fileInfo.name)) continue;
    const prevIdx = syncIndex.files[fileInfo.name];
    const cachedRecs = localCache.monthly[fileInfo.name]?.records;
    const needsIndexUpdate =
      !prevIdx ||
      prevIdx.fileId !== fileInfo.id ||
      (fileInfo.md5Checksum && prevIdx.md5Checksum !== fileInfo.md5Checksum) ||
      (!fileInfo.md5Checksum && fileInfo.modifiedTime && prevIdx.modifiedTime !== fileInfo.modifiedTime);
    if (needsIndexUpdate) {
      indexBackfillUpdates.push({
        file: fileInfo,
        recordCount: Array.isArray(cachedRecs) ? cachedRecs.length : prevIdx?.recordCount,
      });
    }
  }

  const syncedAt = new Date().toISOString();
  localCache.lastSyncedAt = syncedAt;
  saveLocalAccountingCache(folderId, localCache);

  if (indexBackfillUpdates.length > 0) {
    void upsertSyncIndexEntries(token, folderId, indexBackfillUpdates, 'web');
  }

  const remoteRecords: AccountingRecord[] = [];
  for (const bucket of Object.values(localCache.monthly)) {
    if (bucket && Array.isArray(bucket.records)) {
      remoteRecords.push(...bucket.records);
    }
  }

  // Merge logic: Combine all unique IDs. If duplicate ID, pick the one with the latest timestamp.
  const recordMap = new Map<string, AccountingRecord>();

  for (const record of remoteRecords) {
    if (record && record.id) {
      recordMap.set(record.id, record);
    }
  }

  for (const local of localRecords) {
    if (local && local.id) {
      const existing = recordMap.get(local.id);
      if (!existing || local.timestamp > existing.timestamp) {
        recordMap.set(local.id, local);
      }
    }
  }

  const mergedRecords = Array.from(recordMap.values()).sort((a, b) => {
    // Sort by date (descending), then by timestamp (descending)
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.timestamp - a.timestamp;
  });

  const stats: SyncRunStats = {
    totalFiles: accountingFiles.length,
    downloadedFiles: filesToDownload.length,
    skippedFiles: Math.max(0, accountingFiles.length - filesToDownload.length),
    removedFiles,
    syncedAt,
    mode: forceFull ? 'full' : 'incremental',
  };

  return { records: mergedRecords, stats };
}

// Backwards-compatible wrapper
export async function syncAllAccountingRecords(
  token: string,
  folderId: string,
  localRecords: AccountingRecord[] = []
): Promise<AccountingRecord[]> {
  const { records } = await syncAllAccountingRecordsWithStats(token, folderId, localRecords);
  return records;
}

// Save records belonging to a specific month (e.g. "2026-07") and refresh local cache + cloud sync_index.json
function mergeRecordArrays(remoteRecords: AccountingRecord[], localRecords: AccountingRecord[]): AccountingRecord[] {
  const map = new Map<string, AccountingRecord>();
  for (const r of remoteRecords) {
    if (r && r.id) map.set(r.id, r);
  }
  for (const l of localRecords) {
    if (l && l.id) {
      const existing = map.get(l.id);
      if (!existing || l.timestamp > existing.timestamp) {
        map.set(l.id, l);
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.timestamp - a.timestamp;
  });
}

export async function saveMonthAccountingRecords(
  token: string,
  folderId: string,
  yearMonth: string,
  recordsForThisMonth: AccountingRecord[]
) {
  const monthFileName = `${yearMonth}-accounting.json`;
  const cache = loadLocalAccountingCache(folderId);

  // Persist local state immediately so offline/transient failures never lose edits
  cache.monthly[monthFileName] = {
    ...(cache.monthly[monthFileName] || { fileId: '', modifiedTime: new Date().toISOString() }),
    records: recordsForThisMonth,
  };
  saveLocalAccountingCache(folderId, cache);

  let targetFileId = cache.monthly[monthFileName]?.fileId || '';
  let mergedRecords = recordsForThisMonth;

  if (!targetFileId) {
    const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
      token,
      folderId,
      DRIVE_PATHS.ACCOUNTING_MONTHLY,
      monthFileName
    );
    if (fileInfo) {
      targetFileId = fileInfo.id;
    } else {
      const jsonStr = JSON.stringify(mergedRecords, null, 2);
      const created = await createFile(token, targetFolderId, monthFileName, jsonStr, 'application/json');
      const updatedIdx = await upsertSyncIndexEntries(token, folderId, [{ file: created, recordCount: mergedRecords.length }], 'web');
      cache.monthly[monthFileName] = {
        fileId: created.id,
        modifiedTime: created.modifiedTime || new Date().toISOString(),
        md5Checksum: created.md5Checksum,
        rev: updatedIdx?.files[monthFileName]?.rev ?? 1,
        records: mergedRecords,
      };
      cache.lastSyncedAt = new Date().toISOString();
      saveLocalAccountingCache(folderId, cache);
      return;
    }
  }

  // Read-before-write merge by record id & timestamp to avoid overwriting concurrent NAS / family additions
  try {
    const remoteRaw = await readFileContent(token, targetFileId);
    const remoteParsed = JSON.parse(remoteRaw);
    if (Array.isArray(remoteParsed)) {
      mergedRecords = mergeRecordArrays(remoteParsed, recordsForThisMonth);
    }
  } catch {
    // If fileId became stale or unreadable, fallback to resolving path once
    const { file: fallbackFile } = await resolveFileInSubpathOrRoot(
      token,
      folderId,
      DRIVE_PATHS.ACCOUNTING_MONTHLY,
      monthFileName
    );
    if (fallbackFile) {
      targetFileId = fallbackFile.id;
      try {
        const remoteRaw = await readFileContent(token, targetFileId);
        const remoteParsed = JSON.parse(remoteRaw);
        if (Array.isArray(remoteParsed)) {
          mergedRecords = mergeRecordArrays(remoteParsed, recordsForThisMonth);
        }
      } catch { /* ignore */ }
    }
  }

  const jsonStr = JSON.stringify(mergedRecords, null, 2);
  const savedFile = await updateFile(token, targetFileId, jsonStr, 'application/json');

  const updatedIdx = await upsertSyncIndexEntries(
    token,
    folderId,
    [{ file: savedFile, recordCount: mergedRecords.length }],
    'web'
  );
  cache.monthly[monthFileName] = {
    fileId: savedFile.id,
    modifiedTime: savedFile.modifiedTime || new Date().toISOString(),
    md5Checksum: savedFile.md5Checksum,
    rev: updatedIdx?.files[monthFileName]?.rev ?? ((cache.monthly[monthFileName]?.rev || 0) + 1),
    records: mergedRecords,
  };
  cache.lastSyncedAt = new Date().toISOString();
  saveLocalAccountingCache(folderId, cache);
}

// Sync function: fetches remote data, merges with local, and saves back if changed
export async function syncAccountingRecords(
  token: string, 
  folderId: string, 
  monthFileName: string, 
  localRecords: AccountingRecord[]
): Promise<AccountingRecord[]> {
  
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_MONTHLY,
    monthFileName
  );
  
  let remoteRecords: AccountingRecord[] = [];
  
  if (fileInfo) {
    const content = await readFileContent(token, fileInfo.id);
    try {
      remoteRecords = JSON.parse(content);
    } catch (e) {
      console.error('Failed to parse remote records', e);
      remoteRecords = [];
    }
  }

  // Merge logic: Combine all unique IDs. If duplicate ID, pick the one with the latest timestamp.
  const recordMap = new Map<string, AccountingRecord>();
  
  for (const record of remoteRecords) {
    recordMap.set(record.id, record);
  }
  
  let hasLocalChanges = false;
  
  for (const local of localRecords) {
    const existing = recordMap.get(local.id);
    if (!existing || local.timestamp > existing.timestamp) {
      recordMap.set(local.id, local);
      hasLocalChanges = true;
    }
  }
  
  const mergedRecords = Array.from(recordMap.values()).sort((a, b) => {
    // Sort by date (descending), then by timestamp (descending)
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.timestamp - a.timestamp;
  });

  // If local had newer changes or new records, we need to upload the merged result
  if (hasLocalChanges) {
    const mergedJson = JSON.stringify(mergedRecords, null, 2);
    if (fileInfo) {
      await updateFile(token, fileInfo.id, mergedJson, 'application/json');
    } else {
      await createFile(token, targetFolderId, monthFileName, mergedJson, 'application/json');
    }
  }

  return mergedRecords;
}

export interface FixedExpense {
  id: string;
  type?: 'income' | 'expense';
  category: string;
  note: string;
  amount: number;
  startDate?: string;     // 起始月份 (YYYY-MM)
  deductionDate?: number; // 扣款日 (1-31)
  endDate?: string;       // 結束月份 (YYYY-MM)
  creator?: string;
}

export async function getFixedExpenses(token: string, folderId: string): Promise<FixedExpense[]> {
  const { file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    'fixed_expenses.json'
  );
  
  if (fileInfo) {
    const content = await readFileContent(token, fileInfo.id);
    try {
      return JSON.parse(content);
    } catch (e) {
      console.error('Failed to parse fixed expenses', e);
      return [];
    }
  }
  return [];
}

export async function saveFixedExpenses(token: string, folderId: string, expenses: FixedExpense[]): Promise<void> {
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    'fixed_expenses.json'
  );
  const jsonContent = JSON.stringify(expenses, null, 2);
  
  const savedFile = fileInfo
    ? await updateFile(token, fileInfo.id, jsonContent, 'application/json')
    : await createFile(token, targetFolderId, 'fixed_expenses.json', jsonContent, 'application/json');

  const cache = loadLocalAccountingCache(folderId);
  cache.settings['fixed_expenses.json'] = {
    fileId: savedFile.id,
    modifiedTime: savedFile.modifiedTime || new Date().toISOString(),
    md5Checksum: savedFile.md5Checksum,
    data: expenses,
  };
  saveLocalAccountingCache(folderId, cache);
  void upsertSyncIndexEntries(token, folderId, [{ file: savedFile, recordCount: expenses.length }], 'web');
}

export interface Installment {
  id: string;
  category: string;
  note: string;
  totalAmount: number;
  terms: number;
  interestRate: number;
  startDate: string; // YYYY-MM
  creator?: string;
}

export async function getInstallments(token: string, folderId: string): Promise<Installment[]> {
  const { file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    'installments.json'
  );
  
  if (fileInfo) {
    const content = await readFileContent(token, fileInfo.id);
    try {
      return JSON.parse(content);
    } catch (e) {
      console.error('Failed to parse installments', e);
      return [];
    }
  }
  return [];
}

export async function saveInstallments(token: string, folderId: string, installments: Installment[]): Promise<void> {
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    'installments.json'
  );
  const jsonContent = JSON.stringify(installments, null, 2);
  
  const savedFile = fileInfo
    ? await updateFile(token, fileInfo.id, jsonContent, 'application/json')
    : await createFile(token, targetFolderId, 'installments.json', jsonContent, 'application/json');

  const cache = loadLocalAccountingCache(folderId);
  cache.settings['installments.json'] = {
    fileId: savedFile.id,
    modifiedTime: savedFile.modifiedTime || new Date().toISOString(),
    md5Checksum: savedFile.md5Checksum,
    data: installments,
  };
  saveLocalAccountingCache(folderId, cache);
  void upsertSyncIndexEntries(token, folderId, [{ file: savedFile, recordCount: installments.length }], 'web');
}

export interface CreditCardMerchantSummary {
  merchant: string;
  count: number;
  amount: number;
}

export interface CreditCardTransactionItem {
  date: string;
  merchant: string;
  rawMerchant?: string;
  amount: number;
  currency?: string;
  origAmount?: number;
}

export interface CreditCardRecord {
  id: string;
  yearMonth: string; // YYYY-MM
  bank: string;
  amount: number;
  note: string;
  timestamp: number;
  owner?: string;
  isDeleted?: boolean;
  summaryItems?: CreditCardMerchantSummary[];
  transactions?: CreditCardTransactionItem[];
}

export async function syncCreditCards(
  token: string,
  folderId: string,
  localRecords: CreditCardRecord[]
): Promise<CreditCardRecord[]> {
  
  const fileName = 'credit_cards.json';
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_CARDS,
    fileName
  );
  
  let remoteRecords: CreditCardRecord[] = [];
  
  if (fileInfo) {
    const content = await readFileContent(token, fileInfo.id);
    try {
      remoteRecords = JSON.parse(content);
    } catch (e) {
      console.error('Failed to parse remote credit cards', e);
      remoteRecords = [];
    }
  }

  // Merge logic: Combine all unique IDs. If duplicate ID, pick the one with the latest timestamp.
  const recordMap = new Map<string, CreditCardRecord>();
  
  for (const record of remoteRecords) {
    recordMap.set(record.id, record);
  }
  
  let hasLocalChanges = false;
  
  for (const local of localRecords) {
    const existing = recordMap.get(local.id);
    if (!existing || local.timestamp > existing.timestamp) {
      recordMap.set(local.id, local);
      hasLocalChanges = true;
    }
  }
  
  const mergedRecords = Array.from(recordMap.values()).sort((a, b) => {
    // Sort by yearMonth (descending), then by timestamp (descending)
    if (a.yearMonth !== b.yearMonth) return b.yearMonth.localeCompare(a.yearMonth);
    return b.timestamp - a.timestamp;
  });

  if (hasLocalChanges) {
    const mergedJson = JSON.stringify(mergedRecords, null, 2);
    if (fileInfo) {
      await updateFile(token, fileInfo.id, mergedJson, 'application/json');
    } else {
      await createFile(token, targetFolderId, fileName, mergedJson, 'application/json');
    }
  }

  return mergedRecords;
}

export async function getChartOptions(token: string, folderId: string): Promise<ChartOption[]> {
  const defaultOptions: ChartOption[] = [
    { id: 'def-1', keyword: '汽車加油', matchType: 'note', enabled: true },
    { id: 'def-2', keyword: '機車加油', matchType: 'note', enabled: true },
    { id: 'def-3', keyword: '小孩', matchType: 'category', enabled: true }
  ];

  const { file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    'chart_options.json'
  );
  if (!fileInfo) return defaultOptions;
  
  const content = await readFileContent(token, fileInfo.id);
  try { 
    const parsed = JSON.parse(content); 
    if (Array.isArray(parsed) && parsed.length > 0) {
      // Migrate old string arrays
      if (typeof parsed[0] === 'string') {
        return parsed.map((str: string, idx: number) => ({
          id: `migrated-${idx}`,
          keyword: str,
          matchType: (str === '汽車加油' || str === '機車加油') ? 'note' : 'category',
          enabled: true
        }));
      }
      return parsed as ChartOption[];
    }
    return defaultOptions;
  } catch (e) { 
    return defaultOptions; 
  }
}

export async function saveChartOptions(token: string, folderId: string, options: ChartOption[]) {
  const fileName = 'chart_options.json';
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    fileName
  );
  const jsonStr = JSON.stringify(options, null, 2);
  const savedFile = fileInfo
    ? await updateFile(token, fileInfo.id, jsonStr, 'application/json')
    : await createFile(token, targetFolderId, fileName, jsonStr, 'application/json');

  const cache = loadLocalAccountingCache(folderId);
  cache.settings['chart_options.json'] = {
    fileId: savedFile.id,
    modifiedTime: savedFile.modifiedTime || new Date().toISOString(),
    md5Checksum: savedFile.md5Checksum,
    data: options,
  };
  saveLocalAccountingCache(folderId, cache);
  void upsertSyncIndexEntries(token, folderId, [{ file: savedFile, recordCount: options.length }], 'web');
}

export async function saveAccounts(token: string, folderId: string, accounts: AccountItem[]) {
  const fileName = 'accounts.json';
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    fileName
  );
  const jsonStr = JSON.stringify(accounts, null, 2);
  const savedFile = fileInfo
    ? await updateFile(token, fileInfo.id, jsonStr, 'application/json')
    : await createFile(token, targetFolderId, fileName, jsonStr, 'application/json');

  const cache = loadLocalAccountingCache(folderId);
  cache.settings['accounts.json'] = {
    fileId: savedFile.id,
    modifiedTime: savedFile.modifiedTime || new Date().toISOString(),
    md5Checksum: savedFile.md5Checksum,
    data: accounts,
  };
  saveLocalAccountingCache(folderId, cache);
  void upsertSyncIndexEntries(token, folderId, [{ file: savedFile, recordCount: accounts.length }], 'web');
}

export async function saveTravelTrips(token: string, folderId: string, trips: TravelTripMeta[]) {
  const fileName = 'travel_trips.json';
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    fileName
  );
  const jsonStr = JSON.stringify(trips, null, 2);
  const savedFile = fileInfo
    ? await updateFile(token, fileInfo.id, jsonStr, 'application/json')
    : await createFile(token, targetFolderId, fileName, jsonStr, 'application/json');

  const cache = loadLocalAccountingCache(folderId);
  cache.settings['travel_trips.json'] = {
    fileId: savedFile.id,
    modifiedTime: savedFile.modifiedTime || new Date().toISOString(),
    md5Checksum: savedFile.md5Checksum,
    data: trips,
  };
  saveLocalAccountingCache(folderId, cache);
  void upsertSyncIndexEntries(token, folderId, [{ file: savedFile, recordCount: trips.length }], 'web');
}

export async function saveCategoryBudgets(token: string, folderId: string, budgets: CategoryBudgets) {
  const fileName = 'budgets.json';
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    fileName
  );
  const jsonStr = JSON.stringify(budgets, null, 2);
  const savedFile = fileInfo
    ? await updateFile(token, fileInfo.id, jsonStr, 'application/json')
    : await createFile(token, targetFolderId, fileName, jsonStr, 'application/json');

  const cache = loadLocalAccountingCache(folderId);
  cache.settings['budgets.json'] = {
    fileId: savedFile.id,
    modifiedTime: savedFile.modifiedTime || new Date().toISOString(),
    md5Checksum: savedFile.md5Checksum,
    data: budgets,
  };
  saveLocalAccountingCache(folderId, cache);
  void upsertSyncIndexEntries(token, folderId, [{ file: savedFile, recordCount: Object.keys(budgets).length }], 'web');
}

// Single-listing incremental settings loader for fixed_expenses.json, installments.json, chart_options.json, accounts.json, travel_trips.json, and budgets.json
export async function loadAccountingSettingsIncremental(
  token: string,
  folderId: string,
  forceFull: boolean = false
): Promise<{
  fixedExpenses: FixedExpense[];
  installments: Installment[];
  chartOptions: ChartOption[];
  accounts: AccountItem[];
  travelTrips: TravelTripMeta[];
  categoryBudgets: CategoryBudgets;
}> {
  const targetNames = new Set(['fixed_expenses.json', 'installments.json', 'chart_options.json', 'accounts.json', 'travel_trips.json', 'budgets.json']);
  const { files } = await listFilesInSubpathWithFallback(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_SETTINGS,
    f => targetNames.has(f.name)
  );
  const byName = new Map(files.map(f => [f.name, f]));
  const cache = loadLocalAccountingCache(folderId);
  let dirty = false;

  const loadOne = async <T,>(fileName: string, fallback: T): Promise<T> => {
    const remote = byName.get(fileName);
    if (!remote) return fallback;
    const cached = cache.settings[fileName] as CachedSettingsBucket<T> | undefined;
    if (!forceFull && cached && cached.data !== undefined && !shouldDownloadRemoteFile(remote, cached, undefined, false)) {
      return cached.data;
    }
    try {
      const text = await readFileContent(token, remote.id);
      const parsed = JSON.parse(text) as T;
      cache.settings[fileName] = {
        fileId: remote.id,
        modifiedTime: remote.modifiedTime || '',
        md5Checksum: remote.md5Checksum,
        data: parsed,
      };
      dirty = true;
      return parsed;
    } catch (e) {
      console.error(`Failed to parse ${fileName}`, e);
      return cached?.data !== undefined ? cached.data : fallback;
    }
  };

  const [fixedRaw, instRaw, chartRaw, accountsRaw, travelTripsRaw, budgetsRaw] = await Promise.all([
    loadOne<FixedExpense[]>('fixed_expenses.json', []),
    loadOne<Installment[]>('installments.json', []),
    loadOne<unknown>('chart_options.json', null),
    loadOne<AccountItem[] | null>('accounts.json', null),
    loadOne<TravelTripMeta[] | null>('travel_trips.json', null),
    loadOne<CategoryBudgets | null>('budgets.json', null),
  ]);

  if (dirty) {
    saveLocalAccountingCache(folderId, cache);
  }

  return {
    fixedExpenses: Array.isArray(fixedRaw) ? fixedRaw : [],
    installments: Array.isArray(instRaw) ? instRaw : [],
    chartOptions: parseChartOptionsPayload(chartRaw),
    accounts: Array.isArray(accountsRaw) && accountsRaw.length > 0 ? accountsRaw : DEFAULT_ACCOUNTS,
    travelTrips: Array.isArray(travelTripsRaw) ? travelTripsRaw : [],
    categoryBudgets:
      budgetsRaw && typeof budgetsRaw === 'object' && !Array.isArray(budgetsRaw) ? budgetsRaw : {},
  };
}

const QUICK_TEXT_FILE_NAME = '快速記帳.txt';
const QUICK_TEXT_ARCHIVE_NAME = '快速記帳_歷史備份.txt';

export async function getQuickExpenseArchiveText(token: string, folderId: string): Promise<string> {
  const { file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    ['accounting'],
    QUICK_TEXT_ARCHIVE_NAME
  );
  if (!fileInfo) return '';
  return await readFileContent(token, fileInfo.id);
}

export async function getQuickExpenseTextWithMeta(
  token: string,
  folderId: string
): Promise<{ fileId: string; content: string }> {
  const { file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_QUICK_TEXT,
    QUICK_TEXT_FILE_NAME
  );
  if (!fileInfo) return { fileId: '', content: '' };
  const content = await readFileContent(token, fileInfo.id);
  return { fileId: fileInfo.id, content };
}

export async function getQuickExpenseText(token: string, folderId: string): Promise<string> {
  const { content } = await getQuickExpenseTextWithMeta(token, folderId);
  return content;
}

export async function saveQuickExpenseText(token: string, folderId: string, content: string): Promise<string> {
  const { targetFolderId, file: fileInfo } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.ACCOUNTING_QUICK_TEXT,
    QUICK_TEXT_FILE_NAME
  );
  if (fileInfo) {
    const updated = await updateFile(token, fileInfo.id, content, 'text/plain');
    return updated.id || fileInfo.id;
  } else {
    const created = await createFile(token, targetFolderId, QUICK_TEXT_FILE_NAME, content, 'text/plain');
    return created.id;
  }
}
