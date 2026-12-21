export const DRIVE_API_URL = 'https://www.googleapis.com/drive/v3/files';
export const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';

export const DRIVE_PATHS = {
  NOTES: ['notes'],
  ACCOUNTING_MONTHLY: ['accounting', 'monthly'],
  ACCOUNTING_CARDS: ['accounting', 'credit_cards'],
  ACCOUNTING_SETTINGS: ['accounting', 'settings'],
  ACCOUNTING_RECEIPTS: ['accounting', 'receipts'],
  ACCOUNTING_QUICK_TEXT: [] as readonly string[],
  TRAVEL_TRIPS: ['travel', 'trips'],
  TRAVEL_TEMPLATES: ['travel', 'templates'],
  FOOD_LISTS: ['food', 'lists'],
} as const;

let tokenRefresher: (() => Promise<string | null>) | null = null;
let inflightRefresh: Promise<string | null> | null = null;
const folderPathCache = new Map<string, string>();
const inflightFolderCreation = new Map<string, Promise<string>>();

export function setDriveTokenRefresher(fn: (() => Promise<string | null>) | null) {
  tokenRefresher = fn;
}

export async function refreshAuthToken(): Promise<string | null> {
  if (!tokenRefresher) return null;
  if (!inflightRefresh) {
    inflightRefresh = tokenRefresher().finally(() => {
      inflightRefresh = null;
    });
  }
  return inflightRefresh;
}

export function clearDriveFolderCache() {
  folderPathCache.clear();
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  md5Checksum?: string;
}

interface MockFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  content: string;
  folderId?: string;
}

function getMockFiles(): MockFile[] {
  const data = localStorage.getItem('mock_drive_files');
  if (!data) {
    const initialFiles: MockFile[] = [
      {
        id: 'mock-file-1',
        name: 'Welcome.md',
        mimeType: 'text/markdown',
        modifiedTime: new Date().toISOString(),
        content: '# Welcome to JunHouse\n\nThis is a local demo note. You can edit or delete this note, or create a new one.',
        folderId: 'mock-personal-folder'
      },
      {
        id: 'mock-file-2',
        name: 'Shopping List.md',
        mimeType: 'text/markdown',
        modifiedTime: new Date(Date.now() - 3600000).toISOString(),
        content: '# Shopping List\n\n- Milk\n- Apples\n- Coffee beans\n- Bread',
        folderId: 'mock-personal-folder'
      }
    ];
    localStorage.setItem('mock_drive_files', JSON.stringify(initialFiles));
    return initialFiles;
  }
  
  const parsed = JSON.parse(data) as MockFile[];
  let isMigrated = false;
  parsed.forEach(f => {
    if (!f.folderId) {
      f.folderId = 'mock-personal-folder'; // Assign old files to personal folder
      isMigrated = true;
    }
  });
  
  if (isMigrated) {
    localStorage.setItem('mock_drive_files', JSON.stringify(parsed));
  }
  
  return parsed;
}

function saveMockFiles(files: MockFile[]) {
  localStorage.setItem('mock_drive_files', JSON.stringify(files));
}

// Helper to make authenticated requests with silent 401 token refresh + retry
async function fetchWithAuth(url: string, token: string, options: RequestInit = {}, hasRetried = false): Promise<Response> {
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  
  const response = await fetch(url, { ...options, headers });
  if (!response.ok) {
    if (response.status === 401 && !hasRetried && tokenRefresher && token !== 'mock-token') {
      if (!inflightRefresh) {
        inflightRefresh = tokenRefresher().finally(() => {
          inflightRefresh = null;
        });
      }
      const refreshedToken = await inflightRefresh;
      if (refreshedToken) {
        return fetchWithAuth(url, refreshedToken, options, true);
      }
    }
    if (response.status === 401) {
      throw new Error('UNAUTHORIZED');
    }
    const errText = await response.text().catch(() => '');
    console.error(`Google API Error [${response.status}] for ${url}:`, errText);
    throw new Error(`Google API Error: ${response.statusText}`);
  }
  return response;
}

