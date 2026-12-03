// analysis.js — วิเคราะห์หุ้นจากราคาย้อนหลัง (ราคาปิดรายสัปดาห์ 5 ปี) ด้วยสูตรที่เปิดดูเหตุผลได้
// ไม่ได้ดูงบการเงิน/ข่าว — ใช้ประกอบการตัดสินใจ ไม่ใช่คำแนะนำการลงทุน
//
// คะแนนราคา 0–100 = แนวโน้ม 30% + โมเมนตัม 25% + เติบโตระยะยาว 20% + การย่อตัวจากจุดสูงสุด 15% + ความผันผวน 10%
// คะแนนพื้นฐาน & ข่าว 0–100 = การเติบโต 35% + นักวิเคราะห์ 35% + ราคาเป้าหมาย 15% + โทนข่าว 15% (ใช้เฉพาะส่วนที่มีข้อมูล)
// คะแนนรวม = ราคา 65% + พื้นฐาน & ข่าว 35% · ไม่มีข้อมูลพื้นฐาน (เช่น ETF) = ใช้คะแนนราคาอย่างเดียว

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
// ins = ข้อมูลประกอบจาก prices.insight(sym): { fund, news, buzz, wiki, tone } (ไม่มีก็ได้)
export function analyze(sym, info, stamp = '', ins = null) {
  const key = sym + '|' + stamp;
  if (cache.has(key)) return cache.get(key);
  const res = compute(info, ins);
  cache.set(key, res);
  return res;
}

function compute(info, ins) {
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
  const priceScore = Math.round(100 * (0.3 * trendScore + 0.25 * momScore + 0.2 * longScore + 0.15 * ddScore + 0.1 * volScore));
  const fund = fundamentals(ins, last);
  const score = fund.score == null ? priceScore : Math.round(0.65 * priceScore + 0.35 * fund.score);

  // 🔴 สงวนไว้สำหรับตัวที่อ่อนแอชัดเจน (คะแนน < 28) ไม่ให้เตือนพร่ำเพรื่อ
  let level = score >= 70 ? 'strong' : score >= 50 ? 'ok' : score >= 28 ? 'watch' : 'review';
  // ขาลงชัด + ย่อตัวลึก → ควรพิจารณา แม้คะแนนรวมไม่ต่ำมาก (ยกเว้นพื้นฐาน & ข่าวแข็งแรงมาก ≥ 75)
  const deepDown = direction === 'down' && dd <= -0.35 && sma40Prev != null && sma40 < sma40Prev;
  if (deepDown && !(fund.score != null && fund.score >= 75)) level = 'review';
  // ราคาอ่อนแอมาก (คะแนนราคา < 25) → ควรพิจารณาเสมอ แม้พื้นฐาน/นักวิเคราะห์ยังมองบวก
  const weakPrice = priceScore < 25;
  if (weakPrice) level = 'review';
  const mixed = fund.score != null && fund.score >= 70 && (weakPrice || deepDown);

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
    priceScore,
    fundScore: fund.score,
    level,
    direction,
    short,
    metrics: { last, sma10, sma40, r13, r52, dd, vol, rsi: rsi14, cagr, years },
    reasons,
    fundReasons: mixed ? [{ tone: 'mid', text: 'สัญญาณขัดกัน: ราคาอ่อนแอมาก แต่การเติบโต/นักวิเคราะห์ยังมองบวก — ตลาดอาจกังวลเรื่องที่ตัวเลขยังไม่สะท้อน ควรอ่านข่าวประกอบก่อนตัดสินใจ' }, ...fund.reasons] : fund.reasons,
    mixed,
    interest: interestOf(ins),
    news: newsOf(ins),
  };
}

