const CACHE_NAME = 'agenda-pascom-pwa-v6';
const DB_NAME = 'pascom-reminders-db';
const STORE_NAME = 'reminders';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.allSettled(
        APP_SHELL.map((url) =>
          cache.add(url).catch((err) => {
            console.warn('[SW] Falha ao armazenar recurso no cache:', url, err);
          })
        )
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', clone));
          return response;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      const fetchPromise = fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseClone));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});

function openRemindersDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveReminderInSW(reminder) {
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
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const allReminders = await new Promise((resolve) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });

    const now = Date.now();
    for (const item of allReminders) {
      if (!item.fired && item.triggerAt <= now) {
        item.fired = true;
        store.put(item);
        await self.registration.showNotification(item.title, {
          body: item.body,
          icon: './icon-192.png',
          badge: './icon-192.png',
          vibrate: [250, 100, 250],
          tag: 'pascom-reminder-' + item.id,
          renotify: true,
          requireInteraction: true
        });
      }
    }
  } catch (err) {
    console.warn('[SW] Erro ao verificar lembretes:', err);
  }
}

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SCHEDULE_REMINDER' && event.data.reminder) {
    event.waitUntil(
      saveReminderInSW(event.data.reminder).then(() => checkAndFireDueReminders())
    );
  } else if (event.data.type === 'CHECK_REMINDERS') {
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
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./');
      }
    })
  );
});
