import React, { useState, useEffect } from 'react';
import { useAuth } from '../../store/AuthContext';
import { syncCreditCards } from '../../lib/accountingSync';
import type { CreditCardRecord } from '../../lib/accountingSync';
import { Plus, Trash2, RefreshCw, CreditCard, Mail, Key, ChevronDown, ChevronUp, Save, Check } from 'lucide-react';
import { getNationalId, saveNationalId } from '../../lib/idStorage';
import { fetchRecentCreditCardEmails } from '../../lib/gmailApi';

export default function CreditCardTab() {
  const { token, activeFolderId: folderId, userInfo } = useAuth();
  
  const [records, setRecords] = useState<CreditCardRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [showIdModal, setShowIdModal] = useState(false);
  const [inputId, setInputId] = useState('');
  const [isFormExpanded, setIsFormExpanded] = useState(false);
  
  // Filter State
  const [filterBank, setFilterBank] = useState('all');
  const [filterMonth, setFilterMonth] = useState('all');
  const [filterOwner, setFilterOwner] = useState('all');
  const [expandedDetails, setExpandedDetails] = useState<Record<string, boolean>>({});
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(() => new Set());
  const [savedRecordId, setSavedRecordId] = useState<string | null>(null);

  const normalizeOwnerName = (name?: string) => {
    const trimmed = (name || '').trim();
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();
    if (lower === 'enzo' || lower.includes('enzo')) return 'Enzo';
    if (lower === 'lily' || lower.includes('lily')) return 'Lily';
    return trimmed;
  };
  
  // Form State
  const [yearMonth, setYearMonth] = useState(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  });
  const [bank, setBank] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  const updateRecords = (newRecords: CreditCardRecord[]) => {
    setRecords(newRecords);
    if (folderId) {
      const cacheKey = `credit_cards_${folderId}`;
      const filename = `${cacheKey}.json`;

      // 1. Attempt to save to physical FS via Vite proxy (for PC usage)
      if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        fetch('/api/local-fs/write', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename, content: newRecords })
        }).catch(() => console.log('Physical FS write failed (likely on mobile), falling back to localStorage'));
      }

      // 2. Always save to localStorage as well (fallback for mobile/PWA)
      try {
        localStorage.setItem(cacheKey, JSON.stringify(newRecords));
      } catch (e) {
        console.error('Failed to save to local cache', e);
      }
    }
  };

  const loadData = async (initialRecords?: CreditCardRecord[]) => {
    if (!token || !folderId) return;
    setIsLoading(true);
    try {
      const syncedRecords = await syncCreditCards(token, folderId, initialRecords ?? records);
      updateRecords(syncedRecords);
    } catch (e) {
      console.error(e);
      alert('同步信用卡資料失敗');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!folderId) {
      setRecords([]);
      return;
    }
    
    const cacheKey = `credit_cards_${folderId}`;
    const filename = `${cacheKey}.json`;

    const loadCache = async () => {
      let initialList: CreditCardRecord[] = [];
      let loaded = false;
      // 1. Try loading from physical FS first (if running on PC with Vite server)
      if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        try {
          const res = await fetch(`/api/local-fs/read?filename=${filename}`);
          if (res.ok) {
            const parsed = await res.json();
            initialList = Array.isArray(parsed) ? parsed : [];
            setRecords(initialList);
            loaded = true;
          }
        } catch (e) {
          // Fetch failed, probably on mobile or server not running
        }
      }

      // 2. Fallback to localStorage
      if (!loaded) {
        try {
          const cached = localStorage.getItem(cacheKey);
          if (cached) {
            const parsed = JSON.parse(cached);
            initialList = Array.isArray(parsed) ? parsed : [];
            setRecords(initialList);
          } else {
            setRecords([]);
          }
        } catch (e) {
          setRecords([]);
        }
      }

      // 3. Fetch from cloud in background with the just-loaded local list
      loadData(initialList);
    };

    loadCache();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderId]);


  const handleScanGmail = async () => {
    try {
      setScanError('');
      const savedId = getNationalId();
      if (!savedId) {
        setShowIdModal(true);
        return;
      }
      await performScan(savedId, yearMonth);
    } catch (err) {
      setScanError('發生錯誤：' + String(err));
    }
  };

  const performScan = async (nationalId: string, targetMonth?: string) => {
    if (!token) return;
    setIsScanning(true);
    try {
      setScanError('');
      const bills = await fetchRecentCreditCardEmails(token, nationalId, targetMonth);
      if (bills.length === 0) {
        setScanError(`在 ${targetMonth || '最近45天'} 內沒有找到相關的信用卡帳單信件。`);
        alert(`在 ${targetMonth || '最近45天'} 內沒有找到相關的信用卡帳單信件。`);
        return;
      }
      let updatedRecords = [...records];
      const currentOwner = normalizeOwnerName(userInfo?.name);
      
      bills.forEach(b => {
        const existingIndex = updatedRecords.findIndex(
          r => !r.isDeleted && r.bank === b.bank && r.yearMonth === b.yearMonth && normalizeOwnerName(r.owner) === currentOwner
        );
        if (existingIndex >= 0) {
          // Update existing record
          updatedRecords[existingIndex] = {
            ...updatedRecords[existingIndex],
            amount: b.amount !== null ? b.amount : updatedRecords[existingIndex].amount,
            note: b.needsManualAmount ? '自動匯入，請手動確認金額' : '由 Gmail 自動更新',
            timestamp: Date.now(),
            owner: normalizeOwnerName(updatedRecords[existingIndex].owner) || currentOwner || undefined
          };
        } else {
          // Add new record
          updatedRecords.unshift({
            id: crypto.randomUUID(),
            yearMonth: b.yearMonth,
            bank: b.bank,
            amount: b.amount || 0,
            note: b.needsManualAmount ? '自動匯入，請手動確認金額' : '由 Gmail 自動匯入',
            timestamp: Date.now(),
            owner: currentOwner || undefined
          });
        }
      });
      updateRecords(updatedRecords);
      if (token && folderId) {
        syncCreditCards(token, folderId, updatedRecords).then(updateRecords);
      }
      
      alert(`成功匯入 ${bills.length} 筆帳單！如有金額抓取不完全，請直接在右側列表中填寫。`);
    } catch (e) {
      console.error(e);
      setScanError('掃描 Gmail 失敗，請確認已授權或稍後再試。');
      alert('掃描 Gmail 失敗，請確認已授權或稍後再試。');
    } finally {
      setIsScanning(false);
    }
  };

  const handleSaveId = () => {
    if (inputId.trim().length < 10) {
      alert('請輸入有效的身分證字號');
      return;
    }
    saveNationalId(inputId.trim());
    setShowIdModal(false);
    performScan(inputId.trim(), yearMonth);
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || isNaN(Number(amount)) || !bank) return;
    
    const newRecord: CreditCardRecord = {
      id: crypto.randomUUID(),
      yearMonth,
      bank,
      amount: Number(amount),
      note,
      timestamp: Date.now(),
      owner: userInfo?.name || undefined
    };
    
    const updatedRecords = [newRecord, ...records];
    updateRecords(updatedRecords);
    
    // Reset partial form
    setAmount('');
    setNote('');
    
    if (token && folderId) {
      syncCreditCards(token, folderId, updatedRecords).then(updateRecords);
    }
  };

  const handleDelete = (id: string) => {
    if (!confirm('確定要刪除這筆信用卡費嗎？')) return;
    const updatedRecords = records.map(r => r.id === id ? { ...r, isDeleted: true, timestamp: Date.now() } : r);
    updateRecords(updatedRecords);
    if (token && folderId) {
      syncCreditCards(token, folderId, updatedRecords).then(updateRecords);
    }
  };

  const handleEditRecord = (id: string, field: 'bank' | 'amount' | 'note', value: any) => {
    updateRecords(records.map(r => r.id === id ? { ...r, [field]: value, timestamp: Date.now() } : r));
    setDirtyIds(prev => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const handleSaveSync = async (recordId?: string) => {
    if (token && folderId) {
      const updated = await syncCreditCards(token, folderId, records);
      updateRecords(updated);
      if (recordId) {
        setDirtyIds(prev => {
          const next = new Set(prev);
          next.delete(recordId);
          return next;
        });
        setSavedRecordId(recordId);
        window.setTimeout(() => setSavedRecordId(curr => (curr === recordId ? null : curr)), 2500);
      } else {
        setDirtyIds(new Set());
      }
    }
  };

  // Group and Filter active records for display
  const activeRecords = records.filter(r => !r.isDeleted);
  
  const uniqueBanks = Array.from(new Set(activeRecords.map(r => r.bank))).sort();
  const uniqueMonths = Array.from(new Set(activeRecords.map(r => r.yearMonth))).sort((a, b) => b.localeCompare(a));
  const uniqueOwners = Array.from(new Set(activeRecords.map(r => normalizeOwnerName(r.owner)).filter(Boolean))).sort();

  const filteredRecords = activeRecords.filter(r => {
    if (filterBank !== 'all' && r.bank !== filterBank) return false;
    if (filterMonth !== 'all' && r.yearMonth !== filterMonth) return false;
    if (filterOwner !== 'all' && normalizeOwnerName(r.owner) !== filterOwner) return false;
    return true;
  });

  const groupedRecords = filteredRecords.reduce((acc, curr) => {
    if (!acc[curr.yearMonth]) acc[curr.yearMonth] = [];
    acc[curr.yearMonth].push(curr);
    return acc;
  }, {} as Record<string, CreditCardRecord[]>);

  const sortedMonths = Object.keys(groupedRecords).sort((a, b) => b.localeCompare(a));
  
  // Group months by year for display
  const groupedByYear = sortedMonths.reduce((acc, month) => {
    const year = month.split('-')[0];
    if (!acc[year]) acc[year] = [];
    acc[year].push(month);
    return acc;
  }, {} as Record<string, string[]>);
  
  const sortedYears = Object.keys(groupedByYear).sort((a, b) => b.localeCompare(a));

  return (
  <>
    <div style={{ display: 'flex', gap: '2rem', flexWrap: 'wrap' }}>
      
      {/* Left Column: Form */}
      <div style={{ flex: '1 1 280px', minWidth: 0, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0 }}>
            <CreditCard size={24} color="var(--accent-primary)" />
            信用卡帳單
          </h2>
          <button className="btn btn-ghost" onClick={() => loadData()} disabled={isLoading}>
            <RefreshCw size={18} className={isLoading ? 'animate-spin' : ''} />
            Sync
          </button>
        </div>

        <form onSubmit={handleAdd} className="glass-panel" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }} onClick={() => setIsFormExpanded(!isFormExpanded)}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              新增帳單 {isFormExpanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
            </h3>
          </div>

          <button type="button" className="btn btn-ghost" onClick={(e) => { e.preventDefault(); handleScanGmail(); }} disabled={isScanning} style={{ fontSize: '0.9rem', color: 'var(--accent-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', border: '1px solid var(--border-color)', padding: '0.75rem' }}>
            <Mail size={18} className={isScanning ? 'animate-pulse' : ''} />
            {isScanning ? '掃描中...' : '自動掃描 Gmail'}
          </button>
          
          {scanError && (
            <div style={{ fontSize: '0.85rem', color: 'var(--danger)', padding: '0.5rem', backgroundColor: 'rgba(255,0,0,0.1)', borderRadius: '4px' }}>
              {scanError}
            </div>
          )}

          {isFormExpanded && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>帳單年月</label>
            <input 
              type="month" 
              className="input-field" 
              value={yearMonth}
              onChange={(e) => setYearMonth(e.target.value)}
              required
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>發卡銀行</label>
            <input 
              type="text" 
              list="bank-options" 
              className="input-field" 
              placeholder="例如：中信, 國泰, 富邦, 永豐, 匯豐" 
              value={bank} 
              onChange={e => setBank(e.target.value)} 
              required 
            />
            <datalist id="bank-options">
              <option value="中信" />
              <option value="國泰" />
              <option value="富邦" />
              <option value="永豐" />
              <option value="匯豐" />
            </datalist>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>本期應繳總額</label>
            <input 
              type="number" 
              className="input-field" 
              placeholder="金額" 
              value={amount} 
              onChange={e => setAmount(e.target.value)} 
              required 
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>備註 (選填)</label>
            <input 
              type="text" 
              className="input-field" 
              placeholder="備註" 
              value={note} 
              onChange={e => setNote(e.target.value)} 
            />
          </div>

              <button type="submit" className="btn btn-primary" style={{ marginTop: '0.5rem' }}>
                <Plus size={18}/> 新增帳單
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Right Column: List View */}
      <div style={{ flex: '2 1 320px', minWidth: 0, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        
        {/* Filters */}
        <div className="glass-panel" style={{ padding: '1rem 1.5rem', display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 'bold', marginRight: '0.5rem' }}>篩選條件:</span>
          <select 
            className="input-field" 
            style={{ padding: '0.5rem', width: '150px' }}
            value={filterBank}
            onChange={(e) => setFilterBank(e.target.value)}
          >
            <option value="all">所有銀行</option>
            {uniqueBanks.map(b => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>

          <select 
            className="input-field" 
            style={{ padding: '0.5rem', width: '150px' }}
            value={filterMonth}
            onChange={(e) => setFilterMonth(e.target.value)}
          >
            <option value="all">所有月份</option>
            {uniqueMonths.map(m => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>

          {uniqueOwners.length > 0 && (
            <select 
              className="input-field" 
              style={{ padding: '0.5rem', width: '140px' }}
              value={filterOwner}
              onChange={(e) => setFilterOwner(e.target.value)}
            >
              <option value="all">所有持卡人</option>
              {uniqueOwners.map(o => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          )}
        </div>

        <div className="glass-panel" style={{ padding: '1.5rem', flex: 1, minHeight: '400px', overflowY: 'auto' }}>
          <h3 style={{ marginBottom: '1.5rem' }}>歷史帳單紀錄</h3>
          
          {sortedYears.length === 0 ? (
            <div style={{ color: 'var(--text-secondary)', textAlign: 'center', marginTop: '2rem' }}>尚無任何帳單紀錄。</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
              {sortedYears.map(year => {
                const monthsInYear = groupedByYear[year];
                // Calculate yearly total
                const yearlyTotal = monthsInYear.reduce((sum, month) => {
                  return sum + groupedRecords[month].reduce((mSum, r) => mSum + r.amount, 0);
                }, 0);

                return (
                  <div key={year} style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                    <div style={{ paddingBottom: '0.5rem', borderBottom: '2px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
                      <h4 style={{ margin: 0, fontSize: '1.3rem', color: 'var(--accent-primary)' }}>{year} 年度</h4>
                      <span style={{ fontSize: '1.1rem', fontWeight: 'bold', color: 'var(--danger)' }}>
                        年度總計: ${yearlyTotal.toLocaleString()}
                      </span>
                    </div>

                    {monthsInYear.map(month => {
                      const monthRecords = groupedRecords[month];
                      const totalForMonth = monthRecords.reduce((sum, r) => sum + r.amount, 0);

                      return (
                        <div key={month} style={{ border: '1px solid var(--border-color)', borderRadius: '0.75rem', overflow: 'hidden' }}>
                          <div style={{ backgroundColor: 'var(--bg-subtle)', padding: '0.75rem 1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)' }}>
                            <strong style={{ fontSize: '1.1rem', color: 'var(--text-primary)' }}>{month} 帳單</strong>
                            <span style={{ color: 'var(--danger)', fontWeight: 'bold' }}>小計: ${totalForMonth.toLocaleString()}</span>
                          </div>
                          
                          <div style={{ padding: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                            {monthRecords.map(r => {
                              const displayOwner = normalizeOwnerName(r.owner);
                              const hasBreakdown = Boolean((r.summaryItems && r.summaryItems.length > 0) || (r.transactions && r.transactions.length > 0));
                              const isExpanded = !!expandedDetails[r.id];
                              const isDirty = dirtyIds.has(r.id);
                              const justSaved = savedRecordId === r.id;

                              return (
                              <div key={r.id} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', padding: '0.5rem 0.75rem', backgroundColor: 'var(--bg-subtle)', border: '1px solid var(--border-color)', borderRadius: '0.5rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                      <CreditCard size={14} color="var(--text-secondary)"/>
                                      <input 
                                        type="text"
                                        value={r.bank}
                                        onChange={(e) => handleEditRecord(r.id, 'bank', e.target.value)}
                                        onBlur={() => handleSaveSync(r.id)}
                                        style={{ background: 'var(--bg-input)', border: '1px solid var(--border-color)', color: 'var(--text-primary)', padding: '2px 6px', borderRadius: '4px', fontSize: '1rem', fontWeight: 'bold', width: '100px' }}
                                      />
                                      {displayOwner && (
                                        <span style={{ fontSize: '0.75rem', backgroundColor: 'var(--accent-soft)', padding: '2px 6px', borderRadius: '12px', color: 'var(--accent-primary)', marginLeft: '4px', fontWeight: 600 }}>
                                          {displayOwner}
                                        </span>
                                      )}
                                      {hasBreakdown && (
                                        <button
                                          type="button"
                                          className="btn btn-ghost"
                                          onClick={() => setExpandedDetails(prev => ({ ...prev, [r.id]: !prev[r.id] }))}
                                          style={{ padding: '2px 8px', fontSize: '0.75rem', color: 'var(--accent-primary)', border: '1px solid var(--border-color)', borderRadius: '12px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                        >
                                          {isExpanded ? '收合細項' : `查看消費細項 (${r.transactions?.length || r.summaryItems?.length || 0}筆)`}
                                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                        </button>
                                      )}
                                    </div>
                                    {r.note && (
                                      <div style={{ fontSize: '0.85rem', color: r.note.includes('請手動') ? 'var(--danger)' : 'var(--text-secondary)', marginTop: '0.25rem', lineHeight: 1.45, wordBreak: 'break-word' }}>
                                        {r.note}
                                      </div>
                                    )}
                                  </div>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0, flexWrap: 'wrap' }}>
                                    <span style={{ fontWeight: 'bold', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '2px' }}>
                                      $
                                      <input 
                                        type="text"
                                        inputMode="numeric"
                                        value={r.amount !== 0 && !r.amount ? '' : r.amount.toLocaleString()}
                                        onChange={(e) => {
                                          const val = e.target.value.replace(/,/g, '');
                                          if (val === '-' || !isNaN(Number(val))) {
                                            handleEditRecord(r.id, 'amount', val === '-' ? '-' : Number(val));
                                          }
                                        }}
                                        onBlur={() => {
                                          if (r.amount === '-' as any) handleEditRecord(r.id, 'amount', 0);
                                          handleSaveSync(r.id);
                                        }}
                                        placeholder="0"
                                        style={{ background: 'var(--bg-input)', border: isDirty ? '1px solid var(--accent-primary)' : '1px solid var(--border-color)', color: 'var(--text-primary)', padding: '2px 6px', borderRadius: '4px', textAlign: 'right', fontSize: '1rem', fontWeight: 'bold', width: '92px' }}
                                      />
                                    </span>
                                    {isDirty && (
                                      <button
                                        type="button"
                                        className="btn btn-primary"
                                        onClick={() => handleSaveSync(r.id)}
                                        style={{ padding: '0.2rem 0.55rem', fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                                      >
                                        <Save size={13} /> 儲存
                                      </button>
                                    )}
                                    {!isDirty && justSaved && (
                                      <span style={{ fontSize: '0.76rem', color: 'var(--success)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
                                        <Check size={13} /> 已儲存
                                      </span>
                                    )}
                                    <button type="button" className="btn btn-ghost" style={{ padding: '0.25rem' }} onClick={() => handleDelete(r.id)} aria-label="刪除信用卡帳單">
                                      <Trash2 size={16} color="var(--danger)" />
                                    </button>
                                  </div>
                                </div>

                                {hasBreakdown && isExpanded && (
                                  <div style={{ marginTop: '0.25rem', padding: '0.75rem', backgroundColor: 'var(--bg-secondary)', borderRadius: '0.5rem', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                    {r.summaryItems && r.summaryItems.length > 0 && (
                                      <div>
                                        <div style={{ fontSize: '0.78rem', fontWeight: 'bold', color: 'var(--accent-primary)', marginBottom: '0.4rem' }}>
                                          商家消費匯總
                                        </div>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                                          {r.summaryItems.map((s, sIdx) => (
                                            <span
                                              key={`${s.merchant}-${sIdx}`}
                                              style={{ fontSize: '0.78rem', backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', padding: '3px 8px', borderRadius: '6px', color: 'var(--text-primary)' }}
                                            >
                                              {s.merchant}{s.count > 1 ? ` (${s.count}筆)` : ''}: ${s.amount.toLocaleString()}
                                            </span>
                                          ))}
                                        </div>
                                      </div>
                                    )}

                                    {r.transactions && r.transactions.length > 0 && (
                                      <div>
                                        <div style={{ fontSize: '0.78rem', fontWeight: 'bold', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                                          逐筆刷卡明細
                                        </div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', maxHeight: '260px', overflowY: 'auto' }}>
                                          {r.transactions.map((tx, tIdx) => (
                                            <div
                                              key={`${tx.date}-${tx.merchant}-${tIdx}`}
                                              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', padding: '2px 4px', borderBottom: '1px dashed var(--border-color)' }}
                                            >
                                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0 }}>
                                                <span style={{ color: 'var(--text-secondary)', fontFamily: 'monospace', flexShrink: 0 }}>{tx.date}</span>
                                                <span style={{ color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={tx.rawMerchant || tx.merchant}>
                                                  {tx.merchant}
                                                </span>
                                              </div>
                                              <div style={{ color: 'var(--text-primary)', fontWeight: 500, flexShrink: 0, marginLeft: '0.5rem' }}>
                                                ${tx.amount.toLocaleString()}
                                                {tx.currency && tx.currency !== 'TWD' && tx.origAmount !== undefined && (
                                                  <span style={{ color: 'var(--text-secondary)', fontSize: '0.72rem', marginLeft: '4px' }}>
                                                    ({tx.currency} {tx.origAmount})
                                                  </span>
                                                )}
                                              </div>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      
    </div>

    {showIdModal && (
      <div className="modal-overlay">
        <div className="modal-content glass-panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Key size={20} color="var(--accent-primary)" />
              設定身分證字號
            </h3>
            <button className="btn btn-ghost" onClick={() => setShowIdModal(false)} style={{ padding: '0.25rem' }}>
              ✕
            </button>
          </div>
          
          <p style={{ marginBottom: '1.5rem', color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.5 }}>
            為了自動解密電子帳單 PDF，系統需要您的身分證字號。<br/>
            這組密碼將會經過簡單加密後，<b>僅安全地儲存於您的本地瀏覽器中</b>，絕對不會上傳至任何外部伺服器。
          </p>

          <input
            type="password"
            className="input-field"
            placeholder="請輸入身分證字號 (包含大寫英文字母)"
            value={inputId}
            onChange={(e) => setInputId(e.target.value)}
            style={{ width: '100%', marginBottom: '1.5rem' }}
          />

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem' }}>
            <button className="btn btn-ghost" onClick={() => setShowIdModal(false)}>
              取消
            </button>
            <button className="btn btn-primary" onClick={handleSaveId}>
              儲存並開始掃描
            </button>
          </div>
        </div>
      </div>
    )}
  </>
  );
}
