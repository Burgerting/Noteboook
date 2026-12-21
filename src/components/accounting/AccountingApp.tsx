import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useAuth } from '../../store/AuthContext';
import {
  syncAllAccountingRecordsWithStats,
  loadAccountingSettingsIncremental,
  getCachedAccountingSnapshot,
  clearLocalAccountingCache,
  saveMonthAccountingRecords,
  saveChartOptions,
  saveTravelTrips,
  saveCategoryBudgets,
  getQuickExpenseTextWithMeta,
  getQuickExpenseArchiveText,
  saveQuickExpenseText,
} from '../../lib/accountingSync';
import type { ChartOption, FixedExpense, Installment, AccountingRecord, SyncRunStats, AccountItem, TravelTripMeta, CategoryBudgets } from '../../lib/accountingSync';
import { DEFAULT_ACCOUNTS } from '../../lib/accountingSync';
import { readFileAsObjectUrl, uploadReceiptImage } from '../../lib/drive';
import { compressImageToJpegBlob, parseReceiptImage } from '../../lib/receiptAi';
import {
  buildExportSummary,
  exportRecordsToCsv,
  exportRecordsToExcel,
  printRecordsReportPdf,
} from '../../lib/accountingExport';
import EditRecordModal from './EditRecordModal';
import { PieChart as RePieChart, Pie, Cell, Tooltip as PieTooltip, ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Legend, Tooltip as LineTooltip } from 'recharts';
import { Trash2, TrendingUp, TrendingDown, RefreshCw, ChevronDown, ChevronRight, ChevronLeft, FilterX, Plus, Settings, Edit2, Save, FileText, Pin, History, AlertTriangle, RotateCcw, X, Wallet, Download, Camera, FileSpreadsheet, Printer, Image as ImageIcon, Target, Sparkles, Loader2 } from 'lucide-react';
import FixedExpensesModal from './FixedExpensesModal';
import InstallmentsModal from './InstallmentsModal';
import AccountsModal from './AccountsModal';
import BudgetsModal from './BudgetsModal';
import AccountingReportTab from './AccountingReportTab';
import CreditCardTab from './CreditCardTab';
import TravelLedgerTab from './TravelLedgerTab';
import { isAndroidNativeApp } from '../../lib/nativeAuth';
import { getQuickAccountingWidgetState, pinQuickAccountingWidget, syncQuickAccountingToWidget, syncAccountingSummaryToWidget } from '../../lib/quickAccountingWidget';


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

const DEFAULT_EXPENSE_CATEGORIES = ['吃飯', '生活', '交通', '社交', '衣著', '設備', '旅遊', '小孩', '玩具', '房租', '貸款', '醫療', '保險', '訂閱', '雜支'];
const DEFAULT_INCOME_CATEGORIES = ['薪資', '被動收入', '獎金', '退稅', '其他收入'];

interface ParsedDetailItem {
  name: string;
  opt?: string;
  qty?: number;
  price?: number;
}

