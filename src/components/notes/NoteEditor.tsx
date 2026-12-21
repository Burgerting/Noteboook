import React, { useState, useEffect, useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useAuth } from '../../store/AuthContext';
import {
  getNoteContent,
  syncNote,
  loadCachedNoteContent,
  saveCachedNoteContent,
  loadNoteDraft,
  saveNoteDraft,
  clearNoteDraft,
  getPendingNoteSync,
  queuePendingNoteSync,
  removePendingNoteSync,
  NOTE_SYNC_EVENT,
} from '../../lib/notesSync';
import type { NoteItem, NoteMetaEntry } from '../../lib/notesSync';
import {
  findAllMarkdownTables,
  findTableAtOffset,
  serializeMarkdownTable,
  replaceTableInMarkdown,
  createEmptyMarkdownTable,
  insertTableRow,
  deleteTableRow,
  insertTableColumn,
  deleteTableColumn,
  evaluateMarkdownTableFormulas,
} from '../../lib/markdownTable';
import TableEditorModal from './TableEditorModal';
import { createFile, readFileAsObjectUrl } from '../../lib/drive';
import { Save, Loader2, Image as ImageIcon, CheckCircle, List, ListOrdered, CheckSquare, Edit3, Eye, Pin, Bold, Italic, Heading2, Link as LinkIcon, Table, Code2, Download, Printer, Share2, Tag, X, RotateCcw, CloudDownload } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { updateWidgetNoteContent } from '../../lib/stickyWidget';

interface NoteEditorProps {
  note: NoteItem;
  folderName?: string;
  noteMeta?: NoteMetaEntry;
  onUpdateMeta?: (patch: Partial<NoteMetaEntry>) => void;
  onPinToWidget?: (content: string) => void;
  onNoteContentChange?: (noteId: string, content: string, modifiedTime?: string) => void;
}

function normalizePreviewMarkdown(raw: string): string {
  // Cleanly format task-list inline headings (e.g. "- [ ] # 0723", "- [ ] 1. - # 我愛老貝") without changing checkbox order
  return raw.replace(
    /^(\s*(?:[*+-]|\d+\.)\s+\[[ xX]\]\s+)(?:\d+\.\s*[-–]\s*)?#{1,6}\s+(.+)$/gm,
    '$1**$2**'
  );
}

const ResizableImage = ({ 
  src, 
  alt, 
  originalUrl,
  updateImageWidth 
}: { 
  src: string, 
  alt?: string, 
  originalUrl: string,
  updateImageWidth: (oldUrl: string, newUrl: string) => void
}) => {
  const [width, setWidth] = useState<number | undefined>(() => {
    const match = originalUrl.match(/#width=(\d+)/);
    return match ? parseInt(match[1], 10) : undefined;
  });
  
  const [isResizing, setIsResizing] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const startX = useRef(0);
  const startWidth = useRef(0);

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
    startX.current = e.clientX;
    startWidth.current = containerRef.current?.offsetWidth || 0;
    
    let finalWidth = startWidth.current;
    
    const handleMouseMove = (e: MouseEvent) => {
      const deltaX = e.clientX - startX.current;
      finalWidth = Math.max(50, startWidth.current + deltaX);
      setWidth(finalWidth);
    };
    
    const handleMouseUp = () => {
      setIsResizing(false);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      
      const baseUrl = originalUrl.split('#')[0];
      const newUrl = `${baseUrl}#width=${Math.round(finalWidth)}`;
      updateImageWidth(originalUrl, newUrl);
    };
    
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  return (
    <div 
      ref={containerRef}
      style={{ 
        position: 'relative', 
        display: 'inline-block', 
        width: width ? `${width}px` : 'auto',
        maxWidth: '100%',
        margin: '0.5rem 0',
        border: isResizing ? '2px dashed var(--accent-primary)' : '2px solid transparent',
        transition: 'border 0.2s'
      }}
    >
      <img 
        src={src} 
        alt={alt} 
        style={{ 
          width: '100%', 
          display: 'block', 
          borderRadius: 'var(--radius-sm)',
          pointerEvents: isResizing ? 'none' : 'auto'
        }} 
      />
      <div 
        onMouseDown={handleMouseDown}
        style={{
          position: 'absolute',
          right: '-6px',
          top: 0,
          bottom: 0,
          width: '12px',
          cursor: 'col-resize',
          zIndex: 10,
          opacity: isResizing ? 1 : 0,
          backgroundColor: 'var(--accent-primary)',
          borderRadius: '4px',
          transition: 'opacity 0.2s',
        }}
        onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')}
        onMouseLeave={(e) => { if (!isResizing) e.currentTarget.style.opacity = '0'; }}
      />
    </div>
  );
};

const DriveAuthImage = ({
  src,
  alt,
  token,
  originalUrl,
  updateImageWidth,
}: {
  src: string;
  alt?: string;
  token: string | null;
  originalUrl: string;
  updateImageWidth: (oldUrl: string, newUrl: string) => void;
}) => {
  const driveIdMatch = src.match(/id=([a-zA-Z0-9_-]+)/);
  const driveFileId = src.includes('drive.google.com') || src.includes('mock-file-') ? driveIdMatch?.[1] : undefined;
  const [resolvedSrc, setResolvedSrc] = useState<string>(() => (driveFileId ? '' : src));
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!driveFileId || !token) {
      setResolvedSrc(src);
      return;
    }
    let active = true;
    let createdBlobUrl = '';
    setLoadFailed(false);
    readFileAsObjectUrl(token, driveFileId)
      .then((objUrl) => {
        if (!active) {
          if (objUrl.startsWith('blob:')) URL.revokeObjectURL(objUrl);
          return;
        }
        if (objUrl.startsWith('blob:')) createdBlobUrl = objUrl;
        setResolvedSrc(objUrl || src);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
    };
  }, [driveFileId, src, token]);

  if (loadFailed) {
    return (
      <div style={{ padding: '0.6rem 0.85rem', borderRadius: '0.45rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', color: 'var(--danger)', fontSize: '0.82rem', display: 'inline-block', margin: '0.4rem 0' }}>
        圖片無法載入：{alt || driveFileId}
      </div>
    );
  }
  if (!resolvedSrc) {
    return (
      <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>載入圖片中...</span>
    );
  }
  return (
    <ResizableImage
      src={resolvedSrc}
      alt={alt}
      originalUrl={originalUrl}
      updateImageWidth={updateImageWidth}
    />
  );
};

