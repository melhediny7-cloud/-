/**
 * Islamic Prayer Times - Professional Service Worker
 * Created by Mohamed Elhediny
 *
 * Handles:
 * 1. Prayer-time notifications (works when app is backgrounded)
 * 2. System push notifications for each Adhan
 * 3. Dhikr reminders every 10 minutes
 * 4. Caching static assets for offline use
 * 5. Opening/focusing app when notification is clicked
 */

const CACHE_NAME = 'prayer-app-v2';
const STATIC_ASSETS = [
  './',
  './index.html',
  './adhan.min.js',
  './adhan_abdulbasit.mp3',
  './adhan_egypt.mp3',
  './adhan_makkah.mp3',
  './adhan.mp3',
  './logo.jpg',
  './manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn('[SW] Some assets could not be cached:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response.ok && event.request.url.startsWith(self.location.origin)) {
          const cloned = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, cloned));
        }
        return response;
      });
    }).catch(() => caches.match('./index.html'))
  );
});

let scheduledPrayers = [];
let prayerCheckInterval = null;
let dhikrInterval = null;
let lastNotifiedPrayer = '';
let lastNotifiedDate = '';
let autoAdhanEnabled = true;

const PRAYER_ICONS = {
  '\u0627\u0644\u0641\u062c\u0631': '\ud83c\udf05',
  '\u0627\u0644\u0634\u0631\u0648\u0642': '\u2600\ufe0f',
  '\u0627\u0644\u0638\u0647\u0631': '\ud83c\udf1e',
  '\u0627\u0644\u0639\u0635\u0631': '\ud83c\udf24\ufe0f',
  '\u0627\u0644\u0645\u063a\u0631\u0628': '\ud83c\udf07',
  '\u0627\u0644\u0639\u0634\u0627\u0621': '\ud83c\udf19'
};

const DHIKR_LIST = [
  '\u0633\u0628\u062d\u0627\u0646 \u0627\u0644\u0644\u0647 \u0648\u0628\u062d\u0645\u062f\u0647\u060c \u0633\u0628\u062d\u0627\u0646 \u0627\u0644\u0644\u0647 \u0627\u0644\u0639\u0638\u064a\u0645',
  '\u0644\u0627 \u0625\u0644\u0647 \u0625\u0644\u0627 \u0627\u0644\u0644\u0647 \u0648\u062d\u062f\u0647 \u0644\u0627 \u0634\u0631\u064a\u0643 \u0644\u0647\u060c \u0644\u0647 \u0627\u0644\u0645\u0644\u0643 \u0648\u0644\u0647 \u0627\u0644\u062d\u0645\u062f \u0648\u0647\u0648 \u0639\u0644\u0649 \u0643\u0644 \u0634\u064a\u0621 \u0642\u062f\u064a\u0631',
  '\u0627\u0644\u0644\u0647\u0645 \u0635\u0644 \u0648\u0633\u0644\u0645 \u0639\u0644\u0649 \u0646\u0628\u064a\u0646\u0627 \u0645\u062d\u0645\u062f',
  '\u0623\u0633\u062a\u063a\u0641\u0631 \u0627\u0644\u0644\u0647 \u0627\u0644\u0639\u0638\u064a\u0645 \u0648\u0623\u062a\u0648\u0628 \u0625\u0644\u064a\u0647',
  '\u0633\u0628\u062d\u0627\u0646 \u0627\u0644\u0644\u0647 - \u0627\u0644\u062d\u0645\u062f \u0644\u0644\u0647 - \u0627\u0644\u0644\u0647 \u0623\u0643\u0628\u0631',
  '\u0644\u0627 \u062d\u0648\u0644 \u0648\u0644\u0627 \u0642\u0648\u0629 \u0625\u0644\u0627 \u0628\u0627\u0644\u0644\u0647 \u0627\u0644\u0639\u0644\u064a \u0627\u0644\u0639\u0638\u064a\u0645',
  '\u0627\u0644\u0644\u0647\u0645 \u0627\u063a\u0641\u0631 \u0644\u064a \u0648\u0627\u0631\u062d\u0645\u0646\u064a \u0648\u0627\u0647\u062f\u0646\u064a \u0648\u0639\u0627\u0641\u0646\u064a \u0648\u0627\u0631\u0632\u0642\u0646\u064a',
  '\u062d\u0633\u0628\u0646\u0627 \u0627\u0644\u0644\u0647 \u0648\u0646\u0639\u0645 \u0627\u0644\u0648\u0643\u064a\u0644'
];

