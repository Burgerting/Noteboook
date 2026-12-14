import { useMemo, useState } from 'react';
import { Edit2, Check, X, Plane, Search, Trash2, ChevronDown, ChevronRight } from 'lucide-react';
import type { AccountingRecord, TravelTripMeta } from '../../lib/accountingSync';
import { TRAVEL_SUB_CATEGORIES } from '../../lib/accountingSync';

interface ParsedDetailItem {
  name: string;
  opt?: string;
  qty?: number;
  price?: number;
}

function parseDetailLineObject(raw: string): ParsedDetailItem | null {
  const s = (raw || '').trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return null;
  try {
    const obj = JSON.parse(s);
    if (obj && typeof obj === 'object' && typeof obj.name === 'string') {
      return obj as ParsedDetailItem;
    }
  } catch {
    // plain text detail line
  }
  return null;
}

function formatShortTripName(title: string): string {
  return (title || '').replace(/（\d+天）$/, '').trim();
}

interface TravelLedgerTabProps {
  records: AccountingRecord[];
  travelTrips: TravelTripMeta[];
  onSaveTrips: (next: TravelTripMeta[]) => Promise<void>;
  onUpdateRecordTravel: (
    record: AccountingRecord,
    patch: Partial<Pick<AccountingRecord, 'tripId' | 'tripName' | 'travelSubCategory' | 'tripExcluded'>>
  ) => Promise<void>;
}

const SUB_CATEGORY_META: Record<string, { icon: string; color: string }> = {
  '機票與交通': { icon: '✈️', color: '#38bdf8' },
  '住宿': { icon: '🏨', color: '#a78bfa' },
  '餐飲美食': { icon: '🍜', color: '#fb923c' },
  '門票與體驗': { icon: '🎟️', color: '#34d399' },
  '購物伴手禮': { icon: '🛍️', color: '#f472b6' },
  '保險與通訊': { icon: '🛡️', color: '#fbbf24' },
};

function calcDays(startDate: string, endDate: string): number {
  if (!startDate || !endDate) return 0;
  const s = new Date(`${startDate}T00:00:00`);
  const e = new Date(`${endDate}T00:00:00`);
  const diff = Math.round((e.getTime() - s.getTime()) / 86400000);
  return diff >= 0 ? diff + 1 : 0;
}

