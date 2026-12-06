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

// Panel 1: HMS + OB/FVG
const hmsChart = makeChart('chart-hms');
const hmsCandles: ISeriesApi<'Candlestick'> = hmsChart.addCandlestickSeries({
  upColor: '#38bdf8', downColor: '#f43f5e', borderVisible: false, wickUpColor: '#38bdf8', wickDownColor: '#f43f5e',
});
const hmsFast = hmsChart.addLineSeries({ color: '#00e5ff', lineWidth: 1 });
const hmsMid = hmsChart.addLineSeries({ color: '#a855f7', lineWidth: 2 });
const hmsSlow = hmsChart.addLineSeries({ color: '#ec4899', lineWidth: 2 });
let hmsZoneLines: IPriceLine[] = [];

// Panel 2: Liq Contour
const liqChart = makeChart('chart-liq');
const liqCandles: ISeriesApi<'Candlestick'> = liqChart.addCandlestickSeries({
  upColor: '#cbd5e1', downColor: '#64748b', borderVisible: false, wickUpColor: '#cbd5e1', wickDownColor: '#64748b',
});
let liqLines: IPriceLine[] = [];

// Panel 3: Market Waves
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

function setBiasPill(id: string, bias: string) {
  const el = document.getElementById(id)!;
  el.textContent = bias;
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

  // Derivatives strip
  document.getElementById('deriv-fr')!.textContent = `${data.derivatives.fundingRatePct}%`;
  document.getElementById('deriv-ls')!.textContent = `${data.derivatives.longShortRatio}`;
  document.getElementById('deriv-sent')!.textContent = data.derivatives.sentiment;

  // Panel 1: HMS + OB & FVG
  hmsCandles.setData(toCandles(data.hms.candles));
  hmsFast.setData(toLine(data.hms.waves.fast));
  hmsMid.setData(toLine(data.hms.waves.mid));
  hmsSlow.setData(toLine(data.hms.waves.slow));
  hmsCandles.setMarkers(data.hms.markers.map((m) => ({ ...m, time: m.time as Time })) as SeriesMarker<Time>[]);

  hmsZoneLines.forEach((l) => hmsCandles.removePriceLine(l));
  hmsZoneLines = [
    ...data.hms.orderBlocks.map((ob) =>
      hmsCandles.createPriceLine({
        price: ob.mid,
        color: ob.side === 'BULL' ? 'rgba(34, 197, 94, 0.85)' : 'rgba(244, 63, 94, 0.85)',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `${ob.side} OB`,
      })
    ),
    ...data.hms.fvgs.map((fvg) =>
      hmsCandles.createPriceLine({
        price: fvg.mid,
        color: fvg.side === 'BULL' ? 'rgba(56, 189, 248, 0.75)' : 'rgba(245, 158, 11, 0.75)',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: false,
        title: `${fvg.side} FVG`,
      })
    ),
  ];

  setBiasPill('hms-bias', data.hms.bias);
  document.getElementById('hud-hms')!.innerHTML = `
    <div class="hud-title">MICROSTRUCTURE · SMC</div>
    <div class="hud-row"><span class="hud-k">Flow:</span><span class="hud-v">${data.hms.hud.flow}</span></div>
    <div class="hud-row"><span class="hud-k">Struct:</span><span class="hud-v">${data.hms.hud.struct}</span></div>
    <div class="hud-row"><span class="hud-k">OB / FVG:</span><span class="hud-v">${data.hms.hud.obCount} / ${data.hms.hud.fvgCount}</span></div>
    <div class="hud-row"><span class="hud-k">Diverg:</span><span class="hud-v">${data.hms.hud.diverg}</span></div>
  `;

  // Panel 2: Liquidity Contour
  liqCandles.setData(toCandles(data.liq.candles));
  liqLines.forEach((l) => liqCandles.removePriceLine(l));
  liqLines = data.liq.zones.map((z) =>
    liqCandles.createPriceLine({
      price: z.price,
      color: z.swept ? 'rgba(148,163,184,0.4)' : z.side === 'HIGH' ? 'rgba(244,63,94,0.85)' : 'rgba(34,197,94,0.85)',
      lineWidth: z.swept ? 1 : 2,
      lineStyle: z.swept ? LineStyle.Dotted : LineStyle.Solid,
      axisLabelVisible: true,
      title: `${z.side} ${z.swept ? 'SWEPT' : `${z.strength}%`}`,
    })
  );
  setBiasPill('liq-bias', data.liq.bias);
  document.getElementById('hud-liq')!.innerHTML = `
    <div class="hud-title">CONTOUR · ${data.liq.hud.totalZones} ZONES</div>
    <div class="hud-row"><span class="hud-k">Pivots / SMC:</span><span class="hud-v">${data.liq.hud.pivots} / ${data.liq.hud.smcPools}</span></div>
    <div class="hud-row"><span class="hud-k">&lt; 1 ATR:</span><span class="hud-v">H:${data.liq.hud.buckets.lt1.highs} L:${data.liq.hud.buckets.lt1.lows}</span></div>
    <div class="hud-row"><span class="hud-k">Live / Swept:</span><span class="hud-v">${data.liq.hud.livePools} / ${data.liq.hud.sweptPools}</span></div>
  `;

  // Panel 3: Market Waves Pro
  wavesCandles.setData(toCandles(data.waves.candles));
  wavesUpper.setData(toLine(data.waves.bands.upper));
  wavesMid.setData(toLine(data.waves.bands.mid));
  wavesLower.setData(toLine(data.waves.bands.lower));
  waveLevelLines.forEach((l) => wavesCandles.removePriceLine(l));
  waveLevelLines = [
    wavesCandles.createPriceLine({ price: data.waves.levels.tp1, color: '#22c55e', lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'TP1' }),
    wavesCandles.createPriceLine({ price: data.waves.levels.tp2, color: '#10b981', lineWidth: 1, lineStyle: LineStyle.Dotted, title: 'TP2' }),
    wavesCandles.createPriceLine({ price: data.waves.levels.sl, color: '#ef4444', lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'SL' }),
  ];
  setBiasPill('waves-bias', data.waves.bias);
  const mtfHtml = data.waves.mtf
    .map((m) => `<div><div style="color:#8b9bb4">${m.tf}</div><div style="color:${m.trend === '+' ? '#4ade80' : '#f87171'};font-weight:700">${m.trend}</div><div>${m.reversal}</div></div>`)
    .join('');
  document.getElementById('hud-waves')!.innerHTML = `
    <div class="hud-title">MARKET WAVES PRO</div>
    <div class="hud-row"><span class="hud-k">Rating:</span><span class="hud-v">${data.waves.hud.waveRating}</span></div>
    <div class="hud-row"><span class="hud-k">Vol / Cons:</span><span class="hud-v">${data.waves.hud.volatility}% · ${data.waves.hud.consolidation}</span></div>
    <div class="mtf-table">${mtfHtml}</div>
  `;

  // Panel 4 (Tab 1): Trade Plan + Weighted Confluence + Signal Log
  const conf = data.engine.confluence;
  const plan = data.engine.tradePlan;
  setBiasPill('confluence-pill', `${conf.score}/100 · ${plan.grade}`);

  const dirColor = plan.direction === 'BULL' ? '#4ade80' : plan.direction === 'BEAR' ? '#f87171' : '#cbd5e1';
  document.getElementById('trade-plan-card')!.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <span><b style="color:${dirColor}">${plan.direction === 'BULL' ? '🟢 LONG' : plan.direction === 'BEAR' ? '🔴 SHORT' : '⚪ WAIT'}</b> · Grade <b>${plan.grade}</b> (${conf.score}/100)</span>
      <span class="hud-k">R:R ${plan.rr1} / ${plan.rr2}</span>
    </div>
    <div class="plan-grid">
      <div class="plan-cell"><span>ENTRY</span><b>${plan.entry}</b></div>
      <div class="plan-cell"><span>STOP LOSS</span><b style="color:#f87171">${plan.sl}</b></div>
      <div class="plan-cell"><span>TP1 (${plan.rr1})</span><b style="color:#4ade80">${plan.tp1}</b></div>
      <div class="plan-cell"><span>TP2 (${plan.rr2})</span><b style="color:#34d399">${plan.tp2}</b></div>
    </div>
  `;

  document.getElementById('confluence-bars')!.innerHTML = `
    <div class="conf-row">
      <span class="hud-k">Weighted Score</span>
      <div class="bar-track"><div class="bar-fill" style="width:${conf.score}%;background:${conf.score >= 72 ? '#a855f7' : '#38bdf8'}"></div></div>
      <span class="hud-v">${conf.score}/100</span>
    </div>
    <div class="conf-row">
      <span class="hud-k">TrendScore 1h</span>
      <div class="bar-track"><div class="bar-fill" style="width:${conf.trendScore1h * 10}%;background:${conf.trendScore1h >= 5 ? '#22c55e' : '#ef4444'}"></div></div>
      <span class="hud-v">${conf.trendScore1h}/10</span>
    </div>
    <div class="conf-row">
      <span class="hud-k">Pressure 1h</span>
      <div class="bar-track"><div class="bar-fill" style="width:${conf.pressure1h * 10}%;background:#f59e0b"></div></div>
      <span class="hud-v">${conf.pressure1h}/10</span>
    </div>
  `;

  document.getElementById('signal-log')!.innerHTML = data.engine.logs
    .map((l) => `<div class="log-row ${l.severity === 'alert' ? 'alert' : ''}"><span class="log-time">${l.time}</span><span class="log-tag ${l.severity}">${l.tag}</span><span>${l.message}</span><span class="log-src">${l.source}</span></div>`)
    .join('');

  const banner = document.getElementById('confluence-banner')!;
  if (conf.allThreeAgree || conf.score >= 80) {
    banner.classList.remove('hidden');
    document.getElementById('confluence-banner-text')!.textContent = `⚡ HIGH CONFLUENCE (${conf.score}/100 · ${plan.grade}): ${conf.direction} on ${data.symbol} @ $${data.price}`;
    const key = `${data.symbol}-${conf.direction}`;
    if (key !== lastAlertKey) { lastAlertKey = key; playAlertTone(conf.direction.includes('BULL')); }
  } else {
    banner.classList.add('hidden');
  }
}

async function fetchOnce() {
  const res = await fetch(`/api/dashboard?symbol=${encodeURIComponent(currentSymbol)}`);
  renderSnapshot(await res.json());
}

function connectWs() {
  if (ws) { ws.close(); ws = null; }
  const statusEl = document.getElementById('ws-status')!;
  statusEl.textContent = 'CONNECTING';
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws/live?symbol=${encodeURIComponent(currentSymbol)}`);
  ws.onopen = () => { statusEl.textContent = 'LIVE · WS'; };
  ws.onmessage = (ev) => renderSnapshot(JSON.parse(ev.data));
  ws.onclose = () => { statusEl.textContent = 'RECONNECTING'; setTimeout(connectWs, 4000); };
}

