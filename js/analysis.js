// analysis.js — วิเคราะห์หุ้นด้วยสูตรที่เปิดดูเหตุผลได้ทุกข้อ (ไม่ใช่ AI) — ใช้ประกอบการตัดสินใจ ไม่ใช่คำแนะนำการลงทุน
//
// คะแนนราคา 0–100 (ราคาปิดรายสัปดาห์ 5 ปี)
//   แนวโน้ม 30 · โมเมนตัม 25 · เติบโตระยะยาว 20 · การย่อตัวจากจุดสูงสุด 15 · ความผันผวน 10
// คะแนนพื้นฐาน & ข่าว 0–100 (Yahoo Finance / Google News) — คิดจากส่วนที่มีข้อมูลแล้วเทียบเป็น 100
//   การเติบโต 35 · นักวิเคราะห์ 35 · ราคาเป้าหมาย 15 · โทนหัวข่าว 15
// คะแนนรวม = ราคา 50% + พื้นฐาน & ข่าว 50% · ไม่มีข้อมูลพื้นฐาน (เช่น ETF) = ใช้คะแนนราคาอย่างเดียว

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const pct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(Math.abs(x) >= 1 ? 0 : 1)}%`;
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const W_PRICE = 0.5;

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

// ราคาตามสกุลเงิน (ใช้ในข้อความเหตุผล/แนวทาง)
function fp(n, cur) {
  if (n == null) return '—';
  const dec = Math.abs(n) >= 10000 ? 0 : 2;
  const s = n.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return cur === 'USD' ? '$' + s : cur === 'THB' ? '฿' + s : s;
}

export const LEVELS = {
  strong: { label: 'น่าสะสมต่อ', icon: '🟢', advice: 'แนวโน้มดี สะสมต่อตามแผนได้' },
  ok: { label: 'สะสมตามปกติ', icon: '⚪', advice: 'สะสมตามแผนได้ และติดตามแนวโน้มต่อ' },
  watch: { label: 'เฝ้าระวัง', icon: '🟡', advice: 'ชะลอการเพิ่มเงิน และติดตามใกล้ชิด' },
  review: { label: 'ควรพิจารณา', icon: '🔴', advice: 'แนวโน้มอ่อนแอต่อเนื่อง — ทบทวนว่าจะถือต่อ ลด หรือขาย (ดูข่าวและงบการเงินประกอบ)' },
};

const cache = new Map();

// info = prices.info(sym): { t:[epochDay], p:[ราคาปิดรายสัปดาห์], cur, name, q }
// ins  = prices.insight(sym): { fund, news, buzz, wiki, tone } (ไม่มีก็ได้)
export function analyze(sym, info, stamp = '', ins = null) {
  const key = sym + '|' + stamp;
  if (cache.has(key)) return cache.get(key);
  const res = compute(info, ins);
  cache.set(key, res);
  return res;
}

function compute(info, ins) {
  if (!info || !Array.isArray(info.p) || info.p.length < 8) return null;
  if (!info.p.every((x) => typeof x === 'number' && Number.isFinite(x) && x > 0)) return null; // ข้อมูลเสีย → ไม่วิเคราะห์
  const cur = info.cur || 'USD';
  const p = info.p;
  const t = info.t;
  const n = p.length;
  const last = p[n - 1];
  const years = (t[n - 1] - t[0]) / 365.25;

  // ---------- ตัวชี้วัดราคา ----------
  const sma10 = sma(p, 10); // ~50 วัน
  const sma40 = sma(p, 40); // ~200 วัน
  const sma40Prev = sma(p, 40, n - 8); // 8 สัปดาห์ก่อน
  const ret = (w) => (n > w ? last / p[n - 1 - w] - 1 : null);
  const r13 = ret(13); // ~3 เดือน
  const r52 = ret(52); // ~1 ปี
  const last52 = p.slice(-52);
  const high52 = Math.max(...last52);
  const low52 = Math.min(...last52);
  const dd = last / high52 - 1;
  const rets = [];
  for (let i = Math.max(1, n - 52); i < n; i++) rets.push(p[i] / p[i - 1] - 1);
  const m = avg(rets);
  const vol = Math.sqrt(avg(rets.map((r) => (r - m) ** 2))) * Math.sqrt(52);
  const rsi14 = rsi(p.slice(-60));
  const cagr = years >= 2 ? Math.pow(last / p[0], 1 / years) - 1 : null;
  const short = years < 1; // ข้อมูลน้อยกว่า 1 ปี

  let trendV;
  let direction;
  let trendNote;
  const rising = sma40 != null && sma40Prev != null ? sma40 > sma40Prev : null;
  if (sma40 != null) {
    const above = last > sma40;
    const cross = sma10 > sma40;
    trendV = (above ? 0.5 : 0) + (cross ? 0.3 : 0) + (rising ? 0.2 : 0);
    direction = above && cross ? 'up' : !above && !cross ? 'down' : 'side';
    trendNote = `ราคา ${fp(last, cur)} ${above ? 'เหนือ' : 'ใต้'}เส้น 40 สัปดาห์ (${fp(sma40, cur)}) · เส้นสั้น${cross ? 'เหนือ' : 'ใต้'}เส้นยาว${rising == null ? '' : ` · เส้นยาวชี้${rising ? 'ขึ้น' : 'ลง'}`}`;
  } else {
    const above = sma10 != null && last > sma10;
    trendV = sma10 == null ? 0.45 : above ? 0.6 : 0.3;
    direction = sma10 == null || last === sma10 ? 'side' : above ? 'up' : 'down';
    trendNote = `ข้อมูลไม่ถึง 40 สัปดาห์ — ดูจากเส้น 10 สัปดาห์ (${fp(sma10, cur)}) อย่างเดียว`;
  }
  const momV = 0.5 * clamp01(((r52 ?? r13 ?? 0) + 0.2) / 0.7) + 0.5 * clamp01(((r13 ?? 0) + 0.1) / 0.3);
  const longV = cagr == null ? 0.5 : clamp01((cagr + 0.05) / 0.3);
  const ddV = clamp01(1 + dd / 0.5);
  const volV = clamp01(1 - (vol - 0.2) / 0.6);
  const toneOf = (v) => (v >= 0.66 ? 'good' : v <= 0.33 ? 'bad' : 'mid');
  const priceParts = [
    { label: 'แนวโน้ม', max: 30, v: trendV, note: trendNote },
    { label: 'โมเมนตัม', max: 25, v: momV, note: [r13 != null ? `3 เดือน ${pct(r13)}` : null, r52 != null ? `1 ปี ${pct(r52)}` : null].filter(Boolean).join(' · ') || 'ข้อมูลน้อย' },
    { label: 'เติบโตระยะยาว', max: 20, v: longV, note: cagr == null ? 'ข้อมูลไม่ถึง 2 ปี (ให้คะแนนกลางๆ)' : `เฉลี่ย ${pct(cagr)} ต่อปี (${Math.round(years)} ปี)` },
    { label: 'การย่อตัว', max: 15, v: ddV, note: dd >= 0 ? 'อยู่ที่จุดสูงสุดรอบ 1 ปี' : `ต่ำกว่าจุดสูงสุดรอบ 1 ปี ${pct(dd)}` },
    { label: 'ความผันผวน', max: 10, v: volV, note: `~${Math.round(vol * 100)}% ต่อปี${vol >= 0.6 ? ' (สูงมาก)' : vol >= 0.4 ? ' (ค่อนข้างสูง)' : ''}` },
  ].map((x) => ({ ...x, pts: Math.round(x.max * x.v), tone: toneOf(x.v) }));
  const priceScore = priceParts.reduce((a, x) => a + x.pts, 0);

  // ---------- พื้นฐาน & ข่าว ----------
  const fund = fundamentals(ins, last, cur);
  const score = fund.score == null ? priceScore : Math.round(W_PRICE * priceScore + (1 - W_PRICE) * fund.score);

  // ---------- ระดับ ----------
  // 🔴 สงวนไว้สำหรับตัวที่อ่อนแอชัดเจน ไม่ให้เตือนพร่ำเพรื่อ
  let level = score >= 70 ? 'strong' : score >= 50 ? 'ok' : score >= 28 ? 'watch' : 'review';
  const deepDown = direction === 'down' && dd <= -0.35 && rising === false;
  const weakPrice = priceScore < 25;
  const byScore = level;
  let override = null;
  if (deepDown && !(fund.score != null && fund.score >= 75)) {
    level = 'review'; // ขาลงชัด + ย่อลึก (เว้นพื้นฐานแข็งแรงมาก)
    override = `ขาลงต่อเนื่องและราคาย่อตัวลึก ${pct(dd)} จากจุดสูงสุดรอบ 1 ปี`;
  }
  if (weakPrice) {
    level = 'review'; // ราคาอ่อนแอมาก → ควรพิจารณาเสมอ
    override = `ราคาอ่อนแอมาก (คะแนนราคา ${priceScore} ต่ำกว่า 25)`;
  }
  // ถูกปรับเป็น 🔴 ทั้งที่คะแนนรวมสูงกว่าเกณฑ์ → ลดคะแนนลงมาอยู่ในช่วง 🔴 (< 28) โดยคงลำดับ (×27/100) ให้ตัวเลขตรงกับสีเสมอ
  const overridden = !!override && byScore !== 'review';
  const finalScore = overridden ? Math.min(27, Math.round((score * 27) / 100)) : score;
  const levelNote = overridden ? `ปรับเป็น "ควรพิจารณา" เพราะ${override} — คะแนนรวมก่อนปรับ ${score} (ตามเกณฑ์จะเป็น "${LEVELS[byScore].label}" เพราะพื้นฐาน/นักวิเคราะห์ช่วยดึงขึ้น) จึงลดคะแนนเหลือ ${finalScore} ให้ตรงกับสถานะ` : null;

  // ---------- สัญญาณขัดกัน ----------
  let mixed = null;
  if (fund.score != null && fund.score >= 70 && (priceScore < 40 || deepDown)) {
    mixed = { type: 'priceWeak', text: 'สัญญาณขัดกัน: ราคาอ่อนแอ แต่การเติบโต/นักวิเคราะห์ยังมองบวก — ตลาดอาจกังวลเรื่องที่ตัวเลขยังไม่สะท้อน หรืออาจเป็นจังหวะราคาย่อ ควรอ่านข่าวว่าตลาดกังวลอะไรก่อนตัดสินใจ' };
  } else if (fund.score != null && fund.score <= 35 && priceScore >= 60) {
    mixed = { type: 'priceStrong', text: 'สัญญาณขัดกัน: ราคาขึ้นแรง แต่การเติบโต/นักวิเคราะห์ไม่สนับสนุน — ราคาอาจวิ่งนำพื้นฐาน ระวังการเก็งกำไร ไม่ควรเพิ่มเงินเกินแผน' };
  }

  // ---------- ความมั่นใจของผลวิเคราะห์ ----------
  const analysts = ins && ins.fund ? num(ins.fund.analysts) : null;
  let confidence;
  if (short) confidence = { level: 'low', text: 'ต่ำ — ข้อมูลราคาน้อยกว่า 1 ปี' };
  else if (!ins) confidence = { level: 'mid', text: 'กลาง — ยังไม่มีข้อมูลข่าว/พื้นฐาน ใช้ราคาอย่างเดียว' };
  else if (fund.score == null) confidence = { level: 'mid', text: 'กลาง — ไม่มีงบ/นักวิเคราะห์ (เช่น ETF) ใช้ราคาอย่างเดียว' };
  else if (years >= 3 && analysts != null && analysts >= 10 && fund.coverage >= 70) confidence = { level: 'high', text: `สูง — ราคา ${Math.round(years)} ปี · นักวิเคราะห์ ${analysts} คน` };
  else confidence = { level: 'mid', text: `กลาง — ${analysts != null && analysts < 10 ? `นักวิเคราะห์น้อย (${analysts} คน)` : years < 3 ? `ข้อมูลราคา ${years.toFixed(1)} ปี` : 'ข้อมูลพื้นฐานไม่ครบ'}` };

  // ---------- แนวทาง (ควรทำอะไรต่อ) ----------
  const target = ins && ins.fund ? num(ins.fund.target) : null;
  const titles = {
    strong: 'สะสมต่อตามแผน',
    ok: 'สะสมตามแผนได้ตามปกติ',
    watch: 'ชะลอการเพิ่มเงิน — ซื้อตามแผนขั้นต่ำ หรือพักรอบนี้ไว้ก่อน',
    review: 'ทบทวนการถือ — หยุดเพิ่มเงินชั่วคราว',
  };
  const steps = [];
  if (level === 'review') steps.push('ถามตัวเองว่าเหตุผลที่ซื้อยังจริงอยู่ไหม — ถ้าไม่ใช่แล้ว พิจารณาลดหรือขาย · ถ้ายังเชื่อ ถือต่อได้แต่ไม่ต้องเพิ่มเงิน');
  if (mixed && mixed.type === 'priceWeak') {
    steps.push(
      level === 'review'
        ? 'พื้นฐาน/นักวิเคราะห์ยังดี — ถ้ายังเชื่อในบริษัท ถือต่อได้ แต่รอให้ราคาหยุดลงและกลับเป็นขาขึ้นก่อน ค่อยกลับมาซื้อเพิ่ม'
        : level === 'watch'
          ? 'พื้นฐาน/นักวิเคราะห์ยังดี — ถ้ายังเชื่อในบริษัท ทยอยซื้อทีละน้อยได้ แทนการหยุดทั้งหมด'
          : 'ราคายังอ่อนแม้พื้นฐานดี — ทยอยซื้อตามแผนได้ แต่ยังไม่ต้องเร่งเพิ่มเงินจนกว่าราคาจะกลับเป็นขาขึ้น'
    );
  }
  if (mixed && mixed.type === 'priceStrong') steps.push('ราคาวิ่งนำพื้นฐาน — ไม่ควรเพิ่มเงินเกินแผน และระวังการไล่ราคา');
  if (sma40 != null) {
    if (direction === 'down') steps.push(`สัญญาณดีขึ้น: ราคากลับขึ้นเหนือ ${fp(sma40, cur)} (เส้น 40 สัปดาห์) = แนวโน้มเริ่มกลับเป็นบวก`);
    else if (direction === 'up') steps.push(`จุดที่ต้องระวัง: ถ้าราคาหลุดลงใต้ ${fp(sma40, cur)} (เส้น 40 สัปดาห์) แนวโน้มจะเริ่มอ่อน ควรทบทวน`);
    else steps.push(`ติดตามว่าราคาจะยืนเหนือ ${fp(sma40, cur)} (เส้น 40 สัปดาห์) ได้ไหม — ยืนได้ = แนวโน้มดีขึ้น`);
  }
  if (rsi14 != null && rsi14 >= 70) steps.push(`ระยะสั้นขึ้นแรง (RSI ${Math.round(rsi14)}) — ทยอยซื้อดีกว่าซื้อก้อนใหญ่ครั้งเดียว`);
  if (rsi14 != null && rsi14 <= 30) steps.push(`ระยะสั้นถูกขายหนัก (RSI ${Math.round(rsi14)}) — อาจเด้ง แต่รอให้ราคาหยุดลงก่อนค่อยเพิ่มเงิน`);
  if (short) steps.push('ข้อมูลยังน้อย — ให้น้ำหนักผลวิเคราะห์นี้น้อยลง');
  const levels = [
    { label: 'ราคาล่าสุด', v: last },
    { label: 'เส้นค่าเฉลี่ย 10 สัปดาห์ (ระยะสั้น)', v: sma10 },
    { label: 'เส้นค่าเฉลี่ย 40 สัปดาห์ (แนวโน้มหลัก)', v: sma40 },
    { label: 'สูงสุดรอบ 1 ปี', v: high52 },
    { label: 'ต่ำสุดรอบ 1 ปี', v: low52 },
    ...(target != null && analysts != null && analysts >= 3 ? [{ label: 'ราคาเป้าหมายนักวิเคราะห์', v: target }] : []),
  ]
    .filter((x) => x.v != null)
    .map((x) => ({ ...x, text: fp(x.v, cur), diff: x.label === 'ราคาล่าสุด' ? null : pct(x.v / last - 1) }));

  // ข้อสังเกตเพิ่มเติม
  const notes = [];
  if (rsi14 != null && rsi14 >= 70) notes.push({ tone: 'mid', text: `RSI ${Math.round(rsi14)}: ขึ้นมาแรง ระวังไล่ราคา อาจพักตัว` });
  if (rsi14 != null && rsi14 <= 30) notes.push({ tone: 'mid', text: `RSI ${Math.round(rsi14)}: ถูกขายหนัก อาจเด้งได้` });
  notes.push(...fund.extra);

  return {
    score: finalScore,
    rawScore: score, // คะแนนรวมก่อนปรับตามสถานะ
    priceScore,
    fundScore: fund.score,
    fundCoverage: fund.coverage,
    weights: fund.score == null ? { price: 100, fund: 0 } : { price: W_PRICE * 100, fund: (1 - W_PRICE) * 100 },
    level,
    levelNote,
    direction,
    short,
    mixed,
    confidence,
    priceParts,
    fundParts: fund.parts,
    guidance: { title: titles[level], steps, levels },
    notes,
    metrics: { last, sma10, sma40, high52, low52, r13, r52, dd, vol, rsi: rsi14, cagr, years },
    interest: interestOf(ins),
    news: newsOf(ins),
  };
}

const REC_TH = { strong_buy: 'ซื้อมาก', buy: 'ซื้อ', hold: 'ถือ', underperform: 'ต่ำกว่าตลาด', sell: 'ขาย', strong_sell: 'ขาย' };

// พื้นฐาน & ข่าว — คืน parts (สำหรับตาราง), score (เทียบเป็น 100 จากส่วนที่มีข้อมูล), coverage (น้ำหนักที่มีข้อมูล จาก 100)
function fundamentals(ins, last, cur) {
  const f = ins && ins.fund && typeof ins.fund === 'object' ? ins.fund : null;
  const tn = ins && ins.tone && typeof ins.tone === 'object' ? ins.tone : null;
  const parts = [];
  const extra = [];
  const toneOf = (v) => (v >= 0.66 ? 'good' : v <= 0.33 ? 'bad' : 'mid');

  // การเติบโต: รายได้ 0% → 0 · 40% → เต็ม · กำไร −10% → 0 · 50% → เต็ม (ไตรมาสล่าสุดเทียบปีก่อน)
  const rg = f ? num(f.revGrowth) : null;
  const eg = f ? num(f.earnGrowth) : null;
  const g = [];
  if (rg != null) g.push(clamp01(rg / 0.4));
  if (eg != null) g.push(clamp01((eg + 0.1) / 0.6));
  parts.push({
    label: 'การเติบโต',
    max: 35,
    v: g.length ? avg(g) : null,
    note: g.length ? [rg != null ? `รายได้ ${pct(rg)}` : null, eg != null ? `กำไร ${pct(eg)}` : null].filter(Boolean).join(' · ') + ' (ไตรมาสล่าสุดเทียบปีก่อน — กำไรอาจมีรายการพิเศษ)' : 'ไม่มีข้อมูล',
  });

  // นักวิเคราะห์: 1.5 (ซื้อมาก) = เต็ม · 3.0 (ถือ) = 0 — เกณฑ์เข้ม เพราะส่วนใหญ่แนะนำ "ซื้อ" อยู่แล้ว
  const rec = f ? num(f.recMean) : null;
  const na = f ? num(f.analysts) : null;
  const recOk = rec != null && na != null && na >= 3;
  const key = recOk ? REC_TH[f.recKey] || (rec <= 1.8 ? 'ซื้อมาก' : rec <= 2.5 ? 'ซื้อ' : rec <= 3.5 ? 'ถือ' : 'ขาย') : '';
  parts.push({
    label: 'นักวิเคราะห์',
    max: 35,
    v: recOk ? clamp01((3 - rec) / 1.5) : null,
    note: recOk ? `${na} คน แนะนำ "${key}" (${rec.toFixed(2)}/5 · 1 = ซื้อมาก)` : na != null && na < 3 ? `นักวิเคราะห์น้อยเกินไป (${na} คน)` : 'ไม่มีข้อมูล',
  });

  // ราคาเป้าหมาย: สูงกว่าราคาจริง 0% → 0 · 40% → เต็ม (เป้ามักมองบวกเกินจริง)
  const target = f ? num(f.target) : null;
  const tOk = target != null && last > 0 && recOk;
  const up = tOk ? target / last - 1 : null;
  parts.push({ label: 'ราคาเป้าหมาย', max: 15, v: tOk ? clamp01(up / 0.4) : null, note: tOk ? `${fp(target, cur)} (${pct(up)} จากราคาล่าสุด)` : 'ไม่มีข้อมูล' });

  // โทนข่าว: ประเมินคร่าวๆ จากคำในหัวข่าว (ต้องมีหัวข่าวที่มีโทน ≥ 3)
  const tOk2 = tn && num(tn.score) != null && (num(tn.pos) || 0) + (num(tn.neg) || 0) >= 3;
  parts.push({
    label: 'โทนข่าว',
    max: 15,
    v: tOk2 ? clamp01((tn.score + 1) / 2) : null,
    note: tOk2 ? `หัวข่าวบวก ${tn.pos} / ลบ ${tn.neg} (ประเมินคร่าวๆ จากคำในหัวข่าว)` : 'หัวข่าวที่ประเมินได้น้อยเกินไป',
  });

  for (const x of parts) {
    x.pts = x.v == null ? null : Math.round(x.max * x.v);
    x.tone = x.v == null ? 'none' : toneOf(x.v);
  }
  const m = f ? num(f.margin) : null;
  if (m != null) extra.push({ tone: m >= 0.15 ? 'good' : m < 0 ? 'bad' : 'mid', text: `อัตรากำไรสุทธิ ${pct(m).replace('+', '')}` });

  // ต้องมีการเติบโตหรือนักวิเคราะห์อย่างน้อย 1 อย่าง — โทนข่าวอย่างเดียว (เช่น ETF) ไม่พอคิดคะแนนพื้นฐาน
  const used = parts.filter((x) => x.v != null);
  const coverage = used.reduce((a, x) => a + x.max, 0);
  if (!used.some((x) => x.max >= 35)) return { score: null, parts, coverage: 0, extra };
  const score = Math.round((100 * used.reduce((a, x) => a + x.pts, 0)) / coverage);
  return { score, parts, coverage, extra };
}

// ความสนใจ (แสดงเป็นข้อมูล ไม่เอาไปคิดคะแนน): จำนวนข่าว 7 วัน · ยอดคนเข้าดู Wikipedia
function interestOf(ins) {
  if (!ins) return null;
  const out = {};
  const b = ins.buzz;
  if (b && num(b.n7) != null && num(b.n30) != null) {
    // Google News ส่งไม่เกิน ~100 ข่าว → ถ้าใกล้เพดาน เทียบกับช่วงก่อนไม่ได้ (ข่าวเก่าถูกตัด)
    const capped = b.n30 >= 90;
    const base = Math.max(0, b.n30 - b.n7) * (7 / 23);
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

// แบ่งงบ — คืน Map(stockId → บาท) ปัดเป็นบาท ผลรวม = งบ
//   'equal'   เท่ากันทุกตัว
//   'score'   ถ่วงตามผลวิเคราะห์: 🟢 ได้มากสุด > ⚪ > 🟡 > 🔴 น้อยสุดเสมอ · ภายในระดับเดียวกัน คะแนนสูงได้มากกว่า
//   'balance' เติมตัวที่ยอดซื้อรวมยังน้อย ให้พอร์ตเข้าใกล้สมดุล (ต้องส่ง x.total = ยอดซื้อรวมปัจจุบัน)
//   excludeReview = ไม่ใส่เงินในตัว "ควรพิจารณา"
export function allocate(items, budget, { method = 'equal', excludeReview = false } = {}) {
  const out = new Map(items.map((x) => [x.id, 0]));
  const total = Math.floor(Number(budget) || 0);
  const pool = items.filter((x) => !(excludeReview && x.a && x.a.level === 'review'));
  if (total <= 0 || !pool.length) return out;
  let w;
  if (method === 'score') {
    // ฐานตามระดับ (ห่างกันพอที่คะแนนจะไม่ทำให้ข้ามระดับ) + คะแนนภายในระดับ (0–0.4)
    const BASE = { strong: 3, ok: 2, watch: 1, review: 0.3 };
    w = pool.map((x) => (x.a ? BASE[x.a.level] + x.a.score / 250 : 1.5));
  }
  else if (method === 'balance') {
    // เติมตัวที่ยอดซื้อน้อยสุดก่อน จนเท่าตัวถัดไป แล้วเติมพร้อมกันขึ้นไปเรื่อยๆ จนงบหมด
    const tot = pool.map((x) => Math.max(0, Number(x.total) || 0));
    const sorted = [...tot].sort((a, b) => a - b);
    let level = sorted[0];
    let cum = 0;
    for (let k = 1; k <= sorted.length; k++) {
      cum += sorted[k - 1];
      const L = (total + cum) / k; // ระดับที่ k ตัวล่างสุดจะได้เท่ากัน
      if (k === sorted.length || L <= sorted[k]) { level = L; break; }
    }
    w = tot.map((t) => Math.max(0, level - t));
    if (!w.some((v) => v > 0)) w = pool.map(() => 1);
  } else w = pool.map(() => 1);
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
