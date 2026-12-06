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

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface DashboardSnapshot {
  symbol: string;
  price: number;
  changePct: number;
  hms: {
    candles: Candle[];
    waves: {
      fast: { time: number; value: number }[];
      mid: { time: number; value: number }[];
      slow: { time: number; value: number }[];
    };
    markers: {
      time: number;
      position: 'aboveBar' | 'belowBar';
      color: string;
      shape: 'circle' | 'arrowUp' | 'arrowDown';
      text: string;
    }[];
    hud: {
      flow: string;
      struct: string;
      smartMoney: string;
      liquid: string;
      diverg: string;
      rsi: number;
    };
    bias: string;
  };
  liq: {
    candles: Candle[];
    zones: {
      price: number;
      side: string;
      swept: boolean;
      distAtr: number;
      strength: number;
    }[];
    hud: {
      totalZones: number;
      pivots: number;
      smcPools: number;
      livePools: number;
      sweptPools: number;
      atr: number;
      buckets: {
        lt1: { highs: number; lows: number };
        '1to3': { highs: number; lows: number };
        '3to5': { highs: number; lows: number };
      };
    };
    bias: string;
  };
  waves: {
    candles: Candle[];
    bands: {
      upper: { time: number; value: number }[];
      mid: { time: number; value: number }[];
      lower: { time: number; value: number }[];
    };
    levels: { tp1: number; sl: number };
    hud: {
      volatility: number;
      consolidation: number;
      waveRating: string;
      trendScore: number;
      pressure: number;
      rsi: number;
    };
    mtf: { tf: string; trend: string; reversal: string; rsi: number }[];
    bias: string;
  };
  engine: {
    logs: {
      time: string;
      tag: string;
      message: string;
      source: string;
      severity: string;
    }[];
    confluence: {
      allThreeAgree: boolean;
      direction: string;
      bullCount: number;
      bearCount: number;
      hmsBias: string;
      liqBias: string;
      wavesBias: string;
      waveTrend1h: string;
      trendScore1h: number;
      pressure1h: number;
    };
  };
}

let soundEnabled = true;
let lastAlertKey = '';
let ws: WebSocket | null = null;
let currentSymbol = 'BTC-USDT';

function makeChart(containerId: string): IChartApi {
  const el = document.getElementById(containerId)!;
  const chart = createChart(el, {
    layout: {
      background: { type: ColorType.Solid, color: '#0d111a' },
      textColor: '#8b9bb4',
      fontSize: 11,
    },
    grid: {
      vertLines: { color: 'rgba(30, 39, 56, 0.5)' },
      horzLines: { color: 'rgba(30, 39, 56, 0.5)' },
    },
    rightPriceScale: { borderColor: '#1e2738' },
    timeScale: { borderColor: '#1e2738', timeVisible: true },
    crosshair: { mode: 1 },
  });

  const ro = new ResizeObserver(() => {
    chart.applyOptions({ width: el.clientWidth, height: el.clientHeight });
  });
  ro.observe(el);
  return chart;
}

// Panel 1: HMS
const hmsChart = makeChart('chart-hms');
const hmsCandles: ISeriesApi<'Candlestick'> = hmsChart.addCandlestickSeries({
  upColor: '#38bdf8',
  downColor: '#f43f5e',
  borderVisible: false,
  wickUpColor: '#38bdf8',
  wickDownColor: '#f43f5e',
});
const hmsFast = hmsChart.addLineSeries({ color: '#00e5ff', lineWidth: 1 });
const hmsMid = hmsChart.addLineSeries({ color: '#a855f7', lineWidth: 2 });
const hmsSlow = hmsChart.addLineSeries({ color: '#ec4899', lineWidth: 2 });

// Panel 2: Liquidity Contour Map
const liqChart = makeChart('chart-liq');
const liqCandles: ISeriesApi<'Candlestick'> = liqChart.addCandlestickSeries({
  upColor: '#cbd5e1',
  downColor: '#64748b',
  borderVisible: false,
  wickUpColor: '#cbd5e1',
  wickDownColor: '#64748b',
});
let liqLines: IPriceLine[] = [];

// Panel 3: Market Waves Pro
const wavesChart = makeChart('chart-waves');
const wavesCandles: ISeriesApi<'Candlestick'> = wavesChart.addCandlestickSeries({
  upColor: '#22c55e',
  downColor: '#ef4444',
  borderVisible: false,
  wickUpColor: '#22c55e',
  wickDownColor: '#ef4444',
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
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // Ignore autoplay restriction before user gesture
  }
}

function setBiasPill(id: string, bias: string) {
  const el = document.getElementById(id)!;
  el.textContent = bias;
  el.className = `bias-pill ${bias.includes('BULL') ? 'bull' : bias.includes('BEAR') ? 'bear' : 'neutral'}`;
}

function toCandleData(candles: Candle[]): CandlestickData<Time>[] {
  return candles.map((c) => ({
    time: c.time as Time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }));
}

