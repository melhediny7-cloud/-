# دليل رفع المشروع مجاناً 100% من GitHub إلى Cloudflare (للآيفون والأندرويد)

مع **Cloudflare Workers**:
- استضافة مجانية تماماً وسريعة عالمياً مع HTTPS تلقائي.
- إشعارات الأذان والتنبيه قبل الصلاة تعمل **24 ساعة يومياً** عبر Cron Trigger كل دقيقة **حتى والتطبيق مقفول والموبايل مقفول**.
- لا تحتاج App Store ولا Google Play ولا UptimeRobot.

---

## الخطوة 1: رفع المشروع على GitHub
1. أنشئ مستودع (Repository) جديد على حسابك في **GitHub** (مثلاً باسم `prayer-times-app`).
2. ارفع كل ملفات مجلد المشروع إليه (بما فيها `index.html`, `sw.js`, `manifest.json`, `adhan.min.js`, `worker.js`, `wrangler.toml`, `package.json`, `.assetsignore`, وملفات الصوت والأيقونات).

---

## الخطوة 2: ربط GitHub بـ Cloudflare Workers
1. ادخل على **[dash.cloudflare.com](https://dash.cloudflare.com)** وسجّل مجاناً.
2. من القائمة الجانبية اختر **Workers & Pages** ← اضغط **Create**.
3. اختر **Import a repository** ← اربط حسابك بـ **GitHub** ← اختر مستودع مشروعك (`prayer-times-app`).
4. تأكد من الإعدادات:
   - **Build command:** اتركه فاضي (أو `npm install`)
   - **Deploy command:** `npx wrangler deploy`
5. اضغط **Save and Deploy** — خلال دقيقة هيعطيك رابط HTTPS جاهز مثل:
   `https://prayer-times-app.YOUR-NAME.workers.dev`

---

## الخطوة 3: ربط قاعدة حفظ المشتركين (KV) — مرة واحدة فقط
عشان السيرفر يحفظ اشتراك موبايلك ومفاتيح الإشعارات تلقائياً (بدون ما تحتاج تنشئ VAPID keys يدوياً!):
1. من القائمة الجانبية في Cloudflare اختر **Storage & Databases** ← **KV** ← اضغط **Create a namespace**.
2. سمّيه `PRAYER_SUBS` واضغط **Add**.
3. ارجع إلى **Workers & Pages** ← افتح مشروعك `prayer-times-app` ← ادخل على **Settings** ← **Bindings** ← اضغط **Add**.
4. اختر **KV namespace**:
   - **Variable name:** `PRAYER_SUBS` (نفس الاسم بالضبط!)
   - **KV namespace:** اختر `PRAYER_SUBS` اللي لسه عامله.
5. اضغط **Deploy / Save**.

> **تأكد إن كل شيء شغال:** افتح رابط `https://موقعك.workers.dev/api/health` — لازم يظهر `"status":"ok"` و `"kvBound":true`.

---

## الخطوة 4: التثبيت على الآيفون والأندرويد وتفعيل الأذان

### على الآيفون (iPhone — iOS 16.4 فأحدث):
1. افتح رابط Cloudflare في متصفح **Safari**.
2. اضغط زر المشاركة **⎋** ← اختر **«إضافة إلى الشاشة الرئيسية / Add to Home Screen»** ← **إضافة**.
3. افتح التطبيق **من الأيقونة على الشاشة الرئيسية**.
4. اضغط **«📲 تفعيل إشعارات السيرفر»** ← اسمح بالإشعارات ← اضغط **«⚡ تجربة إشعار فوري»**.

### على الأندرويد (Android):
1. افتح رابط Cloudflare في **Google Chrome**.
2. اضغط القائمة **⋮** ← اختر **«تثبيت التطبيق / Install app»**.
3. اضغط **«📲 تفعيل إشعارات السيرفر»** ← اسمح بالإشعارات ← جرّب الإشعار الفوري.

---

### ملاحظة عن ملف `wrangler.toml`:
الـ Cron Trigger (`* * * * *`) متفعل تلقائياً في `wrangler.toml`، يعني Cloudflare هيفحص مواقيت الصلاة كل دقيقة 24/7 ويبعت إشعار الأذان والتنبيه المسبق تلقائياً لموبايلك حتى لو قافل التطبيق والموبايل!
