import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';
import { googleLogout } from '@react-oauth/google';
import { setDriveTokenRefresher, clearDriveFolderCache } from '../lib/drive';
import { clearAllOfflineDataCaches } from '../lib/offlineCache';
import {
  clearNativeTokens,
  clearStoredOAuthState,
  getNativeOAuthConfig,
  getPendingNativeOAuth,
  getStoredOAuthState,
  isAndroidNativeApp,
  onNativeOAuthCallback,
  openAndroidOAuthBrowser,
  refreshNativeAccessToken,
  startNativePkceOAuth,
  type NativeOAuthCallbackPayload,
} from '../lib/nativeAuth';
import { syncQuickAccountingAuth } from '../lib/quickAccountingWidget';
import {
  checkWebServerAuthStatus,
  isWebServerAuthEnabled,
  logoutWebServerAuth,
  refreshWebServerToken,
  startWebServerLogin,
} from '../lib/webServerAuth';
import {
  loadSharedFoldersFromDrive,
  saveSharedFoldersToDrive,
} from '../lib/driveSettings';

export const GOOGLE_CLIENT_ID =
  import.meta.env.VITE_GOOGLE_CLIENT_ID ||
  '255469969680-ml7tkfnvm9acks5eto81c96i553n450b.apps.googleusercontent.com';

export const GOOGLE_OAUTH_SCOPES =
  'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email';

export interface SharedFolder {
  id: string;
  originalName: string;
  customName?: string;
}

export interface UserInfo {
  name: string;
  email: string;
}

interface AuthContextType {
  token: string | null;
  userInfo: UserInfo | null;
  personalFolderId: string | null;
  sharedFolders: SharedFolder[];
  activeFolderId: string | null; // Currently selected notebook
  sessionExpired: boolean;
  webServerAuthEnabled: boolean;
  authError: string | null;

  setToken: (token: string | null, expiresInSec?: number) => void;
  setPersonalFolderId: (id: string | null) => void;
  setActiveFolderId: (id: string | null) => void;
  addSharedFolder: (id: string, originalName: string) => void;
  renameSharedFolder: (id: string, newName: string) => void;
  removeSharedFolder: (id: string) => void;
  refreshTokenSilently: () => Promise<string | null>;
  reauthenticate: () => Promise<string | null>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const normalizeDisplayName = (name: string): string => {
  const trimmed = name.trim();
  return trimmed === '陳奕廷' ? 'Enzo' : trimmed;
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(() => localStorage.getItem('google_token'));
  const [userInfo, setUserInfoState] = useState<UserInfo | null>(() => {
    const saved = localStorage.getItem('google_user_info');
    if (!saved) return null;
    try {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed.name === 'string') {
        const normalizedName = normalizeDisplayName(parsed.name);
        return { ...parsed, name: normalizedName };
      }
      return parsed;
    } catch {
      return null;
    }
  });
  const [personalFolderId, setPersonalFolderIdState] = useState<string | null>(() => localStorage.getItem('personal_folder_id'));
  const [activeFolderId, setActiveFolderIdState] = useState<string | null>(() => localStorage.getItem('active_folder_id'));
  const [sharedFolders, setSharedFoldersState] = useState<SharedFolder[]>(() => {
    const saved = localStorage.getItem('shared_folders');
    if (!saved) return [];
    try {
      return JSON.parse(saved);
    } catch {
      return [];
    }
  });
  const [sessionExpired, setSessionExpired] = useState(false);
  const authGenerationRef = useRef(0);
  const [webServerAuthEnabled, setWebServerAuthEnabled] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;
  const userInfoRef = useRef<UserInfo | null>(userInfo);
  userInfoRef.current = userInfo;
  const personalFolderIdRef = useRef<string | null>(personalFolderId);
  personalFolderIdRef.current = personalFolderId;
  const syncedCloudSettingsForRef = useRef<string | null>(null);