export default function NoteEditor({ note, folderName = '', noteMeta, onUpdateMeta, onPinToWidget, onNoteContentChange }: NoteEditorProps) {
  const { token, activeFolderId: folderId } = useAuth();
  
  const [content, setContent] = useState('');
  const [originalContent, setOriginalContent] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isReloadingCloud, setIsReloadingCloud] = useState(false);
  const [reloadFeedback, setReloadFeedback] = useState('');
  const [saveFeedback, setSaveFeedback] = useState<'idle' | 'synced' | 'offline_saved'>('idle');
  const [hasPendingSync, setHasPendingSync] = useState<boolean>(() => Boolean(getPendingNoteSync(note.id)));
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [shareFeedback, setShareFeedback] = useState('');
  const [newTagText, setNewTagText] = useState('');
  const [lastSavedAt, setLastSavedAt] = useState<string>(() =>
    note.modifiedTime ? new Date(note.modifiedTime).toLocaleTimeString('zh-TW', { hour12: false }) : ''
  );
  const [mode, setMode] = useState<'edit' | 'preview'>('preview');
  const [offlineMissingCache, setOfflineMissingCache] = useState(false);

  const [showTablePicker, setShowTablePicker] = useState(false);
  const [hoverTableSize, setHoverTableSize] = useState<{ cols: number; rows: number }>({ cols: 3, rows: 3 });
  const [customTableCols, setCustomTableCols] = useState(3);
  const [customTableRows, setCustomTableRows] = useState(3);
  const [cursorOffset, setCursorOffset] = useState(0);
  const [editingTableIndex, setEditingTableIndex] = useState<number | null>(null);
  
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tablePickerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef('');
  const originalContentRef = useRef('');
  const serverBaseContentRef = useRef('');
  const hasUserEditedRef = useRef(false);

  originalContentRef.current = originalContent;

  const updateLocalContent = (next: string) => {
    hasUserEditedRef.current = true;
    contentRef.current = next;
    setContent(next);
    if (next !== originalContentRef.current) {
      saveNoteDraft(note.id, next);
    } else {
      clearNoteDraft(note.id);
    }
  };

  const handleDiscardChanges = () => {
    if (contentRef.current === originalContentRef.current) return;
    if (!confirm('確定要放棄尚未儲存的編輯，恢復成上次儲存的版本嗎？')) return;
    clearNoteDraft(note.id);
    const reverted = originalContentRef.current;
    contentRef.current = reverted;
    setContent(reverted);
    hasUserEditedRef.current = false;
    setMode('preview');
  };

  const handleReloadFromCloud = async () => {
    if (!token || isReloadingCloud || isSaving) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      alert('目前處於離線狀態，無法從雲端重新載入。');
      return;
    }
    const hasUnsaved = contentRef.current !== originalContentRef.current || hasPendingSync;
    if (hasUnsaved) {
      if (!confirm('目前有尚未同步的本機修改，從雲端重新載入將會覆蓋並放棄本機修改，確定要繼續嗎？')) {
        return;
      }
    }

    setIsReloadingCloud(true);
    try {
      const serverText = await getNoteContent(token, note.id);
      clearNoteDraft(note.id);
      removePendingNoteSync(note.id);
      contentRef.current = serverText;
      serverBaseContentRef.current = serverText;
      hasUserEditedRef.current = false;
      setContent(serverText);
      setOriginalContent(serverText);
      setHasPendingSync(false);
      setSaveFeedback('synced');
      const nowIso = new Date().toISOString();
      setLastSavedAt(new Date(nowIso).toLocaleTimeString('zh-TW', { hour12: false }));
      onNoteContentChange?.(note.id, serverText, nowIso);
      if (folderId) {
        updateWidgetNoteContent({
          noteId: note.id,
          folderId,
          folderName,
          title: note.name,
          content: serverText,
          modifiedTime: nowIso,
        });
      }
      setReloadFeedback('已載入雲端 ✓');
      window.setTimeout(() => setReloadFeedback(''), 2500);
    } catch (e) {
      console.error('Reload from cloud failed:', e);
      alert('從雲端載入失敗，請確認網路連線後再試。');
    } finally {
      setIsReloadingCloud(false);
    }
  };

  const updateImageWidth = (oldUrl: string, newUrl: string) => {
    const updated = contentRef.current.split(oldUrl).join(newUrl);
    updateLocalContent(updated);
    window.setTimeout(() => handleSave(updated), 0);
  };

  useEffect(() => {
    let isMounted = true;
    hasUserEditedRef.current = false;
    setSaveFeedback('idle');
    setIsSuccess(false);

    const loadContent = async () => {
      if (!token) return;
      setOfflineMissingCache(false);
      const pending = getPendingNoteSync(note.id);
      const draft = loadNoteDraft(note.id);
      const cached = loadCachedNoteContent(note.id);

      setHasPendingSync(Boolean(pending));

      if (draft !== null) {
        const baseline = pending ? pending.localContent : (cached ?? '');
        contentRef.current = draft;
        setContent(draft);
        setOriginalContent(baseline);
        serverBaseContentRef.current = pending ? pending.baseContent : (cached ?? '');
        setLastSavedAt(note.modifiedTime ? new Date(note.modifiedTime).toLocaleTimeString('zh-TW', { hour12: false }) : '');
        setIsLoading(false);
      } else if (pending !== null) {
        contentRef.current = pending.localContent;
        setContent(pending.localContent);
        setOriginalContent(pending.localContent);
        serverBaseContentRef.current = pending.baseContent;
        setLastSavedAt(new Date(pending.updatedAt).toLocaleTimeString('zh-TW', { hour12: false }));
        setIsLoading(false);
      } else if (cached !== null) {
        contentRef.current = cached;
        setContent(cached);
        setOriginalContent(cached);
        serverBaseContentRef.current = cached;
        setLastSavedAt(note.modifiedTime ? new Date(note.modifiedTime).toLocaleTimeString('zh-TW', { hour12: false }) : '');
        setIsLoading(false);
      } else {
        setIsLoading(true);
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (cached === null && pending === null && draft === null && isMounted) {
          setOfflineMissingCache(true);
        }
        if (isMounted) setIsLoading(false);
        return;
      }

      try {
        const serverText = await getNoteContent(token, note.id);
        if (!isMounted) return;
        setOfflineMissingCache(false);

        const currentPending = getPendingNoteSync(note.id);
        const currentDraft = loadNoteDraft(note.id);

        if (!currentPending && currentDraft === null) {
          serverBaseContentRef.current = serverText;
        }

        if (!hasUserEditedRef.current && !currentPending && currentDraft === null) {
          contentRef.current = serverText;
          setContent(serverText);
          setOriginalContent(serverText);
          setLastSavedAt(note.modifiedTime ? new Date(note.modifiedTime).toLocaleTimeString('zh-TW', { hour12: false }) : '');
          onNoteContentChange?.(note.id, serverText, note.modifiedTime);
          if (folderId) {
            updateWidgetNoteContent({
              noteId: note.id,
              folderId,
              folderName,
              title: note.name,
              content: serverText,
              modifiedTime: note.modifiedTime,
            });
          }
        }
      } catch (e) {
        console.error('Failed to load note content', e);
        if (cached === null && pending === null && draft === null && typeof navigator !== 'undefined' && !navigator.onLine && isMounted) {
          setOfflineMissingCache(true);
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };
    loadContent();
    return () => { isMounted = false; };
  }, [note.id, token]);

  const handleSave = async (contentToSave = contentRef.current) => {
    if (!token || isSaving) return;
    setIsSaving(true);
    setIsSuccess(false);

    // Always persist to local cache & widget first so local state is never lost
    saveCachedNoteContent(note.id, contentToSave);
    onNoteContentChange?.(note.id, contentToSave);
    if (folderId) {
      updateWidgetNoteContent({
        noteId: note.id,
        folderId,
        folderName,
        title: note.name,
        content: contentToSave,
        modifiedTime: new Date().toISOString(),
      });
    }

    const existingPending = getPendingNoteSync(note.id);
    const baseContent = existingPending?.baseContent ?? serverBaseContentRef.current ?? originalContentRef.current;

    const saveOfflineToQueue = () => {
      queuePendingNoteSync({
        noteId: note.id,
        folderId: folderId || '',
        baseContent,
        localContent: contentToSave,
        updatedAt: new Date().toISOString(),
      });
      if (contentRef.current === contentToSave) {
        clearNoteDraft(note.id);
      }
      setOriginalContent(contentToSave);
      setHasPendingSync(true);
      setSaveFeedback('offline_saved');
      setIsSuccess(true);
      window.setTimeout(() => setIsSuccess(false), 3000);
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      saveOfflineToQueue();
      setIsSaving(false);
      return;
    }

    try {
      const { mergedContent, serverModifiedTime } = await syncNote(token, note.id, baseContent, contentToSave);
      removePendingNoteSync(note.id);
      serverBaseContentRef.current = mergedContent;

      if (contentRef.current === contentToSave) {
        contentRef.current = mergedContent;
        setContent(mergedContent);
        setOriginalContent(mergedContent);
        clearNoteDraft(note.id);
      } else {
        // User kept typing while save was in flight: preserve newer local edits
        setOriginalContent(mergedContent);
        saveNoteDraft(note.id, contentRef.current);
      }

      setHasPendingSync(false);
      setLastSavedAt(new Date(serverModifiedTime || Date.now()).toLocaleTimeString('zh-TW', { hour12: false }));
      onNoteContentChange?.(note.id, mergedContent, serverModifiedTime);
      if (folderId) {
        updateWidgetNoteContent({
          noteId: note.id,
          folderId,
          folderName,
          title: note.name,
          content: mergedContent,
          modifiedTime: serverModifiedTime,
        });
      }
      setSaveFeedback('synced');
      setIsSuccess(true);
      window.setTimeout(() => setIsSuccess(false), 3000);
    } catch (e) {
      console.warn('Cloud sync failed, queued locally for auto-sync on reconnect:', e);
      saveOfflineToQueue();
    } finally {
      setIsSaving(false);
    }
  };

  // Track online/offline & background auto-sync completion events
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    const handleSyncEvent = (e: Event) => {
      const detail = (e as CustomEvent).detail as {
        type?: string;
        noteId?: string;
        mergedContent?: string;
        serverModifiedTime?: string;
      } | undefined;
      if (!detail || detail.noteId !== note.id) return;

      if (detail.type === 'queued') {
        setHasPendingSync(true);
      } else if (detail.type === 'removed') {
        setHasPendingSync(false);
      } else if (detail.type === 'synced' && typeof detail.mergedContent === 'string') {
        serverBaseContentRef.current = detail.mergedContent;
        setHasPendingSync(Boolean(getPendingNoteSync(note.id)));
        setLastSavedAt(
          new Date(detail.serverModifiedTime || Date.now()).toLocaleTimeString('zh-TW', { hour12: false })
        );
        setSaveFeedback('synced');
        if (contentRef.current === originalContentRef.current) {
          contentRef.current = detail.mergedContent;
          setContent(detail.mergedContent);
          setOriginalContent(detail.mergedContent);
          clearNoteDraft(note.id);
        } else {
          setOriginalContent(detail.mergedContent);
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener(NOTE_SYNC_EVENT, handleSyncEvent);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener(NOTE_SYNC_EVENT, handleSyncEvent);
    };
  }, [note.id]);

  // Ctrl+S / Cmd+S manual save shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (contentRef.current !== originalContentRef.current || getPendingNoteSync(note.id)) {
          void handleSave(contentRef.current);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id, token, folderId]);

  // Close table picker when clicking outside
  useEffect(() => {
    if (!showTablePicker) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (tablePickerRef.current && !tablePickerRef.current.contains(e.target as Node)) {
        setShowTablePicker(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showTablePicker]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token || !folderId) return;
    
    setIsSaving(true);
    try {
      const driveFile = await createFile(token, folderId, file.name, file as any, file.type);
      const imageUrl = `https://drive.google.com/uc?id=${driveFile.id}`;
      const imageMarkdown = `\n![${file.name}](${imageUrl})\n`;
      
      const cursorPosition = textareaRef.current?.selectionStart || contentRef.current.length;
      const newContent = contentRef.current.slice(0, cursorPosition) + imageMarkdown + contentRef.current.slice(cursorPosition);
      
      updateLocalContent(newContent);
    } catch (err) {
      console.error(err);
      alert('圖片上傳失敗');
    } finally {
      setIsSaving(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const insertText = (prefix: string) => {
    setMode('edit');
    setTimeout(() => {
      const textarea = textareaRef.current;
      const current = contentRef.current;
      if (!textarea) {
        updateLocalContent(current + '\n' + prefix);
        return;
      }
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const before = current.substring(0, start);
      const needsNewline = before.length > 0 && !before.endsWith('\n');
      const actualPrefix = (needsNewline ? '\n' : '') + prefix;
      
      const newContent = before + actualPrefix + current.substring(end);
      updateLocalContent(newContent);
      
      setTimeout(() => {
        textarea.focus();
        const nextPos = start + actualPrefix.length;
        textarea.setSelectionRange(nextPos, nextPos);
        setCursorOffset(nextPos);
      }, 0);
    }, 50);
  };

  const wrapSelection = (beforeToken: string, afterToken: string, placeholder: string) => {
    setMode('edit');
    setTimeout(() => {
      const textarea = textareaRef.current;
      const current = contentRef.current;
      if (!textarea) {
        updateLocalContent(current + beforeToken + placeholder + afterToken);
        return;
      }
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const selected = current.substring(start, end) || placeholder;
      const next = current.substring(0, start) + beforeToken + selected + afterToken + current.substring(end);
      updateLocalContent(next);
      setTimeout(() => {
        textarea.focus();
        textarea.setSelectionRange(start + beforeToken.length, start + beforeToken.length + selected.length);
        setCursorOffset(start + beforeToken.length + selected.length);
      }, 0);
    }, 50);
  };

  const insertTableBySize = (cols: number, totalRows: number) => {
    const md = createEmptyMarkdownTable(cols, totalRows) + '\n';
    setShowTablePicker(false);
    insertText(md);
  };

  const applyActiveTableEdit = (
    mutator: (
      table: NonNullable<ReturnType<typeof findTableAtOffset>>['table'],
      rowIndex: number,
      colIndex: number
    ) => { headers: string[]; alignments: string[]; rows: string[][] }
  ) => {
    const info = findTableAtOffset(contentRef.current, cursorOffset);
    if (!info) return;
    const mutated = mutator(info.table, info.rowIndex, info.colIndex);
    const serialized = serializeMarkdownTable(mutated.headers, mutated.alignments, mutated.rows);
    const updated = replaceTableInMarkdown(contentRef.current, info.table, serialized);
    updateLocalContent(updated);
  };

  const handleExportMarkdown = () => {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${note.name || 'note'}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handlePrintNote = () => {
    const escapedTitle = (note.name || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    let bodyHtml = '';
    if (mode === 'preview' && previewRef.current) {
      const clone = previewRef.current.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('.no-print').forEach((el) => el.remove());
      clone.querySelectorAll('input[type="checkbox"]').forEach((el) => {
        const input = el as HTMLInputElement;
        if (input.checked) {
          input.setAttribute('checked', 'checked');
        } else {
          input.removeAttribute('checked');
        }
      });
      bodyHtml = clone.innerHTML;
    } else {
      const evaluatedMd = normalizePreviewMarkdown(evaluateMarkdownTableFormulas(content)) || '*尚未輸入任何內容。*';
      bodyHtml = renderToStaticMarkup(
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{evaluatedMd}</ReactMarkdown>
      );
    }

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      document.body.removeChild(iframe);
      return;
    }
    doc.open();
    doc.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapedTitle}</title>
<style>
  @page { margin: 16mm; }
  body {
    font-family: "Microsoft JhengHei", "PingFang TC", -apple-system, BlinkMacSystemFont, sans-serif;
    padding: 20px 24px;
    color: #1f2937;
    background: #ffffff;
    line-height: 1.65;
    font-size: 14px;
  }
  h1 {
    font-size: 22px;
    border-bottom: 2px solid #2F4A3C;
    padding-bottom: 8px;
    margin: 0 0 16px;
    color: #1f3329;
  }
  h2, h3, h4 { color: #1f3329; margin: 18px 0 8px; }
  p { margin: 0 0 10px; }
  ul, ol { padding-left: 22px; margin: 0 0 12px; }
  li { margin-bottom: 4px; }
  table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    margin: 12px 0 18px;
    font-size: 13px;
  }
  th, td {
    border: 1px solid #cbd5e1;
    padding: 7px 10px;
    text-align: left;
    vertical-align: middle;
    word-break: break-word;
    overflow-wrap: anywhere;
  }
  th {
    background-color: #f1f5f9;
    font-weight: 700;
    color: #1e293b;
  }
  tr { break-inside: avoid; }
  code {
    background: #f1f5f9;
    padding: 1px 5px;
    border-radius: 4px;
    font-family: Consolas, monospace;
    font-size: 12.5px;
  }
  pre {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    padding: 10px 12px;
    border-radius: 6px;
    white-space: pre-wrap;
    font-family: Consolas, monospace;
    font-size: 12.5px;
  }
  blockquote {
    border-left: 3px solid #2F4A3C;
    margin: 10px 0;
    padding: 4px 12px;
    color: #475569;
    background: #f8fafc;
  }
  img { max-width: 100%; height: auto; border-radius: 6px; margin: 6px 0; }
  .no-print { display: none !important; }
</style>
</head>
<body>
  <h1>${escapedTitle}</h1>
  ${bodyHtml}
</body>
</html>`);
    doc.close();
    iframe.contentWindow.focus();
    const cleanupIframe = () => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    };
    if (iframe.contentWindow) {
      iframe.contentWindow.onafterprint = cleanupIframe;
    }
    window.setTimeout(() => {
      iframe.contentWindow?.print();
      window.setTimeout(cleanupIframe, 60000);
    }, 300);
  };

  const handleShareNote = async () => {
    const shareText = `【${note.name}】\n\n${content}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: note.name, text: shareText });
        return;
      }
      await navigator.clipboard.writeText(shareText);
      setShareFeedback('已複製 ✓');
      window.setTimeout(() => setShareFeedback(''), 2500);
    } catch {
      try {
        await navigator.clipboard.writeText(shareText);
        setShareFeedback('已複製 ✓');
        window.setTimeout(() => setShareFeedback(''), 2500);
      } catch {
        alert('此瀏覽器不支援直接分享或剪貼簿寫入');
      }
    }
  };

  const previewRef = useRef<HTMLDivElement>(null);

  const toggleCheckboxByIndex = (targetIndex: number) => {
    let currentIndex = 0;
    let replaced = false;
    
    // 嚴格限制只能匹配行首 (包含縮排或引言) 的待辦事項，避免算入句子中間的假待辦造成錯位
    const newContent = content.replace(/^(\s*(?:>\s*)*(?:[*+-]|\d+\.)\s+)\[([ xX])\]/gm, (match, p1, p2) => {
      if (currentIndex === targetIndex) {
        replaced = true;
        currentIndex++;
        return p1 + (p2 === ' ' ? '[x]' : '[ ]');
      }
      currentIndex++;
      return match;
    });

    if (replaced) {
      updateLocalContent(newContent);
      handleSave(newContent);
    } else {
      console.error('Checkbox replacement failed. Index out of bounds.');
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    
    for (const item of Array.from(items)) {
      if (item.type.indexOf('image') === 0) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file || !token || !folderId) return;
        
        setIsSaving(true);
        try {
          const driveFile = await createFile(token, folderId, file.name || 'image.png', file as any, file.type);
          const imageUrl = `https://drive.google.com/uc?id=${driveFile.id}`;
          const imageMarkdown = `\n![${file.name || 'image'}](${imageUrl})\n`;
          
          const cursorPosition = textareaRef.current?.selectionStart || contentRef.current.length;
          const newContent = contentRef.current.slice(0, cursorPosition) + imageMarkdown + contentRef.current.slice(cursorPosition);
          
          updateLocalContent(newContent);
          handleSave(newContent);
        } catch (err) {
          console.error(err);
          alert('圖片貼上失敗');
        } finally {
          setIsSaving(false);
        }
        break;
      }
    }
  };

  if (isLoading) {
    return (
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Loader2 className="animate-spin" size={32} color="var(--accent-primary)" />
      </div>
    );
  }

  const isDirty = content !== originalContent;
  const wordCount = content.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\s+/g, '').length;
  const todoMatches = Array.from(content.matchAll(/^\s*(?:>\s*)*(?:[*+-]|\d+\.)\s+\[([ xX])\]/gm));
  const todoTotal = todoMatches.length;
  const todoDone = todoMatches.filter(m => m[1].toLowerCase() === 'x').length;
  const activeTableInfo = mode === 'edit' ? findTableAtOffset(content, cursorOffset) : null;
  const allTables = editingTableIndex !== null ? findAllMarkdownTables(content) : [];
  const modalTargetTable = editingTableIndex !== null ? allTables[editingTableIndex] ?? null : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Header & Toolbar */}
      <div style={{ padding: '1rem', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: '1.25rem' }}>{note.name}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            <span>{wordCount} 字</span>
            {todoTotal > 0 && (
              <span style={{ padding: '1px 7px', borderRadius: '999px', backgroundColor: 'var(--accent-gold-soft)', color: 'var(--text-primary)', fontWeight: 600 }}>
                待辦 {todoDone}/{todoTotal} 完成
              </span>
            )}
            <span>
              {isSaving ? (
                '同步雲端中...'
              ) : isDirty ? (
                <span style={{ color: 'var(--warning)', fontWeight: 600 }}>
                  未儲存變更（已暫存本機草稿，按儲存或 Ctrl+S 上傳）
                </span>
              ) : hasPendingSync ? (
                <span style={{ padding: '1px 7px', borderRadius: '999px', backgroundColor: 'var(--accent-gold-soft)', color: 'var(--warning)', fontWeight: 600 }}>
                  已存本機（連網後自動同步）
                </span>
              ) : saveFeedback === 'offline_saved' ? (
                '已暫存本機'
              ) : lastSavedAt ? (
                `已同步 ${lastSavedAt}`
              ) : (
                '已同步'
              )}
            </span>
          </div>
        </div>
        
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
          
          {/* Mode Switcher */}
          <div style={{ display: 'flex', background: 'var(--bg-subtle)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-sm)', padding: '0.2rem', marginRight: '0.25rem' }}>
            <button className={`btn ${mode === 'edit' ? 'btn-primary' : 'btn-ghost'}`} style={{ padding: '0.35rem 0.5rem', fontSize: '0.84rem' }} onClick={() => setMode('edit')} title="編輯模式">
              <Edit3 size={15} /> 編輯
            </button>
            <button className={`btn ${mode === 'preview' ? 'btn-primary' : 'btn-ghost'}`} style={{ padding: '0.35rem 0.5rem', fontSize: '0.84rem' }} onClick={() => setMode('preview')} title="預覽模式">
              <Eye size={15} /> 預覽
            </button>
          </div>

          {/* Formatting Toolbar */}
          <div style={{ display: 'flex', flexWrap: 'wrap', background: 'var(--bg-subtle)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-sm)', padding: '0.2rem', marginRight: '0.25rem', gap: '0.1rem' }}>
            <button className="btn btn-ghost" style={{ padding: '0.36rem' }} onClick={() => wrapSelection('**', '**', '粗體文字')} title="粗體">
              <Bold size={15} />
            </button>
            <button className="btn btn-ghost" style={{ padding: '0.36rem' }} onClick={() => wrapSelection('*', '*', '斜體文字')} title="斜體">
              <Italic size={15} />
            </button>
            <button className="btn btn-ghost" style={{ padding: '0.36rem' }} onClick={() => insertText('## ')} title="標題">
              <Heading2 size={15} />
            </button>
            <button className="btn btn-ghost" style={{ padding: '0.36rem' }} onClick={() => insertText('- ')} title="圓點列表">
              <List size={15} />
            </button>
            <button className="btn btn-ghost" style={{ padding: '0.36rem' }} onClick={() => insertText('1. ')} title="數字列表">
              <ListOrdered size={15} />
            </button>
            <button className="btn btn-ghost" style={{ padding: '0.36rem' }} onClick={() => insertText('- [ ] ')} title="待辦事項">
              <CheckSquare size={15} />
            </button>
            <button className="btn btn-ghost" style={{ padding: '0.36rem' }} onClick={() => wrapSelection('[', '](https://)', '連結文字')} title="插入連結">
              <LinkIcon size={15} />
            </button>
            <div ref={tablePickerRef} style={{ position: 'relative', display: 'inline-flex' }}>
              <button
                type="button"
                className={`btn ${showTablePicker ? 'btn-primary' : 'btn-ghost'}`}
                style={{ padding: '0.36rem' }}
                onClick={() => setShowTablePicker((prev) => !prev)}
                title="插入表格（自選大小）"
              >
                <Table size={15} />
              </button>
              {showTablePicker && (
                <div className="table-picker-popover">
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, marginBottom: '0.4rem', color: 'var(--text-primary)' }}>
                    插入表格：{hoverTableSize.cols} 欄 × {hoverTableSize.rows} 列（含表頭）
                  </div>
                  <div
                    className="table-picker-grid"
                    onMouseLeave={() => setHoverTableSize({ cols: customTableCols, rows: customTableRows })}
                  >
                    {Array.from({ length: 8 }, (_, rIdx) =>
                      Array.from({ length: 8 }, (_, cIdx) => {
                        const r = rIdx + 1;
                        const c = cIdx + 1;
                        const active = r <= hoverTableSize.rows && c <= hoverTableSize.cols;
                        return (
                          <button
                            key={`${r}-${c}`}
                            type="button"
                            className={`table-picker-cell ${active ? 'is-active' : ''}`}
                            aria-label={`${c} 欄 ${r} 列`}
                            onMouseEnter={() => {
                              setHoverTableSize({ cols: c, rows: r });
                              setCustomTableCols(c);
                              setCustomTableRows(r);
                            }}
                            onClick={() => insertTableBySize(c, r)}
                          />
                        );
                      })
                    )}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                      marginTop: '0.55rem',
                      paddingTop: '0.45rem',
                      borderTop: '1px solid var(--border-color)',
                      fontSize: '0.75rem',
                    }}
                  >
                    <input
                      type="number"
                      min={1}
                      max={20}
                      className="input-field"
                      value={customTableCols}
                      onChange={(e) => {
                        const v = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                        setCustomTableCols(v);
                        setHoverTableSize({ cols: v, rows: customTableRows });
                      }}
                      style={{ width: '48px', padding: '0.2rem 0.35rem', fontSize: '0.75rem' }}
                      aria-label="表格欄數"
                    />
                    <span>欄 ×</span>
                    <input
                      type="number"
                      min={2}
                      max={50}
                      className="input-field"
                      value={customTableRows}
                      onChange={(e) => {
                        const v = Math.max(2, Math.min(50, Number(e.target.value) || 2));
                        setCustomTableRows(v);
                        setHoverTableSize({ cols: customTableCols, rows: v });
                      }}
                      style={{ width: '48px', padding: '0.2rem 0.35rem', fontSize: '0.75rem' }}
                      aria-label="表格列數"
                    />
                    <span>列</span>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ padding: '0.2rem 0.5rem', fontSize: '0.74rem', marginLeft: 'auto' }}
                      onClick={() => insertTableBySize(customTableCols, customTableRows)}
                    >
                      插入
                    </button>
                  </div>
                </div>
              )}
            </div>
            <button className="btn btn-ghost" style={{ padding: '0.36rem' }} onClick={() => wrapSelection('```\n', '\n```', '程式碼')} title="程式碼區塊">
              <Code2 size={15} />
            </button>
            <button className="btn btn-ghost" style={{ padding: '0.36rem' }} onClick={() => fileInputRef.current?.click()} disabled={isSaving} title="上傳圖片">
              <ImageIcon size={15} />
            </button>
          </div>

          <input type="file" accept="image/*" ref={fileInputRef} style={{ display: 'none' }} onChange={handleImageUpload} />

          <button type="button" className="btn btn-ghost" onClick={handleExportMarkdown} title="下載 Markdown 檔案" style={{ padding: '0.38rem' }}>
            <Download size={15} />
          </button>
          <button type="button" className="btn btn-ghost" onClick={handlePrintNote} title="列印 / 另存 PDF" style={{ padding: '0.38rem' }}>
            <Printer size={15} />
          </button>
          <button type="button" className="btn btn-ghost" onClick={handleShareNote} title="單則分享 / 複製全文" style={{ padding: '0.38rem 0.5rem', fontSize: '0.76rem' }}>
            <Share2 size={15} /> {shareFeedback || '分享'}
          </button>

          {onPinToWidget && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => onPinToWidget(content)}
              title="釘選到手機桌面便利貼"
              style={{ padding: '0.4rem 0.55rem', fontSize: '0.8rem' }}
            >
              <Pin size={15} color="var(--accent-primary)" /> 釘選桌面
            </button>
          )}
          
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleDiscardChanges}
            disabled={!isDirty || isSaving || isReloadingCloud}
            title={isDirty ? '放棄尚未儲存的編輯，恢復成上次儲存的版本' : '目前沒有未儲存的編輯'}
            style={{
              padding: '0.38rem 0.55rem',
              fontSize: '0.8rem',
              color: isDirty ? 'var(--danger)' : undefined,
              opacity: isDirty ? 1 : 0.45,
            }}
          >
            <RotateCcw size={15} /> 放棄變更
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleReloadFromCloud}
            disabled={isSaving || isReloadingCloud || !isOnline}
            title="從 Google Drive 重新載入雲端最新版本"
            style={{ padding: '0.38rem 0.55rem', fontSize: '0.8rem' }}
          >
            {isReloadingCloud ? <Loader2 size={15} className="animate-spin" /> : <CloudDownload size={15} />}
            {isReloadingCloud ? '載入中...' : reloadFeedback || '重載雲端'}
          </button>

          <button
            className={`btn ${isDirty || hasPendingSync ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => handleSave()}
            disabled={isSaving || (!isDirty && !hasPendingSync && !isSuccess)}
          >
            {isSaving ? <Loader2 size={18} className="animate-spin" /> : isSuccess ? <CheckCircle size={18} color="var(--success)" /> : <Save size={18} />}
            {isSaving
              ? '同步中...'
              : isSuccess && !isDirty
              ? hasPendingSync
                ? '已暫存本機'
                : '已同步'
              : !isOnline
              ? '存本機'
              : !isDirty && hasPendingSync
              ? '立即同步'
              : '儲存'}
          </button>
        </div>
      </div>

      {/* Metadata Strip: Category / Tags / Due Date */}
      {onUpdateMeta && (
        <div style={{ padding: '0.5rem 1rem', borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-subtle)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem' }}>
          <select
            className="input-field"
            aria-label="筆記分類"
            value={noteMeta?.category || ''}
            onChange={e => onUpdateMeta({ category: e.target.value || undefined })}
            style={{ width: 'auto', padding: '0.22rem 0.45rem', fontSize: '0.76rem' }}
          >
            <option value="">分類（未指定）</option>
            <option value="生活">生活</option>
            <option value="工作">工作</option>
            <option value="旅遊">旅遊</option>
            <option value="購物清單">購物清單</option>
            <option value="家庭">家庭</option>
          </select>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', flexWrap: 'wrap' }}>
            <Tag size={13} color="var(--text-secondary)" />
            {(noteMeta?.tags || []).map(tag => (
              <span key={tag} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem', padding: '0.1rem 0.45rem', borderRadius: '999px', backgroundColor: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                #{tag}
                <button
                  type="button"
                  onClick={() => onUpdateMeta({ tags: (noteMeta?.tags || []).filter(t => t !== tag) })}
                  style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'inline-flex' }}
                  aria-label={`移除標籤 ${tag}`}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
            <input
              type="text"
              className="input-field"
              placeholder="＋標籤後按 Enter"
              value={newTagText}
              onChange={e => setNewTagText(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && newTagText.trim()) {
                  e.preventDefault();
                  const tag = newTagText.trim().replace(/^#/, '');
                  const cur = noteMeta?.tags || [];
                  if (tag && !cur.includes(tag)) {
                    onUpdateMeta({ tags: [...cur, tag] });
                  }
                  setNewTagText('');
                }
              }}
              style={{ width: '112px', padding: '0.2rem 0.45rem', fontSize: '0.75rem' }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', marginLeft: 'auto' }}>
            <span style={{ color: 'var(--text-secondary)' }}>到期提醒：</span>
            <input
              type="date"
              className="input-field"
              aria-label="待辦到期日"
              value={noteMeta?.dueDate || ''}
              onChange={e => onUpdateMeta({ dueDate: e.target.value || undefined })}
              style={{ width: 'auto', padding: '0.2rem 0.4rem', fontSize: '0.75rem' }}
            />
            {noteMeta?.dueDate && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => onUpdateMeta({ dueDate: undefined })}
                style={{ padding: '0.15rem', color: 'var(--text-secondary)' }}
                aria-label="清除到期日"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      )}
      
      {/* Editor / Preview Area */}
      <div style={{ flex: 1, overflow: 'auto', position: 'relative' }}>
        {offlineMissingCache && !isLoading ? (
          <div style={{ padding: '2rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.92rem' }}>
            目前為離線模式，此篇筆記尚未快取。請於連網狀態下開啟過一次，之後即可離線瀏覽。
          </div>
        ) : mode === 'edit' ? (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            {activeTableInfo && (
              <div className="note-table-toolbar">
                <span style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--accent-primary)' }}>
                  表格工具（{activeTableInfo.table.headers.length} 欄 × {activeTableInfo.table.rows.length + 1} 列）
                </span>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.2rem 0.45rem', fontSize: '0.74rem', border: '1px solid var(--border-color)' }}
                  onClick={() =>
                    applyActiveTableEdit((table, rowIndex) =>
                      insertTableRow(table, rowIndex < 0 ? 0 : rowIndex)
                    )
                  }
                >
                  ＋上列
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.2rem 0.45rem', fontSize: '0.74rem', border: '1px solid var(--border-color)' }}
                  onClick={() =>
                    applyActiveTableEdit((table, rowIndex) =>
                      insertTableRow(table, rowIndex < 0 ? 0 : rowIndex + 1)
                    )
                  }
                >
                  ＋下列
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.2rem 0.45rem', fontSize: '0.74rem', border: '1px solid var(--border-color)', color: 'var(--danger)' }}
                  disabled={activeTableInfo.table.rows.length <= 1 || activeTableInfo.rowIndex < 0}
                  onClick={() =>
                    applyActiveTableEdit((table, rowIndex) =>
                      deleteTableRow(table, Math.max(0, rowIndex))
                    )
                  }
                >
                  －刪列
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.2rem 0.45rem', fontSize: '0.74rem', border: '1px solid var(--border-color)' }}
                  onClick={() =>
                    applyActiveTableEdit((table, _rowIndex, colIndex) =>
                      insertTableColumn(table, colIndex)
                    )
                  }
                >
                  ＋左欄
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.2rem 0.45rem', fontSize: '0.74rem', border: '1px solid var(--border-color)' }}
                  onClick={() =>
                    applyActiveTableEdit((table, _rowIndex, colIndex) =>
                      insertTableColumn(table, colIndex + 1)
                    )
                  }
                >
                  ＋右欄
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.2rem 0.45rem', fontSize: '0.74rem', border: '1px solid var(--border-color)', color: 'var(--danger)' }}
                  disabled={activeTableInfo.table.headers.length <= 1}
                  onClick={() =>
                    applyActiveTableEdit((table, _rowIndex, colIndex) =>
                      deleteTableColumn(table, colIndex)
                    )
                  }
                >
                  －刪欄
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ padding: '0.2rem 0.55rem', fontSize: '0.74rem', marginLeft: 'auto' }}
                  onClick={() => setEditingTableIndex(activeTableInfo.tableIndex)}
                >
                  視覺化編輯表格
                </button>
              </div>
            )}
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => {
                updateLocalContent(e.target.value);
                setCursorOffset(e.target.selectionStart);
              }}
              onSelect={(e) => setCursorOffset(e.currentTarget.selectionStart)}
              onKeyUp={(e) => setCursorOffset(e.currentTarget.selectionStart)}
              onClick={(e) => setCursorOffset(e.currentTarget.selectionStart)}
              onPaste={handlePaste}
              style={{
                width: '100%',
                flex: 1,
                minHeight: 0,
                resize: 'none',
                border: 'none',
                background: 'transparent',
                color: 'inherit',
                padding: '1.5rem',
                fontFamily: 'monospace',
                fontSize: '1rem',
                lineHeight: 1.6,
                outline: 'none'
              }}
              placeholder="開始輸入您的筆記 (支援 Markdown 語法，您可以直接 Ctrl+V 貼上圖片；完成後請按「儲存」或 Ctrl+S 上傳)..."
            />
          </div>
        ) : (
          <div ref={previewRef} style={{ padding: '1.5rem', lineHeight: 1.6, fontSize: '1rem' }}>
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                img: ({ src, alt }) => {
                  const originalUrl = src || '';
                  const cleanSrc = originalUrl.split('#')[0];
                  return (
                    <DriveAuthImage
                      src={cleanSrc}
                      alt={alt}
                      token={token}
                      originalUrl={originalUrl}
                      updateImageWidth={updateImageWidth}
                    />
                  );
                },
                input: ({ node, checked, type, ...props }) => {
                  if (type === 'checkbox') {
                    return (
                      <input 
                        type="checkbox" 
                        checked={checked} 
                        onChange={(e) => {
                          if (previewRef.current) {
                            const checkboxes = Array.from(previewRef.current.querySelectorAll('input[type="checkbox"]'));
                            const index = checkboxes.indexOf(e.target as HTMLInputElement);
                            if (index !== -1) {
                              toggleCheckboxByIndex(index);
                            }
                          }
                        }} 
                        style={{ cursor: 'pointer', marginRight: '0.5rem', transform: 'scale(1.2)', marginLeft: '-1.25rem' }}
                      />
                    );
                  }
                  return <input type={type} {...props} />;
                },
                ul: ({node, ...props}) => <ul style={{ paddingLeft: '1.5rem', marginBottom: '1rem' }} {...props} />,
                ol: ({node, ...props}) => <ol style={{ paddingLeft: '1.5rem', marginBottom: '1rem' }} {...props} />,
                li: ({node, className, ...props}) => (
                  <li 
                    style={{ 
                      marginBottom: '0.5rem', 
                      listStyleType: className?.includes('task-list-item') ? 'none' : 'inherit'
                    }} 
                    className={className} 
                    {...props} 
                  />
                ),
                table: ({ node: _node, children, ...props }) => (
                  <div className="note-table-wrapper">
                    <div className="no-print" style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.25rem' }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: '0.18rem 0.5rem', fontSize: '0.72rem', border: '1px solid var(--border-color)' }}
                        onClick={(e) => {
                          const wrapper = e.currentTarget.closest('.note-table-wrapper');
                          const tableEl = wrapper?.querySelector('table');
                          if (previewRef.current && tableEl) {
                            const tables = Array.from(previewRef.current.querySelectorAll('table'));
                            const idx = tables.indexOf(tableEl);
                            if (idx !== -1) {
                              setEditingTableIndex(idx);
                            }
                          }
                        }}
                      >
                        <Table size={12} /> 編輯表格
                      </button>
                    </div>
                    <div style={{ overflowX: 'auto' }}>
                      <table className="note-markdown-table" {...props}>
                        {children}
                      </table>
                    </div>
                  </div>
                ),
              }}
            >
              {normalizePreviewMarkdown(evaluateMarkdownTableFormulas(content)) || '*尚未輸入任何內容。*'}
            </ReactMarkdown>
          </div>
        )}
      </div>

      {modalTargetTable && editingTableIndex !== null && (
        <TableEditorModal
          initialTable={modalTargetTable}
          allTables={allTables}
          currentTableIndex={editingTableIndex}
          onClose={() => setEditingTableIndex(null)}
          onApply={(serialized) => {
            const updated = replaceTableInMarkdown(contentRef.current, modalTargetTable, serialized);
            updateLocalContent(updated);
            setEditingTableIndex(null);
          }}
        />
      )}
    </div>
  );
}
