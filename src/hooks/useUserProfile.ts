import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GossipUserRecord, UserProfile } from '../types';
import { loadSavedThreads, persistSavedThreads, clearPersistedThreads } from '../utils/chatStorage';
import { clearPersistedMediaForOwner } from '../utils/imageMedia';
import {
  clearLastOwnerForWorkerIfMatch,
  clearOwnIncomingMailboxOnly,
  setDeviceActiveUserForWorker,
} from '../utils/mailboxStorage';
import {
  loadActiveUsername,
  loadDirectory,
  mergeGossipUsers,
  normalizeUsername,
  openSyncBus,
  postSyncBusEvent,
  probeRemoteUsernameAvailability,
  removeDirectoryUser,
  saveActiveUsername,
  upsertDirectoryUser,
  usernameToPeerId,
  validateUsernameFormat,
} from '../utils/userDirectory';

export interface UsernameCheckResult {
  available: boolean;
  normalized: string;
  reason?: string;
}

export function useUserProfile() {
  const [directory, setDirectory] = useState<Record<string, UserProfile>>(() => loadDirectory());
  const [activeUsername, setActiveUsername] = useState<string | null>(() => {
    const active = loadActiveUsername();
    if (!active) return null;
    const dir = loadDirectory();
    return dir[active] ? active : null;
  });

  const currentUser = useMemo<UserProfile | null>(() => {
    if (!activeUsername) return null;
    return directory[activeUsername] ?? null;
  }, [activeUsername, directory]);

  // Keep Service Worker device_state in sync with active user
  useEffect(() => {
    void setDeviceActiveUserForWorker(activeUsername);
  }, [activeUsername]);

  // Mark active user online/offline based on network & lifecycle events
  useEffect(() => {
    if (!activeUsername) return;
    const syncPresence = (online: boolean) => {
      setDirectory((prev) => {
        const existing = prev[activeUsername];
        if (!existing) return prev;
        const nextUser: UserProfile = {
          ...existing,
          online,
          lastSeen: Date.now(),
        };
        const updated = upsertDirectoryUser(nextUser);
        return updated;
      });
      postSyncBusEvent({
        type: 'presence',
        username: activeUsername,
        online,
        ts: Date.now(),
      });
    };

    syncPresence(typeof navigator !== 'undefined' ? navigator.onLine : true);

    const onOnline = () => syncPresence(true);
    const onOffline = () => syncPresence(false);
    const onPageHide = () => syncPresence(false);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncPresence(navigator.onLine);
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeUsername]);

  // Listen for cross-tab directory / presence updates
  useEffect(() => {
    const bus = openSyncBus();
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'blinkqr_user_directory_v1') {
        setDirectory(loadDirectory());
      }
    };
    window.addEventListener('storage', handleStorage);

    if (bus) {
      bus.onmessage = (ev) => {
        const msg = ev.data as { type?: string };
        if (msg?.type === 'directory-updated' || msg?.type === 'presence') {
          setDirectory(loadDirectory());
        }
      };
    }

    return () => {
      window.removeEventListener('storage', handleStorage);
      bus?.close();
    };
  }, []);

  const checkUsernameAvailable = useCallback(
    async (rawUsername: string, excludeCurrent = false): Promise<UsernameCheckResult> => {
      const formatError = validateUsernameFormat(rawUsername);
      const clean = normalizeUsername(rawUsername);
      if (formatError) {
        return { available: false, normalized: clean, reason: formatError };
      }

      const dir = loadDirectory();
      const existing = dir[clean];
      if (existing && (!excludeCurrent || clean !== activeUsername)) {
        return {
          available: false,
          normalized: clean,
          reason: `@${clean} is already registered. Choose another username.`,
        };
      }

      if (excludeCurrent && clean === activeUsername) {
        return { available: true, normalized: clean };
      }

      const remoteFree = await probeRemoteUsernameAvailability(
        clean,
        currentUser?.peerId ?? null
      );
      if (!remoteFree) {
        return {
          available: false,
          normalized: clean,
          reason: `@${clean} is currently active on another device.`,
        };
      }

      return { available: true, normalized: clean };
    },
    [activeUsername, currentUser?.peerId]
  );

  const createProfile = useCallback(
    async (
      rawUsername: string,
      rawDisplayName?: string
    ): Promise<{ ok: boolean; error?: string; user?: UserProfile }> => {
      const check = await checkUsernameAvailable(rawUsername, false);
      if (!check.available) {
        return { ok: false, error: check.reason || 'Username unavailable.' };
      }

      const now = Date.now();
      const cleanDisplay = (rawDisplayName || '').trim().slice(0, 28) || check.normalized;
      const newUser: UserProfile = {
        username: check.normalized,
        displayName: cleanDisplay,
        peerId: usernameToPeerId(check.normalized),
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        lastSeen: now,
        createdAt: now,
        source: 'local',
      };

      const nextDir = upsertDirectoryUser(newUser);
      setDirectory(nextDir);
      saveActiveUsername(check.normalized);
      setActiveUsername(check.normalized);
      await setDeviceActiveUserForWorker(check.normalized);
      postSyncBusEvent({ type: 'directory-updated', ts: now });

      return { ok: true, user: newUser };
    },
    [checkUsernameAvailable]
  );

  const signInWithUsername = useCallback(
    async (rawUsername: string): Promise<{ ok: boolean; error?: string; user?: UserProfile }> => {
      const clean = normalizeUsername(rawUsername);
      if (!clean || clean.length < 3) {
        return { ok: false, error: 'Enter a valid username (at least 3 characters).' };
      }
      const dir = loadDirectory();
      const found = dir[clean];
      if (!found || found.source === 'remote') {
        return {
          ok: false,
          error: `No profile found for @${clean} on this device. Create a new profile instead.`,
        };
      }

      const updatedUser: UserProfile = {
        ...found,
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        lastSeen: Date.now(),
        source: 'local',
      };
      const nextDir = upsertDirectoryUser(updatedUser);
      setDirectory(nextDir);
      saveActiveUsername(clean);
      setActiveUsername(clean);
      await setDeviceActiveUserForWorker(clean);
      postSyncBusEvent({ type: 'directory-updated', ts: Date.now() });

      return { ok: true, user: updatedUser };
    },
    []
  );

  const updateProfile = useCallback(
    async (
      rawNextUsername: string,
      rawNextDisplayName: string
    ): Promise<{ ok: boolean; error?: string; user?: UserProfile }> => {
      if (!activeUsername || !currentUser) {
        return { ok: false, error: 'Not signed in.' };
      }
      const check = await checkUsernameAvailable(rawNextUsername, true);
      if (!check.available) {
        return { ok: false, error: check.reason || 'Username unavailable.' };
      }

      const cleanDisplay =
        rawNextDisplayName.trim().slice(0, 28) || check.normalized;
      const oldUsername = activeUsername;
      const newUsername = check.normalized;
      const now = Date.now();

      if (newUsername !== oldUsername) {
        const oldThreads = loadSavedThreads(oldUsername);
        persistSavedThreads(oldThreads, newUsername);
        clearPersistedThreads(oldUsername);
        removeDirectoryUser(oldUsername);
      }

      const updatedUser: UserProfile = {
        ...currentUser,
        username: newUsername,
        displayName: cleanDisplay,
        peerId: usernameToPeerId(newUsername),
        online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        lastSeen: now,
        source: 'local',
      };

      const nextDir = upsertDirectoryUser(updatedUser);
      setDirectory(nextDir);
      saveActiveUsername(newUsername);
      setActiveUsername(newUsername);
      await setDeviceActiveUserForWorker(newUsername);
      postSyncBusEvent({ type: 'directory-updated', ts: now });

      return { ok: true, user: updatedUser };
    },
    [activeUsername, checkUsernameAvailable, currentUser]
  );

  const logout = useCallback(async () => {
    if (activeUsername && currentUser) {
      const nextDir = upsertDirectoryUser({
        ...currentUser,
        online: false,
        lastSeen: Date.now(),
      });
      setDirectory(nextDir);
      postSyncBusEvent({
        type: 'presence',
        username: activeUsername,
        online: false,
        ts: Date.now(),
      });
    }
    saveActiveUsername(null);
    setActiveUsername(null);
    await setDeviceActiveUserForWorker(null);
  }, [activeUsername, currentUser]);

  /**
   * Permanently deletes ONLY the current user's account, threads, media, and incoming inbox.
   * Crucially preserves any undelivered outbox messages/images already queued for OTHER recipients
   * so offline recipients still receive them when their data turns on.
   */
  const deleteAccount = useCallback(async () => {
    if (!activeUsername) return;
    const target = activeUsername;
    const nextDir = removeDirectoryUser(target);
    setDirectory(nextDir);
    clearPersistedThreads(target);
    await clearPersistedMediaForOwner(target);
    await clearOwnIncomingMailboxOnly(target);
    await clearLastOwnerForWorkerIfMatch(target);
    saveActiveUsername(null);
    setActiveUsername(null);
    postSyncBusEvent({ type: 'directory-updated', ts: Date.now() });
  }, [activeUsername]);

  const mergeDiscoveredUsers = useCallback((records: GossipUserRecord[]) => {
    if (!records || records.length === 0) return;
    const merged = mergeGossipUsers(records);
    setDirectory(merged);
  }, []);

  const ensureDiscoveredUser = useCallback(
    (username: string, displayName?: string, peerId?: string, online = false) => {
      const clean = normalizeUsername(username);
      if (!clean || clean.length < 3 || clean === activeUsername) return;
      const existing = loadDirectory()[clean];
      const nextDir = upsertDirectoryUser({
        username: clean,
        displayName: (displayName || existing?.displayName || clean).slice(0, 28),
        peerId: peerId || existing?.peerId || usernameToPeerId(clean),
        online: online || Boolean(existing?.online),
        lastSeen: existing?.lastSeen || Date.now(),
        createdAt: existing?.createdAt || Date.now(),
        lang: existing?.lang,
        source: existing?.source || 'remote',
      });
      setDirectory(nextDir);
    },
    [activeUsername]
  );

  const getDirectorySnapshot = useCallback((): GossipUserRecord[] => {
    const dir = loadDirectory();
    return Object.values(dir).map((u) => ({
      username: u.username,
      displayName: u.displayName,
      peerId: u.peerId,
      online: u.online,
      lastSeen: u.lastSeen,
      lang: u.lang,
    }));
  }, []);

  const allOtherUsers = useMemo(() => {
    return Object.values(directory)
      .filter((u) => u.username !== activeUsername)
      .sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return b.lastSeen - a.lastSeen;
      });
  }, [directory, activeUsername]);

  const onlineUsers = useMemo(
    () => allOtherUsers.filter((u) => u.online),
    [allOtherUsers]
  );

  const localSavedProfiles = useMemo(
    () =>
      Object.values(directory)
        .filter((u) => u.source !== 'remote')
        .sort((a, b) => b.lastSeen - a.lastSeen),
    [directory]
  );

  return {
    currentUser,
    activeUsername,
    directory,
    allOtherUsers,
    onlineUsers,
    localSavedProfiles,
    checkUsernameAvailable,
    createProfile,
    signInWithUsername,
    updateProfile,
    logout,
    deleteAccount,
    mergeDiscoveredUsers,
    ensureDiscoveredUser,
    getDirectorySnapshot,
  };
}
