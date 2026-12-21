import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '../../store/AuthContext';
import {
  loadPictureTrips,
  savePictureTrips,
  summarizePictureTrip,
  mergeImportedTrips,
} from '../../lib/pictureTripSync';
import type { PictureTrip } from '../../lib/pictureTripSync';
import type { Trip } from '../../lib/travelSync';
import TravelExpensesTab from './TravelExpensesTab';
import { BookOpen, DollarSign, Upload, Download, RefreshCw, Cloud, WifiOff, Loader2 } from 'lucide-react';

export default function TravelApp() {
  const { token, activeFolderId: folderId, refreshTokenSilently } = useAuth();
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const [trips, setTrips] = useState<PictureTrip[]>([]);
  const tripsRef = useRef<PictureTrip[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const [activeTripId, setActiveTripId] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'book' | 'expenses'>('book');

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const iframeReadyRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const setTripsSynced = useCallback((next: PictureTrip[]) => {
    tripsRef.current = next;
    setTrips(next);
  }, []);

  const postToIframe = useCallback((msg: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(msg, window.location.origin);
  }, []);

  const fetchFromDrive = useCallback(async (notifyIframe: boolean, hasRetried = false) => {
    const activeToken = tokenRef.current;
    if (!activeToken || !folderId) return;
    setIsSyncing(true);
    setStatusMsg('');
    try {
      const res = await loadPictureTrips(activeToken, folderId);
      setTripsSynced(res.trips);
      setIsOffline(res.offline);
      setIsLoaded(true);
      if (res.offline) {
        setStatusMsg('離線快取');
      }
      if (notifyIframe && iframeReadyRef.current) {
        postToIframe({ type: 'TRIP_REFRESH' });
      }
    } catch (err: any) {
      if (err?.message === 'UNAUTHORIZED') {
        if (!hasRetried) {
          const refreshed = await refreshTokenSilently();
          if (refreshed) {
            tokenRef.current = refreshed;
            return fetchFromDrive(notifyIframe, true);
          }
        }
        setStatusMsg('登入已逾時，請點上方橫幅續期（已保留畫面內容）');
        setIsLoaded(true);
        return;
      }
      console.error('Failed to load picture trips', err);
      setStatusMsg('同步失敗');
      setIsLoaded(true);
    } finally {
      setIsSyncing(false);
    }
  }, [folderId, refreshTokenSilently, postToIframe, setTripsSynced]);

  useEffect(() => {
    setTripsSynced([]);
    setIsLoaded(false);
    setActiveTripId(null);
    setSubTab('book');
    fetchFromDrive(false);
  }, [folderId, fetchFromDrive, setTripsSynced]);

  useEffect(() => {
    if (isLoaded && iframeReadyRef.current && folderId) {
      postToIframe({ type: 'TRIP_INIT', folderId });
    }
  }, [isLoaded, folderId, postToIframe]);

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;

      const msg = event.data || {};
      if (msg.type === 'TRIP_READY') {
        iframeReadyRef.current = true;
        if (isLoaded && folderId) {
          postToIframe({ type: 'TRIP_INIT', folderId });
        }
        return;
      }

      if (msg.type === 'TRIP_ROUTE') {
        if (msg.view === 't' && msg.id) {
          setActiveTripId(msg.id);
        } else if (msg.view === 'list') {
          setActiveTripId(null);
          setSubTab('book');
        }
        return;
      }

      if (msg.type === 'TRIP_API_REQ') {
        const { reqId, action, id, rev, trip } = msg;
        const reply = (ok: boolean, data?: unknown, status = 200, error?: string) => {
          postToIframe({ type: 'TRIP_API_RES', reqId, ok, data, status, error });
        };

        const activeToken = tokenRef.current;
        if (!activeToken || !folderId) {
          reply(false, null, 401, 'unauthorized');
          return;
        }

        const currentList = tripsRef.current;

        try {
          if (action === 'list') {
            reply(true, currentList.map(summarizePictureTrip));
            return;
          }

          if (action === 'get') {
            const found = currentList.find((t) => t.id === id);
            if (!found) {
              reply(false, null, 404, 'not_found');
            } else {
              reply(true, found);
            }
            return;
          }

          if (action === 'create') {
            if (!trip?.meta?.title?.trim()) {
              reply(false, null, 400, '請填寫行程名稱');
              return;
            }
            const newId = `t-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
            const created: PictureTrip = {
              flights: [],
              transport: [],
              hotels: [],
              days: [],
              todo: [],
              prep: [],
              pack: [],
              ...trip,
              id: newId,
              rev: 1,
              updatedAt: new Date().toISOString(),
              budget: trip.budget ?? 0,
              expenses: Array.isArray(trip.expenses) ? trip.expenses : [],
            };
            const nextList = [...currentList, created];
            setIsSyncing(true);
            await savePictureTrips(activeToken, folderId, nextList);
            setTripsSynced(nextList);
            setIsOffline(false);
            setStatusMsg('');
            reply(true, created, 201);
            return;
          }

          if (action === 'update') {
            const idx = currentList.findIndex((t) => t.id === id);
            if (idx < 0) {
              reply(false, null, 404, 'not_found');
              return;
            }
            const existing = currentList[idx];
            if (rev !== existing.rev) {
              reply(false, { current: existing }, 409, 'conflict');
              return;
            }
            if (!trip?.meta?.title?.trim()) {
              reply(false, null, 400, '請填寫行程名稱');
              return;
            }
            const updated: PictureTrip = {
              ...trip,
              id,
              rev: (existing.rev ?? 0) + 1,
              updatedAt: new Date().toISOString(),
              budget: trip.budget ?? existing.budget ?? 0,
              expenses: Array.isArray(trip.expenses) ? trip.expenses : (existing.expenses ?? []),
            };
            const nextList = currentList.map((t, i) => (i === idx ? updated : t));
            setIsSyncing(true);
            await savePictureTrips(activeToken, folderId, nextList);
            setTripsSynced(nextList);
            setIsOffline(false);
            setStatusMsg('');
            reply(true, updated);
            return;
          }

          if (action === 'remove') {
            const exists = currentList.some((t) => t.id === id);
            if (!exists) {
              reply(false, null, 404, 'not_found');
              return;
            }
            const nextList = currentList.filter((t) => t.id !== id);
            setIsSyncing(true);
            await savePictureTrips(activeToken, folderId, nextList);
            setTripsSynced(nextList);
            setIsOffline(false);
            setStatusMsg('');
            reply(true, { ok: true });
            return;
          }

          reply(false, null, 400, 'unknown_action');
        } catch (err: any) {
          if (err?.message === 'UNAUTHORIZED') {
            const refreshed = await refreshTokenSilently();
            if (refreshed) {
              tokenRef.current = refreshed;
              reply(false, null, 503, 'Token 已自動續期，請再點一次儲存');
            } else {
              reply(false, null, 401, '登入已逾時，請點上方橫幅續期後再儲存（畫面資料已保留）');
              setStatusMsg('登入已逾時，請點上方橫幅續期');
            }
          } else {
            console.error('Trip API error:', err);
            reply(false, null, 500, err?.message || '儲存失敗');
          }
        } finally {
          setIsSyncing(false);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [folderId, isLoaded, refreshTokenSilently, postToIframe, setTripsSynced]);

  const handleImportChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const activeToken = tokenRef.current;
    if (!file || !activeToken || !folderId) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const merged = mergeImportedTrips(tripsRef.current, parsed);
      setIsSyncing(true);
      await savePictureTrips(activeToken, folderId, merged);
      setTripsSynced(merged);
      setIsOffline(false);
      setStatusMsg(`已匯入並同步（共 ${merged.length} 本行程）`);
      postToIframe({ type: 'TRIP_REFRESH' });
    } catch (err: any) {
      if (err?.message === 'UNAUTHORIZED') {
        await refreshTokenSilently();
        alert('登入憑證剛逾時，請再試一次匯入或點上方續期');
        return;
      }
      alert(err?.message || '匯入失敗，請確認選擇的是有效的行程 JSON 檔');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleExport = () => {
    const data = JSON.stringify(tripsRef.current, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `syncapp_trips_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeTrip = activeTripId ? trips.find((t) => t.id === activeTripId) : undefined;

  const adaptedTrip: Trip | null = activeTrip
    ? {
        id: activeTrip.id,
        title: activeTrip.meta.title,
        startDate: activeTrip.meta.startDate || new Date().toISOString().slice(0, 10),
        endDate: activeTrip.meta.endDate || new Date().toISOString().slice(0, 10),
        budget: activeTrip.budget ?? 0,
        days: [],
        checklists: { packing: [], todo: [] },
        expenses: activeTrip.expenses ?? [],
        timestamp: Date.now(),
      }
    : null;

  const handleExpenseUpdate = async (updatedAdapted: Trip) => {
    const activeToken = tokenRef.current;
    if (!activeTrip || !activeToken || !folderId) return;
    const updatedPictureTrip: PictureTrip = {
      ...activeTrip,
      budget: updatedAdapted.budget,
      expenses: updatedAdapted.expenses,
      rev: (activeTrip.rev ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    const nextList = tripsRef.current.map((t) => (t.id === activeTrip.id ? updatedPictureTrip : t));
    setTripsSynced(nextList);
    try {
      setIsSyncing(true);
      await savePictureTrips(activeToken, folderId, nextList);
      setIsOffline(false);
      setStatusMsg('');
      if (iframeReadyRef.current) {
        postToIframe({ type: 'TRIP_REFRESH' });
      }
    } catch (err: any) {
      if (err?.message === 'UNAUTHORIZED') {
        await refreshTokenSilently();
        setStatusMsg('登入憑證剛逾時，請再試一次或點上方橫幅續期');
      } else {
        alert('記帳儲存失敗，請檢查網路連線');
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSetBudget = async () => {
    if (!activeTrip || !tokenRef.current || !folderId) return;
    const raw = prompt('設定這趟旅程的總預算（輸入 0 可清除）：', String(activeTrip.budget ?? 0));
    if (raw === null) return;
    const num = Number(raw);
    if (Number.isNaN(num) || num < 0) {
      alert('請輸入有效的數字');
      return;
    }
    await handleExpenseUpdate({
      ...adaptedTrip!,
      budget: num,
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', overflow: 'hidden' }}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={handleImportChange}
      />

      {/* Top Strip: Sub-view switch + Google Drive sync/import/export */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.5rem',
          padding: '0.5rem 1rem',
          background: 'var(--bg-secondary)',
          borderBottom: '1px solid var(--border-color)',
          fontSize: '0.85rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
          {activeTrip ? (
            <>
              <button
                className={`btn ${subTab === 'book' ? 'btn-primary' : 'btn-ghost'}`}
                style={{ padding: '0.35rem 0.75rem', fontSize: '0.85rem', gap: '0.35rem' }}
                onClick={() => setSubTab('book')}
              >
                <BookOpen size={15} /> 繪本行程
              </button>
              <button
                className={`btn ${subTab === 'expenses' ? 'btn-primary' : 'btn-ghost'}`}
                style={{ padding: '0.35rem 0.75rem', fontSize: '0.85rem', gap: '0.35rem' }}
                onClick={() => setSubTab('expenses')}
              >
                <DollarSign size={15} /> 旅遊記帳
                {(activeTrip.expenses?.length ?? 0) > 0 && ` (${activeTrip.expenses!.length})`}
              </button>
              {subTab === 'expenses' && (
                <button
                  className="btn btn-ghost"
                  style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem' }}
                  onClick={handleSetBudget}
                >
                  設定預算
                </button>
              )}
            </>
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', color: 'var(--text-secondary)' }}>
              {isSyncing ? (
                <Loader2 size={15} className="animate-spin" />
              ) : isOffline ? (
                <WifiOff size={15} />
              ) : (
                <Cloud size={15} />
              )}
              {isSyncing ? 'Google Drive 同步中…' : statusMsg || `Google Drive 已連線（${trips.length} 本行程）`}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
          <button
            className="btn btn-ghost"
            style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem', gap: '0.3rem' }}
            onClick={() => fileInputRef.current?.click()}
            disabled={isSyncing}
            title="匯入先前的行程 JSON 檔到目前 Google Drive 空間"
          >
            <Upload size={14} /> 匯入 JSON
          </button>
          <button
            className="btn btn-ghost"
            style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem', gap: '0.3rem' }}
            onClick={handleExport}
            disabled={trips.length === 0}
            title="匯出目前空間的所有行程備份 JSON"
          >
            <Download size={14} /> 匯出備份
          </button>
          <button
            className="btn btn-ghost"
            style={{ padding: '0.35rem 0.65rem', fontSize: '0.8rem', gap: '0.3rem' }}
            onClick={() => fetchFromDrive(true)}
            disabled={isSyncing}
            title="重新從 Google Drive 載入"
          >
            <RefreshCw size={14} className={isSyncing ? 'animate-spin' : ''} /> 同步
          </button>
        </div>
      </div>

      {/* Picture-book Trip Iframe (always mounted to preserve scroll/day state) */}
      <iframe
        ref={iframeRef}
        src={`${import.meta.env.BASE_URL}trip-app.html`}
        title="我們的旅行手帳"
        style={{
          flex: 1,
          width: '100%',
          height: '100%',
          border: 0,
          display: subTab === 'book' ? 'block' : 'none',
          background: '#FFFCF6',
        }}
      />

      {/* Travel Expenses Sub-tab */}
      {subTab === 'expenses' && adaptedTrip && (
        <div style={{ flex: 1, overflowY: 'auto', padding: '1rem', maxWidth: '800px', width: '100%', margin: '0 auto' }}>
          <TravelExpensesTab trip={adaptedTrip} onUpdate={handleExpenseUpdate} />
        </div>
      )}
    </div>
  );
}