// Tabs switching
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

// Tab 2: AI Copilot
document.getElementById('run-ai-btn')!.addEventListener('click', async () => {
  const out = document.getElementById('ai-output')!;
  out.textContent = '⏳ Đang phân tích dữ liệu đa khung giờ + OB/FVG + Derivatives...';
  const r = await fetch(`/api/ai/analyze?symbol=${encodeURIComponent(currentSymbol)}`, { method: 'POST' });
  const d = await r.json();
  document.getElementById('ai-engine-label')!.textContent = `Engine: ${d.engine}`;
  out.textContent = d.analysis;
});

// Tab 3: Backtest
document.getElementById('run-bt-btn')!.addEventListener('click', async () => {
  const sumEl = document.getElementById('bt-summary')!;
  const trEl = document.getElementById('bt-trades')!;
  sumEl.innerHTML = '<div class="hud-k">⏳ Đang mô phỏng 300 nến...</div>';
  trEl.innerHTML = '';
  const r = await fetch(`/api/backtest?symbol=${encodeURIComponent(currentSymbol)}&timeframe=1h&bars=300`);
  const d = await r.json();
  const s = d.summary;
  sumEl.innerHTML = `
    <div class="stat-box"><span>WINRATE</span><b style="color:${s.winratePct >= 50 ? '#4ade80' : '#f87171'}">${s.winratePct}%</b></div>
    <div class="stat-box"><span>PROFIT FACTOR</span><b>${s.profitFactor}</b></div>
    <div class="stat-box"><span>NET PNL</span><b style="color:${s.netPnlPct >= 0 ? '#4ade80' : '#f87171'}">${s.netPnlPct >= 0 ? '+' : ''}${s.netPnlPct}%</b></div>
    <div class="stat-box"><span>MAX DD (${s.totalTrades} lệnh)</span><b style="color:#f59e0b">-${s.maxDrawdownPct}%</b></div>
  `;
  trEl.innerHTML = `<div class="trow head"><span>TIME</span><span>SIDE</span><span>ENTRY</span><span>EXIT</span><span>PNL</span></div>` +
    d.trades.map((t: any) => `<div class="trow"><span>${t.time}</span><span style="color:${t.side === 'LONG' ? '#4ade80' : '#f87171'}">${t.side}</span><span>${t.entry}</span><span>${t.exit}</span><b style="color:${t.pnlPct >= 0 ? '#4ade80' : '#f87171'}">${t.pnlPct >= 0 ? '+' : ''}${t.pnlPct}%</b></div>`).join('');
});

