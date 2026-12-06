import './styles.css';
import {
  createChart,
  ColorType,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
  type LineData,
  type SeriesMarker,
  type Time,
  type IPriceLine,
} from 'lightweight-charts';

interface Candle { time: number; open: number; high: number; low: number; close: number; volume: number; }
interface ZoneBox { side: string; top: number; bottom: number; mid: number; time: number; }

interface DashboardSnapshot {
  symbol: string;
  price: number;
  changePct: number;
  derivatives: {
    fundingRatePct: number;
    openInterest: number;
    longShortRatio: number;
    sentiment: string;
    edge: string;
  };
  hms: {
    candles: Candle[];
    waves: { fast: { time: number; value: number }[]; mid: { time: number; value: number }[]; slow: { time: number; value: number }[] };
    orderBlocks: ZoneBox[];
    fvgs: ZoneBox[];
    markers: { time: number; position: 'aboveBar' | 'belowBar'; color: string; shape: 'circle' | 'arrowUp' | 'arrowDown'; text: string }[];
    hud: { flow: string; struct: string; smartMoney: string; liquid: string; diverg: string; rsi: number; obCount: number; fvgCount: number };
    bias: string;
  };
  liq: {
    candles: Candle[];
    zones: { price: number; side: string; swept: boolean; distAtr: number; strength: number }[];
    hud: {
      totalZones: number; pivots: number; smcPools: number; livePools: number; sweptPools: number; atr: number;
      buckets: { lt1: { highs: number; lows: number }; '1to3': { highs: number; lows: number }; '3to5': { highs: number; lows: number } };
    };
    bias: string;
  };
  waves: {
    candles: Candle[];
    bands: { upper: { time: number; value: number }[]; mid: { time: number; value: number }[]; lower: { time: number; value: number }[] };
    levels: { tp1: number; tp2: number; sl: number };
    hud: { volatility: number; consolidation: number; waveRating: string; trendScore: number; pressure: number; rsi: number };
    mtf: { tf: string; trend: string; reversal: string; rsi: number }[];
    bias: string;
  };
  engine: {
    logs: { time: string; tag: string; message: string; source: string; severity: string }[];
    confluence: {
      allThreeAgree: boolean; direction: string; score: number; bullScore: number; bearScore: number;
      bullCount: number; bearCount: number; hmsBias: string; liqBias: string; wavesBias: string;
      trendScore1h: number; pressure1h: number;
    };
    tradePlan: { direction: string; grade: string; entry: number; sl: number; tp1: number; tp2: number; rr1: string; rr2: string };
  };
}

let soundEnabled = true;
let lastAlertKey = '';
let ws: WebSocket | null = null;
let currentSymbol = 'BTC-USDT';

// Bộ từ điển Việt hóa nhãn hệ thống
const VI_MAP: Record<string, string> = {
  BULL: 'TĂNG',
  BEAR: 'GIẢM',
  NEUTRAL: 'TRUNG TÍNH',
  'LEAN BULL': 'NGHIÊNG TĂNG',
  'LEAN BEAR': 'NGHIÊNG GIẢM',
  MIXED: 'HỖN HỢP',
  BULLISH: 'Tăng',
  BEARISH: 'Giảm',
  'TREND UP': 'Xu hướng tăng',
  'TREND DOWN': 'Xu hướng giảm',
  RANGING: 'Đi ngang',
  'BULL DIV': 'Phân kỳ tăng',
  'BEAR DIV': 'Phân kỳ giảm',
  NONE: 'Không có',
  'CROWDED LONG': 'Quá đông Long',
  'CROWDED SHORT': 'Quá đông Short',
  BALANCED: 'Cân bằng',
  'Strong Buy': 'Mua mạnh',
  Buy: 'Mua',
  Sell: 'Bán',
  'Strong Sell': 'Bán mạnh',
  Neutral: 'Trung tính',
  PENDING: 'Đang chạy',
  HIT_TP1: 'Chạm chốt lời 1',
  HIT_TP2: 'Chạm chốt lời 2',
  HIT_SL: 'Chạm cắt lỗ',
  SWEEP: 'QUÉT',
  POOL: 'THANH KHOẢN',
  SCAN: 'QUÉT SÓNG',
  STRUCT: 'CẤU TRÚC',
  ALERT: 'BÁO ĐỘNG',
  '5m': '5p',
  '15m': '15p',
  '1h': '1g',
  '4h': '4g',
  '1D': '1N',
  OB: 'Quá mua',
  OS: 'Quá bán',
};

const vi = (s: string) => VI_MAP[s] || s;

function makeChart(containerId: string): IChartApi {
  const el = document.getElementById(containerId)!;
  const chart = createChart(el, {
    layout: { background: { type: ColorType.Solid, color: '#0d111a' }, textColor: '#8b9bb4', fontSize: 11 },
    grid: { vertLines: { color: 'rgba(30, 39, 56, 0.5)' }, horzLines: { color: 'rgba(30, 39, 56, 0.5)' } },
    rightPriceScale: { borderColor: '#1e2738' },
    timeScale: { borderColor: '#1e2738', timeVisible: true },
    crosshair: { mode: 1 },
  });
  new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth, height: el.clientHeight })).observe(el);
  return chart;
}

