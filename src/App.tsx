import {
  Download,
  Globe,
  MessageSquare,
  Mic,
  QrCode,
  ScanLine,
  Settings,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChatHistoryView } from './components/ChatHistoryView';
import { ChatRoomView } from './components/ChatRoomView';
import { InstallGuideModal } from './components/InstallGuideModal';
import { MyQRView } from './components/MyQRView';
import { OnlineUsersView } from './components/OnlineUsersView';
import { ProfileModal } from './components/ProfileModal';
import { QRScannerView } from './components/QRScannerView';
import { SettingsModal } from './components/SettingsModal';
import { SplitVoiceView } from './components/SplitVoiceView';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { usePeerChat } from './hooks/usePeerChat';
import { detectStandaloneMode, usePWAInstall } from './hooks/usePWAInstall';
import { useUserProfile } from './hooks/useUserProfile';
import type {
  AppearanceSettings,
  AppTab,
  BgPresetId,
  FontPresetId,
  ImagePrivacySettings,
  ParsedPeerTarget,
  ThemeMode,
} from './types';
import {
  clearUrlTarget,
  defaultPeerLabel,
  getAvatarGradient,
  getInitials,
  readInitialUrlTarget,
} from './utils/chatStorage';
import {
  applyAppearanceToDocument,
  loadAppearanceSettings,
  saveAppearanceSettings,
} from './utils/themeSettings';
import {
  loadImagePrivacySettings,
  saveImagePrivacySettings,
} from './utils/mediaPrivacy';
import {
  ensureWebPushSubscription,
  isNotificationsActive,
  isPeerNotificationAllowed,
  setPeerNotificationAllowed,
  toggleSystemNotifications,
} from './utils/notifications';
import { peerIdToUsername } from './utils/userDirectory';

