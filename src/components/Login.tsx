import { useState } from 'react';
import { useGoogleLogin } from '@react-oauth/google';
import { useAuth, GOOGLE_OAUTH_SCOPES } from '../store/AuthContext';
import {
  getNativeOAuthConfig,
  isAndroidNativeApp,
  openAndroidOAuthBrowser,
  startNativePkceOAuth,
} from '../lib/nativeAuth';
import { startWebServerLogin } from '../lib/webServerAuth';
import { LogIn } from 'lucide-react';

export default function Login() {
  const { setToken, webServerAuthEnabled, authError } = useAuth();
  const [androidNotice, setAndroidNotice] = useState<string | null>(null);
  const [webLoading, setWebLoading] = useState(false);
  const isAndroidApp = isAndroidNativeApp();

  const login = useGoogleLogin({
    onSuccess: (codeResponse) => {
      setToken(codeResponse.access_token, codeResponse.expires_in);
    },
    onError: (error) => console.log('Login Failed:', error),
    scope: GOOGLE_OAUTH_SCOPES,
  });

  const handleLoginClick = () => {
    if (!isAndroidApp) {
      if (webServerAuthEnabled) {
        setWebLoading(true);
        const hint = localStorage.getItem('google_login_hint') || undefined;
        startWebServerLogin(hint).finally(() => setWebLoading(false));
        return;
      }
      login();
      return;
    }
    const hint = localStorage.getItem('google_login_hint') || undefined;
    getNativeOAuthConfig()
      .then((cfg) =>
        cfg.pkceEnabled
          ? startNativePkceOAuth(GOOGLE_OAUTH_SCOPES, { hint, prompt: 'consent' })
          : openAndroidOAuthBrowser({ hint })
      )
      .then(() => {
        setAndroidNotice('已在系統瀏覽器開啟 Google 登入頁，完成授權後將自動返回 JunHouse；若未跳轉可再點擊按鈕重試');
      })
      .catch((err) => {
        console.error('Failed to launch Android OAuth browser:', err);
        setAndroidNotice('無法開啟系統瀏覽器，請確認手機已安裝 Chrome 或預設瀏覽器後再試。');
      });
  };

  return (
    <div className="glass-panel" style={{ padding: '3rem', textAlign: 'center', maxWidth: '400px', margin: '0 auto', marginTop: '10vh' }}>
      <h1 style={{ marginBottom: '1rem' }}>JunHouse</h1>
      <p style={{ marginBottom: '2rem' }}>登入您的 Google 帳戶，安全地同步您的記事與記帳資料。</p>
      
      <button className="btn btn-primary" onClick={handleLoginClick} disabled={webLoading} style={{ width: '100%', padding: '0.75rem' }}>
        <LogIn size={20} />
        {webLoading ? '正在前往 Google 登入...' : '使用 Google 帳號登入'}
      </button>

      {!isAndroidApp && webServerAuthEnabled && (
        <button
          className="btn btn-ghost"
          onClick={() => login()}
          style={{ width: '100%', padding: '0.65rem', marginTop: '0.6rem', fontSize: '0.88rem' }}
        >
          備援：使用傳統 Google 登入
        </button>
      )}

      {authError && (
        <div
          style={{
            marginTop: '1rem',
            padding: '0.75rem',
            borderRadius: '8px',
            background: 'rgba(220, 38, 38, 0.12)',
            border: '1px solid rgba(220, 38, 38, 0.35)',
            color: '#f87171',
            fontSize: '0.84rem',
            lineHeight: 1.5,
            textAlign: 'left',
          }}
        >
          {authError}
        </div>
      )}

      {androidNotice && (
        <p style={{ marginTop: '1rem', fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          {androidNotice}
        </p>
      )}
      
      <button className="btn btn-ghost" onClick={() => setToken('mock-token')} style={{ width: '100%', padding: '0.75rem', marginTop: '1rem' }}>
        本地測試模式 (免登入)
      </button>
    </div>
  );
}