// Khung 1: HMS + OB/FVG
const hmsChart = makeChart('chart-hms');
const hmsCandles: ISeriesApi<'Candlestick'> = hmsChart.addCandlestickSeries({
  upColor: '#38bdf8', downColor: '#f43f5e', borderVisible: false, wickUpColor: '#38bdf8', wickDownColor: '#f43f5e',
});
const hmsFast = hmsChart.addLineSeries({ color: '#00e5ff', lineWidth: 1 });
const hmsMid = hmsChart.addLineSeries({ color: '#a855f7', lineWidth: 2 });
const hmsSlow = hmsChart.addLineSeries({ color: '#ec4899', lineWidth: 2 });
let hmsZoneLines: IPriceLine[] = [];

// Khung 2: Bản đồ thanh khoản
const liqChart = makeChart('chart-liq');
const liqCandles: ISeriesApi<'Candlestick'> = liqChart.addCandlestickSeries({
  upColor: '#cbd5e1', downColor: '#64748b', borderVisible: false, wickUpColor: '#cbd5e1', wickDownColor: '#64748b',
});
let liqLines: IPriceLine[] = [];

// Khung 3: Sóng thị trường
const wavesChart = makeChart('chart-waves');
const wavesCandles: ISeriesApi<'Candlestick'> = wavesChart.addCandlestickSeries({
  upColor: '#22c55e', downColor: '#ef4444', borderVisible: false, wickUpColor: '#22c55e', wickDownColor: '#ef4444',
});
const wavesUpper = wavesChart.addLineSeries({ color: 'rgba(34, 197, 94, 0.7)', lineWidth: 1, lineStyle: LineStyle.Dashed });
const wavesMid = wavesChart.addLineSeries({ color: '#f59e0b', lineWidth: 2 });
const wavesLower = wavesChart.addLineSeries({ color: 'rgba(239, 68, 68, 0.7)', lineWidth: 1, lineStyle: LineStyle.Dashed });
let waveLevelLines: IPriceLine[] = [];

function playAlertTone(isBull: boolean) {
  if (!soundEnabled) return;
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isBull ? 880 : 520, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.35);
  } catch {}
}

function setBiasPill(id: string, bias: string, customLabel?: string) {
  const el = document.getElementById(id)!;
  el.textContent = customLabel || vi(bias);
  el.className = `bias-pill ${bias.includes('BULL') ? 'bull' : bias.includes('BEAR') ? 'bear' : 'neutral'}`;
}

const toCandles = (cs: Candle[]): CandlestickData<Time>[] => cs.map((c) => ({ time: c.time as Time, open: c.open, high: c.high, low: c.low, close: c.close }));
const toLine = (pts: { time: number; value: number }[]): LineData<Time>[] => pts.map((p) => ({ time: p.time as Time, value: p.value }));

