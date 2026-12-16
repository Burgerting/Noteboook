import { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../store/AuthContext';
import { syncFoodLists, loadCachedFoodLists } from '../../lib/foodSync';
import type { FoodList, FoodPlace } from '../../lib/foodSync';
import { MapPin, Utensils, Shuffle, Plus, Upload, Link as LinkIcon, Loader2, Trash2, Map, ChevronDown, ChevronUp, HelpCircle, WifiOff } from 'lucide-react';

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
  const [isLoading, setIsLoading] = useState(false);
  const [isOfflineCache, setIsOfflineCache] = useState(false);
  const [activeListId, setActiveListId] = useState<string | null>(null);

  const [selectedListIds, setSelectedListIds] = useState<Set<string>>(new Set());
  
  // Randomizer state
  const [isSpinning, setIsSpinning] = useState(false);
  const [randomResult, setRandomResult] = useState<FoodPlace | null>(null);
  const [currentSpinName, setCurrentSpinName] = useState<string>('');

  // Import state
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importName, setImportName] = useState('新餐廳清單');
  const [importTargetListId, setImportTargetListId] = useState('');
  const [batchPendingLists, setBatchPendingLists] = useState<Array<{ name: string; places: string[] }>>([]);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!token || !folderId) return;

    const cached = loadCachedFoodLists(folderId);
    if (cached.length > 0) {
      setLists(cached);
      setActiveListId(cached[0].id);
      setSelectedListIds(new Set(cached.map(f => f.id)));
      setIsLoading(false);
    } else {
      setIsLoading(true);
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOfflineCache(true);
      setIsLoading(false);
      return;
    }

    syncFoodLists(token, folderId, [])
      .then(fetched => {
        setIsOfflineCache(false);
        setLists(fetched);
        if (fetched.length > 0) {
          setActiveListId(fetched[0].id);
          setSelectedListIds(new Set(fetched.map(f => f.id)));
        }
      })
      .catch(err => {
        console.warn('syncFoodLists failed, keeping cached lists:', err);
        if (cached.length > 0) {
          setIsOfflineCache(true);
        }
      })
      .finally(() => setIsLoading(false));
  }, [token, folderId]);

  const activeLists = lists.filter(l => !l.isDeleted);

  const saveLists = async (newLists: FoodList[]) => {
    setLists(newLists);
    if (token && folderId) {
      await syncFoodLists(token, folderId, newLists);
    }
  };

  const closeImportModal = () => {
    setIsImportModalOpen(false);
    setImportText('');
    setImportName('新餐廳清單');
    setImportTargetListId('');
    setBatchPendingLists([]);
  };

  const handleBatchImportPendingLists = async () => {
    if (batchPendingLists.length === 0) return;
    const now = Date.now();
    const created: FoodList[] = batchPendingLists.map((item, idx) => ({
      id: crypto.randomUUID(),
      name: item.name || `匯入清單 ${idx + 1}`,
      places: item.places.map((name) => ({ id: crypto.randomUUID(), name })),
      timestamp: now + idx,
    }));
    await saveLists([...created, ...lists]);
    setSelectedListIds((prev) => {
      const next = new Set(prev);
      created.forEach((c) => next.add(c.id));
      return next;
    });
    setActiveListId(created[0].id);
    closeImportModal();
  };

  const handleCreateList = async () => {
    if (batchPendingLists.length > 0) {
      await handleBatchImportPendingLists();
      return;
    }

    // Multi-list text batch mode when using "# 清單名" or "【清單名】" sections
    if (!importTargetListId) {
      const multiSections = parseMultiListSections(importText);
      if (multiSections) {
        const now = Date.now();
        const created: FoodList[] = multiSections.map((sec, idx) => ({
          id: crypto.randomUUID(),
          name: sec.name,
          places: sec.places.map((name) => ({ id: crypto.randomUUID(), name })),
          timestamp: now + idx,
        }));
        await saveLists([...created, ...lists]);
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
      const target = lists.find((l) => l.id === importTargetListId && !l.isDeleted);
      if (target) {
        const existingNames = new Set(target.places.map((p) => p.name.trim()));
        const addedPlaces: FoodPlace[] = parsedNames
          .filter((name) => !existingNames.has(name))
          .map((name) => ({ id: crypto.randomUUID(), name }));

        if (addedPlaces.length === 0) {
          alert('這批餐廳都已經在該清單中囉！');
          return;
        }

        const updatedLists = lists.map((l) =>
          l.id === target.id
            ? { ...l, places: [...l.places, ...addedPlaces], timestamp: Date.now() }
            : l
        );
        await saveLists(updatedLists);
        setSelectedListIds((prev) => new Set(prev).add(target.id));
        setActiveListId(target.id);
        closeImportModal();
        return;
      }
    }

    const places: FoodPlace[] = parsedNames.map((name) => ({ id: crypto.randomUUID(), name }));
    const newList: FoodList = {
      id: crypto.randomUUID(),
      name: importName || '新餐廳清單',
      places,
      timestamp: Date.now()
    };

    await saveLists([newList, ...lists]);
    setSelectedListIds(prev => new Set(prev).add(newList.id));
    setActiveListId(newList.id);
    closeImportModal();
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
      
      // Heuristic extraction for Google Maps List HTML
      const places = new Set<string>();
      
      // Method 1: Look for og:description which sometimes lists places
      const descMatch = html.match(/<meta property="og:description" content="([^"]+)"/);
      if (descMatch && descMatch[1]) {
        const desc = descMatch[1];
        if (desc.includes('·')) {
          desc.split('·').forEach((p: string) => places.add(p.trim()));
        }
      }

      // Method 2: Look for title elements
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
    } catch (e) {
      setImportText('解析失敗，可能是網路阻擋或連結無效。建議手動貼上或使用 CSV 匯入。');
    }
  };

  const handleDeleteList = async (id: string) => {
    if (!confirm('確定要刪除這個清單嗎？')) return;
    const newLists = lists.map(l => l.id === id ? { ...l, isDeleted: true, timestamp: Date.now() } : l);
    await saveLists(newLists);
    if (activeListId === id) {
      setActiveListId(activeLists.find(l => l.id !== id)?.id || null);
    }
  };

  const toggleListSelection = (id: string) => {
    const next = new Set(selectedListIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedListIds(next);
  };

  const spin = () => {
    // Gather all places from selected lists
    const candidatePlaces: FoodPlace[] = [];
    activeLists.forEach(list => {
      if (selectedListIds.has(list.id)) {
        candidatePlaces.push(...list.places);
      }
    });

    if (candidatePlaces.length === 0) {
      alert('請先勾選至少一個包含餐廳的清單！');
      return;
    }

    setIsSpinning(true);
    setRandomResult(null);
    
    // Animation effect
    let spins = 0;
    const maxSpins = 20;
    const interval = setInterval(() => {
      const randomIndex = Math.floor(Math.random() * candidatePlaces.length);
      setCurrentSpinName(candidatePlaces[randomIndex].name);
      spins++;
      
      if (spins >= maxSpins) {
        clearInterval(interval);
        const finalWinner = candidatePlaces[Math.floor(Math.random() * candidatePlaces.length)];
        setRandomResult(finalWinner);
        setCurrentSpinName('');
        setIsSpinning(false);
      }
    }, 100); // 100ms per spin step
  };

  return (
    <div className="food-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '0.75rem' }}>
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
        <button className="btn btn-primary" onClick={() => setIsImportModalOpen(true)}>
          <Plus size={16} /> 新增/匯入清單
        </button>
      </div>

      <div className="food-layout">
        {/* Left Panel: Lists Management */}
        <div className="food-sidebar">
          <h3 style={{ margin: 0 }}>我的清單</h3>
          
          <div style={{ overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {isLoading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}><Loader2 className="animate-spin" /></div>
            ) : activeLists.length === 0 ? (
              <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '2rem' }}>
                尚未建立清單
              </div>
            ) : (
              activeLists.map(list => (
                <div 
                  key={list.id} 
                  style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    gap: '0.5rem', 
                    padding: '0.75rem', 
                    background: activeListId === list.id ? 'var(--bg-dark)' : 'transparent',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    border: '1px solid',
                    borderColor: activeListId === list.id ? 'var(--accent-primary)' : 'transparent'
                  }}
                  onClick={() => setActiveListId(list.id)}
                >
                  <input 
                    type="checkbox" 
                    checked={selectedListIds.has(list.id)}
                    onChange={() => toggleListSelection(list.id)}
                    onClick={e => e.stopPropagation()}
                    style={{ cursor: 'pointer', width: '18px', height: '18px' }}
                  />
                  <div style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {list.name} <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>({list.places.length})</span>
                  </div>
                  <button 
                    className="btn btn-ghost" 
                    style={{ padding: '0.25rem' }} 
                    onClick={(e) => { e.stopPropagation(); handleDeleteList(list.id); }}
                  >
                    <Trash2 size={14} color="var(--text-secondary)" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right Panel: Randomizer & List View */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '2rem', overflowY: 'auto' }}>
          {/* Randomizer Section */}
          <div style={{ background: 'var(--bg-card)', padding: '2rem', borderRadius: '12px', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '300px', textAlign: 'center' }}>
            <h3 style={{ margin: '0 0 2rem 0', color: 'var(--text-secondary)' }}>從已勾選的清單中隨機抽選一家餐廳</h3>
            
            {isSpinning ? (
              <div style={{ fontSize: '2.5rem', fontWeight: 'bold', color: 'var(--accent-primary)', marginBottom: '2rem', animation: 'pulse 0.5s infinite alternate' }}>
                {currentSpinName || '思考中...'}
              </div>
            ) : randomResult ? (
              <div style={{ animation: 'popIn 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275)' }}>
                <div style={{ fontSize: '3rem', fontWeight: 'bold', color: 'var(--accent-primary)', marginBottom: '1rem' }}>
                  {randomResult.name}
                </div>
                <a 
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(randomResult.name)}`}
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="btn btn-ghost"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', fontSize: '1.1rem', color: 'var(--accent-primary)' }}
                >
                  <MapPin size={20} /> 在 Google Maps 查看
                </a>
              </div>
            ) : (
              <div style={{ fontSize: '2rem', color: 'var(--text-secondary)', marginBottom: '2rem', opacity: 0.5 }}>
                ?
              </div>
            )}

            <button 
              className="btn btn-primary" 
              style={{ padding: '1rem 3rem', fontSize: '1.2rem', borderRadius: '30px', display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: randomResult ? '2rem' : 0 }}
              onClick={spin}
              disabled={isSpinning || selectedListIds.size === 0}
            >
              <Shuffle size={24} /> {randomResult ? '再抽一次' : '開始抽籤'}
            </button>
          </div>

          {/* Active List View */}
          {activeListId && (
            <div style={{ background: 'var(--bg-card)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--border-color)' }}>
              <h3 style={{ margin: '0 0 1rem 0' }}>{activeLists.find(l => l.id === activeListId)?.name} 餐廳列表</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                {activeLists.find(l => l.id === activeListId)?.places.map(place => (
                  <div key={place.id} style={{ background: 'var(--bg-dark)', padding: '0.5rem 1rem', borderRadius: '20px', fontSize: '0.9rem', border: '1px solid var(--border-color)' }}>
                    {place.name}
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
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '620px', width: '92%' }}>
            <h2>新增 / 批量匯入餐廳清單</h2>
            
            {/* Premium Guide UI */}
            <div style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '16px', padding: '1rem', marginBottom: '1.5rem', color: 'var(--text-primary)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}>
                <div style={{ background: 'var(--accent-soft)', padding: '0.75rem', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Map size={24} color="var(--accent-primary)" />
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
                      onChange={e => setImportName(e.target.value)} 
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
                    onChange={e => setImportText(e.target.value)} 
                    rows={9}
                    placeholder={'在此貼上多筆餐廳名稱（支援換行、逗號、頓號）...\n\n或一次建立多個清單：\n# 午餐\n牛肉麵\n義大利麵\n# 晚餐\n火鍋、燒肉'}
                    style={{ width: '100%', padding: '0.75rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--bg-input)', color: 'var(--text-primary)', resize: 'vertical' }}
                  />
                </div>
              </>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem' }}>
              <button className="btn btn-ghost" onClick={closeImportModal}>取消</button>
              <button
                className="btn btn-primary"
                onClick={handleCreateList}
                disabled={batchPendingLists.length === 0 && !importText.trim()}
              >
                {batchPendingLists.length > 0
                  ? `一次批量匯入 ${batchPendingLists.length} 個清單`
                  : importTargetListId
                  ? '批量追加到清單'
                  : '儲存清單'}
              </button>
            </div>
          </div>
        </div>
      )}
      <style>{`
        @keyframes popIn {
          0% { transform: scale(0.8); opacity: 0; }
          100% { transform: scale(1); opacity: 1; }
        }
      `}</style>
    </div>
  );
}
