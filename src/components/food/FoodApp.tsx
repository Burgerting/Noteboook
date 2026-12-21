import { useState, useEffect, useRef, useMemo } from 'react';
import { useAuth } from '../../store/AuthContext';
import { syncFoodLists, loadCachedFoodLists, saveCachedFoodLists } from '../../lib/foodSync';
import type { FoodList, FoodPlace, PlaceDomain } from '../../lib/foodSync';
import {
  PLACE_DOMAINS,
  normalizePlaceNameForDedup,
  inferPlaceMetaLocally,
  classifyPlacesWithAi,
} from '../../lib/foodAi';
import {
  MapPin,
  Utensils,
  Shuffle,
  Plus,
  Upload,
  Link as LinkIcon,
  Loader2,
  Trash2,
  Map as MapIcon,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  WifiOff,
  Search,
  RefreshCw,
  Pencil,
  Check,
  X,
  RotateCcw,
  History,
  Ban,
  Sparkles,
} from 'lucide-react';

interface DrawHistoryEntry {
  id: string;
  timestamp: number;
  items: string[];
}

interface CandidateItem {
  place: FoodPlace;
  listName: string;
}

const EASE_OUT_DELAYS = [
  45, 45, 50, 55, 60, 65, 75, 85, 95, 110, 130, 155, 185, 220, 260, 310, 370, 440,
];

const CONFETTI_SPECS = [
  { tx: '-110px', ty: '-75px', color: '#E8B86D', delay: '0ms' },
  { tx: '-75px', ty: '-95px', color: '#86DCA0', delay: '40ms' },
  { tx: '-35px', ty: '-105px', color: '#F07167', delay: '20ms' },
  { tx: '35px', ty: '-105px', color: '#E8B86D', delay: '50ms' },
  { tx: '75px', ty: '-95px', color: '#9CC2A8', delay: '15ms' },
  { tx: '110px', ty: '-75px', color: '#F07167', delay: '60ms' },
  { tx: '-95px', ty: '-30px', color: '#9CC2A8', delay: '70ms' },
  { tx: '95px', ty: '-30px', color: '#86DCA0', delay: '30ms' },
];

function deduplicateNames(names: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('http')) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function splitPlaceItems(raw: string): string[] {
  return deduplicateNames(
    raw
      .split(/[\n,，、;；]+/)
      .map((s) => s.trim())
  );
}

function parseFoodFileContent(fileName: string, text: string): string[] {
  const lower = fileName.toLowerCase();
  const cleanText = text.replace(/^\uFEFF/, '');
  const places: string[] = [];

  if (lower.endsWith('.json')) {
    try {
      const data = JSON.parse(cleanText);
      if (data?.features && Array.isArray(data.features)) {
        data.features.forEach((feature: any) => {
          const title = feature?.properties?.Title || feature?.properties?.name;
          if (typeof title === 'string') places.push(title);
        });
      } else if (Array.isArray(data)) {
        data.forEach((item: any) => {
          if (typeof item === 'string') {
            places.push(item);
          } else if (item && typeof item === 'object') {
            const title = item.Title || item.title || item.name || item.Name;
            if (typeof title === 'string') places.push(title);
          }
        });
      }
    } catch (err) {
      console.error('Failed to parse JSON', err);
    }
    return deduplicateNames(places);
  }

  if (lower.endsWith('.txt')) {
    return splitPlaceItems(cleanText);
  }

  // CSV parsing (skip header row if it's Title / Name / 名稱 / 標題)
  const lines = cleanText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    let title = '';
    if (line.startsWith('"')) {
      const endQuote = line.indexOf('"', 1);
      if (endQuote !== -1) {
        title = line.substring(1, endQuote);
      }
    } else {
      title = line.split(',')[0].trim();
    }
    if (i === 0 && /^(title|name|名稱|標題)$/i.test(title)) {
      continue;
    }
    if (title) places.push(title);
  }
  return deduplicateNames(places);
}

function parseMultiListSections(rawText: string): Array<{ name: string; places: string[] }> | null {
  const lines = rawText.split(/\r?\n/);
  const sections: Array<{ name: string; places: string[] }> = [];
  let current: { name: string; lines: string[] } | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    const hashHeader = trimmed.match(/^#\s+(.+)$/);
    const bracketHeader = trimmed.match(/^【([^】]+)】$/);
    const headerTitle = hashHeader?.[1]?.trim() || bracketHeader?.[1]?.trim();
    if (headerTitle) {
      if (current) {
        const parsed = splitPlaceItems(current.lines.join('\n'));
        if (parsed.length > 0) sections.push({ name: current.name, places: parsed });
      }
      current = { name: headerTitle, lines: [] };
    } else if (current && trimmed) {
      current.lines.push(trimmed);
    }
  }

  if (current) {
    const parsed = splitPlaceItems(current.lines.join('\n'));
    if (parsed.length > 0) sections.push({ name: current.name, places: parsed });
  }

  return sections.length >= 2 ? sections : null;
}

