import type {
  LabAsset,
  LabCapabilityProfile,
  LabClip,
  LabRailPanelId,
  LabRuntimeDefaults,
  LabSession,
  LabTool,
  LabTrack,
} from '../../../../types';
import { DEFAULT_LAB_RUNTIME_DEFAULTS } from '../model/orchestration';
import { STORAGE_KEYS } from '../../../shared/storage/keys';
import { readStorageJson, writeStorageJson } from '../../../shared/storage/localStore';

const LAB_DB_NAME = 'voiceflow-lab';
const LAB_DB_VERSION = 1;
const LAB_ASSET_STORE = 'asset-blobs';
const LAB_SNAPSHOT_VERSION = 2;

export interface LabStoredAsset extends Omit<LabAsset, 'objectUrl' | 'posterUrl'> {
  posterBlobAssetId?: string;
}

export interface LabSessionSnapshot {
  version: number;
  session: {
    version: number;
    canvas: LabSession['canvas'];
    assets: LabStoredAsset[];
    tracks: LabTrack[];
    clips: LabClip[];
    transport: LabSession['transport'];
  };
  selectedAssetId?: string;
  selectedClipId?: string;
  selectedTool?: LabTool;
}

export interface LabPreferencesSnapshot {
  selectedTool: LabTool;
  selectedPanel?: LabRailPanelId;
}

const isBrowser = typeof window !== 'undefined';

const openDb = async (): Promise<IDBDatabase | null> => {
  if (!isBrowser || typeof indexedDB === 'undefined') return null;
  return new Promise((resolve) => {
    const request = indexedDB.open(LAB_DB_NAME, LAB_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LAB_ASSET_STORE)) {
        db.createObjectStore(LAB_ASSET_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
};

const withStore = async <T>(
  mode: IDBTransactionMode,
  callback: (store: IDBObjectStore) => Promise<T> | T
): Promise<T | null> => {
  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    const tx = db.transaction(LAB_ASSET_STORE, mode);
    const store = tx.objectStore(LAB_ASSET_STORE);
    Promise.resolve(callback(store))
      .then((value) => {
        tx.oncomplete = () => {
          db.close();
          resolve(value);
        };
      })
      .catch(() => {
        db.close();
        resolve(null);
      });
    tx.onerror = () => {
      db.close();
      resolve(null);
    };
  });
};

export const persistLabAssetBlob = async (assetId: string, blob: Blob): Promise<void> => {
  await withStore('readwrite', async (store) => {
    store.put(blob, assetId);
  });
};

export const readLabAssetBlob = async (assetId: string): Promise<Blob | null> => {
  const result = await withStore('readonly', async (store) => new Promise<Blob | null>((resolve) => {
    const request = store.get(assetId);
    request.onsuccess = () => resolve((request.result as Blob | undefined) || null);
    request.onerror = () => resolve(null);
  }));
  return result || null;
};

export const removeLabAssetBlob = async (assetId: string): Promise<void> => {
  await withStore('readwrite', async (store) => {
    store.delete(assetId);
  });
};

export const persistLabSessionSnapshot = (
  session: LabSession,
  options?: { selectedAssetId?: string; selectedClipId?: string; selectedTool?: LabTool }
): void => {
  const snapshot: LabSessionSnapshot = {
    version: LAB_SNAPSHOT_VERSION,
    session: {
      version: session.version,
      canvas: session.canvas,
      assets: session.assets.map((asset) => {
        const { objectUrl: _objectUrl, posterUrl: _posterUrl, ...rest } = asset;
        return rest;
      }),
      tracks: session.tracks,
      clips: session.clips,
      transport: session.transport,
    },
    ...(options?.selectedAssetId ? { selectedAssetId: options.selectedAssetId } : {}),
    ...(options?.selectedClipId ? { selectedClipId: options.selectedClipId } : {}),
    ...(options?.selectedTool ? { selectedTool: options.selectedTool } : {}),
  };
  writeStorageJson(STORAGE_KEYS.labSession, snapshot);
};

export const readLabSessionSnapshot = (): LabSessionSnapshot | null => {
  const snapshot = readStorageJson<LabSessionSnapshot>(STORAGE_KEYS.labSession);
  if (!snapshot || snapshot.version !== LAB_SNAPSHOT_VERSION) return null;
  if (!snapshot.session || !Array.isArray(snapshot.session.assets) || !Array.isArray(snapshot.session.tracks) || !Array.isArray(snapshot.session.clips)) {
    return null;
  }
  return snapshot;
};

export const persistLabPreferences = (preferences: LabPreferencesSnapshot): void => {
  writeStorageJson(STORAGE_KEYS.labPreferences, preferences);
};

export const readLabPreferences = (): LabPreferencesSnapshot | null => {
  return readStorageJson<LabPreferencesSnapshot>(STORAGE_KEYS.labPreferences);
};

export const persistLabCapabilities = (profile: LabCapabilityProfile): void => {
  writeStorageJson(STORAGE_KEYS.labCapabilities, profile);
};

export const readLabCapabilities = (): LabCapabilityProfile | null => {
  return readStorageJson<LabCapabilityProfile>(STORAGE_KEYS.labCapabilities);
};

export const persistLabRuntimeDefaults = (defaults: LabRuntimeDefaults): void => {
  writeStorageJson(STORAGE_KEYS.labRuntimeDefaults, defaults);
};

export const readLabRuntimeDefaults = (): LabRuntimeDefaults => {
  const stored = readStorageJson<LabRuntimeDefaults>(STORAGE_KEYS.labRuntimeDefaults);
  return stored ? { ...DEFAULT_LAB_RUNTIME_DEFAULTS, ...stored } : { ...DEFAULT_LAB_RUNTIME_DEFAULTS };
};