function renderSnapshot(data: DashboardSnapshot) {
  const dec = data.price < 5 ? 4 : 2;
  document.getElementById('live-price')!.textContent = `$${data.price.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
  const chgEl = document.getElementById('live-change')!;
  chgEl.textContent = `${data.changePct >= 0 ? '+' : ''}${data.changePct.toFixed(2)}%`;
  chgEl.style.color = data.changePct >= 0 ? '#4ade80' : '#f87171';

  // Dòng tiền phái sinh
  document.getElementById('deriv-fr')!.textContent = `${data.derivatives.fundingRatePct}%`;
  document.getElementById('deriv-ls')!.textContent = `${data.derivatives.longShortRatio}`;
  document.getElementById('deriv-sent')!.textContent = vi(data.derivatives.sentiment);

  // Khung 1: HMS + OB & FVG
  hmsCandles.setData(toCandles(data.hms.candles));
  hmsFast.setData(toLine(data.hms.waves.fast));
  hmsMid.setData(toLine(data.hms.waves.mid));
  hmsSlow.setData(toLine(data.hms.waves.slow));
  hmsCandles.setMarkers(data.hms.markers.map((m) => ({
    ...m,
    time: m.time as Time,
    text: m.text === 'H' ? 'Đỉnh' : m.text === 'L' ? 'Đáy' : m.text,
  })) as SeriesMarker<Time>[]);

  hmsZoneLines.forEach((l) => hmsCandles.removePriceLine(l));
  hmsZoneLines = [
    ...data.hms.orderBlocks.map((ob) =>
      hmsCandles.createPriceLine({
        price: ob.mid,
        color: ob.side === 'BULL' ? 'rgba(34, 197, 94, 0.85)' : 'rgba(244, 63, 94, 0.85)',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `OB ${ob.side === 'BULL' ? 'MUA' : 'BÁN'}`,
      })
    ),
    ...data.hms.fvgs.map((fvg) =>
      hmsCandles.createPriceLine({
        price: fvg.mid,
        color: fvg.side === 'BULL' ? 'rgba(56, 189, 248, 0.75)' : 'rgba(245, 158, 11, 0.75)',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: false,
        title: `FVG ${fvg.side === 'BULL' ? 'TĂNG' : 'GIẢM'}`,
      })
    ),
  ];

  setBiasPill('hms-bias', data.hms.bias);
  document.getElementById('hud-hms-body')!.innerHTML = `
    <div class="hud-row"><span class="hud-k">Dòng tiền:</span><span class="hud-v">${vi(data.hms.hud.flow)}</span></div>
    <div class="hud-row"><span class="hud-k">Cấu trúc:</span><span class="hud-v">${vi(data.hms.hud.struct)}</span></div>
    <div class="hud-row"><span class="hud-k tip" data-tip="OB">Vùng OB/FVG:</span><span class="hud-v">${data.hms.hud.obCount} / ${data.hms.hud.fvgCount}</span></div>
    <div class="hud-row"><span class="hud-k">Phân kỳ:</span><span class="hud-v">${vi(data.hms.hud.diverg)}</span></div>
  `;

  // Khung 2: Bản đồ thanh khoản
  liqCandles.setData(toCandles(data.liq.candles));
  liqLines.forEach((l) => liqCandles.removePriceLine(l));
  liqLines = data.liq.zones.map((z) =>
    liqCandles.createPriceLine({
      price: z.price,
      color: z.swept ? 'rgba(148,163,184,0.4)' : z.side === 'HIGH' ? 'rgba(244,63,94,0.85)' : 'rgba(34,197,94,0.85)',
      lineWidth: z.swept ? 1 : 2,
      lineStyle: z.swept ? LineStyle.Dotted : LineStyle.Solid,
      axisLabelVisible: true,
      title: `${z.side === 'HIGH' ? 'ĐỈNH' : 'ĐÁY'} ${z.swept ? 'ĐÃ QUÉT' : `${z.strength}%`}`,
    })
  );
  setBiasPill('liq-bias', data.liq.bias);
  document.getElementById('hud-liq-body')!.innerHTML = `
    <div class="hud-row"><span class="hud-k tip" data-tip="LIQ">Sống / Đã quét:</span><span class="hud-v">${data.liq.hud.livePools} / ${data.liq.hud.sweptPools}</span></div>
    <div class="hud-row"><span class="hud-k tip" data-tip="ATR">Biên độ ATR:</span><span class="hud-v">${data.liq.hud.atr}</span></div>
    <div class="hud-row"><span class="hud-k">Trong 1 ATR:</span><span class="hud-v">Đỉnh:${data.liq.hud.buckets.lt1.highs} Đáy:${data.liq.hud.buckets.lt1.lows}</span></div>
  `;

  // Khung 3: Sóng thị trường
  wavesCandles.setData(toCandles(data.waves.candles));
  wavesUpper.setData(toLine(data.waves.bands.upper));
  wavesMid.setData(toLine(data.waves.bands.mid));
  wavesLower.setData(toLine(data.waves.bands.lower));
  waveLevelLines.forEach((l) => wavesCandles.removePriceLine(l));
  waveLevelLines = [
    wavesCandles.createPriceLine({ price: data.waves.levels.tp1, color: '#22c55e', lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'Chốt lời 1' }),
    wavesCandles.createPriceLine({ price: data.waves.levels.tp2, color: '#10b981', lineWidth: 1, lineStyle: LineStyle.Dotted, title: 'Chốt lời 2' }),
    wavesCandles.createPriceLine({ price: data.waves.levels.sl, color: '#ef4444', lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'Cắt lỗ' }),
  ];
  setBiasPill('waves-bias', data.waves.bias);
  const mtfHtml = data.waves.mtf
    .map((m) => `<div><div style="color:#8b9bb4">${vi(m.tf)}</div><div style="color:${m.trend === '+' ? '#4ade80' : '#f87171'};font-weight:700">${m.trend === '+' ? '▲' : '▼'}</div><div>${vi(m.reversal)}</div></div>`)
    .join('');
  document.getElementById('hud-waves-body')!.innerHTML = `
    <div class="hud-row"><span class="hud-k">Đánh giá:</span><span class="hud-v">${vi(data.waves.hud.waveRating)}</span></div>
    <div class="hud-row"><span class="hud-k tip" data-tip="ADX">Sức mạnh ADX:</span><span class="hud-v">${(data.waves.hud as any).adx ?? '--'}</span></div>
    <div class="hud-row"><span class="hud-k tip" data-tip="RSI">Chỉ số RSI 1g:</span><span class="hud-v">${data.waves.hud.rsi}</span></div>
    <div class="mtf-table">${mtfHtml}</div>
  `;

  // Khung 4 (Tab 1): Kế hoạch cấu trúc + Quản trị vốn + Điểm hợp lưu
  const conf: any = data.engine.confluence;
  const plan: any = data.engine.tradePlan;
  (window as any).__lastPlan = plan;
  setBiasPill('confluence-pill', conf.direction, `${conf.score}/100 · ADX ${conf.adx ?? '--'}`);

  const dirColor = plan.direction === 'BULL' ? '#4ade80' : plan.direction === 'BEAR' ? '#f87171' : '#cbd5e1';
  const dirLabel = plan.direction === 'BULL' ? '🟢 MUA (LONG)' : plan.direction === 'BEAR' ? '🔴 BÁN (SHORT)' : '⚪ ĐỨNG NGOÀI CHỜ';
  const warnHtml = (conf.warnings || []).map((w: string) => `<div style="color:#f59e0b;margin-top:4px">⚠️ ${w}</div>`).join('');
  document.getElementById('trade-plan-card')!.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
      <span><b style="color:${dirColor}">${dirLabel}</b> · <b>${plan.grade}</b> (${conf.score}/100)</span>
      <span class="hud-k">Lời/Lỗ: ${plan.rr1} / ${plan.rr2}</span>
    </div>
    <div class="hud-k" style="margin-top:3px">Cách vào: <b style="color:#e2e8f0">${plan.entryType || 'Giá thị trường'}</b> · Khoảng cắt lỗ: <b>${plan.slPct ?? '--'}%</b></div>
    <div class="plan-grid">
      <div class="plan-cell"><span>ĐIỂM VÀO</span><b>${plan.entry}</b></div>
      <div class="plan-cell"><span>CẮT LỖ CẤU TRÚC</span><b style="color:#f87171">${plan.sl}</b></div>
      <div class="plan-cell"><span>CHỐT LỜI 1 (${plan.rr1})</span><b style="color:#4ade80">${plan.tp1}</b></div>
      <div class="plan-cell"><span>CHỐT LỜI 2 (${plan.rr2})</span><b style="color:#34d399">${plan.tp2}</b></div>
    </div>
    ${warnHtml}
  `;

  updateRiskCalc();

  document.getElementById('confluence-bars')!.innerHTML = `
    <div class="conf-row">
      <span class="hud-k">Điểm hợp lưu</span>
      <div class="bar-track"><div class="bar-fill" style="width:${conf.score}%;background:${conf.score >= 72 ? '#a855f7' : '#38bdf8'}"></div></div>
      <span class="hud-v">${conf.score}/100</span>
    </div>
    <div class="conf-row">
      <span class="hud-k">Sức mạnh ADX 1g</span>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, (conf.adx || 20) * 2.5)}%;background:${(conf.adx || 0) < 18 ? '#f59e0b' : '#22c55e'}"></div></div>
      <span class="hud-v">${conf.adx ?? '--'} ${(conf.adx || 0) < 18 ? '(Đi ngang)' : '(Có sóng)'}</span>
    </div>
    <div class="conf-row">
      <span class="hud-k">Áp lực mua/bán</span>
      <div class="bar-track"><div class="bar-fill" style="width:${conf.pressure1h * 10}%;background:#f59e0b"></div></div>
      <span class="hud-v">${conf.pressure1h}/10</span>
    </div>
  `;

  document.getElementById('signal-log')!.innerHTML = data.engine.logs
    .map((l) => `<div class="log-row ${l.severity === 'alert' ? 'alert' : ''}"><span class="log-time">${l.time}</span><span class="log-tag ${l.severity}">${vi(l.tag)}</span><span>${l.message}</span><span class="log-src">${l.source}</span></div>`)
    .join('');

  const banner = document.getElementById('confluence-banner')!;
  if (conf.allThreeAgree || conf.score >= 82) {
    banner.classList.remove('hidden');
    document.getElementById('confluence-banner-text')!.textContent = `⚡ BÁO ĐỘNG ĐỒNG THUẬN CAO (${conf.score}/100 · ${plan.grade}): ${vi(conf.direction)} trên ${data.symbol} @ $${data.price}`;
    const key = `${data.symbol}-${conf.direction}`;
    if (key !== lastAlertKey) { lastAlertKey = key; playAlertTone(conf.direction.includes('BULL')); }
  } else {
    banner.classList.add('hidden');
  }
}

