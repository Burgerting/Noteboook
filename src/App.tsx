import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './store/AuthContext';
import Login from './components/Login';
import AndroidOAuthBridge from './components/AndroidOAuthBridge';
import NotesApp from './components/notes/NotesApp';
import AccountingApp from './components/accounting/AccountingApp';
import TravelApp from './components/travel/TravelApp';
import FoodApp from './components/food/FoodApp';
import { BookText, Calculator, Loader2, LogOut, Home, Users, FolderPlus, Edit2, X, Menu, Plane, Utensils, Sun, Moon, WifiOff } from 'lucide-react';
import { getOrCreatePersonalFolder } from './lib/drive';
import FolderSelectModal from './components/FolderSelect';
import { getPendingWidgetNote, onWidgetOpenNote } from './lib/stickyWidget';

function MainApp() {
  const { 
    token, 
    personalFolderId, 
    setPersonalFolderId, 
    logout,
    activeFolderId, 
    sharedFolders, 
    setActiveFolderId, 
    addSharedFolder, 
    renameSharedFolder, 
    removeSharedFolder,
    sessionExpired,
    reauthenticate,
  } = useAuth();
  
  const location = useLocation();
  const navigate = useNavigate();
  
  const activeApp = location.pathname.startsWith('/accounting') ? 'accounting' : location.pathname.startsWith('/travel') ? 'travel' : location.pathname.startsWith('/food') ? 'food' : 'notes';
  const [isInitializing, setIsInitializing] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);
  const [theme, setTheme] = useState<'forest' | 'dark'>(() => {
    try {
      return localStorage.getItem('junhouse_theme') === 'dark' ? 'dark' : 'forest';
    } catch {
      return 'forest';
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('junhouse_theme', theme);
    } catch {
      // Ignore storage error
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0f172a' : '#2F4A3C');
    }
  }, [theme]);

  const toggleTheme = () => setTheme(prev => (prev === 'forest' ? 'dark' : 'forest'));
  
  const closeSidebar = () => setIsSidebarOpen(false);
  
  const [showFolderModal, setShowFolderModal] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState('');
  const [pendingWidgetNoteId, setPendingWidgetNoteId] = useState<string | null>(null);

  useEffect(() => {
    if (!token || !personalFolderId) return;

    const handleOpen = (payload: { noteId?: string; folderId?: string } | null) => {
      if (!payload?.noteId) return;
      if (
        payload.folderId &&
        (payload.folderId === personalFolderId || sharedFolders.some(f => f.id === payload.folderId))
      ) {
        setActiveFolderId(payload.folderId);
      }
      setPendingWidgetNoteId(payload.noteId);
      navigate('/notes');
      closeSidebar();
    };

    getPendingWidgetNote().then(handleOpen);
    let unlisten: (() => void) | null = null;
    onWidgetOpenNote(handleOpen).then(fn => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [token, personalFolderId, sharedFolders, setActiveFolderId, navigate]);

  useEffect(() => {
    if (token && !personalFolderId && !isInitializing) {
      setIsInitializing(true);
      getOrCreatePersonalFolder(token)
        .then((id) => {
          setPersonalFolderId(id);
        })
        .catch(err => {
          console.error('Failed to initialize personal folder', err);
          alert('無法初始化個人資料夾，請重新登入');
        })
        .finally(() => {
          setIsInitializing(false);
        });
    }
  }, [token, personalFolderId, isInitializing, setPersonalFolderId]);

  const saveFolderName = (id: string) => {
    if (editFolderName.trim()) {
      renameSharedFolder(id, editFolderName.trim());
    }
    setEditingFolderId(null);
  };

  if (isInitializing || !personalFolderId) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)', color: 'var(--text-primary)' }}>
        <Loader2 className="animate-spin" size={48} color="var(--accent-primary)" />
        <span style={{ marginLeft: '1rem', fontSize: '1.2rem' }}>初始化您的個人空間...</span>
      </div>
    );
  }

  return (
    <div className="app-wrapper">
      {showFolderModal && (
        <FolderSelectModal 
          onClose={() => setShowFolderModal(false)}
          onAdd={(id, name) => {
            addSharedFolder(id, name);
            setShowFolderModal(false);
          }}
        />
      )}

      {/* Mobile Sidebar Overlay */}
      {isSidebarOpen && (
        <div className="sidebar-overlay" onClick={closeSidebar}></div>
      )}

      {/* Global Sidebar */}
      <div className={`global-sidebar ${isSidebarOpen ? 'open' : ''}`}>
        <div style={{ padding: '0 1.5rem', marginBottom: '2rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h1 style={{ 
            fontSize: '1.5rem', margin: 0, fontWeight: 800, 
            background: 'linear-gradient(to right, var(--accent-primary), var(--accent-secondary))', 
            WebkitBackgroundClip: 'text', 
            WebkitTextFillColor: 'transparent',
            letterSpacing: '-0.05em'
          }}>
            JunHouse
          </h1>
          <span style={{ fontSize: '0.7rem', padding: '2px 7px', borderRadius: '999px', background: 'var(--accent-gold-soft)', color: 'var(--text-primary)', fontWeight: 600 }}>
            {theme === 'forest' ? '墨綠奶油' : '深色模式'}
          </span>
        </div>

        {/* Personal Section */}
        <div style={{ padding: '0 0.5rem', marginBottom: '1.5rem' }}>
          <h3 style={{ padding: '0 1rem', fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--text-secondary)', marginBottom: '0.5rem', letterSpacing: '0.05em' }}>私人空間</h3>
          <div 
            className={`sidebar-item ${activeFolderId === personalFolderId ? 'active' : ''}`}
            onClick={() => { setActiveFolderId(personalFolderId); closeSidebar(); }}
          >
            <Home size={18} />
            <span style={{ fontWeight: 500 }}>我的專屬空間</span>
          </div>
        </div>

        {/* Shared Section */}
        <div style={{ padding: '0 0.5rem', flex: 1, overflowY: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', padding: '0 1rem' }}>
            <h3 style={{ fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--text-secondary)', letterSpacing: '0.05em', margin: 0 }}>與他人共用</h3>
            <button className="btn btn-ghost" style={{ padding: '0.2rem' }} onClick={() => setShowFolderModal(true)} title="新增共用空間">
              <FolderPlus size={16} />
            </button>
          </div>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            {sharedFolders.length === 0 ? (
              <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', padding: '1rem', textAlign: 'center' }}>尚未加入任何共用空間</div>
            ) : (
              sharedFolders.map(folder => (
                <div 
                  key={folder.id} 
                  className={`sidebar-item ${activeFolderId === folder.id ? 'active' : ''}`}
                  onClick={() => {
                    if (editingFolderId !== folder.id) {
                      setActiveFolderId(folder.id);
                      closeSidebar();
                    }
                  }}
                  style={{ justifyContent: 'space-between' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0, flex: 1 }}>
                    <Users size={16} style={{ flexShrink: 0 }} />
                    {editingFolderId === folder.id ? (
                      <input
                        autoFocus
                        value={editFolderName}
                        onChange={e => setEditFolderName(e.target.value)}
                        onBlur={() => saveFolderName(folder.id)}
                        onKeyDown={e => e.key === 'Enter' && saveFolderName(folder.id)}
                        style={{ width: '100%', minWidth: 0, padding: '4px', fontSize: '0.9rem', color: '#000', borderRadius: '4px', border: 'none' }}
                        onClick={e => e.stopPropagation()}
                      />
                    ) : (
                      <span style={{ wordBreak: 'break-word', lineHeight: 1.35, fontWeight: 500, fontSize: '0.92rem' }}>
                        {folder.customName || folder.originalName}
                      </span>
                    )}
                  </div>
                  {activeFolderId === folder.id && editingFolderId !== folder.id && (
                    <div style={{ display: 'flex', gap: '0.2rem' }}>
                      <button className="btn btn-ghost" style={{ padding: '0.1rem', color: '#fff', opacity: 0.8 }} onClick={(e) => { e.stopPropagation(); setEditFolderName(folder.customName || folder.originalName); setEditingFolderId(folder.id); }}>
                        <Edit2 size={14} />
                      </button>
                      <button className="btn btn-ghost" style={{ padding: '0.1rem', color: '#fff', opacity: 0.8 }} onClick={(e) => { e.stopPropagation(); if (confirm('確定要移除此共用空間嗎？這不會刪除雲端檔案。')) removeSharedFolder(folder.id); }}>
                        <X size={14} />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Main Area */}
      <div className="main-area">
        {/* Top Navbar */}
        <nav className="top-navbar">
          <div className="top-navbar-header">
            <button 
              className="btn btn-ghost mobile-menu-btn" 
              onClick={() => setIsSidebarOpen(true)}
              style={{ padding: '0.45rem' }}
              aria-label="開啟側邊欄"
            >
              <Menu size={22} />
            </button>
            <span className="mobile-brand-title">JunHouse</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={toggleTheme}
                aria-label={theme === 'forest' ? '切換為深色模式' : '切換為墨綠奶油模式'}
                title={theme === 'forest' ? '切換為深色模式' : '切換為墨綠奶油模式'}
                style={{ padding: '0.35rem 0.45rem' }}
              >
                {theme === 'forest' ? <Moon size={16} /> : <Sun size={16} />}
              </button>
              <button className="btn btn-ghost top-navbar-logout-mobile" onClick={logout}>
                <LogOut size={16} /> 登出
              </button>
            </div>
          </div>
          <div className="nav-tabs">
            <button 
              className={`nav-tab ${activeApp === 'notes' ? 'active' : ''}`}
              onClick={() => { navigate('/notes'); closeSidebar(); }}
            >
              <BookText size={18} /> 記事本
            </button>
            <button 
              className={`nav-tab ${activeApp === 'accounting' ? 'active' : ''}`}
              onClick={() => { navigate('/accounting'); closeSidebar(); }}
            >
              <Calculator size={18} /> 記帳本
            </button>
            <button 
              className={`nav-tab ${activeApp === 'travel' ? 'active' : ''}`}
              onClick={() => { navigate('/travel'); closeSidebar(); }}
            >
              <Plane size={18} /> 旅遊行程
            </button>
            <button 
              className={`nav-tab ${activeApp === 'food' ? 'active' : ''}`}
              onClick={() => { navigate('/food'); closeSidebar(); }}
            >
              <Utensils size={18} /> 吃什麼
            </button>
          </div>
          <div className="top-navbar-logout-desktop" style={{ alignItems: 'center', gap: '0.35rem', padding: 0 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={toggleTheme}
              aria-label={theme === 'forest' ? '切換為深色模式' : '切換為墨綠奶油模式'}
              title={theme === 'forest' ? '切換為深色模式' : '切換為墨綠奶油模式'}
              style={{ padding: '0.45rem 0.65rem', fontSize: '0.82rem' }}
            >
              {theme === 'forest' ? <Moon size={15} /> : <Sun size={15} />}
              <span>{theme === 'forest' ? '深色' : '墨綠奶油'}</span>
            </button>
            <button className="btn btn-ghost" style={{ padding: '0.5rem 0.85rem', fontSize: '0.85rem' }} onClick={logout}>
              <LogOut size={16} /> 登出
            </button>
          </div>
        </nav>

        {/* App Content */}
        <div className={`app-content ${activeApp === 'travel' ? 'travel-mode' : ''}`}>
          {isOffline && (
            <div style={{
              marginBottom: '1rem',
              padding: '0.65rem 1rem',
              borderRadius: '0.5rem',
              backgroundColor: 'rgba(100, 116, 139, 0.16)',
              border: '1px solid rgba(148, 163, 184, 0.45)',
              display: 'flex',
              alignItems: 'center',
              gap: '0.55rem',
              fontSize: '0.86rem',
            }}>
              <WifiOff size={16} style={{ flexShrink: 0 }} />
              <span>目前為離線模式：可瀏覽已快取的記事、記帳、旅遊行程與吃什麼清單（連網後自動同步）</span>
            </div>
          )}
          {!isOffline && sessionExpired && (
            <div style={{
              marginBottom: '1rem',
              padding: '0.75rem 1rem',
              borderRadius: '0.5rem',
              backgroundColor: 'rgba(245, 158, 11, 0.16)',
              border: '1px solid rgba(245, 158, 11, 0.45)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.75rem',
              flexWrap: 'wrap',
              fontSize: '0.88rem',
            }}>
              <span>Google 授權已逾時，點擊可立即無縫續期（保留目前頁面與空間，不需登出重進）</span>
              <button type="button" className="btn btn-primary" style={{ padding: '0.35rem 0.85rem', fontSize: '0.82rem' }} onClick={() => reauthenticate()}>
                立即續期
              </button>
            </div>
          )}
          {activeApp === 'notes' ? (
            <NotesApp
              key={activeFolderId}
              initialNoteId={pendingWidgetNoteId}
              onInitialNoteConsumed={() => setPendingWidgetNoteId(null)}
            />
          ) : activeApp === 'accounting' ? (
            <AccountingApp key={activeFolderId} />
          ) : activeApp === 'food' ? (
            <FoodApp key={activeFolderId} />
          ) : (
            <TravelApp key={activeFolderId} />
          )}
        </div>
      </div>
    </div>
  );
}

function App() {
  const { token } = useAuth();
  const isAndroidOAuthBridge = new URLSearchParams(window.location.search).get('android_oauth') === '1';
  if (isAndroidOAuthBridge) {
    return <AndroidOAuthBridge />;
  }
  return token ? <MainApp /> : <Login />;
}

export default App;
