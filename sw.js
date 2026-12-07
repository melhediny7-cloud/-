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

const CACHE_NAME = 'prayer-app-v12';
const STATIC_ASSETS = [
  './',
  './index.html',
  './adhan.min.js',
  './adhan_abdulbasit.mp3',
  './adhan_egypt.mp3',
  './adhan_makkah.mp3',
  './adhan.mp3',
  './logo.jpg',
  './icon-192.png',
  './icon-512.png',
  './manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      for (const asset of STATIC_ASSETS) {
        try {
          const res = await fetch(asset);
          if (res.ok) {
            // Safari Fix: Strip redirected flag before caching
            const toCache = res.redirected
              ? new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers })
              : res;
            await cache.put(asset, toCache);
          }
        } catch (err) {
          console.warn('[SW] Could not pre-cache:', asset, err);
        }
      }
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== 'quran-offline-v1' && k !== 'quran-audio-offline-v1')
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Serve downloaded offline Quran MP3 recitations even when cross-origin
  if (url.pathname.toLowerCase().endsWith('.mp3') && url.origin !== self.location.origin) {
    event.respondWith(
      (async () => {
        const audioCache = await caches.open('quran-audio-offline-v1');
        const cachedAudio = await audioCache.match(event.request.url);
        if (cachedAudio) return cachedAudio;
        return fetch(event.request);
      })()
    );
    return;
  }

  // Never intercept API calls or other cross-origin requests
  if (url.pathname.startsWith('/api/') || url.origin !== self.location.origin) return;

  // Network-first for HTML navigations so updates load immediately
  if (event.request.mode === 'navigate' || url.pathname.endsWith('.html')) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(event.request);
          const cleanRes = response.redirected
            ? new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers })
            : response;
          if (cleanRes.ok) {
            const cloned = cleanRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, cloned));
          }
          return cleanRes;
        } catch (err) {
          const cached = await caches.match(event.request) || await caches.match('./index.html');
          if (cached) return cached;
          throw err;
        }
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      // 1. Try cache first
      const cached = await caches.match(event.request);
      if (cached) {
        // Strip redirected flag if present in cached response
        if (cached.redirected) {
          return new Response(cached.body, {
            status: cached.status,
            statusText: cached.statusText,
            headers: cached.headers
          });
        }
        return cached;
      }

      try {
        // 2. Fetch from network
        const response = await fetch(event.request);

        // Safari Fix: Strip redirected flag so WebKit doesn't throw "Response served by service worker has redirections"
        if (response.redirected) {
          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers
          });
        }

        if (response.ok && url.origin === self.location.origin) {
          const cloned = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, cloned));
        }

        return response;
      } catch (err) {
        if (event.request.mode === 'navigate') {
          const fallback = await caches.match('./index.html');
          if (fallback) return fallback;
        }
        throw err;
      }
    })()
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
      const elapsed = now - prayer.timeMs;
      if (elapsed >= 0 && elapsed <= 60000) {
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
      url: self.location.origin + self.registration.scope + '?playAdhan=' + encodeURIComponent(prayerName),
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
    : self.location.origin + self.registration.scope + '?playAdhan=1';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          if ('navigate' in client) {
            client.navigate(targetUrl);
          }
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});

self.addEventListener('push', (event) => {
  let title = '🕌 حان موعد الصلاة';
  let body = 'الله أكبر الله أكبر - تقبل الله طاعتكم 🤲';
  let prayer = '';

  if (event.data) {
    try {
      const data = event.data.json();
      if (data.title) title = data.title;
      if (data.body) body = data.body;
      if (data.prayer) prayer = data.prayer;
    } catch (e) {
      try {
        const text = event.data.text();
        if (text) body = text;
      } catch (err) {}
    }
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body: body,
      icon: './icon-192.png',
      badge: './icon-192.png',
      tag: 'adhan-cloud-push',
      requireInteraction: true,
      vibrate: [400, 150, 400, 150, 400],
      actions: [
        { action: 'open', title: '📖 فتح وسماع الأذان' },
        { action: 'dismiss', title: '✖ إغلاق' }
      ],
      data: {
        url: self.location.origin + self.registration.scope + (prayer ? '?playAdhan=' + encodeURIComponent(prayer) : '?playAdhan=1'),
        type: 'adhan',
        prayer: prayer
      }
    })
  );
});
