// prices.js — โหลดราคาจากไฟล์บนเว็บของแอปเอง (GitHub Actions อัปเดตให้อัตโนมัติ)
//   data/prices.json   รายสัปดาห์ 5 ปี + ราคาล่าสุด ของทุกตัว (โหลดตอนเปิดแอป เก็บไว้ใช้ตอนไม่มีเน็ต)
//   data/s/<SYM>.json  รายวัน ~1 ปี + รายเดือนย้อนหลัง (โหลดเมื่อเลือกดูรายวัน/รายเดือน)
//   data/watch.json    หุ้นน่าสนใจ (ต้องต่อเน็ต — ไม่ใช้ของเก่าในเครื่อง)
let data = null;
let loading = null;
let loadedAt = 0;
const detail = new Map(); // sym -> {d, m} | null (ไม่มีไฟล์)
const detailLoading = new Map();

export function load(force = false) {
  if (loading && !force && Date.now() - loadedAt < 3 * 3600 * 1000) return loading;
  loadedAt = Date.now();
  loading = fetch('./data/prices.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (j && j.symbols) {
        data = j;
        detail.clear(); // ราคาใหม่มา → ไฟล์รายวัน/รายเดือนต้องโหลดใหม่ด้วย
      }
      return data;
    })
    .catch(() => data);
  return loading;
}

export const ready = () => !!data;
export const updatedAt = () => (data ? data.updatedAt : null);
const key = (sym) => String(sym).toUpperCase();
export const info = (sym) => (data && data.symbols[key(sym)]) || null;

// ความถี่ + ช่วงเวลาที่เลือกได้
export const GRANS = {
  // 1D / 1W ใช้ราคาระหว่างวัน (ทุก 30 นาที) — ถ้าไม่มี ใช้ราคาปิดรายวันแทน
  d: { label: 'รายวัน', unit: 'ราคาปิดรายวัน', ranges: [['1D', '1 วัน', 1, true], ['1W', '1 สัปดาห์', 7, true], ['1M', '1 เดือน', 31], ['3M', '3 เดือน', 92], ['6M', '6 เดือน', 183], ['1Y', '1 ปี', 366]] },
  w: { label: 'รายสัปดาห์', unit: 'ราคาปิดรายสัปดาห์', ranges: [['6M', '6 เดือน', 183], ['1Y', '1 ปี', 366], ['3Y', '3 ปี', 1096], ['5Y', '5 ปี', null]] },
  m: { label: 'รายเดือน', unit: 'ราคาปิดรายเดือน', ranges: [['3Y', '3 ปี', 1096], ['5Y', '5 ปี', 1827], ['10Y', '10 ปี', 3653], ['MAX', 'ทั้งหมด', null]] },
};
export const DEFAULT_RANGE = { d: '3M', w: '5Y', m: '10Y' };
export const needsDetail = (gran) => gran === 'd' || gran === 'm';

// โหลดไฟล์รายวัน/รายเดือนของหุ้นตัวหนึ่ง (คืน Promise; โหลดซ้ำไม่ได้ยิงซ้ำ)
export function loadDetail(sym) {
  const k = key(sym);
  if (detail.has(k)) return Promise.resolve(detail.get(k));
  if (detailLoading.has(k)) return detailLoading.get(k);
  // ไม่มีไฟล์ (404) = 'none' ถาวร · เน็ตหลุด/เซิร์ฟเวอร์ผิดพลาด = 'error' (ลองใหม่ได้เมื่อเน็ตกลับมา)
  const p = fetch('./data/s/' + encodeURIComponent(k) + '.json')
    .then(async (r) => {
      if (r.status === 404) return 'none';
      if (!r.ok) return 'error';
      const j = await r.json();
      return j && j.d && j.m ? j : 'none';
    })
    .catch(() => 'error')
    .then((v) => {
      detail.set(k, v);
      detailLoading.delete(k);
      return typeof v === 'object' ? v : null;
    });
  detailLoading.set(k, p);
  return p;
}
export const detailState = (sym) => {
  const v = detail.get(key(sym));
  if (v === undefined) return 'loading';
  return typeof v === 'object' ? 'ok' : v; // 'none' | 'error'
};
// เน็ตกลับมา → ล้างสถานะ 'error' ให้โหลดใหม่ได้
export function clearDetailErrors() {
  for (const [k, v] of detail) if (v === 'error') detail.delete(k);
}

function cut(t, p, days) {
  let i0 = 0;
  if (days) {
    const c = t[t.length - 1] - days;
    i0 = t.findIndex((x) => x >= c);
    if (i0 < 0 || i0 > t.length - 2) i0 = Math.max(0, t.length - 2);
  }
  return { t: t.slice(i0), p: p.slice(i0) };
}

// คืนค่า { cur, name, t:[epochDay], p:[close], gran } หรือ null (ยังไม่โหลด/ไม่มีข้อมูล)
export function series(sym, gran = 'w', rangeId = '5Y') {
  const s = info(sym);
  if (!s) return null;
  const g = GRANS[gran] || GRANS.w;
  const r = g.ranges.find((x) => x[0] === rangeId) || g.ranges[g.ranges.length - 1];
  let src;
  if (gran === 'w') src = s;
  else {
    const dd = detail.get(key(sym));
    if (!dd || typeof dd !== 'object') return null;
    src = gran === 'd' ? dd.d : dd.m;
  }
  // ระหว่างวัน: 1 วัน = ราคาปิดรอบก่อน + ทุกจุดของรอบล่าสุด · 1 สัปดาห์ = ทั้ง 5 วันทำการ
  if (r[3]) {
    const it = detail.get(key(sym)).i;
    if (it && it.p && it.p.length >= 2) {
      const i0 = r[0] === '1D' ? Math.max(0, Math.min((it.s || 0) - 1, it.p.length - 2)) : 0;
      return { cur: s.cur || 'USD', name: s.name || '', gran, intraday: true, t: it.t.slice(i0), p: it.p.slice(i0) };
    }
  }
  if (!src || !src.p || src.p.length < 2) return null;
  const c = cut(src.t, src.p, r[2]);
  return { cur: s.cur || 'USD', name: s.name || '', gran, ...c };
}

export function change(ser) {
  if (!ser) return null;
  const first = ser.p[0];
  const last = ser.p[ser.p.length - 1];
  return { first, last, pct: first ? ((last - first) / first) * 100 : 0, high: Math.max(...ser.p), low: Math.min(...ser.p) };
}

// หุ้นน่าสนใจ — ต้องได้จากเน็ตเท่านั้น
export async function loadWatch() {
  if (!navigator.onLine) return { offline: true };
  try {
    const r = await fetch('./data/watch.json', { cache: 'no-store' });
    if (!r.ok) return { offline: false, error: true };
    return { data: await r.json() };
  } catch {
    return { offline: true };
  }
}

// ข้อมูลประกอบ (ข่าว / การเติบโต & นักวิเคราะห์ / ความสนใจ) — data/insights.json อัปเดตวันละครั้ง
let ins = null;
let insLoading = null;
export function loadInsights(force = false) {
  if (insLoading && !force) return insLoading;
  insLoading = fetch('./data/insights.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (j && j.symbols && typeof j.symbols === 'object') ins = j;
      return ins;
    })
    .catch(() => ins);
  return insLoading;
}
export const insightsUpdatedAt = () => (ins ? ins.updatedAt : null);
export const insight = (sym) => (ins && ins.symbols[String(sym).toUpperCase()]) || null;