// 1. List files in a specific folder
export async function listFilesInFolder(token: string, folderId: string): Promise<DriveFile[]> {
  if (token === 'mock-token') {
    const files = getMockFiles();
    const folderFiles = files.filter(f => f.folderId === folderId);
    return folderFiles.map(({ id, name, mimeType, modifiedTime }) => ({
      id,
      name,
      mimeType,
      modifiedTime
    }));
  }

  const query = `'${folderId}' in parents and trashed = false`;
  const url = `${DRIVE_API_URL}?q=${encodeURIComponent(query)}&pageSize=1000&fields=files(id,name,mimeType,modifiedTime,md5Checksum)&orderBy=modifiedTime desc&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  
  const response = await fetchWithAuth(url, token);
  const data = await response.json();
  return data.files || [];
}

export async function ensureFolderPath(
  token: string,
  rootFolderId: string,
  segments: readonly string[]
): Promise<string> {
  if (token === 'mock-token' || segments.length === 0) {
    return rootFolderId;
  }

  let currentParentId = rootFolderId;
  let pathKey = rootFolderId;

  for (const segment of segments) {
    pathKey = `${pathKey}/${segment}`;
    const cached = folderPathCache.get(pathKey);
    if (cached) {
      currentParentId = cached;
      continue;
    }

    const inflight = inflightFolderCreation.get(pathKey);
    if (inflight) {
      currentParentId = await inflight;
      continue;
    }

    const promise = (async () => {
      const escapedName = segment.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const q = `'${currentParentId}' in parents and name = '${escapedName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      const findUrl = `${DRIVE_API_URL}?q=${encodeURIComponent(q)}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`;
      const findRes = await fetchWithAuth(findUrl, token);
      const findData = await findRes.json();
      if (findData.files && findData.files.length > 0) {
        const fid = findData.files[0].id as string;
        folderPathCache.set(pathKey, fid);
        return fid;
      }

      const createRes = await fetchWithAuth(
        `${DRIVE_API_URL}?supportsAllDrives=true`,
        token,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: segment,
            parents: [currentParentId],
            mimeType: 'application/vnd.google-apps.folder',
          }),
        }
      );
      const created = await createRes.json();
      const createdId = created.id as string;
      folderPathCache.set(pathKey, createdId);
      return createdId;
    })().finally(() => {
      inflightFolderCreation.delete(pathKey);
    });

    inflightFolderCreation.set(pathKey, promise);
    currentParentId = await promise;
  }

  return currentParentId;
}

export async function resolveFileInSubpathOrRoot(
  token: string,
  rootFolderId: string,
  segments: readonly string[],
  fileName: string
): Promise<{ targetFolderId: string; file: DriveFile | undefined }> {
  const subFolderId = await ensureFolderPath(token, rootFolderId, segments);
  const subFiles = await listFilesInFolder(token, subFolderId);
  const inSub = subFiles.find(f => f.name === fileName && f.mimeType !== 'application/vnd.google-apps.folder');
  if (inSub) {
    return { targetFolderId: subFolderId, file: inSub };
  }
  if (subFolderId !== rootFolderId) {
    const rootFiles = await listFilesInFolder(token, rootFolderId);
    const inRoot = rootFiles.find(f => f.name === fileName && f.mimeType !== 'application/vnd.google-apps.folder');
    if (inRoot) {
      return { targetFolderId: rootFolderId, file: inRoot };
    }
  }
  return { targetFolderId: subFolderId, file: undefined };
}

export async function listFilesInSubpathWithFallback(
  token: string,
  rootFolderId: string,
  segments: readonly string[],
  predicate: (f: DriveFile) => boolean
): Promise<{ targetFolderId: string; files: DriveFile[] }> {
  const subFolderId = await ensureFolderPath(token, rootFolderId, segments);
  const subFiles = (await listFilesInFolder(token, subFolderId)).filter(
    f => f.mimeType !== 'application/vnd.google-apps.folder' && predicate(f)
  );
  if (subFolderId === rootFolderId) {
    return { targetFolderId: subFolderId, files: subFiles };
  }
  const seenNames = new Set(subFiles.map(f => f.name));
  const rootFiles = (await listFilesInFolder(token, rootFolderId)).filter(
    f => f.mimeType !== 'application/vnd.google-apps.folder' && predicate(f) && !seenNames.has(f.name)
  );
  return { targetFolderId: subFolderId, files: [...subFiles, ...rootFiles] };
}