  const setToken = useCallback((newToken: string | null, expiresInSec?: number) => {
    setTokenState(newToken);
    tokenRef.current = newToken;
    if (newToken) {
      setSessionExpired(false);
      setAuthError(null);
      localStorage.setItem('google_token', newToken);
      const ttlMs = Math.max(60, (expiresInSec || 3600) - 180) * 1000;
      const expiresAt = Date.now() + ttlMs;
      localStorage.setItem('google_token_expires_at', String(expiresAt));
      syncQuickAccountingAuth(newToken, expiresAt);

      if (newToken !== 'mock-token') {
        fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${newToken}` }
        })
          .then(res => res.json())
          .then(data => {
            if (tokenRef.current !== newToken) return;
            if (data && data.name && data.email) {
              const user = { name: normalizeDisplayName(data.name), email: data.email };
              setUserInfoState(user);
              userInfoRef.current = user;
              localStorage.setItem('google_user_info', JSON.stringify(user));
              localStorage.setItem('google_login_hint', data.email);
            }
          })
          .catch(err => console.error('Failed to fetch user info', err));
      }
    } else {
      localStorage.removeItem('google_token');
      localStorage.removeItem('google_token_expires_at');
      localStorage.removeItem('google_user_info');
      setUserInfoState(null);
      userInfoRef.current = null;
      clearDriveFolderCache();
    }
  }, []);

  const requestAccessToken = useCallback((promptMode: '' | 'consent' | 'select_account'): Promise<string | null> => {
    return new Promise((resolve) => {
      const oauth2 = (window as any)?.google?.accounts?.oauth2;
      if (!oauth2?.initTokenClient) {
        if (promptMode === '') setSessionExpired(true);
        resolve(null);
        return;
      }

      let settled = false;
      const done = (val: string | null) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };

      const timeoutId = window.setTimeout(() => {
        if (promptMode === '') setSessionExpired(true);
        done(null);
      }, promptMode === '' ? 10000 : 60000);

      try {
        const hint = userInfoRef.current?.email || localStorage.getItem('google_login_hint') || undefined;
        const client = oauth2.initTokenClient({
          client_id: GOOGLE_CLIENT_ID,
          scope: GOOGLE_OAUTH_SCOPES,
          hint,
          callback: (resp: any) => {
            window.clearTimeout(timeoutId);
            if (resp && resp.access_token) {
              const expSec = Number(resp.expires_in) || 3600;
              setToken(resp.access_token, expSec);
              done(resp.access_token);
            } else {
              if (promptMode === '') setSessionExpired(true);
              done(null);
            }
          },
          error_callback: () => {
            window.clearTimeout(timeoutId);
            if (promptMode === '') setSessionExpired(true);
            done(null);
          },
        });
        client.requestAccessToken({ prompt: promptMode });
      } catch (err) {
        window.clearTimeout(timeoutId);
        console.error('OAuth refresh failed', err);
        if (promptMode === '') setSessionExpired(true);
        done(null);
      }
    });
  }, [setToken]);

  const refreshTokenSilently = useCallback(async (): Promise<string | null> => {
    if (isAndroidNativeApp()) {
      const res = await refreshNativeAccessToken();
      if (res && res.refreshed && res.accessToken) {
        setToken(res.accessToken, res.expiresIn || 3600);
        return res.accessToken;
      }
      setSessionExpired(true);
      return null;
    }
    if (isWebServerAuthEnabled()) {
      const res = await refreshWebServerToken();
      if (res && res.accessToken) {
        setToken(res.accessToken, res.expiresIn || 3600);
        return res.accessToken;
      }
      setSessionExpired(true);
      return null;
    }
    return requestAccessToken('');
  }, [requestAccessToken, setToken]);

  // Probe Netlify server-side OAuth status on web & auto-restore session from HttpOnly cookie
  useEffect(() => {
    if (isAndroidNativeApp()) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    let cancelled = false;
    const probeGen = authGenerationRef.current;
    checkWebServerAuthStatus().then(async (status) => {
      if (cancelled || authGenerationRef.current !== probeGen || !status.enabled) return;
      setWebServerAuthEnabled(true);

      const hash = typeof window !== 'undefined' ? window.location.hash : '';
      const cameFromCallback = hash.includes('web_auth=ok');
      if (hash.includes('web_auth=error')) {
        const params = new URLSearchParams(hash.replace(/^#/, ''));
        const reason = params.get('reason') || 'unknown';
        setAuthError(`長效登入失敗（代碼：${reason}），請重試或改用下方備援登入。`);
      }
      if (hash.includes('web_auth=')) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }

      if (cameFromCallback || (!tokenRef.current && status.hasSession && authGenerationRef.current === probeGen)) {
        const refreshed = await refreshWebServerToken();
        if (!cancelled && authGenerationRef.current === probeGen && refreshed && refreshed.accessToken) {
          setToken(refreshed.accessToken, refreshed.expiresIn || 3600);
        } else if (!cancelled && cameFromCallback) {
          setAuthError('授權回呼成功但換取登入憑證失敗，請再試一次或改用備援登入。');
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [setToken]);

  const pendingNativeAuthResolversRef = useRef<Array<(token: string | null) => void>>([]);

  useEffect(() => {
    if (!isAndroidNativeApp()) return;

    const resolvePendingResolvers = (val: string | null) => {
      const resolvers = pendingNativeAuthResolversRef.current.splice(0);
      resolvers.forEach(resolve => resolve(val));
    };

    const handlePayload = (payload: NativeOAuthCallbackPayload | null) => {
      if (!payload || (!payload.accessToken && !payload.error)) return;
      const expectedState = getStoredOAuthState();
      if (!expectedState || payload.state !== expectedState) {
        return;
      }
      clearStoredOAuthState();

      if (payload.accessToken) {
        const expSec = Number(payload.expiresIn) || 3600;
        setToken(payload.accessToken, expSec);
        resolvePendingResolvers(payload.accessToken);
      } else {
        resolvePendingResolvers(null);
      }
    };

    getPendingNativeOAuth().then(handlePayload);
    let unlisten: (() => void) | null = null;
    onNativeOAuthCallback(handlePayload).then(fn => {
      unlisten = fn;
    });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        getPendingNativeOAuth().then(handlePayload);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (unlisten) unlisten();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [setToken]);

  const reauthenticate = useCallback(async (): Promise<string | null> => {
    if (!isAndroidNativeApp()) {
      if (isWebServerAuthEnabled()) {
        const refreshed = await refreshWebServerToken();
        if (refreshed && refreshed.accessToken) {
          setToken(refreshed.accessToken, refreshed.expiresIn || 3600);
          return refreshed.accessToken;
        }
        const hint = userInfoRef.current?.email || localStorage.getItem('google_login_hint') || undefined;
        startWebServerLogin(hint);
        return null;
      }
      return requestAccessToken('select_account');
    }
    return new Promise<string | null>((resolve) => {
      let settled = false;
      const finish = (val: string | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timerId);
        resolve(val);
      };
      const timerId = window.setTimeout(() => {
        pendingNativeAuthResolversRef.current = pendingNativeAuthResolversRef.current.filter(
          fn => fn !== finish
        );
        finish(null);
      }, 3 * 60 * 1000);

      pendingNativeAuthResolversRef.current.push(finish);
      const hint = userInfoRef.current?.email || localStorage.getItem('google_login_hint') || undefined;
      getNativeOAuthConfig()
        .then((cfg) =>
          cfg.pkceEnabled
            ? startNativePkceOAuth(GOOGLE_OAUTH_SCOPES, { hint, prompt: 'select_account consent' })
            : openAndroidOAuthBrowser({ hint, prompt: 'select_account' })
        )
        .catch((err) => {
          console.error('Failed to open Android OAuth browser', err);
          pendingNativeAuthResolversRef.current = pendingNativeAuthResolversRef.current.filter(
            fn => fn !== finish
          );
          finish(null);
        });
    });
  }, [requestAccessToken, setToken]);

  // Register synchronously during render so child useEffects (e.g. AccountingApp mount) already have a live refresher
  const refreshFnRef = useRef(refreshTokenSilently);
  refreshFnRef.current = refreshTokenSilently;
  setDriveTokenRefresher(() => refreshFnRef.current());

  useEffect(() => {
    setDriveTokenRefresher(() => refreshFnRef.current());
    return () => setDriveTokenRefresher(null);
  }, []);

  // Proactively check token expiry on mount, foreground return, and every 45 minutes
  useEffect(() => {
    const checkAndRefresh = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const cur = tokenRef.current;
      if (!cur || cur === 'mock-token') return;
      const expRaw = localStorage.getItem('google_token_expires_at');
      const expAt = expRaw ? Number(expRaw) : 0;
      if (!expAt || Date.now() >= expAt - 5 * 60 * 1000) {
        refreshTokenSilently();
      }
    };

    checkAndRefresh();
    const intervalId = window.setInterval(checkAndRefresh, 45 * 60 * 1000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkAndRefresh();
      }
    };
    const handleOnline = () => {
      checkAndRefresh();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [refreshTokenSilently]);

  // Sync sharedFolders from/to personal Google Drive so iOS cache eviction never loses folder selections
  useEffect(() => {
    if (!token || token === 'mock-token' || !personalFolderId) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (syncedCloudSettingsForRef.current === personalFolderId) return;
    syncedCloudSettingsForRef.current = personalFolderId;

    let cancelled = false;
    loadSharedFoldersFromDrive(token, personalFolderId).then((cloudFolders) => {
      if (cancelled) return;
      if (cloudFolders && cloudFolders.length > 0) {
        setSharedFoldersState(prev => {
          const merged = [...prev];
          let changed = false;
          for (const cf of cloudFolders) {
            if (!merged.some(f => f.id === cf.id)) {
              merged.push(cf);
              changed = true;
            }
          }
          if (changed) {
            localStorage.setItem('shared_folders', JSON.stringify(merged));
            return merged;
          }
          return prev;
        });
      } else {
        const currentLocal = (() => {
          try {
            return JSON.parse(localStorage.getItem('shared_folders') || '[]') as SharedFolder[];
          } catch {
            return [];
          }
        })();
        if (currentLocal.length > 0) {
          saveSharedFoldersToDrive(token, personalFolderId, currentLocal);
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [token, personalFolderId]);

  const setPersonalFolderId = (id: string | null) => {
    setPersonalFolderIdState(id);
    if (id) {
      localStorage.setItem('personal_folder_id', id);
      if (!activeFolderId) setActiveFolderId(id);
    } else {
      localStorage.removeItem('personal_folder_id');
    }
  };

  const setActiveFolderId = (id: string | null) => {
    setActiveFolderIdState(id);
    if (id) {
      localStorage.setItem('active_folder_id', id);
    } else {
      localStorage.removeItem('active_folder_id');
    }
  };

  const addSharedFolder = (id: string, originalName: string) => {
    setSharedFoldersState(prev => {
      if (prev.find(f => f.id === id)) return prev;
      const newList = [...prev, { id, originalName }];
      localStorage.setItem('shared_folders', JSON.stringify(newList));
      if (tokenRef.current && personalFolderIdRef.current) {
        saveSharedFoldersToDrive(tokenRef.current, personalFolderIdRef.current, newList);
      }
      return newList;
    });
    setActiveFolderId(id);
  };

  const renameSharedFolder = (id: string, newName: string) => {
    setSharedFoldersState(prev => {
      const newList = prev.map(f => f.id === id ? { ...f, customName: newName } : f);
      localStorage.setItem('shared_folders', JSON.stringify(newList));
      if (tokenRef.current && personalFolderIdRef.current) {
        saveSharedFoldersToDrive(tokenRef.current, personalFolderIdRef.current, newList);
      }
      return newList;
    });
  };

  const removeSharedFolder = (id: string) => {
    setSharedFoldersState(prev => {
      const newList = prev.filter(f => f.id !== id);
      localStorage.setItem('shared_folders', JSON.stringify(newList));
      if (tokenRef.current && personalFolderIdRef.current) {
        saveSharedFoldersToDrive(tokenRef.current, personalFolderIdRef.current, newList);
      }
      return newList;
    });
    if (activeFolderId === id) {
      setActiveFolderId(personalFolderId);
    }
  };

  const logout = () => {
    authGenerationRef.current += 1;
    googleLogout();
    clearNativeTokens();
    if (!isAndroidNativeApp()) {
      logoutWebServerAuth();
    }
    syncedCloudSettingsForRef.current = null;
    setToken(null);
    setPersonalFolderId(null);
    setActiveFolderId(null);
    setSharedFoldersState([]);
    clearDriveFolderCache();
    localStorage.removeItem('google_token');
    localStorage.removeItem('google_token_expires_at');
    localStorage.removeItem('google_user_info');
    localStorage.removeItem('personal_folder_id');
    localStorage.removeItem('active_folder_id');
    localStorage.removeItem('encrypted_national_id');
    localStorage.removeItem('google_login_hint');
    localStorage.removeItem('shared_folders');
    localStorage.removeItem('junhouse_notes_pending_sync_v1');
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith('junhouse_note_draft_')) localStorage.removeItem(k);
    }
    clearAllOfflineDataCaches();
  };

  return (
    <AuthContext.Provider value={{
      token,
      userInfo,
      personalFolderId,
      sharedFolders,
      activeFolderId,
      sessionExpired,
      webServerAuthEnabled,
      authError,
      setToken,
      setPersonalFolderId,
      setActiveFolderId,
      addSharedFolder,
      renameSharedFolder,
      removeSharedFolder,
      refreshTokenSilently,
      reauthenticate,
      logout,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
