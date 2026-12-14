import Peer from 'peerjs';
import type { GossipUserRecord, UserProfile } from '../types';
import {
  removeDirectoryRecordFromIdb,
  syncDirectoryRecordToIdb,
} from './mailboxStorage';

const DIRECTORY_KEY = 'blinkqr_user_directory_v1';
const ACTIVE_USERNAME_KEY = 'blinkqr_active_username_v1';
const USERNAME_PEER_PREFIX = 'bqr-u-';

export type SyncBusEvent =
  | { type: 'directory-updated'; ts: number }
  | { type: 'mailbox-updated'; toUsername: string; fromUsername: string; ts: number }
  | { type: 'presence'; username: string; online: boolean; ts: number }
  | { type: 'delivered-ack'; ids: string[]; toUsername: string; fromUsername: string };

export function normalizeUsername(raw: string): string {
  return raw
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
}

export function validateUsernameFormat(raw: string): string | null {
  const trimmed = raw.trim().replace(/^@+/, '');
  if (!trimmed) return 'Enter a username.';
  if (trimmed.length < 3) return 'Username must be at least 3 characters.';
  if (trimmed.length > 20) return 'Username must be 20 characters or less.';
  if (!/^[a-zA-Z0-9_]+$/.test(trimmed)) {
    return 'Use only letters, numbers, and underscores (_).';
  }
  return null;
}

export function usernameToPeerId(username: string): string {
  const clean = normalizeUsername(username);
  return `${USERNAME_PEER_PREFIX}${clean}`;
}

export function peerIdToUsername(peerId: string): string | null {
  if (!peerId.startsWith(USERNAME_PEER_PREFIX)) return null;
  const candidate = peerId.slice(USERNAME_PEER_PREFIX.length);
  return candidate.length >= 3 ? candidate : null;
}

export function loadActiveUsername(): string | null {
  try {
    const val = window.localStorage.getItem(ACTIVE_USERNAME_KEY);
    const clean = val ? normalizeUsername(val) : '';
    return clean.length >= 3 ? clean : null;
  } catch {
    return null;
  }
}

export function saveActiveUsername(username: string | null): void {
  try {
    if (username) {
      window.localStorage.setItem(ACTIVE_USERNAME_KEY, normalizeUsername(username));
    } else {
      window.localStorage.removeItem(ACTIVE_USERNAME_KEY);
    }
  } catch {
    // Ignore storage restriction errors
  }
}

export function loadDirectory(): Record<string, UserProfile> {
  try {
    const raw = window.localStorage.getItem(DIRECTORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, UserProfile> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, UserProfile>)) {
      const clean = normalizeUsername(key);
      if (!clean || !val || typeof val !== 'object') continue;
      out[clean] = {
        username: clean,
        displayName: (val.displayName || clean).slice(0, 28),
        peerId: val.peerId || usernameToPeerId(clean),
        online: Boolean(val.online),
        lastSeen: typeof val.lastSeen === 'number' ? val.lastSeen : Date.now(),
        createdAt: typeof val.createdAt === 'number' ? val.createdAt : Date.now(),
        lang: val.lang,
        source: val.source || 'local',
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveDirectory(directory: Record<string, UserProfile>): void {
  try {
    window.localStorage.setItem(DIRECTORY_KEY, JSON.stringify(directory));
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertDirectoryUser(user: UserProfile): Record<string, UserProfile> {
  const clean = normalizeUsername(user.username);
  const dir = loadDirectory();
  const nextUser: UserProfile = {
    ...user,
    username: clean,
    displayName: (user.displayName || clean).trim().slice(0, 28) || clean,
    peerId: user.peerId || usernameToPeerId(clean),
  };
  dir[clean] = nextUser;
  saveDirectory(dir);
  void syncDirectoryRecordToIdb(nextUser);
  return dir;
}

export function mergeGossipUsers(records: GossipUserRecord[]): Record<string, UserProfile> {
  const dir = loadDirectory();
  let changed = false;
  for (const rec of records) {
    const clean = normalizeUsername(rec.username);
    if (!clean || clean.length < 3) continue;
    const existing = dir[clean];
    if (!existing || rec.lastSeen > existing.lastSeen || existing.source === 'remote') {
      const merged: UserProfile = {
        username: clean,
        displayName: (rec.displayName || existing?.displayName || clean).slice(0, 28),
        peerId: rec.peerId || existing?.peerId || usernameToPeerId(clean),
        online: Boolean(rec.online),
        lastSeen: Math.max(rec.lastSeen || 0, existing?.lastSeen || 0) || Date.now(),
        createdAt: existing?.createdAt || Date.now(),
        lang: rec.lang || existing?.lang,
        source: existing?.source === 'local' ? 'local' : 'remote',
      };
      dir[clean] = merged;
      void syncDirectoryRecordToIdb(merged);
      changed = true;
    }
  }
  if (changed) {
    saveDirectory(dir);
  }
  return dir;
}

export function removeDirectoryUser(username: string): Record<string, UserProfile> {
  const clean = normalizeUsername(username);
  const dir = loadDirectory();
  delete dir[clean];
  saveDirectory(dir);
  void removeDirectoryRecordFromIdb(clean);
  return dir;
}

export function isUsernameRegisteredLocally(username: string): boolean {
  const clean = normalizeUsername(username);
  if (!clean) return false;
  const dir = loadDirectory();
  return Boolean(dir[clean]);
}

/**
 * Checks PeerJS public signaling to see if another active device on the network
 * currently holds this exact deterministic peerId (`bqr-u-<username>`).
 * Resolves `true` if available, `false` if already taken by another live peer.
 */
export function probeRemoteUsernameAvailability(
  username: string,
  ownCurrentPeerId?: string | null
): Promise<boolean> {
  const clean = normalizeUsername(username);
  if (!clean) return Promise.resolve(false);
  const candidatePeerId = usernameToPeerId(clean);

  if (ownCurrentPeerId && candidatePeerId === ownCurrentPeerId) {
    return Promise.resolve(true);
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    let settled = false;
    let probe: Peer | null = null;
    const finish = (available: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        probe?.removeAllListeners();
        probe?.destroy();
      } catch {
        // Ignore cleanup errors
      }
      resolve(available);
    };

    const timer = window.setTimeout(() => finish(true), 2500);

    try {
      probe = new Peer(candidatePeerId);
      probe.on('open', () => finish(true));
      probe.on('error', (err) => {
        if (err.type === 'unavailable-id') {
          finish(false);
        } else {
          finish(true);
        }
      });
    } catch {
      finish(true);
    }
  });
}

export function openSyncBus(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel('blinkqr_sync_v1');
  } catch {
    return null;
  }
}

export function postSyncBusEvent(event: SyncBusEvent): void {
  const bus = openSyncBus();
  if (!bus) return;
  try {
    bus.postMessage(event);
  } finally {
    bus.close();
  }
}
