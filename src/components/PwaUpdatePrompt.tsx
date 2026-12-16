import { useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { RefreshCw, X } from 'lucide-react';

export default function PwaUpdatePrompt() {
  const [needRefresh, setNeedRefresh] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const triggerCheck = () => {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => regs.forEach((reg) => reg.update().catch(() => {})))
        .catch(() => {});
    };

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        setNeedRefresh(true);
      },
      onRegisteredSW(_swUrl, registration) {
        if (registration) {
          registration.update().catch(() => {});
        }
      },
    });

    updateSwRef.current = updateSW;

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerCheck();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', triggerCheck);
    window.addEventListener('pageshow', triggerCheck);
    const timer = window.setTimeout(triggerCheck, 1500);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', triggerCheck);
      window.removeEventListener('pageshow', triggerCheck);
      window.clearTimeout(timer);
    };
  }, []);

  if (!needRefresh) return null;

  return (
    <div className="toast-snackbar" role="status" style={{ borderColor: 'var(--accent-primary)' }}>
      <RefreshCw size={16} color="var(--accent-primary)" style={{ flexShrink: 0 }} />
      <span style={{ fontSize: '0.86rem' }}>發現 JunHouse 新版本，點擊即可套用最新功能</span>
      <button
        type="button"
        className="btn btn-primary"
        style={{ padding: '0.3rem 0.7rem', fontSize: '0.78rem' }}
        onClick={() => {
          void updateSwRef.current?.(true);
        }}
      >
        立即更新
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        style={{ padding: '0.25rem', color: 'var(--text-secondary)' }}
        onClick={() => setNeedRefresh(false)}
        aria-label="稍後更新"
      >
        <X size={15} />
      </button>
    </div>
  );
}
