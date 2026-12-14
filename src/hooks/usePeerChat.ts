import Peer, { type DataConnection } from 'peerjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  ChatThread,
  GossipUserRecord,
  NodeStatus,
  PeerConnectionState,
  UserProfile,
  WirePacket,
} from '../types';
import {
  clearPersistedThreads,
  defaultPeerLabel,
  generateMessageId,
  generatePeerId,
  loadDisplayName,
  loadOrCreateOwnPeerId,
  loadPreferredLanguage,
  loadSavedThreads,
  persistSavedThreads,
  saveDisplayName,
  saveOwnPeerId,
  savePreferredLanguage,
} from '../utils/chatStorage';
import { getLanguageByCode } from '../utils/languages';
import { translateText } from '../utils/translator';
import {
  base64ToBlob,
  blobToBase64,
  clearAllPersistedMedia,
  clearAllRuntimeMedia,
  clearPersistedMediaForOwner,
  deletePersistedMediaById,
  deletePersistedMediaByPeer,
  enqueueAutoGallerySave,
  getRuntimeMedia,
  IMAGE_CHUNK_CHARS,
  loadAllPersistedMedia,
  loadAutoSavePreference,
  persistMediaRecord,
  prepareImageForSend,
  registerRuntimeMedia,
  revokeRuntimeMedia,
  saveAutoSavePreference,
  saveImageToGallery,
  sliceIntoChunks,
} from '../utils/imageMedia';
import {
  drainPendingMailboxForUser,
  enqueueMailboxItem,
  removeOutboxItemById,
} from '../utils/mailboxStorage';
import {
  openSyncBus,
  peerIdToUsername,
  postSyncBusEvent,
} from '../utils/userDirectory';

