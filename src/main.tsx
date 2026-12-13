import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { GoogleOAuthProvider } from '@react-oauth/google'
import App from './App.tsx'
import { AuthProvider, GOOGLE_CLIENT_ID } from './store/AuthContext.tsx'
import './index.css'

if ('serviceWorker' in navigator) {
  let refreshing = false;
  const triggerSwUpdate = () => {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((reg) => reg.update().catch(() => {})))
      .catch(() => {});
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      triggerSwUpdate();
    }
  });
  window.addEventListener('focus', triggerSwUpdate);
  window.addEventListener('pageshow', triggerSwUpdate);
  window.setTimeout(triggerSwUpdate, 1500);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </GoogleOAuthProvider>
  </React.StrictMode>,
)