function parseDetailLineObject(raw: string): ParsedDetailItem | null {
  const s = (raw || '').trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return null;
  const nameMatch = s.match(/['"]name['"]\s*:\s*(['"])(.*?)\1/);
  if (!nameMatch) return null;
  const optMatch = s.match(/['"]opt['"]\s*:\s*(['"])(.*?)\1/);
  const qtyMatch = s.match(/['"]qty['"]\s*:\s*(\d+(?:\.\d+)?)/);
  const priceMatch = s.match(/['"]price['"]\s*:\s*(\d+(?:\.\d+)?)/);
  return {
    name: nameMatch[2],
    opt: optMatch?.[2] || undefined,
    qty: qtyMatch ? Number(qtyMatch[1]) : undefined,
    price: priceMatch ? Number(priceMatch[1]) : undefined,
  };
}

interface QuickPreviewItem {
  date: string;
  owner: string;
  desc: string;
  amount: number;
}

function previewQuickTextLines(text: string): QuickPreviewItem[] {
  const out: QuickPreviewItem[] = [];
  if (!text.trim()) return out;
  let currentDate = '';
  let currentOwner = '未指定';
  const dateRe = /(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2})/g;
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    line = line.replace(/\s+/g, ' ');
    const dateMatches = Array.from(line.matchAll(dateRe));
    if (dateMatches.length > 0) {
      const m = dateMatches[0];
      currentDate = m[1].replace(/-/g, '/');
      line = line.replace(dateRe, ' ').trim();
    }
    const ownerSplit = line.split(/(@(?:Enzo|Lily|Milo))/gi);
    for (const segRaw of ownerSplit) {
      const seg = segRaw.trim();
      if (!seg) continue;
      if (/^@(Enzo|Lily|Milo)$/i.test(seg)) {
        const nm = seg.slice(1).toLowerCase();
        currentOwner = nm === 'enzo' ? 'Enzo' : nm === 'lily' ? 'Lily' : 'Milo';
        continue;
      }
      for (const partRaw of seg.split(/[,，、]/)) {
        const part = partRaw.trim();
        if (!part) continue;
        const m = part.match(/^(.+?)\s+(\d+(?:\.\d+)?)\s*(?:元|塊|NTD|NT\$)?$/i);
        if (m) {
          out.push({
            date: currentDate || '未填日期',
            owner: currentOwner,
            desc: m[1].trim(),
            amount: Math.round(Number(m[2])),
          });
        }
      }
    }
  }
  return out;
}

function shiftMonthString(ym: string, delta: number): string {
  if (!/^20\d{2}-\d{2}$/.test(ym)) {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  }
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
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
  const [accounts, setAccounts] = useState<AccountItem[]>(DEFAULT_ACCOUNTS);
  const [travelTrips, setTravelTrips] = useState<TravelTripMeta[]>([]);
  const [categoryBudgets, setCategoryBudgets] = useState<CategoryBudgets>({});
  const [chartOptions, setChartOptions] = useState<ChartOption[]>([]);
  const [newChartOption, setNewChartOption] = useState('');
  const [newOptionMatchType, setNewOptionMatchType] = useState<'category'|'note'>('note');
  const [editingRecord, setEditingRecord] = useState<AccountingRecord | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [syncStats, setSyncStats] = useState<SyncRunStats | null>(null);
  const [isFixedExpensesModalOpen, setIsFixedExpensesModalOpen] = useState(false);
  const [editingFixedId, setEditingFixedId] = useState<string | null>(null);
  const [isInstallmentsModalOpen, setIsInstallmentsModalOpen] = useState(false);
  const [isAccountsModalOpen, setIsAccountsModalOpen] = useState(false);
  const [isBudgetsModalOpen, setIsBudgetsModalOpen] = useState(false);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [isFormExpanded, setIsFormExpanded] = useState(false);
  const [isFixedListExpanded, setIsFixedListExpanded] = useState(true);
  const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState(false);
  const [undoDeletedRecord, setUndoDeletedRecord] = useState<AccountingRecord | null>(null);
  const undoTimerRef = useRef<number | null>(null);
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
  const [category, setCategory] = useState('吃飯');
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [selectedAccount, setSelectedAccount] = useState('');
  const [pendingReceiptFile, setPendingReceiptFile] = useState<File | null>(null);
  const [isParsingReceipt, setIsParsingReceipt] = useState(false);
  const [receiptAiStatus, setReceiptAiStatus] = useState('');
  const receiptInputRef = useRef<HTMLInputElement>(null);
  const quickReceiptInputRef = useRef<HTMLInputElement>(null);
  const bgReceiptTimerRef = useRef<number | null>(null);
  const [viewingReceipt, setViewingReceipt] = useState<{ url: string; name: string } | null>(null);
  const [isLoadingReceiptUrl, setIsLoadingReceiptUrl] = useState(false);
  const getLocalDateStr = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const [note, setNote] = useState('');
  const [date, setDate] = useState(() => getLocalDateStr());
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
  const [activeTab, setActiveTab] = useState<'general'|'report'|'travel'|'credit_card'>('general');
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
      setAccounts(settingsRes.accounts);
      setTravelTrips(settingsRes.travelTrips);
      setCategoryBudgets(settingsRes.categoryBudgets || {});
      lastSyncAtRef.current = Date.now();
    } catch (e) {
      console.error(e);
      if (!silent) alert('同步資料失敗');
    } finally {
      setHasLoadedOnce(true);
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
      setAccounts(snap.accounts);
      setTravelTrips(snap.travelTrips);
      setCategoryBudgets(snap.categoryBudgets || {});
      setHasLoadedOnce(true);
    } else {
      setRecords([]);
      recordsRef.current = [];
      setFixedExpenses([]);
      setInstallments([]);
      setChartOptions([]);
      setAccounts(DEFAULT_ACCOUNTS);
      setTravelTrips([]);
      setHasLoadedOnce(false);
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
    if (!isAndroidApp || !folderId || !hasLoadedOnce) return;
    const todayStr = getLocalDateStr();
    const ym = todayStr.substring(0, 7);
    let monthGeneralExpense = 0;
    let monthFixedExpense = 0;
    let todayExpense = 0;
    let monthIncome = 0;

    for (const r of records) {
      if (r.isDeleted) continue;
      if (r.date.startsWith(ym)) {
        if (r.type === 'expense') {
          monthGeneralExpense += r.amount;
          if (r.date === todayStr) todayExpense += r.amount;
        } else if (r.type === 'income') {
          monthIncome += r.amount;
        }
      }
    }
    for (const f of fixedExpenses) {
      if ((!f.startDate || f.startDate <= ym) && (!f.endDate || ym <= f.endDate)) {
        if ((f.type || 'expense') === 'income') monthIncome += f.amount;
        else monthFixedExpense += f.amount;
      }
    }
    for (const inst of installments) {
      if (ym < inst.startDate) continue;
      const start = new Date(`${inst.startDate}-01`);
      const cur = new Date(`${ym}-01`);
      const months = (cur.getFullYear() - start.getFullYear()) * 12 + (cur.getMonth() - start.getMonth()) + 1;
      if (months > 0 && months <= inst.terms) {
        monthFixedExpense += Math.round((inst.totalAmount * (1 + (inst.interestRate || 0) / 100)) / inst.terms);
      }
    }

    syncAccountingSummaryToWidget({
      summaryMonth: ym,
      monthGeneralExpense,
      monthFixedExpense,
      todayExpense,
      monthIncome,
      monthBalance: monthIncome - (monthGeneralExpense + monthFixedExpense),
    });
  }, [isAndroidApp, folderId, hasLoadedOnce, records, fixedExpenses, installments]);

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

  const submitReceiptInBackground = async (
    file: File,
    options?: {
      presetAmount?: number;
      presetDate?: string;
      presetCategory?: string;
      presetNote?: string;
      presetAccount?: string;
      presetType?: 'income' | 'expense';
      isQuickHeader?: boolean;
    }
  ) => {
    const recordId = crypto.randomUUID();
    const hasPresetAmt = Boolean(options?.presetAmount && options.presetAmount > 0);
    const fallbackDate = options?.isQuickHeader ? getLocalDateStr() : (options?.presetDate || date || getLocalDateStr());
    const rawCat = options?.presetCategory || category || '吃飯';
    const fallbackType: 'income' | 'expense' = options?.isQuickHeader ? 'expense' : (options?.presetType || 'expense');
    const fallbackCategory = (fallbackType === 'expense' && DEFAULT_INCOME_CATEGORIES.includes(rawCat)) ? '吃飯' : rawCat;
    const cleanPresetNote = options?.presetNote?.trim() || '';
    const initialNote = hasPresetAmt
      ? (cleanPresetNote || '⏳ 上傳發票照片中...')
      : (cleanPresetNote
          ? (cleanPresetNote.includes('待AI辨識發票') ? cleanPresetNote : `【待AI辨識發票】${cleanPresetNote}`)
          : `【待AI辨識發票】${file.name}`);

    const placeholder: AccountingRecord = {
      id: recordId,
      date: fallbackDate,
      type: fallbackType,
      amount: hasPresetAmt ? Math.round(options!.presetAmount!) : 0,
      category: fallbackCategory,
      note: initialNote,
      timestamp: Date.now(),
      isFixed: false,
      isCreditCard: false,
      creator: userInfo?.name || undefined,
      account: options?.presetAccount || selectedAccount.trim() || undefined,
    };

    const nextWithPlaceholder = [placeholder, ...recordsRef.current];
    recordsRef.current = nextWithPlaceholder;
    setRecords(nextWithPlaceholder);

    if (bgReceiptTimerRef.current) window.clearTimeout(bgReceiptTimerRef.current);
    setReceiptAiStatus(
      hasPresetAmt
        ? '⏳ 紀錄已新增，發票照片背景上傳中...'
        : '📸 照片壓縮與背景上傳中（存檔後將由 NAS 凌晨 02:00 統一打包 AI 辨識，節省額度）'
    );

    let receiptFileId: string | undefined;
    let receiptFileName: string | undefined;
    if (token && folderId) {
      try {
        const compressed = await compressImageToJpegBlob(file).catch(() => undefined);
        const uploaded = await uploadReceiptImage(token, folderId, file, compressed);
        receiptFileId = uploaded.fileId;
        receiptFileName = uploaded.fileName;
      } catch (err) {
        console.error('Background receipt upload failed:', err);
      }
    }

    const finalNote = hasPresetAmt
      ? cleanPresetNote
      : (receiptFileId ? initialNote : `⚠️ 照片上傳失敗（${file.name}）`);

    const finalizedRecord: AccountingRecord = {
      ...placeholder,
      note: finalNote,
      timestamp: Date.now(),
      receiptFileId,
      receiptFileName,
    };

    const updated = recordsRef.current.map((r) => (r.id === recordId ? finalizedRecord : r));
    recordsRef.current = updated;
    setRecords(updated);

    if (token && folderId && (receiptFileId || hasPresetAmt)) {
      try {
        const targetMonth = fallbackDate.substring(0, 7);
        const targetMonthRecords = updated.filter((r) => r.date.startsWith(targetMonth));
        await saveMonthAccountingRecords(token, folderId, targetMonth, targetMonthRecords);
      } catch (err) {
        console.error('Save month records after receipt upload failed:', err);
      }
    }

    if (hasPresetAmt) {
      setReceiptAiStatus(
        receiptFileId ? '✨ 發票照片已於背景上傳完成' : '⚠️ 紀錄已存，但照片上傳失敗'
      );
    } else if (receiptFileId) {
      setReceiptAiStatus('📸 發票照片已存檔，NAS 凌晨 02:00 排程將一次打包辨識並補齊金額！');
    } else {
      setReceiptAiStatus('⚠️ 發票照片上傳失敗，請確認網路後於明細補傳');
    }
    bgReceiptTimerRef.current = window.setTimeout(() => setReceiptAiStatus(''), 5500);
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmt = Number(amount);
    const hasValidAmt = Boolean(amount && !isNaN(numericAmt) && numericAmt > 0);
    if (!hasValidAmt && !pendingReceiptFile) return;

    const type: 'income' | 'expense' = recordType === 'income' ? 'income' : 'expense';
    const fileToProcess = pendingReceiptFile;
    const curDate = date;
    const curCategory = category;
    const curNote = note.trim();
    const curAccount = selectedAccount.trim();

    // Reset form immediately so user never waits
    setAmount('');
    setNote('');
    setPendingReceiptFile(null);
    if (receiptInputRef.current) receiptInputRef.current.value = '';

    if (fileToProcess) {
      void submitReceiptInBackground(fileToProcess, {
        presetAmount: hasValidAmt ? numericAmt : undefined,
        presetDate: curDate,
        presetCategory: curCategory,
        presetNote: curNote || undefined,
        presetAccount: curAccount || undefined,
        presetType: type,
      });
      return;
    }

    const newRecord: AccountingRecord = {
      id: crypto.randomUUID(),
      date: curDate,
      type,
      amount: numericAmt,
      category: curCategory,
      note: curNote,
      timestamp: Date.now(),
      isFixed: false,
      isCreditCard: false,
      creator: userInfo?.name || undefined,
      account: curAccount || undefined,
    };

    const targetMonth = curDate.substring(0, 7);
    const updatedRecords = [newRecord, ...recordsRef.current];
    recordsRef.current = updatedRecords;
    setRecords(updatedRecords);

    if (token && folderId) {
      const targetMonthRecords = updatedRecords.filter(r => r.date.startsWith(targetMonth));
      saveMonthAccountingRecords(token, folderId, targetMonth, targetMonthRecords).catch((err) => {
        console.error('Failed to save accounting record:', err);
      });
    }
  };

  const handleReceiptFileSelected = (file: File | null) => {
    setPendingReceiptFile(file);
    if (!file) {
      setReceiptAiStatus('');
      return;
    }
    setReceiptAiStatus('已附加照片！按下方按鈕先存照片（由 NAS 凌晨統一 AI 辨識），或點「立即辨識」');
  };

  const handlePreviewReceiptAi = async (file: File) => {
    if (!token) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setReceiptAiStatus('離線中，照片將隨紀錄附加儲存（可手動填寫金額）');
      return;
    }

    setIsParsingReceipt(true);
    setReceiptAiStatus('AI 正在辨識發票金額與明細...');
    try {
      const res = await parseReceiptImage(token, file, availableCategories);
      if (res.amount && res.amount > 0) {
        setAmount(String(Math.round(res.amount)));
        setRecordType('expense');
      }
      if (res.date && /^\d{4}-\d{2}-\d{2}$/.test(res.date)) {
        setDate(res.date);
      }
      if (res.category && availableCategories.includes(res.category)) {
        setCategory(res.category);
        setIsCustomCategory(false);
      }
      if (res.note) {
        setNote(res.note);
      }
      setReceiptAiStatus('✨ AI 已自動填入，請確認金額與分類後按「確認新增紀錄」');
    } catch (err) {
      console.warn('Receipt AI parse failed:', err);
      setReceiptAiStatus('無法自動辨識（可手動填寫，或直接先傳照片）');
    } finally {
      setIsParsingReceipt(false);
    }
  };

  const handleOpenReceipt = async (r: AccountingRecord) => {
    if (!r.receiptFileId || !token) return;
    setIsLoadingReceiptUrl(true);
    try {
      const url = await readFileAsObjectUrl(token, r.receiptFileId);
      if (!url) {
        alert('找不到發票照片檔案');
        return;
      }
      setViewingReceipt({ url, name: r.receiptFileName || `${r.date} ${r.category} 發票` });
    } catch (err) {
      console.error('Failed opening receipt:', err);
      alert('無法載入發票照片，請稍後重試');
    } finally {
      setIsLoadingReceiptUrl(false);
    }
  };

  const handleCloseReceipt = () => {
    if (viewingReceipt?.url?.startsWith('blob:')) {
      URL.revokeObjectURL(viewingReceipt.url);
    }
    setViewingReceipt(null);
  };

  // Dynamic Generation of Fixed Expenses & Installments (memoized)
  const validYmRegex = /^20\d{2}-\d{2}$/;
  const dynamicFixedRecords = useMemo<AccountingRecord[]>(() => {
    const out: AccountingRecord[] = [];
    let targetMonths: string[] = [];
    if (currentMonth && validYmRegex.test(currentMonth)) {
      targetMonths = [currentMonth];
    } else {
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
      const [yStr, mStr] = ym.split('-');
      const daysInMonth = new Date(Number(yStr), Number(mStr), 0).getDate();
      // Fixed Expenses
      const validFixed = fixedExpenses.filter(f => (!f.startDate || f.startDate <= ym) && (!f.endDate || ym <= f.endDate));
      for (const f of validFixed) {
        const clampedDay = Math.min(Math.max(1, f.deductionDate || 1), daysInMonth);
        const day = String(clampedDay).padStart(2, '0');
        out.push({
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

          out.push({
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
    return out;
  }, [currentMonth, records, fixedExpenses, installments, startDate, endDate]);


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
    setUndoDeletedRecord(target);
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    undoTimerRef.current = window.setTimeout(() => setUndoDeletedRecord(null), 6500);
  };

  const handleUndoDelete = async () => {
    if (!undoDeletedRecord) return;
    const target = undoDeletedRecord;
    setUndoDeletedRecord(null);
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    const targetMonth = target.date.substring(0, 7);
    const updatedRecords = recordsRef.current.map(r =>
      r.id === target.id ? { ...r, isDeleted: false, timestamp: Date.now() } : r
    );
    setRecords(updatedRecords);
    if (token && folderId) {
      const targetMonthRecords = updatedRecords.filter(r => r.date.startsWith(targetMonth));
      await saveMonthAccountingRecords(token, folderId, targetMonth, targetMonthRecords);
    }
  };

  const handleDeduplicateGroup = async (groupRecords: AccountingRecord[]) => {
    if (groupRecords.length < 2) return;
    // Prefer keeping records with invoice # or structured details or earliest timestamp
    const ranked = [...groupRecords].sort((a, b) => {
      const score = (x: AccountingRecord) =>
        (Array.isArray(x.details) && x.details.length > 0 ? 4 : 0) +
        (/#[A-Z0-9]+/.test(x.note || '') ? 2 : 0) +
        (x.note?.includes('發票') || x.note?.includes('蝦皮') ? 1 : 0);
      const diff = score(b) - score(a);
      return diff !== 0 ? diff : (a.timestamp || 0) - (b.timestamp || 0);
    });
    const toDeleteIds = new Set(ranked.slice(1).map(r => r.id));
    const affectedMonths = new Set(ranked.slice(1).map(r => r.date.substring(0, 7)));
    const ts = Date.now();
    const updatedRecords = records.map(r =>
      toDeleteIds.has(r.id) ? { ...r, isDeleted: true, timestamp: ts } : r
    );
    setRecords(updatedRecords);
    if (token && folderId) {
      for (const ym of affectedMonths) {
        const monthRecs = updatedRecords.filter(r => r.date.startsWith(ym));
        await saveMonthAccountingRecords(token, folderId, ym, monthRecs);
      }
    }
  };

  const handleMarkGroupNotDuplicate = async (groupRecords: AccountingRecord[]) => {
    if (groupRecords.length < 2) return;
    const targetIds = new Set(groupRecords.map(r => r.id));
    const affectedMonths = new Set(groupRecords.map(r => r.date.substring(0, 7)));
    const ts = Date.now();
    const updatedRecords = records.map(r =>
      targetIds.has(r.id) ? { ...r, dedupIgnored: true, timestamp: ts } : r
    );
    setRecords(updatedRecords);
    if (token && folderId) {
      for (const ym of affectedMonths) {
        const monthRecs = updatedRecords.filter(r => r.date.startsWith(ym));
        await saveMonthAccountingRecords(token, folderId, ym, monthRecs);
      }
    }
  };

  const handleSaveTravelTrips = async (nextTrips: TravelTripMeta[]) => {
    setTravelTrips(nextTrips);
    if (token && folderId) {
      await saveTravelTrips(token, folderId, nextTrips);
    }
  };

  const stripTravelNotePrefix = (rawNote: string) => {
    let s = (rawNote || '').trim();
    while (true) {
      const next = s.replace(/^\d{4}-\d{2}\s+[^｜\n]+｜\s*/, '').trim();
      if (next === s) return next;
      s = next;
    }
  };

  const applyTravelNotePrefix = (rawNote: string, tripTitle: string) => {
    const shortTitle = (tripTitle || '').replace(/（\d+天）$/, '').trim();
    const base = stripTravelNotePrefix(rawNote);
    if (!shortTitle) return base;
    return base ? `${shortTitle}｜${base}` : shortTitle;
  };

  const handleUpdateRecordTravel = async (
    targetRec: AccountingRecord,
    patch: Partial<Pick<AccountingRecord, 'tripId' | 'tripName' | 'travelSubCategory' | 'tripExcluded'>>
  ) => {
    const ts = Date.now();
    const updatedRecords = records.map(r => {
      if (r.id !== targetRec.id) return r;
      let nextNote = r.note || '';
      if (patch.tripExcluded) {
        nextNote = stripTravelNotePrefix(nextNote);
      } else if (patch.tripId || patch.tripName) {
        const nextTitle =
          patch.tripName ||
          travelTrips.find(t => t.id === (patch.tripId || r.tripId))?.title ||
          r.tripName ||
          '';
        if (nextTitle) {
          nextNote = applyTravelNotePrefix(nextNote, nextTitle);
        }
      }
      return { ...r, ...patch, note: nextNote, timestamp: ts };
    });
    setRecords(updatedRecords);
    if (token && folderId) {
      const ym = targetRec.date.substring(0, 7);
      const monthRecs = updatedRecords.filter(r => r.date.startsWith(ym));
      await saveMonthAccountingRecords(token, folderId, ym, monthRecs);
    }
  };

  const activeRecords = useMemo(
    () => [...records.filter(r => !r.isDeleted), ...dynamicFixedRecords],
    [records, dynamicFixedRecords]
  );
  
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
  const filteredActiveRecords = useMemo(() => activeRecords.filter(r => {
    if (startDate && r.date < startDate) return false;
    if (endDate && r.date > endDate) return false;
    
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return r.category.toLowerCase().includes(q) || getRecordSearchableText(r).toLowerCase().includes(q);
  }), [activeRecords, startDate, endDate, searchQuery]);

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
  
  const todayIso = getLocalDateStr();

  const renderRecordItem = (r: AccountingRecord) => {
    const details = Array.isArray(r.details) ? r.details.filter(Boolean) : [];
    const noteStr = r.note || '';
    const isCollapsible = details.length > 0 || noteStr.includes('\n') || noteStr.length > 26;
    const isExpanded = expandedRecordIds.has(r.id);
    const isFuture = r.date > todayIso;
    const isFixedTemplateRow = r.id.startsWith('fixed-');
    const fixedTemplateId = isFixedTemplateRow ? r.id.replace(/^fixed-/, '').replace(/-\d{4}-\d{2}$/, '') : '';

    return (
      <div key={r.id} className="record-item">
        <div className="record-item-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0, flexWrap: 'wrap' }}>
            {r.type === 'income' ? <TrendingUp size={16} color="var(--success)" style={{ flexShrink: 0 }} /> : <TrendingDown size={16} color="var(--danger)" style={{ flexShrink: 0 }} />}
            <strong style={{ whiteSpace: 'nowrap' }}>{r.category}</strong>
            <span style={{ color: 'var(--text-secondary)', fontSize: '0.78rem', whiteSpace: 'nowrap' }}>{r.date}</span>
            {isFuture && (
              <span style={{ fontSize: '0.68rem', padding: '1px 6px', borderRadius: '999px', backgroundColor: 'var(--accent-gold-soft)', color: 'var(--warning)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                預定
              </span>
            )}
          </div>
          <div className="record-item-actions">
            <span style={{ fontWeight: 'bold', color: r.type === 'income' ? 'var(--success)' : 'var(--text-primary)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
              {r.type === 'income' && r.amount >= 0 ? `+$${r.amount.toLocaleString()}` : r.amount < 0 ? `-$${Math.abs(r.amount).toLocaleString()}` : `$${r.amount.toLocaleString()}`}
            </span>
            {!r.isFixed && (
              <>
                <button type="button" className="btn btn-ghost" style={{ padding: '0.25rem' }} onClick={() => setEditingRecord(r)} aria-label="編輯紀錄">
                  <Edit2 size={16} color="var(--accent-primary)" />
                </button>
                <button type="button" className="btn btn-ghost" style={{ padding: '0.25rem' }} onClick={() => handleDelete(r.id)} aria-label="刪除紀錄">
                  <Trash2 size={16} color="var(--danger)" />
                </button>
              </>
            )}
            {isFixedTemplateRow && fixedTemplateId && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '0.25rem' }}
                onClick={() => {
                  setEditingFixedId(fixedTemplateId);
                  setIsFixedExpensesModalOpen(true);
                }}
                title="編輯此固定支出規則"
                aria-label="編輯固定支出規則"
              >
                <Edit2 size={15} color="var(--accent-primary)" />
              </button>
            )}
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
              {r.account && (
                <span style={{ flexShrink: 0, color: 'var(--text-secondary)', fontSize: '0.71rem', backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border-color)', padding: '0 5px', borderRadius: '4px' }}>
                  {r.account}
                </span>
              )}
              {r.tripId && !r.tripExcluded && (
                <span style={{ flexShrink: 0, color: 'var(--accent-primary)', fontSize: '0.71rem', backgroundColor: 'var(--accent-soft)', border: '1px solid var(--border-color)', padding: '0 5px', borderRadius: '4px' }}>
                  ✈️ {(travelTrips.find(t => t.id === r.tripId)?.title || r.tripName || '旅遊').replace(/（\d+天）$/, '').trim()} · {r.travelSubCategory || '旅遊'}
                </span>
              )}
              {r.receiptFileId && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => handleOpenReceipt(r)}
                  disabled={isLoadingReceiptUrl}
                  style={{ flexShrink: 0, padding: '1px 6px', fontSize: '0.72rem', color: 'var(--accent-primary)', border: '1px solid var(--border-color)', borderRadius: '10px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                >
                  <ImageIcon size={12} /> 發票照片
                </button>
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
              )}
            </div>
            {isExpanded && details.length > 0 && (
              <div style={{
                marginTop: '0.45rem',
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
              }}>
                {details.map((line, idx) => {
                  const parsed = parseDetailLineObject(line);
                  if (!parsed) {
                    return <div key={idx}>{line}</div>;
                  }
                  return (
                    <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem', borderBottom: idx < details.length - 1 ? '1px dashed var(--border-color)' : 'none', paddingBottom: idx < details.length - 1 ? '0.25rem' : 0 }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <span style={{ fontWeight: 500 }}>{parsed.name}</span>
                        {parsed.opt && (
                          <span style={{ marginLeft: '0.35rem', fontSize: '0.72rem', padding: '1px 5px', borderRadius: '4px', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)', border: '1px solid var(--border-color)' }}>
                            {parsed.opt}
                          </span>
                        )}
                      </div>
                      <span style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums', color: 'var(--text-secondary)', fontWeight: 600 }}>
                        {parsed.qty ? `×${parsed.qty} ` : ''}{parsed.price !== undefined ? `$${parsed.price.toLocaleString()}` : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };
  
  const pieExpenses = recordsAfterTrendFilter.filter(r => r.type === 'expense');
  const periodExpenses = recordsAfterTrendFilter.filter(r => r.type === 'expense');
  const periodIncomes = recordsAfterTrendFilter.filter(r => r.type === 'income');

  const generalExpense = periodExpenses.filter(r => !r.isFixed).reduce((sum, r) => sum + r.amount, 0);
  const fixedExpenseTotal = periodExpenses.filter(r => r.isFixed).reduce((sum, r) => sum + r.amount, 0);
  const totalExpense = generalExpense + fixedExpenseTotal;

  const positiveIncome = periodIncomes.filter(r => r.amount >= 0).reduce((sum, r) => sum + r.amount, 0);
  const negativeIncome = periodIncomes.filter(r => r.amount < 0).reduce((sum, r) => sum + r.amount, 0);
  const totalIncome = positiveIncome + negativeIncome;
  const selectedCategorySum = selectedCategory
    ? linkedRecords.reduce((sum, r) => sum + (r.type === 'expense' ? r.amount : 0), 0)
    : 0;

  // Duplicate groups among active general records matching (date, type, amount, category), excluding pending-AI placeholders
  const duplicateGroups = useMemo(() => {
    const duplicateMap = new Map<string, AccountingRecord[]>();
    activeRecords
      .filter(r => !r.isFixed && !r.dedupIgnored && !(r.amount === 0 && (r.note || '').includes('待AI辨識發票')))
      .forEach(r => {
        const key = `${r.date}|${r.type}|${r.amount}|${r.category}`;
        const arr = duplicateMap.get(key) || [];
        arr.push(r);
        duplicateMap.set(key, arr);
      });
    return Array.from(duplicateMap.values()).filter(g => g.length >= 2);
  }, [activeRecords]);

  // Group by category for pie chart (reflects date range, search, and checked trend options; highlights selectedCategory)
  const expenseByCategory = pieExpenses.reduce((acc, curr) => {
    const cat = curr.category || '未分類';
    acc[cat] = (acc[cat] || 0) + curr.amount;
    return acc;
  }, {} as Record<string, number>);
  
  const pieData = Object.entries(expenseByCategory)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  // Line Chart Data Logic: links with selectedCategory AND checked chartOptions; defaults to 6-month total expense curve
  const isDefaultExpenseTrend = enabledOptions.length === 0 && !selectedCategory;
  const recordsForLineChart = isDefaultExpenseTrend
    ? records.filter(r => !r.isDeleted && r.type === 'expense')
    : (selectedCategory
      ? filteredActiveRecords.filter(r => r.category === selectedCategory)
      : filteredActiveRecords);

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
        : [{
            id: 'default-monthly-expense',
            key: '月度總支出',
            label: '月度總支出（含一般支出，不含固定）',
            color: getDistinctColor(0),
            match: (r: AccountingRecord) => r.type === 'expense',
          }];

  const monthMap: Record<string, any> = {};
  recordsForLineChart.forEach(r => {
    const ym = r.date.substring(0, 7);
    if (!validYmRegex.test(ym)) return;
    if (isDefaultExpenseTrend && currentMonth && ym > currentMonth) return;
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
  const sortedTrendAll = Object.values(monthMap).sort((a: any, b: any) => a.name.localeCompare(b.name));
  const lineChartData = isDefaultExpenseTrend && currentMonth ? sortedTrendAll.slice(-6) : sortedTrendAll;
  const trendPeak = (() => {
    if (lineChartData.length === 0 || activeTrendSeries.length === 0) return null;
    const primaryKey = activeTrendSeries[0].key;
    let best = lineChartData[0];
    for (const row of lineChartData) {
      if ((row[primaryKey] || 0) > (best[primaryKey] || 0)) best = row;
    }
    return best ? { name: best.name as string, value: Number(best[primaryKey] || 0), series: activeTrendSeries[0].label } : null;
  })();

  const availableCategories = Array.from(
    new Set([
      ...(recordType === 'income' ? DEFAULT_INCOME_CATEGORIES : DEFAULT_EXPENSE_CATEGORIES),
      ...records.filter(r => !r.isDeleted && r.type === recordType && r.category).map(r => r.category),
    ])
  );
  const quickPreviewItems = previewQuickTextLines(quickText);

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
    <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1.5rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', flexWrap: 'wrap' }}>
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
        onClick={() => setActiveTab('report')} 
        style={{ 
          background: 'none', border: 'none', padding: '0.5rem 1rem', fontSize: '1rem', cursor: 'pointer',
          color: activeTab === 'report' ? 'var(--accent-primary)' : 'var(--text-secondary)',
          borderBottom: activeTab === 'report' ? '2px solid var(--accent-primary)' : '2px solid transparent',
          fontWeight: activeTab === 'report' ? 'bold' : 'normal'
        }}
      >
        月報／年報
      </button>
      <button 
        onClick={() => setActiveTab('travel')} 
        style={{ 
          background: 'none', border: 'none', padding: '0.5rem 1rem', fontSize: '1rem', cursor: 'pointer',
          color: activeTab === 'travel' ? 'var(--accent-primary)' : 'var(--text-secondary)',
          borderBottom: activeTab === 'travel' ? '2px solid var(--accent-primary)' : '2px solid transparent',
          fontWeight: activeTab === 'travel' ? 'bold' : 'normal'
        }}
      >
        ✈️ 旅遊帳本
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
              <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.4rem', border: '1px solid var(--border-color)' }}
                  onClick={() => handleMonthChange(shiftMonthString(currentMonth, -1))}
                  title="上個月"
                  aria-label="上個月"
                >
                  <ChevronLeft size={16} />
                </button>
                <input 
                  type="month" 
                  className="input-field" 
                  style={{ width: 'auto' }}
                  value={currentMonth}
                  onChange={(e) => handleMonthChange(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.4rem', border: '1px solid var(--border-color)' }}
                  onClick={() => handleMonthChange(shiftMonthString(currentMonth, 1))}
                  title="下個月"
                  aria-label="下個月"
                >
                  <ChevronRight size={16} />
                </button>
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
                <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', padding: '0.2rem 0.5rem', borderRadius: '999px', backgroundColor: 'var(--bg-subtle)' }}>
                  {syncStats.mode === 'full'
                    ? `已完整同步 ${syncStats.totalFiles} 檔`
                    : syncStats.downloadedFiles === 0
                      ? `已是最新 (快取 ${syncStats.totalFiles} 檔)`
                      : `已增量更新 ${syncStats.downloadedFiles}/${syncStats.totalFiles} 檔`}
                </span>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', position: 'relative' }}>
            <button className="btn btn-ghost" onClick={() => setIsAccountsModalOpen(true)} style={{ fontSize: '0.86rem', padding: '0.4rem 0.65rem' }}>
              <Wallet size={15} /> 帳戶管理
            </button>
            <button className="btn btn-ghost" onClick={() => setIsBudgetsModalOpen(true)} style={{ fontSize: '0.86rem', padding: '0.4rem 0.65rem' }}>
              <Target size={15} /> 預算設定
            </button>
            <button className="btn btn-ghost" onClick={() => setIsFixedExpensesModalOpen(true)} style={{ fontSize: '0.86rem', padding: '0.4rem 0.65rem' }}>
              <Settings size={15} /> 管理固定支出
            </button>
            <button className="btn btn-ghost" onClick={() => setIsInstallmentsModalOpen(true)} style={{ fontSize: '0.86rem', padding: '0.4rem 0.65rem' }}>
              <Settings size={15} /> 管理分期
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setIsExportMenuOpen(prev => !prev)}
              style={{ fontSize: '0.86rem', padding: '0.4rem 0.7rem', border: '1px solid var(--border-color)' }}
            >
              <Download size={15} /> 匯出帳本
            </button>
            {isExportMenuOpen && (
              <div
                className="glass-panel"
                style={{
                  position: 'absolute',
                  top: '100%',
                  right: 0,
                  marginTop: '0.4rem',
                  padding: '0.55rem',
                  minWidth: '215px',
                  zIndex: 50,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.3rem',
                }}
              >
                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', padding: '0.15rem 0.45rem' }}>
                  目前檢視區間（{linkedRecords.length} 筆）
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start', padding: '0.4rem 0.6rem', fontSize: '0.82rem' }}
                  onClick={() => {
                    const label = currentMonth || `${startDate || '起始'}~${endDate || '最新'}`;
                    exportRecordsToCsv(linkedRecords, `JunHouse_${label}_明細.csv`);
                    setIsExportMenuOpen(false);
                  }}
                >
                  <Download size={14} /> 匯出目前區間 CSV
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start', padding: '0.4rem 0.6rem', fontSize: '0.82rem' }}
                  onClick={() => {
                    const label = currentMonth || `${startDate || '起始'}~${endDate || '最新'}`;
                    exportRecordsToExcel(linkedRecords, buildExportSummary(label, linkedRecords), `JunHouse_${label}_報表.xls`);
                    setIsExportMenuOpen(false);
                  }}
                >
                  <FileSpreadsheet size={14} /> 匯出目前區間 Excel
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start', padding: '0.4rem 0.6rem', fontSize: '0.82rem' }}
                  onClick={() => {
                    const label = currentMonth || `${startDate || '起始'}~${endDate || '最新'}`;
                    printRecordsReportPdf(linkedRecords, buildExportSummary(label, linkedRecords), `JunHouse ${label} 收支報表`);
                    setIsExportMenuOpen(false);
                  }}
                >
                  <Printer size={14} /> 列印 / 存成 PDF
                </button>
                <div style={{ borderTop: '1px solid var(--border-color)', margin: '0.2rem 0' }} />
                <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', padding: '0.15rem 0.45rem' }}>
                  完整歷史（全部一般紀錄）
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start', padding: '0.4rem 0.6rem', fontSize: '0.82rem' }}
                  onClick={() => {
                    const allGeneral = records.filter(r => !r.isDeleted).sort((a, b) => b.date.localeCompare(a.date));
                    exportRecordsToCsv(allGeneral, 'JunHouse_全部歷史_帳本.csv');
                    setIsExportMenuOpen(false);
                  }}
                >
                  <Download size={14} /> 匯出全部歷史 CSV
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ justifyContent: 'flex-start', padding: '0.4rem 0.6rem', fontSize: '0.82rem' }}
                  onClick={() => {
                    const allGeneral = records.filter(r => !r.isDeleted).sort((a, b) => b.date.localeCompare(a.date));
                    exportRecordsToExcel(allGeneral, buildExportSummary('全部歷史（一般紀錄）', allGeneral), 'JunHouse_全部歷史_報表.xls');
                    setIsExportMenuOpen(false);
                  }}
                >
                  <FileSpreadsheet size={14} /> 匯出全部歷史 Excel
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Add Form */}
        <div className="glass-panel accounting-form" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div 
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', gap: '0.5rem', flexWrap: 'wrap' }}
            onClick={() => setIsFormExpanded(!isFormExpanded)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {isFormExpanded ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
              <h3 style={{ margin: 0 }}>新增紀錄</h3>
            </div>
            <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <input
                ref={quickReceiptInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void submitReceiptInBackground(file, { isQuickHeader: true });
                  if (quickReceiptInputRef.current) quickReceiptInputRef.current.value = '';
                }}
              />
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => quickReceiptInputRef.current?.click()}
                style={{ padding: '0.32rem 0.65rem', fontSize: '0.78rem', border: '1px solid var(--accent-primary)', color: 'var(--accent-primary)' }}
                title="選擇或拍攝發票照片後先上傳存檔，由 NAS 凌晨 02:00 排程統一打包 AI 辨識（節省額度）"
              >
                <Camera size={14} /> 拍照先傳
              </button>
            </div>
          </div>
          {!isFormExpanded && receiptAiStatus && (
            <div style={{ fontSize: '0.78rem', color: 'var(--accent-primary)', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <Sparkles size={13} />
              <span>{receiptAiStatus}</span>
            </div>
          )}
          {isFormExpanded && (
            <form onSubmit={handleAdd} style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }}>
          <div className="accounting-form-row">
            <select className="input-field" value={recordType} onChange={e => {
              const val = e.target.value as 'expense' | 'income';
              setRecordType(val);
              setIsCustomCategory(false);
              setCategory(val === 'income' ? '薪資' : '吃飯');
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              <input type="number" className="input-field" placeholder={pendingReceiptFile ? '可留空由 AI 自動辨識金額' : '請輸入金額（例：150）'} value={amount} onChange={e => setAmount(e.target.value)} required={!pendingReceiptFile} />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                {[50, 100, 200, 500, 1000].map(val => (
                  <button
                    key={val}
                    type="button"
                    className="btn btn-ghost"
                    data-testid={`quick-amt-${val}`}
                    onClick={() => setAmount(prev => String((Number(prev) || 0) + val))}
                    style={{ padding: '0.18rem 0.48rem', fontSize: '0.72rem', border: '1px solid var(--border-color)', borderRadius: '999px' }}
                  >
                    +{val}
                  </button>
                ))}
                {amount && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setAmount('')}
                    style={{ padding: '0.18rem 0.45rem', fontSize: '0.72rem', color: 'var(--danger)' }}
                  >
                    歸零
                  </button>
                )}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <select
                className="input-field"
                value={isCustomCategory ? '__custom__' : (availableCategories.includes(category) ? category : '__custom__')}
                onChange={e => {
                  if (e.target.value === '__custom__') {
                    setIsCustomCategory(true);
                    setCategory('');
                  } else {
                    setIsCustomCategory(false);
                    setCategory(e.target.value);
                  }
                }}
              >
                {availableCategories.map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
                <option value="__custom__">＋ 自訂分類...</option>
              </select>
              {isCustomCategory && (
                <input
                  type="text"
                  className="input-field"
                  placeholder="輸入自訂分類名稱"
                  value={category}
                  onChange={e => setCategory(e.target.value)}
                  required
                />
              )}
            </div>
          </div>
          <div className="accounting-form-row">
            <select
              className="input-field"
              aria-label="付款帳戶"
              value={selectedAccount}
              onChange={e => setSelectedAccount(e.target.value)}
            >
              <option value="">付款帳戶（選填／未指定）</option>
              {accounts.map(acc => (
                <option key={acc.id} value={acc.name}>{acc.name}</option>
              ))}
            </select>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                <input
                  ref={receiptInputRef}
                  type="file"
                  accept="image/*"
                  data-testid="receipt-file-input"
                  style={{ display: 'none' }}
                  onChange={e => {
                    handleReceiptFileSelected(e.target.files?.[0] || null);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => receiptInputRef.current?.click()}
                  disabled={isParsingReceipt}
                  style={{ border: '1px solid var(--border-color)', fontSize: '0.82rem', padding: '0.5rem 0.75rem', flex: 1, justifyContent: 'center' }}
                >
                  {isParsingReceipt ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />}
                  {isParsingReceipt ? 'AI 辨識中...' : pendingReceiptFile ? pendingReceiptFile.name : '附加發票照片（免等，按送出背景辨識）'}
                </button>
                {pendingReceiptFile && !isParsingReceipt && (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => void handlePreviewReceiptAi(pendingReceiptFile)}
                      style={{ padding: '0.35rem 0.5rem', fontSize: '0.74rem', border: '1px solid var(--border-color)' }}
                      title="立即預覽 AI 辨識結果"
                    >
                      <Sparkles size={13} /> 先預覽辨識
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setPendingReceiptFile(null);
                        setReceiptAiStatus('');
                        if (receiptInputRef.current) receiptInputRef.current.value = '';
                      }}
                      style={{ padding: '0.35rem', color: 'var(--danger)' }}
                      aria-label="移除已選照片"
                    >
                      <X size={15} />
                    </button>
                  </>
                )}
              </div>
              {(isParsingReceipt || receiptAiStatus) && (
                <div style={{ fontSize: '0.75rem', color: isParsingReceipt ? 'var(--accent-primary)' : 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                  {isParsingReceipt ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} color="var(--accent-primary)" />}
                  <span>{receiptAiStatus}</span>
                </div>
              )}
            </div>
          </div>
          <input type="text" className="input-field" placeholder="備註（例：午餐／中油加油／日用品）" value={note} onChange={e => setNote(e.target.value)} />
          <button type="submit" className="btn btn-primary" style={{ padding: '0.7rem 1rem', fontWeight: 600 }}>
            <Plus size={18}/> {pendingReceiptFile && (!amount || Number(amount) <= 0) ? '先傳照片（凌晨統一 AI 辨識）' : '確認新增紀錄'}
          </button>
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
              {quickText.trim() && (
                <div style={{ padding: '0.55rem 0.7rem', borderRadius: '0.5rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                    即時解析預覽（共 {quickPreviewItems.length} 筆）
                  </span>
                  {quickPreviewItems.length === 0 ? (
                    <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                      請填入「品項 金額元」（例如：早餐 65元），系統會在此預覽解析結果
                    </span>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                      {quickPreviewItems.map((it, i) => (
                        <span key={i} style={{ fontSize: '0.74rem', padding: '2px 7px', borderRadius: '6px', background: 'var(--bg-card)', border: '1px solid var(--border-color)', color: 'var(--text-primary)' }}>
                          {it.date} · @{it.owner} · {it.desc} <strong>${it.amount.toLocaleString()}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '0.8rem', color: quickTextStatus.includes('失敗') ? 'var(--danger)' : 'var(--success)' }}>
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
                <div style={{ marginTop: '0.35rem', padding: '0.75rem', borderRadius: '0.5rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)' }}>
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

        {(() => {
          const budgetedEntries = Object.entries(categoryBudgets).filter(([, limit]) => limit > 0);
          if (budgetedEntries.length === 0) return null;
          const targetYm = currentMonth || `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
          const monthSpentByCat = new Map<string, number>();
          records.forEach((r) => {
            if (r.isDeleted || r.type !== 'expense') return;
            if (!r.date.startsWith(targetYm)) return;
            monthSpentByCat.set(r.category, (monthSpentByCat.get(r.category) || 0) + r.amount);
          });
          const rows = budgetedEntries
            .map(([cat, limit]) => {
              const spent = Math.round(monthSpentByCat.get(cat) || 0);
              const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
              return { cat, limit, spent, pct, remaining: limit - spent };
            })
            .sort((a, b) => b.pct - a.pct);
          const overCount = rows.filter((r) => r.pct >= 100).length;
          const warnCount = rows.filter((r) => r.pct >= 80 && r.pct < 100).length;

          return (
            <div className="glass-panel" style={{ padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <Target size={16} color="var(--accent-primary)" />
                  <strong style={{ fontSize: '0.95rem' }}>{targetYm} 預算監控</strong>
                  {overCount > 0 && (
                    <span style={{ fontSize: '0.72rem', fontWeight: 600, padding: '0.1rem 0.48rem', borderRadius: '999px', background: 'rgba(240,113,103,0.2)', color: 'var(--danger)' }}>
                      {overCount} 項超支
                    </span>
                  )}
                  {warnCount > 0 && (
                    <span style={{ fontSize: '0.72rem', fontWeight: 600, padding: '0.1rem 0.48rem', borderRadius: '999px', background: 'var(--accent-gold-soft)', color: 'var(--warning)' }}>
                      {warnCount} 項達 80%
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.2rem 0.5rem', fontSize: '0.76rem', border: '1px solid var(--border-color)' }}
                  onClick={() => setIsBudgetsModalOpen(true)}
                >
                  編輯預算
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                {rows.map((item) => {
                  const barColor =
                    item.pct >= 100 ? 'var(--danger)' : item.pct >= 80 ? 'var(--warning)' : 'var(--success)';
                  return (
                    <div
                      key={item.cat}
                      onClick={() => setSelectedCategory((prev) => (prev === item.cat ? null : item.cat))}
                      style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: '0.22rem' }}
                      title="點擊篩選此分類明細"
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem' }}>
                        <span style={{ fontWeight: 600 }}>
                          {item.cat} <span style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>({item.pct}%)</span>
                        </span>
                        <span style={{ color: item.pct >= 100 ? 'var(--danger)' : 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                          ${item.spent.toLocaleString()} / ${item.limit.toLocaleString()}
                          {item.remaining < 0
                            ? `（超支 $${Math.abs(item.remaining).toLocaleString()}）`
                            : `（剩 $${item.remaining.toLocaleString()}）`}
                        </span>
                      </div>
                      <div style={{ height: '7px', borderRadius: '999px', background: 'var(--bg-subtle)', overflow: 'hidden' }}>
                        <div
                          style={{
                            width: `${Math.min(100, item.pct)}%`,
                            height: '100%',
                            background: barColor,
                            transition: 'width 0.3s ease',
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        <div className="glass-panel accounting-stats-box accounting-stats-grid" style={{ padding: '1.35rem 1.5rem' }}>
          {isLoading && !hasLoadedOnce && records.length === 0 ? (
            <div className="accounting-stats-row-3">
              <div className="skeleton-pulse" style={{ height: '56px' }} />
              <div className="skeleton-pulse" style={{ height: '56px' }} />
              <div className="skeleton-pulse" style={{ height: '56px' }} />
            </div>
          ) : (
            <>
              <div className="accounting-stats-row-3">
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginBottom: '0.25rem' }}>月總支出（一般）</div>
                  <div data-testid="stat-general-expense" className="stat-value" style={{ color: 'var(--text-primary)' }}>
                    ${generalExpense.toLocaleString()}
                  </div>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginBottom: '0.25rem' }}>固定支出</div>
                  <div data-testid="stat-fixed-expense" className="stat-value" style={{ color: 'var(--accent-secondary)' }}>
                    ${fixedExpenseTotal.toLocaleString()}
                  </div>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginBottom: '0.25rem' }}>總支出（含固定）</div>
                  <div data-testid="stat-total-expense" className="stat-value" style={{ color: 'var(--danger)' }}>
                    ${totalExpense.toLocaleString()}
                  </div>
                </div>
              </div>
              <div className="accounting-stats-row-2">
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginBottom: '0.25rem' }}>總收入</div>
                  <div data-testid="stat-total-income" className="stat-value" style={{ color: totalIncome < 0 ? 'var(--danger)' : 'var(--success)' }}>
                    {totalIncome < 0 ? `-$${Math.abs(totalIncome).toLocaleString()}` : `$${totalIncome.toLocaleString()}`}
                  </div>
                  {negativeIncome < 0 ? (
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '0.18rem' }}>
                      正收入 ${positiveIncome.toLocaleString()} · 投資虧損 -${Math.abs(negativeIncome).toLocaleString()}
                    </div>
                  ) : totalIncome === 0 ? (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ fontSize: '0.72rem', padding: '0.15rem 0.4rem', marginTop: '0.2rem', color: 'var(--accent-primary)' }}
                      onClick={() => {
                        setIsFormExpanded(true);
                        setRecordType('income');
                        setIsCustomCategory(false);
                        setCategory('薪資');
                      }}
                    >
                      ＋ 記一筆收入
                    </button>
                  ) : null}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginBottom: '0.25rem' }}>結餘</div>
                  <div data-testid="stat-balance" className="stat-value" style={{ color: totalIncome - totalExpense >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                    {totalIncome - totalExpense < 0 ? `-$${Math.abs(totalIncome - totalExpense).toLocaleString()}` : `$${(totalIncome - totalExpense).toLocaleString()}`}
                  </div>
                </div>
              </div>
            </>
          )}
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
                            stroke={isSelected ? 'var(--text-primary)' : 'none'}
                            strokeWidth={isSelected ? 2 : 0}
                            style={{ cursor: 'pointer' }}
                          />
                        );
                      })}
                    </Pie>
                    <PieTooltip
                      contentStyle={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)', borderRadius: '0.5rem', color: 'var(--text-primary)' }}
                      formatter={(value) => `$${Number(value || 0).toLocaleString()}`}
                    />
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
                      title={`${entry.name} $${entry.value.toLocaleString()} (${pct}%)`}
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
                        border: isSelected ? '1.5px solid var(--accent-primary)' : '1px solid var(--border-color)',
                        backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                        color: 'var(--text-primary)',
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', maxWidth: '100%', minWidth: 0 }}>
                        <span style={{ width: '8px', height: '8px', borderRadius: '50%', flexShrink: 0, backgroundColor: getDistinctColor(idx) }} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.75rem', fontWeight: isSelected ? 700 : 500 }}>{entry.name}</span>
                      </span>
                      <span style={{ color: 'var(--text-secondary)', fontSize: '0.7rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>
                        ${entry.value.toLocaleString()} · {pct}%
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
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0 }}>{isDefaultExpenseTrend ? '月度花費趨勢' : '自訂月度花費趨勢'}</h3>
              {trendPeak && (
                <span style={{ fontSize: '0.74rem', padding: '2px 8px', borderRadius: '999px', background: 'var(--accent-gold-soft)', color: 'var(--text-primary)', fontWeight: 600 }}>
                  峰值：{trendPeak.name} ${trendPeak.value.toLocaleString()}
                </span>
              )}
            </div>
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
              <label key={opt.id} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', backgroundColor: 'var(--bg-subtle)', border: '1px solid var(--border-color)', padding: '0.2rem 0.5rem', borderRadius: '1rem', fontSize: '0.8rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={opt.enabled} onChange={() => handleToggleChartOption(opt.id)} style={{ margin: 0 }} />
                <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: opt.enabled ? getDistinctColor(i) : 'gray' }} />
                <span style={{ color: opt.enabled ? 'var(--text-primary)' : 'var(--text-secondary)' }}>{opt.keyword} ({opt.matchType === 'category' ? '分類' : '備註'})</span>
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
              <div style={{ flex: 1, width: '100%', height: isMobile ? '260px' : undefined, minHeight: isMobile ? '260px' : 0 }}>
                <ResponsiveContainer width="100%" height={isMobile ? 260 : '100%'} minWidth={0}>
                  <LineChart data={lineChartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
                    <XAxis dataKey="name" stroke="var(--text-secondary)" fontSize={12} tickMargin={10} />
                    <YAxis stroke="var(--text-secondary)" fontSize={12} width={64} tickFormatter={(value) => `$${Number(value).toLocaleString()}`} />
                    <LineTooltip formatter={(value: any) => `$${Number(value || 0).toLocaleString()}`} contentStyle={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)', border: '1px solid var(--border-color)', borderRadius: '0.5rem' }} />
                    <Legend wrapperStyle={{ fontSize: '0.85rem' }} />
                    {activeTrendSeries.map((s) => (
                      <Line
                        key={s.id}
                        type="monotone"
                        dataKey={s.key}
                        name={s.label}
                        stroke={s.color}
                        strokeWidth={2.5}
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
              {isLoading && !hasLoadedOnce ? '載入趨勢資料中...' : '請勾選上方項目，或點擊左側「各項支出占比」任一分類來顯示趨勢'}
            </div>
          )}
        </div>

        {/* Lists */}
        <div className="glass-panel accounting-list-box" style={{ padding: '1.5rem', flex: 1, minHeight: '300px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0 }}>紀錄明細</h3>
              {duplicateGroups.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setIsDuplicateModalOpen(true)}
                  style={{ fontSize: '0.78rem', padding: '0.2rem 0.6rem', backgroundColor: 'var(--accent-gold-soft)', color: 'var(--warning)', fontWeight: 600, borderRadius: '999px' }}
                >
                  <AlertTriangle size={13} /> 發現 {duplicateGroups.length} 組疑似重複
                </button>
              )}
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

          {selectedCategory && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', padding: '0.55rem 0.85rem', borderRadius: '0.6rem', backgroundColor: 'var(--accent-gold-soft)', border: '1px solid var(--accent-gold)', fontSize: '0.84rem' }}>
              <span>
                分類篩選中：<strong>{selectedCategory}</strong>（共 {linkedRecords.length} 筆，小計 <strong>${selectedCategorySum.toLocaleString()}</strong>；上方總計維持本期全區間）
              </span>
              <button type="button" className="btn btn-ghost" onClick={() => setSelectedCategory(null)} style={{ padding: '0.2rem 0.5rem', fontSize: '0.78rem', color: 'var(--accent-primary)', fontWeight: 600 }}>
                顯示全部
              </button>
            </div>
          )}

          {isLoading && !hasLoadedOnce && activeRecords.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>同步並載入帳本紀錄中...</div>
              <div className="skeleton-pulse" style={{ height: '54px' }} />
              <div className="skeleton-pulse" style={{ height: '54px' }} />
              <div className="skeleton-pulse" style={{ height: '54px' }} />
            </div>
          ) : activeRecords.length === 0 ? (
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
                  <div
                    onClick={() => setIsFixedListExpanded(prev => !prev)}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer', marginBottom: '0.5rem', marginTop: '1rem' }}
                  >
                    {isFixedListExpanded ? <ChevronDown size={16} color="var(--text-secondary)" /> : <ChevronRight size={16} color="var(--text-secondary)" />}
                    <h4 style={{ color: 'var(--text-secondary)', margin: 0, fontSize: '0.9rem' }}>
                      固定支出 ({sortedFixedRecords.length})
                    </h4>
                  </div>
                  {isFixedListExpanded && (
                    displayFixedRecords.length === 0 ? <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>無</p> : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        {sortedFixedRecords.map(r => renderRecordItem(r))}
                      </div>
                    )
                  )}
                </div>
              )}

            </>
          )}
        </div>

      </div>

    </div>
    ) : activeTab === 'report' ? (
      <AccountingReportTab
        records={records}
        fixedExpenses={fixedExpenses}
        installments={installments}
      />
    ) : activeTab === 'travel' ? (
      <TravelLedgerTab
        records={records}
        travelTrips={travelTrips}
        onSaveTrips={handleSaveTravelTrips}
        onUpdateRecordTravel={handleUpdateRecordTravel}
      />
    ) : (
      <CreditCardTab />
    )}

      {editingRecord && (
        <EditRecordModal 
          isOpen={true} 
          onClose={() => setEditingRecord(null)} 
          record={editingRecord} 
          onSave={handleSaveEdit}
          accounts={accounts}
          token={token}
          folderId={folderId}
        />
      )}
      {token && folderId && (
        <AccountsModal
          isOpen={isAccountsModalOpen}
          onClose={() => setIsAccountsModalOpen(false)}
          token={token}
          folderId={folderId}
          accounts={accounts}
          records={records}
          onChanged={(updated) => setAccounts(updated)}
        />
      )}
      {viewingReceipt && (
        <div className="modal-overlay" onClick={handleCloseReceipt}>
          <div
            className="modal-content"
            onClick={e => e.stopPropagation()}
            style={{ width: '100%', maxWidth: '520px', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: '0.95rem' }}>{viewingReceipt.name}</strong>
              <button type="button" className="btn btn-ghost" style={{ padding: '0.25rem' }} onClick={handleCloseReceipt} aria-label="關閉發票預覽">
                <X size={18} />
              </button>
            </div>
            <img
              src={viewingReceipt.url}
              alt={viewingReceipt.name}
              style={{ width: '100%', maxHeight: '70vh', objectFit: 'contain', borderRadius: '0.5rem', border: '1px solid var(--border-color)' }}
            />
          </div>
        </div>
      )}
      {token && folderId && (
        <FixedExpensesModal 
          isOpen={isFixedExpensesModalOpen}
          onClose={() => {
            setIsFixedExpensesModalOpen(false);
            setEditingFixedId(null);
          }}
          token={token}
          folderId={folderId}
          initialEditId={editingFixedId}
          onChanged={(updated) => setFixedExpenses(updated)}
        />
      )}
      {token && folderId && (
        <InstallmentsModal
          isOpen={isInstallmentsModalOpen}
          onClose={() => setIsInstallmentsModalOpen(false)}
          token={token}
          folderId={folderId}
          onChanged={(updated) => setInstallments(updated)}
        />
      )}
      {isBudgetsModalOpen && (
        <BudgetsModal
          isOpen={isBudgetsModalOpen}
          onClose={() => setIsBudgetsModalOpen(false)}
          categories={availableCategories}
          budgets={categoryBudgets}
          onSave={async (nextBudgets) => {
            setCategoryBudgets(nextBudgets);
            if (token && folderId) {
              await saveCategoryBudgets(token, folderId, nextBudgets);
            }
          }}
        />
      )}
      {isDuplicateModalOpen && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: '1rem' }}>
          <div className="glass-panel" style={{ width: '100%', maxWidth: '540px', maxHeight: '80vh', display: 'flex', flexDirection: 'column', padding: '1.5rem', gap: '1rem', position: 'relative' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                <AlertTriangle size={18} color="var(--warning)" /> 疑似重複記帳檢核 ({duplicateGroups.length} 組)
              </h3>
              <button type="button" className="btn btn-ghost" style={{ padding: '0.25rem' }} onClick={() => setIsDuplicateModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              {duplicateGroups.length === 0 ? (
                <p style={{ textAlign: 'center', padding: '1.5rem 0' }}>目前已無疑似重複紀錄。</p>
              ) : duplicateGroups.map((grp, gIdx) => (
                <div key={gIdx} style={{ padding: '0.75rem', borderRadius: '0.6rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '0.9rem' }}>
                      {grp[0].date} · {grp[0].category} · ${grp[0].amount.toLocaleString()}（共 {grp.length} 筆）
                    </strong>
                    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '0.25rem 0.6rem', fontSize: '0.76rem', border: '1px solid var(--border-color)' }}
                        onClick={() => handleMarkGroupNotDuplicate(grp)}
                      >
                        標記非重複（不再提醒）
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '0.25rem 0.6rem', fontSize: '0.76rem' }}
                        onClick={() => handleDeduplicateGroup(grp)}
                      >
                        保留最佳一筆、刪除其餘 {grp.length - 1} 筆
                      </button>
                    </div>
                  </div>
                  {grp.map(item => (
                    <div key={item.id} style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', paddingLeft: '0.4rem' }}>
                      • {item.creator ? `@${item.creator} ` : ''}{item.note || '(無備註)'}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {undoDeletedRecord && (
        <div className="toast-snackbar" role="status">
          <span style={{ fontSize: '0.88rem' }}>
            已刪除「{undoDeletedRecord.category} ${undoDeletedRecord.amount.toLocaleString()}」
          </span>
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '0.3rem 0.65rem', fontSize: '0.78rem' }}
            onClick={handleUndoDelete}
          >
            <RotateCcw size={13} /> 復原
          </button>
        </div>
      )}
    </>
  );
}