function updateRiskCalc() {
  const plan: any = (window as any).__lastPlan;
  if (!plan) return;
  const cap = Math.max(10, Number((document.getElementById('risk-capital') as HTMLInputElement)?.value || 1000));
  const rPct = Math.max(0.1, Number((document.getElementById('risk-pct') as HTMLInputElement)?.value || 1));
  localStorage.setItem('smc_risk_cap', String(cap));
  localStorage.setItem('smc_risk_pct', String(rPct));

  const maxLossUsd = cap * (rPct / 100);
  const slDistPct = Math.max(0.2, Math.abs(plan.entry - plan.sl) / Math.max(plan.entry, 1e-6) * 100);
  const posUsd = maxLossUsd / (slDistPct / 100);
  const qty = posUsd / Math.max(plan.entry, 1e-6);
  const safeLev = Math.max(1, Math.min(20, Math.floor(40 / slDistPct)));

  document.getElementById('risk-output')!.innerHTML = `
    <div class="plan-cell"><span>LỖ TỐI ĐA</span><b style="color:#f87171">$${maxLossUsd.toFixed(2)}</b></div>
    <div class="plan-cell"><span>KHỐI LƯỢNG LỆNH</span><b style="color:#38bdf8">$${posUsd.toFixed(0)}</b></div>
    <div class="plan-cell"><span>SỐ LƯỢNG COIN</span><b>${qty.toFixed(4)}</b></div>
    <div class="plan-cell"><span>ĐÒN BẨY AN TOÀN</span><b style="color:#4ade80">≤ ${safeLev}x</b></div>
  `;
  const warnEl = document.getElementById('risk-warn')!;
  warnEl.textContent = rPct > 3
    ? '🚨 Cảnh báo: Rủi ro trên 3%/lệnh rất dễ cháy tài khoản nếu gặp chuỗi thua!'
    : '💡 Mẹo: Luôn đặt cắt lỗ ngay khi vào lệnh. Không có chiến lược nào thắng 100%.';
}

