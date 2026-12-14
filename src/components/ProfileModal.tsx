import {
  Bell,
  CheckCircle2,
  Loader2,
  LogIn,
  LogOut,
  Trash2,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { UsernameCheckResult } from '../hooks/useUserProfile';
import type { UserProfile } from '../types';
import { getAvatarGradient, getInitials } from '../utils/chatStorage';
import { normalizeUsername } from '../utils/userDirectory';

interface ProfileModalProps {
  currentUser: UserProfile | null;
  localSavedProfiles: UserProfile[];
  onClose: () => void;
  onCheckUsername: (username: string, excludeCurrent?: boolean) => Promise<UsernameCheckResult>;
  onCreateProfile: (
    username: string,
    displayName?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onSignIn: (username: string) => Promise<{ ok: boolean; error?: string }>;
  onUpdateProfile: (
    username: string,
    displayName: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onLogout: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
}

export function ProfileModal({
  currentUser,
  localSavedProfiles,
  onClose,
  onCheckUsername,
  onCreateProfile,
  onSignIn,
  onUpdateProfile,
  onLogout,
  onDeleteAccount,
}: ProfileModalProps) {
  const [authMode, setAuthMode] = useState<'create' | 'signin'>('create');
  const [usernameInput, setUsernameInput] = useState(currentUser?.username || '');
  const [displayNameInput, setDisplayNameInput] = useState(currentUser?.displayName || '');
  const [checking, setChecking] = useState(false);
  const [availability, setAvailability] = useState<UsernameCheckResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(
    () =>
      typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  useEffect(() => {
    setUsernameInput(currentUser?.username || '');
    setDisplayNameInput(currentUser?.displayName || '');
    setFormError(null);
    setFormSuccess(null);
    setConfirmDelete(false);
    setAvailability(null);
  }, [currentUser]);

  // Live uniqueness check when creating or editing username
  useEffect(() => {
    if (!currentUser && authMode === 'signin') {
      setAvailability(null);
      setChecking(false);
      return;
    }

    const clean = normalizeUsername(usernameInput);
    if (!usernameInput.trim()) {
      setAvailability(null);
      setChecking(false);
      return;
    }
    if (currentUser && clean === currentUser.username) {
      setAvailability({ available: true, normalized: clean });
      setChecking(false);
      return;
    }

    let cancelled = false;
    setChecking(true);
    const timer = window.setTimeout(() => {
      void onCheckUsername(usernameInput, Boolean(currentUser)).then((res) => {
        if (!cancelled) {
          setAvailability(res);
          setChecking(false);
        }
      });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [usernameInput, authMode, currentUser, onCheckUsername]);

  const handleCreateOrUpdate = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);
    setSubmitting(true);
    try {
      if (currentUser) {
        const res = await onUpdateProfile(usernameInput, displayNameInput);
        if (!res.ok) {
          setFormError(res.error || 'Could not update profile.');
        } else {
          setFormSuccess('Profile updated.');
        }
      } else if (authMode === 'create') {
        const res = await onCreateProfile(usernameInput, displayNameInput);
        if (!res.ok) {
          setFormError(res.error || 'Could not create profile.');
        } else {
          onClose();
        }
      } else {
        const res = await onSignIn(usernameInput);
        if (!res.ok) {
          setFormError(res.error || 'Could not sign in.');
        } else {
          onClose();
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
    } catch {
      // Ignore browser permission prompt failure
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-white/15 bg-[#0F0F16] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            {currentUser ? (
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-gradient-to-br text-sm font-semibold text-white ${getAvatarGradient(
                  currentUser.peerId
                )}`}
              >
                {getInitials(currentUser.displayName)}
              </div>
            ) : (
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-violet-400/25 bg-[#1B1526] text-violet-300">
                <UserPlus className="h-5 w-5" aria-hidden="true" />
              </div>
            )}
            <div>
              <h2 id="profile-modal-title" className="font-display text-lg font-semibold text-white">
                {currentUser ? 'Your Profile' : authMode === 'create' ? 'Create Profile' : 'Sign In'}
              </h2>
              <p className="text-xs text-zinc-400">
                {currentUser
                  ? `@${currentUser.username} · Global unique handle`
                  : 'Pick a unique username so people can find and message you'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 -mt-2 flex h-10 w-10 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {!currentUser && (
          <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-2xl border border-white/10 bg-[#0A0A0F] p-1">
            <button
              type="button"
              onClick={() => {
                setAuthMode('create');
                setFormError(null);
              }}
              className={`min-h-[38px] rounded-xl text-xs font-medium transition-colors ${
                authMode === 'create'
                  ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Create New
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('signin');
                setFormError(null);
              }}
              className={`min-h-[38px] rounded-xl text-xs font-medium transition-colors ${
                authMode === 'signin'
                  ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Sign In
            </button>
          </div>
        )}

        {!currentUser && authMode === 'signin' && localSavedProfiles.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-medium text-zinc-400">Saved on this device</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {localSavedProfiles.map((prof) => (
                <button
                  key={prof.username}
                  type="button"
                  onClick={async () => {
                    setSubmitting(true);
                    const res = await onSignIn(prof.username);
                    setSubmitting(false);
                    if (res.ok) onClose();
                    else setFormError(res.error || 'Failed to sign in.');
                  }}
                  className="flex items-center gap-2 rounded-xl border border-white/12 bg-[#161622] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:border-violet-400/40 hover:bg-[#1E1E2E]"
                >
                  <LogIn className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
                  <span>@{prof.username}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleCreateOrUpdate} className="mt-4 space-y-3.5">
          <div>
            <label htmlFor="profile-username" className="block text-xs font-medium text-zinc-300">
              Username (unique)
            </label>
            <div className="relative mt-1.5">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-zinc-500">
                @
              </span>
              <input
                id="profile-username"
                type="text"
                value={usernameInput}
                onChange={(e) => {
                  setUsernameInput(e.target.value.replace(/\s+/g, ''));
                  setFormError(null);
                  setFormSuccess(null);
                }}
                maxLength={20}
                autoComplete="username"
                placeholder="e.g. rohit_99"
                className="h-11 w-full rounded-xl border border-white/15 bg-[#151520] pl-8 pr-10 text-sm text-white placeholder:text-zinc-500 outline-none focus:border-fuchsia-400 focus:ring-2 focus:ring-fuchsia-500/25"
              />
              <div className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2">
                {checking && <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />}
                {!checking && availability?.available && (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                )}
                {!checking && availability && !availability.available && (
                  <XCircle className="h-4 w-4 text-rose-400" />
                )}
              </div>
            </div>
            {(currentUser || authMode === 'create') && availability && (
              <p
                className={`mt-1.5 text-xs ${
                  availability.available ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {availability.available
                  ? `@${availability.normalized} is available`
                  : availability.reason}
              </p>
            )}
          </div>

          {(currentUser || authMode === 'create') && (
            <div>
              <label htmlFor="profile-display-name" className="block text-xs font-medium text-zinc-300">
                Display name (optional)
              </label>
              <input
                id="profile-display-name"
                type="text"
                value={displayNameInput}
                onChange={(e) => {
                  setDisplayNameInput(e.target.value);
                  setFormError(null);
                  setFormSuccess(null);
                }}
                maxLength={28}
                placeholder="How your name appears in chats"
                className="mt-1.5 h-11 w-full rounded-xl border border-white/15 bg-[#151520] px-3.5 text-sm text-white placeholder:text-zinc-500 outline-none focus:border-fuchsia-400 focus:ring-2 focus:ring-fuchsia-500/25"
              />
            </div>
          )}

          {formError && (
            <p role="alert" className="rounded-xl border border-rose-500/25 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
              {formError}
            </p>
          )}
          {formSuccess && (
            <p className="rounded-xl border border-emerald-500/25 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-300">
              {formSuccess}
            </p>
          )}

          <button
            type="submit"
            disabled={
              submitting ||
              checking ||
              !usernameInput.trim() ||
              ((currentUser !== null || authMode === 'create') &&
                Boolean(availability && !availability.available))
            }
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 via-fuchsia-500 to-rose-500 px-4 text-sm font-semibold text-white transition-opacity hover:opacity-95 disabled:opacity-45"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : currentUser ? (
              <>
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                Update profile
              </>
            ) : authMode === 'create' ? (
              'Create profile'
            ) : (
              'Sign in'
            )}
          </button>
        </form>

        {currentUser && (
          <div className="mt-5 space-y-2.5 border-t border-white/10 pt-4">
            {notifPermission !== 'unsupported' && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#14141D] px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-zinc-100">Background delivery alerts</p>
                  <p className="text-[11px] text-zinc-400">
                    {notifPermission === 'granted'
                      ? 'Active — alerts arrive when data turns on'
                      : 'Get notified for offline messages & photos'}
                  </p>
                </div>
                {notifPermission === 'granted' ? (
                  <span className="shrink-0 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                    On
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleRequestNotifications()}
                    className="flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-violet-400/25 bg-violet-900/50 px-2.5 text-xs font-medium text-violet-100 hover:bg-violet-800/60"
                  >
                    <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                    Enable
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={async () => {
                await onLogout();
                onClose();
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#161621] px-4 text-sm font-medium text-zinc-100 transition-colors hover:bg-white/10"
            >
              <LogOut className="h-4 w-4 text-zinc-300" aria-hidden="true" />
              Log out
            </button>

            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-rose-500/20 bg-rose-950/35 px-4 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-950/60"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Delete account permanently
              </button>
            ) : (
              <div className="rounded-2xl border border-rose-500/30 bg-[#1B1016] p-3.5">
                <p className="text-xs leading-relaxed text-zinc-200">
                  This removes your profile <span className="font-semibold">@{currentUser.username}</span> and clears all your chats. Pending messages & photos already sent to offline users will still deliver when they come online.
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="min-h-[38px] flex-1 rounded-xl bg-white/10 text-xs font-medium text-zinc-200 hover:bg-white/15"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onDeleteAccount();
                      onClose();
                    }}
                    className="min-h-[38px] flex-1 rounded-xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-500"
                  >
                    Delete my account
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
