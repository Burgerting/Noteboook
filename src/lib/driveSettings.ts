import { createFile, listFilesInFolder, readFileContent, updateFile } from './drive';

export interface CloudSharedFolder {
  id: string;
  originalName: string;
  customName?: string;
}

const SETTINGS_FILENAME = 'junhouse_user_settings.json';

interface UserSettingsPayload {
  sharedFolders: CloudSharedFolder[];
  updatedAt: string;
}

export async function loadSharedFoldersFromDrive(
  token: string,
  personalFolderId: string
): Promise<CloudSharedFolder[] | null> {
  if (!token || token === 'mock-token' || !personalFolderId) return null;
  try {
    const files = await listFilesInFolder(token, personalFolderId);
    const target = files.find((f) => f.name === SETTINGS_FILENAME);
    if (!target) return null;
    const raw = await readFileContent(token, target.id);
    const parsed = JSON.parse(raw) as Partial<UserSettingsPayload>;
    if (!Array.isArray(parsed.sharedFolders)) return null;
    return parsed.sharedFolders.filter(
      (f): f is CloudSharedFolder =>
        Boolean(f && typeof f.id === 'string' && typeof f.originalName === 'string')
    );
  } catch {
    return null;
  }
}

export async function saveSharedFoldersToDrive(
  token: string,
  personalFolderId: string,
  sharedFolders: CloudSharedFolder[]
): Promise<void> {
  if (!token || token === 'mock-token' || !personalFolderId) return;
  try {
    const payload: UserSettingsPayload = {
      sharedFolders,
      updatedAt: new Date().toISOString(),
    };
    const content = JSON.stringify(payload, null, 2);
    const files = await listFilesInFolder(token, personalFolderId);
    const existing = files.find((f) => f.name === SETTINGS_FILENAME);
    if (existing) {
      await updateFile(token, existing.id, content, 'application/json');
    } else {
      await createFile(token, SETTINGS_FILENAME, content, personalFolderId, 'application/json');
    }
  } catch (err) {
    console.warn('Failed to sync shared folders to Drive:', err);
  }
}