const savedCap = localStorage.getItem('smc_risk_cap');
const savedPct = localStorage.getItem('smc_risk_pct');
if (savedCap) (document.getElementById('risk-capital') as HTMLInputElement).value = savedCap;
if (savedPct) (document.getElementById('risk-pct') as HTMLInputElement).value = savedPct;
document.getElementById('risk-capital')!.addEventListener('input', updateRiskCalc);
document.getElementById('risk-pct')!.addEventListener('input', updateRiskCalc);

async function fetchOnce() {
  const res = await fetch(`/api/dashboard?symbol=${encodeURIComponent(currentSymbol)}`);
  renderSnapshot(await res.json());
}

function connectWs() {
  if (ws) { ws.close(); ws = null; }
  const statusEl = document.getElementById('ws-status')!;
  statusEl.textContent = 'ĐANG KẾT NỐI';
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws/live?symbol=${encodeURIComponent(currentSymbol)}`);
  ws.onopen = () => { statusEl.textContent = 'TRỰC TIẾP'; };
  ws.onmessage = (ev) => renderSnapshot(JSON.parse(ev.data));
  ws.onclose = () => { statusEl.textContent = 'KẾT NỐI LẠI...'; setTimeout(connectWs, 4000); };
}

// Chuyển tab
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = (btn as HTMLElement).dataset.tab!;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${tab}`)!.classList.add('active');
    if (tab === 'tracker') loadTracker();
  });
});

// Tab 2: AI Đọc kèo
document.getElementById('run-ai-btn')!.addEventListener('click', async () => {
  const out = document.getElementById('ai-output')!;
  out.textContent = '⏳ Đang phân tích dữ liệu 3 khung thời gian + Vùng OB/FVG + Dòng tiền Futures...';
  const r = await fetch(`/api/ai/analyze?symbol=${encodeURIComponent(currentSymbol)}`, { method: 'POST' });
  const d = await r.json();
  document.getElementById('ai-engine-label')!.textContent = `Bộ máy: ${d.engine}`;
  out.textContent = d.analysis;
});

// Tab 3: Kiểm thử 1.000 nến
document.getElementById('run-bt-btn')!.addEventListener('click', async () => {
  const sumEl = document.getElementById('bt-summary')!;
  const trEl = document.getElementById('bt-trades')!;
  sumEl.innerHTML = '<div class="hud-k">⏳ Đang tải & mô phỏng 1.000 nến lịch sử (~42 ngày)...</div>';
  trEl.innerHTML = '';
  const r = await fetch(`/api/backtest?symbol=${encodeURIComponent(currentSymbol)}&timeframe=1h&bars=1000`);
  const d = await r.json();
  const s = d.summary;
  document.getElementById('bt-meta')!.textContent = `${d.bars} nến · ${s.reliability || 'Lọc ADX ≥ 18'}`;
  sumEl.innerHTML = `
    <div class="stat-box"><span>TỶ LỆ THẮNG</span><b style="color:${s.winratePct >= 50 ? '#4ade80' : '#f87171'}">${s.winratePct}%</b></div>
    <div class="stat-box"><span>HỆ SỐ LỜI/LỖ</span><b>${s.profitFactor}</b></div>
    <div class="stat-box"><span>LỢI NHUẬN RÒNG</span><b style="color:${s.netPnlPct >= 0 ? '#4ade80' : '#f87171'}">${s.netPnlPct >= 0 ? '+' : ''}${s.netPnlPct}%</b></div>
    <div class="stat-box"><span>SỤT GIẢM (${s.totalTrades} lệnh)</span><b style="color:#f59e0b">-${s.maxDrawdownPct}%</b></div>
  `;
  trEl.innerHTML = `<div class="trow head"><span>THỜI GIAN</span><span>CHIỀU</span><span>GIÁ VÀO</span><span>GIÁ RA</span><span>LÃI / LỖ</span></div>` +
    d.trades.map((t: any) => `<div class="trow"><span>${t.time}</span><span style="color:${t.side === 'LONG' ? '#4ade80' : '#f87171'}">${t.side === 'LONG' ? 'MUA' : 'BÁN'}</span><span>${t.entry}</span><span>${t.exit}</span><b style="color:${t.pnlPct >= 0 ? '#4ade80' : '#f87171'}">${t.pnlPct >= 0 ? '+' : ''}${t.pnlPct}%</b></div>`).join('');
});

