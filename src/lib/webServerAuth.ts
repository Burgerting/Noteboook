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
      if (data?.url) {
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

export async function refreshWebServerToken(): Promise<{
  accessToken: string;
  expiresIn: number;
} | null> {
  if (inFlightRefreshPromise) return inFlightRefreshPromise;
  inFlightRefreshPromise = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        ok?: boolean;
        access_token?: string;
        expires_in?: number;
      };
      if (!data.ok || !data.access_token) return null;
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
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch {
    // ignore network errors on logout
  }
}
