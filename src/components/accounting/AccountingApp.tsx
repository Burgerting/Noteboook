import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../store/AuthContext';
import {
  syncAllAccountingRecordsWithStats,
  loadAccountingSettingsIncremental,
  getCachedAccountingSnapshot,
  clearLocalAccountingCache,
  saveMonthAccountingRecords,
  saveChartOptions,
  getQuickExpenseTextWithMeta,
  getQuickExpenseArchiveText,
  saveQuickExpenseText,
} from '../../lib/accountingSync';
import type { ChartOption, FixedExpense, Installment, AccountingRecord, SyncRunStats } from '../../lib/accountingSync';
import EditRecordModal from './EditRecordModal';
import { PieChart as RePieChart, Pie, Cell, Tooltip as PieTooltip, ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Legend, Tooltip as LineTooltip } from 'recharts';
import { Trash2, TrendingUp, TrendingDown, RefreshCw, ChevronDown, ChevronRight, FilterX, Plus, Settings, Edit2, Save, FileText, Pin, History } from 'lucide-react';
import FixedExpensesModal from './FixedExpensesModal';
import InstallmentsModal from './InstallmentsModal';
import CreditCardTab from './CreditCardTab';
import { isAndroidNativeApp } from '../../lib/nativeAuth';
import { getQuickAccountingWidgetState, pinQuickAccountingWidget, syncQuickAccountingToWidget } from '../../lib/quickAccountingWidget';


const DISTINCT_COLORS = [
  '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4',
  '#f97316', '#84cc16', '#ec4899', '#14b8a6', '#6366f1', '#eab308',
  '#fb7185', '#0ea5e9', '#d946ef', '#34d399', '#dc2626', '#818cf8',
  '#ca8a04', '#2dd4bf', '#a855f7', '#65a30d', '#f472b6', '#38bdf8',
];

