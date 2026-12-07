/**
 * Islamic Prayer Times - 100% Free Cloud Web Push Server (iPhone & Android PWA)
 * Sends automatic prayer-time notifications even when the app is closed and phone is locked.
 * Uses the exact same local adhan.min.js calculation engine as index.html.
 */

const express = require('express');
const webpush = require('web-push');
const fs = require('fs');
const path = require('path');
const adhan = require('./adhan.min.js');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = __dirname;
const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');
const SUBS_FILE = path.join(DATA_DIR, 'subscriptions.json');

app.use(express.json({ limit: '1mb' }));

// 1. Load or Generate VAPID Keys (Prefer environment variables on Render/Railway)
function loadOrCreateVapidKeys() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY
    };
  }
  if (fs.existsSync(VAPID_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
    } catch (e) {}
  }
  const keys = webpush.generateVAPIDKeys();
  try {
    fs.writeFileSync(VAPID_FILE, JSON.stringify(keys, null, 2));
  } catch (e) {}
  console.log('[Push] Generated new VAPID keys. Tip: save VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY in your host env vars.');
  return keys;
}

const vapidKeys = loadOrCreateVapidKeys();
const CONTACT_EMAIL = process.env.VAPID_EMAIL || 'mailto:prayer-app@example.com';
webpush.setVapidDetails(CONTACT_EMAIL, vapidKeys.publicKey, vapidKeys.privateKey);

// 2. Load / Save Subscriptions
let subscriptions = [];
if (fs.existsSync(SUBS_FILE)) {
  try {
    subscriptions = JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8')) || [];
  } catch (e) {
    subscriptions = [];
  }
}

function saveSubscriptions() {
  try {
    fs.writeFileSync(SUBS_FILE, JSON.stringify(subscriptions, null, 2));
  } catch (e) {
    console.warn('[Push] Could not persist subscriptions:', e.message);
  }
}

// 3. API Endpoints
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', subscribers: subscriptions.length, time: new Date().toISOString() });
});

app.get('/api/vapid-key', (req, res) => {
  res.json({ publicKey: vapidKeys.publicKey });
});

