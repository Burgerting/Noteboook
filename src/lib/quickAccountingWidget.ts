import { Capacitor, registerPlugin } from '@capacitor/core';

export interface QuickAccountingNativeState {
  folderId: string;
  folderName: string;
  fileId: string;
  content: string;
  pendingSync: boolean;
  updatedAt: number;
  syncStatusText: string;
  hasToken: boolean;
}

export interface AccountingSummaryPayload {
  summaryMonth: string;
  monthGeneralExpense: number;
  monthFixedExpense: number;
  todayExpense: number;
  monthIncome: number;
  monthBalance: number;
}

interface QuickAccountingWidgetPluginInterface {
  syncAuthToken(options: { accessToken: string; expiresAt: number }): Promise<void>;
  syncQuickAccountingState(options: {
    folderId: string;
    folderName: string;
    fileId?: string;
    content: string;
    accessToken?: string;
    expiresAt?: number;
    clearPending?: boolean;
  } & Partial<AccountingSummaryPayload>): Promise<void>;
  syncAccountingSummary(options: AccountingSummaryPayload): Promise<void>;
  getQuickAccountingState(): Promise<QuickAccountingNativeState>;
  requestPinQuickWidget(): Promise<{ supported: boolean; requested: boolean }>;
}

const QuickAccountingWidget = registerPlugin<QuickAccountingWidgetPluginInterface>('QuickAccountingWidget');

function isAndroidNativeApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function syncQuickAccountingAuth(accessToken: string, expiresAt: number): Promise<void> {
  if (!isAndroidNativeApp() || !accessToken || accessToken === 'mock-token') return;
  try {
    await QuickAccountingWidget.syncAuthToken({ accessToken, expiresAt });
  } catch (err) {
    console.warn('syncQuickAccountingAuth failed:', err);
  }
}

export async function syncQuickAccountingToWidget(options: {
  folderId: string;
  folderName: string;
  fileId?: string;
  content: string;
  accessToken?: string;
  expiresAt?: number;
  clearPending?: boolean;
} & Partial<AccountingSummaryPayload>): Promise<void> {
  if (!isAndroidNativeApp()) return;
  try {
    await QuickAccountingWidget.syncQuickAccountingState(options);
  } catch (err) {
    console.warn('syncQuickAccountingToWidget failed:', err);
  }
}

export async function syncAccountingSummaryToWidget(payload: AccountingSummaryPayload): Promise<void> {
  if (!isAndroidNativeApp()) return;
  try {
    await QuickAccountingWidget.syncAccountingSummary(payload);
  } catch (err) {
    console.warn('syncAccountingSummaryToWidget failed:', err);
  }
}

export async function getQuickAccountingWidgetState(): Promise<QuickAccountingNativeState | null> {
  if (!isAndroidNativeApp()) return null;
  try {
    return await QuickAccountingWidget.getQuickAccountingState();
  } catch (err) {
    console.warn('getQuickAccountingWidgetState failed:', err);
    return null;
  }
}

export async function pinQuickAccountingWidget(): Promise<{ supported: boolean; requested: boolean }> {
  if (!isAndroidNativeApp()) {
    return { supported: false, requested: false };
  }
  return await QuickAccountingWidget.requestPinQuickWidget();
}
