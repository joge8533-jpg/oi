import type { GeneratedAudioClip, SavedStudioProject } from '../types';

const DB_NAME = 'voxframe_studio_db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_VIDEO_BLOBS = 'video_blobs';
const STORE_CLIPS = 'audio_clips';
const FALLBACK_PROJECTS_KEY = 'voxframe_saved_projects_fallback_v1';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_VIDEO_BLOBS)) {
        db.createObjectStore(STORE_VIDEO_BLOBS);
      }
      if (!db.objectStoreNames.contains(STORE_CLIPS)) {
        db.createObjectStore(STORE_CLIPS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

function readFallbackProjects(): SavedStudioProject[] {
  try {
    const raw = localStorage.getItem(FALLBACK_PROJECTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedStudioProject[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFallbackProjects(projects: SavedStudioProject[]): void {
  const light = projects.slice(0, 40).map((p, idx) => ({
    ...p,
    thumbnailDataUrl:
      idx < 4 && p.thumbnailDataUrl && p.thumbnailDataUrl.length <= 60000
        ? p.thumbnailDataUrl
        : undefined,
    hasStoredVideoBlob: Boolean(p.hasStoredVideoBlob),
    glossary: (p.glossary ?? []).slice(0, 80),
    backgroundMusicTrack: p.backgroundMusicTrack
      ? { ...p.backgroundMusicTrack, base64Audio: '' }
      : p.backgroundMusicTrack,
    sfxCues: (p.sfxCues ?? []).map((c) => ({ ...c, base64Audio: undefined })),
    segments: (p.segments ?? []).map((s) => ({
      ...s,
      audioBase64: undefined,
      status: (s.status === 'ready' ? 'idle' : s.status) as 'idle' | 'generating' | 'error',
    })),
  }));
  try {
    localStorage.setItem(FALLBACK_PROJECTS_KEY, JSON.stringify(light));
  } catch {
    try {
      const compact = light.map((p) => ({ ...p, thumbnailDataUrl: undefined }));
      localStorage.setItem(FALLBACK_PROJECTS_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage quota failure
    }
  }
}

export async function loadSavedProjects(): Promise<SavedStudioProject[]> {
  const fallbackList = readFallbackProjects();
  try {
    const db = await openDb();
    const idbList = await new Promise<SavedStudioProject[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const store = tx.objectStore(STORE_PROJECTS);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as SavedStudioProject[]) || []);
      req.onerror = () => reject(req.error);
    });

    const byId = new Map<string, SavedStudioProject>();
    for (const p of fallbackList) {
      if (p?.id) byId.set(p.id, p);
    }
    for (const p of idbList) {
      if (!p?.id) continue;
      const existing = byId.get(p.id);
      if (!existing || new Date(p.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()) {
        byId.set(p.id, {
          ...p,
          thumbnailDataUrl: p.thumbnailDataUrl || existing?.thumbnailDataUrl,
        });
      }
    }
    return Array.from(byId.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
  } catch {
    return fallbackList.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
  }
}

export async function saveStudioProject(
  project: SavedStudioProject,
  videoFile?: File | null,
): Promise<{ savedVideoBlob: boolean }> {
  let hasStoredVideoBlob = Boolean(project.hasStoredVideoBlob);
  try {
    const db = await openDb();
    if (videoFile && videoFile.size <= 450 * 1024 * 1024) {
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_VIDEO_BLOBS, 'readwrite');
          const store = tx.objectStore(STORE_VIDEO_BLOBS);
          store.put(videoFile, project.id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        hasStoredVideoBlob = true;
      } catch {
        hasStoredVideoBlob = false;
      }
    }

    const toSave: SavedStudioProject = { ...project, hasStoredVideoBlob };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      const store = tx.objectStore(STORE_PROJECTS);
      store.put(toSave);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    const existing = readFallbackProjects();
    writeFallbackProjects([toSave, ...existing.filter((p) => p.id !== project.id)]);
    return { savedVideoBlob: hasStoredVideoBlob };
  } catch {
    const existing = readFallbackProjects();
    const toMirror: SavedStudioProject = { ...project, hasStoredVideoBlob: false };
    writeFallbackProjects([toMirror, ...existing.filter((p) => p.id !== project.id)]);
    return { savedVideoBlob: false };
  }
}

export async function loadProjectVideoFile(projectId: string): Promise<File | null> {
  try {
    const db = await openDb();
    return await new Promise<File | null>((resolve) => {
      const tx = db.transaction(STORE_VIDEO_BLOBS, 'readonly');
      const store = tx.objectStore(STORE_VIDEO_BLOBS);
      const req = store.get(projectId);
      req.onsuccess = () => {
        const val = req.result;
        if (val instanceof File) {
          resolve(val);
        } else if (val instanceof Blob) {
          resolve(new File([val], 'video_salvo.mp4', { type: val.type || 'video/mp4' }));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function deleteStudioProject(projectId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_VIDEO_BLOBS], 'readwrite');
      tx.objectStore(STORE_PROJECTS).delete(projectId);
      tx.objectStore(STORE_VIDEO_BLOBS).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
  try {
    const raw = localStorage.getItem(FALLBACK_PROJECTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedStudioProject[];
      localStorage.setItem(
        FALLBACK_PROJECTS_KEY,
        JSON.stringify(parsed.filter((p) => p.id !== projectId)),
      );
    }
  } catch {
    // Ignore
  }
}

export async function loadSavedClips(): Promise<GeneratedAudioClip[]> {
  try {
    const db = await openDb();
    return await new Promise<GeneratedAudioClip[]>((resolve) => {
      const tx = db.transaction(STORE_CLIPS, 'readonly');
      const req = tx.objectStore(STORE_CLIPS).getAll();
      req.onsuccess = () => {
        const list = (req.result as GeneratedAudioClip[]) || [];
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        resolve(list);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function saveAudioClip(clip: GeneratedAudioClip): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_CLIPS, 'readwrite');
      tx.objectStore(STORE_CLIPS).put(clip);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function deleteSavedClip(clipId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_CLIPS, 'readwrite');
      tx.objectStore(STORE_CLIPS).delete(clipId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export interface VoxProjBackupBundle {
  format: 'voxframe_backup_v1';
  exportedAt: string;
  projects: SavedStudioProject[];
}

export function serializeProjectsBackup(projects: SavedStudioProject[]): string {
  const payload: VoxProjBackupBundle = {
    format: 'voxframe_backup_v1',
    exportedAt: new Date().toISOString(),
    projects: projects.map((p) => ({ ...p, hasStoredVideoBlob: false })),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseProjectsBackup(rawText: string): SavedStudioProject[] {
  const parsed = JSON.parse(rawText) as Partial<VoxProjBackupBundle> | SavedStudioProject[];
  const isValidProject = (p: SavedStudioProject) =>
    Boolean(p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.segments));
  if (Array.isArray(parsed)) {
    return parsed.filter(isValidProject);
  }
  if (parsed && parsed.format === 'voxframe_backup_v1' && Array.isArray(parsed.projects)) {
    return parsed.projects.filter(isValidProject);
  }
  throw new Error('Arquivo de backup inválido. Selecione um arquivo .voxproj exportado pelo VoxFrame.');
}