export default function FoodApp() {
  const { token, activeFolderId: folderId } = useAuth();
  const [lists, setLists] = useState<FoodList[]>([]);
  const listsRef = useRef<FoodList[]>(lists);
  listsRef.current = lists;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isReloadingCloud, setIsReloadingCloud] = useState(false);
  const [isOfflineCache, setIsOfflineCache] = useState(false);
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [selectedListIds, setSelectedListIds] = useState<Set<string>>(new Set());

  // Domain & 2D filter state
  const [activeDomain, setActiveDomain] = useState<PlaceDomain>('food');
  const [selectedCountry, setSelectedCountry] = useState<string>('');
  const [selectedSubCategory, setSelectedSubCategory] = useState<string>('');
  const [isAiOrganizing, setIsAiOrganizing] = useState(false);
  const [aiOrganizeProgress, setAiOrganizeProgress] = useState('');

  // Search & list editing state
  const [listSearchQuery, setListSearchQuery] = useState('');
  const [placeSearchQuery, setPlaceSearchQuery] = useState('');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > 768 : true
  );
  const [isChipsExpanded, setIsChipsExpanded] = useState<boolean>(false);
  const [isRenamingList, setIsRenamingList] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [newPlaceName, setNewPlaceName] = useState('');

  // Randomizer state
  const [drawCount, setDrawCount] = useState<1 | 3 | 5>(1);
  const [noRepeatMode, setNoRepeatMode] = useState(false);
  const [excludedNames, setExcludedNames] = useState<Set<string>>(() => new Set());
  const [isSpinning, setIsSpinning] = useState(false);
  const [randomResults, setRandomResults] = useState<CandidateItem[]>([]);
  const [currentSpinName, setCurrentSpinName] = useState<string>('');
  const [showConfetti, setShowConfetti] = useState(false);
  const spinTimerRef = useRef<number | null>(null);

  // Draw history (persisted per workspace folderId)
  const [drawHistory, setDrawHistory] = useState<DrawHistoryEntry[]>([]);

  // Import state
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importName, setImportName] = useState('新餐廳清單');
  const [importTargetListId, setImportTargetListId] = useState('');
  const [importDedupEnabled, setImportDedupEnabled] = useState(true);
  const [importAutoClassify, setImportAutoClassify] = useState(true);
  const [importIgnoreKeywords, setImportIgnoreKeywords] = useState('7-11, 全家, 停車場');
  const [batchPendingLists, setBatchPendingLists] = useState<Array<{ name: string; places: string[] }>>([]);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!folderId) {
      setDrawHistory([]);
      return;
    }
    try {
      const raw = localStorage.getItem(`junhouse_food_history_${folderId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setDrawHistory(parsed.slice(0, 10));
      } else {
        setDrawHistory([]);
      }
    } catch {
      setDrawHistory([]);
    }
  }, [folderId]);

  const persistHistory = (next: DrawHistoryEntry[]) => {
    const trimmed = next.slice(0, 10);
    setDrawHistory(trimmed);
    if (folderId) {
      try {
        localStorage.setItem(`junhouse_food_history_${folderId}`, JSON.stringify(trimmed));
      } catch {
        // ignore storage errors
      }
    }
  };

  useEffect(() => {
    const activeToken = tokenRef.current;
    if (!activeToken || !folderId) return;

    const cached = loadCachedFoodLists(folderId);
    if (cached.length > 0) {
      setLists(cached);
      setActiveListId(cached[0].id);
      setSelectedListIds(new Set(cached.map((f) => f.id)));
      setIsLoading(false);
    } else {
      setIsLoading(true);
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOfflineCache(true);
      setIsLoading(false);
      return;
    }

    let initialLocal: FoodList[] = [];
    try {
      if (localStorage.getItem(`junhouse_food_dirty_${folderId}`) === '1' && cached.length > 0) {
        initialLocal = cached;
      }
    } catch { /* ignore */ }

    syncFoodLists(activeToken, folderId, initialLocal)
      .then((fetched) => {
        try { localStorage.removeItem(`junhouse_food_dirty_${folderId}`); } catch { /* ignore */ }
        setIsOfflineCache(false);
        setLists(fetched);
        if (fetched.length > 0) {
          setActiveListId((prev) => (prev && fetched.some((f) => f.id === prev) ? prev : fetched[0].id));
          setSelectedListIds(new Set(fetched.map((f) => f.id)));
        } else {
          setActiveListId(null);
          setSelectedListIds(new Set());
        }
      })
      .catch((err) => {
        console.warn('syncFoodLists failed, keeping cached lists:', err);
        if (cached.length > 0) {
          setIsOfflineCache(true);
        }
      })
      .finally(() => setIsLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(token), folderId]);

  const activeLists = useMemo(() => lists.filter((l) => !l.isDeleted), [lists]);

  const filteredSidebarLists = useMemo(() => {
    const q = listSearchQuery.trim().toLowerCase();
    if (!q) return activeLists;
    return activeLists.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.places.some((p) => p.name.toLowerCase().includes(q))
    );
  }, [activeLists, listSearchQuery]);

  const currentActiveList = useMemo(
    () => activeLists.find((l) => l.id === activeListId) || null,
    [activeLists, activeListId]
  );

  const filteredActivePlaces = useMemo(() => {
    if (!currentActiveList) return [];
    const q = placeSearchQuery.trim().toLowerCase();
    if (!q) return currentActiveList.places;
    return currentActiveList.places.filter((p) => p.name.toLowerCase().includes(q));
  }, [currentActiveList, placeSearchQuery]);

  const resolvedMetaForPlace = (place: FoodPlace, listName: string) => {
    if (place.domain && place.country && place.subCategory) {
      return {
        domain: place.domain,
        country: place.country,
        subCategory: place.subCategory,
      };
    }
    const inferred = inferPlaceMetaLocally(place.name, listName);
    return {
      domain: place.domain || inferred.domain,
      country: place.country || inferred.country,
      subCategory: place.subCategory || inferred.subCategory,
    };
  };

  const domainCounts = useMemo(() => {
    const counts: Record<PlaceDomain, Set<string>> = {
      food: new Set(),
      kids_spots: new Set(),
      hotel: new Set(),
      shopping_other: new Set(),
    };
    for (const list of activeLists) {
      for (const place of list.places) {
        const key = normalizePlaceNameForDedup(place.name);
        if (!key) continue;
        const meta = resolvedMetaForPlace(place, list.name);
        counts[meta.domain].add(key);
      }
    }
    return {
      food: counts.food.size,
      kids_spots: counts.kids_spots.size,
      hotel: counts.hotel.size,
      shopping_other: counts.shopping_other.size,
    };
  }, [activeLists]);

  const domainSelectedPool = useMemo(() => {
    const seenKeys = new Set<string>();
    const items: Array<CandidateItem & { country: string; subCategory: string }> = [];
    for (const list of activeLists) {
      if (!selectedListIds.has(list.id)) continue;
      for (const place of list.places) {
        const key = normalizePlaceNameForDedup(place.name);
        if (!key || seenKeys.has(key)) continue;
        const meta = resolvedMetaForPlace(place, list.name);
        if (meta.domain !== activeDomain) continue;
        seenKeys.add(key);
        items.push({
          place,
          listName: list.name,
          country: meta.country,
          subCategory: meta.subCategory,
        });
      }
    }
    return items;
  }, [activeLists, selectedListIds, activeDomain]);

  const availableCountries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of domainSelectedPool) {
      counts.set(item.country, (counts.get(item.country) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [domainSelectedPool]);

  const availableSubCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of domainSelectedPool) {
      if (selectedCountry && item.country !== selectedCountry) continue;
      counts.set(item.subCategory, (counts.get(item.subCategory) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [domainSelectedPool, selectedCountry]);

  const candidatePool = useMemo(() => {
    const filtered = domainSelectedPool.filter((item) => {
      if (selectedCountry && item.country !== selectedCountry) return false;
      if (selectedSubCategory && item.subCategory !== selectedSubCategory) return false;
      return true;
    });
    const available = filtered.filter((item) => !excludedNames.has(item.place.name.trim()));
    return {
      totalUnique: filtered.length,
      available,
    };
  }, [domainSelectedPool, selectedCountry, selectedSubCategory, excludedNames]);

  useEffect(() => {
    setIsRenamingList(false);
    setPlaceSearchQuery('');
    setNewPlaceName('');
  }, [activeListId]);

  const saveLists = async (newLists: FoodList[]) => {
    listsRef.current = newLists;
    setLists(newLists);
    if (folderId) {
      saveCachedFoodLists(folderId, newLists);
    }
    const activeToken = tokenRef.current;
    if (activeToken && folderId) {
      setIsSaving(true);
      try {
        const synced = await syncFoodLists(activeToken, folderId, newLists);
        try { localStorage.removeItem(`junhouse_food_dirty_${folderId}`); } catch { /* ignore */ }
        listsRef.current = synced;
        setLists(synced);
        setIsOfflineCache(false);
      } catch (err) {
        console.warn('saveLists cloud sync failed, kept local cache:', err);
        try { localStorage.setItem(`junhouse_food_dirty_${folderId}`, '1'); } catch { /* ignore */ }
        setIsOfflineCache(true);
      } finally {
        setIsSaving(false);
      }
    }
  };

  const handleReloadFromCloud = async () => {
    if (!token || !folderId || isReloadingCloud || isSaving || isAiOrganizing) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      alert('目前處於離線狀態，無法重載雲端清單。');
      return;
    }
    setIsReloadingCloud(true);
    try {
      const fetched = await syncFoodLists(token, folderId, []);
      setIsOfflineCache(false);
      setLists(fetched);
      setSelectedListIds((prev) => {
        const next = new Set<string>();
        fetched.forEach((f) => {
          if (prev.size === 0 || prev.has(f.id)) next.add(f.id);
        });
        return next.size > 0 ? next : new Set(fetched.map((f) => f.id));
      });
      setActiveListId((prev) =>
        prev && fetched.some((f) => f.id === prev) ? prev : fetched[0]?.id || null
      );
    } catch (err) {
      console.error('Reload food lists failed:', err);
      alert('重載雲端清單失敗，請稍後再試。');
    } finally {
      setIsReloadingCloud(false);
    }
  };

  const closeImportModal = () => {
    setIsImportModalOpen(false);
    setImportText('');
    setImportName('新餐廳清單');
    setImportTargetListId('');
    setBatchPendingLists([]);
  };

  const buildSmartPlacesForList = async (
    rawNames: string[],
    listName: string
  ): Promise<{ places: FoodPlace[]; skippedDup: number; skippedIgnored: number }> => {
    const ignoreTokens = importIgnoreKeywords
      .split(/[,，、\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const existingGlobalKeys = new Set<string>();
    if (importDedupEnabled) {
      for (const l of activeLists) {
        for (const p of l.places) {
          existingGlobalKeys.add(normalizePlaceNameForDedup(p.name));
        }
      }
    }

    const batchSeen = new Set<string>();
    const acceptedNames: string[] = [];
    let skippedDup = 0;
    let skippedIgnored = 0;

    for (const raw of rawNames) {
      const name = raw.trim();
      if (!name) continue;
      const lower = name.toLowerCase();
      if (ignoreTokens.some((kw) => lower.includes(kw))) {
        skippedIgnored += 1;
        continue;
      }
      const normKey = normalizePlaceNameForDedup(name);
      if (!normKey) continue;
      if (batchSeen.has(normKey) || (importDedupEnabled && existingGlobalKeys.has(normKey))) {
        skippedDup += 1;
        continue;
      }
      batchSeen.add(normKey);
      acceptedNames.push(name);
    }

    if (acceptedNames.length === 0) {
      return { places: [], skippedDup, skippedIgnored };
    }

    let metas = acceptedNames.map((n) => inferPlaceMetaLocally(n, listName));
    let usedAi = false;
    if (importAutoClassify && token && (typeof navigator === 'undefined' || navigator.onLine)) {
      try {
        metas = await classifyPlacesWithAi(
          token,
          acceptedNames.map((n) => ({ name: n, listName }))
        );
        usedAi = true;
      } catch (err) {
        console.warn('AI classify during import failed, using local inference:', err);
      }
    }

    const places: FoodPlace[] = acceptedNames.map((name, idx) => ({
      id: crypto.randomUUID(),
      name,
      domain: metas[idx].domain,
      country: metas[idx].country,
      subCategory: metas[idx].subCategory,
      aiClassified: usedAi,
    }));

    return { places, skippedDup, skippedIgnored };
  };

  const handleAiOrganizeAllLists = async () => {
    if (!token || isAiOrganizing || isSaving || activeLists.length === 0) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      alert('目前處於離線狀態，無法執行 AI 自動分類。');
      return;
    }

    const unclassifiedItems: Array<{ listId: string; placeIdx: number; name: string; listName: string }> = [];
    let alreadyClassifiedCount = 0;
    for (const l of activeLists) {
      l.places.forEach((p, idx) => {
        if (p.aiClassified) {
          alreadyClassifiedCount += 1;
        } else {
          unclassifiedItems.push({ listId: l.id, placeIdx: idx, name: p.name, listName: l.name });
        }
      });
    }

    if (unclassifiedItems.length === 0) {
      setAiOrganizeProgress(`✨ 所有 ${alreadyClassifiedCount} 個地點皆已由 AI 分類完成（消耗 0 次額度）`);
      window.setTimeout(() => setAiOrganizeProgress(''), 4000);
      return;
    }

    if (
      !confirm(
        `偵測到 ${unclassifiedItems.length} 個尚未由 AI 分類的新地點（已分類的 ${alreadyClassifiedCount} 個會自動跳過），確定送交 AI 分類嗎？`
      )
    ) {
      return;
    }

    setIsAiOrganizing(true);
    setAiOrganizeProgress(`準備分類 ${unclassifiedItems.length} 筆未分類地點...`);
    try {
      const classified = await classifyPlacesWithAi(
        token,
        unclassifiedItems.map((it) => ({ name: it.name, listName: it.listName })),
        (done, total) => setAiOrganizeProgress(`AI 分類中 ${done}/${total}...`)
      );

      const metaMap = new Map<string, (typeof classified)[number]>();
      unclassifiedItems.forEach((it, idx) => {
        metaMap.set(`${it.listId}:${it.placeIdx}`, classified[idx]);
      });

      let removedDuplicates = 0;
      const nowTs = Date.now();
      const updatedLists = listsRef.current.map((l) => {
        if (l.isDeleted) return l;
        const seenInList = new Set<string>();
        const nextPlaces: FoodPlace[] = [];
        let listModified = false;
        l.places.forEach((p, idx) => {
          const norm = normalizePlaceNameForDedup(p.name);
          if (norm && seenInList.has(norm)) {
            removedDuplicates += 1;
            listModified = true;
            return;
          }
          if (norm) seenInList.add(norm);
          const aiMeta = metaMap.get(`${l.id}:${idx}`);
          if (aiMeta) listModified = true;
          nextPlaces.push({
            ...p,
            domain: aiMeta?.domain || p.domain || inferPlaceMetaLocally(p.name, l.name).domain,
            country: aiMeta?.country || p.country || inferPlaceMetaLocally(p.name, l.name).country,
            subCategory:
              aiMeta?.subCategory || p.subCategory || inferPlaceMetaLocally(p.name, l.name).subCategory,
            aiClassified: Boolean(aiMeta || p.aiClassified),
          });
        });
        return listModified ? { ...l, places: nextPlaces, timestamp: nowTs } : l;
      });

      await saveLists(updatedLists);
      setAiOrganizeProgress(
        `✨ 已完成 ${unclassifiedItems.length} 筆新地點 AI 分類（略過已分類 ${alreadyClassifiedCount} 筆${removedDuplicates > 0 ? `，去除重複 ${removedDuplicates} 筆` : ''}）`
      );
      window.setTimeout(() => setAiOrganizeProgress(''), 5000);
    } catch (err) {
      console.error('AI organize failed:', err);
      alert('AI 分類整理失敗，請確認已部署並設定 GEMINI_API_KEY 後再試。');
      setAiOrganizeProgress('');
    } finally {
      setIsAiOrganizing(false);
    }
  };

  const handleBatchImportPendingLists = async () => {
    if (batchPendingLists.length === 0 || isSaving) return;
    setIsSaving(true);
    try {
      const now = Date.now();
      const created: FoodList[] = [];
      let totalDup = 0;
      let totalIgnored = 0;

      for (let idx = 0; idx < batchPendingLists.length; idx++) {
        const item = batchPendingLists[idx];
        const listTitle = item.name || `匯入清單 ${idx + 1}`;
        const { places, skippedDup, skippedIgnored } = await buildSmartPlacesForList(item.places, listTitle);
        totalDup += skippedDup;
        totalIgnored += skippedIgnored;
        if (places.length > 0) {
          created.push({
            id: crypto.randomUUID(),
            name: listTitle,
            places,
            timestamp: now + idx,
          });
        }
      }

      if (created.length === 0) {
        alert(`沒有可匯入的新地點（略過重複 ${totalDup} 筆、排除關鍵字 ${totalIgnored} 筆）。`);
        return;
      }

      await saveLists([...created, ...listsRef.current]);
      setSelectedListIds((prev) => {
        const next = new Set(prev);
        created.forEach((c) => next.add(c.id));
        return next;
      });
      setActiveListId(created[0].id);
      closeImportModal();
      if (totalDup > 0 || totalIgnored > 0) {
        setAiOrganizeProgress(`已匯入 ${created.length} 份清單（自動過濾重複 ${totalDup} 筆、忽略 ${totalIgnored} 筆）`);
        window.setTimeout(() => setAiOrganizeProgress(''), 4500);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateList = async () => {
    if (isSaving) return;
    if (batchPendingLists.length > 0) {
      await handleBatchImportPendingLists();
      return;
    }

    setIsSaving(true);
    try {
      if (!importTargetListId) {
        const multiSections = parseMultiListSections(importText);
        if (multiSections) {
          const now = Date.now();
          const created: FoodList[] = [];
          for (let idx = 0; idx < multiSections.length; idx++) {
            const sec = multiSections[idx];
            const { places } = await buildSmartPlacesForList(sec.places, sec.name);
            if (places.length > 0) {
              created.push({
                id: crypto.randomUUID(),
                name: sec.name,
                places,
                timestamp: now + idx,
              });
            }
          }
          if (created.length === 0) {
            alert('沒有可匯入的新地點（皆重複或被關鍵字過濾）。');
            return;
          }
          await saveLists([...created, ...listsRef.current]);
          setSelectedListIds((prev) => {
            const next = new Set(prev);
            created.forEach((c) => next.add(c.id));
            return next;
          });
          setActiveListId(created[0].id);
          closeImportModal();
          return;
        }
      }

      const parsedNames = splitPlaceItems(importText);
      if (parsedNames.length === 0) {
        alert('請至少輸入一家餐廳！');
        return;
      }

      if (importTargetListId) {
        const target = listsRef.current.find((l) => l.id === importTargetListId && !l.isDeleted);
        if (target) {
          const { places: addedPlaces, skippedDup, skippedIgnored } = await buildSmartPlacesForList(
            parsedNames,
            target.name
          );

          if (addedPlaces.length === 0) {
            alert(`沒有新增任何地點（重複 ${skippedDup} 筆、關鍵字忽略 ${skippedIgnored} 筆）！`);
            return;
          }

          const updatedLists = listsRef.current.map((l) => {
            if (l.id !== target.id) return l;
            const nextDeleted = l.deletedPlaces ? { ...l.deletedPlaces } : undefined;
            if (nextDeleted) {
              for (const p of addedPlaces) {
                delete nextDeleted[normalizePlaceNameForDedup(p.name)];
              }
            }
            return {
              ...l,
              deletedPlaces: nextDeleted && Object.keys(nextDeleted).length > 0 ? nextDeleted : undefined,
              places: [...l.places, ...addedPlaces],
              timestamp: Date.now(),
            };
          });
          await saveLists(updatedLists);
          setSelectedListIds((prev) => new Set(prev).add(target.id));
          setActiveListId(target.id);
          closeImportModal();
          return;
        }
      }

      const listTitle = importName || '新餐廳清單';
      const { places, skippedDup, skippedIgnored } = await buildSmartPlacesForList(parsedNames, listTitle);
      if (places.length === 0) {
        alert(`沒有可匯入的新地點（重複 ${skippedDup} 筆、關鍵字忽略 ${skippedIgnored} 筆）。`);
        return;
      }

      const newList: FoodList = {
        id: crypto.randomUUID(),
        name: listTitle,
        places,
        timestamp: Date.now(),
      };

      await saveLists([newList, ...listsRef.current]);
      setSelectedListIds((prev) => new Set(prev).add(newList.id));
      setActiveListId(newList.id);
      closeImportModal();
      if (skippedDup > 0 || skippedIgnored > 0) {
        setAiOrganizeProgress(`已新增 ${places.length} 筆（過濾重複 ${skippedDup} 筆、忽略 ${skippedIgnored} 筆）`);
        window.setTimeout(() => setAiOrganizeProgress(''), 4500);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    try {
      const parsedPerFile = await Promise.all(
        files.map(async (file) => {
          const text = await file.text();
          return {
            name: file.name.replace(/\.(csv|json|txt)$/i, ''),
            places: parseFoodFileContent(file.name, text),
          };
        })
      );

      const validFiles = parsedPerFile.filter((f) => f.places.length > 0);
      if (validFiles.length === 0) {
        alert('無法從檔案中解析出餐廳名稱，請確認檔案格式正確。');
        return;
      }

      if (validFiles.length === 1) {
        setBatchPendingLists([]);
        setImportText(validFiles[0].places.join('\n'));
        setImportName(validFiles[0].name);
      } else {
        setBatchPendingLists(validFiles);
        setImportTargetListId('');
      }
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleImportFromUrl = async () => {
    const url = prompt('請貼上 Google Maps 清單的分享連結 (需為公開清單)：');
    if (!url) return;

    setImportText('正在解析連結中，請稍候...');
    try {
      const response = await fetch(`https://api.allorigins.win/get?url=${encodeURIComponent(url)}`);
      const data = await response.json();
      const html = data.contents;

      const places = new Set<string>();
      const descMatch = html.match(/<meta property="og:description" content="([^"]+)"/);
      if (descMatch && descMatch[1]) {
        const desc = descMatch[1];
        if (desc.includes('·')) {
          desc.split('·').forEach((p: string) => places.add(p.trim()));
        }
      }

      const titleRegex = /<meta content="([^"]+)" itemprop="name"/g;
      let match;
      while ((match = titleRegex.exec(html)) !== null) {
        places.add(match[1]);
      }

      if (places.size > 0) {
        setImportText(Array.from(places).join('\n'));
      } else {
        setImportText('無法自動解析此連結內的餐廳。\n請嘗試使用「Google Takeout 匯出 CSV」或手動複製貼上。');
      }
    } catch {
      setImportText('解析失敗，可能是網路阻擋或連結無效。建議手動貼上或使用 CSV 匯入。');
    }
  };

  const handleDeleteList = async (id: string) => {
    if (isSaving || isAiOrganizing) return;
    if (!confirm('確定要刪除這個清單嗎？')) return;
    const newLists = listsRef.current.map((l) =>
      l.id === id ? { ...l, isDeleted: true, timestamp: Date.now() } : l
    );
    setSelectedListIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (activeListId === id) {
      setActiveListId(activeLists.find((l) => l.id !== id)?.id || null);
    }
    await saveLists(newLists);
  };

  const handleSaveRenameList = async () => {
    if (!currentActiveList || isSaving || isAiOrganizing) return;
    const nextName = renameDraft.trim();
    if (!nextName) return;
    const updated = listsRef.current.map((l) =>
      l.id === currentActiveList.id
        ? {
            ...l,
            name: nextName,
            timestamp: Date.now(),
          }
        : l
    );
    setIsRenamingList(false);
    await saveLists(updated);
  };

  const handleAddSinglePlace = async () => {
    if (!currentActiveList || isSaving || isAiOrganizing) return;
    const name = newPlaceName.trim();
    if (!name) return;
    const normNew = normalizePlaceNameForDedup(name);
    if (currentActiveList.places.some((p) => normalizePlaceNameForDedup(p.name) === normNew || p.name.trim() === name)) {
      alert('這家餐廳已經在清單裡囉！');
      return;
    }
    const updated = listsRef.current.map((l) => {
      if (l.id !== currentActiveList.id) return l;
      const nextDeleted = l.deletedPlaces ? { ...l.deletedPlaces } : undefined;
      if (nextDeleted && normNew) delete nextDeleted[normNew];
      return {
        ...l,
        places: [...l.places, { id: crypto.randomUUID(), name }],
        deletedPlaces: nextDeleted && Object.keys(nextDeleted).length > 0 ? nextDeleted : undefined,
        timestamp: Date.now(),
      };
    });
    setNewPlaceName('');
    await saveLists(updated);
  };

  const handleRemoveSinglePlace = async (placeId: string) => {
    if (!currentActiveList || isSaving || isAiOrganizing) return;
    const nowTs = Date.now();
    const updated = listsRef.current.map((l) => {
      if (l.id !== currentActiveList.id) return l;
      const removed = l.places.find((p) => p.id === placeId);
      const normRemoved = removed ? normalizePlaceNameForDedup(removed.name) : '';
      const nextDeleted = { ...(l.deletedPlaces || {}) };
      if (normRemoved) nextDeleted[normRemoved] = nowTs;
      return {
        ...l,
        places: l.places.filter((p) => p.id !== placeId),
        deletedPlaces: Object.keys(nextDeleted).length > 0 ? nextDeleted : undefined,
        timestamp: nowTs,
      };
    });
    await saveLists(updated);
  };

  const toggleListSelection = (id: string) => {
    setSelectedListIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    setSelectedListIds(new Set(activeLists.map((l) => l.id)));
  };

  const handleDeselectAll = () => {
    setSelectedListIds(new Set());
  };

  const runSpinWithPool = (pool: CandidateItem[]) => {
    if (pool.length === 0) {
      if (excludedNames.size > 0) {
        alert('候選餐廳都已抽過或被排除了！請點「重置排除」後再抽。');
      } else {
        alert('請先勾選至少一個包含餐廳的清單！');
      }
      return;
    }

    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
    }

    setIsSpinning(true);
    setRandomResults([]);
    setShowConfetti(false);

    let step = 0;
    const tick = () => {
      const randIdx = Math.floor(Math.random() * pool.length);
      setCurrentSpinName(pool[randIdx].place.name);
      step += 1;

      if (step < EASE_OUT_DELAYS.length) {
        spinTimerRef.current = window.setTimeout(tick, EASE_OUT_DELAYS[step]);
        return;
      }

      // Pick 1, 3, or 5 unique winners (Fisher-Yates partial shuffle)
      const copy = [...pool];
      const count = Math.min(drawCount, copy.length);
      const winners: CandidateItem[] = [];
      for (let i = 0; i < count; i++) {
        const pickIdx = i + Math.floor(Math.random() * (copy.length - i));
        [copy[i], copy[pickIdx]] = [copy[pickIdx], copy[i]];
        winners.push(copy[i]);
      }

      setRandomResults(winners);
      setCurrentSpinName('');
      setIsSpinning(false);
      setShowConfetti(true);
      window.setTimeout(() => setShowConfetti(false), 1200);

      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([25, 35, 50]);
      }

      if (noRepeatMode) {
        setExcludedNames((prev) => {
          const next = new Set(prev);
          winners.forEach((w) => next.add(w.place.name.trim()));
          return next;
        });
      }

      persistHistory([
        {
          id: crypto.randomUUID(),
          timestamp: Date.now(),
          items: winners.map((w) => w.place.name),
        },
        ...drawHistory,
      ]);
    };

    spinTimerRef.current = window.setTimeout(tick, EASE_OUT_DELAYS[0]);
  };

  const spin = () => {
    runSpinWithPool(candidatePool.available);
  };

  const handleExcludeWinnersAndRespin = () => {
    if (randomResults.length === 0) {
      spin();
      return;
    }
    const newlyExcluded = new Set(excludedNames);
    randomResults.forEach((w) => newlyExcluded.add(w.place.name.trim()));
    setExcludedNames(newlyExcluded);
    const nextPool = candidatePool.available.filter(
      (item) => !newlyExcluded.has(item.place.name.trim())
    );
    runSpinWithPool(nextPool);
  };

  return (
    <div className="food-container">
      {/* Top Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.75rem' }}>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0, flexWrap: 'wrap' }}>
          <Utensils color="var(--accent-primary)" /> 吃什麼 (美食扭蛋)
          {isOfflineCache && (
            <span style={{
              fontSize: '0.72rem',
              fontWeight: 600,
              padding: '0.15rem 0.5rem',
              borderRadius: '999px',
              backgroundColor: 'rgba(148, 163, 184, 0.2)',
              color: 'var(--text-secondary)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.25rem',
            }}>
              <WifiOff size={12} /> 離線快取
            </span>
          )}
        </h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleAiOrganizeAllLists}
            disabled={isAiOrganizing || isSaving || activeLists.length === 0}
            style={{ border: '1px solid var(--accent-primary)', color: 'var(--accent-primary)' }}
            title="使用 AI 自動分類所有清單地點為四大類、國家與子分類，並清除重複"
          >
            {isAiOrganizing ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
            {isAiOrganizing ? aiOrganizeProgress || 'AI 分類中...' : 'AI 自動分類整理'}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleReloadFromCloud}
            disabled={isReloadingCloud || isSaving}
            style={{ border: '1px solid var(--border-color)' }}
            title="從 Google Drive 重載最新餐廳清單"
          >
            <RefreshCw size={15} className={isReloadingCloud ? 'animate-spin' : ''} />
            {isReloadingCloud ? '重載中...' : '重載雲端'}
          </button>
          <button className="btn btn-primary" onClick={() => setIsImportModalOpen(true)}>
            <Plus size={16} /> 新增/批量匯入
          </button>
        </div>
      </div>

      {aiOrganizeProgress && !isAiOrganizing && (
        <div style={{ marginBottom: '0.85rem', padding: '0.5rem 0.85rem', borderRadius: '8px', background: 'var(--accent-soft)', border: '1px solid var(--accent-primary)', fontSize: '0.84rem', color: 'var(--accent-primary)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
          <Sparkles size={14} />
          <span>{aiOrganizeProgress}</span>
        </div>
      )}

      {/* Top 4 Domain Tabs */}
      <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        {PLACE_DOMAINS.map((dom) => {
          const isActive = activeDomain === dom.id;
          return (
            <button
              key={dom.id}
              type="button"
              className={`btn ${isActive ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => {
                setActiveDomain(dom.id);
                setSelectedCountry('');
                setSelectedSubCategory('');
                setRandomResults([]);
              }}
              style={{
                padding: '0.42rem 0.85rem',
                fontSize: '0.85rem',
                borderRadius: '999px',
                border: isActive ? 'none' : '1px solid var(--border-color)',
              }}
            >
              <span>{dom.emoji}</span>
              <span>{dom.label}</span>
              <span style={{ opacity: 0.8, fontSize: '0.76rem' }}>({domainCounts[dom.id]})</span>
            </button>
          );
        })}
      </div>

      <div className="food-layout">
        {/* Left Panel: Collapsible Lists Management + Search + Select All */}
        <div className="food-sidebar">
          <div
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}
            onClick={() => setIsSidebarOpen((prev) => !prev)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', minWidth: 0 }}>
              {isSidebarOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              <h3 style={{ margin: 0, fontSize: '1.02rem', whiteSpace: 'nowrap' }}>我的清單 ({activeLists.length})</h3>
              {!isSidebarOpen && (
                <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                  已選 {selectedListIds.size} 份・{candidatePool.available.length} 家
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: '0.25rem' }} onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '0.2rem 0.45rem', fontSize: '0.73rem', border: '1px solid var(--border-color)' }}
                onClick={handleSelectAll}
                disabled={activeLists.length === 0}
              >
                全選
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '0.2rem 0.45rem', fontSize: '0.73rem', border: '1px solid var(--border-color)' }}
                onClick={handleDeselectAll}
                disabled={selectedListIds.size === 0}
              >
                全不選
              </button>
            </div>
          </div>

          {isSidebarOpen && (
            <>
              <div style={{ position: 'relative' }}>
                <Search
                  size={14}
                  color="var(--text-secondary)"
                  style={{ position: 'absolute', left: '0.6rem', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
                />
                <input
                  type="text"
                  className="input-field"
                  placeholder="搜尋清單或餐廳..."
                  value={listSearchQuery}
                  onChange={(e) => setListSearchQuery(e.target.value)}
                  style={{ padding: '0.42rem 1.8rem 0.42rem 1.9rem', fontSize: '0.82rem' }}
                />
                {listSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setListSearchQuery('')}
                    style={{
                      position: 'absolute',
                      right: '0.45rem',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-secondary)',
                      cursor: 'pointer',
                      padding: 0,
                      display: 'inline-flex',
                    }}
                    aria-label="清除搜尋"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>
                  已選 <strong>{selectedListIds.size}</strong>/{activeLists.length} 份・共{' '}
                  <strong style={{ color: 'var(--accent-primary)' }}>{candidatePool.available.length}</strong> 家候選
                </span>
                {excludedNames.size > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: '0.1rem 0.35rem', fontSize: '0.7rem', color: 'var(--warning)' }}
                    onClick={() => setExcludedNames(new Set())}
                  >
                    <RotateCcw size={11} /> 重置排除({excludedNames.size})
                  </button>
                )}
              </div>

              <div className="food-sidebar-list" style={{ overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                {isLoading ? (
                  <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}><Loader2 className="animate-spin" /></div>
                ) : filteredSidebarLists.length === 0 ? (
                  <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '2rem', fontSize: '0.85rem' }}>
                    {activeLists.length === 0 ? '尚未建立清單' : '找不到符合關鍵字的清單'}
                  </div>
                ) : (
                  filteredSidebarLists.map((list) => (
                    <div
                      key={list.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        padding: '0.65rem 0.7rem',
                        background: activeListId === list.id ? 'var(--bg-dark)' : 'transparent',
                        borderRadius: '8px',
                        cursor: 'pointer',
                        border: '1px solid',
                        borderColor: activeListId === list.id ? 'var(--accent-primary)' : 'transparent',
                      }}
                      onClick={() => setActiveListId(list.id)}
                    >
                      <input
                        type="checkbox"
                        checked={selectedListIds.has(list.id)}
                        onChange={() => toggleListSelection(list.id)}
                        onClick={(e) => e.stopPropagation()}
                        style={{ cursor: 'pointer', width: '17px', height: '17px', flexShrink: 0 }}
                      />
                      <div style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.9rem' }}>
                        {list.name} <span style={{ color: 'var(--text-secondary)', fontSize: '0.78rem' }}>({list.places.length})</span>
                      </div>
                      <button
                        className="btn btn-ghost"
                        style={{ padding: '0.25rem' }}
                        disabled={isSaving}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteList(list.id);
                        }}
                        title="刪除此清單"
                      >
                        <Trash2 size={14} color="var(--text-secondary)" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        {/* Right Panel: Randomizer, Active List Editor & History */}
        <div className="food-main" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '1.25rem', overflowY: 'auto', minWidth: 0 }}>
          {/* Randomizer Section */}
          <div style={{ background: 'var(--bg-card)', padding: '1.25rem', borderRadius: '12px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.9rem', textAlign: 'center' }}>
            {/* Collapsible Quick Chips Bar */}
            {activeLists.length > 0 && (
              <div style={{ width: '100%', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-sm)', background: 'var(--bg-subtle)' }}>
                <button
                  type="button"
                  onClick={() => setIsChipsExpanded((prev) => !prev)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0.45rem 0.75rem',
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-primary)',
                    cursor: 'pointer',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                  }}
                >
                  <span>
                    快速切換清單（已選 {selectedListIds.size}/{activeLists.length} 份・共 {candidatePool.available.length} 家）
                  </span>
                  {isChipsExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>
                {isChipsExpanded && (
                  <div style={{ padding: '0.5rem 0.65rem 0.65rem', borderTop: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.35rem' }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '0.18rem 0.45rem', fontSize: '0.72rem', border: '1px solid var(--border-color)' }}
                        onClick={handleSelectAll}
                      >
                        全選
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '0.18rem 0.45rem', fontSize: '0.72rem', border: '1px solid var(--border-color)' }}
                        onClick={handleDeselectAll}
                      >
                        全不選
                      </button>
                    </div>
                    <div className="food-quick-chips" style={{ maxHeight: '180px', overflowY: 'auto' }}>
                      {activeLists.map((list) => {
                        const selected = selectedListIds.has(list.id);
                        return (
                          <button
                            key={`chip-${list.id}`}
                            type="button"
                            className={`btn ${selected ? 'btn-primary' : 'btn-ghost'}`}
                            onClick={() => toggleListSelection(list.id)}
                            style={{
                              padding: '0.25rem 0.65rem',
                              fontSize: '0.76rem',
                              borderRadius: '999px',
                              border: selected ? 'none' : '1px solid var(--border-color)',
                            }}
                          >
                            {selected ? '✓ ' : ''}
                            {list.name} ({list.places.length})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 2D Filter Bar: Country x SubCategory */}
            {domainSelectedPool.length > 0 && (
              <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '0.45rem', textAlign: 'left', padding: '0.55rem 0.75rem', borderRadius: 'var(--radius-sm)', background: 'var(--bg-subtle)', border: '1px solid var(--border-color)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', fontWeight: 600, minWidth: '52px' }}>國家地區：</span>
                  <button
                    type="button"
                    className={`btn ${!selectedCountry ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ padding: '0.16rem 0.5rem', fontSize: '0.73rem', borderRadius: '999px', border: !selectedCountry ? 'none' : '1px solid var(--border-color)' }}
                    onClick={() => {
                      setSelectedCountry('');
                      setSelectedSubCategory('');
                    }}
                  >
                    全部
                  </button>
                  {availableCountries.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      className={`btn ${selectedCountry === c.name ? 'btn-primary' : 'btn-ghost'}`}
                      style={{ padding: '0.16rem 0.5rem', fontSize: '0.73rem', borderRadius: '999px', border: selectedCountry === c.name ? 'none' : '1px solid var(--border-color)' }}
                      onClick={() => {
                        setSelectedCountry((prev) => (prev === c.name ? '' : c.name));
                        setSelectedSubCategory('');
                      }}
                    >
                      {c.name} ({c.count})
                    </button>
                  ))}
                </div>
                {availableSubCategories.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', fontWeight: 600, minWidth: '52px' }}>細項分類：</span>
                    <button
                      type="button"
                      className={`btn ${!selectedSubCategory ? 'btn-primary' : 'btn-ghost'}`}
                      style={{ padding: '0.16rem 0.5rem', fontSize: '0.73rem', borderRadius: '999px', border: !selectedSubCategory ? 'none' : '1px solid var(--border-color)' }}
                      onClick={() => setSelectedSubCategory('')}
                    >
                      全部
                    </button>
                    {availableSubCategories.map((sub) => (
                      <button
                        key={sub.name}
                        type="button"
                        className={`btn ${selectedSubCategory === sub.name ? 'btn-primary' : 'btn-ghost'}`}
                        style={{ padding: '0.16rem 0.5rem', fontSize: '0.73rem', borderRadius: '999px', border: selectedSubCategory === sub.name ? 'none' : '1px solid var(--border-color)' }}
                        onClick={() => setSelectedSubCategory((prev) => (prev === sub.name ? '' : sub.name))}
                      >
                        {sub.name} ({sub.count})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Draw Controls: 1/3/5 + No Repeat */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'center' }}>
              <div style={{ display: 'inline-flex', background: 'var(--bg-subtle)', padding: '0.2rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-color)', gap: '0.2rem' }}>
                {([1, 3, 5] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    className={`btn ${drawCount === cnt ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ padding: '0.25rem 0.6rem', fontSize: '0.78rem' }}
                    onClick={() => setDrawCount(cnt)}
                  >
                    抽 {cnt} 家
                  </button>
                ))}
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', color: 'var(--text-secondary)', cursor: 'pointer', padding: '0.25rem 0.5rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-color)' }}>
                <input
                  type="checkbox"
                  checked={noRepeatMode}
                  onChange={(e) => setNoRepeatMode(e.target.checked)}
                />
                不重複抽選
              </label>
            </div>

            {/* Gachapon Stage */}
            <div className="gacha-stage">
              {showConfetti &&
                CONFETTI_SPECS.map((c, idx) => (
                  <span
                    key={idx}
                    className="gacha-confetti"
                    style={
                      {
                        backgroundColor: c.color,
                        animationDelay: c.delay,
                        '--tx': c.tx,
                        '--ty': c.ty,
                      } as React.CSSProperties
                    }
                  />
                ))}

              <div className={`gacha-capsule ${isSpinning ? 'is-spinning' : ''}`} />

              {isSpinning ? (
                <div key={currentSpinName} className="gacha-slot-window">
                  {currentSpinName || '轉動扭蛋中...'}
                </div>
              ) : randomResults.length > 0 ? (
                <div
                  className="gacha-result-card"
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '0.75rem',
                    justifyContent: 'center',
                    width: '100%',
                  }}
                >
                  {randomResults.map((res, idx) => (
                    <div
                      key={`${res.place.id}-${idx}`}
                      style={{
                        background: 'var(--bg-subtle)',
                        border: '1px solid var(--accent-primary)',
                        borderRadius: '12px',
                        padding: randomResults.length === 1 ? '1rem 1.75rem' : '0.85rem 1.1rem',
                        minWidth: randomResults.length === 1 ? '260px' : '185px',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '0.45rem',
                      }}
                    >
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                        來自：{res.listName}
                      </span>
                      <div
                        style={{
                          fontSize: randomResults.length === 1 ? '2.1rem' : '1.25rem',
                          fontWeight: 800,
                          color: 'var(--accent-primary)',
                          lineHeight: 1.25,
                        }}
                      >
                        {res.place.name}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.15rem' }}>
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(res.place.name)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-ghost"
                          style={{ padding: '0.25rem 0.55rem', fontSize: '0.8rem', color: 'var(--accent-primary)', border: '1px solid var(--border-color)' }}
                        >
                          <MapPin size={14} /> 地圖
                        </a>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ padding: '0.25rem 0.5rem', fontSize: '0.76rem', color: 'var(--text-secondary)' }}
                          onClick={() =>
                            setExcludedNames((prev) => new Set(prev).add(res.place.name.trim()))
                          }
                          title="將此家暫時排除出抽籤池"
                        >
                          <Ban size={13} /> 排除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: '1.15rem', color: 'var(--text-secondary)', opacity: 0.75 }}>
                  目前共 {candidatePool.available.length} 家候選餐廳，按下扭蛋開始抽選！
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                className="btn btn-primary"
                style={{ padding: '0.85rem 2.2rem', fontSize: '1.1rem', borderRadius: '30px', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
                onClick={spin}
                disabled={isSpinning || candidatePool.available.length === 0}
              >
                <Shuffle size={20} /> {randomResults.length > 0 ? '再抽一次' : '扭出美食！'}
              </button>
              {randomResults.length > 0 && !isSpinning && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.85rem 1.25rem', fontSize: '0.95rem', borderRadius: '30px', border: '1px solid var(--border-color)' }}
                  onClick={handleExcludeWinnersAndRespin}
                >
                  <Ban size={16} /> 不想吃，排除再抽
                </button>
              )}
            </div>
          </div>

          {/* Active List View & Inline Editor */}
          {currentActiveList && (
            <div style={{ background: 'var(--bg-card)', padding: '1.25rem', borderRadius: '12px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                {isRenamingList ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flex: 1, minWidth: '200px' }}>
                    <input
                      type="text"
                      className="input-field"
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveRenameList();
                        if (e.key === 'Escape') setIsRenamingList(false);
                      }}
                      style={{ padding: '0.35rem 0.6rem', fontSize: '0.95rem' }}
                      autoFocus
                    />
                    <button type="button" className="btn btn-primary" style={{ padding: '0.35rem 0.6rem' }} onClick={handleSaveRenameList} disabled={isSaving}>
                      <Check size={15} />
                    </button>
                    <button type="button" className="btn btn-ghost" style={{ padding: '0.35rem' }} onClick={() => setIsRenamingList(false)}>
                      <X size={15} />
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <h3 style={{ margin: 0 }}>{currentActiveList.name} ({currentActiveList.places.length})</h3>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: '0.25rem' }}
                      title="重新命名清單"
                      onClick={() => {
                        setRenameDraft(currentActiveList.name);
                        setIsRenamingList(true);
                      }}
                    >
                      <Pencil size={14} color="var(--text-secondary)" />
                    </button>
                  </div>
                )}

                {currentActiveList.places.length > 0 && (
                  <div style={{ position: 'relative', minWidth: '180px' }}>
                    <Search
                      size={13}
                      color="var(--text-secondary)"
                      style={{ position: 'absolute', left: '0.55rem', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
                    />
                    <input
                      type="text"
                      className="input-field"
                      placeholder="篩選此清單..."
                      value={placeSearchQuery}
                      onChange={(e) => setPlaceSearchQuery(e.target.value)}
                      style={{ padding: '0.32rem 0.55rem 0.32rem 1.7rem', fontSize: '0.8rem' }}
                    />
                  </div>
                )}
              </div>

              {/* Quick Add Single Place */}
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  type="text"
                  className="input-field"
                  placeholder="＋ 新增一家餐廳後按 Enter..."
                  value={newPlaceName}
                  onChange={(e) => setNewPlaceName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSinglePlace();
                    }
                  }}
                  style={{ padding: '0.42rem 0.7rem', fontSize: '0.85rem' }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ padding: '0.42rem 0.85rem', whiteSpace: 'nowrap' }}
                  disabled={!newPlaceName.trim() || isSaving}
                  onClick={handleAddSinglePlace}
                >
                  <Plus size={15} /> 新增
                </button>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                {filteredActivePlaces.length === 0 ? (
                  <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                    {currentActiveList.places.length === 0 ? '目前清單沒有餐廳' : '找不到符合關鍵字的餐廳'}
                  </span>
                ) : (
                  filteredActivePlaces.map((place) => (
                    <div
                      key={place.id}
                      style={{
                        background: 'var(--bg-dark)',
                        padding: '0.38rem 0.75rem',
                        borderRadius: '20px',
                        fontSize: '0.86rem',
                        border: '1px solid var(--border-color)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem',
                      }}
                    >
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.name)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: 'var(--text-primary)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                        title="在 Google Maps 查看"
                      >
                        <MapPin size={12} color="var(--accent-primary)" />
                        <span>{place.name}</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => handleRemoveSinglePlace(place.id)}
                        disabled={isSaving || isAiOrganizing}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--text-secondary)',
                          cursor: 'pointer',
                          padding: '4px 6px',
                          marginLeft: '4px',
                          display: 'inline-flex',
                          alignItems: 'center',
                        }}
                        aria-label={`刪除 ${place.name}`}
                        title="從清單移除"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Recent Draw History */}
          {drawHistory.length > 0 && (
            <div style={{ background: 'var(--bg-card)', padding: '1rem 1.25rem', borderRadius: '12px', border: '1px solid var(--border-color)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.92rem' }}>
                  <History size={15} color="var(--accent-primary)" /> 最近抽選紀錄
                </h4>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.18rem 0.45rem', fontSize: '0.74rem', color: 'var(--text-secondary)' }}
                  onClick={() => persistHistory([])}
                >
                  清空紀錄
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                {drawHistory.map((h) => (
                  <div
                    key={h.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.5rem',
                      fontSize: '0.82rem',
                      padding: '0.35rem 0.55rem',
                      borderRadius: '6px',
                      background: 'var(--bg-subtle)',
                    }}
                  >
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                      {h.items.map((name, idx) => (
                        <a
                          key={`${h.id}-${idx}`}
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ color: 'var(--text-primary)', textDecoration: 'underline', fontWeight: 500 }}
                        >
                          {name}
                        </a>
                      ))}
                    </div>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', flexShrink: 0 }}>
                      {new Date(h.timestamp).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Import Modal */}
      {isImportModalOpen && (
        <div className="modal-overlay" onClick={closeImportModal}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '620px', width: '92%' }}>
            <h2>新增 / 批量匯入餐廳清單</h2>

            {/* Premium Guide UI */}
            <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '16px', padding: '1rem', marginBottom: '1.5rem', color: 'var(--text-primary)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}>
                <div style={{ background: 'var(--accent-soft)', padding: '0.75rem', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <MapIcon size={24} color="var(--accent-primary)" />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 'bold', fontSize: '1.1rem', marginBottom: '0.2rem' }}>Google 地圖儲存清單</div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>匯入 Google Takeout 匯出的地圖清單 CSV 檔案</div>
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '0.5rem' }}>
                <button
                  onClick={() => setIsGuideOpen(!isGuideOpen)}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'transparent', border: 'none', padding: '0.5rem 0', cursor: 'pointer', color: 'var(--text-primary)', fontWeight: '500', fontSize: '0.95rem' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <HelpCircle size={18} /> 如何取得 Google 地圖清單？
                  </div>
                  {isGuideOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                </button>

                {isGuideOpen && (
                  <div style={{ padding: '0.5rem 0.5rem 0.5rem 1.8rem', fontSize: '0.9rem', lineHeight: '1.6', color: 'var(--text-secondary)' }}>
                    <ol style={{ margin: 0, padding: 0, paddingLeft: '1rem' }}>
                      <li style={{ marginBottom: '0.5rem' }}>前往 Google Takeout (<a href="https://takeout.google.com/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-primary)', textDecoration: 'underline' }}>takeout.google.com</a>)</li>
                      <li style={{ marginBottom: '0.5rem' }}>點擊「取消全選」</li>
                      <li style={{ marginBottom: '0.5rem' }}>往下捲動，只勾選「<b>已儲存</b>」(在 Google 搜尋和地圖中已儲存連結的集合)</li>
                      <li style={{ marginBottom: '0.5rem' }}>點開「多種格式」按鈕，確認匯出格式已選擇為 <b>CSV</b></li>
                      <li style={{ marginBottom: '0.5rem' }}>滑到最底點擊「下一步」，選擇儲存方式並匯出</li>
                      <li style={{ marginBottom: '0.5rem' }}>收到信件下載並解壓縮後，找到 .csv 檔案</li>
                      <li>在此頁面點擊下方按鈕選擇該 CSV 檔案匯入</li>
                    </ol>
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
              <button className="btn btn-ghost" onClick={() => fileInputRef.current?.click()} style={{ flex: 1, minWidth: '200px', display: 'flex', justifyContent: 'center', gap: '0.5rem', border: '1px solid var(--border-color)' }}>
                <Upload size={18} /> 批量上傳檔案 (可多選 JSON/CSV/TXT)
              </button>
              <input type="file" accept=".csv,.json,.txt" multiple ref={fileInputRef} style={{ display: 'none' }} onChange={handleFileUpload} />

              <button className="btn btn-ghost" onClick={handleImportFromUrl} style={{ flex: 1, minWidth: '160px', display: 'flex', justifyContent: 'center', gap: '0.5rem', border: '1px solid var(--border-color)' }}>
                <LinkIcon size={18} /> 貼上分享連結
              </button>
            </div>

            {batchPendingLists.length > 0 ? (
              <div style={{ marginBottom: '1.25rem', padding: '1rem', borderRadius: '10px', border: '1px solid var(--accent-primary)', background: 'var(--accent-soft)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                  <strong>
                    已解析 {batchPendingLists.length} 個清單，共{' '}
                    {batchPendingLists.reduce((acc, item) => acc + item.places.length, 0)} 家餐廳
                  </strong>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: '0.2rem 0.5rem', fontSize: '0.76rem' }}
                    onClick={() => setBatchPendingLists([])}
                  >
                    清除改回單筆
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', maxHeight: '220px', overflowY: 'auto' }}>
                  {batchPendingLists.map((item, idx) => (
                    <div
                      key={`${item.name}-${idx}`}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '0.4rem 0.6rem',
                        borderRadius: '6px',
                        background: 'var(--bg-card)',
                        border: '1px solid var(--border-color)',
                        fontSize: '0.84rem',
                      }}
                    >
                      <span>{item.name}</span>
                      <span style={{ color: 'var(--text-secondary)' }}>{item.places.length} 家</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {activeLists.length > 0 && (
                  <div style={{ marginBottom: '1rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.4rem', color: 'var(--text-secondary)' }}>匯入方式</label>
                    <select
                      className="input-field"
                      value={importTargetListId}
                      onChange={(e) => setImportTargetListId(e.target.value)}
                      style={{ padding: '0.6rem 0.75rem' }}
                    >
                      <option value="">建立新清單（支援用 # 清單名 一次建多個）</option>
                      {activeLists.map((l) => (
                        <option key={l.id} value={l.id}>
                          批量追加到現有清單：{l.name}（目前 {l.places.length} 家）
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {!importTargetListId && (
                  <div style={{ marginBottom: '1rem' }}>
                    <label style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-secondary)' }}>清單名稱</label>
                    <input
                      type="text"
                      value={importName}
                      onChange={(e) => setImportName(e.target.value)}
                      style={{ width: '100%', padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', color: 'var(--text-primary)' }}
                    />
                  </div>
                )}

                <div style={{ marginBottom: '1.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <label style={{ color: 'var(--text-secondary)' }}>餐廳名單</label>
                    <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                      可用換行、頓號或逗號分隔；也可用 <code># 清單名</code> 一次建多個清單
                    </span>
                  </div>
                  <textarea
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    rows={9}
                    placeholder={'在此貼上多筆餐廳名稱（支援換行、逗號、頓號）...\n\n或一次建立多個清單：\n# 午餐\n牛肉麵\n義大利麵\n# 晚餐\n火鍋、燒肉'}
                    style={{ width: '100%', padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', color: 'var(--text-primary)', resize: 'vertical' }}
                  />
                </div>
              </>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginBottom: '1rem', padding: '0.65rem 0.85rem', borderRadius: '8px', background: 'var(--bg-subtle)', border: '1px solid var(--border-color)', fontSize: '0.82rem' }}>
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={importDedupEnabled}
                    onChange={(e) => setImportDedupEnabled(e.target.checked)}
                  />
                  自動過濾重複地點（跨現有清單去重）
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={importAutoClassify}
                    onChange={(e) => setImportAutoClassify(e.target.checked)}
                  />
                  匯入時自動 AI 分類（大類 / 國家 / 子分類）
                </label>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                <span style={{ color: 'var(--text-secondary)', fontSize: '0.76rem' }}>排除關鍵字：</span>
                <input
                  type="text"
                  className="input-field"
                  value={importIgnoreKeywords}
                  onChange={(e) => setImportIgnoreKeywords(e.target.value)}
                  placeholder="例：7-11, 全家, 停車場"
                  style={{ flex: 1, minWidth: '180px', padding: '0.28rem 0.5rem', fontSize: '0.78rem' }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem' }}>
              <button className="btn btn-ghost" onClick={closeImportModal}>取消</button>
              <button
                className="btn btn-primary"
                onClick={handleCreateList}
                disabled={isSaving || (batchPendingLists.length === 0 && !importText.trim())}
              >
                {isSaving
                  ? '儲存中...'
                  : batchPendingLists.length > 0
                  ? `一次批量匯入 ${batchPendingLists.length} 個清單`
                  : importTargetListId
                  ? '批量追加到清單'
                  : '儲存清單'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