export default function TravelLedgerTab({
  records,
  travelTrips,
  onSaveTrips,
  onUpdateRecordTravel,
}: TravelLedgerTabProps) {
  const sortedTrips = useMemo(
    () => [...travelTrips].sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [travelTrips]
  );

  const [selectedTripId, setSelectedTripId] = useState<string>(() => sortedTrips[0]?.id || '');
  const [selectedSubCat, setSelectedSubCat] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingTripId, setEditingTripId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const toggleExpand = (id: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const activeTripId = useMemo(() => {
    if (selectedTripId && sortedTrips.some(t => t.id === selectedTripId)) return selectedTripId;
    return sortedTrips[0]?.id || '';
  }, [selectedTripId, sortedTrips]);

  const activeTrip = useMemo(
    () => sortedTrips.find(t => t.id === activeTripId) || null,
    [sortedTrips, activeTripId]
  );

  const activeExpenses = useMemo(
    () => records.filter(r => !r.isDeleted && !r.isFixed && r.type === 'expense' && r.tripId && !r.tripExcluded),
    [records]
  );

  const tripStatsMap = useMemo(() => {
    const map = new Map<string, { total: number; count: number }>();
    for (const r of activeExpenses) {
      const tid = r.tripId!;
      const cur = map.get(tid) || { total: 0, count: 0 };
      cur.total += r.amount;
      cur.count += 1;
      map.set(tid, cur);
    }
    return map;
  }, [activeExpenses]);

  const tripRecords = useMemo(() => {
    if (!activeTripId) return [];
    return activeExpenses
      .filter(r => r.tripId === activeTripId)
      .sort((a, b) => (a.date !== b.date ? b.date.localeCompare(a.date) : b.timestamp - a.timestamp));
  }, [activeExpenses, activeTripId]);

  const subCatSummary = useMemo(() => {
    const total = tripRecords.reduce((s, r) => s + r.amount, 0);
    return TRAVEL_SUB_CATEGORIES.map(sub => {
      const items = tripRecords.filter(r => (r.travelSubCategory || '購物伴手禮') === sub);
      const amount = items.reduce((s, r) => s + r.amount, 0);
      return {
        sub,
        amount,
        count: items.length,
        pct: total > 0 ? Math.round((amount / total) * 100) : 0,
        meta: SUB_CATEGORY_META[sub] || { icon: '🏷️', color: 'var(--accent-primary)' },
      };
    });
  }, [tripRecords]);

  const visibleRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tripRecords.filter(r => {
      if (selectedSubCat && (r.travelSubCategory || '購物伴手禮') !== selectedSubCat) return false;
      if (!q) return true;
      return (
        (r.note || '').toLowerCase().includes(q) ||
        (r.category || '').toLowerCase().includes(q) ||
        (r.creator || '').toLowerCase().includes(q)
      );
    });
  }, [tripRecords, selectedSubCat, searchQuery]);

  const grandTotal = useMemo(
    () => activeExpenses.reduce((s, r) => s + r.amount, 0),
    [activeExpenses]
  );

  const handleStartRename = (trip: TravelTripMeta) => {
    setEditingTripId(trip.id);
    setEditingTitle(trip.title);
  };

  const handleConfirmRename = async (trip: TravelTripMeta) => {
    const nextTitle = editingTitle.trim();
    if (!nextTitle) return;
    setBusyId(trip.id);
    try {
      const nextTrips = travelTrips.map(t =>
        t.id === trip.id ? { ...t, title: nextTitle, customTitle: true } : t
      );
      await onSaveTrips(nextTrips);
      setEditingTripId(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleSubCatChange = async (rec: AccountingRecord, nextSub: string) => {
    setBusyId(rec.id);
    try {
      await onUpdateRecordTravel(rec, { travelSubCategory: nextSub });
    } finally {
      setBusyId(null);
    }
  };

  const handleTripReassign = async (rec: AccountingRecord, nextTripId: string) => {
    const targetTrip = travelTrips.find(t => t.id === nextTripId);
    if (!targetTrip) return;
    setBusyId(rec.id);
    try {
      await onUpdateRecordTravel(rec, {
        tripId: targetTrip.id,
        tripName: targetTrip.title,
        tripExcluded: false,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleExcludeRecord = async (rec: AccountingRecord) => {
    setBusyId(rec.id);
    try {
      await onUpdateRecordTravel(rec, {
        tripId: undefined,
        tripName: undefined,
        travelSubCategory: undefined,
        tripExcluded: true,
      });
    } finally {
      setBusyId(null);
    }
  };

  if (sortedTrips.length === 0) {
    return (
      <div className="glass-panel" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
        <Plane size={36} style={{ opacity: 0.4, marginBottom: '0.5rem' }} />
        <div>目前尚無出國趟次紀錄。NAS 排程同步後會自動建立旅遊趟次並歸類消費。</div>
      </div>
    );
  }

  const activeTripTotal = tripRecords.reduce((s, r) => s + r.amount, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {/* Trip Selector Strip */}
      <div className="glass-panel" style={{ padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Plane size={18} color="var(--accent-primary)" />
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>出國旅遊趟次（共 {sortedTrips.length} 趟）</h3>
          </div>
          <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
            累積旅遊支出：<strong style={{ color: 'var(--accent-primary)' }}>${grandTotal.toLocaleString()}</strong>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '0.6rem' }}>
          {sortedTrips.map(trip => {
            const st = tripStatsMap.get(trip.id) || { total: 0, count: 0 };
            const isSelected = trip.id === activeTripId;
            const days = calcDays(trip.startDate, trip.endDate);
            const isEditing = editingTripId === trip.id;

            return (
              <div
                key={trip.id}
                onClick={() => {
                  if (!isEditing) {
                    setSelectedTripId(trip.id);
                    setSelectedSubCat('');
                  }
                }}
                style={{
                  padding: '0.75rem 0.9rem',
                  borderRadius: 'var(--radius-sm)',
                  border: isSelected ? '2px solid var(--accent-primary)' : '1px solid var(--border-color)',
                  backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.3rem',
                  transition: 'all 0.15s',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.35rem' }}>
                  {isEditing ? (
                    <div style={{ display: 'flex', gap: '0.25rem', flex: 1 }} onClick={e => e.stopPropagation()}>
                      <input
                        type="text"
                        className="input-field"
                        value={editingTitle}
                        onChange={e => setEditingTitle(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') handleConfirmRename(trip);
                          if (e.key === 'Escape') setEditingTripId(null);
                        }}
                        style={{ padding: '0.2rem 0.45rem', fontSize: '0.85rem', flex: 1, minWidth: 0 }}
                        autoFocus
                      />
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '0.2rem 0.4rem' }}
                        disabled={busyId === trip.id}
                        onClick={() => handleConfirmRename(trip)}
                      >
                        <Check size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '0.2rem 0.4rem' }}
                        onClick={() => setEditingTripId(null)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <strong style={{ fontSize: '0.94rem', color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {trip.title}
                      </strong>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        title="重新命名趟次"
                        style={{ padding: '0.15rem', opacity: 0.65, flexShrink: 0 }}
                        onClick={e => {
                          e.stopPropagation();
                          handleStartRename(trip);
                        }}
                      >
                        <Edit2 size={13} />
                      </button>
                    </>
                  )}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                  {trip.startDate} ～ {trip.endDate}{days > 0 ? `（${days}天）` : ''}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '0.15rem' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{st.count} 筆明細</span>
                  <strong style={{ fontSize: '1rem', color: isSelected ? 'var(--accent-primary)' : 'var(--text-primary)' }}>
                    ${st.total.toLocaleString()}
                  </strong>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Trip Breakdown & Records */}
      {activeTrip && (
        <div className="glass-panel" style={{ padding: '1.15rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.15rem' }}>{activeTrip.title}</h3>
              <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                {activeTrip.startDate} ～ {activeTrip.endDate} · 共 {tripRecords.length} 筆（含行前預訂、旅途中與回國旅平險／延遲請款）
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>本趟總花費</div>
              <div style={{ fontSize: '1.45rem', fontWeight: 700, color: 'var(--accent-primary)' }}>
                ${activeTripTotal.toLocaleString()}
              </div>
            </div>
          </div>

          {/* 6 Sub-Category Breakdown Bar */}
          {activeTripTotal > 0 && (
            <div style={{ display: 'flex', height: '10px', borderRadius: '999px', overflow: 'hidden', background: 'var(--bg-subtle)' }}>
              {subCatSummary
                .filter(s => s.amount > 0)
                .map(s => (
                  <div
                    key={s.sub}
                    title={`${s.sub}: $${s.amount.toLocaleString()} (${s.pct}%)`}
                    style={{
                      width: `${(s.amount / activeTripTotal) * 100}%`,
                      backgroundColor: s.meta.color,
                      transition: 'width 0.25s',
                    }}
                  />
                ))}
            </div>
          )}

          {/* Sub-Category Filter Pills */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
            <button
              type="button"
              className={`btn ${selectedSubCat === '' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ padding: '0.32rem 0.7rem', fontSize: '0.8rem', border: '1px solid var(--border-color)' }}
              onClick={() => setSelectedSubCat('')}
            >
              全部 ({tripRecords.length})
            </button>
            {subCatSummary.map(s => {
              const active = selectedSubCat === s.sub;
              return (
                <button
                  key={s.sub}
                  type="button"
                  className={`btn ${active ? 'btn-primary' : 'btn-ghost'}`}
                  style={{
                    padding: '0.32rem 0.7rem',
                    fontSize: '0.8rem',
                    border: '1px solid var(--border-color)',
                    opacity: s.count === 0 ? 0.55 : 1,
                  }}
                  onClick={() => setSelectedSubCat(prev => (prev === s.sub ? '' : s.sub))}
                >
                  <span>{s.meta.icon} {s.sub}</span>
                  <span style={{ marginLeft: '0.35rem', fontWeight: 600 }}>
                    ${s.amount.toLocaleString()}
                  </span>
                  {s.pct > 0 && (
                    <span style={{ marginLeft: '0.2rem', opacity: 0.75, fontSize: '0.74rem' }}>({s.pct}%)</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Search & Expand All Controls */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: '340px' }}>
              <Search size={14} color="var(--text-secondary)" style={{ position: 'absolute', left: '0.65rem', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
              <input
                type="text"
                className="input-field"
                placeholder="搜尋備註、明細、原始分類或成員..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                style={{ padding: '0.42rem 0.65rem 0.42rem 2rem', fontSize: '0.85rem' }}
              />
            </div>
            {visibleRecords.length > 0 && (() => {
              const allExpanded = visibleRecords.every(r => expandedIds.has(r.id));
              return (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    if (allExpanded) {
                      setExpandedIds(new Set());
                    } else {
                      setExpandedIds(new Set(visibleRecords.map(r => r.id)));
                    }
                  }}
                  style={{ padding: '0.35rem 0.7rem', fontSize: '0.8rem', border: '1px solid var(--border-color)' }}
                >
                  {allExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {allExpanded ? '全部收合' : '全部展開'}
                </button>
              );
            })()}
          </div>

          {/* Cross-Month Records List */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
            {visibleRecords.length === 0 ? (
              <div style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                此篩選條件下沒有旅遊明細。
              </div>
            ) : (
              visibleRecords.map(rec => {
                const sub = rec.travelSubCategory || '購物伴手禮';
                const subMeta = SUB_CATEGORY_META[sub] || { icon: '🏷️', color: 'var(--accent-primary)' };
                const isBusy = busyId === rec.id;
                const isExpanded = expandedIds.has(rec.id);
                const details = Array.isArray(rec.details) ? rec.details.filter(Boolean) : [];
                const noteStr = rec.note || '';
                const tripTitle = travelTrips.find(t => t.id === rec.tripId)?.title || rec.tripName || activeTrip.title;
                const shortTripTitle = formatShortTripName(tripTitle);

                return (
                  <div
                    key={rec.id}
                    style={{
                      padding: '0.7rem 0.85rem',
                      borderRadius: 'var(--radius-sm)',
                      border: isExpanded ? '1px solid var(--accent-primary)' : '1px solid var(--border-color)',
                      backgroundColor: 'var(--bg-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.4rem',
                      opacity: isBusy ? 0.65 : 1,
                    }}
                  >
                    <div
                      onClick={() => toggleExpand(rec.id)}
                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', cursor: 'pointer' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>{rec.date}</span>
                        <span style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', backgroundColor: 'var(--accent-soft)', border: '1px solid var(--border-color)', color: 'var(--accent-primary)', fontWeight: 600 }}>
                          ✈️ {shortTripTitle}
                        </span>
                        <span style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}>
                          {subMeta.icon} {sub}
                        </span>
                        <span style={{ fontSize: '0.72rem', padding: '1px 6px', borderRadius: '4px', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--text-secondary)' }}>
                          {rec.category}
                        </span>
                        {rec.creator && (
                          <span style={{ fontSize: '0.72rem', padding: '0 5px', borderRadius: '4px', border: '1px solid var(--accent-primary)', color: 'var(--accent-primary)' }}>
                            @{rec.creator}
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <strong style={{ fontSize: '1rem', color: 'var(--text-primary)' }}>
                          ${rec.amount.toLocaleString()}
                        </strong>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={e => {
                            e.stopPropagation();
                            toggleExpand(rec.id);
                          }}
                          style={{
                            padding: '1px 6px',
                            fontSize: '0.72rem',
                            color: 'var(--accent-primary)',
                            border: '1px solid var(--border-color)',
                            borderRadius: '10px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '2px',
                          }}
                        >
                          {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          {isExpanded ? '收合' : (details.length > 0 ? `明細(${details.length})` : '展開')}
                        </button>
                      </div>
                    </div>

                    <div
                      onClick={() => toggleExpand(rec.id)}
                      title={!isExpanded ? noteStr : undefined}
                      style={{
                        fontSize: '0.88rem',
                        color: 'var(--text-primary)',
                        cursor: 'pointer',
                        ...(isExpanded
                          ? { whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.45 }
                          : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }),
                      }}
                    >
                      {noteStr || '（無備註）'}
                    </div>

                    {isExpanded && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.15rem' }}>
                        {details.length > 0 && (
                          <div
                            style={{
                              padding: '0.5rem 0.65rem',
                              backgroundColor: 'var(--bg-secondary)',
                              borderLeft: '3px solid var(--accent-secondary)',
                              borderRadius: '0 6px 6px 0',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '0.35rem',
                              fontSize: '0.78rem',
                              lineHeight: 1.45,
                              color: 'var(--text-primary)',
                              wordBreak: 'break-word',
                            }}
                          >
                            {details.map((line, idx) => {
                              const parsed = parseDetailLineObject(line);
                              if (!parsed) {
                                return <div key={idx}>{line}</div>;
                              }
                              return (
                                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                                  <span>
                                    {parsed.name}
                                    {parsed.opt ? `（${parsed.opt}）` : ''}
                                    {parsed.qty && parsed.qty > 1 ? ` ×${parsed.qty}` : ''}
                                  </span>
                                  {typeof parsed.price === 'number' && (
                                    <span style={{ color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                                      ${parsed.price.toLocaleString()}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                          <select
                            className="input-field"
                            value={sub}
                            disabled={isBusy}
                            onChange={e => handleSubCatChange(rec, e.target.value)}
                            style={{ width: 'auto', padding: '0.2rem 0.45rem', fontSize: '0.76rem' }}
                            aria-label="調整旅遊子分類"
                          >
                            {TRAVEL_SUB_CATEGORIES.map(sc => (
                              <option key={sc} value={sc}>
                                {(SUB_CATEGORY_META[sc]?.icon || '') + ' ' + sc}
                              </option>
                            ))}
                          </select>

                          <select
                            className="input-field"
                            value={rec.tripId || ''}
                            disabled={isBusy}
                            onChange={e => handleTripReassign(rec, e.target.value)}
                            style={{ width: 'auto', maxWidth: '220px', padding: '0.2rem 0.45rem', fontSize: '0.76rem' }}
                            aria-label="改歸其他趟次"
                          >
                            {sortedTrips.map(tr => (
                              <option key={tr.id} value={tr.id}>
                                {tr.title}
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={isBusy}
                            onClick={() => handleExcludeRecord(rec)}
                            style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', color: 'var(--danger)', border: '1px solid var(--border-color)' }}
                            title="移出旅遊帳本（不會刪除原本記帳紀錄）"
                          >
                            <Trash2 size={12} /> 移出
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
