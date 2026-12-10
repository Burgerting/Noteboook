import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../../store/AuthContext';
import { getNotesList, getNoteContent, createNote, deleteNote } from '../../lib/notesSync';
import type { NoteItem } from '../../lib/notesSync';
import { updateFile } from '../../lib/drive';
import NoteEditor from './NoteEditor';
import { Plus, Trash2, FileText, Loader2, ChevronDown, ChevronRight, Pin } from 'lucide-react';
import {
  isAndroidNativeWidgetAvailable,
  syncNotesCatalogToWidget,
  updateWidgetNoteContent,
  removeNoteFromWidget,
  getActiveWidgetBindings,
  getPendingWidgetNotes,
  pinNoteToAndroidHomeScreen,
} from '../../lib/stickyWidget';

interface NotesAppProps {
  initialNoteId?: string | null;
  onInitialNoteConsumed?: () => void;
}

export default function NotesApp({ initialNoteId, onInitialNoteConsumed }: NotesAppProps) {
  const { 
    token, 
    activeFolderId,
    personalFolderId,
    sharedFolders,
  } = useAuth();
  
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [activeNote, setActiveNote] = useState<NoteItem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [isListExpanded, setIsListExpanded] = useState(false);
  const [pinnedNoteIds, setPinnedNoteIds] = useState<Set<string>>(() => new Set());
  const showAndroidPin = isAndroidNativeWidgetAvailable();
  const pendingFlushLockRef = useRef(false);

  const activeFolderName =
    activeFolderId === personalFolderId
      ? '我的專屬空間'
      : sharedFolders.find(f => f.id === activeFolderId)?.customName ||
        sharedFolders.find(f => f.id === activeFolderId)?.originalName ||
        '共用空間';

  const refreshPinnedSet = useCallback(async () => {
    if (!showAndroidPin) return new Set<string>();
    const bindings = await getActiveWidgetBindings();
    const ids = new Set(bindings.map(b => b.noteId).filter(Boolean));
    setPinnedNoteIds(ids);
    return ids;
  }, [showAndroidPin]);

  const flushPendingWidgetNotes = useCallback(async () => {
    if (!showAndroidPin || !token || !activeFolderId || pendingFlushLockRef.current) return;
    pendingFlushLockRef.current = true;
    try {
      const pendingList = await getPendingWidgetNotes();
      for (const pn of pendingList) {
        if (pn.folderId && pn.folderId !== activeFolderId) continue;
        const content = pn.content || '';
        const updated = await updateFile(token, pn.id, content, 'text/markdown');
        await updateWidgetNoteContent({
          noteId: pn.id,
          folderId: activeFolderId,
          folderName: activeFolderName,
          title: pn.title || '',
          content,
          modifiedTime: updated?.modifiedTime || pn.modifiedTime,
          clearPending: true,
        });
      }
    } catch (err) {
      console.warn('flushPendingWidgetNotes failed:', err);
    } finally {
      pendingFlushLockRef.current = false;
    }
  }, [showAndroidPin, token, activeFolderId, activeFolderName]);

  const loadNotes = async () => {
    if (!token || !activeFolderId) return;
    setIsLoading(true);
    setActiveNote(null);
    try {
      await flushPendingWidgetNotes();
      const list = await getNotesList(token, activeFolderId);
      setNotes(list);

      await syncNotesCatalogToWidget(
        activeFolderId,
        activeFolderName,
        list.map(n => ({
          id: n.id,
          folderId: activeFolderId,
          folderName: activeFolderName,
          title: n.name,
          modifiedTime: n.modifiedTime,
        }))
      );

      if (initialNoteId) {
        const target = list.find(n => n.id === initialNoteId);
        if (target) {
          setActiveNote(target);
          onInitialNoteConsumed?.();
        }
      }

      if (showAndroidPin) {
        const pinnedIds = await refreshPinnedSet();
        const boundNotes = list.filter(n => pinnedIds.has(n.id));
        for (const bn of boundNotes) {
          getNoteContent(token, bn.id)
            .then(txt =>
              updateWidgetNoteContent({
                noteId: bn.id,
                folderId: activeFolderId,
                folderName: activeFolderName,
                title: bn.name,
                content: txt,
                modifiedTime: bn.modifiedTime,
                clearPending: false,
              })
            )
            .catch(() => {});
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadNotes();
  }, [token, activeFolderId]);

  useEffect(() => {
    if (!showAndroidPin) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        flushPendingWidgetNotes();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [showAndroidPin, flushPendingWidgetNotes]);

  useEffect(() => {
    if (!initialNoteId || notes.length === 0) return;
    const target = notes.find(n => n.id === initialNoteId);
    if (target) {
      setActiveNote(target);
      onInitialNoteConsumed?.();
    }
  }, [initialNoteId, notes, onInitialNoteConsumed]);

  const handlePinNote = async (note: NoteItem, knownContent?: string) => {
    if (!token || !activeFolderId) return;
    try {
      const content = knownContent !== undefined ? knownContent : await getNoteContent(token, note.id);
      const res = await pinNoteToAndroidHomeScreen({
        noteId: note.id,
        folderId: activeFolderId,
        folderName: activeFolderName,
        title: note.name,
        content,
        modifiedTime: note.modifiedTime,
        colorTheme: 'yellow',
      });
      if (!res.supported || !res.requested) {
        alert('您的手機桌面不支援自動釘選，請長按手機桌面 → 小工具 → 新增「JunHouse 便利貼」並選擇此筆記！');
      } else {
        setTimeout(() => {
          refreshPinnedSet();
        }, 1200);
      }
    } catch (err) {
      console.error('Pin widget failed:', err);
      alert('無法釘選便利貼，請改由手機桌面長按新增「JunHouse 便利貼」小工具。');
    }
  };

  const handleCreate = async () => {
    if (!token || !activeFolderId) return;
    const title = prompt('請輸入筆記標題：');
    if (!title) return;
    
    setIsCreating(true);
    try {
      const initialContent = '# ' + title + '\n\n';
      const newNote = await createNote(token, activeFolderId, title, initialContent);
      setNotes([newNote, ...notes]);
      setActiveNote(newNote);
      await updateWidgetNoteContent({
        noteId: newNote.id,
        folderId: activeFolderId,
        folderName: activeFolderName,
        title: newNote.name,
        content: initialContent,
        modifiedTime: newNote.modifiedTime,
      });
    } catch (e) {
      console.error(e);
      alert('建立筆記失敗');
    } finally {
      setIsCreating(false);
    }
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!confirm('您確定要刪除這則筆記嗎？')) return;
    if (!token) return;
    
    try {
      await deleteNote(token, id);
      setNotes(notes.filter(n => n.id !== id));
      if (activeNote?.id === id) {
        setActiveNote(null);
      }
      await removeNoteFromWidget(id);
    } catch (err) {
      console.error(err);
      alert('刪除失敗');
    }
  };

  return (
    <div className="notes-layout">
      
      {/* Sub Sidebar: Note List for current Workspace */}
      <div className="glass-panel notes-sidebar">
        <div 
          style={{ padding: '1rem', borderBottom: isListExpanded ? '1px solid var(--border-color)' : 'none', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
          onClick={() => setIsListExpanded(!isListExpanded)}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {isListExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
            <h3 style={{ margin: 0, fontSize: '1rem' }}>
              {activeFolderId === personalFolderId ? '個人記事清單' : '共用記事清單'}
            </h3>
          </div>
          <button className="btn btn-primary" style={{ padding: '0.4rem' }} onClick={(e) => { e.stopPropagation(); handleCreate(); }} disabled={isCreating}>
            {isCreating ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
          </button>
        </div>
        
        {isListExpanded && (
          <div style={{ flex: 1, overflowY: 'auto', padding: '0.5rem' }}>
          {isLoading ? (
            <div style={{ textAlign: 'center', padding: '2rem' }}><Loader2 className="animate-spin" color="var(--accent-primary)" /></div>
          ) : notes.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>這個記事本目前沒有筆記。點擊上方 ➕ 建立第一篇吧！</div>
          ) : (
            notes.map(note => (
              <div 
                key={note.id}
                onClick={() => setActiveNote(note)}
                style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.75rem 1rem',
                  cursor: 'pointer', borderRadius: 'var(--radius-sm)',
                  backgroundColor: activeNote?.id === note.id ? 'var(--bg-secondary)' : 'transparent',
                  borderLeft: activeNote?.id === note.id ? '3px solid var(--accent-primary)' : '3px solid transparent',
                  marginBottom: '0.25rem', transition: 'all 0.2s'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', overflow: 'hidden' }}>
                  <FileText size={16} color={activeNote?.id === note.id ? "var(--accent-primary)" : "var(--text-secondary)"} />
                  <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: activeNote?.id === note.id ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: activeNote?.id === note.id ? 500 : 400 }}>{note.name}</span>
                  {pinnedNoteIds.has(note.id) && (
                    <Pin size={12} color="var(--accent-primary)" style={{ flexShrink: 0 }} />
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.15rem', flexShrink: 0 }}>
                  {showAndroidPin && (
                    <button
                      className="btn btn-ghost"
                      style={{ padding: '0.25rem', opacity: pinnedNoteIds.has(note.id) ? 1 : 0.6 }}
                      title="釘選到手機桌面"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePinNote(note);
                      }}
                    >
                      <Pin size={14} color="var(--accent-primary)" />
                    </button>
                  )}
                  <button 
                    className="btn btn-ghost" 
                    style={{ padding: '0.25rem', opacity: activeNote?.id === note.id ? 1 : 0.4 }} 
                    onClick={(e) => handleDelete(e, note.id)}
                  >
                    <Trash2 size={14} color="var(--danger)" />
                  </button>
                </div>
              </div>
            ))
          )}
          </div>
        )}
      </div>

      {/* Main Editor Area */}
      <div className="glass-panel notes-editor">
        {activeNote ? (
          <NoteEditor
            note={activeNote}
            folderName={activeFolderName}
            onPinToWidget={showAndroidPin ? (txt) => handlePinNote(activeNote, txt) : undefined}
          />
        ) : (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)', flexDirection: 'column', gap: '1rem' }}>
            <FileText size={48} style={{ opacity: 0.2 }} />
            <p>請從左側清單選擇一則筆記，或點擊 ➕ 建立新筆記</p>
          </div>
        )}
      </div>

    </div>
  );
}
