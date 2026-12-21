import {
  readFileContent,
  createFile,
  updateFile,
  deleteFile,
  ensureFolderPath,
  resolveFileInSubpathOrRoot,
  listFilesInSubpathWithFallback,
  DRIVE_PATHS,
} from './drive';
import { diff_match_patch } from 'diff-match-patch';
import { isOfflineCacheEnabled } from './offlineCache';

const dmp = new diff_match_patch();

export interface NoteMetaEntry {
  tags?: string[];
  category?: string;
  archived?: boolean;
  pinned?: boolean;
  dueDate?: string; // YYYY-MM-DD
}

export interface TrashedNoteEntry {
  id: string;
  title: string;
  content: string;
  deletedAt: string;
  meta?: NoteMetaEntry;
}

export interface NotesWorkspaceMeta {
  notes: Record<string, NoteMetaEntry>;
  trash: TrashedNoteEntry[];
}

const NOTES_META_FILENAME = 'notes_meta.json';
const NOTES_META_CACHE_PREFIX = 'junhouse_notes_meta_';
const NOTES_LIST_CACHE_PREFIX = 'junhouse_notes_list_';
const NOTE_CONTENT_CACHE_PREFIX = 'junhouse_note_content_';

export function loadCachedNotesMeta(folderId: string): NotesWorkspaceMeta {
  if (!isOfflineCacheEnabled()) return { notes: {}, trash: [] };
  try {
    const raw = localStorage.getItem(`${NOTES_META_CACHE_PREFIX}${folderId}`);
    if (!raw) return { notes: {}, trash: [] };
    const parsed = JSON.parse(raw);
    return {
      notes: parsed?.notes && typeof parsed.notes === 'object' ? parsed.notes : {},
      trash: Array.isArray(parsed?.trash) ? parsed.trash : [],
    };
  } catch {
    return { notes: {}, trash: [] };
  }
}

function saveCachedNotesMeta(folderId: string, meta: NotesWorkspaceMeta) {
  if (!isOfflineCacheEnabled()) return;
  try {
    localStorage.setItem(`${NOTES_META_CACHE_PREFIX}${folderId}`, JSON.stringify(meta));
  } catch {
    // ignore storage errors
  }
}

