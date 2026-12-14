import {
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ImagePlus,
  Languages,
  Loader2,
  LogOut,
  MoreHorizontal,
  MoreVertical,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import type { ChatThread, PeerConnectionState } from '../types';
import { formatMessageTime, getAvatarGradient, getInitials } from '../utils/chatStorage';
import { getLanguageByCode, isRtlLanguage } from '../utils/languages';
import { LanguagePicker } from './LanguagePicker';

interface ChatRoomViewProps {
  thread: ChatThread;
  myLanguage: string | null;
  connectionState: PeerConnectionState;
  isTyping: boolean;
  errorHint?: string;
  isInstalled: boolean;
  isGuestLocked: boolean;
  autoSaveImages: boolean;
  onToggleAutoSaveImages: (enabled: boolean) => void;
  onSelectLanguage: (code: string) => void;
  onRetryTranslate: (messageId: string) => void;
  onBack: () => void;
  onLeaveAndErase: () => void;
  onReconnect: () => void;
  onSendMessage: (text: string) => void;
  onSendImages: (files: File[]) => void | Promise<void>;
  onSaveImage: (messageId: string) => Promise<boolean>;
  onTypingChange: (active: boolean) => void;
  onDeleteMessage: (messageId: string, forEveryone: boolean) => void;
  onClearMessages: (forBoth: boolean) => void;
  onRequestInstall: () => void;
}

export function ChatRoomView({
  thread,
  myLanguage,
  connectionState,
  isTyping,
  errorHint,
  isInstalled,
  isGuestLocked,
  autoSaveImages,
  onToggleAutoSaveImages,
  onSelectLanguage,
  onRetryTranslate,
  onBack,
  onLeaveAndErase,
  onReconnect,
  onSendMessage,
  onSendImages,
  onSaveImage,
  onTypingChange,
  onDeleteMessage,
  onClearMessages,
  onRequestInstall,
}: ChatRoomViewProps) {
  const [draft, setDraft] = useState('');
  const [selectedMsgId, setSelectedMsgId] = useState<string | null>(null);
  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showLangModal, setShowLangModal] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'clear' | 'leave' | null>(null);
  const [slowConnect, setSlowConnect] = useState(false);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const isConnected = connectionState === 'connected';
  const isConnecting = connectionState === 'connecting' || connectionState === 'idle';
  const myLangOption = getLanguageByCode(myLanguage);
  const peerLangOption = getLanguageByCode(thread.peerLang);
  const targetIsRtl = isRtlLanguage(myLanguage);
  const needsLanguage = !myLangOption;

  const selectedMsg = useMemo(
    () => (selectedMsgId ? thread.messages.find((m) => m.id === selectedMsgId) ?? null : null),
    [selectedMsgId, thread.messages]
  );

  const imageMessages = useMemo(
    () => thread.messages.filter((m) => m.kind === 'image'),
    [thread.messages]
  );

  const lightboxIndex = useMemo(
    () => (lightboxId ? imageMessages.findIndex((m) => m.id === lightboxId) : -1),
    [imageMessages, lightboxId]
  );
  const lightboxMsg = lightboxIndex >= 0 ? imageMessages[lightboxIndex] : null;

  useEffect(() => {
    if (!needsLanguage) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [thread.messages.length, isTyping, needsLanguage]);

  // Reset "show original" toggles cleanly whenever target language switches.
  useEffect(() => {
    setRevealedIds({});
  }, [myLanguage]);

  // Show gentle retry option if handshake takes longer than 7 seconds.
  useEffect(() => {
    if (!isConnecting) {
      setSlowConnect(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowConnect(true), 7000);
    return () => window.clearTimeout(timer);
  }, [isConnecting]);

  // Close overflow menu on outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const handlePointer = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', handlePointer);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handlePointer);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  // Keyboard navigation in fullscreen lightbox
  useEffect(() => {
    if (!lightboxMsg) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxId(null);
      } else if (e.key === 'ArrowLeft' && lightboxIndex > 0) {
        setLightboxId(imageMessages[lightboxIndex - 1].id);
      } else if (e.key === 'ArrowRight' && lightboxIndex < imageMessages.length - 1) {
        setLightboxId(imageMessages[lightboxIndex + 1].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxMsg, lightboxIndex, imageMessages]);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    };
  }, []);

  const handleLanguagePick = (code: string) => {
    onSelectLanguage(code);
    setShowLangModal(false);
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 60);
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
    }
    if (isConnected) {
      onTypingChange(value.trim().length > 0);
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      if (value.trim().length > 0) {
        typingTimeoutRef.current = window.setTimeout(() => {
          onTypingChange(false);
        }, 2000);
      }
    }
  };

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed || needsLanguage) return;
    onSendMessage(trimmed);
    setDraft('');
    onTypingChange(false);
    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handlePickFiles = (files: FileList | File[] | null) => {
    if (!files || needsLanguage) return;
    const list = Array.from(files).filter(
      (f) =>
        f.type.startsWith('image/') ||
        /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(f.name)
    );
    if (list.length > 0) {
      void onSendImages(list);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.files;
    if (!items || items.length === 0 || needsLanguage) return;
    const imgs = Array.from(items).filter((f) => f.type.startsWith('image/'));
    if (imgs.length > 0) {
      if (!e.clipboardData.getData('text')) {
        e.preventDefault();
      }
      void onSendImages(imgs);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (needsLanguage) return;
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      if (!isDraggingFiles) setIsDraggingFiles(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget === e.target) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    if (needsLanguage) return;
    handlePickFiles(e.dataTransfer?.files ?? null);
  };

  const handleTriggerSaveImage = async (messageId: string) => {
    setSavingId(messageId);
    try {
      await onSaveImage(messageId);
    } finally {
      setSavingId((prev) => (prev === messageId ? null : prev));
    }
  };

  const handleCopyMessage = async (id: string, textToCopy: string) => {
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId(null);
        setSelectedMsgId(null);
      }, 900);
    } catch {
      setSelectedMsgId(null);
    }
  };

  const subtitle = isTyping
    ? 'Typing…'
    : isConnected
      ? peerLangOption
        ? `Connected · ${peerLangOption.name}`
        : isInstalled
          ? 'Connected · Saved locally'
          : 'Connected · Clears on exit'
      : isConnecting
        ? 'Connecting…'
        : 'Offline · Queues for delivery';

  const selectedRaw = selectedMsg ? selectedMsg.rawText || selectedMsg.text : '';
  const selectedHasDiff =
    Boolean(selectedMsg) &&
    selectedMsg?.kind !== 'image' &&
    selectedRaw.trim() !== (selectedMsg?.text ?? '').trim();
  const selectedShowingOriginal = selectedMsg ? Boolean(revealedIds[selectedMsg.id]) : false;

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="fixed inset-0 z-30 flex flex-col bg-[#07070A] text-[#F4F4F6]"
    >
      {/* Compact Top Bar */}
      <header className="pt-safe shrink-0 border-b border-white/10 bg-[#0B0B10]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between gap-2 px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            {!isGuestLocked && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Back"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-zinc-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </button>
            )}

            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-gradient-to-br text-xs font-semibold text-zinc-100 ${getAvatarGradient(
                thread.peerId
              )} ${isGuestLocked ? 'ml-1.5' : ''}`}
            >
              {getInitials(thread.peerName)}
            </div>

            <div className="min-w-0">
              <p className="truncate text-[15px] font-semibold leading-tight text-zinc-100">
                {thread.peerName}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-zinc-400">
                <span
                  aria-hidden="true"
                  className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                    isConnected
                      ? 'bg-emerald-400/75'
                      : isConnecting
                        ? 'bg-amber-300/70'
                        : 'bg-zinc-500'
                  }`}
                />
                <span className="truncate">{subtitle}</span>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {myLangOption && (
              <button
                type="button"
                onClick={() => setShowLangModal(true)}
                aria-label={`Change language, currently ${myLangOption.name}`}
                className="flex min-h-[40px] max-w-[120px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#14141A] px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-violet-400/30 hover:bg-[#1A1A22] whitespace-nowrap"
              >
                <Languages className="h-3.5 w-3.5 shrink-0 text-violet-300/80" aria-hidden="true" />
                <span className="truncate">{myLangOption.nativeName}</span>
              </button>
            )}

            {!isInstalled && (
              <button
                type="button"
                onClick={onRequestInstall}
                aria-label="Install app"
                className={`min-h-[40px] items-center gap-1.5 rounded-xl border border-violet-400/20 bg-[#1F182B] px-3 text-xs font-medium text-violet-100 transition-colors hover:bg-[#271F36] whitespace-nowrap ${
                  myLangOption ? 'hidden sm:flex' : 'flex'
                }`}
              >
                <Download className="h-3.5 w-3.5 text-violet-300/80" aria-hidden="true" />
                Save app
              </button>
            )}

            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-label="Chat options"
                aria-expanded={menuOpen}
                className="flex h-11 w-11 items-center justify-center rounded-xl text-zinc-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
              >
                <MoreVertical className="h-5 w-5" aria-hidden="true" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-12 z-40 w-56 overflow-hidden rounded-2xl border border-white/15 bg-[#12121B] py-1.5 shadow-2xl shadow-black/60"
                >
                  {myLangOption && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setShowLangModal(true);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-sm text-zinc-100 hover:bg-white/[0.06]"
                    >
                      <Languages className="h-4 w-4 text-zinc-400" aria-hidden="true" />
                      Language ({myLangOption.name})
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onToggleAutoSaveImages(!autoSaveImages);
                      setMenuOpen(false);
                    }}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2.5 px-4 text-left text-sm text-zinc-200 hover:bg-white/[0.06]"
                  >
                    <span className="flex items-center gap-2.5">
                      <Download className="h-4 w-4 text-zinc-400" aria-hidden="true" />
                      Auto-save photos
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        autoSaveImages ? 'text-teal-300/90' : 'text-zinc-500'
                      }`}
                    >
                      {autoSaveImages ? 'On' : 'Off'}
                    </span>
                  </button>

                  {!isConnected && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onReconnect();
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-sm text-zinc-200 hover:bg-white/[0.06]"
                    >
                      <RefreshCw className="h-4 w-4 text-zinc-400" aria-hidden="true" />
                      Reconnect
                    </button>
                  )}

                  {thread.messages.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmAction('clear');
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-sm text-zinc-200 hover:bg-white/[0.06]"
                    >
                      <Trash2 className="h-4 w-4 text-zinc-400" aria-hidden="true" />
                      Clear chat
                    </button>
                  )}

                  {!isInstalled && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onRequestInstall();
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-sm text-zinc-200 hover:bg-white/[0.06]"
                    >
                      <Download className="h-4 w-4 text-zinc-400" aria-hidden="true" />
                      Install to save history
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmAction('leave');
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 px-4 text-left text-sm text-rose-300/90 hover:bg-rose-500/10"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    {isGuestLocked ? 'Leave & erase' : 'Delete chat'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Center Content: Mandatory Language Selection Gate OR Live Translated Chat */}
      <main
        onClick={() => {
          if (selectedMsgId) setSelectedMsgId(null);
        }}
        className="flex-1 overflow-y-auto px-4 py-5 sm:px-6"
      >
        {needsLanguage ? (
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center py-4">
            {thread.messages.length > 0 && (
              <p className="mb-3 text-center text-xs font-medium text-violet-300/80 tabular-nums">
                {thread.messages.length === 1
                  ? '1 message received — choose your language to read it'
                  : `${thread.messages.length} messages received — choose your language to read them`}
              </p>
            )}
            <LanguagePicker
              selectedCode={null}
              onSelect={handleLanguagePick}
              peerName={thread.peerName}
            />
          </div>
        ) : (
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-end gap-2.5">
            {thread.messages.length === 0 ? (
              <div className="my-auto py-12 text-center">
                <p className="text-sm font-medium text-white">
                  {isConnected
                    ? `Connected directly with ${thread.peerName}`
                    : isConnecting
                      ? `Connecting to ${thread.peerName}…`
                      : `${thread.peerName} is offline`}
                </p>
                <p className="mx-auto mt-1.5 max-w-sm text-xs leading-relaxed text-zinc-400">
                  {!isConnected && !isConnecting
                    ? `Send messages or photos now—they’ll deliver automatically as soon as ${thread.peerName} comes online.`
                    : errorHint ||
                      `Type in any language—every message you send or receive will appear here in ${myLangOption.name}.`}
                </p>
                {(slowConnect || connectionState === 'disconnected' || connectionState === 'error') && (
                  <button
                    type="button"
                    onClick={onReconnect}
                    className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/15 bg-[#12121B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#1A1A26]"
                  >
                    <RefreshCw className="h-4 w-4 text-zinc-300" aria-hidden="true" />
                    Retry connection
                  </button>
                )}
              </div>
            ) : (
              <>
                <p className="mb-4 text-center text-xs text-zinc-500">
                  Showing chat in {myLangOption.name} ·{' '}
                  {isInstalled ? 'Saved on this device' : 'Disappears on exit'} · Tap a message for
                  options
                </p>

                {thread.messages.map((msg) => {
                  const mine = msg.sender === 'me';
                  const isSelected = selectedMsgId === msg.id;

                  if (msg.kind === 'image') {
                    const imgSrc = msg.imageUrl || msg.imageThumb;
                    const aspectRatio =
                      msg.imageWidth && msg.imageHeight
                        ? `${msg.imageWidth} / ${msg.imageHeight}`
                        : '4 / 3';
                    const isSaving = savingId === msg.id;

                    return (
                      <div
                        key={msg.id}
                        className={`flex ${mine ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`group w-[72%] max-w-[276px] overflow-hidden rounded-2xl border sm:max-w-[300px] ${
                            mine
                              ? 'rounded-br-md border-violet-400/20 bg-[#1B1524]'
                              : 'rounded-bl-md border-white/[0.08] bg-[#14141A]'
                          } ${isSelected ? 'ring-2 ring-violet-300/45 ring-offset-2 ring-offset-[#07070A]' : ''}`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setLightboxId(msg.id);
                            }}
                            style={{ aspectRatio }}
                            className="relative block max-h-[290px] w-full overflow-hidden bg-[#0B0B10] text-left focus-visible:outline-none"
                          >
                            {imgSrc ? (
                              <img
                                src={imgSrc}
                                alt={msg.imageName || 'Shared photo'}
                                loading="lazy"
                                className={`h-full w-full object-cover transition-opacity ${
                                  msg.transferring ? 'opacity-80' : 'opacity-100'
                                }`}
                              />
                            ) : (
                              <div className="flex h-36 w-full items-center justify-center text-xs text-zinc-500">
                                Photo unavailable
                              </div>
                            )}

                            {msg.transferring && (
                              <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded-lg bg-black/65 px-2.5 py-1 text-[11px] font-medium text-zinc-100 backdrop-blur-sm">
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                <span>{mine ? 'Sending…' : 'Receiving…'}</span>
                              </div>
                            )}

                            {msg.transferFailed && (
                              <div className="absolute left-2.5 top-2.5 rounded-lg bg-rose-950/85 px-2.5 py-1 text-[11px] font-medium text-rose-200">
                                Failed
                              </div>
                            )}
                          </button>

                          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] tabular-nums text-zinc-400">
                            <div className="flex items-center gap-1">
                              {!mine && !msg.transferring && !msg.transferFailed && (
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleTriggerSaveImage(msg.id);
                                  }}
                                  className={`inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-colors ${
                                    msg.savedToDevice
                                      ? 'bg-white/[0.05] text-teal-300/85 hover:bg-white/[0.09]'
                                      : 'bg-violet-800/45 text-violet-100 hover:bg-violet-700/55'
                                  }`}
                                >
                                  {isSaving ? (
                                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                  ) : msg.savedToDevice ? (
                                    <Check className="h-3 w-3" aria-hidden="true" />
                                  ) : (
                                    <Download className="h-3 w-3" aria-hidden="true" />
                                  )}
                                  <span>{msg.savedToDevice ? 'Saved' : 'Save'}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedMsgId(isSelected ? null : msg.id);
                                }}
                                aria-label="Photo options"
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-zinc-100"
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span>{formatMessageTime(msg.ts)}</span>
                              {mine && msg.status === 'sending' && (
                                <Clock className="h-3 w-3" aria-label="Sending" />
                              )}
                              {mine && msg.status === 'sent' && (
                                <Check className="h-3.5 w-3.5" aria-label="Sent" />
                              )}
                              {mine && msg.status === 'delivered' && (
                                <CheckCheck
                                  className="h-3.5 w-3.5 text-teal-300/80"
                                  aria-label="Delivered"
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const raw = msg.rawText || msg.text;
                  const showingOriginal = Boolean(revealedIds[msg.id]);
                  const displayed = showingOriginal ? raw : msg.text;
                  const dir = !showingOriginal && !msg.translationFailed && targetIsRtl ? 'rtl' : 'auto';

                  return (
                    <div
                      key={msg.id}
                      className={`flex ${mine ? 'justify-end' : 'justify-start'}`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedMsgId(isSelected ? null : msg.id);
                        }}
                        className={`group max-w-[82%] rounded-2xl px-4 py-2.5 text-left text-[15px] leading-relaxed transition-transform active:scale-[0.99] sm:max-w-[70%] ${
                          mine
                            ? 'rounded-br-md border border-violet-400/20 bg-[#1F182B] text-zinc-100'
                            : 'rounded-bl-md border border-white/[0.08] bg-[#14141A] text-zinc-100'
                        } ${isSelected ? 'ring-2 ring-violet-300/45 ring-offset-2 ring-offset-[#07070A]' : ''}`}
                      >
                        <span
                          dir={dir}
                          className={`block whitespace-pre-wrap break-words ${
                            msg.translating ? 'opacity-75' : ''
                          }`}
                        >
                          {displayed}
                        </span>
                        <span className="mt-1 flex items-center justify-end gap-1.5 text-[11px] tabular-nums text-zinc-400">
                          {msg.translating && <span>Translating…</span>}
                          {!msg.translating && (showingOriginal || msg.translationFailed) && (
                            <span>Original</span>
                          )}
                          <span>{formatMessageTime(msg.ts)}</span>
                          {mine && msg.status === 'sending' && (
                            <Clock className="h-3 w-3" aria-label="Sending" />
                          )}
                          {mine && msg.status === 'sent' && (
                            <Check className="h-3.5 w-3.5" aria-label="Sent" />
                          )}
                          {mine && msg.status === 'delivered' && (
                            <CheckCheck className="h-3.5 w-3.5 text-teal-300/80" aria-label="Delivered" />
                          )}
                        </span>
                      </button>
                    </div>
                  );
                })}

                {(connectionState === 'disconnected' || connectionState === 'error') && (
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-400">
                    <span>{errorHint || 'Peer disconnected.'}</span>
                    <button
                      type="button"
                      onClick={onReconnect}
                      className="font-medium text-violet-300/85 underline underline-offset-2 hover:text-violet-200"
                    >
                      Reconnect
                    </button>
                  </div>
                )}
              </>
            )}
            <div ref={listEndRef} />
          </div>
        )}
      </main>

      {/* Drag & Drop Photo Overlay */}
      {isDraggingFiles && !needsLanguage && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[#07070A]/85 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-2 rounded-3xl border border-dashed border-violet-400/40 bg-[#12121A] px-8 py-6 text-center">
            <ImagePlus className="h-8 w-8 text-violet-300/85" aria-hidden="true" />
            <p className="text-sm font-medium text-zinc-100">Drop photos to send</p>
            <p className="text-xs text-zinc-400">Select as many images as you want</p>
          </div>
        </div>
      )}

      {/* Selected Message Action Bar */}
      {selectedMsg && !needsLanguage && (
        <div className="shrink-0 border-t border-white/10 bg-[#0E0E15] px-4 py-2.5 sm:px-6">
          <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {selectedMsg.kind === 'image' ? (
                <button
                  type="button"
                  onClick={() => {
                    void handleTriggerSaveImage(selectedMsg.id);
                    setSelectedMsgId(null);
                  }}
                  className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-violet-400/20 bg-[#1F182B] px-3 text-xs font-medium text-violet-100 hover:bg-[#271F36] whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5 text-violet-300/80" aria-hidden="true" />
                  Save to gallery
                </button>
              ) : (
                <>
                  {selectedHasDiff && (
                    <button
                      type="button"
                      onClick={() =>
                        setRevealedIds((prev) => ({
                          ...prev,
                          [selectedMsg.id]: !prev[selectedMsg.id],
                        }))
                      }
                      className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-violet-400/20 bg-[#1F182B] px-3 text-xs font-medium text-violet-100 hover:bg-[#271F36] whitespace-nowrap"
                    >
                      <Languages className="h-3.5 w-3.5 text-violet-300/80" aria-hidden="true" />
                      {selectedShowingOriginal ? 'Show translated' : 'Show original'}
                    </button>
                  )}

                  {selectedMsg.translationFailed && (
                    <button
                      type="button"
                      onClick={() => {
                        onRetryTranslate(selectedMsg.id);
                        setSelectedMsgId(null);
                      }}
                      className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-400/20 bg-amber-900/30 px-3 text-xs font-medium text-amber-100 hover:bg-amber-900/45 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-amber-300/80" aria-hidden="true" />
                      Retry translate
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      handleCopyMessage(
                        selectedMsg.id,
                        selectedShowingOriginal ? selectedRaw : selectedMsg.text
                      )
                    }
                    className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#17171E] px-3 text-xs font-medium text-zinc-200 hover:bg-[#20202A] whitespace-nowrap"
                  >
                    {copiedId === selectedMsg.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-300/85" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                        Copy
                      </>
                    )}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  onDeleteMessage(selectedMsg.id, false);
                  setSelectedMsgId(null);
                }}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-400/20 bg-rose-950/60 px-3 text-xs font-medium text-rose-200 hover:bg-rose-900/60 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete for me
              </button>

              {selectedMsg.sender === 'me' && isConnected && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteMessage(selectedMsg.id, true);
                    setSelectedMsgId(null);
                  }}
                  className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-400/25 bg-rose-900/80 px-3 text-xs font-medium text-rose-50 hover:bg-rose-800/80 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete for both
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSelectedMsgId(null)}
              aria-label="Cancel selection"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Bottom Message Composer (locked until user picks a language) */}
      <footer className="pb-safe shrink-0 border-t border-white/10 bg-[#0B0B10]">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            handlePickFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="mx-auto flex w-full max-w-3xl items-end gap-2 px-3 py-2.5 sm:px-6">
          <button
            type="button"
            disabled={needsLanguage}
            onClick={() => fileInputRef.current?.click()}
            aria-label="Send photos"
            title="Send photos"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/12 bg-[#14141A] text-zinc-300 transition-colors hover:border-violet-400/35 hover:bg-[#1B1B24] hover:text-white active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
          >
            <ImagePlus className="h-5 w-5" aria-hidden="true" />
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            disabled={needsLanguage}
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              needsLanguage
                ? 'Choose your language above to chat…'
                : `Write or send photos (${myLangOption.name})…`
            }
            className="max-h-28 min-h-[44px] flex-1 resize-none rounded-2xl border border-white/12 bg-[#14141A] px-4 py-2.5 text-[15px] leading-snug text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-violet-400/40 focus:ring-2 focus:ring-violet-400/15 disabled:cursor-not-allowed disabled:opacity-50"
          />
          <button
            type="button"
            onClick={handleSend}
            disabled={needsLanguage || !draft.trim()}
            aria-label="Send message"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-violet-400/25 bg-violet-800/80 text-violet-50 transition-colors hover:bg-violet-700/80 active:scale-95 disabled:border-white/5 disabled:bg-zinc-800/90 disabled:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
          >
            <ArrowUp className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </footer>

      {/* Fullscreen Photo Lightbox */}
      {lightboxMsg && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex flex-col bg-[#050507]/95 backdrop-blur-md"
          onClick={() => setLightboxId(null)}
        >
          <div
            className="pt-safe flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 sm:px-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setLightboxId(null)}
                aria-label="Close photo"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-zinc-300 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-zinc-100">
                  {lightboxMsg.sender === 'me' ? 'You' : thread.peerName}
                </p>
                <p className="text-xs text-zinc-400">{formatMessageTime(lightboxMsg.ts)}</p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={savingId === lightboxMsg.id}
                onClick={() => void handleTriggerSaveImage(lightboxMsg.id)}
                className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-violet-400/25 bg-[#1F182B] px-3.5 text-xs font-medium text-violet-100 hover:bg-[#271F36] whitespace-nowrap"
              >
                {savingId === lightboxMsg.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : lightboxMsg.savedToDevice ? (
                  <Check className="h-3.5 w-3.5 text-teal-300/85" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
                )}
                <span>{lightboxMsg.savedToDevice ? 'Save again' : 'Save to gallery'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const idToDel = lightboxMsg.id;
                  setLightboxId(null);
                  onDeleteMessage(idToDel, false);
                }}
                aria-label="Delete photo"
                className="flex h-10 w-10 items-center justify-center rounded-xl text-rose-300/90 hover:bg-rose-500/15"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="relative flex flex-1 items-center justify-center p-4">
            {lightboxIndex > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxId(imageMessages[lightboxIndex - 1].id);
                }}
                aria-label="Previous photo"
                className="absolute left-3 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white hover:bg-black/80"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
            )}

            <img
              src={lightboxMsg.imageUrl || lightboxMsg.imageThumb}
              alt={lightboxMsg.imageName || 'Shared photo'}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[82vh] max-w-full rounded-xl object-contain"
            />

            {lightboxIndex < imageMessages.length - 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxId(imageMessages[lightboxIndex + 1].id);
                }}
                aria-label="Next photo"
                className="absolute right-3 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white hover:bg-black/80"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Language Switcher Modal */}
      {showLangModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => setShowLangModal(false)}
        >
          <div className="w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <LanguagePicker
              selectedCode={myLanguage}
              onSelect={handleLanguagePick}
              onClose={() => setShowLangModal(false)}
              peerName={thread.peerName}
            />
          </div>
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => setConfirmAction(null)}
        >
          <div
            className="w-full max-w-sm rounded-3xl border border-white/15 bg-[#0F0F16] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-display text-lg font-semibold text-white">
              {confirmAction === 'clear'
                ? 'Clear messages?'
                : isGuestLocked
                  ? 'Leave and erase chat?'
                  : 'Delete this chat?'}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
              {confirmAction === 'clear'
                ? 'Remove all messages currently shown in this conversation.'
                : 'This closes the direct connection and removes all messages from this device.'}
            </p>

            <div className="mt-5 flex flex-col gap-2">
              {confirmAction === 'clear' ? (
                <>
                  {isConnected && (
                    <button
                      type="button"
                      onClick={() => {
                        onClearMessages(true);
                        setConfirmAction(null);
                      }}
                      className="min-h-[44px] w-full rounded-xl border border-rose-400/25 bg-rose-900/80 px-4 text-sm font-medium text-rose-50 hover:bg-rose-800/80"
                    >
                      Clear for both
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onClearMessages(false);
                      setConfirmAction(null);
                    }}
                    className="min-h-[44px] w-full rounded-xl bg-white/10 px-4 text-sm font-medium text-zinc-100 hover:bg-white/15"
                  >
                    Clear for me
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmAction(null);
                    onLeaveAndErase();
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-rose-400/25 bg-rose-900/80 px-4 text-sm font-medium text-rose-50 hover:bg-rose-800/80"
                >
                  {isGuestLocked ? 'Leave & erase' : 'Delete chat'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-[44px] w-full rounded-xl px-4 text-sm font-medium text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
