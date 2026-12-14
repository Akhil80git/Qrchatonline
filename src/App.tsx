import {
  Download,
  Globe,
  MessageSquare,
  Mic,
  QrCode,
  ScanLine,
  UserPlus,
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
import { SplitVoiceView } from './components/SplitVoiceView';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { usePeerChat } from './hooks/usePeerChat';
import { detectStandaloneMode, usePWAInstall } from './hooks/usePWAInstall';
import { useUserProfile } from './hooks/useUserProfile';
import type { AppTab, ParsedPeerTarget } from './types';
import {
  clearUrlTarget,
  defaultPeerLabel,
  getAvatarGradient,
  getInitials,
  readInitialUrlTarget,
} from './utils/chatStorage';

export default function App() {
  const initialTargetRef = useRef<ParsedPeerTarget | null | undefined>(undefined);
  if (initialTargetRef.current === undefined) {
    initialTargetRef.current = readInitialUrlTarget();
  }
  const initialTarget = initialTargetRef.current;

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();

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
  const [activePeerId, setActivePeerId] = useState<string | null>(
    () => initialTarget?.peerId ?? null
  );
  const [activeTab, setActiveTab] = useState<AppTab>('chats');
  const [splitVoiceOpen, setSplitVoiceOpen] = useState(false);
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState<boolean>(
    () => !currentUser && !initialTarget
  );
  const [incomingNotice, setIncomingNotice] = useState<{
    peerId: string;
    peerName: string;
  } | null>(null);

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
    <div className="flex min-h-full flex-col overflow-x-hidden bg-[#07070A] text-[#F4F4F6]">
      {/* Guest Erased Confirmation State */}
      {guestErased ? (
        <main className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
            Chat erased
          </h1>
          <p className="mt-2 max-w-xs text-sm leading-relaxed text-zinc-400">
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
          {/* Top Navigation Header: Brand + My QR / Scan / Self + Profile + Install */}
          {!activeThread && (
            <header className="pt-safe sticky top-0 z-20 border-b border-white/10 bg-[#07070A]/90 backdrop-blur-md">
              <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-8 lg:h-16">
                <a
                  href="/"
                  onClick={(e) => {
                    e.preventDefault();
                    setActiveTab('chats');
                  }}
                  className="font-display bg-gradient-to-r from-violet-400 via-fuchsia-400 to-amber-300 bg-clip-text text-base font-bold tracking-tight text-transparent whitespace-nowrap shrink-0 sm:text-lg"
                >
                  BlinkQR
                </a>

                <nav aria-label="Primary tools" className="flex items-center gap-1 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab('qr')}
                    className={`flex min-h-[38px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:px-3 sm:text-sm ${
                      activeTab === 'qr'
                        ? 'bg-violet-500/20 text-violet-200 ring-1 ring-violet-400/35'
                        : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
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
                        ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                        : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
                    }`}
                  >
                    <ScanLine className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Scan</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSplitVoiceOpen(true)}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium text-emerald-300/90 transition-colors hover:bg-emerald-500/15 hover:text-emerald-200 whitespace-nowrap shrink-0 sm:px-3 sm:text-sm"
                  >
                    <Mic className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Self</span>
                  </button>
                </nav>

                <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => setShowProfileModal(true)}
                    aria-label={
                      currentUser ? `Open profile @${currentUser.username}` : 'Create profile or sign in'
                    }
                    className="flex min-h-[38px] max-w-[140px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#12121B] px-2.5 text-xs font-medium text-zinc-100 transition-colors hover:border-fuchsia-400/40 hover:bg-[#191926] whitespace-nowrap shrink-0"
                  >
                    {currentUser ? (
                      <>
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-br text-[10px] font-bold text-white ${getAvatarGradient(
                            currentUser.peerId
                          )}`}
                        >
                          {getInitials(currentUser.displayName)}
                        </span>
                        <span className="truncate font-mono">@{currentUser.username}</span>
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            isOnline ? 'bg-emerald-400' : 'bg-zinc-500'
                          }`}
                        />
                      </>
                    ) : (
                      <>
                        <UserPlus className="h-3.5 w-3.5 text-fuchsia-400" aria-hidden="true" />
                        <span>Profile</span>
                      </>
                    )}
                  </button>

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

          {/* Bottom Tab Bar: Chats & Online (Global Users + Offline Search) */}
          {!activeThread && (
            <nav
              aria-label="Chats and Online Users"
              className="pb-safe fixed bottom-0 left-0 right-0 z-20 border-t border-white/10 bg-[#0A0A0F]/95 backdrop-blur-md"
            >
              <div className="mx-auto grid h-16 max-w-2xl grid-cols-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('chats')}
                  className={`flex items-center justify-center gap-2 transition-colors ${
                    activeTab === 'chats'
                      ? 'text-fuchsia-400'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <MessageSquare
                    className="h-5 w-5"
                    strokeWidth={activeTab === 'chats' ? 2.2 : 1.8}
                    aria-hidden="true"
                  />
                  <span className="text-sm font-medium">Chats</span>
                  {totalUnread > 0 && (
                    <span className="rounded-full bg-fuchsia-500/25 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-fuchsia-200">
                      {totalUnread}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('online')}
                  className={`flex items-center justify-center gap-2 transition-colors ${
                    activeTab === 'online'
                      ? 'text-emerald-400'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Globe
                    className="h-5 w-5"
                    strokeWidth={activeTab === 'online' ? 2.2 : 1.8}
                    aria-hidden="true"
                  />
                  <span className="text-sm font-medium">Online</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    {onlineUsers.length}
                  </span>
                </button>
              </div>
            </nav>
          )}

          {/* Full-Page 1-on-1 Chat View */}
          {activeThread && (
            <ChatRoomView
              thread={activeThread}
              myLanguage={preferredLanguage}
              connectionState={connectionStates[activeThread.peerId] ?? 'idle'}
              isTyping={Boolean(typingPeers[activeThread.peerId])}
              errorHint={errorHints[activeThread.peerId]}
              isInstalled={isInstalled}
              isGuestLocked={guestLocked}
              autoSaveImages={autoSaveImages}
              onToggleAutoSaveImages={setAutoSaveImages}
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
        <div className="fixed left-4 right-4 top-16 z-50 mx-auto flex max-w-sm items-center justify-between gap-3 rounded-2xl border border-violet-400/20 bg-[#131219] px-4 py-3 text-sm text-zinc-100 shadow-2xl">
          <span className="truncate">{incomingNotice.peerName} sent a message</span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setActivePeerId(incomingNotice.peerId);
                setIncomingNotice(null);
              }}
              className="min-h-[36px] rounded-lg border border-violet-400/25 bg-violet-800/80 px-3 text-xs font-medium text-violet-50 hover:bg-violet-700/80"
            >
              Open
            </button>
            <button
              type="button"
              onClick={() => setIncomingNotice(null)}
              aria-label="Dismiss notification"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:text-white"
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
          className="fixed bottom-20 left-4 z-50 rounded-xl border border-amber-400/35 bg-amber-950/90 px-3.5 py-2 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-sm"
        >
          You are offline — messages & photos will deliver when back online.
        </div>
      )}

      {/* Profile Modal (Create Unique Username, Update, Logout, Delete Account) */}
      {showProfileModal && (
        <ProfileModal
          currentUser={currentUser}
          localSavedProfiles={localSavedProfiles}
          onClose={() => setShowProfileModal(false)}
          onCheckUsername={checkUsernameAvailable}
          onCreateProfile={createProfile}
          onSignIn={signInWithUsername}
          onUpdateProfile={updateProfile}
          onLogout={handleLogout}
          onDeleteAccount={handleDeleteAccount}
        />
      )}

      {/* Fallback Install Instructions Sheet */}
      {showInstallGuide && (
        <InstallGuideModal isIOS={isIOS} onClose={() => setShowInstallGuide(false)} />
      )}
    </div>
  );
}
