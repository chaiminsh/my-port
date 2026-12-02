// chart.js — วาดกราฟราคาเป็น SVG (ไม่ใช้ library)
// - sparkline(): กราฟย่อในแถวหุ้น
// - lineChart(): กราฟเต็ม มีเส้นตาราง ป้ายแกน จุดที่ซื้อ และ crosshair + tooltip เมื่อแตะ/ลาก
import { change } from './prices.js';

const DAY = 86400000;
const thMonthYear = (day) => new Date(day * DAY).toLocaleDateString('th-TH', { month: 'short', year: '2-digit' });
const thFullDate = (day) => new Date(day * DAY).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
const thDayMonth = (day) => new Date(day * DAY).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
const thTime = (day) => new Date(day * DAY).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
const thDayTime = (day) => thDayMonth(day) + ' ' + thTime(day);
// ราคา: USD → $ · THB → ฿ · อื่นๆ ต่อท้ายด้วยรหัสสกุลเงิน · ตัวเลขใหญ่ (≥10,000) ไม่แสดงทศนิยม
export const money = (n, cur) => {
  cur = /^[A-Z]{3}$/.test(cur || '') ? cur : ''; // กันค่าแปลกจากไฟล์ข้อมูล
  const dec = Math.abs(n) >= 10000 || (cur === 'THB' && Number.isInteger(n)) ? 0 : 2;
  const num = Number(n).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  if (cur === 'USD') return '$' + num;
  if (cur === 'THB') return '฿' + num;
  return num + (cur ? ' ' + cur : '');
};

