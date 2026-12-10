import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../../store/AuthContext';
import { getNotesList, getNoteContent, createNote, deleteNote } from '../../lib/notesSync';
import type { NoteItem } from '../../lib/notesSync';
import { updateFile } from '../../lib/drive';
import NoteEditor from './NoteEditor';
import { Plus, Trash2, FileText, Loader2, ChevronDown, ChevronRight, Pin, Search, ArrowUpDown, Bookmark, RotateCcw } from 'lucide-react';
import {
  isAndroidNativeWidgetAvailable,
  syncNotesCatalogToWidget,
  updateWidgetNoteContent,
  removeNoteFromWidget,
  getActiveWidgetBindings,
  getPendingWidgetNotes,
  pinNoteToAndroidHomeScreen,
} from '../../lib/stickyWidget';

interface NotePreviewMeta {
  snippet: string;
  wordCount: number;
  todoDone: number;
  todoTotal: number;
  rawContent: string;
}

function summarizeNoteContent(raw: string): NotePreviewMeta {
  const todos = Array.from(raw.matchAll(/^\s*(?:>\s*)*(?:[*+-]|\d+\.)\s+\[([ xX])\]/gm));
  const todoTotal = todos.length;
  const todoDone = todos.filter(m => m[1].toLowerCase() === 'x').length;
  const cleanedLines = raw
    .split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:[*+-]|\d+\.)\s+\[[ xX]\]\s*/, '').replace(/^#+\s*/, '').trim())
    .filter(l => l && !l.startsWith('!['));
  const snippet = (cleanedLines[0] || '').slice(0, 60);
  const wordCount = raw.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\s+/g, '').length;
  return { snippet, wordCount, todoDone, todoTotal, rawContent: raw };
}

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
  const [isListExpanded, setIsListExpanded] = useState(true);
  const [pinnedNoteIds, setPinnedNoteIds] = useState<Set<string>>(() => new Set());
  const [listPinnedIds, setListPinnedIds] = useState<Set<string>>(() => {
    try {
      const saved = activeFolderId ? localStorage.getItem(`junhouse_pinned_notes_${activeFolderId}`) : null;
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch {
      return new Set();
    }
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'title'>('updated');
  const [notePreviews, setNotePreviews] = useState<Record<string, NotePreviewMeta>>({});
  const [undoDeletedNote, setUndoDeletedNote] = useState<{ title: string; content: string } | null>(null);
  const undoTimerRef = useRef<number | null>(null);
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
      } else if (list.length > 0) {
        setActiveNote(prev => (prev && list.some(n => n.id === prev.id) ? prev : list[0]));
      }

      // Fetch note snippets/wordCount/todo progress in background (limit to first 30 notes)
      Promise.all(
        list.slice(0, 30).map(async (n) => {
          try {
            const txt = await getNoteContent(token, n.id);
            return [n.id, summarizeNoteContent(txt)] as const;
          } catch {
            return null;
          }
        })
      ).then((entries) => {
        const nextMap: Record<string, NotePreviewMeta> = {};
        for (const ent of entries) {
          if (ent) nextMap[ent[0]] = ent[1];
        }
        if (Object.keys(nextMap).length > 0) {
          setNotePreviews(prev => ({ ...prev, ...nextMap }));
        }
      });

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

  const handleDelete = async (e: React.MouseEvent, note: NoteItem) => {
    e.stopPropagation();
    if (!confirm(`確定要刪除「${note.name}」嗎？（刪除後 8 秒內可復原）`)) return;
    if (!token) return;
    const cachedRaw = notePreviews[note.id]?.rawContent;
    
    try {
      const backupContent = cachedRaw !== undefined ? cachedRaw : await getNoteContent(token, note.id).catch(() => '');
      await deleteNote(token, note.id);
      setNotes(prev => prev.filter(n => n.id !== note.id));
      if (activeNote?.id === note.id) {
        setActiveNote(null);
      }
      await removeNoteFromWidget(note.id);
      setUndoDeletedNote({ title: note.name, content: backupContent });
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = window.setTimeout(() => setUndoDeletedNote(null), 8000);
    } catch (err) {
      console.error(err);
      alert('刪除失敗');
    }
  };

  const handleUndoDeleteNote = async () => {
    if (!undoDeletedNote || !token || !activeFolderId) return;
    const target = undoDeletedNote;
    setUndoDeletedNote(null);
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    try {
      const restored = await createNote(token, activeFolderId, target.title, target.content);
      setNotes(prev => [restored, ...prev]);
      setNotePreviews(prev => ({ ...prev, [restored.id]: summarizeNoteContent(target.content) }));
      setActiveNote(restored);
    } catch (err) {
      console.error('Undo delete failed:', err);
      alert('復原筆記失敗');
    }
  };

  const toggleListPin = (e: React.MouseEvent, noteId: string) => {
    e.stopPropagation();
    setListPinnedIds(prev => {
      const next = new Set(prev);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      try {
        if (activeFolderId) {
          localStorage.setItem(`junhouse_pinned_notes_${activeFolderId}`, JSON.stringify(Array.from(next)));
        }
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const handleNoteContentUpdated = useCallback((noteId: string, content: string, modifiedTime?: string) => {
    setNotePreviews(prev => ({ ...prev, [noteId]: summarizeNoteContent(content) }));
    if (modifiedTime) {
      setNotes(prev => prev.map(n => (n.id === noteId ? { ...n, modifiedTime } : n)));
    }
  }, []);

  const visibleNotes = [...notes]
    .filter(n => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.trim().toLowerCase();
      const snippet = notePreviews[n.id]?.rawContent || '';
      return n.name.toLowerCase().includes(q) || snippet.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      const aPin = listPinnedIds.has(a.id) ? 1 : 0;
      const bPin = listPinnedIds.has(b.id) ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      if (sortBy === 'title') return a.name.localeCompare(b.name, 'zh-Hant');
      return new Date(b.modifiedTime).getTime() - new Date(a.modifiedTime).getTime();
    });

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
          <div style={{ flex: 1, overflowY: 'auto', padding: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
              <Search size={14} color="var(--text-secondary)" style={{ position: 'absolute', left: '0.55rem', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
              <input
                type="text"
                className="input-field"
                placeholder="搜尋標題或內容..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                style={{ padding: '0.4rem 0.55rem 0.4rem 1.85rem', fontSize: '0.82rem' }}
              />
            </div>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setSortBy(prev => (prev === 'updated' ? 'title' : 'updated'))}
              title={sortBy === 'updated' ? '目前依更新時間排序（點擊改為依標題）' : '目前依標題排序（點擊改為依更新時間）'}
              style={{ padding: '0.4rem 0.5rem', fontSize: '0.75rem', border: '1px solid var(--border-color)', whiteSpace: 'nowrap' }}
            >
              <ArrowUpDown size={13} /> {sortBy === 'updated' ? '時間' : '標題'}
            </button>
          </div>
          {isLoading ? (
            <div style={{ textAlign: 'center', padding: '2rem' }}><Loader2 className="animate-spin" color="var(--accent-primary)" /></div>
          ) : visibleNotes.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
              {notes.length === 0 ? '這個記事本目前沒有筆記。點擊上方 ➕ 建立第一篇吧！' : '找不到符合關鍵字的筆記'}
            </div>
          ) : (
            visibleNotes.map(note => {
              const meta = notePreviews[note.id];
              const isListPinned = listPinnedIds.has(note.id);
              const isSelected = activeNote?.id === note.id;
              const dateLabel = note.modifiedTime ? new Date(note.modifiedTime).toLocaleDateString('zh-TW', { month: '2-digit', day: '2-digit' }) : '';

              return (
              <div 
                key={note.id}
                onClick={() => setActiveNote(note)}
                style={{
                  display: 'flex', flexDirection: 'column', gap: '0.3rem', padding: '0.7rem 0.85rem',
                  cursor: 'pointer', borderRadius: 'var(--radius-sm)',
                  backgroundColor: isSelected ? 'var(--accent-soft)' : 'transparent',
                  borderLeft: isSelected ? '3px solid var(--accent-primary)' : '3px solid transparent',
                  borderBottom: '1px solid var(--border-color)',
                  transition: 'all 0.2s'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.35rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', overflow: 'hidden', flex: 1 }}>
                    <FileText size={15} color={isSelected ? "var(--accent-primary)" : "var(--text-secondary)"} style={{ flexShrink: 0 }} />
                    <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--text-primary)', fontWeight: isSelected ? 600 : 500, fontSize: '0.92rem' }}>{note.name}</span>
                    {pinnedNoteIds.has(note.id) && (
                      <Pin size={12} color="var(--accent-primary)" style={{ flexShrink: 0 }} />
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.1rem', flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: '0.2rem', opacity: isListPinned ? 1 : 0.45 }}
                      title={isListPinned ? '取消置頂' : '置頂筆記'}
                      onClick={(e) => toggleListPin(e, note.id)}
                    >
                      <Bookmark size={13} color={isListPinned ? "var(--warning)" : "var(--text-secondary)"} fill={isListPinned ? "var(--accent-gold)" : "none"} />
                    </button>
                    {showAndroidPin && (
                      <button
                        className="btn btn-ghost"
                        style={{ padding: '0.2rem', opacity: pinnedNoteIds.has(note.id) ? 1 : 0.55 }}
                        title="釘選到手機桌面"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePinNote(note);
                        }}
                      >
                        <Pin size={13} color="var(--accent-primary)" />
                      </button>
                    )}
                    <button 
                      className="btn btn-ghost" 
                      style={{ padding: '0.2rem', opacity: isSelected ? 1 : 0.45 }} 
                      onClick={(e) => handleDelete(e, note)}
                      aria-label="刪除筆記"
                    >
                      <Trash2 size={13} color="var(--danger)" />
                    </button>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
                  <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>
                    {meta?.snippet || '（空白筆記）'}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
                    {meta && meta.todoTotal > 0 && (
                      <span style={{ padding: '0 5px', borderRadius: '999px', backgroundColor: 'var(--accent-gold-soft)', color: 'var(--text-primary)', fontWeight: 600 }}>
                        {meta.todoDone}/{meta.todoTotal}
                      </span>
                    )}
                    {meta && <span>{meta.wordCount}字</span>}
                    {dateLabel && <span>{dateLabel}</span>}
                  </div>
                </div>
              </div>
              );
            })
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
            onNoteContentChange={handleNoteContentUpdated}
          />
        ) : (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)', flexDirection: 'column', gap: '1rem' }}>
            <FileText size={48} style={{ opacity: 0.2 }} />
            <p>請從左側清單選擇一則筆記，或點擊 ➕ 建立新筆記</p>
          </div>
        )}
      </div>

      {undoDeletedNote && (
        <div className="toast-snackbar" role="status">
          <span style={{ fontSize: '0.88rem' }}>已刪除「{undoDeletedNote.title}」</span>
          <button type="button" className="btn btn-primary" style={{ padding: '0.3rem 0.65rem', fontSize: '0.78rem' }} onClick={handleUndoDeleteNote}>
            <RotateCcw size={13} /> 復原
          </button>
        </div>
      )}

    </div>
  );
}