export function loadCachedNotesList(folderId: string): NoteItem[] {
  if (!isOfflineCacheEnabled()) return [];
  try {
    const raw = localStorage.getItem(`${NOTES_LIST_CACHE_PREFIX}${folderId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCachedNotesList(folderId: string, notes: NoteItem[]): void {
  if (!isOfflineCacheEnabled()) return;
  try {
    localStorage.setItem(`${NOTES_LIST_CACHE_PREFIX}${folderId}`, JSON.stringify(notes));
  } catch {
    // ignore storage errors
  }
}

export function loadCachedNoteContent(fileId: string): string | null {
  if (!isOfflineCacheEnabled()) return null;
  try {
    return localStorage.getItem(`${NOTE_CONTENT_CACHE_PREFIX}${fileId}`);
  } catch {
    return null;
  }
}

export function saveCachedNoteContent(fileId: string, content: string): void {
  if (!isOfflineCacheEnabled()) return;
  try {
    localStorage.setItem(`${NOTE_CONTENT_CACHE_PREFIX}${fileId}`, content);
  } catch {
    // ignore storage errors
  }
}

export async function getNotesWorkspaceMeta(token: string, folderId: string): Promise<NotesWorkspaceMeta> {
  try {
    const { file } = await resolveFileInSubpathOrRoot(token, folderId, DRIVE_PATHS.NOTES, NOTES_META_FILENAME);
    if (!file) {
      return loadCachedNotesMeta(folderId);
    }
    const text = await readFileContent(token, file.id);
    const parsed = JSON.parse(text);
    const meta: NotesWorkspaceMeta = {
      notes: parsed?.notes && typeof parsed.notes === 'object' ? parsed.notes : {},
      trash: Array.isArray(parsed?.trash) ? parsed.trash : [],
    };
    saveCachedNotesMeta(folderId, meta);
    return meta;
  } catch (e) {
    console.warn('Failed to fetch/parse notes_meta.json, using cache:', e);
    return loadCachedNotesMeta(folderId);
  }
}

export async function saveNotesWorkspaceMeta(
  token: string,
  folderId: string,
  meta: NotesWorkspaceMeta
): Promise<void> {
  saveCachedNotesMeta(folderId, meta);
  const { targetFolderId, file } = await resolveFileInSubpathOrRoot(
    token,
    folderId,
    DRIVE_PATHS.NOTES,
    NOTES_META_FILENAME
  );
  const jsonStr = JSON.stringify(meta, null, 2);
  if (file) {
    await updateFile(token, file.id, jsonStr, 'application/json');
  } else {
    await createFile(token, targetFolderId, NOTES_META_FILENAME, jsonStr, 'application/json');
  }
}

export interface NoteItem {
  id: string; // The Google Drive File ID
  name: string; // Title of the note
  content?: string; // Content of the note (fetched lazily)
  modifiedTime: string;
}

// 1. Fetch all text/markdown files in the folder (prefers notes/ subfolder, falls back to root)
export async function getNotesList(token: string, folderId: string): Promise<NoteItem[]> {
  const { files: noteFiles } = await listFilesInSubpathWithFallback(
    token,
    folderId,
    DRIVE_PATHS.NOTES,
    f => {
      const lowerName = f.name.toLowerCase();
      return (
        f.name !== NOTES_META_FILENAME &&
        f.mimeType !== 'application/vnd.android.package-archive' &&
        !lowerName.endsWith('.json') &&
        !lowerName.endsWith('.txt') &&
        !lowerName.endsWith('.apk') &&
        !lowerName.endsWith('.zip') &&
        !lowerName.endsWith('.pdf') &&
        !lowerName.endsWith('.png') &&
        !lowerName.endsWith('.jpg') &&
        !lowerName.endsWith('.jpeg') &&
        !lowerName.endsWith('.webp') &&
        !lowerName.endsWith('.gif') &&
        !lowerName.endsWith('.heic') &&
        !lowerName.endsWith('.svg')
      );
    }
  );

  const items = noteFiles.map(f => ({
    id: f.id,
    name: f.name.replace('.md', ''),
    modifiedTime: f.modifiedTime || new Date().toISOString()
  }));
  saveCachedNotesList(folderId, items);
  return items;
}

// 2. Fetch specific note content
export async function getNoteContent(token: string, fileId: string): Promise<string> {
  try {
    const text = await readFileContent(token, fileId);
    saveCachedNoteContent(fileId, text);
    return text;
  } catch (e) {
    const cached = loadCachedNoteContent(fileId);
    if (cached !== null) {
      return cached;
    }
    throw e;
  }
}

// 3. Create a new note inside notes/ subfolder
export async function createNote(token: string, folderId: string, title: string, content: string = ''): Promise<NoteItem> {
  const targetFolderId = await ensureFolderPath(token, folderId, DRIVE_PATHS.NOTES);
  const file = await createFile(token, targetFolderId, `${title}.md`, content, 'text/markdown');
  saveCachedNoteContent(file.id, content);
  return {
    id: file.id,
    name: title,
    content,
    modifiedTime: file.modifiedTime || new Date().toISOString()
  };
}

// 4. Update an existing note with Diff-Match-Patch
// originalContent: the content when the user started editing
// newContent: the user's current local content
export async function syncNote(
  token: string, 
  fileId: string, 
  originalContent: string, 
  newContent: string
): Promise<{ mergedContent: string; serverModifiedTime: string }> {
  
  if (originalContent === newContent) {
    // No local changes, just fetch the latest if needed, or return as is.
    // To be safe, let's fetch the latest.
    const latestContent = await readFileContent(token, fileId);
    return { mergedContent: latestContent, serverModifiedTime: new Date().toISOString() }; // approximation
  }

  // Fetch the current server content
  let serverContent = '';
  try {
    serverContent = await readFileContent(token, fileId);
  } catch (e) {
    console.error('Failed to fetch server content, maybe it was deleted', e);
    serverContent = originalContent; // fallback
  }

  let finalContent = newContent;

  if (serverContent !== originalContent) {
    // Conflict! We need to merge.
    // 1. Compute diff from original -> new local
    const diffs = dmp.diff_main(originalContent, newContent);
    dmp.diff_cleanupSemantic(diffs);
    
    // 2. Create patch from diff
    const patches = dmp.patch_make(originalContent, diffs);
    
    // 3. Apply patch to the latest server content
    const [patchedText, results] = dmp.patch_apply(patches, serverContent);
    
    // Check if any patch failed
    const hasConflicts = results.some(r => r === false);
    if (hasConflicts) {
      console.warn('Some patches failed to apply cleanly. Manual review might be needed.');
    }
    
    finalContent = patchedText;
  }

  // Save the final merged content back to server
  const updatedFile = await updateFile(token, fileId, finalContent, 'text/markdown');
  saveCachedNoteContent(fileId, finalContent);

  return { 
    mergedContent: finalContent, 
    serverModifiedTime: updatedFile.modifiedTime || new Date().toISOString() 
  };
}

// 5. Delete a note
export async function deleteNote(token: string, fileId: string): Promise<void> {
  await deleteFile(token, fileId);
}

// 6. Local draft & offline pending-sync queue (never cleared by offline cache toggle)
export const NOTE_SYNC_EVENT = 'junhouse-notes-sync-updated';
const PENDING_NOTE_SYNC_KEY = 'junhouse_notes_pending_sync_v1';
const NOTE_DRAFT_PREFIX = 'junhouse_note_draft_';

export interface PendingNoteSync {
  noteId: string;
  folderId: string;
  baseContent: string;
  localContent: string;
  updatedAt: string;
}

export interface FlushedNoteResult {
  noteId: string;
  mergedContent: string;
  serverModifiedTime: string;
}

export function loadNoteDraft(noteId: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(`${NOTE_DRAFT_PREFIX}${noteId}`);
  } catch {
    return null;
  }
}

export function saveNoteDraft(noteId: string, content: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${NOTE_DRAFT_PREFIX}${noteId}`, content);
  } catch {
    // ignore storage errors
  }
}

