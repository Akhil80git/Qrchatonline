import { Bell, Download, Globe, Image as ImageIcon, MessageSquare, Trash2 } from 'lucide-react';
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
  isThreadNotifOn?: (thread: ChatThread) => boolean;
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
  isThreadNotifOn,
}: ChatHistoryViewProps) {
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  return (
    <section className="mx-auto w-full max-w-2xl px-5 py-6 sm:px-8 lg:py-10">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[var(--app-text)]">
            Chats
          </h1>
          <p className="mt-1 text-xs text-[var(--app-text-muted)]">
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
            className="min-h-[44px] px-2 text-sm font-medium text-[var(--app-text-muted)] transition-colors hover:text-rose-500 dark:hover:text-rose-400 whitespace-nowrap"
          >
            Clear all
          </button>
        )}
      </div>

      {confirmClearAll && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/25 bg-rose-500/10 px-4 py-3 text-sm">
          <span className="font-medium text-[var(--app-text)]">
            Delete all chats from this device?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmClearAll(false)}
              className="min-h-[40px] rounded-lg px-3 font-medium text-[var(--app-text-muted)] hover:bg-black/5 hover:text-[var(--app-text)] dark:hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onClearAll();
                setConfirmClearAll(false);
              }}
              className="min-h-[40px] rounded-lg bg-rose-600 px-3.5 font-medium text-white hover:bg-rose-500"
            >
              Delete all
            </button>
          </div>
        </div>
      )}

      {!isInstalled && !currentUser && (
        <div
          style={{
            backgroundColor: 'var(--app-surface)',
            borderColor: 'var(--app-border)',
          }}
          className="mt-5 flex flex-col items-start justify-between gap-4 rounded-2xl border p-5 sm:flex-row sm:items-center"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium text-[var(--app-text)]">
              Install BlinkQR to keep chat history
            </p>
            <p className="mt-0.5 text-sm text-[var(--app-text-muted)]">
              In the browser without a profile, conversations stay only while this tab is open.
            </p>
          </div>
          <button
            type="button"
            onClick={onRequestInstall}
            style={{
              backgroundColor: 'var(--app-bubble-me)',
              borderColor: 'var(--app-bubble-me-border)',
            }}
            className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border px-4 text-sm font-medium text-violet-900 transition-opacity hover:opacity-90 dark:text-violet-100 whitespace-nowrap"
          >
            <Download className="h-4 w-4 text-violet-600 dark:text-violet-300/80" aria-hidden="true" />
            Install app
          </button>
        </div>
      )}

      {threads.length === 0 ? (
        <div className="mt-12 flex flex-col items-center text-center">
          <div
            style={{
              backgroundColor: 'var(--app-bubble-me)',
              borderColor: 'var(--app-bubble-me-border)',
            }}
            className="flex h-12 w-12 items-center justify-center rounded-2xl border text-violet-600 dark:text-violet-300/80"
          >
            <MessageSquare className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="mt-4 text-base font-medium text-[var(--app-text)]">No conversations yet</p>
          <p className="mt-1 max-w-xs text-sm text-[var(--app-text-muted)]">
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
              style={{
                backgroundColor: 'var(--app-surface)',
                borderColor: 'var(--app-border)',
                color: 'var(--app-text)',
              }}
              className="min-h-[44px] rounded-xl border px-5 text-sm font-medium transition-opacity hover:opacity-90 whitespace-nowrap"
            >
              Scan QR
            </button>
          </div>
        </div>
      ) : (
        <ul
          style={{
            backgroundColor: 'var(--app-surface)',
            borderColor: 'var(--app-border)',
          }}
          className="mt-5 overflow-hidden rounded-2xl border"
        >
          {threads.map((thread, idx) => {
            const last = thread.messages[thread.messages.length - 1];
            const isConnected = connectionStates[thread.peerId] === 'connected';
            const dirOnline = Boolean(
              thread.peerUsername && directory[thread.peerUsername]?.online
            );
            const isOnline = isConnected || dirOnline;
            return (
              <li
                key={thread.peerId}
                style={{
                  borderTopColor: idx > 0 ? 'var(--app-border)' : undefined,
                }}
                className={`flex items-center ${idx > 0 ? 'border-t' : ''}`}
              >
                <button
                  type="button"
                  onClick={() => onOpenChat(thread.peerId)}
                  className="flex min-h-[72px] min-w-0 flex-1 items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-black/[0.03] focus-visible:bg-black/[0.04] dark:hover:bg-white/[0.04] dark:focus-visible:bg-white/[0.04] focus-visible:outline-none"
                >
                  <div className="relative shrink-0">
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-full border border-black/10 bg-gradient-to-br text-sm font-semibold text-white dark:border-white/10 ${getAvatarGradient(
                        thread.peerId
                      )}`}
                    >
                      {getInitials(thread.peerName)}
                    </div>
                    <span
                      aria-label={isOnline ? 'Online' : 'Offline'}
                      style={{ borderColor: 'var(--app-surface)' }}
                      className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 ${
                        isOnline ? 'bg-emerald-400' : 'bg-zinc-400 dark:bg-zinc-500'
                      }`}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex min-w-0 items-baseline gap-1.5">
                        <span className="truncate text-[15px] font-medium text-[var(--app-text)]">
                          {thread.peerName}
                        </span>
                        {isThreadNotifOn?.(thread) && (
                          <Bell
                            className="h-3.5 w-3.5 shrink-0 self-center text-emerald-500 dark:text-emerald-400"
                            aria-label="Notifications on"
                          />
                        )}
                        {thread.peerUsername && (
                          <span className="truncate font-mono text-[11px] text-[var(--app-text-muted)]">
                            @{thread.peerUsername}
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 text-xs tabular-nums text-[var(--app-text-muted)]">
                        {formatThreadTime(thread.updatedAt)}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-sm text-[var(--app-text-muted)]">
                      {last?.kind === 'image' && (
                        <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span className="font-user-text truncate">
                        {last
                          ? `${last.sender === 'me' ? 'You: ' : ''}${last.kind === 'image' ? 'Photo' : last.text}`
                          : isOnline
                            ? 'Online · Tap to chat'
                            : 'Offline · Messages queue for delivery'}
                      </span>
                      {thread.unread > 0 && (
                        <span className="ml-auto shrink-0 rounded-full bg-violet-500/20 px-2 py-0.5 text-xs font-semibold tabular-nums text-violet-700 dark:text-violet-300">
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
                  className="mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--app-text-muted)] transition-colors hover:bg-rose-500/15 hover:text-rose-500 dark:hover:text-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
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