self.addEventListener('message', (event) => {
  const { type, data } = event.data || {};
  switch (type) {
    case 'SCHEDULE_PRAYERS':
      scheduledPrayers = data.prayers || [];
      autoAdhanEnabled = data.autoAdhanEnabled !== false;
      lastNotifiedDate = '';
      startPrayerMonitor();
      break;
    case 'SET_AUTO_ADHAN':
      autoAdhanEnabled = data.enabled;
      break;
    case 'SET_DHIKR':
      if (data.enabled) {
        startDhikrReminders(data.intervalMs || 600000);
      } else {
        stopDhikrReminders();
      }
      break;
    case 'TEST_NOTIFICATION':
      showAdhanNotification('\u0627\u062e\u062a\u0628\u0627\u0631');
      break;
  }
});

function startPrayerMonitor() {
  if (prayerCheckInterval) clearInterval(prayerCheckInterval);
  prayerCheckInterval = setInterval(() => {
    const now = Date.now();
    const todayStr = new Date().toISOString().slice(0, 10);
    if (lastNotifiedDate && lastNotifiedDate !== todayStr) {
      lastNotifiedPrayer = '';
    }
    for (const prayer of scheduledPrayers) {
      const diff = prayer.timeMs - now;
      if (diff >= -1000 && diff <= 2000) {
        const key = todayStr + '-' + prayer.name;
        if (lastNotifiedPrayer === key) continue;
        lastNotifiedPrayer = key;
        lastNotifiedDate = todayStr;
        if (prayer.name !== '\u0627\u0644\u0634\u0631\u0648\u0642' && autoAdhanEnabled) {
          showAdhanNotification(prayer.name);
        }
        break;
      }
    }
  }, 1000);
}

function startDhikrReminders(intervalMs) {
  stopDhikrReminders();
  dhikrInterval = setInterval(() => {
    const dhikr = DHIKR_LIST[Math.floor(Math.random() * DHIKR_LIST.length)];
    showDhikrNotification(dhikr);
  }, intervalMs);
}

function stopDhikrReminders() {
  if (dhikrInterval) { clearInterval(dhikrInterval); dhikrInterval = null; }
}

function showAdhanNotification(prayerName, customBody) {
  const icon = PRAYER_ICONS[prayerName] || '\ud83d\udd4c';
  const title = icon + ' \u062d\u0627\u0646 \u0645\u0648\u0639\u062f \u0635\u0644\u0627\u0629 ' + prayerName;
  const body = customBody || '\u0627\u0644\u0644\u0647 \u0623\u0643\u0628\u0631 \u0627\u0644\u0644\u0647 \u0623\u0643\u0628\u0631\n\u062a\u0642\u0628\u0644 \u0627\u0644\u0644\u0647 \u0637\u0627\u0639\u062a\u0643\u0645';
  return self.registration.showNotification(title, {
    body,
    icon: './logo.jpg',
    badge: './logo.jpg',
    tag: 'adhan-' + prayerName,
    requireInteraction: true,
    vibrate: [300, 100, 300, 100, 300],
    actions: [
      { action: 'open', title: '\u0641\u062a\u062d \u0627\u0644\u062a\u0637\u0628\u064a\u0642' },
      { action: 'dismiss', title: '\u0625\u063a\u0644\u0627\u0642' }
    ],
    data: {
      url: self.location.origin + self.registration.scope,
      type: 'adhan',
      prayer: prayerName
    }
  });
}

function showDhikrNotification(dhikr) {
  return self.registration.showNotification('\u062a\u0630\u0643\u064a\u0631 \u0628\u0630\u0643\u0631 \u0627\u0644\u0644\u0647', {
    body: dhikr,
    icon: './logo.jpg',
    badge: './logo.jpg',
    tag: 'dhikr-reminder',
    silent: false,
    vibrate: [200, 100, 200],
    actions: [
      { action: 'open', title: '\u0641\u062a\u062d \u0627\u0644\u062a\u0637\u0628\u064a\u0642' },
      { action: 'dismiss', title: '\u0625\u063a\u0644\u0627\u0642' }
    ],
    data: { url: self.location.origin + self.registration.scope, type: 'dhikr' }
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;
  const targetUrl = (event.notification.data && event.notification.data.url)
    ? event.notification.data.url
    : self.location.origin;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  try {
    const data = event.data.json();
    event.waitUntil(showAdhanNotification(data.prayer || '\u0627\u0644\u0635\u0644\u0627\u0629', data.body));
  } catch (e) {
    event.waitUntil(showAdhanNotification('\u0627\u0644\u0635\u0644\u0627\u0629'));
  }
});
