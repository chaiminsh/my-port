// sw.js — เก็บไฟล์แอปไว้ในเครื่อง ให้เปิดได้แม้ไม่มีเน็ต
// เปลี่ยน VERSION ทุกครั้งที่อัปเดตไฟล์แอป → มือถือจะเห็นปุ่ม "อัปเดต"
const VERSION = 'myport-v1.14.1';
const ASSETS = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './js/store.js',
  './js/auth.js',
  './js/prices.js',
  './js/chart.js',
  './js/analysis.js',
  './data/prices.json',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' → ข้าม HTTP cache ของเบราว์เซอร์ ได้ไฟล์ใหม่จริงเสมอ
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  // ลบเฉพาะ cache เก่าของแอปนี้ (โดเมน github.io ใช้ร่วมกับแอปอื่นของบัญชีเดียวกัน)
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('myport-') && k !== VERSION).map((k) => caches.delete(k)))));
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // หุ้นน่าสนใจ: ต้องมาจากเน็ตเท่านั้น (ไม่เก็บในเครื่อง)
  if (url.pathname.endsWith('/data/watch.json')) return;

  // ไฟล์ราคา (data/*.json, data/s/*.json): เอาจากเน็ตก่อน ถ้าไม่มีเน็ตใช้ของเดิมในเครื่อง
  if (url.pathname.includes('/data/')) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || Response.error()))
    );
    return;
  }

  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) =>
        hit ||
        fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))
    )
  );
});