const REC_TH = { strong_buy: 'ซื้อมาก', buy: 'ซื้อ', hold: 'ถือ', underperform: 'ต่ำกว่าตลาด', sell: 'ขาย', strong_sell: 'ขาย' };
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// คะแนนพื้นฐาน & ข่าว — ใช้เฉพาะส่วนที่มีข้อมูล แล้วถ่วงน้ำหนักใหม่ · ไม่มีเลย = null
function fundamentals(ins, last) {
  const parts = [];
  const reasons = [];
  const f = ins && ins.fund && typeof ins.fund === 'object' ? ins.fund : null;
  if (f) {
    const rg = num(f.revGrowth);
    const eg = num(f.earnGrowth);
    const g = [];
    if (rg != null) {
      g.push(clamp01(rg / 0.4)); // 0% → 0 · 40% → เต็ม
      reasons.push({ tone: rg >= 0.1 ? 'good' : rg < 0 ? 'bad' : 'mid', text: `รายได้โต ${pct(rg)} (เทียบช่วงเดียวกันปีก่อน)` });
    }
    if (eg != null) {
      g.push(clamp01((eg + 0.1) / 0.6)); // −10% → 0 · 50% → เต็ม
      reasons.push({ tone: eg >= 0.1 ? 'good' : eg < 0 ? 'bad' : 'mid', text: `กำไรโต ${pct(eg)} (เทียบช่วงเดียวกันปีก่อน)` });
    }
    if (g.length) parts.push([0.35, avg(g)]);
    const rec = num(f.recMean);
    const n = num(f.analysts);
    if (rec != null && n != null && n >= 3) {
      parts.push([0.35, clamp01((3 - rec) / 1.5)]); // ส่วนใหญ่ได้ "ซื้อ" อยู่แล้ว → 1.5 = เต็ม · 3.0 (ถือ) = 0
      const key = REC_TH[f.recKey] || (rec <= 1.8 ? 'ซื้อมาก' : rec <= 2.5 ? 'ซื้อ' : rec <= 3.5 ? 'ถือ' : 'ขาย');
      reasons.push({ tone: rec <= 2.5 ? 'good' : rec > 3.5 ? 'bad' : 'mid', text: `นักวิเคราะห์ ${n} คน แนะนำ "${key}" (คะแนน ${rec.toFixed(1)}/5 · 1 = ซื้อมาก)` });
    }
    const target = num(f.target);
    if (target != null && last > 0 && n != null && n >= 3) {
      const up = target / last - 1;
      parts.push([0.15, clamp01(up / 0.4)]); // ราคาเป้าหมายมักสูงกว่าราคาจริง → 0% = 0 · 40% = เต็ม
      reasons.push({ tone: up >= 0.1 ? 'good' : up < 0 ? 'bad' : 'mid', text: `ราคาเป้าหมายเฉลี่ย ${target.toLocaleString('en-US', { maximumFractionDigits: 2 })} (${pct(up)} จากราคาล่าสุด)` });
    }
    const m = num(f.margin);
    if (m != null) reasons.push({ tone: m >= 0.15 ? 'good' : m < 0 ? 'bad' : 'mid', text: `อัตรากำไรสุทธิ ${pct(m).replace('+', '')}` });
  }
  const tn = ins && ins.tone && typeof ins.tone === 'object' ? ins.tone : null;
  if (tn && num(tn.score) != null && (num(tn.pos) || 0) + (num(tn.neg) || 0) >= 3) {
    parts.push([0.15, clamp01((tn.score + 1) / 2)]);
    const word = tn.score >= 0.2 ? 'ค่อนข้างบวก' : tn.score <= -0.2 ? 'ค่อนข้างลบ' : 'กลางๆ';
    reasons.push({ tone: tn.score >= 0.2 ? 'good' : tn.score <= -0.2 ? 'bad' : 'mid', text: `โทนข่าวช่วงนี้ ${word} (หัวข่าวบวก ${tn.pos} / ลบ ${tn.neg} — ประเมินคร่าวๆ จากคำในหัวข่าว)` });
  }
  // ต้องมีข้อมูลการเติบโตหรือนักวิเคราะห์อย่างน้อย 1 อย่าง — โทนข่าวอย่างเดียว (เช่น ETF) ไม่พอคิดคะแนนพื้นฐาน
  if (!parts.some(([w]) => w >= 0.35)) return { score: null, reasons };
  const w = parts.reduce((a, [x]) => a + x, 0);
  return { score: Math.round((100 * parts.reduce((a, [x, v]) => a + x * v, 0)) / w), reasons };
}

// ความสนใจ (แสดงเป็นข้อมูล ไม่เอาไปคิดคะแนน): จำนวนข่าว 7 วัน เทียบปกติ · ยอดคนเข้าดู Wikipedia
function interestOf(ins) {
  if (!ins) return null;
  const out = {};
  const b = ins.buzz;
  if (b && num(b.n7) != null && num(b.n30) != null) {
    // Google News ส่งไม่เกิน ~100 ข่าว → ถ้าใกล้เพดาน เทียบกับช่วงก่อนไม่ได้ (ข่าวเก่าถูกตัด)
    const capped = b.n30 >= 90;
    const base = Math.max(0, b.n30 - b.n7) * (7 / 23); // ข่าวต่อสัปดาห์ในช่วงก่อนหน้า
    out.news = { n7: b.n7, n30: b.n30, capped, perWeek: Math.round(base), ratio: !capped && base >= 1 && b.n30 >= 10 ? b.n7 / base : null };
  }
  const wk = ins.wiki;
  if (wk && num(wk.avg7) != null && num(wk.avg30) != null && wk.avg30 > 0) {
    out.wiki = { avg7: wk.avg7, avg30: wk.avg30, change: wk.avg7 / wk.avg30 - 1, title: String(wk.title || '') };
  }
  return out.news || out.wiki ? out : null;
}

// ข่าว: เฉพาะลิงก์ https และข้อมูลที่ถูกรูปแบบ
function newsOf(ins) {
  if (!ins || !Array.isArray(ins.news)) return [];
  return ins.news
    .filter((x) => x && typeof x.title === 'string' && typeof x.url === 'string' && /^https:\/\//.test(x.url))
    .slice(0, 8)
    .map((x) => ({ t: num(x.t), title: x.title.slice(0, 200), pub: String(x.pub || '').slice(0, 60), url: x.url, lang: x.lang === 'th' ? 'th' : 'en', tone: x.tone === 1 ? 1 : x.tone === -1 ? -1 : 0 }));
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