function getDistinctColor(index: number): string {
  const idx = Math.max(0, Math.floor(index));
  if (idx < DISTINCT_COLORS.length) {
    return DISTINCT_COLORS[idx];
  }
  const hue = Math.round(((idx * 137.508) + 23) % 360);
  const sat = 70 + (idx % 3) * 8;
  const light = 52 + ((idx >> 1) % 3) * 8;
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

export default function AccountingApp() {
  const { token, activeFolderId: folderId, personalFolderId, sharedFolders, userInfo } = useAuth();
  const isAndroidApp = isAndroidNativeApp();
  const sharedMatch = sharedFolders.find(f => f.id === folderId);
  const activeFolderName = folderId === personalFolderId
    ? '我的專屬空間'
    : (sharedMatch ? (sharedMatch.customName || sharedMatch.originalName) : '記帳本');
  
  const [currentMonth, setCurrentMonth] = useState(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  });
  
  const [records, setRecords] = useState<AccountingRecord[]>([]);
  const [fixedExpenses, setFixedExpenses] = useState<FixedExpense[]>([]);
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [chartOptions, setChartOptions] = useState<ChartOption[]>([]);
  const [newChartOption, setNewChartOption] = useState('');
  const [newOptionMatchType, setNewOptionMatchType] = useState<'category'|'note'>('note');
  const [editingRecord, setEditingRecord] = useState<AccountingRecord | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [syncStats, setSyncStats] = useState<SyncRunStats | null>(null);
  const [isFixedExpensesModalOpen, setIsFixedExpensesModalOpen] = useState(false);
  const [isInstallmentsModalOpen, setIsInstallmentsModalOpen] = useState(false);
  const [isFormExpanded, setIsFormExpanded] = useState(false);
  const [isQuickTextExpanded, setIsQuickTextExpanded] = useState(false);
  const [quickText, setQuickText] = useState('');
  const [isQuickTextLoaded, setIsQuickTextLoaded] = useState(false);
  const [isQuickTextSaving, setIsQuickTextSaving] = useState(false);
  const [quickTextStatus, setQuickTextStatus] = useState('');
  const [isQuickArchiveOpen, setIsQuickArchiveOpen] = useState(false);
  const [quickArchiveText, setQuickArchiveText] = useState('');
  const [isQuickArchiveLoading, setIsQuickArchiveLoading] = useState(false);
  const quickWidgetSyncLockRef = useRef(false);
  const lastSyncAtRef = useRef<number>(0);
  const prevTokenRef = useRef<string | null>(token);
  const recordsRef = useRef<AccountingRecord[]>(records);
  recordsRef.current = records;
  
  // Form State
  const [amount, setAmount] = useState('');
  const [recordType, setRecordType] = useState<'expense'|'income'>('expense');
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [searchQuery, setSearchQuery] = useState('');
  
  // Custom Date Range State
  const [startDate, setStartDate] = useState(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [endDate, setEndDate] = useState(() => {
    const today = new Date();
    const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  });
  
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'general'|'credit_card'>('general');
  const [expandedRecordIds, setExpandedRecordIds] = useState<Set<string>>(() => new Set());
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 768px)').matches : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const toggleRecordExpand = (id: string) => {
    setExpandedRecordIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const loadData = async (silent = false, resetLocal = false, forceFull = false) => {
    if (!token || !folderId) return;
    if (!silent) setIsLoading(true);
    try {
      if (forceFull) {
        clearLocalAccountingCache(folderId);
      }
      const [syncRes, settingsRes] = await Promise.all([
        syncAllAccountingRecordsWithStats(
          token,
          folderId,
          resetLocal ? [] : recordsRef.current,
          { forceFull }
        ),
        loadAccountingSettingsIncremental(token, folderId, forceFull),
      ]);
      setRecords(syncRes.records);
      setSyncStats(syncRes.stats);
      setFixedExpenses(settingsRes.fixedExpenses);
      setInstallments(settingsRes.installments);
      setChartOptions(settingsRes.chartOptions);
      lastSyncAtRef.current = Date.now();
    } catch (e) {
      console.error(e);
      if (!silent) alert('同步資料失敗');
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  const syncQuickTextWithNativeWidget = async () => {
    if (!isAndroidApp || !token || !folderId || quickWidgetSyncLockRef.current) return;
    quickWidgetSyncLockRef.current = true;
    try {
      const expiresAt = Number(localStorage.getItem('google_token_expires_at') || '0');
      const nativeState = await getQuickAccountingWidgetState();
      if (nativeState?.pendingSync && nativeState.folderId === folderId) {
        const savedFileId = await saveQuickExpenseText(token, folderId, nativeState.content);
        setQuickText(nativeState.content);
        setIsQuickTextLoaded(true);
        setQuickTextStatus('已自動同步桌面小工具的編輯！');
        await syncQuickAccountingToWidget({
          folderId,
          folderName: activeFolderName,
          fileId: savedFileId,
          content: nativeState.content,
          accessToken: token,
          expiresAt,
          clearPending: true,
        });
      } else {
        const { fileId, content } = await getQuickExpenseTextWithMeta(token, folderId);
        setQuickText(content);
        setIsQuickTextLoaded(true);
        await syncQuickAccountingToWidget({
          folderId,
          folderName: activeFolderName,
          fileId,
          content,
          accessToken: token,
          expiresAt,
          clearPending: false,
        });
      }
    } catch (e) {
      console.warn('syncQuickTextWithNativeWidget failed:', e);
    } finally {
      quickWidgetSyncLockRef.current = false;
    }
  };

  useEffect(() => {
    const snap = folderId ? getCachedAccountingSnapshot(folderId) : null;
    if (snap && snap.records.length > 0) {
      setRecords(snap.records);
      recordsRef.current = snap.records;
      setFixedExpenses(snap.fixedExpenses);
      setInstallments(snap.installments);
      setChartOptions(snap.chartOptions);
    } else {
      setRecords([]);
      recordsRef.current = [];
      setFixedExpenses([]);
      setInstallments([]);
      setChartOptions([]);
    }
    setSyncStats(null);
    setSelectedCategory(null);
    setExpandedRecordIds(new Set());
    setIsQuickTextLoaded(false);
    setQuickTextStatus('');
    setIsQuickArchiveOpen(false);
    setQuickArchiveText('');
    loadData(false, !(snap && snap.records.length > 0), false);
    if (isAndroidApp) {
      syncQuickTextWithNativeWidget();
    }
  }, [folderId]);

  useEffect(() => {
    if (prevTokenRef.current !== token) {
      prevTokenRef.current = token;
      if (token && folderId && records.length === 0 && !isLoading) {
        loadData(true);
      }
      if (token && folderId && isAndroidApp) {
        syncQuickTextWithNativeWidget();
      }
    }
  }, [token, folderId, records.length, isLoading]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastSyncAtRef.current > 60_000) {
          loadData(true);
        }
        if (isAndroidApp) {
          syncQuickTextWithNativeWidget();
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [token, folderId, activeFolderName]);

  const handleToggleQuickText = async () => {
    const next = !isQuickTextExpanded;
    setIsQuickTextExpanded(next);
    if (next && !isQuickTextLoaded && token && folderId) {
      try {
        const { fileId, content } = await getQuickExpenseTextWithMeta(token, folderId);
        setQuickText(content);
        setIsQuickTextLoaded(true);
        if (isAndroidApp) {
          const expiresAt = Number(localStorage.getItem('google_token_expires_at') || '0');
          await syncQuickAccountingToWidget({
            folderId,
            folderName: activeFolderName,
            fileId,
            content,
            accessToken: token,
            expiresAt,
            clearPending: false,
          });
        }
      } catch (e) {
        console.error('Failed to load quick expense text', e);
      }
    }
  };

  const handleSaveQuickText = async () => {
    if (!token || !folderId) return;
    setIsQuickTextSaving(true);
    setQuickTextStatus('');
    try {
      const savedFileId = await saveQuickExpenseText(token, folderId, quickText);
      if (isAndroidApp) {
        const expiresAt = Number(localStorage.getItem('google_token_expires_at') || '0');
        await syncQuickAccountingToWidget({
          folderId,
          folderName: activeFolderName,
          fileId: savedFileId,
          content: quickText,
          accessToken: token,
          expiresAt,
          clearPending: true,
        });
      }
      setQuickTextStatus('已儲存！排程同步時會自動分類並寫入記帳本');
    } catch (e) {
      console.error(e);
      setQuickTextStatus('儲存失敗，請稍後重試');
    } finally {
      setIsQuickTextSaving(false);
    }
  };

  const handlePinQuickTextWidget = async () => {
    if (!isAndroidApp || !folderId || !token) return;
    try {
      let contentToSync = quickText;
      let fileIdToSync = '';
      if (!isQuickTextLoaded) {
        const meta = await getQuickExpenseTextWithMeta(token, folderId);
        contentToSync = meta.content;
        fileIdToSync = meta.fileId;
        setQuickText(meta.content);
        setIsQuickTextLoaded(true);
      }
      const expiresAt = Number(localStorage.getItem('google_token_expires_at') || '0');
      await syncQuickAccountingToWidget({
        folderId,
        folderName: activeFolderName,
        fileId: fileIdToSync,
        content: contentToSync,
        accessToken: token,
        expiresAt,
        clearPending: false,
      });
      const res = await pinQuickAccountingWidget();
      if (res.supported && res.requested) {
        setQuickTextStatus('已送出桌面「文字快速記帳」小工具釘選請求！');
      } else {
        setQuickTextStatus('請長按手機桌面空白處 →「小工具」→ 拖曳「JunHouse 文字快速記帳」');
      }
    } catch (e) {
      console.error('Failed to pin quick accounting widget', e);
      setQuickTextStatus('請長按手機桌面空白處 →「小工具」→ 新增「JunHouse 文字快速記帳」');
    }
  };

  const handleLoadQuickArchive = async (forceOpen: boolean) => {
    if (!token || !folderId) return;
    if (!forceOpen && isQuickArchiveOpen) {
      setIsQuickArchiveOpen(false);
      return;
    }
    setIsQuickArchiveOpen(true);
    setIsQuickArchiveLoading(true);
    try {
      const txt = await getQuickExpenseArchiveText(token, folderId);
      setQuickArchiveText(txt);
    } catch (e) {
      console.error('Failed to load quick archive', e);
      setQuickTextStatus('讀取歷史備份失敗，請稍後重試');
    } finally {
      setIsQuickArchiveLoading(false);
    }
  };

  useEffect(() => {
    setExpandedRecordIds(new Set());
  }, [activeTab]);

  const handleMonthChange = (newMonth: string) => {
    setCurrentMonth(newMonth);
    if (newMonth) {
      const [year, month] = newMonth.split('-');
      setStartDate(`${year}-${month}-01`);
      const lastDay = new Date(Number(year), Number(month), 0).getDate();
      setEndDate(`${year}-${month}-${String(lastDay).padStart(2, '0')}`);
    } else {
      setStartDate('');
      setEndDate('');
    }
  };

  const handleDateRangeChange = (nextStart: string, nextEnd: string) => {
    setStartDate(nextStart);
    setEndDate(nextEnd);
    const ymPattern = /^20\d{2}-\d{2}-\d{2}$/;
    if (ymPattern.test(nextStart) && ymPattern.test(nextEnd)) {
      const startYm = nextStart.substring(0, 7);
      const endYm = nextEnd.substring(0, 7);
      const [year, month] = startYm.split('-').map(Number);
      const lastDay = new Date(year, month, 0).getDate();
      const expectedEnd = `${startYm}-${String(lastDay).padStart(2, '0')}`;
      if (startYm === endYm && nextStart === `${startYm}-01` && nextEnd === expectedEnd) {
        setCurrentMonth(startYm);
        return;
      }
    }
    setCurrentMonth('');
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || isNaN(Number(amount))) return;
    
    let type: 'income' | 'expense' = 'expense';
    let isFixed = false;
    let isCreditCard = false;
    
    if (recordType === 'income') {
      type = 'income';
    }
    
    const newRecord: AccountingRecord = {
      id: crypto.randomUUID(),
      date,
      type,
      amount: Number(amount),
      category,
      note,
      timestamp: Date.now(),
      isFixed,
      isCreditCard,
      creator: userInfo?.name || undefined
    };
    
    const targetMonth = date.substring(0, 7);
    const updatedRecords = [newRecord, ...records];
    setRecords(updatedRecords);
    
    // Reset form partially
    setAmount('');
    setNote('');
    
    // Trigger save to target month file on Google Drive
    if (token && folderId) {
      const targetMonthRecords = updatedRecords.filter(r => r.date.startsWith(targetMonth));
      saveMonthAccountingRecords(token, folderId, targetMonth, targetMonthRecords);
    }
  };

  // Dynamic Generation of Fixed Expenses & Installments
  const validYmRegex = /^20\d{2}-\d{2}$/;
  const dynamicFixedRecords: AccountingRecord[] = [];
  let targetMonths: string[] = [];
  if (currentMonth && validYmRegex.test(currentMonth)) {
    targetMonths = [currentMonth];
  } else {
    // Generate all valid months across records, fixedExpenses, installments, and active custom date range
    const allMonths = new Set<string>();
    const addYm = (raw?: string) => {
      if (!raw) return;
      const ym = raw.substring(0, 7);
      if (validYmRegex.test(ym)) allMonths.add(ym);
    };
    records.forEach(r => addYm(r.date));
    fixedExpenses.forEach(f => {
      addYm(f.startDate);
      addYm(f.endDate);
    });
    installments.forEach(i => addYm(i.startDate));
    addYm(startDate);
    addYm(endDate);
    const todayYm = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    allMonths.add(todayYm);

    const sorted = Array.from(allMonths).sort();
    if (sorted.length > 0) {
      const startYmFilter = startDate && validYmRegex.test(startDate.substring(0, 7)) ? startDate.substring(0, 7) : '';
      const endYmFilter = endDate && validYmRegex.test(endDate.substring(0, 7)) ? endDate.substring(0, 7) : '';
      const minYm = startYmFilter || sorted[0];
      const maxYm = endYmFilter || sorted[sorted.length - 1];

      if (minYm <= maxYm) {
        const minDate = new Date(minYm + '-01T00:00:00');
        const maxDate = new Date(maxYm + '-01T00:00:00');
        const iterDate = new Date(minDate);
        while (iterDate <= maxDate && targetMonths.length < 240) {
          targetMonths.push(`${iterDate.getFullYear()}-${String(iterDate.getMonth() + 1).padStart(2, '0')}`);
          iterDate.setMonth(iterDate.getMonth() + 1);
        }
      }
    } else {
      targetMonths.push(todayYm);
    }
  }
  
  for (const ym of targetMonths) {
    // Fixed Expenses
    const validFixed = fixedExpenses.filter(f => (!f.startDate || f.startDate <= ym) && (!f.endDate || ym <= f.endDate));
    for (const f of validFixed) {
      const day = String(f.deductionDate || 1).padStart(2, '0');
      dynamicFixedRecords.push({
        id: `fixed-${f.id}-${ym}`,
        date: `${ym}-${day}`,
        type: f.type || 'expense',
        amount: f.amount,
        category: f.category,
        note: f.note,
        timestamp: 0,
        isFixed: true,
        creator: f.creator
      });
    }

    // Installments
    for (const inst of installments) {
      if (ym < inst.startDate) continue;
      const start = new Date(inst.startDate + '-01');
      const now = new Date(ym + '-01');
      let months = (now.getFullYear() - start.getFullYear()) * 12;
      months -= start.getMonth();
      months += now.getMonth();
      const currentTerm = months + 1;
      
      if (currentTerm > 0 && currentTerm <= inst.terms) {
        const amountPerTerm = Math.round((inst.totalAmount * (1 + (inst.interestRate || 0) / 100)) / inst.terms);
        const termNote = `(第 ${currentTerm}/${inst.terms} 期)`;
        const finalNote = inst.note ? `${inst.note} ${termNote}` : termNote;
        
        dynamicFixedRecords.push({
          id: `inst-${inst.id}-${ym}`,
          date: `${ym}-01`,
          type: 'expense',
          amount: amountPerTerm,
          category: inst.category,
          note: finalNote,
          timestamp: 0,
          isFixed: true,
          creator: inst.creator
        });
      }
    }
  }


  const handleDelete = (id: string) => {
    if (!confirm('確定要刪除這筆紀錄嗎？')) return;
    const target = records.find(r => r.id === id);
    if (!target) return;
    const targetMonth = target.date.substring(0, 7);
    const updatedRecords = records.map(r => 
      r.id === id ? { ...r, isDeleted: true, timestamp: Date.now() } : r
    );
    setRecords(updatedRecords);
    if (token && folderId) {
      const targetMonthRecords = updatedRecords.filter(r => r.date.startsWith(targetMonth));
      saveMonthAccountingRecords(token, folderId, targetMonth, targetMonthRecords);
    }
  };

  const activeRecords = [...records.filter(r => !r.isDeleted), ...dynamicFixedRecords];
  
  const getRecordSearchableText = (r: AccountingRecord) => {
    const detailsText = Array.isArray(r.details) ? r.details.join(' ') : '';
    return `${r.note || ''} ${detailsText}`;
  };

  const matchesChartOption = (r: AccountingRecord, opt: ChartOption) => {
    if (opt.matchType === 'category') return r.category === opt.keyword;
    if (opt.matchType === 'note') {
      return getRecordSearchableText(r).toLowerCase().includes(opt.keyword.toLowerCase());
    }
    return false;
  };

  // Apply Search & Date Filter
  const filteredActiveRecords = activeRecords.filter(r => {
    if (startDate && r.date < startDate) return false;
    if (endDate && r.date > endDate) return false;
    
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return r.category.toLowerCase().includes(q) || getRecordSearchableText(r).toLowerCase().includes(q);
  });

  const enabledOptions = chartOptions.filter(o => o.enabled);

  // Records filtered by active Trend checkboxes (links Pie Chart, Stats, and Detail List)
  const recordsAfterTrendFilter = enabledOptions.length === 0
    ? filteredActiveRecords
    : filteredActiveRecords.filter(r => enabledOptions.some(opt => matchesChartOption(r, opt)));

  // Auto-clear selectedCategory if current date/trend filters eliminate all records for that category
  useEffect(() => {
    if (selectedCategory && !recordsAfterTrendFilter.some(r => r.category === selectedCategory)) {
      setSelectedCategory(null);
    }
  }, [selectedCategory, recordsAfterTrendFilter]);

  // Final linked records (Trend checkboxes AND Pie category selection) -> drives Stats & Detail List
  const linkedRecords = selectedCategory
    ? recordsAfterTrendFilter.filter(r => r.category === selectedCategory)
    : recordsAfterTrendFilter;

  const displayGeneralRecords = linkedRecords.filter(r => !r.isFixed);
  const displayFixedRecords = linkedRecords.filter(r => r.isFixed);

  
  const sortedGeneralRecords = [...displayGeneralRecords].sort((a, b) => {
    const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
    if (dateDiff !== 0) return dateDiff;
    if (a.category !== b.category) return a.category.localeCompare(b.category);
    return b.amount - a.amount;
  });
  const sortedFixedRecords = [...displayFixedRecords].sort((a, b) => {
    const dateDiff = new Date(b.date).getTime() - new Date(a.date).getTime();
    if (dateDiff !== 0) return dateDiff;
    if (a.category !== b.category) return a.category.localeCompare(b.category);
    return b.amount - a.amount;
  });
  
  const renderRecordItem = (r: AccountingRecord) => {
    const details = Array.isArray(r.details) ? r.details.filter(Boolean) : [];
    const noteStr = r.note || '';
    const isCollapsible = details.length > 0 || noteStr.includes('\n') || noteStr.length > 26;
    const isExpanded = expandedRecordIds.has(r.id);

    return (
      <div key={r.id} className="record-item">
        <div className="record-item-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0 }}>
            {r.type === 'income' ? <TrendingUp size={16} color="#ef4444" style={{ flexShrink: 0 }} /> : <TrendingDown size={16} color="#10b981" style={{ flexShrink: 0 }} />}
            <strong style={{ whiteSpace: 'nowrap' }}>{r.category}</strong>
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>{r.date}</span>
          </div>
          <div className="record-item-actions">
            <span style={{ fontWeight: 'bold', color: r.type === 'income' ? '#ef4444' : '#10b981', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
              ${r.amount}
            </span>
            {!r.isFixed && (
              <button type="button" className="btn btn-ghost" style={{ padding: '0.25rem' }} onClick={() => setEditingRecord(r)} aria-label="編輯紀錄">
                <Edit2 size={16} color="var(--accent-primary)" />
              </button>
            )}
            <button type="button" className="btn btn-ghost" style={{ padding: '0.25rem' }} onClick={() => handleDelete(r.id)} aria-label="刪除紀錄">
              <Trash2 size={16} color="var(--danger)" />
            </button>
          </div>
        </div>
        {(noteStr || r.creator || details.length > 0) && (
          <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', minWidth: 0, width: '100%' }}>
            <div style={{ display: 'flex', alignItems: isExpanded ? 'flex-start' : 'center', gap: '0.4rem', minWidth: 0, width: '100%', flexWrap: isExpanded ? 'wrap' : 'nowrap' }}>
              {noteStr && (
                <span
                  onClick={isCollapsible ? () => toggleRecordExpand(r.id) : undefined}
                  title={!isExpanded && isCollapsible ? noteStr : undefined}
                  style={{
                    flex: '0 1 auto',
                    minWidth: 0,
                    cursor: isCollapsible ? 'pointer' : 'default',
                    ...(isExpanded
                      ? { whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.45 }
                      : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }),
                  }}
                >
                  {noteStr}
                </span>
              )}
              {r.creator && (
                <span style={{ flexShrink: 0, color: 'var(--accent-primary)', fontSize: '0.72rem', border: '1px solid var(--accent-primary)', padding: '0 4px', borderRadius: '4px' }}>
                  @{r.creator}
                </span>
              )}
              {isCollapsible && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => toggleRecordExpand(r.id)}
                  style={{
                    flexShrink: 0,
                    padding: '1px 6px',
                    fontSize: '0.72rem',
                    color: 'var(--accent-primary)',
                    border: '1px solid rgba(255,255,255,0.14)',
                    borderRadius: '10px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '2px',
                  }}
                >
                  {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  {isExpanded ? '收合' : (details.length > 0 ? `明細(${details.length})` : '展開')}
                </button>
              )}
            </div>
            {isExpanded && details.length > 0 && (
              <div style={{
                marginTop: '0.45rem',
                padding: '0.45rem 0.65rem',
                backgroundColor: 'rgba(255,255,255,0.03)',
                borderLeft: '2px solid rgba(255,255,255,0.16)',
                borderRadius: '0 6px 6px 0',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.2rem',
                fontSize: '0.78rem',
                lineHeight: 1.45,
                color: 'var(--text-primary)',
                wordBreak: 'break-word',
              }}>
                {details.map((line, idx) => (
                  <div key={idx}>{line}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };
  
  const pieExpenses = recordsAfterTrendFilter.filter(r => r.type === 'expense');
  const linkedExpenses = linkedRecords.filter(r => r.type === 'expense');
  const linkedIncomes = linkedRecords.filter(r => r.type === 'income');

  const totalExpense = linkedExpenses.reduce((sum, r) => sum + r.amount, 0);
  const totalIncome = linkedIncomes.reduce((sum, r) => sum + r.amount, 0);

  // Group by category for pie chart (reflects date range, search, and checked trend options; highlights selectedCategory)
  const expenseByCategory = pieExpenses.reduce((acc, curr) => {
    const cat = curr.category || '未分類';
    acc[cat] = (acc[cat] || 0) + curr.amount;
    return acc;
  }, {} as Record<string, number>);
  
  const pieData = Object.entries(expenseByCategory)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  // Line Chart Data Logic: links with selectedCategory AND checked chartOptions
  const recordsForLineChart = selectedCategory
    ? filteredActiveRecords.filter(r => r.category === selectedCategory)
    : filteredActiveRecords;

  const activeTrendSeries: Array<{ id: string; key: string; label: string; color: string; match: (r: AccountingRecord) => boolean }> =
    enabledOptions.length > 0
      ? enabledOptions.map((opt) => ({
          id: opt.id,
          key: opt.keyword,
          label: opt.keyword,
          color: getDistinctColor(chartOptions.findIndex(o => o.id === opt.id)),
          match: (r: AccountingRecord) => matchesChartOption(r, opt),
        }))
      : selectedCategory
        ? [{
            id: `cat-${selectedCategory}`,
            key: selectedCategory,
            label: `${selectedCategory}（佔比選取）`,
            color: getDistinctColor(Math.max(0, pieData.findIndex(p => p.name === selectedCategory))),
            match: (r: AccountingRecord) => r.category === selectedCategory,
          }]
        : [];

  const monthMap: Record<string, any> = {};
  recordsForLineChart.forEach(r => {
    const ym = r.date.substring(0, 7);
    if (!validYmRegex.test(ym)) return;
    if (!monthMap[ym]) {
      monthMap[ym] = { name: ym };
      activeTrendSeries.forEach(s => { monthMap[ym][s.key] = 0; });
    }
    activeTrendSeries.forEach(s => {
      if (s.match(r)) {
        monthMap[ym][s.key] = (monthMap[ym][s.key] || 0) + r.amount;
      }
    });
  });

  Object.values(monthMap).forEach(item => {
    activeTrendSeries.forEach(s => {
      if (item[s.key] === undefined) item[s.key] = 0;
    });
  });
  const lineChartData = Object.values(monthMap).sort((a: any, b: any) => a.name.localeCompare(b.name));

  const handleClearTrendOptions = async () => {
    const updated = chartOptions.map(o => ({ ...o, enabled: false }));
    setChartOptions(updated);
    if (token && folderId) {
      await saveChartOptions(token, folderId, updated);
    }
  };

  const handleAddChartOption = async () => {
    if (!newChartOption.trim() || chartOptions.find(o => o.keyword === newChartOption.trim() && o.matchType === newOptionMatchType)) return;
    const newOpt: ChartOption = {
      id: 'opt-' + Date.now(),
      keyword: newChartOption.trim(),
      matchType: newOptionMatchType,
      enabled: true
    };
    const updated = [...chartOptions, newOpt];
    setChartOptions(updated);
    setNewChartOption('');
    if (token && folderId) {
      await saveChartOptions(token, folderId, updated);
    }
  };

  const handleToggleChartOption = async (id: string) => {
    const updated = chartOptions.map(o => o.id === id ? { ...o, enabled: !o.enabled } : o);
    setChartOptions(updated);
    if (token && folderId) {
      await saveChartOptions(token, folderId, updated);
    }
  };

  const handleRemoveChartOption = async (id: string) => {
    const updated = chartOptions.filter(o => o.id !== id);
    setChartOptions(updated);
    if (token && folderId) {
      await saveChartOptions(token, folderId, updated);
    }
  };

  const handleSaveEdit = async (updatedRecord: AccountingRecord) => {
    const oldRecord = records.find(r => r.id === updatedRecord.id);
    if (!oldRecord) return;
    
    updatedRecord.timestamp = Date.now();
    const newRecords = records.map(r => r.id === updatedRecord.id ? updatedRecord : r);
    setRecords(newRecords);
    setEditingRecord(null);
    
    if (token && folderId) {
      const oldMonth = oldRecord.date.substring(0, 7);
      const newMonth = updatedRecord.date.substring(0, 7);
      
      if (oldMonth === newMonth) {
        const targetMonthRecords = newRecords.filter(r => r.date.startsWith(oldMonth));
        await saveMonthAccountingRecords(token, folderId, oldMonth, targetMonthRecords);
      } else {
        const oldMonthRecordsToSave = newRecords.filter(r => r.date.startsWith(oldMonth));
        oldMonthRecordsToSave.push({ ...oldRecord, isDeleted: true, timestamp: Date.now() }); 
        await saveMonthAccountingRecords(token, folderId, oldMonth, oldMonthRecordsToSave);
        
        const newMonthRecords = newRecords.filter(r => r.date.startsWith(newMonth));
        await saveMonthAccountingRecords(token, folderId, newMonth, newMonthRecords);
      }
    }
  };

  const handlePieCategoryClick = (categoryName?: string | null) => {
    if (!categoryName) return;
    setSelectedCategory(prev => (prev === categoryName ? null : categoryName));
  };

  return (
    <>
    {/* Tabs Navigation */}
    <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '0.5rem' }}>
      <button 
        onClick={() => setActiveTab('general')} 
        style={{ 
          background: 'none', border: 'none', padding: '0.5rem 1rem', fontSize: '1rem', cursor: 'pointer',
          color: activeTab === 'general' ? 'var(--accent-primary)' : 'var(--text-secondary)',
          borderBottom: activeTab === 'general' ? '2px solid var(--accent-primary)' : '2px solid transparent',
          fontWeight: activeTab === 'general' ? 'bold' : 'normal'
        }}
      >
        收支明細
      </button>
      <button 
        onClick={() => setActiveTab('credit_card')} 
        style={{ 
          background: 'none', border: 'none', padding: '0.5rem 1rem', fontSize: '1rem', cursor: 'pointer',
          color: activeTab === 'credit_card' ? 'var(--accent-primary)' : 'var(--text-secondary)',
          borderBottom: activeTab === 'credit_card' ? '2px solid var(--accent-primary)' : '2px solid transparent',
          fontWeight: activeTab === 'credit_card' ? 'bold' : 'normal'
        }}
      >
        信用卡帳單
      </button>
    </div>

    {activeTab === 'general' ? (
    <div className="accounting-layout">
      
      {/* Left Column: Form & List */}
      <div className="dashboard-form-list">
        
        <div className="accounting-sync-bar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>切換帳本月份</span>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <input 
                  type="month" 
                  className="input-field" 
                  style={{ width: 'auto' }}
                  value={currentMonth}
                  onChange={(e) => handleMonthChange(e.target.value)}
                />
                <button 
                  type="button" 
                  className={`btn ${!currentMonth ? 'btn-primary' : 'btn-ghost'}`} 
                  style={{ fontSize: '0.85rem', padding: '0.4rem 0.75rem' }}
                  onClick={() => handleMonthChange('')}
                >
                  全部歷史
                </button>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
              <button className="btn btn-ghost" onClick={() => loadData(false, false, false)} disabled={isLoading}>
                <RefreshCw size={18} className={isLoading ? 'animate-spin' : ''} />
                {isLoading ? '同步中...' : '增量同步'}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => loadData(false, true, true)}
                disabled={isLoading}
                title="清除本機快取並完整重抓全部月份"
                style={{ fontSize: '0.8rem', padding: '0.4rem 0.65rem', color: 'var(--text-secondary)' }}
              >
                完整重抓
              </button>
              {syncStats && (
                <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', padding: '0.2rem 0.5rem', borderRadius: '999px', backgroundColor: 'rgba(255,255,255,0.06)' }}>
                  {syncStats.mode === 'full'
                    ? `已完整同步 ${syncStats.totalFiles} 檔`
                    : syncStats.downloadedFiles === 0
                      ? `已是最新 (快取 ${syncStats.totalFiles} 檔)`
                      : `已增量更新 ${syncStats.downloadedFiles}/${syncStats.totalFiles} 檔`}
                </span>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            
            
            <button className="btn btn-ghost" onClick={() => setIsFixedExpensesModalOpen(true)} style={{ fontSize: '0.9rem' }}>
              <Settings size={16} /> 管理固定支出
            </button>
            <button className="btn btn-ghost" onClick={() => setIsInstallmentsModalOpen(true)} style={{ fontSize: '0.9rem' }}>
              <Settings size={16} /> 管理分期
            </button>
          </div>
        </div>

        {/* Add Form */}
        <div className="glass-panel accounting-form" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div 
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
            onClick={() => setIsFormExpanded(!isFormExpanded)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {isFormExpanded ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
              <h3 style={{ margin: 0 }}>新增紀錄</h3>
            </div>
          </div>
          {isFormExpanded && (
            <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }}>
          <div className="accounting-form-row">
            <select className="input-field" value={recordType} onChange={e => {
              const val = e.target.value as any;
              setRecordType(val);
              if (val === 'income') {
                setCategory('收入');
              } else if (category === '收入') {
                setCategory('');
              }
            }}>
              <option value="expense">一般支出</option>
              <option value="income">收入</option>
            </select>
            <input type="date" className="input-field" value={date} onChange={e => {
              const newDate = e.target.value;
              setDate(newDate);
              const newMonth = newDate.substring(0, 7);
              if (newMonth && newMonth !== currentMonth) {
                handleMonthChange(newMonth);
              }
            }} required />
          </div>
          <div className="accounting-form-row">
            <input type="number" className="input-field" placeholder="金額" value={amount} onChange={e => setAmount(e.target.value)} required />
            <input type="text" list="category-options" className="input-field" placeholder="分類 (例如：吃飯)" value={category} onChange={e => setCategory(e.target.value)} required />
            <datalist id="category-options">
              <option value="吃飯" />
              <option value="生活" />
              <option value="交通" />
              <option value="社交" />
              <option value="衣著" />
              <option value="設備" />
              <option value="旅遊" />
              <option value="小孩" />
              <option value="玩具" />
              <option value="雜支" />
            </datalist>
          </div>
          <input type="text" className="input-field" placeholder="備註 (選填)" value={note} onChange={e => setNote(e.target.value)} />
          <button type="submit" className="btn btn-primary"><Plus size={18}/> 新增</button>
            </form>
          )}
        </div>

        {/* Quick Text Expense Editor */}
        <div className="glass-panel accounting-quick-text" style={{ padding: '1rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
            onClick={handleToggleQuickText}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {isQuickTextExpanded ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
              <FileText size={18} color="var(--accent-primary)" />
              <h3 style={{ margin: 0, fontSize: '1rem' }}>文字快速記帳（快速記帳.txt）</h3>
            </div>
          </div>
          {isQuickTextExpanded && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                日期寫一次即可（例：<code>2026/12/7 @Lily 肯德基 50元, 尿布 200元 @Enzo 模型 100元</code>），或分段寫 <code>@Lily</code> 區塊接 <code>@Enzo</code> 區塊，系統會自動依區段分人與分類。
              </div>
              <textarea
                rows={6}
                className="input-field"
                value={quickText}
                onChange={e => setQuickText(e.target.value)}
                placeholder={'2026/12/7 @Lily 肯德基 50元, 尿布 200元 @Enzo 模型 100元\n2026/12/8\n@Lily\n早餐 65元\n@Enzo\n加油 110元'}
                style={{ fontFamily: 'monospace', fontSize: '0.88rem', lineHeight: 1.5, resize: 'vertical' }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.8rem', color: quickTextStatus.includes('失敗') ? 'var(--danger)' : '#10b981' }}>
                  {quickTextStatus}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => handleLoadQuickArchive(false)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.45rem 0.85rem', border: '1px solid var(--border-color)' }}
                  >
                    <History size={15} />
                    {isQuickArchiveOpen ? '收合歷史備份' : '查看歷史備份'}
                  </button>
                  {isAndroidApp && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={handlePinQuickTextWidget}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.45rem 0.85rem', border: '1px solid var(--border-color)' }}
                    >
                      <Pin size={15} />
                      釘選到桌面
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleSaveQuickText}
                    disabled={isQuickTextSaving}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', padding: '0.45rem 1rem' }}
                  >
                    <Save size={16} />
                    {isQuickTextSaving ? '儲存中...' : '儲存快速記帳文字檔'}
                  </button>
                </div>
              </div>
              {isQuickArchiveOpen && (
                <div style={{ marginTop: '0.35rem', padding: '0.75rem', borderRadius: '0.5rem', background: 'rgba(15, 23, 42, 0.65)', border: '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                      每日 00:00 自動備份歸檔（accounting/快速記帳_歷史備份.txt）
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => handleLoadQuickArchive(true)}
                      disabled={isQuickArchiveLoading}
                      style={{ padding: '0.2rem 0.5rem', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                    >
                      <RefreshCw size={13} className={isQuickArchiveLoading ? 'animate-spin' : ''} />
                      重新載入
                    </button>
                  </div>
                  <pre style={{ margin: 0, maxHeight: '220px', overflowY: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'monospace', fontSize: '0.82rem', lineHeight: 1.5, color: 'var(--text-primary)' }}>
                    {isQuickArchiveLoading
                      ? '載入歷史備份中...'
                      : (quickArchiveText || '尚無每日 00:00 自動歸檔紀錄（每日凌晨 00:00 系統會自動將當日快速記帳內容依日期接續備份於此）。')}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Date Range Filter */}
        <div className="glass-panel accounting-date-range">
          <div className="accounting-date-range-header">
            <span style={{ fontWeight: 'bold' }}>統計區間</span>
            <button
              type="button"
              className={`btn ${!startDate && !endDate ? 'btn-primary' : 'btn-ghost'} accounting-date-range-all-mobile`}
              style={{ fontSize: '0.8rem', padding: '0.25rem 0.6rem' }}
              onClick={() => handleMonthChange('')}
            >
              全部區間
            </button>
          </div>
          <div className="accounting-date-range-inputs">
            <input
              type="date"
              className="input-field accounting-date-input"
              aria-label="統計開始日期"
              value={startDate}
              onChange={(e) => handleDateRangeChange(e.target.value, endDate)}
            />
            <span className="accounting-date-sep">至</span>
            <input
              type="date"
              className="input-field accounting-date-input"
              aria-label="統計結束日期"
              value={endDate}
              onChange={(e) => handleDateRangeChange(startDate, e.target.value)}
            />
          </div>
          <button
            type="button"
            className={`btn ${!startDate && !endDate ? 'btn-primary' : 'btn-ghost'} accounting-date-range-all-desktop`}
            style={{ fontSize: '0.8rem', padding: '0.25rem 0.6rem' }}
            onClick={() => handleMonthChange('')}
          >
            全部區間
          </button>
        </div>

        <div className="glass-panel accounting-stats-box accounting-stats-grid" style={{ padding: '1.5rem' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: 'var(--text-secondary)', fontSize: '0.82rem', marginBottom: '0.25rem' }}>總收入</div>
            <div data-testid="stat-total-income" className="stat-value" style={{ color: '#ef4444' }}>${totalIncome}</div>
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: 'var(--text-secondary)', fontSize: '0.82rem', marginBottom: '0.25rem' }}>明細總支出</div>
            <div data-testid="stat-total-expense" className="stat-value" style={{ color: '#10b981' }}>${totalExpense}</div>
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: 'var(--text-secondary)', fontSize: '0.82rem', marginBottom: '0.25rem' }}>結餘</div>
            <div data-testid="stat-balance" className="stat-value" style={{ color: totalIncome - totalExpense >= 0 ? '#ef4444' : '#10b981' }}>
              ${totalIncome - totalExpense}
            </div>
          </div>
        </div>

        <div className="glass-panel accounting-chart-box accounting-pie-box" style={{ padding: '1.5rem', minHeight: '420px', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>各項支出占比</h3>
            {selectedCategory && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setSelectedCategory(null)}
                style={{ fontSize: '0.8rem', color: 'var(--accent-primary)', padding: '0.2rem 0.5rem' }}
              >
                <FilterX size={14} /> 取消分類 ({selectedCategory})
              </button>
            )}
          </div>
          {pieData.length > 0 ? (() => {
            const pieTotal = pieData.reduce((s, d) => s + d.value, 0);
            const pieOuterRadius = isMobile ? 70 : 95;
            const pieInnerRadius = isMobile ? 44 : 55;
            const renderPieLabel = (props: any) => {
              const { cx, cy, midAngle, outerRadius, percent, name, index } = props;
              const pct = percent || 0;
              if (pct < (isMobile ? 0.06 : 0.04)) return null;
              const RADIAN = Math.PI / 180;
              const labelRadius = outerRadius + (isMobile ? 14 : 20);
              const x = cx + labelRadius * Math.cos(-midAngle * RADIAN);
              const y = cy + labelRadius * Math.sin(-midAngle * RADIAN);
              return (
                <text
                  x={x}
                  y={y}
                  fill={getDistinctColor(index)}
                  textAnchor={x > cx ? 'start' : 'end'}
                  dominantBaseline="central"
                  fontSize={isMobile ? 11 : 12}
                  fontWeight={500}
                >
                  {`${name} ${Math.round(pct * 100)}%`}
                </text>
              );
            };
            return (
            <>
              <div style={{ width: '100%', height: isMobile ? '235px' : '270px', minHeight: 0 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <RePieChart>
                    <Pie 
                      data={pieData} cx="50%" cy="50%" innerRadius={pieInnerRadius} outerRadius={pieOuterRadius} paddingAngle={3} dataKey="value" 
                      isAnimationActive={false}
                      labelLine={false}
                      label={renderPieLabel}
                      onClick={(data: any, index: number) =>
                        handlePieCategoryClick(data?.name || data?.payload?.name || pieData[index]?.name)
                      }
                      style={{ cursor: 'pointer' }}
                    >
                      {pieData.map((entry, idx) => {
                        const isDimmed = Boolean(selectedCategory && entry.name !== selectedCategory);
                        const isSelected = selectedCategory === entry.name;
                        return (
                          <Cell 
                            key={`cell-${entry.name}`} 
                            fill={getDistinctColor(idx)}
                            fillOpacity={isDimmed ? 0.25 : 1}
                            stroke={isSelected ? '#ffffff' : 'none'}
                            strokeWidth={isSelected ? 2 : 0}
                            style={{ cursor: 'pointer' }}
                          />
                        );
                      })}
                    </Pie>
                    <PieTooltip formatter={(value) => `$${value}`} />
                  </RePieChart>
                </ResponsiveContainer>
              </div>
              <div className="pie-category-grid">
                {pieData.map((entry, idx) => {
                  const isSelected = selectedCategory === entry.name;
                  const pct = pieTotal > 0 ? Math.round((entry.value / pieTotal) * 100) : 0;
                  return (
                    <button
                      key={`chip-${entry.name}`}
                      type="button"
                      data-testid="pie-category-chip"
                      data-category={entry.name}
                      title={`${entry.name} $${entry.value} (${pct}%)`}
                      onClick={() => handlePieCategoryClick(entry.name)}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.12rem',
                        minWidth: 0,
                        padding: '0.35rem 0.25rem',
                        borderRadius: '0.6rem',
                        border: isSelected ? '1px solid var(--accent-primary)' : '1px solid rgba(255,255,255,0.12)',
                        backgroundColor: isSelected ? 'rgba(59,130,246,0.22)' : 'rgba(255,255,255,0.06)',
                        color: 'var(--text-primary)',
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', maxWidth: '100%', minWidth: 0 }}>
                        <span style={{ width: '8px', height: '8px', borderRadius: '50%', flexShrink: 0, backgroundColor: getDistinctColor(idx) }} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.75rem' }}>{entry.name}</span>
                      </span>
                      <span style={{ color: 'var(--text-secondary)', fontSize: '0.7rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                        ${entry.value}{isMobile ? ` · ${pct}%` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
            );
          })() : (
             <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>尚無資料</div>
          )}
        </div>

        

      </div>

      {/* Right Column: Stats */}
      <div className="dashboard-stats">
        
        
        <div className="glass-panel accounting-chart-box accounting-trend-box" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <h3 style={{ margin: 0 }}>自訂月度花費趨勢</h3>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <select className="input-field" value={newOptionMatchType} onChange={e => setNewOptionMatchType(e.target.value as 'category'|'note')} style={{ width: 'auto', padding: '0.25rem', fontSize: '0.85rem' }}>
                <option value="note">比對備註</option>
                <option value="category">比對分類</option>
              </select>
              <input type="text" className="input-field" placeholder="新增追蹤 (例: 旅遊)" value={newChartOption} onChange={e => setNewChartOption(e.target.value)} style={{ width: '130px', padding: '0.25rem 0.5rem', fontSize: '0.85rem' }} />
              <button className="btn btn-primary" onClick={handleAddChartOption} style={{ padding: '0.25rem 0.5rem', fontSize: '0.85rem' }}>新增</button>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {chartOptions.map((opt, i) => (
              <label key={opt.id} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', backgroundColor: 'rgba(255,255,255,0.1)', padding: '0.2rem 0.5rem', borderRadius: '1rem', fontSize: '0.8rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={opt.enabled} onChange={() => handleToggleChartOption(opt.id)} style={{ margin: 0 }} />
                <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: opt.enabled ? getDistinctColor(i) : 'gray' }} />
                <span style={{ color: opt.enabled ? 'inherit' : 'gray' }}>{opt.keyword} ({opt.matchType === 'category' ? '分類' : '備註'})</span>
                <button type="button" onClick={(e) => { e.preventDefault(); handleRemoveChartOption(opt.id); }} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', padding: 0, marginLeft: '0.25rem' }}>&times;</button>
              </label>
            ))}
          </div>
          {lineChartData.length > 0 && activeTrendSeries.length > 0 ? (
            <div style={{ flex: 1, minHeight: isMobile ? '220px' : 0, display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              {lineChartData.length === 1 && currentMonth && (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => handleMonthChange('')}
                    style={{ fontSize: '0.75rem', padding: '0.15rem 0.5rem', color: 'var(--accent-primary)' }}
                  >
                    目前僅顯示 {currentMonth} 單月，點此展開全部歷史折線
                  </button>
                </div>
              )}
              <div style={{ flex: 1, minHeight: isMobile ? '200px' : 0 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={lineChartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                    <XAxis dataKey="name" stroke="var(--text-secondary)" fontSize={12} tickMargin={10} />
                    <YAxis stroke="var(--text-secondary)" fontSize={12} width={60} tickFormatter={(value) => `$${value}`} />
                    <LineTooltip contentStyle={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: '0.5rem' }} />
                    <Legend wrapperStyle={{ fontSize: '0.85rem' }} />
                    {activeTrendSeries.map((s) => (
                      <Line
                        key={s.id}
                        type="monotone"
                        dataKey={s.key}
                        name={s.label}
                        stroke={s.color}
                        strokeWidth={2}
                        isAnimationActive={false}
                        dot={{ r: 4 }}
                        activeDot={{ r: 6 }}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)', textAlign: 'center' }}>
              請勾選上方項目，或點擊左側「各項支出占比」任一分類來顯示趨勢
            </div>
          )}
        </div>

        {/* Lists */}
        <div className="glass-panel accounting-list-box" style={{ padding: '1.5rem', flex: 1, minHeight: '300px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0 }}>紀錄明細</h3>
              {selectedCategory && (
                <button className="btn btn-ghost" type="button" onClick={() => setSelectedCategory(null)} style={{ fontSize: '0.8rem', color: 'var(--accent-primary)', display: 'flex', alignItems: 'center', padding: '0.2rem 0.5rem' }}>
                  <FilterX size={14} style={{ marginRight: '0.25rem' }} /> 清除分類 ({selectedCategory})
                </button>
              )}
              {enabledOptions.length > 0 && (
                <button className="btn btn-ghost" type="button" onClick={handleClearTrendOptions} style={{ fontSize: '0.8rem', color: 'var(--accent-primary)', display: 'flex', alignItems: 'center', padding: '0.2rem 0.5rem' }}>
                  <FilterX size={14} style={{ marginRight: '0.25rem' }} /> 取消趨勢篩選 ({enabledOptions.map(o => o.keyword).join('、')})
                </button>
              )}
            </div>
            <input 
              type="text" 
              className="input-field accounting-search-input" 
              placeholder="搜尋關鍵字 (例如：水費)..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          {activeRecords.length === 0 ? (
            <p>本月尚無紀錄。</p>
          ) : (
            <>
              {/* General Records */}
              <div>
                <h4 style={{ color: 'var(--text-secondary)', marginBottom: '0.5rem', fontSize: '0.9rem' }}>
                  一般紀錄 ({sortedGeneralRecords.length})
                </h4>
                {displayGeneralRecords.length === 0 ? <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>無</p> : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    {sortedGeneralRecords.map(r => renderRecordItem(r))}
                  </div>
                )}
              </div>

              {/* Fixed Expenses */}
              {(displayFixedRecords.length > 0 || !selectedCategory) && (
                <div>
                  <h4 style={{ color: 'var(--text-secondary)', marginBottom: '0.5rem', fontSize: '0.9rem', marginTop: '1rem' }}>
                    固定支出 ({sortedFixedRecords.length})
                  </h4>
                  {displayFixedRecords.length === 0 ? <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>無</p> : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                      {sortedFixedRecords.map(r => renderRecordItem(r))}
                    </div>
                  )}
                </div>
              )}

            </>
          )}
        </div>

      </div>

    </div>
    ) : (
      <CreditCardTab />
    )}

            {editingRecord && (
        <EditRecordModal 
          isOpen={true} 
          onClose={() => setEditingRecord(null)} 
          record={editingRecord} 
          onSave={handleSaveEdit} 
        />
      )}
      {token && folderId && (
        <FixedExpensesModal 
          isOpen={isFixedExpensesModalOpen}
          onClose={() => setIsFixedExpensesModalOpen(false)}
          token={token}
          folderId={folderId}
        />
      )}
      {token && folderId && (
        <InstallmentsModal
          isOpen={isInstallmentsModalOpen}
          onClose={() => setIsInstallmentsModalOpen(false)}
          token={token}
          folderId={folderId}
        />
      )}
    </>
  );
}