// Tab 4: Quét Top 8 Coin
document.getElementById('run-scan-btn')!.addEventListener('click', async () => {
  const el = document.getElementById('scanner-list')!;
  el.innerHTML = '<div class="hud-k">⏳ Đang quét 8 đồng coin trực tiếp từ sàn OKX...</div>';
  const r = await fetch('/api/scanner');
  const d = await r.json();
  el.innerHTML = `<div class="trow head"><span>ĐỒNG COIN</span><span>GIÁ HIỆN TẠI</span><span>ĐIỂM HỢP LƯU</span><span>XU HƯỚNG</span><span>FUNDING</span></div>` +
    d.items.map((x: any) => `<div class="trow clickable" data-sym="${x.symbol}">
      <b>${x.symbol.replace('-USDT', '')}</b>
      <span>$${x.price}</span>
      <b style="color:${x.score >= 72 ? '#a855f7' : '#38bdf8'}">${x.score}/100 (${x.grade})</b>
      <span style="color:${x.direction.includes('BULL') ? '#4ade80' : x.direction.includes('BEAR') ? '#f87171' : '#cbd5e1'}">${vi(x.direction)}</span>
      <span>${x.fundingPct}%</span>
    </div>`).join('');
  el.querySelectorAll('.trow.clickable').forEach((row) => {
    row.addEventListener('click', () => {
      const sym = (row as HTMLElement).dataset.sym!;
      currentSymbol = sym;
      (document.getElementById('symbol-select') as HTMLSelectElement).value = sym;
      fetchOnce().then(connectWs);
    });
  });
});

// Tab 5: Nhật ký kèo SQLite
async function loadTracker() {
  const r = await fetch('/api/tracker');
  renderTracker(await r.json());
}

function renderTracker(d: any) {
  const s = d.stats;
  document.getElementById('tracker-stats')!.innerHTML = `
    <div class="stat-box"><span>TỔNG SỐ KÈO</span><b>${s.total}</b></div>
    <div class="stat-box"><span>ĐANG CHẠY</span><b>${s.pending}</b></div>
    <div class="stat-box"><span>TỶ LỆ THẮNG THẬT</span><b style="color:#4ade80">${s.winratePct}%</b></div>
    <div class="stat-box"><span>TỔNG LÃI / LỖ</span><b style="color:${s.totalPnlPct >= 0 ? '#4ade80' : '#f87171'}">${s.totalPnlPct >= 0 ? '+' : ''}${s.totalPnlPct}%</b></div>
  `;
  const listEl = document.getElementById('tracker-list')!;
  if (!d.items.length) {
    listEl.innerHTML = '<div class="hud-k">Chưa có kèo nào được lưu. Bấm "📌 Lưu kèo hiện tại" hoặc chờ hệ thống tự ghi các kèo ≥ 75 điểm.</div>';
    return;
  }
  listEl.innerHTML = `<div class="trow head"><span>CẶP TIỀN</span><span>CHIỀU / ĐIỂM</span><span>GIÁ VÀO</span><span>TRẠNG THÁI</span><span>XÓA</span></div>` +
    d.items.map((x: any) => `<div class="trow">
      <b>${x.symbol.replace('-USDT', '')}</b>
      <span style="color:${x.direction === 'BULL' ? '#4ade80' : '#f87171'}">${x.direction === 'BULL' ? 'MUA' : 'BÁN'} (${x.score})</span>
      <span>${x.entry}</span>
      <b>${vi(x.status)}${x.pnl_pct != null ? ` (${x.pnl_pct}%)` : ''}</b>
      <button class="btn del-sig" data-id="${x.id}">✕</button>
    </div>`).join('');
  listEl.querySelectorAll('.del-sig').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = (b as HTMLElement).dataset.id!;
      const r = await fetch(`/api/tracker/${id}`, { method: 'DELETE' });
      renderTracker(await r.json());
    });
  });
}

document.getElementById('save-signal-btn')!.addEventListener('click', async () => {
  const r = await fetch(`/api/tracker/record?symbol=${encodeURIComponent(currentSymbol)}`, { method: 'POST' });
  renderTracker(await r.json());
});
document.getElementById('refresh-tracker-btn')!.addEventListener('click', loadTracker);

// Cửa sổ Cài đặt
const modal = document.getElementById('settings-modal')!;
document.getElementById('settings-btn')!.addEventListener('click', async () => {
  modal.classList.remove('hidden');
  const r = await fetch('/api/settings');
  const s = await r.json();
  (document.getElementById('cfg-tg-token') as HTMLInputElement).value = s.telegram_bot_token || '';
  (document.getElementById('cfg-tg-chat') as HTMLInputElement).value = s.telegram_chat_id || '';
  (document.getElementById('cfg-discord') as HTMLInputElement).value = s.discord_webhook_url || '';
  (document.getElementById('cfg-gemini') as HTMLInputElement).value = s.gemini_api_key || '';
  (document.getElementById('cfg-openai') as HTMLInputElement).value = s.openai_api_key || '';
  (document.getElementById('cfg-auto') as HTMLInputElement).checked = s.auto_alerts === 'true';
  document.getElementById('settings-msg')!.textContent = '';
});
document.getElementById('close-settings')!.addEventListener('click', () => modal.classList.add('hidden'));

