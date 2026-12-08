import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

export type WidgetColorTheme = 'yellow' | 'blue' | 'green' | 'pink' | 'dark';

export interface WidgetNoteMetadata {
  id: string;
  folderId?: string;
  folderName?: string;
  title: string;
  modifiedTime?: string;
  content?: string;
}

export interface WidgetBinding {
  appWidgetId: number;
  noteId: string;
  folderId: string;
  folderName: string;
  colorTheme: WidgetColorTheme;
}

export interface WidgetOpenPayload {
  noteId?: string;
  folderId?: string;
}

interface StickyNoteWidgetPluginInterface {
  syncNotesCatalog(options: {
    folderId: string;
    folderName: string;
    notes: WidgetNoteMetadata[];
  }): Promise<void>;
  updateNoteContent(options: {
    noteId: string;
    folderId: string;
    folderName: string;
    title: string;
    content: string;
    modifiedTime?: string;
    clearPending?: boolean;
  }): Promise<void>;
  getPendingNotes(): Promise<{
    notes: Array<{
      id: string;
      folderId?: string;
      folderName?: string;
      title?: string;
      content?: string;
      modifiedTime?: string;
    }>;
  }>;
  removeNote(options: { noteId: string }): Promise<void>;
  getPendingOpenNote(): Promise<WidgetOpenPayload>;
  getWidgetBindings(): Promise<{ bindings: WidgetBinding[] }>;
  requestPinWidget(options: {
    noteId: string;
    folderId: string;
    folderName: string;
    title: string;
    content: string;
    modifiedTime?: string;
    colorTheme?: WidgetColorTheme;
  }): Promise<{ supported: boolean; requested: boolean }>;
  addListener(
    eventName: 'widgetOpenNote',
    listenerFunc: (payload: WidgetOpenPayload) => void
  ): Promise<PluginListenerHandle>;
}

const StickyNoteWidget = registerPlugin<StickyNoteWidgetPluginInterface>('StickyNoteWidget');

export function isAndroidNativeWidgetAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function syncNotesCatalogToWidget(
  folderId: string,
  folderName: string,
  notes: WidgetNoteMetadata[]
): Promise<void> {
  if (!isAndroidNativeWidgetAvailable()) return;
  try {
    await StickyNoteWidget.syncNotesCatalog({ folderId, folderName, notes });
  } catch (err) {
    console.warn('syncNotesCatalogToWidget failed:', err);
  }
}

export async function updateWidgetNoteContent(options: {
  noteId: string;
  folderId: string;
  folderName: string;
  title: string;
  content: string;
  modifiedTime?: string;
  clearPending?: boolean;
}): Promise<void> {
  if (!isAndroidNativeWidgetAvailable()) return;
  try {
    await StickyNoteWidget.updateNoteContent(options);
  } catch (err) {
    console.warn('updateWidgetNoteContent failed:', err);
  }
}

export async function getPendingWidgetNotes(): Promise<
  Array<{
    id: string;
    folderId?: string;
    folderName?: string;
    title?: string;
    content?: string;
    modifiedTime?: string;
  }>
> {
  if (!isAndroidNativeWidgetAvailable()) return [];
  try {
    const res = await StickyNoteWidget.getPendingNotes();
    return Array.isArray(res?.notes) ? res.notes : [];
  } catch (err) {
    console.warn('getPendingWidgetNotes failed:', err);
    return [];
  }
}

export async function removeNoteFromWidget(noteId: string): Promise<void> {
  if (!isAndroidNativeWidgetAvailable()) return;
  try {
    await StickyNoteWidget.removeNote({ noteId });
  } catch (err) {
    console.warn('removeNoteFromWidget failed:', err);
  }
}

export async function getPendingWidgetNote(): Promise<WidgetOpenPayload | null> {
  if (!isAndroidNativeWidgetAvailable()) return null;
  try {
    const res = await StickyNoteWidget.getPendingOpenNote();
    return res && res.noteId ? res : null;
  } catch (err) {
    console.warn('getPendingWidgetNote failed:', err);
    return null;
  }
}

export async function onWidgetOpenNote(
  cb: (payload: WidgetOpenPayload) => void
): Promise<(() => void) | null> {
  if (!isAndroidNativeWidgetAvailable()) return null;
  try {
    const handle = await StickyNoteWidget.addListener('widgetOpenNote', cb);
    return () => {
      handle.remove().catch(() => {});
    };
  } catch (err) {
    console.warn('onWidgetOpenNote failed:', err);
    return null;
  }
}

export async function getActiveWidgetBindings(): Promise<WidgetBinding[]> {
  if (!isAndroidNativeWidgetAvailable()) return [];
  try {
    const res = await StickyNoteWidget.getWidgetBindings();
    return Array.isArray(res?.bindings) ? res.bindings : [];
  } catch (err) {
    console.warn('getActiveWidgetBindings failed:', err);
    return [];
  }
}

export async function pinNoteToAndroidHomeScreen(options: {
  noteId: string;
  folderId: string;
  folderName: string;
  title: string;
  content: string;
  modifiedTime?: string;
  colorTheme?: WidgetColorTheme;
}): Promise<{ supported: boolean; requested: boolean }> {
  if (!isAndroidNativeWidgetAvailable()) {
    return { supported: false, requested: false };
  }
  return await StickyNoteWidget.requestPinWidget(options);
}