// Tab 4: Scanner
document.getElementById('run-scan-btn')!.addEventListener('click', async () => {
  const el = document.getElementById('scanner-list')!;
  el.innerHTML = '<div class="hud-k">⏳ Đang quét 8 cặp coin trực tiếp từ OKX...</div>';
  const r = await fetch('/api/scanner');
  const d = await r.json();
  el.innerHTML = `<div class="trow head"><span>COIN</span><span>PRICE</span><span>SCORE</span><span>BIAS</span><span>FUNDING</span></div>` +
    d.items.map((x: any) => `<div class="trow clickable" data-sym="${x.symbol}">
      <b>${x.symbol.replace('-USDT', '')}</b>
      <span>$${x.price}</span>
      <b style="color:${x.score >= 72 ? '#a855f7' : '#38bdf8'}">${x.score}/100 (${x.grade})</b>
      <span style="color:${x.direction.includes('BULL') ? '#4ade80' : x.direction.includes('BEAR') ? '#f87171' : '#cbd5e1'}">${x.direction}</span>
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

// Tab 5: SQLite Tracker
async function loadTracker() {
  const r = await fetch('/api/tracker');
  const d = await r.json();
  renderTracker(d);
}

function renderTracker(d: any) {
  const s = d.stats;
  document.getElementById('tracker-stats')!.innerHTML = `
    <div class="stat-box"><span>TỔNG KÈO</span><b>${s.total}</b></div>
    <div class="stat-box"><span>ĐANG CHẠY</span><b>${s.pending}</b></div>
    <div class="stat-box"><span>WINRATE THỰC</span><b style="color:#4ade80">${s.winratePct}%</b></div>
    <div class="stat-box"><span>TỔNG PNL</span><b style="color:${s.totalPnlPct >= 0 ? '#4ade80' : '#f87171'}">${s.totalPnlPct >= 0 ? '+' : ''}${s.totalPnlPct}%</b></div>
  `;
  const listEl = document.getElementById('tracker-list')!;
  if (!d.items.length) {
    listEl.innerHTML = '<div class="hud-k">Chưa có kèo nào được lưu. Bấm "📌 Lưu kèo hiện tại" hoặc chờ hệ thống tự ghi kèo ≥ 75 điểm.</div>';
    return;
  }
  listEl.innerHTML = `<div class="trow head"><span>PAIR</span><span>DIR / SCORE</span><span>ENTRY</span><span>STATUS</span><span>ACTION</span></div>` +
    d.items.map((x: any) => `<div class="trow">
      <b>${x.symbol.replace('-USDT', '')}</b>
      <span style="color:${x.direction === 'BULL' ? '#4ade80' : '#f87171'}">${x.direction} (${x.score})</span>
      <span>${x.entry}</span>
      <b>${x.status}${x.pnl_pct != null ? ` (${x.pnl_pct}%)` : ''}</b>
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

// Settings Modal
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
  document.getElementById('settings-msg')!.textContent = '✅ Đã lưu cài đặt vào SQLite!';
});

document.getElementById('test-alert-btn')!.addEventListener('click', async () => {
  const msgEl = document.getElementById('settings-msg')!;
  msgEl.textContent = '⏳ Đang gửi tin nhắn test...';
  const r = await fetch(`/api/alerts/test?symbol=${encodeURIComponent(currentSymbol)}`, { method: 'POST' });
  const d = await r.json();
  msgEl.textContent = `Kết quả: Telegram=${d.results.telegram} | Discord=${d.results.discord}`;
});

// Controls
document.getElementById('symbol-select')!.addEventListener('change', (e) => {
  currentSymbol = (e.target as HTMLSelectElement).value;
  lastAlertKey = '';
  fetchOnce().then(connectWs);
});
document.getElementById('refresh-btn')!.addEventListener('click', () => fetchOnce());
document.getElementById('sound-toggle')!.addEventListener('click', (e) => {
  soundEnabled = !soundEnabled;
  (e.target as HTMLButtonElement).textContent = `🔔 Sound: ${soundEnabled ? 'ON' : 'OFF'}`;
});

fetchOnce().then(connectWs);