app.post('/api/subscribe', (req, res) => {
  const { subscription, lat, lng, method, prayerOffsets, preAdhanMinutes } = req.body || {};
  if (!subscription || !subscription.endpoint) {
    return res.status(400).json({ error: 'Invalid subscription' });
  }

  const record = {
    subscription,
    lat: typeof lat === 'number' ? lat : 45.4642,
    lng: typeof lng === 'number' ? lng : 9.19,
    method: method || 'MuslimWorldLeague',
    prayerOffsets: prayerOffsets || { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
    preAdhanMinutes: typeof preAdhanMinutes === 'number' ? preAdhanMinutes : 10,
    updatedAt: Date.now()
  };

  const idx = subscriptions.findIndex(s => s.subscription?.endpoint === subscription.endpoint);
  if (idx >= 0) subscriptions[idx] = record;
  else subscriptions.push(record);

  saveSubscriptions();
  res.json({ success: true, totalSubscribers: subscriptions.length });
});

app.post('/api/test-push', async (req, res) => {
  const { subscription } = req.body || {};
  if (!subscription || !subscription.endpoint) {
    return res.status(400).json({ error: 'Missing subscription' });
  }

  try {
    await webpush.sendNotification(
      subscription,
      JSON.stringify({
        title: '🕌 تجربة إشعار الأذان بنجاح!',
        body: 'الإشعارات السحابية تعمل حتى والموبايل مقفول — اضغط لفتح وسماع الأذان 🤲',
        prayer: 'اختبار'
      })
    );
    res.json({ success: true });
  } catch (err) {
    console.error('[Push] Test push failed:', err.statusCode, err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Serve static PWA files
app.use(express.static(DATA_DIR));

// 4. Automatic Daily Prayer Scheduler (Runs every 30 seconds for all subscribers)
const sentCache = new Set();

function getCalcParams(method, offsets) {
  let params;
  if (method === 'Egyptian') {
    params = adhan.CalculationMethod.Egyptian();
    params.madhab = adhan.Madhab.Shafi;
  } else if (method === 'UmmAlQura') {
    params = adhan.CalculationMethod.UmmAlQura();
  } else if (method === 'NorthAmerica') {
    params = adhan.CalculationMethod.NorthAmerica();
  } else {
    params = adhan.CalculationMethod.MuslimWorldLeague();
  }
  if (offsets && params.adjustments) {
    params.adjustments.fajr = offsets.fajr || 0;
    params.adjustments.dhuhr = offsets.dhuhr || 0;
    params.adjustments.asr = offsets.asr || 0;
    params.adjustments.maghrib = offsets.maghrib || 0;
    params.adjustments.isha = offsets.isha || 0;
  }
  return params;
}

async function checkAndSendPrayerNotifications() {
  if (subscriptions.length === 0) return;

  const now = new Date();
  const nowMs = now.getTime();
  const dateKey = now.toISOString().slice(0, 10);

  // Clean old keys once a day
  if (sentCache.size > 5000) sentCache.clear();

  const expiredEndpoints = new Set();

  for (const sub of subscriptions) {
    try {
      const coords = new adhan.Coordinates(sub.lat, sub.lng);
      const params = getCalcParams(sub.method, sub.prayerOffsets);
      const pt = new adhan.PrayerTimes(coords, now, params);

      const prayers = [
        { name: 'الفجر', time: pt.fajr },
        { name: 'الظهر', time: pt.dhuhr },
        { name: 'العصر', time: pt.asr },
        { name: 'المغرب', time: pt.maghrib },
        { name: 'العشاء', time: pt.isha }
      ];

      for (const p of prayers) {
        // A. Exact Adhan Notification (0 to 90 seconds window)
        const elapsedMs = nowMs - p.time.getTime();
        const adhanKey = `${dateKey}|${sub.subscription.endpoint}|adhan|${p.name}`;
        if (elapsedMs >= 0 && elapsedMs <= 90000 && !sentCache.has(adhanKey)) {
          sentCache.add(adhanKey);
          await sendPushSafe(sub.subscription, {
            title: `🕌 حان الآن موعد صلاة ${p.name}`,
            body: 'الله أكبر الله أكبر — اضغط لفتح التطبيق وسماع الأذان 🤲',
            prayer: p.name
          }, expiredEndpoints);
        }

        // B. Optional Pre-Adhan Reminder (5 / 10 / 15 minutes before prayer)
        if (sub.preAdhanMinutes > 0) {
          const preTimeMs = p.time.getTime() - sub.preAdhanMinutes * 60 * 1000;
          const preElapsed = nowMs - preTimeMs;
          const preKey = `${dateKey}|${sub.subscription.endpoint}|pre|${p.name}`;
          if (preElapsed >= 0 && preElapsed <= 90000 && !sentCache.has(preKey)) {
            sentCache.add(preKey);
            await sendPushSafe(sub.subscription, {
              title: `⏳ باقي ${sub.preAdhanMinutes} دقائق على صلاة ${p.name}`,
              body: 'حي على الصلاة — استعد للوضوء والصلاة 🤲',
              prayer: ''
            }, expiredEndpoints);
          }
        }
      }
    } catch (e) {
      console.warn('[Push] Error checking prayer for subscriber:', e.message);
    }
  }

  // Remove unsubscribed / expired endpoints
  if (expiredEndpoints.size > 0) {
    subscriptions = subscriptions.filter(s => !expiredEndpoints.has(s.subscription?.endpoint));
    saveSubscriptions();
  }
}

async function sendPushSafe(subscription, payloadObj, expiredEndpoints) {
  try {
    await webpush.sendNotification(subscription, JSON.stringify(payloadObj));
  } catch (err) {
    if (err.statusCode === 404 || err.statusCode === 410) {
      expiredEndpoints.add(subscription.endpoint);
    } else {
      console.warn('[Push] Send error:', err.statusCode, err.message);
    }
  }
}

setInterval(checkAndSendPrayerNotifications, 30000);

app.listen(PORT, () => {
  console.log(`🕌 Prayer Times Push Server running on http://localhost:${PORT}`);
});
