/**
 * Islamic Prayer Times - Cloudflare Worker (Static PWA + 24/7 Cron Web Push)
 * Works 100% FREE on iPhone (iOS 16.4+ Home Screen PWA) & Android Chrome.
 *
 * Bindings needed in Cloudflare Dashboard:
 *   - KV Namespace binding named: PRAYER_SUBS
 * Optional Environment Variables (auto-generated into KV if omitted):
 *   - VAPID_PUBLIC_KEY
 *   - VAPID_PRIVATE_KEY
 *   - VAPID_SUBJECT (e.g. mailto:admin@example.com)
 */

import { buildPushPayload } from '@block65/webcrypto-web-push';
import adhan from './adhan.min.js';

const KV_VAPID_KEY = '__vapid_keys__';
const KV_SUBS_KEY = '__subscribers__';
const KV_SENT_PREFIX = 'sent:';

function toBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getOrCreateVapidKeys(env) {
  const subject = env.VAPID_SUBJECT || 'mailto:prayer-times@example.com';

  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
    return {
      subject,
      publicKey: env.VAPID_PUBLIC_KEY,
      privateKey: env.VAPID_PRIVATE_KEY
    };
  }

  if (env.PRAYER_SUBS) {
    const stored = await env.PRAYER_SUBS.get(KV_VAPID_KEY, 'json');
    if (stored && stored.publicKey && stored.privateKey) {
      return { subject, publicKey: stored.publicKey, privateKey: stored.privateKey };
    }

    // Auto-generate standard P-256 VAPID keys using Web Crypto API and persist in KV
    const keyPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    );
    const rawPub = await crypto.subtle.exportKey('raw', keyPair.publicKey);
    const jwkPriv = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
    const keys = {
      publicKey: toBase64Url(rawPub),
      privateKey: jwkPriv.d
    };
    await env.PRAYER_SUBS.put(KV_VAPID_KEY, JSON.stringify(keys));
    return { subject, ...keys };
  }

  throw new Error('KV Namespace PRAYER_SUBS is not bound in Cloudflare Dashboard.');
}

async function getSubscribers(env) {
  if (!env.PRAYER_SUBS) return [];
  const data = await env.PRAYER_SUBS.get(KV_SUBS_KEY, 'json');
  return Array.isArray(data) ? data : [];
}

async function saveSubscribers(env, subs) {
  if (!env.PRAYER_SUBS) return;
  await env.PRAYER_SUBS.put(KV_SUBS_KEY, JSON.stringify(subs));
}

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

async function sendWebPush(subscription, payloadObj, vapid) {
  const message = {
    data: JSON.stringify(payloadObj),
    options: { ttl: 300, urgency: 'high' }
  };
  const pushReq = await buildPushPayload(message, subscription, vapid);
  const res = await fetch(pushReq.url || subscription.endpoint, {
    method: pushReq.method || 'POST',
    headers: pushReq.headers,
    body: pushReq.body
  });
  return res;
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1. API Routes
    if (url.pathname === '/api/health') {
      const subs = await getSubscribers(env);
      return jsonResponse({
        status: 'ok',
        platform: 'cloudflare-workers',
        kvBound: !!env.PRAYER_SUBS,
        subscribers: subs.length,
        time: new Date().toISOString()
      });
    }

    if (url.pathname === '/api/vapid-key' && request.method === 'GET') {
      try {
        const vapid = await getOrCreateVapidKeys(env);
        return jsonResponse({ publicKey: vapid.publicKey });
      } catch (err) {
        return jsonResponse({ error: err.message }, 500);
      }
    }

    if (url.pathname === '/api/subscribe' && request.method === 'POST') {
      if (!env.PRAYER_SUBS) {
        return jsonResponse({ error: 'يرجى ربط KV Namespace باسم PRAYER_SUBS في إعدادات Cloudflare' }, 500);
      }
      try {
        const body = await request.json();
        const { subscription, lat, lng, method, prayerOffsets, preAdhanMinutes } = body || {};
        if (!subscription || !subscription.endpoint) {
          return jsonResponse({ error: 'Invalid subscription' }, 400);
        }

        const subs = await getSubscribers(env);
        const record = {
          subscription,
          lat: typeof lat === 'number' ? lat : 45.4642,
          lng: typeof lng === 'number' ? lng : 9.19,
          method: method || 'MuslimWorldLeague',
          prayerOffsets: prayerOffsets || { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
          preAdhanMinutes: typeof preAdhanMinutes === 'number' ? preAdhanMinutes : 10,
          updatedAt: Date.now()
        };

        const idx = subs.findIndex(s => s.subscription?.endpoint === subscription.endpoint);
        if (idx >= 0) subs[idx] = record;
        else subs.push(record);

        await saveSubscribers(env, subs);
        return jsonResponse({ success: true, totalSubscribers: subs.length });
      } catch (err) {
        return jsonResponse({ error: err.message }, 500);
      }
    }

    if (url.pathname === '/api/test-push' && request.method === 'POST') {
      try {
        const { subscription } = await request.json();
        if (!subscription || !subscription.endpoint) {
          return jsonResponse({ error: 'Missing subscription' }, 400);
        }
        const vapid = await getOrCreateVapidKeys(env);
        const res = await sendWebPush(subscription, {
          title: '🕌 تجربة إشعار الأذان من Cloudflare!',
          body: 'الإشعارات السحابية تعمل بنجاح حتى والموبايل مقفول — اضغط لفتح وسماع الأذان 🤲',
          prayer: 'اختبار'
        }, vapid);

        if (!res.ok) {
          const txt = await res.text();
          return jsonResponse({ success: false, error: `Push service ${res.status}: ${txt}` }, 502);
        }
        return jsonResponse({ success: true });
      } catch (err) {
        return jsonResponse({ success: false, error: err.message }, 500);
      }
    }

    // 2. Serve Static PWA Files (index.html, sw.js, adhan*.mp3, icons, etc.)
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },

  // 3. Cloudflare Cron Trigger (Runs every minute 24/7 automatically)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runPrayerCron(env));
  }
};