document.getElementById('save-settings-btn')!.addEventListener('click', async () => {
  const payload = {
    telegram_bot_token: (document.getElementById('cfg-tg-token') as HTMLInputElement).value,
    telegram_chat_id: (document.getElementById('cfg-tg-chat') as HTMLInputElement).value,
    discord_webhook_url: (document.getElementById('cfg-discord') as HTMLInputElement).value,
    gemini_api_key: (document.getElementById('cfg-gemini') as HTMLInputElement).value,
    openai_api_key: (document.getElementById('cfg-openai') as HTMLInputElement).value,
    auto_alerts: (document.getElementById('cfg-auto') as HTMLInputElement).checked ? 'true' : 'false',
  };
  await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  document.getElementById('settings-msg')!.textContent = '✅ Đã lưu cài đặt thành công!';
});

document.getElementById('test-alert-btn')!.addEventListener('click', async () => {
  const msgEl = document.getElementById('settings-msg')!;
  msgEl.textContent = '⏳ Đang gửi tin nhắn thử...';
  const r = await fetch(`/api/alerts/test?symbol=${encodeURIComponent(currentSymbol)}`, { method: 'POST' });
  const d = await r.json();
  const tg = d.results.telegram === 'sent' ? 'Đã gửi' : d.results.telegram === 'skipped' ? 'Chưa cấu hình' : d.results.telegram;
  const dc = d.results.discord === 'sent' ? 'Đã gửi' : d.results.discord === 'skipped' ? 'Chưa cấu hình' : d.results.discord;
  msgEl.textContent = `Kết quả: Telegram = ${tg} | Discord = ${dc}`;
});

// Điều khiển chính
document.getElementById('symbol-select')!.addEventListener('change', (e) => {
  currentSymbol = (e.target as HTMLSelectElement).value;
  lastAlertKey = '';
  fetchOnce().then(connectWs);
});
document.getElementById('refresh-btn')!.addEventListener('click', () => fetchOnce());
document.getElementById('sound-toggle')!.addEventListener('click', (e) => {
  soundEnabled = !soundEnabled;
  (e.target as HTMLButtonElement).textContent = `🔔 Âm thanh: ${soundEnabled ? 'BẬT' : 'TẮT'}`;
});

// Từ điển thuật ngữ + Tooltip + Kéo thả/Thu gọn HUD
const TIPS: Record<string, { title: string; desc: string; adv: string }> = {
  ADX: { title: 'ADX — Sức mạnh xu hướng (0–100)', desc: 'Đo xem giá đang chạy mạnh hay đi ngang (KHÔNG chỉ hướng tăng/giảm).', adv: '👉 Dưới 18: đi ngang (đứng ngoài). 18–28: có sóng. Trên 28: xu hướng mạnh, chỉ đánh thuận chiều.' },
  ATR: { title: 'ATR — Biên độ dao động trung bình', desc: 'Cho biết trung bình mỗi cây nến dao động bao nhiêu USD.', adv: '👉 ATR cao nghĩa là giá giật mạnh → đặt Cắt lỗ rộng hơn và giảm đòn bẩy.' },
  OB: { title: 'OB (Order Block) — Khối lệnh cá mập', desc: 'Vùng giá dòng tiền lớn từng gom mua mạnh hoặc xả bán mạnh.', adv: '👉 Nên chờ giá hồi về vùng OB rồi mới vào lệnh thay vì mua đuổi.' },
  FVG: { title: 'FVG (Fair Value Gap) — Khoảng trống giá', desc: 'Khoảng trống mất cân bằng khi giá chạy quá nhanh qua 3 cây nến.', adv: '👉 Giá thường quay lại lấp FVG trước khi chạy tiếp.' },
  RSI: { title: 'RSI — Chỉ số sức mạnh tương đối (0–100)', desc: 'Đo thị trường đang quá nóng hay quá lạnh.', adv: '👉 Trên 70 là quá mua (hạn chế mua đuổi); dưới 30 là quá bán (hạn chế bán đuổi).' },
  LIQ: { title: 'Vùng thanh khoản & Quét thanh khoản', desc: 'Nơi tập trung nhiều lệnh Cắt lỗ của đám đông trên đỉnh/dưới đáy cũ.', adv: '👉 Cá mập hay đẩy vượt đỉnh/đáy cũ quét SL rồi mới đảo chiều thật.' },
  FUNDING: { title: 'Phí Funding (Futures)', desc: 'Phí giữa phe Long và Short trên hợp đồng tương lai.', adv: '👉 Dương cao (>0.03%) = quá đông Long (dễ rũ giảm); Âm sâu (<-0.01%) = quá đông Short (dễ kéo tăng).' },
  LS: { title: 'Tỷ lệ Long / Short', desc: 'Tỷ lệ số tài khoản đặt Tăng chia cho số tài khoản đặt Giảm.', adv: '👉 Quá lệch (>1.8 hoặc <0.75) thường dễ bị quét ngược chiều đám đông.' },
  RR: { title: 'Cắt lỗ (SL) · Chốt lời (TP) · R:R', desc: 'Tỷ lệ giữa số tiền thắng so với số tiền mất nếu thua.', adv: '👉 Chọn kèo R:R ≥ 1:1.8 để chỉ cần thắng 45–50% vẫn có lãi.' },
};

