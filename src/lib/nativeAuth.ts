import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

export const ANDROID_OAUTH_BRIDGE_URL = 'https://burgerting.github.io/Noteboook/';
const PENDING_STATE_STORAGE_KEY = 'android_oauth_pending_state';

export interface NativeOAuthCallbackPayload {
  accessToken?: string;
  expiresIn?: string;
  state?: string;
  error?: string;
  hasRefreshToken?: boolean;
}

export interface NativeOAuthConfig {
  pkceEnabled: boolean;
  hasRefreshToken: boolean;
}

interface NativeAuthPluginInterface {
  getNativeOAuthConfig(): Promise<NativeOAuthConfig>;
  startNativePkceOAuth(options: {
    scope: string;
    state: string;
    hint?: string;
    prompt?: string;
  }): Promise<void>;
  refreshAccessToken(): Promise<{ accessToken: string; expiresIn: number; refreshed: boolean }>;
  clearNativeTokens(): Promise<void>;
  openExternalBrowser(options: { url: string }): Promise<void>;
  getPendingOAuthCallback(): Promise<NativeOAuthCallbackPayload>;
  addListener(
    eventName: 'oauthCallback',
    listenerFunc: (payload: NativeOAuthCallbackPayload) => void
  ): Promise<PluginListenerHandle>;
}

const NativeAuth = registerPlugin<NativeAuthPluginInterface>('NativeAuth');

export function isAndroidNativeApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function createOAuthStateNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function getStoredOAuthState(): string | null {
  return localStorage.getItem(PENDING_STATE_STORAGE_KEY);
}

export function clearStoredOAuthState(): void {
  localStorage.removeItem(PENDING_STATE_STORAGE_KEY);
}

export async function openAndroidOAuthBrowser(options?: {
  hint?: string;
  prompt?: string;
}): Promise<string> {
  const state = createOAuthStateNonce();
  localStorage.setItem(PENDING_STATE_STORAGE_KEY, state);

  const url = new URL(ANDROID_OAUTH_BRIDGE_URL);
  url.searchParams.set('android_oauth', '1');
  url.searchParams.set('state', state);
  if (options?.hint) {
    url.searchParams.set('hint', options.hint);
  }
  if (options?.prompt) {
    url.searchParams.set('prompt', options.prompt);
  }

  await NativeAuth.openExternalBrowser({ url: url.toString() });
  return state;
}

export async function getNativeOAuthConfig(): Promise<NativeOAuthConfig> {
  if (!isAndroidNativeApp()) {
    return { pkceEnabled: false, hasRefreshToken: false };
  }
  try {
    return await NativeAuth.getNativeOAuthConfig();
  } catch {
    return { pkceEnabled: false, hasRefreshToken: false };
  }
}

export async function startNativePkceOAuth(
  scope: string,
  options?: { hint?: string; prompt?: string }
): Promise<string> {
  const state = createOAuthStateNonce();
  localStorage.setItem(PENDING_STATE_STORAGE_KEY, state);
  await NativeAuth.startNativePkceOAuth({
    scope,
    state,
    hint: options?.hint,
    prompt: options?.prompt || 'consent',
  });
  return state;
}

export async function refreshNativeAccessToken(): Promise<{
  accessToken: string;
  expiresIn: number;
  refreshed: boolean;
} | null> {
  if (!isAndroidNativeApp()) return null;
  try {
    return await NativeAuth.refreshAccessToken();
  } catch {
    return null;
  }
}

export async function clearNativeTokens(): Promise<void> {
  if (!isAndroidNativeApp()) return;
  try {
    await NativeAuth.clearNativeTokens();
  } catch {
    // Ignore
  }
}

export async function getPendingNativeOAuth(): Promise<NativeOAuthCallbackPayload | null> {
  if (!isAndroidNativeApp()) return null;
  try {
    const res = await NativeAuth.getPendingOAuthCallback();
    if (!res || (!res.accessToken && !res.error)) {
      return null;
    }
    return res;
  } catch (err) {
    console.warn('getPendingNativeOAuth failed:', err);
    return null;
  }
}

export async function onNativeOAuthCallback(
  cb: (payload: NativeOAuthCallbackPayload) => void
): Promise<(() => void) | null> {
  if (!isAndroidNativeApp()) return null;
  try {
    const handle = await NativeAuth.addListener('oauthCallback', cb);
    return () => {
      handle.remove().catch(() => {});
    };
  } catch (err) {
    console.warn('onNativeOAuthCallback failed:', err);
    return null;
  }
}
