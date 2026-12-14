const NOTIF_ENABLED_KEY = 'blinkqr_notif_enabled_v1';
const MAILBOX_DB = 'blinkqr_mailbox_v1';
const DEVICE_STATE_STORE = 'device_state';

export type NotifPermissionState = NotificationPermission | 'unsupported';

export function getNotificationPermission(): NotifPermissionState {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

export function loadNotificationEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(NOTIF_ENABLED_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return typeof Notification !== 'undefined' && Notification.permission === 'granted';
  } catch {
    return false;
  }
}

export function isNotificationsActive(): boolean {
  return (
    typeof Notification !== 'undefined' &&
    Notification.permission === 'granted' &&
    loadNotificationEnabled()
  );
}

async function syncNotificationFlagToIdb(enabled: boolean): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(MAILBOX_DB, 1);
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains(DEVICE_STATE_STORE)) {
            db.close();
            resolve();
            return;
          }
          const tx = db.transaction(DEVICE_STATE_STORE, 'readwrite');
          tx.objectStore(DEVICE_STATE_STORE).put({
            key: 'notificationsEnabled',
            value: enabled,
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      };
      req.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB errors
  }
}

export function saveNotificationEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(NOTIF_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota errors
  }
  void syncNotificationFlagToIdb(enabled);
}

async function getReadyServiceWorker(timeoutMs = 800): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing?.active) return existing;
    const ready = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs)),
    ]);
    return ready;
  } catch {
    return null;
  }
}

async function registerBackgroundSync(): Promise<void> {
  const reg = await getReadyServiceWorker(1200);
  if (!reg) return;
  const extended = reg as ServiceWorkerRegistration & {
    sync?: { register: (tag: string) => Promise<void> };
    periodicSync?: { register: (tag: string, opts?: { minInterval: number }) => Promise<void> };
  };
  try {
    if (extended.sync) {
      await extended.sync.register('blinkqr-deliver-mailbox');
    }
  } catch {
    // Ignore unsupported Sync errors
  }
  try {
    if (extended.periodicSync) {
      await extended.periodicSync.register('blinkqr-deliver-mailbox', {
        minInterval: 60 * 1000,
      });
    }
  } catch {
    // Ignore PeriodicSync permission denial
  }
}

async function dispatchSystemNotification(
  title: string,
  options: NotificationOptions & { vibrate?: number[]; renotify?: boolean },
  openPeerId?: string
): Promise<void> {
  const reg = await getReadyServiceWorker(700);
  if (reg && typeof reg.showNotification === 'function') {
    try {
      await reg.showNotification(title, options);
      return;
    } catch {
      // Fall through to window Notification fallback
    }
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const n = new Notification(title, options);
      n.onclick = () => {
        try {
          window.focus();
        } catch {
          // Ignore focus errors
        }
        if (openPeerId) {
          window.dispatchEvent(
            new CustomEvent('blinkqr:open-chat', { detail: { peerId: openPeerId } })
          );
        }
        n.close();
      };
    } catch {
      // Ignore fallback Notification restriction on strict Android webviews
    }
  }
}

export async function toggleSystemNotifications(
  enable: boolean
): Promise<{ enabled: boolean; permission: NotifPermissionState }> {
  if (!enable) {
    saveNotificationEnabled(false);
    return { enabled: false, permission: getNotificationPermission() };
  }

  if (typeof Notification === 'undefined') {
    saveNotificationEnabled(false);
    return { enabled: false, permission: 'unsupported' };
  }

  let perm: NotificationPermission = Notification.permission;
  if (perm !== 'granted') {
    try {
      perm = await Notification.requestPermission();
    } catch {
      perm = Notification.permission;
    }
  }

  if (perm !== 'granted') {
    saveNotificationEnabled(false);
    return { enabled: false, permission: perm };
  }

  saveNotificationEnabled(true);
  void registerBackgroundSync();

  await dispatchSystemNotification('BlinkQR Notifications On', {
    body: 'New chats & photos will appear here in your notification tray.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: 'blinkqr-notifications-enabled',
    renotify: true,
    data: { url: '/' },
  });

  return { enabled: true, permission: 'granted' };
}

export async function showChatSystemNotification(params: {
  peerId: string;
  senderName: string;
  body: string;
  kind: 'text' | 'image';
}): Promise<void> {
  if (!isNotificationsActive()) return;

  const preview =
    params.kind === 'image'
      ? 'Sent you a photo'
      : params.body.trim().slice(0, 140) || 'Sent a message';

  await dispatchSystemNotification(
    params.senderName || 'New message',
    {
      body: preview,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: `blinkqr-chat-${params.peerId}`,
      renotify: true,
      vibrate: [160, 70, 160],
      data: {
        url: `/?openChat=${encodeURIComponent(params.peerId)}`,
        peerId: params.peerId,
      },
    },
    params.peerId
  );
}
