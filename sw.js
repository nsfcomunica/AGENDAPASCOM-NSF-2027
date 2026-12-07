const CACHE_NAME = 'agenda-pascom-pwa-v5';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

const DB_NAME = 'pascom_reminders_db';
const STORE_NAME = 'scheduled_alerts';

function openRemindersDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveReminderInDB(reminder) {
  const db = await openRemindersDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(reminder);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function checkAndFireDueReminders() {
  try {
    const db = await openRemindersDB();
    const allReminders = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    const now = Date.now();
    for (const item of allReminders) {
      if (!item.fired && item.triggerAt <= now) {
        await self.registration.showNotification(item.title, {
          body: item.body,
          icon: './icon-192.png',
          badge: './icon-192.png',
          vibrate: [250, 100, 250, 100, 250],
          tag: 'pascom-alert-' + item.id,
          renotify: true,
          requireInteraction: true,
          data: { url: './' }
        });
        item.fired = true;
        await saveReminderInDB(item);
      }
    }
  } catch (e) {}
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS_TO_CACHE))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
      .then(() => checkAndFireDueReminders())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SCHEDULE_REMINDER' && data.reminder) {
    event.waitUntil((async () => {
      await saveReminderInDB(data.reminder);
      if (data.reminder.triggerAt <= Date.now()) {
        await checkAndFireDueReminders();
      } else if ('showTrigger' in Notification.prototype && typeof TimestampTrigger !== 'undefined') {
        try {
          await self.registration.showNotification(data.reminder.title, {
            body: data.reminder.body,
            icon: './icon-192.png',
            badge: './icon-192.png',
            vibrate: [250, 100, 250],
            tag: 'pascom-alert-' + data.reminder.id,
            showTrigger: new TimestampTrigger(data.reminder.triggerAt),
            data: { url: './' }
          });
        } catch (err) {}
      }
    })());
  } else if (data.type === 'CHECK_REMINDERS') {
    event.waitUntil(checkAndFireDueReminders());
  }
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'pascom-check-reminders') {
    event.waitUntil(checkAndFireDueReminders());
  }
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'pascom-sync-reminders') {
    event.waitUntil(checkAndFireDueReminders());
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('./');
    })
  );
});

self.addEventListener('fetch', (event) => {
  checkAndFireDueReminders();
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200) {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          }).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});