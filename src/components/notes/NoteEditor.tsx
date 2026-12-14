import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../store/AuthContext';
import { getNoteContent, syncNote, loadCachedNoteContent } from '../../lib/notesSync';
import type { NoteItem, NoteMetaEntry } from '../../lib/notesSync';
import { createFile, readFileAsObjectUrl } from '../../lib/drive';
import { Save, Loader2, Image as ImageIcon, CheckCircle, List, ListOrdered, CheckSquare, Edit3, Eye, Pin, Bold, Italic, Heading2, Link as LinkIcon, Table, Code2, Download, Printer, Share2, Tag, X } from 'lucide-react';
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
  const [shareFeedback, setShareFeedback] = useState('');
  const [newTagText, setNewTagText] = useState('');
  const [lastSavedAt, setLastSavedAt] = useState<string>(() =>
    note.modifiedTime ? new Date(note.modifiedTime).toLocaleTimeString('zh-TW', { hour12: false }) : ''
  );
  const [mode, setMode] = useState<'edit' | 'preview'>('preview');
  const [offlineMissingCache, setOfflineMissingCache] = useState(false);
  
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const updateImageWidth = (oldUrl: string, newUrl: string) => {
    setContent((prev) => {
      const updated = prev.split(oldUrl).join(newUrl);
      setTimeout(() => handleSave(updated), 0);
      return updated;
    });
  };

  useEffect(() => {
    let isMounted = true;
    const loadContent = async () => {
      if (!token) return;
      setOfflineMissingCache(false);
      const cached = loadCachedNoteContent(note.id);
      if (cached !== null) {
        setContent(cached);
        setOriginalContent(cached);
        setLastSavedAt(note.modifiedTime ? new Date(note.modifiedTime).toLocaleTimeString('zh-TW', { hour12: false }) : '');
        setIsLoading(false);
      } else {
        setIsLoading(true);
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (cached === null && isMounted) {
          setOfflineMissingCache(true);
        }
        if (isMounted) setIsLoading(false);
        return;
      }

      try {
        const text = await getNoteContent(token, note.id);
        if (isMounted) {
          setOfflineMissingCache(false);
          setContent(text);
          setOriginalContent(text);
          setLastSavedAt(note.modifiedTime ? new Date(note.modifiedTime).toLocaleTimeString('zh-TW', { hour12: false }) : '');
          onNoteContentChange?.(note.id, text, note.modifiedTime);
          if (folderId) {
            updateWidgetNoteContent({
              noteId: note.id,
              folderId,
              folderName,
              title: note.name,
              content: text,
              modifiedTime: note.modifiedTime,
            });
          }
        }
      } catch (e) {
        console.error('Failed to load note content', e);
        if (cached === null && typeof navigator !== 'undefined' && !navigator.onLine && isMounted) {
          setOfflineMissingCache(true);
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };
    loadContent();
    return () => { isMounted = false; };
  }, [note.id, token]);

  const handleSave = async (contentToSave = content) => {
    if (!token) return;
    setIsSaving(true);
    setIsSuccess(false);
    
    try {
      const { mergedContent, serverModifiedTime } = await syncNote(token, note.id, originalContent, contentToSave);
      setContent(mergedContent);
      setOriginalContent(mergedContent);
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
      setIsSuccess(true);
      setTimeout(() => setIsSuccess(false), 3000);
    } catch (e) {
      console.error('Sync failed', e);
      alert('同步筆記失敗，請檢查控制台獲取詳細資訊。');
    } finally {
      setIsSaving(false);
    }
  };

  // Debounced auto-save after 1.5s of inactivity
  useEffect(() => {
    if (isLoading || isSaving || !token || content === originalContent) return;
    const timer = window.setTimeout(() => {
      handleSave(content);
    }, 1500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, originalContent, isLoading, isSaving, token, note.id]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token || !folderId) return;
    
    setIsSaving(true);
    try {
      const driveFile = await createFile(token, folderId, file.name, file as any, file.type);
      const imageUrl = `https://drive.google.com/uc?id=${driveFile.id}`;
      const imageMarkdown = `\n![${file.name}](${imageUrl})\n`;
      
      const cursorPosition = textareaRef.current?.selectionStart || content.length;
      const newContent = content.slice(0, cursorPosition) + imageMarkdown + content.slice(cursorPosition);
      
      setContent(newContent);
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
      if (!textarea) {
        setContent(content + '\n' + prefix);
        return;
      }
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const before = content.substring(0, start);
      const needsNewline = before.length > 0 && !before.endsWith('\n');
      const actualPrefix = (needsNewline ? '\n' : '') + prefix;
      
      const newContent = before + actualPrefix + content.substring(end);
      setContent(newContent);
      
      setTimeout(() => {
        textarea.focus();
        textarea.setSelectionRange(start + actualPrefix.length, start + actualPrefix.length);
      }, 0);
    }, 50);
  };

  const wrapSelection = (beforeToken: string, afterToken: string, placeholder: string) => {
    setMode('edit');
    setTimeout(() => {
      const textarea = textareaRef.current;
      if (!textarea) {
        setContent(content + beforeToken + placeholder + afterToken);
        return;
      }
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const selected = content.substring(start, end) || placeholder;
      const next = content.substring(0, start) + beforeToken + selected + afterToken + content.substring(end);
      setContent(next);
      setTimeout(() => {
        textarea.focus();
        textarea.setSelectionRange(start + beforeToken.length, start + beforeToken.length + selected.length);
      }, 0);
    }, 50);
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
    const escapedBody = (content || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
    doc.write(`<!doctype html><html><head><meta charset="utf-8" /><title>${escapedTitle}</title><style>body{font-family:"Microsoft JhengHei",sans-serif;padding:28px;color:#1f3329;line-height:1.65;}h1{border-bottom:2px solid #2F4A3C;padding-bottom:8px;}pre{white-space:pre-wrap;font-family:inherit;font-size:14px;}</style></head><body><h1>${escapedTitle}</h1><pre>${escapedBody}</pre></body></html>`);
    doc.close();
    iframe.contentWindow.focus();
    window.setTimeout(() => {
      iframe.contentWindow?.print();
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }, 200);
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
      setContent(newContent);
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
          
          const cursorPosition = textareaRef.current?.selectionStart || content.length;
          const newContent = content.slice(0, cursorPosition) + imageMarkdown + content.slice(cursorPosition);
          
          setContent(newContent);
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
              {isSaving ? '自動儲存中...' : isDirty ? '有未儲存變更（即將自動儲存）' : lastSavedAt ? `已儲存 ${lastSavedAt}` : '已同步'}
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
            <button className="btn btn-ghost" style={{ padding: '0.36rem' }} onClick={() => insertText('| 欄位1 | 欄位2 |\n| --- | --- |\n| 內容1 | 內容2 |\n')} title="插入表格">
              <Table size={15} />
            </button>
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
          
          <button className={`btn ${isDirty ? 'btn-primary' : 'btn-ghost'}`} onClick={() => handleSave()} disabled={isSaving || (!isDirty && !isSuccess)}>
            {isSaving ? <Loader2 size={18} className="animate-spin" /> : isSuccess ? <CheckCircle size={18} color="var(--success)" /> : <Save size={18} />}
            {isSaving ? '同步中...' : isSuccess ? '已同步' : '儲存'}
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
          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onPaste={handlePaste}
            style={{
              width: '100%',
              height: '100%',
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
            placeholder="開始輸入您的筆記 (支援 Markdown 語法，您可以直接 Ctrl+V 貼上圖片)..."
          />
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
              }}
            >
              {normalizePreviewMarkdown(content) || '*尚未輸入任何內容。*'}
            </ReactMarkdown>
          </div>
        )}
      </div>
    </div>
  );
}
