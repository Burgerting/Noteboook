import { useMemo, useState } from 'react';
import { useGoogleLogin } from '@react-oauth/google';
import { CheckCircle2, ExternalLink, LogIn, AlertCircle } from 'lucide-react';
import { GOOGLE_OAUTH_SCOPES } from '../store/AuthContext';

export default function AndroidOAuthBridge() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const state = params.get('state') || '';
  const hint = params.get('hint') || undefined;
  const rawPrompt = params.get('prompt');
  const prompt: '' | 'consent' | 'select_account' | 'none' | undefined =
    rawPrompt === '' || rawPrompt === 'consent' || rawPrompt === 'select_account' || rawPrompt === 'none'
      ? rawPrompt
      : undefined;

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [returnUrls, setReturnUrls] = useState<{
    intentUrl: string;
    customSchemeUrl: string;
  } | null>(null);

  const login = useGoogleLogin({
    flow: 'implicit',
    scope: GOOGLE_OAUTH_SCOPES,
    hint,
    onSuccess: (tokenResponse) => {
      setErrorMsg(null);
      const qs = new URLSearchParams({
        access_token: tokenResponse.access_token,
        expires_in: String(tokenResponse.expires_in || 3600),
        state,
      }).toString();
      const customSchemeUrl = `syncapp://oauth-callback?${qs}`;
      const intentUrl = `intent://oauth-callback?${qs}#Intent;scheme=syncapp;package=com.eating.syncapp;end`;
      setReturnUrls({ intentUrl, customSchemeUrl });

      try {
        window.location.href = customSchemeUrl;
      } catch {
        // Fallback button remains visible below for one-tap return
      }
    },
    onError: (err) => {
      const desc = err?.error_description || err?.error || 'Google 授權失敗或已取消';
      setErrorMsg(desc);
    },
    onNonOAuthError: (err) => {
      setErrorMsg(
        err?.type === 'popup_closed'
          ? '登入視窗已關閉，請再試一次'
          : '無法開啟登入視窗，請確認瀏覽器未封鎖彈出視窗後再試'
      );
    },
  });

  return (
    <div
      className="glass-panel"
      style={{
        padding: '2.25rem 1.75rem',
        textAlign: 'center',
        maxWidth: '420px',
        margin: '0 auto',
        marginTop: '10vh',
      }}
    >
      {returnUrls ? (
        <>
          <CheckCircle2
            size={44}
            color="#34d399"
            style={{ margin: '0 auto 1rem', display: 'block' }}
          />
          <h1 style={{ fontSize: '1.35rem', marginBottom: '0.75rem' }}>
            Google 授權成功
          </h1>
          <p style={{ marginBottom: '1.5rem', color: 'var(--text-secondary)', fontSize: '0.92rem' }}>
            正在跳轉回 JunHouse；若幾秒後未自動切換，請點擊下方按鈕返回 App。
          </p>
          <a
            href={returnUrls.intentUrl}
            className="btn btn-primary"
            style={{
              width: '100%',
              padding: '0.85rem 1rem',
              justifyContent: 'center',
              textDecoration: 'none',
              marginBottom: '0.75rem',
            }}
          >
            <ExternalLink size={18} />
            返回 JunHouse 完成登入
          </a>
          <a
            href={returnUrls.customSchemeUrl}
            className="btn btn-ghost"
            style={{
              width: '100%',
              padding: '0.7rem 1rem',
              justifyContent: 'center',
              textDecoration: 'none',
              fontSize: '0.88rem',
            }}
          >
            備用跳轉連結
          </a>
        </>
      ) : (
        <>
          <h1 style={{ fontSize: '1.35rem', marginBottom: '0.75rem' }}>
            JunHouse Android 登入授權
          </h1>
          <p style={{ marginBottom: '1.75rem', color: 'var(--text-secondary)', fontSize: '0.92rem' }}>
            請在系統瀏覽器中完成 Google 帳號授權，授權成功後會自動返回 JunHouse。
          </p>

          {errorMsg && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                padding: '0.7rem 0.9rem',
                marginBottom: '1.25rem',
                borderRadius: '0.5rem',
                backgroundColor: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(239, 68, 68, 0.4)',
                color: '#fca5a5',
                fontSize: '0.86rem',
                textAlign: 'left',
              }}
            >
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setErrorMsg(null);
              login(prompt ? { prompt } : undefined);
            }}
            style={{ width: '100%', padding: '0.85rem 1rem', justifyContent: 'center' }}
          >
            <LogIn size={20} />
            使用 Google 帳號授權登入
          </button>
        </>
      )}
    </div>
  );
}
