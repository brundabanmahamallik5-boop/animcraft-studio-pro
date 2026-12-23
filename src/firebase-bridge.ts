import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  Unsubscribe
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: { providerId?: string | null; email?: string | null }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const u = auth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid,
      email: u?.email,
      emailVerified: u?.emailVerified,
      isAnonymous: u?.isAnonymous,
      tenantId: u?.tenantId,
      providerInfo: u?.providerData?.map((p) => ({ providerId: p.providerId, email: p.email })) || []
    }
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface CloudAnimationRecord {
  id: string;
  ownerId: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  bgColor: string;
  totalFrames: number;
  thumbnail: string;
  sceneJson: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

type StateListener = (state: {
  user: { uid: string; displayName: string; photoURL: string; email: string } | null;
  projects: any[];
  authPromptUrl: string | null;
}) => void;

const listeners = new Set<StateListener>();
let cloudProjects: any[] = [];
let currentUser: User | null = null;
let authPromptUrl: string | null = null;
let unsubSnap: Unsubscribe | null = null;

function notify() {
  const userObj = currentUser
    ? {
        uid: currentUser.uid,
        displayName: currentUser.displayName || 'Creator',
        photoURL: currentUser.photoURL || '',
        email: currentUser.email || ''
      }
    : null;
  listeners.forEach((fn) => fn({ user: userObj, projects: cloudProjects, authPromptUrl }));
}

function getStandaloneUrl(): string {
  const u = new URL(window.location.href);
  if (u.hostname === '127.0.0.1') u.hostname = 'localhost';
  return u.toString();
}

onAuthStateChanged(auth, (user) => {
  unsubSnap?.();
  unsubSnap = null;
  currentUser = user;
  if (!user) {
    cloudProjects = [];
    notify();
    return;
  }
  authPromptUrl = null;
  const q = query(collection(db, 'animations'), where('ownerId', '==', user.uid));
  unsubSnap = onSnapshot(
    q,
    (snap) => {
      const list: any[] = [];
      snap.forEach((d) => {
        const data = d.data() as CloudAnimationRecord;
        try {
          const parsed = JSON.parse(data.sceneJson || '{}');
          list.push({
            id: data.id,
            ownerId: data.ownerId,
            name: data.name,
            width: data.width,
            height: data.height,
            fps: data.fps,
            bgColor: data.bgColor,
            totalFrames: data.totalFrames,
            thumbnail: data.thumbnail || '',
            layers: parsed.layers || [],
            symbols: parsed.symbols || [],
            scenes: Array.isArray(parsed.scenes) ? parsed.scenes : undefined,
            updatedAt: Date.now(),
            isCloud: true
          });
        } catch {
          // Ignore malformed entry
        }
      });
      cloudProjects = list;
      notify();
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'animations');
    }
  );
  notify();
});

async function signInWithGoogle(): Promise<User | null> {
  const standaloneUrl = getStandaloneUrl();
  if (window.location.hostname === '127.0.0.1') {
    window.location.replace(standaloneUrl);
    return null;
  }
  if (window.self !== window.top) {
    authPromptUrl = standaloneUrl;
    notify();
  }
  try {
    const res = await signInWithPopup(auth, new GoogleAuthProvider());
    authPromptUrl = null;
    notify();
    return res.user;
  } catch (err: any) {
    const code = err?.code || '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain'
    ) {
      authPromptUrl = standaloneUrl;
      notify();
    }
    throw err;
  }
}

async function signOutUser(): Promise<void> {
  await signOut(auth);
}

async function saveProjectToCloud(proj: any): Promise<void> {
  if (!auth.currentUser) {
    const u = await signInWithGoogle();
    if (!u) return;
  }
  const uid = auth.currentUser!.uid;
  const cleanId = String(proj.id || 'proj_1').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const sceneJson = JSON.stringify({ layers: proj.layers || [], symbols: proj.symbols || [], scenes: proj.scenes || [] });
  if (sceneJson.length > 840000) {
    throw new Error('Animation project is too large for a single cloud save. Try removing unused bitmap fills.');
  }
  const existing = cloudProjects.find((p) => p.id === cleanId);
  const payload: Record<string, unknown> = {
    id: cleanId,
    ownerId: uid,
    name: String(proj.name || 'Untitled').slice(0, 100),
    width: Number(proj.width) || 1280,
    height: Number(proj.height) || 720,
    fps: Number(proj.fps) || 24,
    bgColor: String(proj.bgColor || '#ffffff').slice(0, 32),
    totalFrames: Number(proj.totalFrames) || 24,
    thumbnail: String(proj.thumbnail || '').slice(0, 120000),
    sceneJson,
    updatedAt: serverTimestamp()
  };
  if (!existing) {
    payload.createdAt = serverTimestamp();
  }
  const docRef = doc(db, 'animations', cleanId);
  try {
    await setDoc(docRef, payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `animations/${cleanId}`);
  }
}

async function deleteCloudProject(id: string): Promise<void> {
  if (!auth.currentUser) return;
  const cleanId = String(id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  try {
    await deleteDoc(doc(db, 'animations', cleanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `animations/${cleanId}`);
  }
}

(window as any).AnimCraftCloud = {
  subscribe(fn: StateListener) {
    listeners.add(fn);
    notify();
    return () => listeners.delete(fn);
  },
  signInWithGoogle,
  signOutUser,
  saveProjectToCloud,
  deleteCloudProject,
  getUser: () => currentUser,
  getProjects: () => cloudProjects
};