// 2. Read file content (JSON or Text)
export async function readFileContent(token: string, fileId: string): Promise<string> {
  if (token === 'mock-token') {
    const files = getMockFiles();
    const file = files.find(f => f.id === fileId);
    return file ? file.content : '';
  }

  const url = `${DRIVE_API_URL}/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  const response = await fetchWithAuth(url, token);
  return await response.text();
}

export async function readFileAsObjectUrl(token: string, fileId: string): Promise<string> {
  if (token === 'mock-token') {
    const files = getMockFiles();
    const file = files.find(f => f.id === fileId);
    return file ? file.content : '';
  }

  const url = `${DRIVE_API_URL}/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  const response = await fetchWithAuth(url, token);
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

export async function uploadReceiptImage(
  token: string,
  rootFolderId: string,
  file: File,
  compressedBlob?: Blob
): Promise<{ fileId: string; fileName: string }> {
  const receiptsFolderId = await ensureFolderPath(token, rootFolderId, DRIVE_PATHS.ACCOUNTING_RECEIPTS);
  const cleanedBase = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._\-\u4e00-\u9fff]/g, '_');
  const ext = compressedBlob ? 'jpg' : (file.name.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '') || 'jpg');
  const safeName = `receipt_${Date.now()}_${cleanedBase}.${ext}`;
  const payload = compressedBlob || file;
  const mime = compressedBlob ? 'image/jpeg' : (file.type || 'image/jpeg');
  const created = await createFile(
    token,
    receiptsFolderId,
    safeName,
    payload,
    mime
  );
  return { fileId: created.id, fileName: created.name };
}

// 3. Create a new text/json file
export async function createFile(
  token: string, 
  folderId: string, 
  name: string, 
  content: string | Blob,
  mimeType: string = 'text/plain'
): Promise<DriveFile> {
  if (token === 'mock-token') {
    const files = getMockFiles();
    
    let fileContent = '';
    if (content instanceof Blob) {
      if (mimeType.startsWith('image/')) {
        fileContent = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.readAsDataURL(content);
        });
      } else {
        fileContent = await content.text();
      }
    } else {
      fileContent = String(content);
    }

    const newFile: MockFile = {
      id: `mock-file-${crypto.randomUUID()}`,
      name,
      mimeType,
      modifiedTime: new Date().toISOString(),
      content: fileContent,
      folderId
    };
    files.push(newFile);
    saveMockFiles(files);
    return {
      id: newFile.id,
      name: newFile.name,
      mimeType: newFile.mimeType,
      modifiedTime: newFile.modifiedTime
    };
  }

  const metadata = {
    name,
    parents: [folderId],
    mimeType
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', new Blob([content], { type: mimeType }));

  const url = `${DRIVE_UPLOAD_URL}?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,modifiedTime,md5Checksum`;
  
  const response = await fetchWithAuth(url, token, {
    method: 'POST',
    body: form
  });
  
  return await response.json();
}

// 4. Update an existing file
export async function updateFile(
  token: string, 
  fileId: string, 
  content: string,
  mimeType: string = 'text/plain'
): Promise<DriveFile> {
  if (token === 'mock-token') {
    const files = getMockFiles();
    const fileIndex = files.findIndex(f => f.id === fileId);
    const modifiedTime = new Date().toISOString();
    if (fileIndex !== -1) {
      files[fileIndex].content = content;
      files[fileIndex].modifiedTime = modifiedTime;
      saveMockFiles(files);
      return {
        id: files[fileIndex].id,
        name: files[fileIndex].name,
        mimeType: files[fileIndex].mimeType,
        modifiedTime
      };
    } else {
      throw new Error(`File not found: ${fileId}`);
    }
  }

  const url = `${DRIVE_UPLOAD_URL}/${encodeURIComponent(fileId)}?uploadType=media&supportsAllDrives=true&fields=id,name,mimeType,modifiedTime,md5Checksum`;
  
  const response = await fetchWithAuth(url, token, {
    method: 'PATCH',
    headers: {
      'Content-Type': mimeType
    },
    body: content
  });
  
  return await response.json();
}

// 5. Delete a file (Move to trash)
export async function deleteFile(token: string, fileId: string): Promise<void> {
  if (token === 'mock-token') {
    const files = getMockFiles();
    const updated = files.filter(f => f.id !== fileId);
    saveMockFiles(updated);
    return;
  }

  const url = `${DRIVE_API_URL}/${encodeURIComponent(fileId)}?supportsAllDrives=true`;
  await fetchWithAuth(url, token, { method: 'DELETE' });
}

