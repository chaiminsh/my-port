// prices.js — โหลดราคาหุ้นจาก data/prices.json (ไฟล์บนเว็บของแอปเอง อัปเดตทุกวันทำการโดย GitHub Actions)
let data = null;
let loading = null;
let loadedAt = 0;

export function load(force = false) {
  // โหลดใหม่ถ้าสั่ง หรือโหลดไว้นานเกิน 6 ชั่วโมง
  if (loading && !force && Date.now() - loadedAt < 6 * 3600 * 1000) return loading;
  loadedAt = Date.now();
  loading = fetch('./data/prices.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (j && j.symbols) data = j;
      return data;
    })
    .catch(() => data);
  return loading;
}

export const ready = () => !!data;
export const updatedAt = () => (data ? data.updatedAt : null);
export const has = (sym) => !!(data && data.symbols[String(sym).toUpperCase()]);

export const RANGES = [
  { id: '6M', label: '6 เดือน', days: 183 },
  { id: '1Y', label: '1 ปี', days: 365 },
  { id: '3Y', label: '3 ปี', days: 1096 },
  { id: '5Y', label: '5 ปี', days: null },
];

// คืนค่า { cur, name, t:[epochDay], p:[close] } ในช่วงที่เลือก หรือ null ถ้าไม่มีข้อมูล
export function series(sym, rangeId = '5Y') {
  const s = data && data.symbols[String(sym).toUpperCase()];
  if (!s || !s.p || s.p.length < 2) return null;
  const r = RANGES.find((x) => x.id === rangeId);
  let i0 = 0;
  if (r && r.days) {
    const cut = s.t[s.t.length - 1] - r.days;
    i0 = s.t.findIndex((t) => t >= cut);
    if (i0 < 0 || i0 > s.t.length - 2) i0 = Math.max(0, s.t.length - 2);
  }
  return { cur: s.cur || 'USD', name: s.name || '', t: s.t.slice(i0), p: s.p.slice(i0) };
}

export function change(ser) {
  if (!ser) return null;
  const first = ser.p[0];
  const last = ser.p[ser.p.length - 1];
  return { first, last, pct: first ? ((last - first) / first) * 100 : 0, high: Math.max(...ser.p), low: Math.min(...ser.p) };
}