export function clearNoteDraft(noteId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${NOTE_DRAFT_PREFIX}${noteId}`);
  } catch {
    // ignore storage errors
  }
}

export function loadPendingNoteSyncMap(): Record<string, PendingNoteSync> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(PENDING_NOTE_SYNC_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePendingNoteSyncMap(map: Record<string, PendingNoteSync>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PENDING_NOTE_SYNC_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function getPendingNoteSync(noteId: string): PendingNoteSync | null {
  const map = loadPendingNoteSyncMap();
  return map[noteId] || null;
}

export function getPendingNoteIds(): string[] {
  return Object.keys(loadPendingNoteSyncMap());
}

export function queuePendingNoteSync(entry: PendingNoteSync): void {
  const map = loadPendingNoteSyncMap();
  const existing = map[entry.noteId];
  map[entry.noteId] = {
    noteId: entry.noteId,
    folderId: entry.folderId || existing?.folderId || '',
    baseContent: existing ? existing.baseContent : entry.baseContent,
    localContent: entry.localContent,
    updatedAt: entry.updatedAt,
  };
  savePendingNoteSyncMap(map);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(NOTE_SYNC_EVENT, { detail: { type: 'queued', noteId: entry.noteId } })
    );
  }
}

export function removePendingNoteSync(noteId: string): void {
  const map = loadPendingNoteSyncMap();
  if (!(noteId in map)) return;
  delete map[noteId];
  savePendingNoteSyncMap(map);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(NOTE_SYNC_EVENT, { detail: { type: 'removed', noteId } })
    );
  }
}

let isFlushingPendingNotes = false;

export async function flushPendingNoteSyncs(
  token: string,
  folderId?: string
): Promise<FlushedNoteResult[]> {
  if (!token || isFlushingPendingNotes) return [];
  if (typeof navigator !== 'undefined' && !navigator.onLine) return [];

  isFlushingPendingNotes = true;
  const results: FlushedNoteResult[] = [];
  try {
    const snapshot = loadPendingNoteSyncMap();
    const entries = Object.values(snapshot).filter(
      (entry) => !folderId || !entry.folderId || entry.folderId === folderId
    );

    for (const entry of entries) {
      try {
        const { mergedContent, serverModifiedTime } = await syncNote(
          token,
          entry.noteId,
          entry.baseContent,
          entry.localContent
        );

        const latestMap = loadPendingNoteSyncMap();
        const current = latestMap[entry.noteId];
        if (current) {
          if (current.updatedAt === entry.updatedAt) {
            delete latestMap[entry.noteId];
          } else {
            // User saved another edit mid-flush: keep newer edit and update baseContent
            latestMap[entry.noteId] = {
              ...current,
              baseContent: mergedContent,
            };
          }
          savePendingNoteSyncMap(latestMap);
        }

        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent(NOTE_SYNC_EVENT, {
              detail: {
                type: 'synced',
                noteId: entry.noteId,
                mergedContent,
                serverModifiedTime,
              },
            })
          );
        }

        results.push({
          noteId: entry.noteId,
          mergedContent,
          serverModifiedTime,
        });
      } catch (err) {
        console.warn(`flushPendingNoteSyncs failed for ${entry.noteId}:`, err);
      }
    }
  } finally {
    isFlushingPendingNotes = false;
  }
  return results;
}