const tipEl = document.getElementById('tooltip')!;
function showTip(key: string, x: number, y: number) {
  const t = TIPS[key];
  if (!t) return;
  tipEl.innerHTML = `<b>${t.title}</b><div>${t.desc}</div><div style="color:#4ade80;margin-top:4px">${t.adv}</div>`;
  tipEl.style.display = 'block';
  const left = Math.min(window.innerWidth - tipEl.offsetWidth - 10, Math.max(10, x + 12));
  const top = y + tipEl.offsetHeight + 16 > window.innerHeight ? Math.max(10, y - tipEl.offsetHeight - 12) : y + 14;
  tipEl.style.left = `${left}px`;
  tipEl.style.top = `${top}px`;
}
document.addEventListener('mousemove', (e) => {
  const target = (e.target as HTMLElement)?.closest('[data-tip]') as HTMLElement | null;
  if (target?.dataset.tip) showTip(target.dataset.tip, e.clientX, e.clientY);
  else tipEl.style.display = 'none';
});

const glossModal = document.getElementById('gloss-modal')!;
document.getElementById('gloss-body')!.innerHTML = Object.values(TIPS)
  .map((t) => `<div class="gitem"><b>${t.title}</b><div>${t.desc}</div><span class="adv">${t.adv}</span></div>`)
  .join('');
document.getElementById('gloss-btn')!.addEventListener('click', () => glossModal.classList.remove('hidden'));
document.getElementById('close-gloss')!.addEventListener('click', () => glossModal.classList.add('hidden'));

document.querySelectorAll<HTMLElement>('.hud-overlay').forEach((hud) => {
  const id = hud.dataset.hudId || 'hud';
  const bar = hud.querySelector('.hud-bar') as HTMLElement;
  const minBtn = hud.querySelector('.hud-min') as HTMLButtonElement;
  const parent = hud.parentElement!;

  const saved = JSON.parse(localStorage.getItem('smc_hud_' + id) || 'null');
  if (saved) {
    if (saved.left != null && saved.top != null) {
      hud.style.right = 'auto';
      hud.style.left = `${saved.left}px`;
      hud.style.top = `${saved.top}px`;
    }
    if (saved.collapsed) {
      hud.classList.add('collapsed');
      minBtn.textContent = '+';
    }
  }
  const save = () =>
    localStorage.setItem(
      'smc_hud_' + id,
      JSON.stringify({
        left: hud.style.left ? parseInt(hud.style.left, 10) : null,
        top: hud.style.top ? parseInt(hud.style.top, 10) : null,
        collapsed: hud.classList.contains('collapsed'),
      })
    );
  minBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    hud.classList.toggle('collapsed');
    minBtn.textContent = hud.classList.contains('collapsed') ? '+' : '−';
    save();
  });

  let dragging = false;
  let offX = 0;
  let offY = 0;
  const start = (cx: number, cy: number) => {
    dragging = true;
    const r = hud.getBoundingClientRect();
    const pr = parent.getBoundingClientRect();
    hud.style.right = 'auto';
    hud.style.left = `${r.left - pr.left}px`;
    hud.style.top = `${r.top - pr.top}px`;
    offX = cx - r.left;
    offY = cy - r.top;
  };
  const move = (cx: number, cy: number) => {
    if (!dragging) return;
    const pr = parent.getBoundingClientRect();
    const nx = Math.max(4, Math.min(Math.max(0, pr.width - hud.offsetWidth - 4), cx - pr.left - offX));
    const ny = Math.max(4, Math.min(Math.max(0, pr.height - hud.offsetHeight - 4), cy - pr.top - offY));
    hud.style.left = `${Math.round(nx)}px`;
    hud.style.top = `${Math.round(ny)}px`;
  };
  const end = () => { if (dragging) { dragging = false; save(); } };

  bar.addEventListener('mousedown', (e) => { if (e.target !== minBtn) start(e.clientX, e.clientY); });
  window.addEventListener('mousemove', (e) => move(e.clientX, e.clientY));
  window.addEventListener('mouseup', end);
  bar.addEventListener('touchstart', (e) => { if (e.target !== minBtn) start(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
  window.addEventListener('touchmove', (e) => { if (dragging) move(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
  window.addEventListener('touchend', end);
});

fetchOnce().then(connectWs);
