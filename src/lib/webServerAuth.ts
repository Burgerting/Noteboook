export interface WebServerAuthStatus {
  enabled: boolean;
  hasSession: boolean;
}

let cachedEnabled: boolean | null = null;

export function isWebServerAuthEnabled(): boolean {
  return cachedEnabled === true;
}

export async function checkWebServerAuthStatus(): Promise<WebServerAuthStatus> {
  if (typeof window === 'undefined' || !window.location.protocol.startsWith('http')) {
    cachedEnabled = false;
    return { enabled: false, hasSession: false };
  }
  try {
    const res = await fetch('/api/auth/status', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) {
      cachedEnabled = false;
      return { enabled: false, hasSession: false };
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      cachedEnabled = false;
      return { enabled: false, hasSession: false };
    }
    const data = (await res.json()) as Partial<WebServerAuthStatus>;
    cachedEnabled = data.enabled === true;
    return {
      enabled: cachedEnabled,
      hasSession: Boolean(data.hasSession),
    };
  } catch {
    cachedEnabled = false;
    return { enabled: false, hasSession: false };
  }
}

export async function startWebServerLogin(hint?: string): Promise<void> {
  const apiUrl = new URL('/api/auth/login', window.location.origin);
  apiUrl.searchParams.set('mode', 'json');
  if (hint && hint.trim()) {
    apiUrl.searchParams.set('hint', hint.trim());
  }
  try {
    const res = await fetch(apiUrl.toString(), {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (res.ok) {
      const data = (await res.json()) as { url?: string };
      if (data?.url && data.url.startsWith('https://accounts.google.com/')) {
        window.location.assign(data.url);
        return;
      }
    }
  } catch {
    // fallback below
  }
  apiUrl.searchParams.delete('mode');
  window.location.assign(apiUrl.toString());
}

let inFlightRefreshPromise: Promise<{ accessToken: string; expiresIn: number } | null> | null = null;
let authGeneration = 0;

export async function refreshWebServerToken(): Promise<{
  accessToken: string;
  expiresIn: number;
} | null> {
  if (inFlightRefreshPromise) return inFlightRefreshPromise;
  const genAtStart = authGeneration;
  inFlightRefreshPromise = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok || genAtStart !== authGeneration) return null;
      const data = (await res.json()) as {
        ok?: boolean;
        access_token?: string;
        expires_in?: number;
      };
      if (!data.ok || !data.access_token || genAtStart !== authGeneration) return null;
      return {
        accessToken: data.access_token,
        expiresIn: Number(data.expires_in) || 3600,
      };
    } catch {
      return null;
    } finally {
      inFlightRefreshPromise = null;
    }
  })();
  return inFlightRefreshPromise;
}

export async function logoutWebServerAuth(): Promise<void> {
  authGeneration += 1;
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // ignore network errors on logout
  }
}