function toLineData(points: { time: number; value: number }[]): LineData<Time>[] {
  return points.map((p) => ({ time: p.time as Time, value: p.value }));
}

function renderSnapshot(data: DashboardSnapshot) {
  // Topbar
  document.getElementById('live-price')!.textContent = `$${data.price.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  const chgEl = document.getElementById('live-change')!;
  const sign = data.changePct >= 0 ? '+' : '';
  chgEl.textContent = `${sign}${data.changePct.toFixed(2)}%`;
  chgEl.style.color = data.changePct >= 0 ? '#4ade80' : '#f87171';

  // Panel 1: HMS
  hmsCandles.setData(toCandleData(data.hms.candles));
  hmsFast.setData(toLineData(data.hms.waves.fast));
  hmsMid.setData(toLineData(data.hms.waves.mid));
  hmsSlow.setData(toLineData(data.hms.waves.slow));
  hmsCandles.setMarkers(
    data.hms.markers.map((m) => ({
      time: m.time as Time,
      position: m.position,
      color: m.color,
      shape: m.shape,
      text: m.text,
    })) as SeriesMarker<Time>[]
  );
  setBiasPill('hms-bias', data.hms.bias);
  document.getElementById('hud-hms')!.innerHTML = `
    <div class="hud-title">MICROSTRUCTURE</div>
    <div class="hud-row"><span class="hud-k">Flow:</span><span class="hud-v">${data.hms.hud.flow}</span></div>
    <div class="hud-row"><span class="hud-k">Struct:</span><span class="hud-v">${data.hms.hud.struct}</span></div>
    <div class="hud-row"><span class="hud-k">Smart$:</span><span class="hud-v">${data.hms.hud.smartMoney}</span></div>
    <div class="hud-row"><span class="hud-k">Liquid:</span><span class="hud-v">${data.hms.hud.liquid}</span></div>
    <div class="hud-row"><span class="hud-k">Diverg:</span><span class="hud-v">${data.hms.hud.diverg}</span></div>
  `;

  // Panel 2: Liquidity Contour Map
  liqCandles.setData(toCandleData(data.liq.candles));
  liqLines.forEach((l) => liqCandles.removePriceLine(l));
  liqLines = data.liq.zones.map((z) =>
    liqCandles.createPriceLine({
      price: z.price,
      color: z.swept
        ? 'rgba(148, 163, 184, 0.4)'
        : z.side === 'HIGH'
        ? 'rgba(244, 63, 94, 0.85)'
        : 'rgba(34, 197, 94, 0.85)',
      lineWidth: z.swept ? 1 : 2,
      lineStyle: z.swept ? LineStyle.Dotted : LineStyle.Solid,
      axisLabelVisible: true,
      title: `${z.side} ${z.swept ? 'SWEPT' : `${z.strength}%`}`,
    })
  );
  setBiasPill('liq-bias', data.liq.bias);
  document.getElementById('hud-liq')!.innerHTML = `
    <div class="hud-title">LIQUIDITY CONTOUR · ${data.liq.hud.totalZones} ZONES</div>
    <div class="hud-row"><span class="hud-k">Pivots / SMC:</span><span class="hud-v">${data.liq.hud.pivots} / ${data.liq.hud.smcPools}</span></div>
    <div class="hud-row"><span class="hud-k">&lt; 1 ATR:</span><span class="hud-v">H:${data.liq.hud.buckets.lt1.highs} · L:${data.liq.hud.buckets.lt1.lows}</span></div>
    <div class="hud-row"><span class="hud-k">1-3 ATR:</span><span class="hud-v">H:${data.liq.hud.buckets['1to3'].highs} · L:${data.liq.hud.buckets['1to3'].lows}</span></div>
    <div class="hud-row"><span class="hud-k">3-5 ATR:</span><span class="hud-v">H:${data.liq.hud.buckets['3to5'].highs} · L:${data.liq.hud.buckets['3to5'].lows}</span></div>
    <div class="hud-row"><span class="hud-k">Live / Swept:</span><span class="hud-v">${data.liq.hud.livePools} / ${data.liq.hud.sweptPools}</span></div>
  `;

  // Panel 3: Market Waves Pro
  wavesCandles.setData(toCandleData(data.waves.candles));
  wavesUpper.setData(toLineData(data.waves.bands.upper));
  wavesMid.setData(toLineData(data.waves.bands.mid));
  wavesLower.setData(toLineData(data.waves.bands.lower));
  waveLevelLines.forEach((l) => wavesCandles.removePriceLine(l));
  waveLevelLines = [
    wavesCandles.createPriceLine({
      price: data.waves.levels.tp1,
      color: '#22c55e',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'TP1',
    }),
    wavesCandles.createPriceLine({
      price: data.waves.levels.sl,
      color: '#ef4444',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'SL',
    }),
  ];
  setBiasPill('waves-bias', data.waves.bias);
  const mtfHtml = data.waves.mtf
    .map(
      (m) => `
      <div>
        <div style="color:#8b9bb4">${m.tf}</div>
        <div style="color:${m.trend === '+' ? '#4ade80' : '#f87171'};font-weight:700">${m.trend}</div>
        <div style="color:#cbd5e1">${m.reversal}</div>
      </div>`
    )
    .join('');

  document.getElementById('hud-waves')!.innerHTML = `
    <div class="hud-title">MARKET WAVES PRO</div>
    <div class="hud-row"><span class="hud-k">Volatility:</span><span class="hud-v">${data.waves.hud.volatility}%</span></div>
    <div class="hud-row"><span class="hud-k">Consolidation:</span><span class="hud-v">${data.waves.hud.consolidation}</span></div>
    <div class="hud-row"><span class="hud-k">Wave Rating:</span><span class="hud-v">${data.waves.hud.waveRating}</span></div>
    <div class="hud-row"><span class="hud-k">TrendScore:</span><span class="hud-v">${data.waves.hud.trendScore}/10</span></div>
    <div class="mtf-table">${mtfHtml}</div>
  `;

  // Panel 4: Signal Engine & Confluence
  const conf = data.engine.confluence;
  setBiasPill('confluence-pill', conf.allThreeAgree ? `3/3 ${conf.direction}` : conf.direction);

  document.getElementById('signal-log')!.innerHTML = data.engine.logs
    .map(
      (l) => `
      <div class="log-row ${l.severity === 'alert' ? 'alert' : ''}">
        <span class="log-time">${l.time}</span>
        <span class="log-tag ${l.severity}">${l.tag}</span>
        <span>${l.message}</span>
        <span class="log-src">${l.source}</span>
      </div>`
    )
    .join('');

  const agreePct = Math.round((Math.max(conf.bullCount, conf.bearCount) / 3) * 100);
  const scorePct = conf.trendScore1h * 10;
  const pressPct = conf.pressure1h * 10;

  document.getElementById('confluence-bars')!.innerHTML = `
    <div class="conf-row">
      <span class="hud-k">3-Indicator Sync</span>
      <div class="bar-track"><div class="bar-fill" style="width:${agreePct}%;background:${conf.allThreeAgree ? '#a855f7' : '#38bdf8'}"></div></div>
      <span class="hud-v">${Math.max(conf.bullCount, conf.bearCount)}/3 ${conf.direction}</span>
    </div>
    <div class="conf-row">
      <span class="hud-k">TrendScore 1h</span>
      <div class="bar-track"><div class="bar-fill" style="width:${scorePct}%;background:${conf.trendScore1h >= 5 ? '#22c55e' : '#ef4444'}"></div></div>
      <span class="hud-v">${conf.trendScore1h}/10</span>
    </div>
    <div class="conf-row">
      <span class="hud-k">Pressure 1h</span>
      <div class="bar-track"><div class="bar-fill" style="width:${pressPct}%;background:#f59e0b"></div></div>
      <span class="hud-v">${conf.pressure1h}/10</span>
    </div>
  `;

  const banner = document.getElementById('confluence-banner')!;
  if (conf.allThreeAgree) {
    banner.classList.remove('hidden');
    document.getElementById('confluence-banner-text')!.textContent = `⚡ CONFLUENCE ALERT: ALL 3 INDICATORS AGREE (${conf.direction}) ON ${data.symbol} @ $${data.price.toLocaleString()}`;
    const key = `${data.symbol}-${conf.direction}`;
    if (key !== lastAlertKey) {
      lastAlertKey = key;
      playAlertTone(conf.direction === 'BULL');
    }
  } else {
    banner.classList.add('hidden');
  }
}

async function fetchOnce() {
  const res = await fetch(`/api/dashboard?symbol=${encodeURIComponent(currentSymbol)}`);
  const data: DashboardSnapshot = await res.json();
  renderSnapshot(data);
}

function connectWs() {
  if (ws) {
    ws.close();
    ws = null;
  }
  const statusEl = document.getElementById('ws-status')!;
  statusEl.textContent = 'CONNECTING';

  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws/live?symbol=${encodeURIComponent(currentSymbol)}`);
  ws.onopen = () => {
    statusEl.textContent = 'LIVE · WS';
  };
  ws.onmessage = (ev) => {
    const data: DashboardSnapshot = JSON.parse(ev.data);
    renderSnapshot(data);
  };
  ws.onclose = () => {
    statusEl.textContent = 'RECONNECTING';
    setTimeout(connectWs, 4000);
  };
}

document.getElementById('symbol-select')!.addEventListener('change', (e) => {
  currentSymbol = (e.target as HTMLSelectElement).value;
  lastAlertKey = '';
  fetchOnce();
  connectWs();
});

document.getElementById('refresh-btn')!.addEventListener('click', () => fetchOnce());
document.getElementById('sound-toggle')!.addEventListener('click', (e) => {
  soundEnabled = !soundEnabled;
  (e.target as HTMLButtonElement).textContent = `🔔 Sound: ${soundEnabled ? 'ON' : 'OFF'}`;
});

fetchOnce().then(connectWs);
