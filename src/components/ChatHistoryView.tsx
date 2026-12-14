import { Download, Globe, Image as ImageIcon, MessageSquare, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ChatThread, PeerConnectionState, UserProfile } from '../types';
import { formatThreadTime, getAvatarGradient, getInitials } from '../utils/chatStorage';

interface ChatHistoryViewProps {
  threads: ChatThread[];
  connectionStates: Record<string, PeerConnectionState>;
  isInstalled: boolean;
  currentUser: UserProfile | null;
  directory: Record<string, UserProfile>;
  onOpenChat: (peerId: string) => void;
  onDeleteThread: (peerId: string) => void;
  onClearAll: () => void;
  onRequestInstall: () => void;
  onOpenScanner: () => void;
  onOpenOnlineUsers: () => void;
}

export function ChatHistoryView({
  threads,
  connectionStates,
  isInstalled,
  currentUser,
  directory,
  onOpenChat,
  onDeleteThread,
  onClearAll,
  onRequestInstall,
  onOpenScanner,
  onOpenOnlineUsers,
}: ChatHistoryViewProps) {
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  return (
    <section className="mx-auto w-full max-w-2xl px-5 py-6 sm:px-8 lg:py-10">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-100">
            Chats
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            {currentUser
              ? `Signed in as @${currentUser.username} · Saved locally`
              : isInstalled
                ? 'Saved locally on this device'
                : 'Temporary session · Create a profile or install to save'}
          </p>
        </div>

        {threads.length > 0 && !confirmClearAll && (
          <button
            type="button"
            onClick={() => setConfirmClearAll(true)}
            className="min-h-[44px] px-2 text-sm font-medium text-zinc-400 transition-colors hover:text-rose-400 whitespace-nowrap"
          >
            Clear all
          </button>
        )}
      </div>

      {confirmClearAll && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-400/20 bg-[#140E12] px-4 py-3 text-sm">
          <span className="text-zinc-200">Delete all chats from this device?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmClearAll(false)}
              className="min-h-[40px] rounded-lg px-3 font-medium text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onClearAll();
                setConfirmClearAll(false);
              }}
              className="min-h-[40px] rounded-lg border border-rose-400/25 bg-rose-900/80 px-3.5 font-medium text-rose-50 hover:bg-rose-800/80"
            >
              Delete all
            </button>
          </div>
        </div>
      )}

      {!isInstalled && !currentUser && (
        <div className="mt-5 flex flex-col items-start justify-between gap-4 rounded-2xl border border-white/10 bg-[#101016] p-5 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <p className="text-sm font-medium text-zinc-100">
              Install BlinkQR to keep chat history
            </p>
            <p className="mt-0.5 text-sm text-zinc-400">
              In the browser without a profile, conversations stay only while this tab is open.
            </p>
          </div>
          <button
            type="button"
            onClick={onRequestInstall}
            className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border border-violet-400/20 bg-[#1F182B] px-4 text-sm font-medium text-violet-100 transition-colors hover:bg-[#271F36] whitespace-nowrap"
          >
            <Download className="h-4 w-4 text-violet-300/80" aria-hidden="true" />
            Install app
          </button>
        </div>
      )}

      {threads.length === 0 ? (
        <div className="mt-12 flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-violet-400/20 bg-[#1A1524] text-violet-300/80">
            <MessageSquare className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="mt-4 text-base font-medium text-zinc-100">No conversations yet</p>
          <p className="mt-1 max-w-xs text-sm text-zinc-400">
            Find anyone in Online Users (even if offline) or scan a QR code to start chatting.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onOpenOnlineUsers}
              className="flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-5 text-sm font-medium text-white transition-opacity hover:opacity-95 whitespace-nowrap"
            >
              <Globe className="h-4 w-4" aria-hidden="true" />
              Find users
            </button>
            <button
              type="button"
              onClick={onOpenScanner}
              className="min-h-[44px] rounded-xl border border-white/15 bg-[#12121A] px-5 text-sm font-medium text-zinc-100 transition-colors hover:bg-white/10 whitespace-nowrap"
            >
              Scan QR
            </button>
          </div>
        </div>
      ) : (
        <ul className="mt-5 divide-y divide-white/[0.08] overflow-hidden rounded-2xl border border-white/10 bg-[#0E0E15]">
          {threads.map((thread) => {
            const last = thread.messages[thread.messages.length - 1];
            const isConnected = connectionStates[thread.peerId] === 'connected';
            const dirOnline = Boolean(
              thread.peerUsername && directory[thread.peerUsername]?.online
            );
            const isOnline = isConnected || dirOnline;
            return (
              <li key={thread.peerId} className="flex items-center">
                <button
                  type="button"
                  onClick={() => onOpenChat(thread.peerId)}
                  className="flex min-h-[72px] min-w-0 flex-1 items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-white/[0.04] focus-visible:bg-white/[0.04] focus-visible:outline-none"
                >
                  <div className="relative shrink-0">
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-gradient-to-br text-sm font-semibold text-zinc-100 ${getAvatarGradient(
                        thread.peerId
                      )}`}
                    >
                      {getInitials(thread.peerName)}
                    </div>
                    <span
                      aria-label={isOnline ? 'Online' : 'Offline'}
                      className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[#0E0E15] ${
                        isOnline ? 'bg-emerald-400' : 'bg-zinc-500'
                      }`}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex min-w-0 items-baseline gap-1.5">
                        <span className="truncate text-[15px] font-medium text-white">
                          {thread.peerName}
                        </span>
                        {thread.peerUsername && (
                          <span className="truncate font-mono text-[11px] text-zinc-500">
                            @{thread.peerUsername}
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 text-xs tabular-nums text-zinc-500">
                        {formatThreadTime(thread.updatedAt)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-sm text-zinc-400">
                      {last?.kind === 'image' && (
                        <ImageIcon className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
                      )}
                      <span className="truncate">
                        {last
                          ? `${last.sender === 'me' ? 'You: ' : ''}${last.kind === 'image' ? 'Photo' : last.text}`
                          : isOnline
                            ? 'Online · Tap to chat'
                            : 'Offline · Messages queue for delivery'}
                      </span>
                      {thread.unread > 0 && (
                        <span className="ml-auto shrink-0 rounded-full bg-violet-500/20 px-2 py-0.5 text-xs font-semibold tabular-nums text-violet-300">
                          {thread.unread}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteThread(thread.peerId)}
                  aria-label={`Delete chat with ${thread.peerName}`}
                  className="mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-zinc-500 transition-colors hover:bg-rose-500/15 hover:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                >
                  <Trash2 className="h-[17px] w-[17px]" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