async function runPrayerCron(env) {
  if (!env.PRAYER_SUBS) return;
  const subs = await getSubscribers(env);
  if (subs.length === 0) return;

  const vapid = await getOrCreateVapidKeys(env);
  const now = new Date();
  const nowMs = now.getTime();
  const dateKey = now.toISOString().slice(0, 10);
  const expiredEndpoints = new Set();

  for (let i = 0; i < subs.length; i++) {
    const sub = subs[i];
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

      const subHash = toBase64Url(await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(sub.subscription.endpoint)
      )).slice(0, 12);

      for (const p of prayers) {
        // A. Exact Adhan Notification (within 0..120s window)
        const elapsedMs = nowMs - p.time.getTime();
        if (elapsedMs >= 0 && elapsedMs <= 120000) {
          const kvSentKey = `${KV_SENT_PREFIX}${dateKey}:${subHash}:adhan:${p.name}`;
          const alreadySent = await env.PRAYER_SUBS.get(kvSentKey);
          if (!alreadySent) {
            await env.PRAYER_SUBS.put(kvSentKey, '1', { expirationTtl: 86400 });
            const res = await sendWebPush(sub.subscription, {
              title: `🕌 حان الآن موعد صلاة ${p.name}`,
              body: 'الله أكبر الله أكبر — اضغط لفتح التطبيق وسماع الأذان 🤲',
              prayer: p.name
            }, vapid);
            if (res.status === 404 || res.status === 410) {
              expiredEndpoints.add(sub.subscription.endpoint);
            }
          }
        }

        // B. Pre-Adhan Reminder (5 / 10 / 15 min before prayer)
        if (sub.preAdhanMinutes > 0) {
          const preElapsed = nowMs - (p.time.getTime() - sub.preAdhanMinutes * 60 * 1000);
          if (preElapsed >= 0 && preElapsed <= 120000) {
            const kvPreKey = `${KV_SENT_PREFIX}${dateKey}:${subHash}:pre:${p.name}`;
            const alreadyPre = await env.PRAYER_SUBS.get(kvPreKey);
            if (!alreadyPre) {
              await env.PRAYER_SUBS.put(kvPreKey, '1', { expirationTtl: 86400 });
              const res = await sendWebPush(sub.subscription, {
                title: `⏳ باقي ${sub.preAdhanMinutes} دقائق على صلاة ${p.name}`,
                body: 'حي على الصلاة — استعد للوضوء والصلاة 🤲',
                prayer: ''
              }, vapid);
              if (res.status === 404 || res.status === 410) {
                expiredEndpoints.add(sub.subscription.endpoint);
              }
            }
          }
        }
      }
    } catch (e) {
      console.warn('[Cron] Error for subscriber:', e.message);
    }
  }

  if (expiredEndpoints.size > 0) {
    const remaining = subs.filter(s => !expiredEndpoints.has(s.subscription?.endpoint));
    await saveSubscribers(env, remaining);
  }
}
