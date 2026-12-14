import {
  fetchPushSubscriptionFromGun,
  publishPushSubscriptionToGun,
  removePushSubscriptionFromGun,
} from './gunRelay';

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

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function getReadyServiceWorker(timeoutMs = 900): Promise<ServiceWorkerRegistration | null> {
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

export async function fetchServerPushConfig(): Promise<{
  configured: boolean;
  publicKey: string | null;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { configured: false, publicKey: null };
  }
  try {
    const res = await fetch('/api/push-config', { cache: 'no-store' });
    if (!res.ok) return { configured: false, publicKey: null };
    const data = (await res.json()) as { configured?: unknown; publicKey?: unknown };
    const configured = Boolean(data.configured) && typeof data.publicKey === 'string' && Boolean(data.publicKey);
    return {
      configured,
      publicKey: configured ? (data.publicKey as string) : null,
    };
  } catch {
    return { configured: false, publicKey: null };
  }
}

export async function ensureWebPushSubscription(
  username?: string | null
): Promise<{ subscribed: boolean; serverConfigured: boolean }> {
  if (!isNotificationsActive()) {
    return { subscribed: false, serverConfigured: false };
  }

  const config = await fetchServerPushConfig();
  if (!config.configured || !config.publicKey) {
    return { subscribed: false, serverConfigured: false };
  }

  const reg = await getReadyServiceWorker(1400);
  if (!reg || !('pushManager' in reg)) {
    return { subscribed: false, serverConfigured: true };
  }

  try {
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      });
    }
    const json = sub.toJSON();
    if (username) {
      void publishPushSubscriptionToGun(username, json);
    }
    return { subscribed: true, serverConfigured: true };
  } catch {
    return { subscribed: false, serverConfigured: true };
  }
}

export async function clearWebPushSubscription(username?: string | null): Promise<void> {
  const reg = await getReadyServiceWorker(800);
  if (reg && 'pushManager' in reg) {
    try {
      const sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
    } catch {
      // Ignore unsubscribe errors
    }
  }
  if (username) {
    void removePushSubscriptionFromGun(username);
  }
}

export async function sendRemoteWebPush(params: {
  toUsername: string;
  title: string;
  body: string;
  peerId: string;
  kind: 'text' | 'image';
}): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const cleanUser = params.toUsername.trim().toLowerCase();
  if (!cleanUser) return;

  try {
    const subscription = await fetchPushSubscriptionFromGun(cleanUser);
    if (!subscription) return;

    const res = await fetch('/api/send-push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription,
        payload: {
          title: params.title,
          body: params.kind === 'image' ? 'Sent you a photo' : params.body,
          peerId: params.peerId,
          kind: params.kind,
        },
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { expired?: boolean };
      if (data.expired) {
        void removePushSubscriptionFromGun(cleanUser);
      }
    }
  } catch {
    // Ignore transient push errors; GunDB + WebRTC delivery remains primary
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
  enable: boolean,
  username?: string | null
): Promise<{
  enabled: boolean;
  permission: NotifPermissionState;
  serverConfigured: boolean;
  pushSubscribed: boolean;
}> {
  if (!enable) {
    saveNotificationEnabled(false);
    await clearWebPushSubscription(username);
    return {
      enabled: false,
      permission: getNotificationPermission(),
      serverConfigured: false,
      pushSubscribed: false,
    };
  }

  if (typeof Notification === 'undefined') {
    saveNotificationEnabled(false);
    return {
      enabled: false,
      permission: 'unsupported',
      serverConfigured: false,
      pushSubscribed: false,
    };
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
    return {
      enabled: false,
      permission: perm,
      serverConfigured: false,
      pushSubscribed: false,
    };
  }

  saveNotificationEnabled(true);
  void registerBackgroundSync();
  const pushRes = await ensureWebPushSubscription(username);

  await dispatchSystemNotification('BlinkQR Notifications On', {
    body: pushRes.subscribed
      ? 'Background Web Push active — alerts arrive even when app is closed.'
      : 'New chats & photos will appear here in your notification tray.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: 'blinkqr-notifications-enabled',
    renotify: true,
    data: { url: '/' },
  });

  return {
    enabled: true,
    permission: 'granted',
    serverConfigured: pushRes.serverConfigured,
    pushSubscribed: pushRes.subscribed,
  };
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