export default function App() {
  const initialTargetRef = useRef<ParsedPeerTarget | null | undefined>(undefined);
  if (initialTargetRef.current === undefined) {
    initialTargetRef.current = readInitialUrlTarget();
  }
  const initialTarget = initialTargetRef.current;

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();

  const [appearance, setAppearance] = useState<AppearanceSettings>(() =>
    loadAppearanceSettings()
  );
  const [imagePrivacy, setImagePrivacy] = useState<ImagePrivacySettings>(() =>
    loadImagePrivacySettings()
  );

  useEffect(() => {
    applyAppearanceToDocument(appearance);
    saveAppearanceSettings(appearance);
  }, [appearance]);

  useEffect(() => {
    saveImagePrivacySettings(imagePrivacy);
  }, [imagePrivacy]);

  const handleChangeTheme = useCallback((theme: ThemeMode) => {
    setAppearance((prev) => ({ ...prev, theme }));
  }, []);

  const handleChangeBgPreset = useCallback((bgPreset: BgPresetId) => {
    setAppearance((prev) => ({ ...prev, bgPreset }));
  }, []);

  const handleChangeFontPreset = useCallback((fontPreset: FontPresetId) => {
    setAppearance((prev) => ({ ...prev, fontPreset }));
  }, []);

  const {
    currentUser,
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
  } = useUserProfile();

  // Guest link mode: arrived by scanning a QR code directly in a regular browser tab without a profile.
  const [guestLocked, setGuestLocked] = useState<boolean>(
    () => Boolean(initialTarget) && !detectStandaloneMode()
  );
  const [guestErased, setGuestErased] = useState(false);
  const [activePeerId, setActivePeerId] = useState<string | null>(() => {
    if (initialTarget?.peerId) return initialTarget.peerId;
    if (typeof window !== 'undefined') {
      const openChatParam = new URLSearchParams(window.location.search).get('openChat');
      if (openChatParam) return openChatParam.trim();
    }
    return null;
  });
  const [activeTab, setActiveTab] = useState<AppTab>('chats');
  const [splitVoiceOpen, setSplitVoiceOpen] = useState(false);
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState<boolean>(
    () => !currentUser && !initialTarget
  );
  const [incomingNotice, setIncomingNotice] = useState<{
    peerId: string;
    peerName: string;
  } | null>(null);
  const [notifAllowVersion, setNotifAllowVersion] = useState(0);

  // Mobile system Back button & gesture history stack management
  const chatInnerBackRef = useRef<(() => boolean) | null>(null);
  const pushedCountRef = useRef(0);
  const ignoreNextPopRef = useRef(0);
  const latestUiStateRef = useRef({
    showInstallGuide,
    showSettingsModal,
    showProfileModal,
    activePeerId,
    guestLocked,
    splitVoiceOpen,
    activeTab,
  });
  latestUiStateRef.current = {
    showInstallGuide,
    showSettingsModal,
    showProfileModal,
    activePeerId,
    guestLocked,
    splitVoiceOpen,
    activeTab,
  };

  const desiredHistoryDepth =
    (activeTab !== 'chats' ? 1 : 0) +
    (splitVoiceOpen ? 1 : 0) +
    (activePeerId && !guestLocked ? 1 : 0) +
    (showProfileModal ? 1 : 0) +
    (showSettingsModal ? 1 : 0) +
    (showInstallGuide ? 1 : 0);

  const prevDesiredDepthRef = useRef(desiredHistoryDepth);
  useEffect(() => {
    const prev = prevDesiredDepthRef.current;
    prevDesiredDepthRef.current = desiredHistoryDepth;
    if (desiredHistoryDepth > prev) {
      const diff = desiredHistoryDepth - prev;
      for (let i = 0; i < diff; i++) {
        pushedCountRef.current += 1;
        window.history.pushState({ blinkqrLayer: pushedCountRef.current }, '');
      }
    } else if (desiredHistoryDepth < prev && pushedCountRef.current > desiredHistoryDepth) {
      // Closed via UI button or swipe gesture -> pop synthetic history entries silently
      const diff = pushedCountRef.current - desiredHistoryDepth;
      pushedCountRef.current = desiredHistoryDepth;
      ignoreNextPopRef.current += diff;
      window.history.go(-diff);
    }
  }, [desiredHistoryDepth]);

  useEffect(() => {
    const onPopState = () => {
      if (ignoreNextPopRef.current > 0) {
        ignoreNextPopRef.current -= 1;
        return;
      }

      const cur = latestUiStateRef.current;
      // First give active ChatRoomView a chance to close an open photo lightbox / language picker / menu.
      if (cur.activePeerId && chatInnerBackRef.current && chatInnerBackRef.current()) {
        // Re-push to keep the chat entry on the stack since we only closed an inner overlay.
        window.history.pushState({ blinkqrLayer: pushedCountRef.current }, '');
        return;
      }

      pushedCountRef.current = Math.max(0, pushedCountRef.current - 1);

      if (cur.showInstallGuide) {
        prevDesiredDepthRef.current = Math.max(0, prevDesiredDepthRef.current - 1);
        setShowInstallGuide(false);
        return;
      }
      if (cur.showSettingsModal) {
        prevDesiredDepthRef.current = Math.max(0, prevDesiredDepthRef.current - 1);
        setShowSettingsModal(false);
        return;
      }
      if (cur.showProfileModal) {
        prevDesiredDepthRef.current = Math.max(0, prevDesiredDepthRef.current - 1);
        setShowProfileModal(false);
        return;
      }
      if (cur.activePeerId && !cur.guestLocked) {
        prevDesiredDepthRef.current = Math.max(0, prevDesiredDepthRef.current - 1);
        setActivePeerId(null);
        return;
      }
      if (cur.splitVoiceOpen) {
        prevDesiredDepthRef.current = Math.max(0, prevDesiredDepthRef.current - 1);
        setSplitVoiceOpen(false);
        return;
      }
      if (cur.activeTab !== 'chats') {
        prevDesiredDepthRef.current = Math.max(0, prevDesiredDepthRef.current - 1);
        setActiveTab('chats');
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Unlock full app experience once installed as a PWA or signed into a profile.
  useEffect(() => {
    if ((isInstalled || currentUser) && guestLocked) {
      setGuestLocked(false);
      clearUrlTarget();
    }
  }, [isInstalled, currentUser, guestLocked]);

  const handleAutoOpenPeer = useCallback(
    (peerId: string) => {
      if (guestLocked) return;
      setSplitVoiceOpen(false);
      setActivePeerId(peerId);
      setIncomingNotice(null);
    },
    [guestLocked]
  );

  const handleIncomingNotice = useCallback(
    (peerId: string, peerName: string) => {
      if (guestLocked) return;
      setIncomingNotice({ peerId, peerName });
    },
    [guestLocked]
  );

  const {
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
    markImageViewed,
    autoSaveImages,
    setAutoSaveImages,
    sendTyping,
    deleteMessage,
    clearMessages,
    deleteThread,
    clearAllThreads,
    regeneratePeerId,
    retryNode,
  } = usePeerChat({
    isInstalled,
    isGuestSession: Boolean(initialTarget) && !detectStandaloneMode() && !currentUser,
    activePeerId,
    currentUser,
    imagePrivacy,
    onMergeUsers: mergeDiscoveredUsers,
    getDirectorySnapshot,
    onAutoOpenPeer: handleAutoOpenPeer,
    onIncomingNotice: handleIncomingNotice,
  });

  // Immediately dial the peer encoded in the scanned QR URL on mount.
  const dialedInitialRef = useRef(false);
  useEffect(() => {
    if (dialedInitialRef.current || !initialTarget) return;
    dialedInitialRef.current = true;
    if (initialTarget.peerId === ownPeerId) {
      setActivePeerId(null);
      setGuestLocked(false);
      clearUrlTarget();
      return;
    }
    if (initialTarget.peerUsername) {
      ensureDiscoveredUser(
        initialTarget.peerUsername,
        initialTarget.peerName,
        initialTarget.peerId
      );
    }
    connectToPeer(initialTarget.peerId, initialTarget.peerName, initialTarget.peerUsername);
    if (detectStandaloneMode()) {
      clearUrlTarget();
    }
  }, [initialTarget, ownPeerId, connectToPeer, ensureDiscoveredUser]);

  // Handle tapping a system notification (service worker postMessage, fallback Notification onclick, or ?openChat= URL)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('openChat') && !initialTarget) {
      window.history.replaceState({}, '', window.location.origin + '/');
    }

    const openPeerFromNotif = (peerId: string) => {
      if (!peerId || guestLocked) return;
      setShowProfileModal(false);
      setShowSettingsModal(false);
      setSplitVoiceOpen(false);
      setIncomingNotice(null);
      setActivePeerId(peerId);
      const existing = threads[peerId];
      connectToPeer(peerId, existing?.peerName, existing?.peerUsername);
    };

    const onWindowOpenChat = (e: Event) => {
      const detail = (e as CustomEvent<{ peerId?: string }>).detail;
      if (detail?.peerId) openPeerFromNotif(detail.peerId);
    };
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'OPEN_CHAT' && typeof event.data.peerId === 'string') {
        openPeerFromNotif(event.data.peerId);
      }
    };

    window.addEventListener('blinkqr:open-chat', onWindowOpenChat);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    return () => {
      window.removeEventListener('blinkqr:open-chat', onWindowOpenChat);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [connectToPeer, guestLocked, initialTarget, threads]);

  const sortedThreads = useMemo(
    () => Object.values(threads).sort((a, b) => b.updatedAt - a.updatedAt),
    [threads]
  );

  const totalUnread = useMemo(
    () => sortedThreads.reduce((sum, t) => sum + t.unread, 0),
    [sortedThreads]
  );

  const handleRequestInstall = useCallback(async () => {
    if (isInstalled) return;
    if (isInstallable) {
      await install();
      return;
    }
    setShowInstallGuide(true);
  }, [install, isInstallable, isInstalled]);

  const handleDetectedQR = useCallback(
    (target: ParsedPeerTarget) => {
      if (target.peerUsername) {
        ensureDiscoveredUser(target.peerUsername, target.peerName, target.peerId);
      }
      setActivePeerId(target.peerId);
      setIncomingNotice(null);
      connectToPeer(target.peerId, target.peerName, target.peerUsername);
    },
    [connectToPeer, ensureDiscoveredUser]
  );

  const handleOpenSavedChat = useCallback(
    (peerId: string) => {
      setActivePeerId(peerId);
      setIncomingNotice(null);
      const existing = threads[peerId];
      connectToPeer(peerId, existing?.peerName, existing?.peerUsername);
    },
    [connectToPeer, threads]
  );

  const handleStartChatWithUser = useCallback(
    (user: { peerId: string; displayName: string; username: string }) => {
      ensureDiscoveredUser(user.username, user.displayName, user.peerId);
      setActivePeerId(user.peerId);
      setIncomingNotice(null);
      connectToPeer(user.peerId, user.displayName, user.username);
    },
    [connectToPeer, ensureDiscoveredUser]
  );

  const handleLeaveAndErase = useCallback(() => {
    if (activePeerId) {
      deleteThread(activePeerId);
    }
    setActivePeerId(null);
    clearUrlTarget();
    if (guestLocked) {
      setGuestErased(true);
    }
  }, [activePeerId, deleteThread, guestLocked]);

  const handleLogout = useCallback(async () => {
    setActivePeerId(null);
    setIncomingNotice(null);
    await logout();
  }, [logout]);

  const handleDeleteAccount = useCallback(async () => {
    setActivePeerId(null);
    setIncomingNotice(null);
    await deleteAccount();
  }, [deleteAccount]);

  const handleTogglePeerNotifications = useCallback(
    async (peerId: string, peerUsername?: string | null) => {
      const owner = currentUser?.username ?? null;
      const resolvedPeerUser = peerUsername || peerIdToUsername(peerId);
      const currentlyOn = isPeerNotificationAllowed(owner, peerId, resolvedPeerUser);

      if (!currentlyOn) {
        if (!isNotificationsActive()) {
          const res = await toggleSystemNotifications(true, owner);
          if (!res.enabled || res.permission !== 'granted') {
            return;
          }
        } else if (owner) {
          void ensureWebPushSubscription(owner);
        }
        setPeerNotificationAllowed(owner, peerId, resolvedPeerUser, true);
      } else {
        setPeerNotificationAllowed(owner, peerId, resolvedPeerUser, false);
      }
      setNotifAllowVersion((v) => v + 1);
    },
    [currentUser?.username]
  );

  const activeThread = activePeerId
    ? threads[activePeerId] ?? {
        peerId: activePeerId,
        peerName:
          (initialTarget?.peerId === activePeerId && initialTarget.peerName) ||
          defaultPeerLabel(activePeerId),
        peerUsername:
          initialTarget?.peerId === activePeerId ? initialTarget.peerUsername : undefined,
        messages: [],
        updatedAt: Date.now(),
        unread: 0,
      }
    : null;

  return (
    <div
      style={{ backgroundColor: 'var(--app-bg)', color: 'var(--app-text)' }}
      className="flex min-h-full flex-col overflow-x-hidden"
    >
      {/* Guest Erased Confirmation State */}
      {guestErased ? (
        <main className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            Chat erased
          </h1>
          <p className="mt-2 max-w-xs text-sm leading-relaxed text-[var(--app-text-muted)]">
            The connection is closed and every message from this session has been cleared.
          </p>
          <button
            type="button"
            onClick={() => {
              setGuestErased(false);
              setGuestLocked(false);
              setActiveTab('chats');
            }}
            className="mt-6 min-h-[44px] rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 px-5 text-sm font-medium text-white transition-opacity hover:opacity-95 whitespace-nowrap"
          >
            Open BlinkQR
          </button>
        </main>
      ) : (
        <>
          {/* Top Navigation Header: Brand + My QR / Scan / Self + Install (Profile moved to Bottom Circle) */}
          {!activeThread && (
            <header
              style={{
                backgroundColor: 'var(--app-header)',
                borderColor: 'var(--app-border)',
              }}
              className="pt-safe sticky top-0 z-20 border-b backdrop-blur-md"
            >
              <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-8 lg:h-16">
                <a
                  href="/"
                  onClick={(e) => {
                    e.preventDefault();
                    setActiveTab('chats');
                  }}
                  className="font-display bg-gradient-to-r from-violet-500 via-fuchsia-500 to-amber-400 bg-clip-text text-base font-bold tracking-tight text-transparent whitespace-nowrap shrink-0 sm:text-lg"
                >
                  BlinkQR
                </a>

                <nav aria-label="Primary tools" className="flex items-center gap-1 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab('qr')}
                    className={`flex min-h-[38px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:px-3 sm:text-sm ${
                      activeTab === 'qr'
                        ? 'bg-violet-500/20 text-violet-700 ring-1 ring-violet-500/40 dark:text-violet-200'
                        : 'text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <QrCode className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>My QR</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('scan')}
                    className={`flex min-h-[38px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:px-3 sm:text-sm ${
                      activeTab === 'scan'
                        ? 'bg-sky-500/20 text-sky-700 ring-1 ring-sky-500/40 dark:text-sky-200'
                        : 'text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <ScanLine className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Scan</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSplitVoiceOpen(true)}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-500/15 dark:text-emerald-300/90 whitespace-nowrap shrink-0 sm:px-3 sm:text-sm"
                  >
                    <Mic className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Self</span>
                  </button>
                </nav>

                {!isInstalled && (
                  <button
                    type="button"
                    onClick={handleRequestInstall}
                    aria-label="Install app"
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-2.5 text-xs font-medium text-white transition-opacity hover:opacity-95 whitespace-nowrap shrink-0 sm:px-3"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Install</span>
                  </button>
                )}
              </div>
            </header>
          )}

          {/* Main Home Content */}
          {!activeThread && (
            <main className="flex flex-1 flex-col pb-24">
              {activeTab === 'chats' && (
                <ChatHistoryView
                  threads={sortedThreads}
                  connectionStates={connectionStates}
                  isInstalled={isInstalled}
                  currentUser={currentUser}
                  directory={directory}
                  onOpenChat={handleOpenSavedChat}
                  onDeleteThread={deleteThread}
                  onClearAll={clearAllThreads}
                  onRequestInstall={handleRequestInstall}
                  onOpenScanner={() => setActiveTab('scan')}
                  onOpenOnlineUsers={() => setActiveTab('online')}
                  isThreadNotifOn={(t) => {
                    void notifAllowVersion;
                    return isPeerNotificationAllowed(
                      currentUser?.username ?? null,
                      t.peerId,
                      t.peerUsername
                    );
                  }}
                />
              )}
              {activeTab === 'online' && (
                <OnlineUsersView
                  currentUser={currentUser}
                  allUsers={allOtherUsers}
                  onStartChatWithUser={handleStartChatWithUser}
                  onOpenProfileModal={() => setShowProfileModal(true)}
                />
              )}
              {activeTab === 'qr' && (
                <div className="flex flex-1 flex-col justify-center">
                  <MyQRView
                    peerId={ownPeerId}
                    displayName={displayName}
                    username={currentUser?.username}
                    nodeStatus={nodeStatus}
                    onChangeDisplayName={(next) => {
                      setDisplayName(next);
                      if (currentUser) {
                        void updateProfile(currentUser.username, next);
                      }
                    }}
                    onRegenerate={regeneratePeerId}
                    onRetryNode={retryNode}
                    onOpenScanner={() => setActiveTab('scan')}
                    onOpenSplitVoice={() => setSplitVoiceOpen(true)}
                  />
                </div>
              )}
              {activeTab === 'scan' && (
                <div className="flex flex-1 flex-col justify-center">
                  <QRScannerView ownPeerId={ownPeerId} onDetected={handleDetectedQR} />
                </div>
              )}
            </main>
          )}

          {/* Bottom Tab Bar: Chats · Online · Profile Circle + Settings Icon */}
          {!activeThread && (
            <nav
              aria-label="Bottom Navigation"
              style={{
                backgroundColor: 'var(--app-header)',
                borderColor: 'var(--app-border)',
              }}
              className="pb-safe fixed bottom-0 left-0 right-0 z-20 border-t backdrop-blur-md"
            >
              <div className="mx-auto grid h-16 max-w-2xl grid-cols-[1fr_1fr_auto] items-center px-3 sm:px-5">
                <button
                  type="button"
                  onClick={() => setActiveTab('chats')}
                  className={`flex h-full items-center justify-center gap-2 transition-colors ${
                    activeTab === 'chats'
                      ? 'text-fuchsia-600 dark:text-fuchsia-400'
                      : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
                  }`}
                >
                  <MessageSquare
                    className="h-5 w-5"
                    strokeWidth={activeTab === 'chats' ? 2.2 : 1.8}
                    aria-hidden="true"
                  />
                  <span className="text-sm font-medium">Chats</span>
                  {totalUnread > 0 && (
                    <span className="rounded-full bg-fuchsia-500/20 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-fuchsia-700 dark:text-fuchsia-200">
                      {totalUnread}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('online')}
                  className={`flex h-full items-center justify-center gap-2 transition-colors ${
                    activeTab === 'online'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
                  }`}
                >
                  <Globe
                    className="h-5 w-5"
                    strokeWidth={activeTab === 'online' ? 2.2 : 1.8}
                    aria-hidden="true"
                  />
                  <span className="text-sm font-medium">Online</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    {onlineUsers.length}
                  </span>
                </button>

                {/* Circle-only Profile Trigger + Photo Privacy Settings Button */}
                <div className="flex h-full items-center justify-end gap-2 pr-1">
                  <button
                    type="button"
                    onClick={() => setShowProfileModal(true)}
                    aria-label={
                      currentUser
                        ? `Open profile @${currentUser.username}`
                        : 'Open profile and appearance'
                    }
                    className="relative flex h-11 w-11 items-center justify-center rounded-full transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-400"
                  >
                    {currentUser ? (
                      <>
                        <span
                          className={`flex h-10 w-10 items-center justify-center rounded-full border-2 border-white/25 bg-gradient-to-br text-xs font-bold text-white shadow-md ${getAvatarGradient(
                            currentUser.peerId
                          )}`}
                        >
                          {getInitials(currentUser.displayName)}
                        </span>
                        <span
                          aria-hidden="true"
                          className={`absolute bottom-0.5 right-0.5 h-3 w-3 rounded-full border-2 border-[var(--app-bg)] ${
                            isOnline ? 'bg-emerald-400' : 'bg-zinc-400'
                          }`}
                        />
                      </>
                    ) : (
                      <span
                        style={{
                          backgroundColor: 'var(--app-surface-2)',
                          borderColor: 'var(--app-border)',
                        }}
                        className="flex h-10 w-10 items-center justify-center rounded-full border text-fuchsia-500 dark:text-fuchsia-300"
                      >
                        <User className="h-5 w-5" aria-hidden="true" />
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowSettingsModal(true)}
                    aria-label="Open photo privacy settings"
                    className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition-colors active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                      showSettingsModal
                        ? 'border-violet-500/60 bg-violet-500/15 text-violet-600 dark:text-violet-300'
                        : 'border-[var(--app-border)] bg-[var(--app-surface-2)] text-[var(--app-text-muted)] hover:text-[var(--app-text)]'
                    }`}
                  >
                    <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                    {(!imagePrivacy.allowDownload || imagePrivacy.viewDurationSec > 0) && (
                      <span
                        aria-hidden="true"
                        className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-violet-500"
                      />
                    )}
                  </button>
                </div>
              </div>
            </nav>
          )}

          {/* Full-Page 1-on-1 Chat View */}
          {activeThread && (
            <ChatRoomView
              key={activeThread.peerId}
              thread={activeThread}
              myLanguage={preferredLanguage}
              viewerLabel={currentUser?.username || displayName || undefined}
              connectionState={connectionStates[activeThread.peerId] ?? 'idle'}
              isTyping={Boolean(typingPeers[activeThread.peerId])}
              errorHint={errorHints[activeThread.peerId]}
              isInstalled={isInstalled}
              isGuestLocked={guestLocked}
              autoSaveImages={autoSaveImages}
              notificationsOn={(() => {
                void notifAllowVersion;
                return isPeerNotificationAllowed(
                  currentUser?.username ?? null,
                  activeThread.peerId,
                  activeThread.peerUsername
                );
              })()}
              innerBackRef={chatInnerBackRef}
              onToggleAutoSaveImages={setAutoSaveImages}
              onToggleNotifications={() =>
                handleTogglePeerNotifications(activeThread.peerId, activeThread.peerUsername)
              }
              onSelectLanguage={setPreferredLanguage}
              onRetryTranslate={(msgId) => retryTranslateMessage(activeThread.peerId, msgId)}
              onBack={() => setActivePeerId(null)}
              onLeaveAndErase={handleLeaveAndErase}
              onReconnect={() =>
                connectToPeer(
                  activeThread.peerId,
                  activeThread.peerName,
                  activeThread.peerUsername
                )
              }
              onSendMessage={(text) => sendMessage(activeThread.peerId, text)}
              onSendImages={(files) => sendImages(activeThread.peerId, files)}
              onSaveImage={(msgId) => saveImageMessage(activeThread.peerId, msgId)}
              onViewImage={(msgId) => markImageViewed(activeThread.peerId, msgId)}
              onTypingChange={(active) => sendTyping(activeThread.peerId, active)}
              onDeleteMessage={(msgId, forEveryone) =>
                deleteMessage(activeThread.peerId, msgId, forEveryone)
              }
              onClearMessages={(forBoth) => clearMessages(activeThread.peerId, forBoth)}
              onRequestInstall={handleRequestInstall}
            />
          )}

          {/* Full-Screen 50/50 Same-Phone Split Voice Translator */}
          {!activeThread && splitVoiceOpen && (
            <SplitVoiceView
              initialBottomLang={preferredLanguage}
              onBack={() => setSplitVoiceOpen(false)}
            />
          )}
        </>
      )}

      {/* Non-intrusive incoming chat notice while viewing another peer */}
      {incomingNotice && !guestLocked && incomingNotice.peerId !== activePeerId && (
        <div
          style={{
            backgroundColor: 'var(--app-surface)',
            borderColor: 'var(--app-border)',
            color: 'var(--app-text)',
          }}
          className="fixed left-4 right-4 top-16 z-50 mx-auto flex max-w-sm items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm shadow-2xl"
        >
          <span className="truncate">{incomingNotice.peerName} sent a message</span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setActivePeerId(incomingNotice.peerId);
                setIncomingNotice(null);
              }}
              className="min-h-[36px] rounded-lg bg-violet-600 px-3 text-xs font-medium text-white hover:bg-violet-500"
            >
              Open
            </button>
            <button
              type="button"
              onClick={() => setIncomingNotice(null)}
              aria-label="Dismiss notification"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--app-text-muted)] hover:text-[var(--app-text)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Offline Banner */}
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-20 left-4 z-50 rounded-xl border border-amber-500/35 bg-amber-950/90 px-3.5 py-2 text-xs font-medium text-amber-100 shadow-lg backdrop-blur-sm"
        >
          You are offline — messages & photos will deliver when back online.
        </div>
      )}

      {/* Profile Modal (Profile Details, Theme, Background Color & Text Design) */}
      {showProfileModal && (
        <ProfileModal
          currentUser={currentUser}
          localSavedProfiles={localSavedProfiles}
          appearance={appearance}
          onChangeTheme={handleChangeTheme}
          onChangeBgPreset={handleChangeBgPreset}
          onChangeFontPreset={handleChangeFontPreset}
          onClose={() => setShowProfileModal(false)}
          onCheckUsername={checkUsernameAvailable}
          onCreateProfile={createProfile}
          onSignIn={signInWithUsername}
          onUpdateProfile={updateProfile}
          onLogout={handleLogout}
          onDeleteAccount={handleDeleteAccount}
        />
      )}

      {/* Photo Privacy Settings Modal */}
      {showSettingsModal && (
        <SettingsModal
          settings={imagePrivacy}
          currentUsername={currentUser?.username}
          onChange={setImagePrivacy}
          onClose={() => setShowSettingsModal(false)}
        />
      )}

      {/* Fallback Install Instructions Sheet */}
      {showInstallGuide && (
        <InstallGuideModal isIOS={isIOS} onClose={() => setShowInstallGuide(false)} />
      )}
    </div>
  );
}