// ราคาแบบย่อสำหรับช่องแคบ: ≥ 1 ล้าน → 2.02M
const moneyShort = (n, cur) => {
  if (Math.abs(n) < 1e6) return money(n, cur);
  const m = (n / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'M';
  return cur === 'USD' ? '$' + m : cur === 'THB' ? '฿' + m : m;
};

export const pctText = (pct) => {
  if (pct == null || !Number.isFinite(Number(pct))) return '—'; // ประวัติไม่ถึงช่วงนั้น
  const a = Math.abs(pct);
  return `${pct >= 0 ? '▲' : '▼'} ${a >= 1000 ? (a / 1000).toFixed(1) + 'k' : a.toFixed(1)}%`;
};
export const dirClass = (pct) => (pct == null ? 'flat' : pct >= 0 ? 'up' : 'down');

function scale(ser, w, h, padTop = 0, padBottom = 0) {
  const lo = Math.min(...ser.p);
  const hi = Math.max(...ser.p);
  const span = hi - lo || 1;
  const t0 = ser.t[0];
  const tSpan = ser.t[ser.t.length - 1] - t0 || 1;
  const x = (t) => ((t - t0) / tSpan) * w;
  const y = (p) => padTop + (1 - (p - lo) / span) * (h - padTop - padBottom);
  return { x, y, lo, hi };
}

// กราฟย่อ: เส้นสีตามทิศทาง (ขึ้น/ลง) + จุดปลาย — มีลูกศร ▲▼ คู่กันเสมอ (ไม่ใช้สีอย่างเดียว)
// neutral = สีกลาง (ใช้เมื่อกราฟย่อเป็นคนละช่วงกับตัวเลข % ข้างๆ)
export function sparkline(ser, w = 46, h = 16, { neutral = false } = {}) {
  if (!ser) return '';
  const c = change(ser);
  const { x, y } = scale(ser, w - 3, h, 2, 2);
  const n = ser.p.length;
  const xi = (i) => (ser.intraday ? (i / Math.max(1, n - 1)) * (w - 3) : x(ser.t[i]));
  const pts = ser.t.map((t, i) => `${xi(i).toFixed(1)},${y(ser.p[i]).toFixed(1)}`).join(' ');
  const lx = xi(n - 1);
  const ly = y(ser.p[ser.p.length - 1]);
  return `<svg class="spark ${neutral ? 'flat' : dirClass(c.pct)}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="1.8" fill="currentColor"/></svg>`;
}

// ค่าแกน y แบบตัวเลขกลมๆ
function niceTicks(lo, hi, count = 3) {
  const span = hi - lo || Math.abs(hi) || 1;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count + 0.5) || 10 * mag;
  const ticks = [];
  // ครอบทั้งช่วง: เส้นล่างสุด ≤ ต่ำสุด และเส้นบนสุด ≥ สูงสุด
  for (let v = Math.floor(lo / step) * step; v < hi + step - 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}

const registry = new Map();
let seq = 0;

// กราฟเต็ม — คืน HTML; เรียก attachCharts(root) หลังใส่ลง DOM เพื่อเปิด crosshair
export function lineChart(ser, { purchaseDays = [], unit = 'ราคาปิด' } = {}) {
  const buyLabel = ser.gran === 'd' ? 'วันที่ซื้อ' : ser.gran === 'm' ? 'เดือนที่ซื้อ' : 'สัปดาห์ที่ซื้อ';
  const span = ser.t[ser.t.length - 1] - ser.t[0];
  // ช่วงสั้น → วัน+เดือน · ระหว่างวัน 1 วัน → เวลา · รายเดือน → เดือน+ปี
  const axisDate = ser.intraday ? (span < 1.5 ? thTime : thDayMonth) : span < 200 ? thDayMonth : thMonthYear;
  const tipDate = ser.intraday ? thDayTime : ser.gran === 'm' ? thMonthYear : thFullDate;
  const W = 340;
  const H = 180;
  const padR = 44;
  const padT = 10;
  const padB = 24;
  const plotW = W - padR;
  const lo0 = Math.min(...ser.p);
  const hi0 = Math.max(...ser.p);
  const ticks = niceTicks(lo0, hi0, 4);
  const lo = Math.min(lo0, ticks[0] ?? lo0);
  const hi = Math.max(hi0, ticks[ticks.length - 1] ?? hi0);
  const ySpan = hi - lo || 1;
  const t0 = ser.t[0];
  const tSpan = ser.t[ser.t.length - 1] - t0 || 1;
  const x = (t) => ((t - t0) / tSpan) * plotW;
  const y = (p) => padT + (1 - (p - lo) / ySpan) * (H - padT - padB);

  const xi = (i) => (ser.intraday ? (i / Math.max(1, ser.p.length - 1)) * plotW : x(ser.t[i]));
  const pts = ser.t.map((t, i) => [xi(i), y(ser.p[i])]);
  const line = pts.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ');
  const area = `M0,${H - padB} L${line.split(' ').join(' L')} L${plotW},${H - padB} Z`;

  const grid = ticks
    .map((v) => `<line x1="0" x2="${plotW}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid"/><text x="${W - 2}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="axis">${v >= 1e6 ? (v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'M' : v >= 10000 ? Math.round(v / 1000).toLocaleString('en-US') + 'k' : v.toLocaleString('en-US')}</text>`)
    .join('');
  // 1 วัน: จุดแรกคือราคาปิดรอบก่อน → ป้ายแรกใช้จุดที่ 2 (เวลาเปิดรอบนี้)
  const i0 = ser.intraday && span < 1.5 && ser.t.length > 2 ? 1 : 0;
  const xIdx = [i0, Math.floor((i0 + ser.t.length - 1) / 2), ser.t.length - 1];
  const xLabels = xIdx
    .map((i, k) => `<text x="${xi(i).toFixed(1)}" y="${H - 6}" text-anchor="${k === 0 ? 'start' : k === 2 ? 'end' : 'middle'}" class="axis">${axisDate(ser.t[i])}</text>`)
    .join('');

  // จุดที่ซื้อ: วางบนสัปดาห์ที่ใกล้ที่สุดในช่วงกราฟ
  const marks = [];
  const mKey = (day) => { const dt = new Date(day * DAY); return dt.getUTCFullYear() * 12 + dt.getUTCMonth(); };
  for (const d of purchaseDays) {
    let best = -1;
    if (ser.gran === 'm') {
      best = ser.t.findIndex((t) => mKey(t) === mKey(d)); // รายเดือน: จับคู่เดือนเดียวกัน
    } else if (ser.intraday) {
      best = ser.t.findIndex((t) => Math.floor(t) === d); // ระหว่างวัน: จุดแรกของวันที่ซื้อ
    } else if (d >= ser.t[0] - 3 && d <= ser.t[ser.t.length - 1] + 7) {
      best = 0;
      for (let i = 1; i < ser.t.length; i++) if (Math.abs(ser.t[i] - d) < Math.abs(ser.t[best] - d)) best = i;
    }
    if (best >= 0 && !marks.includes(best)) marks.push(best);
  }
  const markSvg = marks.map((i) => `<circle cx="${pts[i][0].toFixed(1)}" cy="${pts[i][1].toFixed(1)}" r="4.5" class="buy-dot"/>`).join('');

  const id = 'ch' + ++seq;
  registry.set(id, { ser, pts, W, H, plotW, padT, padB, tipDate });
  const c = change(ser);
  return `
  <div class="chart" data-chart="${id}">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="กราฟราคา ${thFullDate(ser.t[0])} ถึง ${thFullDate(ser.t[ser.t.length - 1])} จาก ${money(c.first, ser.cur)} เป็น ${money(c.last, ser.cur)} (${pctText(c.pct)})">
      <defs><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--chart-line)" stop-opacity=".28"/><stop offset="1" stop-color="var(--chart-line)" stop-opacity="0"/></linearGradient></defs>
      ${grid}
      <path d="${area}" fill="url(#${id}g)"/>
      <polyline points="${line}" fill="none" class="price-line"/>
      ${markSvg}
      ${xLabels}
      <line class="xhair" x1="0" x2="0" y1="${padT}" y2="${H - padB}" visibility="hidden"/>
      <circle class="xdot" r="4.5" visibility="hidden"/>
      <rect class="hit" x="0" y="0" width="${plotW}" height="${H}" fill="transparent"/>
    </svg>
    <div class="tip" hidden></div>
  </div>
  <div class="chart-legend">
    <span><i class="lg-line"></i>${unit}${/^[A-Z]{3}$/.test(ser.cur || '') ? ` (${ser.cur})` : ''}</span>
    ${marks.length ? `<span><i class="lg-dot"></i>${buyLabel}</span>` : ''}
  </div>
  <div class="chart-stats">
    <div><small>เริ่ม</small><b>${moneyShort(c.first, ser.cur)}</b></div>
    <div><small>ล่าสุด</small><b>${moneyShort(c.last, ser.cur)}</b></div>
    <div><small>เปลี่ยนแปลง</small><b class="${dirClass(c.pct)}">${pctText(c.pct)}</b></div>
    <div><small>สูงสุด</small><b>${moneyShort(c.high, ser.cur)}</b></div>
    <div><small>ต่ำสุด</small><b>${moneyShort(c.low, ser.cur)}</b></div>
  </div>`;
}

// crosshair: เส้นแนวตั้งตามนิ้ว/เมาส์ เกาะจุดข้อมูลที่ใกล้ที่สุด + tooltip วันที่/ราคา
export function attachCharts(root = document) {
  root.querySelectorAll('.chart[data-chart]').forEach((box) => {
    if (box.dataset.bound) return;
    const info = registry.get(box.dataset.chart);
    if (!info) return;
    box.dataset.bound = '1';
    const svg = box.querySelector('svg');
    const hair = box.querySelector('.xhair');
    const dot = box.querySelector('.xdot');
    const tip = box.querySelector('.tip');
    const show = (clientX) => {
      const r = svg.getBoundingClientRect();
      const vx = ((clientX - r.left) / r.width) * info.W;
      let best = 0;
      for (let i = 1; i < info.pts.length; i++) if (Math.abs(info.pts[i][0] - vx) < Math.abs(info.pts[best][0] - vx)) best = i;
      const [px, py] = info.pts[best];
      hair.setAttribute('x1', px);
      hair.setAttribute('x2', px);
      hair.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', px);
      dot.setAttribute('cy', py);
      dot.setAttribute('visibility', 'visible');
      tip.innerHTML = `<small>${info.tipDate(info.ser.t[best])}</small><b>${money(info.ser.p[best], info.ser.cur)}</b>`;
      tip.hidden = false;
      const left = (px / info.W) * r.width;
      tip.style.left = Math.min(Math.max(left, 50), r.width - 50) + 'px';
    };
    const hide = () => {
      hair.setAttribute('visibility', 'hidden');
      dot.setAttribute('visibility', 'hidden');
      tip.hidden = true;
    };
    svg.addEventListener('pointerdown', (e) => show(e.clientX));
    svg.addEventListener('pointermove', (e) => show(e.clientX));
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('pointercancel', hide);
  });
}
