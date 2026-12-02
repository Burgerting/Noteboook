import { createContext, useContext, useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import { googleLogout } from '@react-oauth/google';

export interface SharedFolder {
  id: string;
  originalName: string;
  customName?: string;
}

export interface UserInfo {
  name: string;
  email: string;
}

interface AuthContextType {
  token: string | null;
  userInfo: UserInfo | null;
  personalFolderId: string | null;
  sharedFolders: SharedFolder[];
  activeFolderId: string | null; // Currently selected notebook
  
  setToken: (token: string | null) => void;
  setPersonalFolderId: (id: string | null) => void;
  setActiveFolderId: (id: string | null) => void;
  addSharedFolder: (id: string, originalName: string) => void;
  renameSharedFolder: (id: string, newName: string) => void;
  removeSharedFolder: (id: string) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const normalizeDisplayName = (name: string): string => {
  const trimmed = name.trim();
  return trimmed === '陳奕廷' ? 'Enzo' : trimmed;
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(null);
  const [userInfo, setUserInfoState] = useState<UserInfo | null>(null);
  const [personalFolderId, setPersonalFolderIdState] = useState<string | null>(null);
  const [activeFolderId, setActiveFolderIdState] = useState<string | null>(null);
  const [sharedFolders, setSharedFoldersState] = useState<SharedFolder[]>([]);

  // Load state from localStorage on mount
  useEffect(() => {
    const savedToken = localStorage.getItem('google_token');
    const savedUserInfo = localStorage.getItem('google_user_info');
    const savedPersonal = localStorage.getItem('personal_folder_id');
    const savedActive = localStorage.getItem('active_folder_id');
    const savedShared = localStorage.getItem('shared_folders');

    if (savedToken) setTokenState(savedToken);
    if (savedUserInfo) {
      try {
        const parsed = JSON.parse(savedUserInfo);
        if (parsed && typeof parsed.name === 'string') {
          const normalizedName = normalizeDisplayName(parsed.name);
          const normalizedUser = { ...parsed, name: normalizedName };
          setUserInfoState(normalizedUser);
          if (normalizedName !== parsed.name) {
            localStorage.setItem('google_user_info', JSON.stringify(normalizedUser));
          }
        } else {
          setUserInfoState(parsed);
        }
      } catch (e) {
        console.error('Failed to parse user info', e);
      }
    }
    if (savedPersonal) setPersonalFolderIdState(savedPersonal);
    if (savedActive) setActiveFolderIdState(savedActive);
    if (savedShared) {
      try {
        setSharedFoldersState(JSON.parse(savedShared));
      } catch (e) {
        console.error('Failed to parse shared folders', e);
      }
    }
  }, []);

  const setToken = (newToken: string | null) => {
    setTokenState(newToken);
    if (newToken) {
      localStorage.setItem('google_token', newToken);
      // Fetch user info when token is set
      fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${newToken}` }
      })
      .then(res => res.json())
      .then(data => {
        if (data && data.name && data.email) {
          const user = { name: normalizeDisplayName(data.name), email: data.email };
          setUserInfoState(user);
          localStorage.setItem('google_user_info', JSON.stringify(user));
        }
      })
      .catch(err => console.error('Failed to fetch user info', err));
    } else {
      localStorage.removeItem('google_token');
      localStorage.removeItem('google_user_info');
      setUserInfoState(null);
    }
  };

  const setPersonalFolderId = (id: string | null) => {
    setPersonalFolderIdState(id);
    if (id) {
      localStorage.setItem('personal_folder_id', id);
      // Auto-select personal folder if no active folder is set
      if (!activeFolderId) setActiveFolderId(id);
    } else {
      localStorage.removeItem('personal_folder_id');
    }
  };

  const setActiveFolderId = (id: string | null) => {
    setActiveFolderIdState(id);
    if (id) {
      localStorage.setItem('active_folder_id', id);
    } else {
      localStorage.removeItem('active_folder_id');
    }
  };

  const addSharedFolder = (id: string, originalName: string) => {
    setSharedFoldersState(prev => {
      if (prev.find(f => f.id === id)) return prev;
      const newList = [...prev, { id, originalName }];
      localStorage.setItem('shared_folders', JSON.stringify(newList));
      return newList;
    });
    setActiveFolderId(id); // Auto-switch to newly added folder
  };

  const renameSharedFolder = (id: string, newName: string) => {
    setSharedFoldersState(prev => {
      const newList = prev.map(f => f.id === id ? { ...f, customName: newName } : f);
      localStorage.setItem('shared_folders', JSON.stringify(newList));
      return newList;
    });
  };

  const removeSharedFolder = (id: string) => {
    setSharedFoldersState(prev => {
      const newList = prev.filter(f => f.id !== id);
      localStorage.setItem('shared_folders', JSON.stringify(newList));
      return newList;
    });
    if (activeFolderId === id) {
      setActiveFolderId(personalFolderId); // Fallback to personal
    }
  };

  const logout = () => {
    googleLogout();
    setToken(null);
    setPersonalFolderId(null);
    setActiveFolderId(null);
    
    // We explicitly only remove session-related data, 
    // keeping shared_folders and encrypted_national_id intact.
    localStorage.removeItem('google_token');
    localStorage.removeItem('google_user_info');
    localStorage.removeItem('personal_folder_id');
    localStorage.removeItem('active_folder_id');
  };

  return (
    <AuthContext.Provider value={{ 
      token, 
      userInfo,
      personalFolderId, 
      sharedFolders, 
      activeFolderId,
      setToken, 
      setPersonalFolderId,
      setActiveFolderId,
      addSharedFolder,
      renameSharedFolder,
      removeSharedFolder,
      logout 
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
