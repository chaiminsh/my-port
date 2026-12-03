// analysis.js — วิเคราะห์หุ้นจากราคาย้อนหลัง (ราคาปิดรายสัปดาห์ 5 ปี) ด้วยสูตรที่เปิดดูเหตุผลได้
// ไม่ได้ดูงบการเงิน/ข่าว — ใช้ประกอบการตัดสินใจ ไม่ใช่คำแนะนำการลงทุน
//
// คะแนน 0–100 = แนวโน้ม 30% + โมเมนตัม 25% + เติบโตระยะยาว 20% + การย่อตัวจากจุดสูงสุด 15% + ความผันผวน 10%

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const pct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(Math.abs(x) >= 1 ? 0 : 1)}%`;
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;

function sma(p, k, end = p.length) {
  if (end < k) return null;
  return avg(p.slice(end - k, end));
}

function rsi(p, k = 14) {
  if (p.length < k + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= k; i++) {
    const d = p[i] - p[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= k;
  loss /= k;
  for (let i = k + 1; i < p.length; i++) {
    const d = p[i] - p[i - 1];
    gain = (gain * (k - 1) + Math.max(d, 0)) / k;
    loss = (loss * (k - 1) + Math.max(-d, 0)) / k;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

export const LEVELS = {
  strong: { label: 'น่าสะสมต่อ', icon: '🟢', advice: 'แนวโน้มดี สะสมต่อตามแผนได้' },
  ok: { label: 'สะสมตามปกติ', icon: '⚪', advice: 'สะสมตามแผนได้ และติดตามแนวโน้มต่อ' },
  watch: { label: 'เฝ้าระวัง', icon: '🟡', advice: 'ชะลอการเพิ่มเงิน และติดตามใกล้ชิด' },
  review: { label: 'ควรพิจารณา', icon: '🔴', advice: 'แนวโน้มอ่อนแอต่อเนื่อง — ทบทวนว่าจะถือต่อ ลด หรือขาย (ดูข่าวและงบการเงินประกอบ)' },
};

const cache = new Map();

// info = ข้อมูลจาก prices.info(sym): { t:[epochDay], p:[close รายสัปดาห์], cur, name, q }
export function analyze(sym, info, stamp = '') {
  const key = sym + '|' + stamp;
  if (cache.has(key)) return cache.get(key);
  const res = compute(info);
  cache.set(key, res);
  return res;
}

function compute(info) {
  if (!info || !Array.isArray(info.p) || info.p.length < 8) return null;
  const p = info.p;
  const t = info.t;
  const n = p.length;
  const last = p[n - 1];
  const years = (t[n - 1] - t[0]) / 365.25;

  // ตัวชี้วัด
  const sma10 = sma(p, 10); // ~50 วัน
  const sma40 = sma(p, 40); // ~200 วัน
  const sma40Prev = sma(p, 40, n - 8); // 8 สัปดาห์ก่อน
  const ret = (w) => (n > w ? last / p[n - 1 - w] - 1 : null);
  const r13 = ret(13); // ~3 เดือน
  const r52 = ret(52); // ~1 ปี
  const last52 = p.slice(-52);
  const high52 = Math.max(...last52);
  const dd = last / high52 - 1;
  const rets = [];
  for (let i = Math.max(1, n - 52); i < n; i++) rets.push(p[i] / p[i - 1] - 1);
  const m = avg(rets);
  const vol = Math.sqrt(avg(rets.map((r) => (r - m) ** 2))) * Math.sqrt(52);
  const rsi14 = rsi(p.slice(-60));
  const cagr = years >= 2 ? Math.pow(last / p[0], 1 / years) - 1 : null;
  const short = years < 1; // ข้อมูลน้อยกว่า 1 ปี

  // แนวโน้ม
  let trendScore;
  let direction;
  if (sma40 != null) {
    const above = last > sma40;
    const cross = sma10 > sma40;
    const rising = sma40Prev != null ? sma40 > sma40Prev : null;
    trendScore = (above ? 0.5 : 0) + (cross ? 0.3 : 0) + (rising ? 0.2 : 0);
    direction = above && cross ? 'up' : !above && !cross ? 'down' : 'side';
  } else {
    // ข้อมูลไม่ถึง 40 สัปดาห์ → ดูจากเส้น 10 สัปดาห์อย่างเดียว
    const above = sma10 != null && last > sma10;
    trendScore = above ? 0.6 : 0.3;
    direction = above ? 'up' : 'down';
  }

  const momScore = 0.5 * clamp01(((r52 ?? r13 ?? 0) + 0.2) / 0.7) + 0.5 * clamp01(((r13 ?? 0) + 0.1) / 0.3);
  const longScore = cagr == null ? 0.5 : clamp01((cagr + 0.05) / 0.3);
  const ddScore = clamp01(1 + dd / 0.5);
  const volScore = clamp01(1 - (vol - 0.2) / 0.6);
  const score = Math.round(100 * (0.3 * trendScore + 0.25 * momScore + 0.2 * longScore + 0.15 * ddScore + 0.1 * volScore));

  // 🔴 สงวนไว้สำหรับตัวที่อ่อนแอชัดเจน (คะแนน < 28) ไม่ให้เตือนพร่ำเพรื่อ
  let level = score >= 70 ? 'strong' : score >= 50 ? 'ok' : score >= 28 ? 'watch' : 'review';
  // ขาลงชัด + ย่อตัวลึก → ควรพิจารณา แม้คะแนนรวมไม่ต่ำมาก
  const deepDown = direction === 'down' && dd <= -0.35 && sma40Prev != null && sma40 < sma40Prev;
  if (deepDown) level = 'review';

  // เหตุผล (ภาษาไทย)
  const reasons = [];
  if (direction === 'up') reasons.push({ tone: 'good', text: 'ขาขึ้น: ราคาอยู่เหนือเส้นค่าเฉลี่ย 40 สัปดาห์ (~200 วัน) และเส้นสั้นอยู่เหนือเส้นยาว' });
  else if (direction === 'down') reasons.push({ tone: 'bad', text: 'ขาลง: ราคาอยู่ใต้เส้นค่าเฉลี่ย 40 สัปดาห์ (~200 วัน) และเส้นสั้นอยู่ใต้เส้นยาว' });
  else reasons.push({ tone: 'mid', text: 'ไซด์เวย์ / กำลังเปลี่ยนทิศ: ราคาและเส้นค่าเฉลี่ยยังไม่ไปทางเดียวกัน' });
  if (sma40 != null && sma40Prev != null) {
    reasons.push(sma40 > sma40Prev ? { tone: 'good', text: 'เส้นค่าเฉลี่ยระยะยาวยังชี้ขึ้น' } : { tone: 'bad', text: 'เส้นค่าเฉลี่ยระยะยาวเริ่มชี้ลง' });
  }
  if (r52 != null) reasons.push({ tone: r52 >= 0.1 ? 'good' : r52 <= -0.1 ? 'bad' : 'mid', text: `1 ปี ${pct(r52)}${r13 != null ? ` · 3 เดือน ${pct(r13)}` : ''}` });
  else if (r13 != null) reasons.push({ tone: r13 >= 0 ? 'good' : 'bad', text: `3 เดือน ${pct(r13)}` });
  if (dd <= -0.3) reasons.push({ tone: 'bad', text: `ต่ำกว่าจุดสูงสุดรอบ 1 ปี ${pct(dd)} (ย่อตัวลึก)` });
  else if (dd <= -0.15) reasons.push({ tone: 'mid', text: `ต่ำกว่าจุดสูงสุดรอบ 1 ปี ${pct(dd)}` });
  else reasons.push({ tone: 'good', text: `ใกล้จุดสูงสุดรอบ 1 ปี (${pct(dd)})` });
  if (vol >= 0.6) reasons.push({ tone: 'bad', text: `ผันผวนสูงมาก ~${Math.round(vol * 100)}% ต่อปี — ราคาขึ้นลงแรง` });
  else if (vol >= 0.4) reasons.push({ tone: 'mid', text: `ผันผวนค่อนข้างสูง ~${Math.round(vol * 100)}% ต่อปี` });
  else reasons.push({ tone: 'good', text: `ความผันผวนปานกลาง ~${Math.round(vol * 100)}% ต่อปี` });
  if (rsi14 != null && rsi14 >= 70) reasons.push({ tone: 'mid', text: `RSI ${Math.round(rsi14)}: ขึ้นมาแรง ระวังไล่ราคา อาจพักตัว` });
  if (rsi14 != null && rsi14 <= 30) reasons.push({ tone: 'mid', text: `RSI ${Math.round(rsi14)}: ถูกขายหนัก อาจเด้งได้ แต่ควรรอให้หยุดลงก่อน` });
  if (cagr != null) reasons.push({ tone: cagr >= 0.12 ? 'good' : cagr < 0 ? 'bad' : 'mid', text: `เติบโตเฉลี่ย ${pct(cagr)} ต่อปี (ช่วง ${Math.round(years)} ปี)` });
  if (short) reasons.push({ tone: 'mid', text: 'ข้อมูลราคาน้อยกว่า 1 ปี — ผลวิเคราะห์ยังไม่น่าเชื่อถือมาก' });

  return {
    score,
    level,
    direction,
    short,
    metrics: { last, sma10, sma40, r13, r52, dd, vol, rsi: rsi14, cagr, years },
    reasons,
  };
}

// แบ่งงบ: method 'equal' = เท่ากันทุกตัว · 'score' = ถ่วงตามคะแนน
// excludeReview = ไม่ใส่เงินในตัว "ควรพิจารณา" · คืนค่า Map(stockId → จำนวนเงิน) ปัดเป็นบาท ผลรวม = งบ
export function allocate(items, budget, { method = 'equal', excludeReview = false } = {}) {
  const out = new Map(items.map((x) => [x.id, 0]));
  const total = Math.floor(Number(budget) || 0);
  const pool = items.filter((x) => !(excludeReview && x.a && x.a.level === 'review'));
  if (total <= 0 || !pool.length) return out;
  const w = pool.map((x) => (method === 'score' ? Math.max((x.a ? x.a.score : 50) - 20, 5) : 1));
  const sw = w.reduce((s, v) => s + v, 0);
  const raw = pool.map((x, i) => (total * w[i]) / sw);
  const floor = raw.map(Math.floor);
  let rest = total - floor.reduce((s, v) => s + v, 0);
  // เศษบาทให้ตัวที่เศษมากสุดก่อน
  const order = raw.map((v, i) => [v - floor[i], i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) floor[order[k][1]]++;
  pool.forEach((x, i) => out.set(x.id, floor[i]));
  return out;
}