export interface DriveFolderItem {
  id: string;
  name: string;
  modifiedTime?: string;
  shared?: boolean;
}

export async function listSelectableDriveFolders(
  token: string,
  searchQuery?: string
): Promise<DriveFolderItem[]> {
  const trimmed = (searchQuery || '').trim();
  if (token === 'mock-token') {
    const mockFolders: DriveFolderItem[] = [
      {
        id: 'mock-shared-junjun',
        name: 'JUNJUNHouse Notebook',
        shared: true,
        modifiedTime: new Date().toISOString(),
      },
      {
        id: 'mock-personal-folder',
        name: 'SyncApp_Personal',
        shared: false,
        modifiedTime: new Date(Date.now() - 86400000).toISOString(),
      },
    ];
    if (!trimmed) return mockFolders;
    const lower = trimmed.toLowerCase();
    return mockFolders.filter(f => f.name.toLowerCase().includes(lower));
  }

  let q: string;
  let pageSize: number;
  if (trimmed) {
    const escaped = trimmed.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    q = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name contains '${escaped}'`;
    pageSize = 40;
  } else {
    q = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and ('root' in parents or sharedWithMe = true)`;
    pageSize = 50;
  }

  const url = `${DRIVE_API_URL}?q=${encodeURIComponent(q)}&orderBy=${encodeURIComponent('modifiedTime desc')}&pageSize=${pageSize}&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=${encodeURIComponent('files(id,name,modifiedTime,shared)')}`;
  const response = await fetchWithAuth(url, token);
  const data = await response.json();
  const files: DriveFolderItem[] = Array.isArray(data?.files)
    ? data.files.map((f: any) => ({
        id: String(f.id),
        name: String(f.name || '未命名資料夾'),
        modifiedTime: f.modifiedTime,
        shared: Boolean(f.shared),
      }))
    : [];

  return files.sort((a, b) => Number(Boolean(b.shared)) - Number(Boolean(a.shared)));
}

export async function getFolderMetadata(
  token: string,
  folderId: string
): Promise<DriveFolderItem | null> {
  if (token === 'mock-token') {
    return { id: folderId, name: 'Mock Shared Folder', shared: true };
  }

  try {
    const url = `${DRIVE_API_URL}/${encodeURIComponent(folderId)}?fields=id,name,mimeType,modifiedTime,shared&supportsAllDrives=true`;
    const response = await fetchWithAuth(url, token);
    const data = await response.json();
    if (data?.mimeType !== 'application/vnd.google-apps.folder') {
      return null;
    }
    return {
      id: String(data.id),
      name: String(data.name || '未命名資料夾'),
      modifiedTime: data.modifiedTime,
      shared: Boolean(data.shared),
    };
  } catch {
    return null;
  }
}

// 6. Verify if a folder exists and is accessible
export async function verifyFolderAccess(token: string, folderId: string): Promise<boolean> {
  if (token === 'mock-token') {
    return true;
  }

  try {
    const url = `${DRIVE_API_URL}/${encodeURIComponent(folderId)}?fields=id,mimeType&supportsAllDrives=true`;
    const response = await fetchWithAuth(url, token);
    const data = await response.json();
    return data.mimeType === 'application/vnd.google-apps.folder';
  } catch (error) {
    return false;
  }
}

// 7. Get or Create Personal Folder
export async function getOrCreatePersonalFolder(token: string): Promise<string> {
  if (token === 'mock-token') {
    return 'mock-personal-folder';
  }

  const query = `name = 'SyncApp_Personal' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const url = `${DRIVE_API_URL}?q=${encodeURIComponent(query)}&fields=files(id)`;
  
  const response = await fetchWithAuth(url, token);
  const data = await response.json();
  
  if (data.files && data.files.length > 0) {
    return data.files[0].id;
  }
  
  // Create folder
  const metadata = {
    name: 'SyncApp_Personal',
    mimeType: 'application/vnd.google-apps.folder'
  };
  
  const createRes = await fetchWithAuth(DRIVE_API_URL, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata)
  });
  
  const createData = await createRes.json();
  return createData.id;
}
