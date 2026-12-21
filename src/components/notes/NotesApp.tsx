import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../../store/AuthContext';
import {
  getNotesList,
  getNoteContent,
  createNote,
  deleteNote,
  syncNote,
  getNotesWorkspaceMeta,
  saveNotesWorkspaceMeta,
  loadCachedNotesList,
  loadCachedNoteContent,
  loadCachedNotesMeta,
  loadNoteDraft,
  clearNoteDraft,
  getPendingNoteSync,
  removePendingNoteSync,
  flushPendingNoteSyncs,
  getPendingNoteIds,
  NOTE_SYNC_EVENT,
} from '../../lib/notesSync';
import type { NoteItem, NoteMetaEntry, NotesWorkspaceMeta, TrashedNoteEntry } from '../../lib/notesSync';
import NoteEditor from './NoteEditor';
import { Plus, Trash2, FileText, Loader2, ChevronDown, ChevronRight, Pin, Search, ArrowUpDown, Bookmark, RotateCcw, Archive, ArchiveRestore, CalendarClock, WifiOff } from 'lucide-react';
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
  const [isOfflineCache, setIsOfflineCache] = useState(false);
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
  const [sidebarView, setSidebarView] = useState<'active' | 'archived' | 'trash'>('active');
  const [activeTagFilter, setActiveTagFilter] = useState<string>('');
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<string>('');
  const [workspaceMeta, setWorkspaceMeta] = useState<NotesWorkspaceMeta>({ notes: {}, trash: [] });
  const workspaceMetaRef = useRef<NotesWorkspaceMeta>(workspaceMeta);
  workspaceMetaRef.current = workspaceMeta;
  const [notePreviews, setNotePreviews] = useState<Record<string, NotePreviewMeta>>({});
  const [undoDeletedNote, setUndoDeletedNote] = useState<{ title: string; content: string; meta?: NoteMetaEntry; trashId?: string } | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
  }, []);
  const showAndroidPin = isAndroidNativeWidgetAvailable();
  const pendingFlushLockRef = useRef(false);
  const [pendingSyncIds, setPendingSyncIds] = useState<Set<string>>(() => new Set(getPendingNoteIds()));
  const tokenRef = useRef(token);
  tokenRef.current = token;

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

  const flushPendingNotes = useCallback(async () => {
    if (!token || !activeFolderId) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const flushed = await flushPendingNoteSyncs(token, activeFolderId);
    if (flushed.length > 0) {
      setNotePreviews(prev => {
        const next = { ...prev };
        for (const item of flushed) {
          next[item.noteId] = summarizeNoteContent(item.mergedContent);
        }
        return next;
      });
      setNotes(prev =>
        prev.map(n => {
          const hit = flushed.find(f => f.noteId === n.id);
          return hit ? { ...n, modifiedTime: hit.serverModifiedTime } : n;
        })
      );
    }
    setPendingSyncIds(new Set(getPendingNoteIds()));
  }, [token, activeFolderId]);

  const flushPendingWidgetNotes = useCallback(async () => {
    const activeToken = tokenRef.current;
    if (!showAndroidPin || !activeToken || !activeFolderId || pendingFlushLockRef.current) return;
    pendingFlushLockRef.current = true;
    try {
      const pendingList = await getPendingWidgetNotes();
      for (const pn of pendingList) {
        if (pn.folderId && pn.folderId !== activeFolderId) continue;
        try {
          const content = pn.content || '';
          const baseContent = loadCachedNoteContent(pn.id) ?? '';
          const syncedResult = await syncNote(activeToken, pn.id, baseContent, content);
          await updateWidgetNoteContent({
            noteId: pn.id,
            folderId: activeFolderId,
            folderName: activeFolderName,
            title: pn.title || '',
            content: syncedResult.mergedContent,
            modifiedTime: syncedResult.serverModifiedTime || new Date().toISOString(),
            clearPending: true,
          });
        } catch (itemErr) {
          console.warn(`flushPendingWidgetNotes failed for ${pn.id}:`, itemErr);
        }
      }
    } catch (err) {
      console.warn('flushPendingWidgetNotes failed:', err);
    } finally {
      pendingFlushLockRef.current = false;
    }
  }, [showAndroidPin, activeFolderId, activeFolderName]);

  const loadNotes = async () => {
    if (!token || !activeFolderId) return;

    // Hydrate from localStorage cache immediately so offline or slow connections render right away
    const cachedList = loadCachedNotesList(activeFolderId);
    const cachedMeta = loadCachedNotesMeta(activeFolderId);
    if (cachedList.length > 0) {
      setWorkspaceMeta(cachedMeta);
      setListPinnedIds(new Set(
        Object.entries(cachedMeta.notes)
          .filter(([, m]) => m.pinned)
          .map(([id]) => id)
      ));
      setNotes(cachedList);
      const cachedPreviews: Record<string, NotePreviewMeta> = {};
      for (const n of cachedList) {
        const cachedText = loadCachedNoteContent(n.id);
        if (cachedText !== null) {
          cachedPreviews[n.id] = summarizeNoteContent(cachedText);
        }
      }
      if (Object.keys(cachedPreviews).length > 0) {
        setNotePreviews(prev => ({ ...prev, ...cachedPreviews }));
      }
      if (initialNoteId) {
        const target = cachedList.find(n => n.id === initialNoteId);
        if (target) {
          setActiveNote(target);
          onInitialNoteConsumed?.();
        }
      } else {
        const firstVisible = cachedList.find(n => !cachedMeta.notes[n.id]?.archived) || cachedList[0];
        setActiveNote(prev => (prev && cachedList.some(n => n.id === prev.id) ? prev : firstVisible));
      }
      setIsLoading(false);
    } else {
      setIsLoading(true);
      setActiveNote(null);
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOfflineCache(true);
      setIsLoading(false);
      return;
    }

    try {
      await flushPendingNotes();
      await flushPendingWidgetNotes();
      const [list, loadedMeta] = await Promise.all([
        getNotesList(token, activeFolderId),
        getNotesWorkspaceMeta(token, activeFolderId),
      ]);
      setIsOfflineCache(false);

      // Hydrate legacy localStorage pins if present
      let legacyPins: string[] = [];
      try {
        const saved = localStorage.getItem(`junhouse_pinned_notes_${activeFolderId}`);
        if (saved) legacyPins = JSON.parse(saved);
      } catch {
        legacyPins = [];
      }
      const mergedMeta: NotesWorkspaceMeta = {
        notes: { ...loadedMeta.notes },
        trash: [...loadedMeta.trash],
      };
      for (const pid of legacyPins) {
        if (!mergedMeta.notes[pid]) mergedMeta.notes[pid] = { pinned: true };
        else if (mergedMeta.notes[pid].pinned === undefined) mergedMeta.notes[pid].pinned = true;
      }
      setWorkspaceMeta(mergedMeta);
      setListPinnedIds(new Set(
        Object.entries(mergedMeta.notes)
          .filter(([, m]) => m.pinned)
          .map(([id]) => id)
      ));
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
        const firstVisible = list.find(n => !mergedMeta.notes[n.id]?.archived) || list[0];
        setActiveNote(prev => (prev && list.some(n => n.id === prev.id) ? prev : firstVisible));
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
      if (cachedList.length > 0 || loadCachedNotesList(activeFolderId).length > 0) {
        setIsOfflineCache(true);
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!token || !activeFolderId) return;
    setSidebarView('active');
    setActiveTagFilter('');
    setActiveCategoryFilter('');
    loadNotes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(token), activeFolderId]);

  const persistWorkspaceMeta = useCallback(async (nextMeta: NotesWorkspaceMeta) => {
    setWorkspaceMeta(nextMeta);
    if (token && activeFolderId) {
      try {
        await saveNotesWorkspaceMeta(token, activeFolderId, nextMeta);
      } catch (err) {
        console.warn('saveNotesWorkspaceMeta failed:', err);
      }
    }
  }, [token, activeFolderId]);

  const updateSingleNoteMeta = useCallback(async (noteId: string, patch: Partial<NoteMetaEntry>) => {
    const cur = workspaceMetaRef.current;
    const prevEntry = cur.notes[noteId] || {};
    const mergedEntry: NoteMetaEntry = { ...prevEntry, ...patch };
    const nextMeta: NotesWorkspaceMeta = {
      ...cur,
      notes: { ...cur.notes, [noteId]: mergedEntry },
    };
    await persistWorkspaceMeta(nextMeta);
  }, [persistWorkspaceMeta]);

  useEffect(() => {
    const refreshPending = () => setPendingSyncIds(new Set(getPendingNoteIds()));
    const handleOnline = () => {
      void flushPendingNotes();
      if (showAndroidPin) void flushPendingWidgetNotes();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void flushPendingNotes();
        if (showAndroidPin) void flushPendingWidgetNotes();
      }
    };
    window.addEventListener(NOTE_SYNC_EVENT, refreshPending);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener(NOTE_SYNC_EVENT, refreshPending);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [showAndroidPin, flushPendingNotes, flushPendingWidgetNotes]);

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
    if (!confirm(`確定要將「${note.name}」移至回收桶嗎？`)) return;
    if (!token || !activeFolderId) return;
    const draftContent = loadNoteDraft(note.id);
    const pendingContent = getPendingNoteSync(note.id)?.localContent;
    const cachedRaw = notePreviews[note.id]?.rawContent;
    
    try {
      const backupContent =
        draftContent !== null
          ? draftContent
          : (pendingContent !== undefined
            ? pendingContent
            : (cachedRaw !== undefined ? cachedRaw : await getNoteContent(token, note.id).catch(() => '')));
      await deleteNote(token, note.id);
      removePendingNoteSync(note.id);
      clearNoteDraft(note.id);
      setPendingSyncIds(new Set(getPendingNoteIds()));
      setNotes(prev => prev.filter(n => n.id !== note.id));
      if (activeNote?.id === note.id) {
        setActiveNote(null);
      }
      await removeNoteFromWidget(note.id);

      const cur = workspaceMetaRef.current;
      const oldNoteMeta = cur.notes[note.id];
      const nextNotesMeta = { ...cur.notes };
      delete nextNotesMeta[note.id];
      const trashId = `trash-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const trashedItem: TrashedNoteEntry = {
        id: trashId,
        title: note.name,
        content: backupContent,
        deletedAt: new Date().toISOString(),
        meta: oldNoteMeta,
      };
      await persistWorkspaceMeta({
        notes: nextNotesMeta,
        trash: [trashedItem, ...cur.trash].slice(0, 50),
      });

      setUndoDeletedNote({ title: note.name, content: backupContent, meta: oldNoteMeta, trashId });
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = window.setTimeout(() => setUndoDeletedNote(null), 8000);
    } catch (err) {
      console.error(err);
      alert('刪除失敗');
    }
  };

  const handleRestoreFromTrash = async (item: TrashedNoteEntry) => {
    if (!token || !activeFolderId) return;
    try {
      const restored = await createNote(token, activeFolderId, item.title, item.content);
      setNotes(prev => [restored, ...prev]);
      setNotePreviews(prev => ({ ...prev, [restored.id]: summarizeNoteContent(item.content) }));
      const cur = workspaceMetaRef.current;
      const nextNotesMeta = { ...cur.notes };
      if (item.meta) nextNotesMeta[restored.id] = item.meta;
      const nextTrash = cur.trash.filter(t => t.id !== item.id);
      await persistWorkspaceMeta({ notes: nextNotesMeta, trash: nextTrash });
      setSidebarView('active');
      setActiveNote(restored);
    } catch (err) {
      console.error('Restore from trash failed:', err);
      alert('還原筆記失敗');
    }
  };

  const handlePermanentDeleteTrash = async (trashId: string) => {
    const cur = workspaceMetaRef.current;
    await persistWorkspaceMeta({
      ...cur,
      trash: cur.trash.filter(t => t.id !== trashId),
    });
  };

  const handleEmptyTrash = async () => {
    if (!confirm('確定要永久清空回收桶嗎？此動作無法復原。')) return;
    const cur = workspaceMetaRef.current;
    await persistWorkspaceMeta({ ...cur, trash: [] });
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
      const cur = workspaceMetaRef.current;
      const nextNotesMeta = { ...cur.notes };
      if (target.meta) nextNotesMeta[restored.id] = target.meta;
      const nextTrash = target.trashId ? cur.trash.filter(t => t.id !== target.trashId) : cur.trash;
      await persistWorkspaceMeta({ notes: nextNotesMeta, trash: nextTrash });
      setActiveNote(restored);
    } catch (err) {
      console.error('Undo delete failed:', err);
      alert('復原筆記失敗');
    }
  };

  const toggleListPin = (e: React.MouseEvent, noteId: string) => {
    e.stopPropagation();
    const currentlyPinned = listPinnedIds.has(noteId);
    const nextPinned = !currentlyPinned;
    setListPinnedIds(prev => {
      const next = new Set(prev);
      if (nextPinned) next.add(noteId);
      else next.delete(noteId);
      try {
        if (activeFolderId) {
          localStorage.setItem(`junhouse_pinned_notes_${activeFolderId}`, JSON.stringify(Array.from(next)));
        }
      } catch {
        // Ignore
      }
      return next;
    });
    void updateSingleNoteMeta(noteId, { pinned: nextPinned });
  };

  const toggleArchiveNote = async (e: React.MouseEvent, noteId: string) => {
    e.stopPropagation();
    const isArchived = Boolean(workspaceMetaRef.current.notes[noteId]?.archived);
    await updateSingleNoteMeta(noteId, { archived: !isArchived });
    if (!isArchived && activeNote?.id === noteId) {
      setActiveNote(null);
    }
  };

  const handleNoteContentUpdated = useCallback((noteId: string, content: string, modifiedTime?: string) => {
    setNotePreviews(prev => ({ ...prev, [noteId]: summarizeNoteContent(content) }));
    if (modifiedTime) {
      setNotes(prev => prev.map(n => (n.id === noteId ? { ...n, modifiedTime } : n)));
    }
  }, []);

  const allCategories = Array.from(
    new Set(
      Object.values(workspaceMeta.notes)
        .map(m => (m.category || '').trim())
        .filter(Boolean)
    )
  );
  const allTags = Array.from(
    new Set(
      Object.values(workspaceMeta.notes)
        .flatMap(m => m.tags || [])
        .map(t => t.trim())
        .filter(Boolean)
    )
  );
  const todayIso = new Date().toISOString().split('T')[0];

  const visibleNotes = [...notes]
    .filter(n => {
      const m = workspaceMeta.notes[n.id];
      const isArchived = Boolean(m?.archived);
      if (sidebarView === 'archived' && !isArchived) return false;
      if (sidebarView === 'active' && isArchived) return false;
      if (activeCategoryFilter && (m?.category || '') !== activeCategoryFilter) return false;
      if (activeTagFilter && !(m?.tags || []).includes(activeTagFilter)) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.trim().toLowerCase();
      const snippet = notePreviews[n.id]?.rawContent || '';
      const tagText = (m?.tags || []).join(' ').toLowerCase();
      const catText = (m?.category || '').toLowerCase();
      return n.name.toLowerCase().includes(q) || snippet.toLowerCase().includes(q) || tagText.includes(q) || catText.includes(q);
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
      <div className={`glass-panel notes-sidebar ${isListExpanded ? 'is-expanded' : ''}`}>
        <div 
          style={{ padding: '1rem', borderBottom: isListExpanded ? '1px solid var(--border-color)' : 'none', display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', flexShrink: 0 }}
          onClick={() => setIsListExpanded(!isListExpanded)}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {isListExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
            <h3 style={{ margin: 0, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
              <span>{activeFolderId === personalFolderId ? '個人記事清單' : '共用記事清單'}</span>
              {isOfflineCache && (
                <span style={{
                  fontSize: '0.68rem',
                  fontWeight: 600,
                  padding: '0.1rem 0.42rem',
                  borderRadius: '999px',
                  backgroundColor: 'rgba(148, 163, 184, 0.2)',
                  color: 'var(--text-secondary)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.2rem',
                }}>
                  <WifiOff size={11} /> 離線快取
                </span>
              )}
            </h3>
          </div>
          <button className="btn btn-primary" style={{ padding: '0.4rem' }} onClick={(e) => { e.stopPropagation(); handleCreate(); }} disabled={isCreating}>
            {isCreating ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
          </button>
        </div>
        
        {isListExpanded && (
          <>
          {/* Pinned controls: View Tabs + Search/Filter */}
          <div style={{ flexShrink: 0, padding: '0.55rem 0.6rem 0.35rem', display: 'flex', flexDirection: 'column', gap: '0.45rem', borderBottom: '1px solid var(--border-color)' }}>
          {/* View Tabs: Active / Archived / Trash */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.25rem', background: 'var(--bg-subtle)', padding: '0.2rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-color)' }}>
            <button
              type="button"
              className={`btn ${sidebarView === 'active' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ padding: '0.28rem 0.25rem', fontSize: '0.75rem' }}
              onClick={() => setSidebarView('active')}
            >
              筆記 ({notes.filter(n => !workspaceMeta.notes[n.id]?.archived).length})
            </button>
            <button
              type="button"
              className={`btn ${sidebarView === 'archived' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ padding: '0.28rem 0.25rem', fontSize: '0.75rem' }}
              onClick={() => setSidebarView('archived')}
            >
              封存 ({notes.filter(n => Boolean(workspaceMeta.notes[n.id]?.archived)).length})
            </button>
            <button
              type="button"
              className={`btn ${sidebarView === 'trash' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ padding: '0.28rem 0.25rem', fontSize: '0.75rem' }}
              onClick={() => setSidebarView('trash')}
            >
              回收桶 ({workspaceMeta.trash.length})
            </button>
          </div>

          {sidebarView !== 'trash' && (
            <>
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
              {(allCategories.length > 0 || allTags.length > 0) && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem' }}>
                  <button
                    type="button"
                    className={`btn ${!activeCategoryFilter && !activeTagFilter ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ padding: '0.15rem 0.45rem', fontSize: '0.7rem', borderRadius: '999px', border: '1px solid var(--border-color)' }}
                    onClick={() => { setActiveCategoryFilter(''); setActiveTagFilter(''); }}
                  >
                    全部
                  </button>
                  {allCategories.map(cat => (
                    <button
                      key={`cat-${cat}`}
                      type="button"
                      className={`btn ${activeCategoryFilter === cat ? 'btn-primary' : 'btn-ghost'}`}
                      style={{ padding: '0.15rem 0.45rem', fontSize: '0.7rem', borderRadius: '999px', border: '1px solid var(--border-color)' }}
                      onClick={() => setActiveCategoryFilter(prev => (prev === cat ? '' : cat))}
                    >
                      📁 {cat}
                    </button>
                  ))}
                  {allTags.map(tag => (
                    <button
                      key={`tag-${tag}`}
                      type="button"
                      className={`btn ${activeTagFilter === tag ? 'btn-primary' : 'btn-ghost'}`}
                      style={{ padding: '0.15rem 0.45rem', fontSize: '0.7rem', borderRadius: '999px', border: '1px solid var(--border-color)' }}
                      onClick={() => setActiveTagFilter(prev => (prev === tag ? '' : tag))}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          </div>

          {/* Scrollable notes list */}
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0.45rem 0.6rem 0.65rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>

          {sidebarView === 'trash' ? (
            workspaceMeta.trash.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                回收桶目前是空的。
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="button" className="btn btn-ghost" style={{ padding: '0.25rem 0.5rem', fontSize: '0.74rem', color: 'var(--danger)' }} onClick={handleEmptyTrash}>
                    清空回收桶
                  </button>
                </div>
                {workspaceMeta.trash.map(item => (
                  <div
                    key={item.id}
                    style={{
                      padding: '0.65rem 0.75rem',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--bg-subtle)',
                      border: '1px solid var(--border-color)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.35rem',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.35rem' }}>
                      <strong style={{ fontSize: '0.88rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</strong>
                      <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', flexShrink: 0 }}>
                        {item.deletedAt.slice(5, 10)}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {summarizeNoteContent(item.content).snippet || '（空白筆記）'}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.35rem' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: '0.2rem 0.55rem', fontSize: '0.74rem' }}
                        onClick={() => handleRestoreFromTrash(item)}
                      >
                        <RotateCcw size={12} /> 還原
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '0.2rem 0.45rem', fontSize: '0.74rem', color: 'var(--danger)' }}
                        onClick={() => handlePermanentDeleteTrash(item.id)}
                      >
                        永久刪除
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )
          ) : isLoading ? (
            <div style={{ textAlign: 'center', padding: '2rem' }}><Loader2 className="animate-spin" color="var(--accent-primary)" /></div>
          ) : visibleNotes.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
              {sidebarView === 'archived'
                ? '目前沒有已封存的筆記。'
                : (notes.length === 0 ? '這個記事本目前沒有筆記。點擊上方 ➕ 建立第一篇吧！' : '找不到符合關鍵字的筆記')}
            </div>
          ) : (
            visibleNotes.map(note => {
              const meta = notePreviews[note.id];
              const nMeta = workspaceMeta.notes[note.id];
              const isListPinned = listPinnedIds.has(note.id);
              const isSelected = activeNote?.id === note.id;
              const dateLabel = note.modifiedTime ? new Date(note.modifiedTime).toLocaleDateString('zh-TW', { month: '2-digit', day: '2-digit' }) : '';
              const isOverdue = Boolean(nMeta?.dueDate && nMeta.dueDate < todayIso && (!meta || meta.todoTotal === 0 || meta.todoDone < meta.todoTotal));

              return (
              <div 
                key={note.id}
                onClick={() => {
                  setActiveNote(note);
                  if (typeof window !== 'undefined' && window.innerWidth <= 768) {
                    setIsListExpanded(false);
                  }
                }}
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
                    {pendingSyncIds.has(note.id) && (
                      <span
                        style={{
                          fontSize: '0.65rem',
                          fontWeight: 600,
                          padding: '0.05rem 0.35rem',
                          borderRadius: '999px',
                          backgroundColor: 'var(--accent-gold-soft)',
                          color: 'var(--warning)',
                          flexShrink: 0,
                        }}
                      >
                        待同步
                      </span>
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
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{ padding: '0.2rem', opacity: 0.65 }}
                      title={nMeta?.archived ? '解除封存' : '封存筆記'}
                      aria-label={nMeta?.archived ? '解除封存' : '封存筆記'}
                      onClick={(e) => toggleArchiveNote(e, note.id)}
                    >
                      {nMeta?.archived ? <ArchiveRestore size={13} color="var(--accent-primary)" /> : <Archive size={13} color="var(--text-secondary)" />}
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
                {(nMeta?.category || (nMeta?.tags && nMeta.tags.length > 0) || nMeta?.dueDate) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem', fontSize: '0.68rem' }}>
                    {nMeta?.category && (
                      <span style={{ padding: '0 5px', borderRadius: '4px', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-secondary)', border: '1px solid var(--border-color)' }}>
                        {nMeta.category}
                      </span>
                    )}
                    {nMeta?.tags?.map(t => (
                      <span key={t} style={{ padding: '0 5px', borderRadius: '4px', backgroundColor: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                        #{t}
                      </span>
                    ))}
                    {nMeta?.dueDate && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', padding: '0 5px', borderRadius: '4px', backgroundColor: isOverdue ? 'rgba(240,113,103,0.2)' : 'var(--accent-gold-soft)', color: isOverdue ? 'var(--danger)' : 'var(--accent-primary)', fontWeight: 600 }}>
                        <CalendarClock size={10} /> {nMeta.dueDate}
                      </span>
                    )}
                  </div>
                )}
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
          </>
        )}
      </div>

      {/* Main Editor Area */}
      <div className="glass-panel notes-editor">
        {activeNote ? (
          <NoteEditor
            key={activeNote.id}
            note={activeNote}
            folderName={activeFolderName}
            noteMeta={workspaceMeta.notes[activeNote.id]}
            onUpdateMeta={(patch) => updateSingleNoteMeta(activeNote.id, patch)}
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
