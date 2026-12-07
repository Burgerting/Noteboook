import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../store/AuthContext';
import {
  getFolderMetadata,
  listSelectableDriveFolders,
  verifyFolderAccess,
  type DriveFolderItem,
} from '../lib/drive';
import { Folder, Loader2, RefreshCw, Search, X } from 'lucide-react';

interface Props {
  onClose: () => void;
  onAdd: (id: string, name: string) => void;
}

function extractFolderId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (match && match[1]) return match[1];
  const idMatch = trimmed.match(/^[a-zA-Z0-9_-]{10,}$/);
  return idMatch ? trimmed : null;
}

export default function FolderSelectModal({ onClose, onAdd }: Props) {
  const { token } = useAuth();
  const [folders, setFolders] = useState<DriveFolderItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [error, setError] = useState('');
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [addingFolderId, setAddingFolderId] = useState<string | null>(null);
  const [isAddingManual, setIsAddingManual] = useState(false);

  const loadFolders = useCallback(
    async (query: string) => {
      if (!token) return;
      try {
        setIsLoadingList(true);
        setError('');
        const list = await listSelectableDriveFolders(token, query);
        setFolders(list);
      } catch (err) {
        console.error('Failed to list Drive folders:', err);
        setError('無法讀取 Google Drive 資料夾清單，請點擊右上角重新整理或改貼連結加入。');
      } finally {
        setIsLoadingList(false);
      }
    },
    [token]
  );

  useEffect(() => {
    const timerId = window.setTimeout(
      () => {
        loadFolders(searchQuery);
      },
      searchQuery.trim() ? 250 : 0
    );
    return () => window.clearTimeout(timerId);
  }, [searchQuery, loadFolders]);

  const handleSelectFolder = async (folder: DriveFolderItem) => {
    if (!token || addingFolderId || isAddingManual) return;
    try {
      setAddingFolderId(folder.id);
      setError('');
      const isValid = await verifyFolderAccess(token, folder.id);
      if (isValid) {
        onAdd(folder.id, folder.name.trim());
      } else {
        setError('無效的資料夾連結或權限不足。請確認您有存取該資料夾的權限。');
      }
    } catch {
      setError('驗證資料夾時發生錯誤。');
    } finally {
      setAddingFolderId(null);
    }
  };

  const handleManualAdd = async () => {
    if (!token || addingFolderId || isAddingManual) return;
    const extractedId = extractFolderId(manualInput);
    if (!extractedId) {
      setError('請輸入有效的 Google Drive 資料夾連結或 ID。');
      return;
    }

    try {
      setIsAddingManual(true);
      setError('');
      const meta = await getFolderMetadata(token, extractedId);
      if (meta) {
        onAdd(meta.id, meta.name.trim());
      } else {
        setError('找不到該資料夾或存取權限不足。');
      }
    } catch {
      setError('讀取資料夾資訊時發生錯誤。');
    } finally {
      setIsAddingManual(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.55)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        className="glass-panel animate-fade-in"
        style={{
          padding: '1.25rem',
          width: '100%',
          maxWidth: '520px',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
          <h2 style={{ margin: 0, fontSize: '1.15rem' }}>新增共用記事本</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => loadFolders(searchQuery)}
              disabled={isLoadingList}
              title="重新整理清單"
              style={{ padding: '0.35rem' }}
            >
              <RefreshCw size={18} className={isLoadingList ? 'animate-spin' : ''} />
            </button>
            <button type="button" className="btn btn-ghost" onClick={onClose} style={{ padding: '0.35rem' }}>
              <X size={20} />
            </button>
          </div>
        </div>

        <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
          直接選取您已共用的 Google Drive 資料夾（或輸入關鍵字搜尋）。
        </p>

        <div style={{ position: 'relative' }}>
          <Search
            size={16}
            style={{
              position: 'absolute',
              left: '0.75rem',
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-secondary)',
              pointerEvents: 'none',
            }}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜尋資料夾名稱，例如 JUNJUN"
            style={{
              width: '100%',
              boxSizing: 'border-box',
              padding: '0.6rem 0.75rem 0.6rem 2.2rem',
              borderRadius: '0.5rem',
              border: '1px solid var(--border-color)',
              background: 'rgba(15, 23, 42, 0.7)',
              color: 'var(--text-primary)',
              fontSize: '0.92rem',
            }}
          />
        </div>

        {error && (
          <p style={{ margin: 0, color: 'var(--danger)', fontSize: '0.84rem', lineHeight: 1.4 }}>{error}</p>
        )}

        <div
          style={{
            flex: 1,
            minHeight: '180px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.45rem',
            paddingRight: '0.15rem',
          }}
        >
          {isLoadingList ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.6rem',
                color: 'var(--text-secondary)',
                padding: '2rem 0',
              }}
            >
              <Loader2 className="animate-spin" size={20} />
              <span>載入資料夾清單中...</span>
            </div>
          ) : folders.length === 0 ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-secondary)',
                fontSize: '0.88rem',
                padding: '2rem 0',
              }}
            >
              找不到符合的資料夾，可試試其他關鍵字或於下方貼上連結。
            </div>
          ) : (
            folders.map((folder) => {
              const isBusy = addingFolderId === folder.id;
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => handleSelectFolder(folder)}
                  disabled={Boolean(addingFolderId) || isAddingManual}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.65rem',
                    padding: '0.7rem 0.85rem',
                    borderRadius: '0.5rem',
                    border: '1px solid rgba(148, 163, 184, 0.2)',
                    background: 'rgba(30, 41, 59, 0.65)',
                    color: 'var(--text-primary)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontSize: '0.92rem',
                  }}
                >
                  {isBusy ? (
                    <Loader2 size={18} className="animate-spin" style={{ flexShrink: 0, color: '#60a5fa' }} />
                  ) : (
                    <Folder size={18} style={{ flexShrink: 0, color: '#60a5fa' }} />
                  )}
                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {folder.name}
                  </span>
                  {folder.shared && (
                    <span
                      style={{
                        flexShrink: 0,
                        fontSize: '0.72rem',
                        padding: '0.15rem 0.45rem',
                        borderRadius: '9999px',
                        backgroundColor: 'rgba(59, 130, 246, 0.18)',
                        border: '1px solid rgba(96, 165, 250, 0.4)',
                        color: '#93c5fd',
                      }}
                    >
                      共用
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div
          style={{
            borderTop: '1px solid rgba(148, 163, 184, 0.18)',
            paddingTop: '0.75rem',
            display: 'flex',
            gap: '0.5rem',
            alignItems: 'center',
          }}
        >
          <input
            type="text"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleManualAdd();
            }}
            placeholder="貼上 Drive 資料夾連結或 ID"
            style={{
              flex: 1,
              minWidth: 0,
              padding: '0.55rem 0.7rem',
              borderRadius: '0.5rem',
              border: '1px solid var(--border-color)',
              background: 'rgba(15, 23, 42, 0.7)',
              color: 'var(--text-primary)',
              fontSize: '0.86rem',
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleManualAdd}
            disabled={isAddingManual || Boolean(addingFolderId) || !manualInput.trim()}
            style={{ padding: '0.55rem 0.9rem', fontSize: '0.86rem', flexShrink: 0 }}
          >
            {isAddingManual ? <Loader2 size={16} className="animate-spin" /> : '加入'}
          </button>
        </div>
      </div>
    </div>
  );
}