interface UsePeerChatOptions {
  isInstalled: boolean;
  isGuestSession: boolean;
  activePeerId: string | null;
  currentUser: UserProfile | null;
  onMergeUsers: (users: GossipUserRecord[]) => void;
  getDirectorySnapshot: () => GossipUserRecord[];
  onAutoOpenPeer: (peerId: string) => void;
  onIncomingNotice: (peerId: string, peerName: string) => void;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export function usePeerChat({
  isInstalled,
  isGuestSession,
  activePeerId,
  currentUser,
  onMergeUsers,
  getDirectorySnapshot,
  onAutoOpenPeer,
  onIncomingNotice,
}: UsePeerChatOptions) {
  const canPersist = isInstalled || Boolean(currentUser);
  const [guestPeerId, setGuestPeerId] = useState<string>(() =>
    loadOrCreateOwnPeerId(isGuestSession)
  );
  const ownPeerId = currentUser?.peerId || guestPeerId;
  const [peerEpoch, setPeerEpoch] = useState(0);
  const [displayName, setDisplayNameState] = useState<string>(() =>
    currentUser?.displayName || loadDisplayName(isGuestSession)
  );
  const [preferredLanguage, setPreferredLanguageState] = useState<string | null>(() =>
    loadPreferredLanguage(canPersist) || (currentUser ? 'en' : null)
  );
  const [nodeStatus, setNodeStatus] = useState<NodeStatus>('initializing');
  const [threads, setThreads] = useState<Record<string, ChatThread>>(() =>
    currentUser
      ? loadSavedThreads(currentUser.username)
      : isInstalled
        ? loadSavedThreads(null)
        : {}
  );
  const [connectionStates, setConnectionStates] = useState<
    Record<string, PeerConnectionState>
  >({});
  const [typingPeers, setTypingPeers] = useState<Record<string, boolean>>({});
  const [errorHints, setErrorHints] = useState<Record<string, string>>({});
  const [autoSaveImages, setAutoSaveImagesState] = useState<boolean>(() =>
    loadAutoSavePreference()
  );

  const peerRef = useRef<Peer | null>(null);
  const connsRef = useRef<Map<string, DataConnection>>(new Map());
  const pendingQueueRef = useRef<Map<string, WirePacket[]>>(new Map());
  const pendingImageQueueRef = useRef<
    Map<
      string,
      Array<{
        id: string;
        ts: number;
        fileName: string;
        mime: string;
        width: number;
        height: number;
        thumb: string;
        blob: Blob;
      }>
    >
  >(new Map());
  const imageSendChainRef = useRef<Map<string, Promise<void>>>(new Map());
  const incomingMediaRef = useRef<
    Map<
      string,
      {
        peerId: string;
        meta: Extract<WirePacket, { type: 'img-start' }>;
        chunks: string[];
        received: number;
      }
    >
  >(new Map());
  const pendingDialRef = useRef<string | null>(null);
  const typingTimersRef = useRef<Map<string, number>>(new Map());
  const activePeerRef = useRef<string | null>(activePeerId);
  const displayNameRef = useRef<string>(displayName);
  const preferredLangRef = useRef<string | null>(preferredLanguage);
  const isInstalledRef = useRef<boolean>(isInstalled);
  const canPersistRef = useRef<boolean>(canPersist);
  const currentUserRef = useRef<UserProfile | null>(currentUser);
  const autoSaveRef = useRef<boolean>(autoSaveImages);
  const threadsRef = useRef<Record<string, ChatThread>>(threads);
  const onAutoOpenRef = useRef(onAutoOpenPeer);
  const onIncomingNoticeRef = useRef(onIncomingNotice);
  const onMergeUsersRef = useRef(onMergeUsers);
  const getDirectorySnapshotRef = useRef(getDirectorySnapshot);

  activePeerRef.current = activePeerId;
  displayNameRef.current = currentUser?.displayName || displayName;
  preferredLangRef.current = preferredLanguage;
  isInstalledRef.current = isInstalled;
  canPersistRef.current = canPersist;
  currentUserRef.current = currentUser;
  autoSaveRef.current = autoSaveImages;
  threadsRef.current = threads;
  onAutoOpenRef.current = onAutoOpenPeer;
  onIncomingNoticeRef.current = onIncomingNotice;
  onMergeUsersRef.current = onMergeUsers;
  getDirectorySnapshotRef.current = getDirectorySnapshot;

  // Keep display name & language synced when active profile changes
  const activeUsername = currentUser?.username ?? null;
  const prevUsernameRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (currentUser) {
      setDisplayNameState(currentUser.displayName);
      if (!preferredLangRef.current) {
        const savedLang = loadPreferredLanguage(true) || 'en';
        preferredLangRef.current = savedLang;
        setPreferredLanguageState(savedLang);
        savePreferredLanguage(savedLang, true);
      }
    }
    if (prevUsernameRef.current !== undefined && prevUsernameRef.current !== activeUsername) {
      pendingQueueRef.current.clear();
      pendingImageQueueRef.current.clear();
      incomingMediaRef.current.clear();
      clearAllRuntimeMedia();
      setConnectionStates({});
      setTypingPeers({});
      setErrorHints({});
      if (activeUsername) {
        setThreads(loadSavedThreads(activeUsername));
      } else {
        setThreads(isInstalledRef.current ? loadSavedThreads(null) : {});
      }
    }
    prevUsernameRef.current = activeUsername;
  }, [activeUsername, currentUser]);

  const setConnState = useCallback((peerId: string, state: PeerConnectionState) => {
    setConnectionStates((prev) => (prev[peerId] === state ? prev : { ...prev, [peerId]: state }));
  }, []);

  const ensureThread = useCallback(
    (peerId: string, preferredName?: string, peerLang?: string, peerUsername?: string) => {
      const validLang = getLanguageByCode(peerLang)?.code;
      const inferredUsername = peerUsername?.trim().toLowerCase() || peerIdToUsername(peerId) || undefined;
      setThreads((prev) => {
        const existing = prev[peerId];
        if (existing) {
          const nextName =
            preferredName && preferredName.trim()
              ? preferredName.trim().slice(0, 28)
              : existing.peerName;
          const nextLang = validLang || existing.peerLang;
          const nextUsername = inferredUsername || existing.peerUsername;
          if (
            nextName !== existing.peerName ||
            nextLang !== existing.peerLang ||
            nextUsername !== existing.peerUsername
          ) {
            return {
              ...prev,
              [peerId]: {
                ...existing,
                peerName: nextName,
                peerLang: nextLang,
                peerUsername: nextUsername,
              },
            };
          }
          return prev;
        }
        return {
          ...prev,
          [peerId]: {
            peerId,
            peerName: preferredName?.trim().slice(0, 28) || defaultPeerLabel(peerId),
            peerUsername: inferredUsername,
            peerLang: validLang,
            messages: [],
            updatedAt: Date.now(),
            unread: 0,
          },
        };
      });
    },
    []
  );

  const runMessageTranslation = useCallback(
    async (peerId: string, messageId: string, rawText: string, targetLang: string) => {
      setThreads((prev) => {
        const existing = prev[peerId];
        if (!existing) return prev;
        const found = existing.messages.some((m) => m.id === messageId);
        if (!found) return prev;
        return {
          ...prev,
          [peerId]: {
            ...existing,
            messages: existing.messages.map((m) =>
              m.id === messageId ? { ...m, translating: true, translationFailed: false } : m
            ),
          },
        };
      });

      const result = await translateText(rawText, targetLang);
      // Drop stale results if the user switched language while this request was in flight.
      if (preferredLangRef.current !== targetLang) return;

      setThreads((prev) => {
        const existing = prev[peerId];
        if (!existing) return prev;
        let changed = false;
        const nextMsgs = existing.messages.map((m) => {
          if (m.id !== messageId) return m;
          changed = true;
          return {
            ...m,
            text: result.failed ? m.rawText : result.text,
            translatedLang: result.failed ? undefined : targetLang,
            detectedLang: result.detectedLang,
            translating: false,
            translationFailed: Boolean(result.failed),
          };
        });
        if (!changed) return prev;
        return { ...prev, [peerId]: { ...existing, messages: nextMsgs } };
      });
    },
    []
  );

  // Persist thread history & chosen language whenever installed as PWA or signed into a user profile.
  useEffect(() => {
    if (canPersist) {
      if (!currentUser) {
        saveOwnPeerId(ownPeerId);
        if (displayName.trim()) {
          saveDisplayName(displayName, false);
        }
      }
      if (preferredLanguage) {
        savePreferredLanguage(preferredLanguage, true);
      }
      persistSavedThreads(threads, currentUser?.username);
    }
  }, [canPersist, currentUser, threads, ownPeerId, displayName, preferredLanguage]);

  // Hydrate full-resolution images from IndexedDB when running in persisted mode.
  useEffect(() => {
    if (!canPersist) return;
    let cancelled = false;
    void loadAllPersistedMedia().then((urlMap) => {
      if (cancelled || urlMap.size === 0) return;
      setThreads((prev) => {
        let changed = false;
        const next: Record<string, ChatThread> = {};
        for (const [pid, thread] of Object.entries(prev)) {
          let threadChanged = false;
          const msgs = thread.messages.map((m) => {
            if (m.kind !== 'image') return m;
            const restoredUrl = urlMap.get(m.id);
            if (restoredUrl && m.imageUrl !== restoredUrl) {
              threadChanged = true;
              return { ...m, imageUrl: restoredUrl, transferring: false };
            }
            return m;
          });
          if (threadChanged) {
            changed = true;
            next[pid] = { ...thread, messages: msgs };
          } else {
            next[pid] = thread;
          }
        }
        return changed ? next : prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [canPersist, activeUsername]);

  // Deliver queued offline messages & images from recipient mailbox when online
  const deliverMailboxItems = useCallback(async () => {
    const user = currentUserRef.current;
    if (!user) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const items = await drainPendingMailboxForUser(user.username);
    if (items.length === 0) return;

    const targetLang = preferredLangRef.current;
    const ackedBySender = new Map<string, string[]>();
    const toTranslate: Array<{ peerId: string; id: string; text: string }> = [];
    const notices: Array<{ peerId: string; peerName: string }> = [];

    for (const item of items) {
      let runtimeUrl: string | undefined;
      if (item.kind === 'image' && item.blob instanceof Blob) {
        runtimeUrl = registerRuntimeMedia(
          item.id,
          item.blob,
          item.fileName || `blinkqr-${item.ts}.jpg`
        );
        void persistMediaRecord({
          id: item.id,
          peerId: item.fromPeerId,
          ownerUsername: user.username,
          blob: item.blob,
          fileName: item.fileName || `blinkqr-${item.ts}.jpg`,
          mime: item.mime || item.blob.type || 'image/jpeg',
          ts: item.ts,
        });
      }

      const senderPeerId = item.fromPeerId;
      const senderLabel = item.fromDisplayName || `@${item.fromUsername}`;
      const isCurrent = activePeerRef.current === senderPeerId;

      setThreads((prev) => {
        const existing = prev[senderPeerId] ?? {
          peerId: senderPeerId,
          peerName: senderLabel,
          peerUsername: item.fromUsername,
          peerLang: item.fromLang,
          messages: [],
          updatedAt: item.ts,
          unread: 0,
        };
        if (existing.messages.some((m) => m.id === item.id)) {
          return prev;
        }
        const nextMsg: ChatMessage =
          item.kind === 'image'
            ? {
                id: item.id,
                sender: 'peer',
                kind: 'image',
                rawText: 'Photo',
                text: 'Photo',
                imageUrl: runtimeUrl || item.thumb,
                imageThumb: item.thumb,
                imageName: item.fileName,
                imageMime: item.mime,
                imageWidth: item.width,
                imageHeight: item.height,
                imageBytes: item.bytes,
                transferring: false,
                ts: item.ts,
              }
            : {
                id: item.id,
                sender: 'peer',
                rawText: item.text,
                text: item.text,
                translating: Boolean(targetLang),
                ts: item.ts,
              };

        return {
          ...prev,
          [senderPeerId]: {
            ...existing,
            peerName: senderLabel || existing.peerName,
            peerUsername: item.fromUsername || existing.peerUsername,
            peerLang: item.fromLang || existing.peerLang,
            messages: [...existing.messages, nextMsg],
            updatedAt: Math.max(existing.updatedAt, item.ts),
            unread: isCurrent ? 0 : existing.unread + 1,
          },
        };
      });

      if (item.kind === 'text' && targetLang) {
        toTranslate.push({ peerId: senderPeerId, id: item.id, text: item.text });
      }
      if (!isCurrent) {
        notices.push({ peerId: senderPeerId, peerName: senderLabel });
      }

      const list = ackedBySender.get(item.fromUsername) ?? [];
      list.push(item.id);
      ackedBySender.set(item.fromUsername, list);
    }

    for (const t of toTranslate) {
      if (preferredLangRef.current) {
        void runMessageTranslation(t.peerId, t.id, t.text, preferredLangRef.current);
      }
    }

    if (notices.length > 0) {
      const lastNotice = notices[notices.length - 1];
      onIncomingNoticeRef.current(lastNotice.peerId, lastNotice.peerName);
    }

    ackedBySender.forEach((ids, fromUsername) => {
      postSyncBusEvent({
        type: 'delivered-ack',
        ids,
        toUsername: user.username,
        fromUsername,
      });
    });
  }, [runMessageTranslation]);

  useEffect(() => {
    if (!activeUsername) return;
    void deliverMailboxItems();

    const bus = openSyncBus();
    if (bus) {
      bus.onmessage = (ev) => {
        const msg = ev.data as {
          type?: string;
          toUsername?: string;
          fromUsername?: string;
          ids?: string[];
        };
        if (msg?.type === 'mailbox-updated' && msg.toUsername === activeUsername) {
          void deliverMailboxItems();
        } else if (
          msg?.type === 'delivered-ack' &&
          msg.fromUsername === activeUsername &&
          Array.isArray(msg.ids)
        ) {
          const ackSet = new Set(msg.ids);
          setThreads((prev) => {
            let changed = false;
            const next: Record<string, ChatThread> = {};
            for (const [pid, thread] of Object.entries(prev)) {
              let tChanged = false;
              const msgs = thread.messages.map((m) => {
                if (ackSet.has(m.id) && m.status !== 'delivered') {
                  tChanged = true;
                  return { ...m, status: 'delivered' as const };
                }
                return m;
              });
              if (tChanged) {
                changed = true;
                next[pid] = { ...thread, messages: msgs };
              } else {
                next[pid] = thread;
              }
            }
            return changed ? next : prev;
          });
        }
      };
    }

    const onOnline = () => void deliverMailboxItems();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void deliverMailboxItems();
      }
    };
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'MAILBOX_DELIVERED') {
        void deliverMailboxItems();
      }
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }

    return () => {
      bus?.close();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [activeUsername, deliverMailboxItems]);

  // If the app transitions into standalone/installed mode with existing saved history, merge without losing active chat.
  const prevInstalledRef = useRef(isInstalled);
  useEffect(() => {
    if (!prevInstalledRef.current && isInstalled) {
      const saved = loadSavedThreads();
      setThreads((current) => {
        const merged: Record<string, ChatThread> = { ...saved };
        for (const [id, thread] of Object.entries(current)) {
          for (const m of thread.messages) {
            if (m.kind === 'image') {
              const runtime = getRuntimeMedia(m.id);
              if (runtime) {
                void persistMediaRecord({
                  id: m.id,
                  peerId: id,
                  ownerUsername: currentUserRef.current?.username,
                  blob: runtime.blob,
                  fileName: m.imageName || runtime.fileName,
                  mime: m.imageMime || runtime.blob.type || 'image/jpeg',
                  ts: m.ts,
                });
              }
            }
          }
          const prior = merged[id];
          if (!prior) {
            merged[id] = thread;
          } else {
            const seen = new Set(prior.messages.map((m) => m.id));
            const combined = [...prior.messages];
            for (const msg of thread.messages) {
              if (!seen.has(msg.id)) combined.push(msg);
            }
            combined.sort((a, b) => a.ts - b.ts);
            merged[id] = {
              ...prior,
              peerName: thread.peerName || prior.peerName,
              messages: combined,
              updatedAt: Math.max(prior.updatedAt, thread.updatedAt),
            };
          }
        }
        persistSavedThreads(merged, currentUserRef.current?.username);
        return merged;
      });
    }
    prevInstalledRef.current = isInstalled;
  }, [isInstalled]);

  // Clear unread indicator and translate any pending/stale text messages in the active thread.
  useEffect(() => {
    if (!activePeerId) return;
    setThreads((prev) => {
      const target = prev[activePeerId];
      if (!target || target.unread === 0) return prev;
      return {
        ...prev,
        [activePeerId]: { ...target, unread: 0 },
      };
    });

    const lang = preferredLanguage;
    if (!lang) return;
    const thread = threadsRef.current[activePeerId];
    if (!thread) return;
    for (const msg of thread.messages) {
      if (
        msg.kind !== 'image' &&
        msg.translatedLang !== lang &&
        !msg.translating &&
        !msg.translationFailed
      ) {
        void runMessageTranslation(activePeerId, msg.id, msg.rawText || msg.text, lang);
      }
    }
  }, [activePeerId, preferredLanguage, runMessageTranslation]);

  const setTypingIndicator = useCallback((peerId: string, active: boolean) => {
    const existingTimer = typingTimersRef.current.get(peerId);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      typingTimersRef.current.delete(peerId);
    }
    setTypingPeers((prev) => (Boolean(prev[peerId]) === active ? prev : { ...prev, [peerId]: active }));
    if (active) {
      const timer = window.setTimeout(() => {
        setTypingPeers((prev) => (prev[peerId] ? { ...prev, [peerId]: false } : prev));
        typingTimersRef.current.delete(peerId);
      }, 3500);
      typingTimersRef.current.set(peerId, timer);
    }
  }, []);

  const handlePacket = useCallback(
    (peerId: string, conn: DataConnection, raw: unknown) => {
      if (!raw || typeof raw !== 'object' || !('type' in raw)) return;
      const packet = raw as WirePacket;

      switch (packet.type) {
        case 'hello': {
          const cleanName = typeof packet.name === 'string' ? packet.name.trim().slice(0, 28) : '';
          const peerUsername =
            typeof packet.username === 'string'
              ? packet.username.trim().toLowerCase()
              : peerIdToUsername(peerId) || undefined;
          const peerLang = typeof packet.lang === 'string' ? packet.lang : undefined;
          ensureThread(peerId, cleanName || undefined, peerLang, peerUsername);
          if (peerUsername) {
            onMergeUsersRef.current([
              {
                username: peerUsername,
                displayName: cleanName || peerUsername,
                peerId,
                online: true,
                lastSeen: Date.now(),
                lang: peerLang,
              },
            ]);
          }
          break;
        }
        case 'directory-sync': {
          if (Array.isArray(packet.users)) {
            onMergeUsersRef.current(packet.users);
          }
          break;
        }
        case 'msg': {
          if (typeof packet.id !== 'string' || typeof packet.text !== 'string') return;
          const cleanName = typeof packet.name === 'string' ? packet.name.trim().slice(0, 28) : '';
          const peerUsername =
            typeof packet.username === 'string'
              ? packet.username.trim().toLowerCase()
              : peerIdToUsername(peerId) || undefined;
          const peerLang = getLanguageByCode(typeof packet.lang === 'string' ? packet.lang : undefined)?.code;
          const ts = typeof packet.ts === 'number' ? packet.ts : Date.now();
          const isCurrent = activePeerRef.current === peerId;
          const targetLang = preferredLangRef.current;
          const rawIncoming = packet.text;

          setTypingIndicator(peerId, false);
          let inserted = false;
          setThreads((prev) => {
            const existing = prev[peerId] ?? {
              peerId,
              peerName: cleanName || defaultPeerLabel(peerId),
              peerUsername,
              peerLang,
              messages: [],
              updatedAt: ts,
              unread: 0,
            };
            if (existing.messages.some((m) => m.id === packet.id)) {
              return prev;
            }
            inserted = true;
            const nextMsg: ChatMessage = {
              id: packet.id,
              sender: 'peer',
              rawText: rawIncoming,
              text: rawIncoming,
              translating: Boolean(targetLang),
              ts,
            };
            return {
              ...prev,
              [peerId]: {
                ...existing,
                peerName: cleanName || existing.peerName,
                peerUsername: peerUsername || existing.peerUsername,
                peerLang: peerLang || existing.peerLang,
                messages: [...existing.messages, nextMsg],
                updatedAt: ts,
                unread: isCurrent ? 0 : existing.unread + 1,
              },
            };
          });

          if (targetLang && (inserted || !threadsRef.current[peerId]?.messages.some((m) => m.id === packet.id))) {
            void runMessageTranslation(peerId, packet.id, rawIncoming, targetLang);
          }

          if (conn.open) {
            const ack: WirePacket = { type: 'ack', id: packet.id };
            conn.send(ack);
          }

          if (!isCurrent) {
            onIncomingNoticeRef.current(peerId, cleanName || defaultPeerLabel(peerId));
          }
          break;
        }
        case 'img-start': {
          if (typeof packet.id !== 'string' || typeof packet.totalChunks !== 'number') return;
          const cleanName = typeof packet.name === 'string' ? packet.name.trim().slice(0, 28) : '';
          const peerUsername =
            typeof packet.username === 'string'
              ? packet.username.trim().toLowerCase()
              : peerIdToUsername(peerId) || undefined;
          const peerLang = getLanguageByCode(typeof packet.lang === 'string' ? packet.lang : undefined)?.code;
          const ts = typeof packet.ts === 'number' ? packet.ts : Date.now();
          const isCurrent = activePeerRef.current === peerId;
          const totalChunks = Math.max(1, Math.min(packet.totalChunks, 4000));
          const key = `${peerId}:${packet.id}`;

          incomingMediaRef.current.set(key, {
            peerId,
            meta: packet,
            chunks: new Array<string>(totalChunks),
            received: 0,
          });

          setTypingIndicator(peerId, false);
          setThreads((prev) => {
            const existing = prev[peerId] ?? {
              peerId,
              peerName: cleanName || defaultPeerLabel(peerId),
              peerUsername,
              peerLang,
              messages: [],
              updatedAt: ts,
              unread: 0,
            };
            if (existing.messages.some((m) => m.id === packet.id)) {
              return prev;
            }
            const nextMsg: ChatMessage = {
              id: packet.id,
              sender: 'peer',
              kind: 'image',
              rawText: 'Photo',
              text: 'Photo',
              imageThumb: packet.thumb || undefined,
              imageUrl: packet.thumb || undefined,
              imageName: packet.fileName,
              imageMime: packet.mime,
              imageWidth: packet.width,
              imageHeight: packet.height,
              imageBytes: packet.totalBytes,
              transferring: true,
              ts,
            };
            return {
              ...prev,
              [peerId]: {
                ...existing,
                peerName: cleanName || existing.peerName,
                peerUsername: peerUsername || existing.peerUsername,
                peerLang: peerLang || existing.peerLang,
                messages: [...existing.messages, nextMsg],
                updatedAt: ts,
                unread: isCurrent ? 0 : existing.unread + 1,
              },
            };
          });

          if (!isCurrent) {
            onIncomingNoticeRef.current(peerId, cleanName || defaultPeerLabel(peerId));
          }
          break;
        }
        case 'img-chunk': {
          if (typeof packet.id !== 'string' || typeof packet.index !== 'number' || typeof packet.data !== 'string') {
            return;
          }
          const buf = incomingMediaRef.current.get(`${peerId}:${packet.id}`);
          if (!buf) return;
          if (packet.index >= 0 && packet.index < buf.chunks.length) {
            if (buf.chunks[packet.index] === undefined) buf.received += 1;
            buf.chunks[packet.index] = packet.data;
          }
          break;
        }
        case 'img-end': {
          if (typeof packet.id !== 'string') return;
          const key = `${peerId}:${packet.id}`;
          const buf = incomingMediaRef.current.get(key);
          incomingMediaRef.current.delete(key);
          if (!buf) return;

          try {
            if (buf.received < buf.meta.totalChunks) {
              throw new Error('Incomplete image chunks');
            }
            const base64 = buf.chunks.join('');
            const blob = base64ToBlob(base64, buf.meta.mime || 'image/jpeg');
            const objectUrl = registerRuntimeMedia(buf.meta.id, blob, buf.meta.fileName);

            if (canPersistRef.current) {
              void persistMediaRecord({
                id: buf.meta.id,
                peerId,
                ownerUsername: currentUserRef.current?.username,
                blob,
                fileName: buf.meta.fileName,
                mime: buf.meta.mime || blob.type || 'image/jpeg',
                ts: buf.meta.ts,
              });
            }

            const autoSaved = autoSaveRef.current
              ? enqueueAutoGallerySave(blob, buf.meta.fileName)
              : false;

            setThreads((prev) => {
              const existing = prev[peerId];
              if (!existing) return prev;
              return {
                ...prev,
                [peerId]: {
                  ...existing,
                  messages: existing.messages.map((m) =>
                    m.id === buf.meta.id
                      ? {
                          ...m,
                          imageUrl: objectUrl,
                          imageBytes: blob.size,
                          transferring: false,
                          transferFailed: false,
                          savedToDevice: autoSaved || m.savedToDevice,
                        }
                      : m
                  ),
                },
              };
            });

            if (conn.open) {
              const ack: WirePacket = { type: 'ack', id: buf.meta.id };
              conn.send(ack);
            }
          } catch {
            setThreads((prev) => {
              const existing = prev[peerId];
              if (!existing) return prev;
              return {
                ...prev,
                [peerId]: {
                  ...existing,
                  messages: existing.messages.map((m) =>
                    m.id === buf.meta.id ? { ...m, transferring: false, transferFailed: true } : m
                  ),
                },
              };
            });
          }
          break;
        }
        case 'ack': {
          if (typeof packet.id !== 'string') return;
          void removeOutboxItemById(packet.id);
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing) return prev;
            let changed = false;
            const nextMsgs = existing.messages.map((m) => {
              if (m.id === packet.id && m.status !== 'delivered') {
                changed = true;
                return { ...m, status: 'delivered' as const };
              }
              return m;
            });
            if (!changed) return prev;
            return { ...prev, [peerId]: { ...existing, messages: nextMsgs } };
          });
          break;
        }
        case 'delete': {
          if (typeof packet.id !== 'string') return;
          revokeRuntimeMedia(packet.id);
          if (canPersistRef.current) {
            void deletePersistedMediaById(packet.id);
          }
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing) return prev;
            const filtered = existing.messages.filter((m) => m.id !== packet.id);
            if (filtered.length === existing.messages.length) return prev;
            return { ...prev, [peerId]: { ...existing, messages: filtered } };
          });
          break;
        }
        case 'clear': {
          const existingThread = threadsRef.current[peerId];
          if (existingThread) {
            for (const m of existingThread.messages) {
              if (m.kind === 'image') revokeRuntimeMedia(m.id);
            }
          }
          if (canPersistRef.current) {
            void deletePersistedMediaByPeer(peerId);
          }
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing || existing.messages.length === 0) return prev;
            return { ...prev, [peerId]: { ...existing, messages: [], unread: 0 } };
          });
          break;
        }
        case 'typing': {
          setTypingIndicator(peerId, Boolean(packet.active));
          break;
        }
      }
    },
    [ensureThread, runMessageTranslation, setTypingIndicator]
  );

  const waitForChannelDrain = useCallback(async (conn: DataConnection): Promise<boolean> => {
    const dc = (conn as unknown as { dataChannel?: RTCDataChannel }).dataChannel;
    if (!dc) return conn.open;
    let spins = 0;
    const isCongested = () => {
      const peerBuf = (conn as unknown as { bufferSize?: number }).bufferSize ?? 0;
      return dc.bufferedAmount > 128 * 1024 || peerBuf > 8;
    };
    while (conn.open && dc.readyState === 'open' && isCongested() && spins < 800) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 16);
        try {
          dc.bufferedAmountLowThreshold = 64 * 1024;
          const onLow = () => {
            window.clearTimeout(timer);
            dc.removeEventListener('bufferedamountlow', onLow);
            resolve();
          };
          dc.addEventListener('bufferedamountlow', onLow, { once: true });
        } catch {
          // Fallback to timeout only
        }
      });
      spins += 1;
    }
    return conn.open && dc.readyState === 'open';
  }, []);

  const dispatchImagePayload = useCallback(
    async (
      peerId: string,
      conn: DataConnection,
      item: {
        id: string;
        ts: number;
        fileName: string;
        mime: string;
        width: number;
        height: number;
        thumb: string;
        blob: Blob;
      }
    ) => {
      if (!conn.open) {
        const queued = pendingImageQueueRef.current.get(peerId) ?? [];
        queued.push(item);
        pendingImageQueueRef.current.set(peerId, queued);
        return;
      }

      try {
        const base64 = await blobToBase64(item.blob);
        const chunks = sliceIntoChunks(base64, IMAGE_CHUNK_CHARS);

        if (!(await waitForChannelDrain(conn))) {
          const queued = pendingImageQueueRef.current.get(peerId) ?? [];
          queued.push(item);
          pendingImageQueueRef.current.set(peerId, queued);
          return;
        }

        const startPacket: WirePacket = {
          type: 'img-start',
          id: item.id,
          ts: item.ts,
          name: displayNameRef.current.trim() || undefined,
          username: currentUserRef.current?.username,
          lang: preferredLangRef.current || undefined,
          fileName: item.fileName,
          mime: item.mime,
          width: item.width,
          height: item.height,
          totalBytes: item.blob.size,
          totalChunks: chunks.length,
          thumb: item.thumb || undefined,
        };
        conn.send(startPacket);

        for (let i = 0; i < chunks.length; i++) {
          if (!(await waitForChannelDrain(conn))) {
            const queued = pendingImageQueueRef.current.get(peerId) ?? [];
            queued.push(item);
            pendingImageQueueRef.current.set(peerId, queued);
            return;
          }
          const chunkPkt: WirePacket = {
            type: 'img-chunk',
            id: item.id,
            index: i,
            data: chunks[i],
          };
          conn.send(chunkPkt);
          if (i % 12 === 11) {
            await new Promise<void>((r) => window.setTimeout(r, 0));
          }
        }

        if (!conn.open) {
          const queued = pendingImageQueueRef.current.get(peerId) ?? [];
          queued.push(item);
          pendingImageQueueRef.current.set(peerId, queued);
          return;
        }
        const endPacket: WirePacket = { type: 'img-end', id: item.id };
        conn.send(endPacket);

        setThreads((prev) => {
          const existing = prev[peerId];
          if (!existing) return prev;
          return {
            ...prev,
            [peerId]: {
              ...existing,
              messages: existing.messages.map((m) =>
                m.id === item.id
                  ? {
                      ...m,
                      transferring: false,
                      status: m.status === 'sending' ? 'sent' : m.status,
                    }
                  : m
              ),
            },
          };
        });
      } catch {
        setThreads((prev) => {
          const existing = prev[peerId];
          if (!existing) return prev;
          return {
            ...prev,
            [peerId]: {
              ...existing,
              messages: existing.messages.map((m) =>
                m.id === item.id ? { ...m, transferring: false, transferFailed: true } : m
              ),
            },
          };
        });
      }
    },
    [waitForChannelDrain]
  );

  const enqueueImageTransfer = useCallback(
    (
      peerId: string,
      item: {
        id: string;
        ts: number;
        fileName: string;
        mime: string;
        width: number;
        height: number;
        thumb: string;
        blob: Blob;
      }
    ) => {
      const prevChain = imageSendChainRef.current.get(peerId) ?? Promise.resolve();
      const nextChain = prevChain
        .catch(() => {})
        .then(async () => {
          const conn = connsRef.current.get(peerId);
          if (!conn || !conn.open) {
            const queued = pendingImageQueueRef.current.get(peerId) ?? [];
            queued.push(item);
            pendingImageQueueRef.current.set(peerId, queued);
            return;
          }
          await dispatchImagePayload(peerId, conn, item);
        });
      imageSendChainRef.current.set(peerId, nextChain);
    },
    [dispatchImagePayload]
  );

  const flushQueue = useCallback(
    (peerId: string, conn: DataConnection) => {
      const queued = pendingQueueRef.current.get(peerId);
      if (queued && queued.length > 0 && conn.open) {
        pendingQueueRef.current.delete(peerId);
        const sentIds = new Set<string>();
        for (const pkt of queued) {
          conn.send(pkt);
          if (pkt.type === 'msg') sentIds.add(pkt.id);
        }
        if (sentIds.size > 0) {
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing) return prev;
            return {
              ...prev,
              [peerId]: {
                ...existing,
                messages: existing.messages.map((m) =>
                  sentIds.has(m.id) && m.status === 'sending' ? { ...m, status: 'sent' } : m
                ),
              },
            };
          });
        }
      }

      const queuedImages = pendingImageQueueRef.current.get(peerId);
      if (queuedImages && queuedImages.length > 0 && conn.open) {
        pendingImageQueueRef.current.delete(peerId);
        for (const imgItem of queuedImages) {
          enqueueImageTransfer(peerId, imgItem);
        }
      }
    },
    [enqueueImageTransfer]
  );

  const attachConnection = useCallback(
    (conn: DataConnection, isIncoming: boolean) => {
      const peerId = conn.peer;
      const meta = (conn.metadata && typeof conn.metadata === 'object'
        ? conn.metadata
        : {}) as { name?: string };
      const remoteName = typeof meta.name === 'string' ? meta.name.trim().slice(0, 28) : undefined;

      const previous = connsRef.current.get(peerId);
      if (previous && previous !== conn) {
        if (previous.open && !conn.open) {
          // Keep the already-open channel if a duplicate arrives.
          conn.close();
          return;
        }
        previous.removeAllListeners();
        previous.close();
      }

      connsRef.current.set(peerId, conn);
      ensureThread(peerId, remoteName);
      setErrorHints((prev) => {
        if (!prev[peerId]) return prev;
        const copy = { ...prev };
        delete copy[peerId];
        return copy;
      });
      setConnState(peerId, conn.open ? 'connected' : 'connecting');

      const onOpen = () => {
        if (connsRef.current.get(peerId) !== conn) return;
        setConnState(peerId, 'connected');
        const hello: WirePacket = {
          type: 'hello',
          name: displayNameRef.current.trim(),
          username: currentUserRef.current?.username,
          lang: preferredLangRef.current || undefined,
        };
        conn.send(hello);
        const snapshot = getDirectorySnapshotRef.current();
        if (snapshot.length > 0) {
          const syncPkt: WirePacket = {
            type: 'directory-sync',
            users: snapshot.slice(0, 200),
          };
          conn.send(syncPkt);
        }
        flushQueue(peerId, conn);
      };

      if (conn.open) {
        onOpen();
      } else {
        conn.on('open', onOpen);
      }

      conn.on('data', (data) => {
        handlePacket(peerId, conn, data);
      });

      const failIncompleteIncoming = () => {
        const failedIds = new Set<string>();
        incomingMediaRef.current.forEach((val, key) => {
          if (val.peerId === peerId) {
            failedIds.add(val.meta.id);
            incomingMediaRef.current.delete(key);
          }
        });
        if (failedIds.size > 0) {
          setThreads((prev) => {
            const existing = prev[peerId];
            if (!existing) return prev;
            return {
              ...prev,
              [peerId]: {
                ...existing,
                messages: existing.messages.map((m) =>
                  failedIds.has(m.id) ? { ...m, transferring: false, transferFailed: true } : m
                ),
              },
            };
          });
        }
      };

      conn.on('close', () => {
        if (connsRef.current.get(peerId) !== conn) return;
        connsRef.current.delete(peerId);
        failIncompleteIncoming();
        setTypingIndicator(peerId, false);
        setConnState(peerId, 'disconnected');
      });

      conn.on('error', () => {
        if (connsRef.current.get(peerId) !== conn) return;
        connsRef.current.delete(peerId);
        failIncompleteIncoming();
        setTypingIndicator(peerId, false);
        setConnState(peerId, 'error');
        setErrorHints((prev) => ({
          ...prev,
          [peerId]: 'Could not reach this device. Make sure BlinkQR is open on their screen.',
        }));
      });

      if (isIncoming) {
        if (!activePeerRef.current) {
          onAutoOpenRef.current(peerId);
        } else if (activePeerRef.current !== peerId) {
          onIncomingNoticeRef.current(peerId, remoteName || defaultPeerLabel(peerId));
        }
      }
    },
    [ensureThread, flushQueue, handlePacket, setConnState, setTypingIndicator]
  );

  const connectToPeer = useCallback(
    (peerId: string, preferredName?: string, peerUsername?: string) => {
      if (!peerId || peerId === ownPeerId) return;
      ensureThread(peerId, preferredName, undefined, peerUsername);
      setErrorHints((prev) => {
        if (!prev[peerId]) return prev;
        const copy = { ...prev };
        delete copy[peerId];
        return copy;
      });

      const existing = connsRef.current.get(peerId);
      if (existing && existing.open) {
        setConnState(peerId, 'connected');
        return;
      }

      const peer = peerRef.current;
      if (!peer || peer.destroyed || !peer.open) {
        pendingDialRef.current = peerId;
        setConnState(peerId, 'connecting');
        if (peer && !peer.destroyed && peer.disconnected && navigator.onLine) {
          try {
            peer.reconnect();
          } catch {
            // Handled by peer lifecycle effect
          }
        }
        return;
      }

      try {
        pendingDialRef.current = null;
        setConnState(peerId, 'connecting');
        const conn = peer.connect(peerId, {
          reliable: true,
          serialization: 'json',
          metadata: { name: displayNameRef.current.trim() },
        });
        attachConnection(conn, false);
      } catch {
        setConnState(peerId, 'error');
        setErrorHints((prev) => ({
          ...prev,
          [peerId]: 'Connection failed to start. Tap retry to try again.',
        }));
      }
    },
    [attachConnection, ensureThread, ownPeerId, setConnState]
  );

  // Initialize PeerJS instance whenever ownPeerId changes.
  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;

    setNodeStatus(navigator.onLine ? 'initializing' : 'offline');

    const peer = new Peer(ownPeerId, {
      config: { iceServers: ICE_SERVERS },
      pingInterval: 5000,
    });
    peerRef.current = peer;

    peer.on('open', () => {
      if (disposed) return;
      setNodeStatus('ready');
      const queuedPeer = pendingDialRef.current;
      if (queuedPeer && queuedPeer !== ownPeerId) {
        pendingDialRef.current = null;
        const conn = peer.connect(queuedPeer, {
          reliable: true,
          serialization: 'json',
          metadata: { name: displayNameRef.current.trim() },
        });
        attachConnection(conn, false);
      }
    });

    peer.on('connection', (conn) => {
      if (disposed) {
        conn.close();
        return;
      }
      attachConnection(conn, true);
    });

    peer.on('disconnected', () => {
      if (disposed) return;
      setNodeStatus(navigator.onLine ? 'initializing' : 'offline');
      if (navigator.onLine && !peer.destroyed) {
        reconnectTimer = window.setTimeout(() => {
          if (!disposed && !peer.destroyed && peer.disconnected) {
            try {
              peer.reconnect();
            } catch {
              setNodeStatus('error');
            }
          }
        }, 2500);
      }
    });

    peer.on('error', (err) => {
      if (disposed) return;
      if (err.type === 'peer-unavailable') {
        const match = err.message?.match(/peer\s+([a-zA-Z0-9_-]+)/i);
        const targetId = match?.[1] || activePeerRef.current;
        if (targetId) {
          const existing = connsRef.current.get(targetId);
          if (existing && !existing.open) {
            existing.removeAllListeners();
            existing.close();
            connsRef.current.delete(targetId);
          }
          setConnState(targetId, 'disconnected');
          setErrorHints((prev) => ({
            ...prev,
            [targetId]: 'This person is currently offline. Ask them to open BlinkQR and tap retry.',
          }));
        }
        return;
      }
      if (err.type === 'unavailable-id') {
        if (currentUserRef.current) {
          // Deterministic username peerId already occupied on signaling; retry softly later
          setNodeStatus('error');
          return;
        }
        // Another tab holds this exact ID; assign a fresh one so signaling works cleanly.
        const fresh = generatePeerId(isGuestSession);
        if (!isGuestSession) saveOwnPeerId(fresh);
        setGuestPeerId(fresh);
        return;
      }
      if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        setNodeStatus(navigator.onLine ? 'error' : 'offline');
      }
    });

    const handleOnline = () => {
      if (!disposed && !peer.destroyed && peer.disconnected) {
        setNodeStatus('initializing');
        try {
          peer.reconnect();
        } catch {
          setNodeStatus('error');
        }
      }
    };

    const handlePageHide = () => {
      connsRef.current.forEach((c) => {
        try {
          c.close();
        } catch {
          // Ignore close errors on unload
        }
      });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pagehide', handlePageHide);
      connsRef.current.forEach((c) => {
        c.removeAllListeners();
        c.close();
      });
      connsRef.current.clear();
      typingTimersRef.current.forEach((t) => window.clearTimeout(t));
      typingTimersRef.current.clear();
      peer.removeAllListeners();
      peer.destroy();
      peerRef.current = null;
    };
  }, [ownPeerId, peerEpoch, isGuestSession, attachConnection, setConnState]);

  const sendMessage = useCallback(
    (peerId: string, rawInput: string) => {
      const rawText = rawInput.trim();
      const targetLang = preferredLangRef.current || 'en';
      if (!rawText) return;

      const id = generateMessageId();
      const ts = Date.now();
      const conn = connsRef.current.get(peerId);
      const isOpen = Boolean(conn && conn.open);

      const newMsg: ChatMessage = {
        id,
        sender: 'me',
        rawText,
        text: rawText,
        translating: true,
        ts,
        status: isOpen ? 'sent' : 'sending',
      };

      setThreads((prev) => {
        const existing = prev[peerId] ?? {
          peerId,
          peerName: defaultPeerLabel(peerId),
          peerUsername: peerIdToUsername(peerId) || undefined,
          messages: [],
          updatedAt: ts,
          unread: 0,
        };
        return {
          ...prev,
          [peerId]: {
            ...existing,
            messages: [...existing.messages, newMsg],
            updatedAt: ts,
          },
        };
      });

      void runMessageTranslation(peerId, id, rawText, targetLang);

      const packet: WirePacket = {
        type: 'msg',
        id,
        text: rawText,
        ts,
        name: displayNameRef.current.trim() || undefined,
        username: currentUserRef.current?.username,
        lang: targetLang,
      };

      if (conn && conn.open) {
        conn.send(packet);
      } else {
        const list = pendingQueueRef.current.get(peerId) ?? [];
        list.push(packet);
        pendingQueueRef.current.set(peerId, list);

        // Queue into independent recipient mailbox so delivery works even if recipient is offline
        // and even if the sender later deletes their own account before recipient comes online.
        const targetUsername =
          threadsRef.current[peerId]?.peerUsername || peerIdToUsername(peerId);
        const senderUser = currentUserRef.current;
        if (targetUsername && senderUser) {
          void enqueueMailboxItem({
            id,
            toUsername: targetUsername,
            toPeerId: peerId,
            fromUsername: senderUser.username,
            fromDisplayName: senderUser.displayName,
            fromPeerId: ownPeerId,
            fromLang: targetLang,
            kind: 'text',
            text: rawText,
            ts,
            delivered: false,
          }).then(() => {
            postSyncBusEvent({
              type: 'mailbox-updated',
              toUsername: targetUsername,
              fromUsername: senderUser.username,
              ts,
            });
          });
        }
        connectToPeer(peerId);
      }
    },
    [connectToPeer, ownPeerId, runMessageTranslation]
  );

  const setPreferredLanguage = useCallback(
    (langCode: string) => {
      const valid = getLanguageByCode(langCode)?.code;
      if (!valid) return;
      preferredLangRef.current = valid;
      setPreferredLanguageState(valid);
      savePreferredLanguage(valid, canPersistRef.current);

      const hello: WirePacket = {
        type: 'hello',
        name: displayNameRef.current.trim(),
        username: currentUserRef.current?.username,
        lang: valid,
      };
      connsRef.current.forEach((conn) => {
        if (conn.open) conn.send(hello);
      });

      const currentPeer = activePeerRef.current;
      if (currentPeer) {
        const thread = threadsRef.current[currentPeer];
        if (thread) {
          for (const msg of thread.messages) {
            if (msg.kind !== 'image' && msg.translatedLang !== valid) {
              void runMessageTranslation(currentPeer, msg.id, msg.rawText || msg.text, valid);
            }
          }
        }
      }
    },
    [runMessageTranslation]
  );

  const sendImages = useCallback(
    async (peerId: string, files: File[]) => {
      if (files.length === 0) return;

      const imageFiles = files.filter(
        (f) =>
          f.type.startsWith('image/') ||
          /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(f.name)
      );
      if (imageFiles.length === 0) return;

      const conn = connsRef.current.get(peerId);
      const isOpen = Boolean(conn && conn.open);
      if (!isOpen) {
        connectToPeer(peerId);
      }

      // Parallelize decoding/compression (2 workers) while committing in original selection order.
      const preparedSlots = new Array<Awaited<ReturnType<typeof prepareImageForSend>> | null>(
        imageFiles.length
      ).fill(null);
      const failedSlots = new Array<boolean>(imageFiles.length).fill(false);
      let nextCommit = 0;
      let cursor = 0;
      const baseTs = Date.now();

      const flushOrderedCommits = () => {
        while (nextCommit < imageFiles.length) {
          if (failedSlots[nextCommit]) {
            nextCommit += 1;
            continue;
          }
          const prep = preparedSlots[nextCommit];
          if (!prep) break;

          const id = generateMessageId();
          const ts = baseTs + nextCommit;
          const runtimeUrl = registerRuntimeMedia(id, prep.blob, prep.fileName);

          if (canPersistRef.current) {
            void persistMediaRecord({
              id,
              peerId,
              ownerUsername: currentUserRef.current?.username,
              blob: prep.blob,
              fileName: prep.fileName,
              mime: prep.mime,
              ts,
            });
          }

          const activeConn = connsRef.current.get(peerId);
          const openNow = Boolean(activeConn && activeConn.open);
          const newMsg: ChatMessage = {
            id,
            sender: 'me',
            kind: 'image',
            rawText: 'Photo',
            text: 'Photo',
            imageUrl: runtimeUrl,
            imageThumb: prep.thumbDataUrl || undefined,
            imageName: prep.fileName,
            imageMime: prep.mime,
            imageWidth: prep.width,
            imageHeight: prep.height,
            imageBytes: prep.blob.size,
            transferring: openNow,
            ts,
            status: openNow ? 'sent' : 'sending',
          };

          setThreads((prev) => {
            const existing = prev[peerId] ?? {
              peerId,
              peerName: defaultPeerLabel(peerId),
              peerUsername: peerIdToUsername(peerId) || undefined,
              messages: [],
              updatedAt: ts,
              unread: 0,
            };
            return {
              ...prev,
              [peerId]: {
                ...existing,
                messages: [...existing.messages, newMsg],
                updatedAt: ts,
              },
            };
          });

          if (!openNow) {
            const targetUsername =
              threadsRef.current[peerId]?.peerUsername || peerIdToUsername(peerId);
            const senderUser = currentUserRef.current;
            if (targetUsername && senderUser) {
              void enqueueMailboxItem({
                id,
                toUsername: targetUsername,
                toPeerId: peerId,
                fromUsername: senderUser.username,
                fromDisplayName: senderUser.displayName,
                fromPeerId: ownPeerId,
                fromLang: preferredLangRef.current || undefined,
                kind: 'image',
                text: 'Photo',
                fileName: prep.fileName,
                mime: prep.mime,
                width: prep.width,
                height: prep.height,
                thumb: prep.thumbDataUrl,
                blob: prep.blob,
                bytes: prep.blob.size,
                ts,
                delivered: false,
              }).then(() => {
                postSyncBusEvent({
                  type: 'mailbox-updated',
                  toUsername: targetUsername,
                  fromUsername: senderUser.username,
                  ts,
                });
              });
            }
          }

          enqueueImageTransfer(peerId, {
            id,
            ts,
            fileName: prep.fileName,
            mime: prep.mime,
            width: prep.width,
            height: prep.height,
            thumb: prep.thumbDataUrl,
            blob: prep.blob,
          });

          nextCommit += 1;
        }
      };

      const runWorker = async () => {
        while (cursor < imageFiles.length) {
          const idx = cursor;
          cursor += 1;
          try {
            preparedSlots[idx] = await prepareImageForSend(imageFiles[idx]);
          } catch {
            failedSlots[idx] = true;
          }
          flushOrderedCommits();
        }
      };

      const workers = Math.min(2, imageFiles.length);
      await Promise.all(Array.from({ length: workers }, () => runWorker()));
    },
    [connectToPeer, enqueueImageTransfer, ownPeerId]
  );

  const saveImageMessage = useCallback(async (peerId: string, messageId: string) => {
    const msg = threadsRef.current[peerId]?.messages.find((m) => m.id === messageId);
    if (!msg || msg.kind !== 'image') return false;

    let blob = getRuntimeMedia(messageId)?.blob;
    if (!blob && msg.imageUrl) {
      try {
        const res = await fetch(msg.imageUrl);
        blob = await res.blob();
      } catch {
        return false;
      }
    }
    if (!blob) return false;

    const ok = await saveImageToGallery(blob, msg.imageName || `blinkqr-${msg.ts}.jpg`);
    if (ok) {
      setThreads((prev) => {
        const existing = prev[peerId];
        if (!existing) return prev;
        return {
          ...prev,
          [peerId]: {
            ...existing,
            messages: existing.messages.map((m) =>
              m.id === messageId ? { ...m, savedToDevice: true } : m
            ),
          },
        };
      });
    }
    return ok;
  }, []);

  const setAutoSaveImages = useCallback((enabled: boolean) => {
    autoSaveRef.current = enabled;
    setAutoSaveImagesState(enabled);
    saveAutoSavePreference(enabled);
  }, []);

  const retryTranslateMessage = useCallback(
    (peerId: string, messageId: string) => {
      const lang = preferredLangRef.current;
      if (!lang) return;
      const msg = threadsRef.current[peerId]?.messages.find((m) => m.id === messageId);
      if (!msg) return;
      void runMessageTranslation(peerId, msg.id, msg.rawText || msg.text, lang);
    },
    [runMessageTranslation]
  );

  const sendTyping = useCallback((peerId: string, active: boolean) => {
    const conn = connsRef.current.get(peerId);
    if (conn && conn.open) {
      const packet: WirePacket = { type: 'typing', active };
      conn.send(packet);
    }
  }, []);

  const deleteMessage = useCallback((peerId: string, messageId: string, forEveryone: boolean) => {
    revokeRuntimeMedia(messageId);
    if (canPersistRef.current) {
      void deletePersistedMediaById(messageId);
    }
    setThreads((prev) => {
      const existing = prev[peerId];
      if (!existing) return prev;
      return {
        ...prev,
        [peerId]: {
          ...existing,
          messages: existing.messages.filter((m) => m.id !== messageId),
        },
      };
    });

    if (forEveryone) {
      const conn = connsRef.current.get(peerId);
      if (conn && conn.open) {
        const packet: WirePacket = { type: 'delete', id: messageId };
        conn.send(packet);
      }
    }
  }, []);

  const clearMessages = useCallback((peerId: string, forBoth: boolean) => {
    const existingThread = threadsRef.current[peerId];
    if (existingThread) {
      for (const m of existingThread.messages) {
        if (m.kind === 'image') revokeRuntimeMedia(m.id);
      }
    }
    if (canPersistRef.current) {
      void deletePersistedMediaByPeer(peerId);
    }
    setThreads((prev) => {
      const existing = prev[peerId];
      if (!existing) return prev;
      return {
        ...prev,
        [peerId]: {
          ...existing,
          messages: [],
          unread: 0,
        },
      };
    });
    pendingQueueRef.current.delete(peerId);
    pendingImageQueueRef.current.delete(peerId);

    if (forBoth) {
      const conn = connsRef.current.get(peerId);
      if (conn && conn.open) {
        const packet: WirePacket = { type: 'clear' };
        conn.send(packet);
      }
    }
  }, []);

  const deleteThread = useCallback((peerId: string) => {
    const existingThread = threadsRef.current[peerId];
    if (existingThread) {
      for (const m of existingThread.messages) {
        if (m.kind === 'image') revokeRuntimeMedia(m.id);
      }
    }
    if (canPersistRef.current) {
      void deletePersistedMediaByPeer(peerId);
    }
    const conn = connsRef.current.get(peerId);
    if (conn) {
      conn.close();
      connsRef.current.delete(peerId);
    }
    pendingQueueRef.current.delete(peerId);
    pendingImageQueueRef.current.delete(peerId);
    setConnectionStates((prev) => {
      const copy = { ...prev };
      delete copy[peerId];
      return copy;
    });
    setTypingPeers((prev) => {
      const copy = { ...prev };
      delete copy[peerId];
      return copy;
    });
    setErrorHints((prev) => {
      const copy = { ...prev };
      delete copy[peerId];
      return copy;
    });
    setThreads((prev) => {
      const copy = { ...prev };
      delete copy[peerId];
      return copy;
    });
  }, []);

  const clearAllThreads = useCallback(() => {
    connsRef.current.forEach((c) => c.close());
    connsRef.current.clear();
    pendingQueueRef.current.clear();
    pendingImageQueueRef.current.clear();
    clearAllRuntimeMedia();
    if (currentUserRef.current) {
      void clearPersistedMediaForOwner(currentUserRef.current.username);
      clearPersistedThreads(currentUserRef.current.username);
    } else if (isInstalledRef.current) {
      void clearAllPersistedMedia();
      clearPersistedThreads(null);
    }
    setConnectionStates({});
    setTypingPeers({});
    setErrorHints({});
    setThreads({});
  }, []);

  const setDisplayName = useCallback(
    (nextName: string) => {
      const trimmed = nextName.slice(0, 28);
      setDisplayNameState(trimmed);
      saveDisplayName(trimmed, isGuestSession && !canPersistRef.current);
      const packet: WirePacket = {
        type: 'hello',
        name: trimmed.trim(),
        username: currentUserRef.current?.username,
        lang: preferredLangRef.current || undefined,
      };
      connsRef.current.forEach((conn) => {
        if (conn.open) conn.send(packet);
      });
    },
    [isGuestSession]
  );

  const regeneratePeerId = useCallback(() => {
    if (currentUserRef.current) return;
    const fresh = generatePeerId(false);
    saveOwnPeerId(fresh);
    setConnectionStates({});
    setErrorHints({});
    setTypingPeers({});
    setGuestPeerId(fresh);
  }, []);

  const retryNode = useCallback(() => {
    const peer = peerRef.current;
    if (peer && !peer.destroyed && peer.disconnected) {
      setNodeStatus('initializing');
      try {
        peer.reconnect();
        return;
      } catch {
        // Fall through to full recreate
      }
    }
    setNodeStatus('initializing');
    setPeerEpoch((n) => n + 1);
  }, []);

  return {
    ownPeerId,
    displayName,
    setDisplayName,
    preferredLanguage,
    setPreferredLanguage,
    retryTranslateMessage,
    nodeStatus,
    threads,
    connectionStates,
    typingPeers,
    errorHints,
    connectToPeer,
    sendMessage,
    sendImages,
    saveImageMessage,
    autoSaveImages,
    setAutoSaveImages,
    sendTyping,
    deleteMessage,
    clearMessages,
    deleteThread,
    clearAllThreads,
    regeneratePeerId,
    retryNode,
  };
}
