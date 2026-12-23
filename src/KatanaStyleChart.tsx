import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  CrosshairMode,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { RotateCcw } from 'lucide-react';
import {
  MYT_OFFSET_MS,
  TF_DURATION_MS,
  calculateEMA,
  toMytDate,
  type BreakoutMarker,
  type Candle,
  type ChartEntryMarker,
  type ChartTimeframe,
  type KillzoneWindow,
  type PriceZone,
  type SignalStatus,
  type StructureEvent,
} from './engine';
import { evaluateXauMaster } from './xauMaster';
import type { DolProResult } from './dolPro';
import {
  evaluateHeavyAbsorption,
  evaluateHvnProfile,
  formatCompactVolume,
} from './orderflowProfile';

export type ChartViewMode = 'confluence' | 'tradingview';
export type UiLang = 'bm' | 'en';

export interface KatanaChartProps {
  candles: Candle[];
  timeframe: ChartTimeframe;
  onTimeframeChange: (tf: ChartTimeframe) => void;
  chartViewMode: ChartViewMode;
  onChartViewModeChange: (mode: ChartViewMode) => void;
  zones: PriceZone[];
  nearestBuyZone: PriceZone | null;
  nearestSellZone: PriceZone | null;
  distanceToBuyZonePips: number;
  distanceToSellZonePips: number;
  structures: StructureEvent[];
  breakouts: BreakoutMarker[];
  entryMarkers: ChartEntryMarker[];
  currentPrice: number;
  activeKillzone: KillzoneWindow | null;
  updatedAtMs: number;
  showEma: boolean;
  onToggleEma: () => void;
  lang: UiLang;
  tvSymbol?: string;
  assetLabel?: string;
  htfCandles: Candle[];
  useXauMaster: boolean;
  dolPro?: DolProResult | null;
  signalStatus?: SignalStatus;
  activeTrade?: {
    direction: 'BUY' | 'SELL';
    entryPrice: number;
    slPrice: number;
    tp1Price: number;
    tp2Price: number;
    beTriggerPrice?: number;
    breakevenArmed?: boolean;
  } | null;
}

const TV_INTERVAL_MAP: Record<ChartTimeframe, string> = {
  M5: '5',
  M15: '15',
  M30: '30',
  H1: '60',
  H4: '240',
};

const MALAY_MONTHS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];

function formatMytShort(utcMs: number): string {
  const d = toMytDate(utcMs);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = MALAY_MONTHS[d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${mon} · ${hh}:${mm}`;
}

function formatMytFullTime(utcMs: number): string {
  const d = toMytDate(utcMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss} MYT`;
}

function formatMytAxisTick(timeSec: number, tf: ChartTimeframe): string {
  const d = toMytDate(timeSec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  if (tf === 'H1' || tf === 'H4') {
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${day}/${d.getUTCMonth() + 1} ${hh}:00`;
  }
  return `${hh}:${mm}`;
}

function toChartSec(ms: number): UTCTimestamp {
  return Math.floor(ms / 1000) as UTCTimestamp;
}

export const KatanaStyleChart: React.FC<KatanaChartProps> = ({
  candles,
  timeframe,
  onTimeframeChange,
  chartViewMode,
  onChartViewModeChange,
  zones,
  nearestBuyZone,
  nearestSellZone,
  distanceToBuyZonePips,
  distanceToSellZonePips,
  structures,
  breakouts,
  entryMarkers,
  currentPrice,
  activeKillzone,
  updatedAtMs,
  showEma,
  onToggleEma,
  lang,
  tvSymbol = 'PEPPERSTONE:XAUUSD',
  assetLabel = 'XAUUSD',
  htfCandles,
  useXauMaster,
  dolPro = null,
  signalStatus = 'WAIT',
  activeTrade = null,
}) => {
  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const emaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const drawOverlayRef = useRef<() => void>(() => {});
  const lastFittedTfRef = useRef<string | null>(null);

  const [showStructure, setShowStructure] = useState(true);
  const [showXauMaster, setShowXauMaster] = useState(true);
  const [showDolPro, setShowDolPro] = useState(true);
  const [showHvn, setShowHvn] = useState(true);
  const [showAbsorption, setShowAbsorption] = useState(true);
  const [showDetails, setShowDetails] = useState(true);
  const [hoverCandle, setHoverCandle] = useState<Candle | null>(null);

  // Deduplicate & sort candles strictly ascending by second timestamp for Lightweight Charts
  const cleanCandles = useMemo(() => {
    const bySec = new Map<number, Candle>();
    for (const c of candles) {
      const sec = Math.floor(c.time / 1000);
      if (!Number.isFinite(sec) || ![c.open, c.high, c.low, c.close].every(Number.isFinite)) continue;
      bySec.set(sec, c);
    }
    return Array.from(bySec.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, c]) => c);
  }, [candles]);

  const candleVolumeBySec = useMemo(() => {
    const m = new Map<number, number>();
    for (const c of cleanCandles) {
      m.set(Math.floor(c.time / 1000), Number.isFinite(c.volume) ? c.volume : 0);
    }
    return m;
  }, [cleanCandles]);
  const candleVolRef = useRef<Map<number, number>>(candleVolumeBySec);
  candleVolRef.current = candleVolumeBySec;

  // ATAS Orderflow ports: HVN Volume Profile & Heavy Absorption (non-repainting on closed bars)
  const hvnOverlay = useMemo(
    () => (showHvn ? evaluateHvnProfile(cleanCandles, timeframe) : null),
    [showHvn, cleanCandles, timeframe]
  );

  const absOverlay = useMemo(() => {
    if (!showAbsorption) return null;
    const tfMs = TF_DURATION_MS[timeframe];
    const closed = cleanCandles.filter((c) => c.time + tfMs <= updatedAtMs);
    return evaluateHeavyAbsorption(closed);
  }, [showAbsorption, cleanCandles, timeframe, updatedAtMs]);

  const ema20Points = useMemo(() => {
    if (cleanCandles.length < 2) return [];
    const vals = calculateEMA(cleanCandles, 20);
    return cleanCandles.map((c, i) => ({
      time: toChartSec(c.time),
      value: vals[i],
    }));
  }, [cleanCandles]);

  // XAU Master runs on closed candles only, so it never repaints.
  const xmOverlay = useMemo(() => {
    if (!useXauMaster || !showXauMaster) return null;
    const tfMs = TF_DURATION_MS[timeframe];
    const closed = cleanCandles.filter((c) => c.time + tfMs <= updatedAtMs);
    const htfClosed = htfCandles.filter((c) => c.time + TF_DURATION_MS.H1 <= updatedAtMs);
    return evaluateXauMaster(closed, htfClosed, { smcEnabled: timeframe !== 'H4' }, { tfMs, htfTfMs: TF_DURATION_MS.H1 });
  }, [useXauMaster, showXauMaster, cleanCandles, htfCandles, timeframe, updatedAtMs]);

  const drawZones = xmOverlay ? xmOverlay.zones : zones;

  // Initialize TradingView Lightweight Charts once in confluence mode
  useEffect(() => {
    if (chartViewMode !== 'confluence') return;
    const host = chartHostRef.current;
    if (!host) return;

    const chart = createChart(host, {
      width: host.clientWidth || 720,
      height: host.clientHeight || 460,
      layout: {
        background: { color: '#080B0F' },
        textColor: '#94A3B8',
        fontFamily: 'Inter, ui-monospace, SFMono-Regular, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.06)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.06)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(167, 139, 250, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#4C1D95',
        },
        horzLine: {
          color: 'rgba(167, 139, 250, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#4C1D95',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.14)',
        scaleMargins: { top: 0.1, bottom: 0.12 },
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.14)',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 9,
        tickMarkFormatter: (time: Time) => {
          if (typeof time !== 'number') return '';
          return formatMytAxisTick(time, timeframe);
        },
      },
      localization: {
        timeFormatter: (time: Time) => {
          if (typeof time !== 'number') return '';
          return formatMytShort(time * 1000);
        },
        priceFormatter: (p: number) => p.toFixed(2),
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { axisPressedMouseMove: { time: true, price: true }, mouseWheel: true, pinch: true },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#00E676',
      downColor: '#F43F5E',
      borderUpColor: '#00E676',
      borderDownColor: '#F43F5E',
      wickUpColor: '#00E676',
      wickDownColor: '#F43F5E',
      priceLineVisible: true,
      priceLineColor: '#00E676',
      priceLineWidth: 1,
      priceLineStyle: LineStyle.Dotted,
      lastValueVisible: true,
    });

    const emaSeries = chart.addSeries(LineSeries, {
      color: '#38BDF8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    emaSeriesRef.current = emaSeries;

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      chart.applyOptions({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      requestAnimationFrame(() => drawOverlayRef.current());
    });
    ro.observe(host);

    const onRangeChange = () => {
      requestAnimationFrame(() => drawOverlayRef.current());
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRangeChange);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHoverCandle(null);
        return;
      }
      const data = param.seriesData.get(candleSeries) as
        | { open: number; high: number; low: number; close: number }
        | undefined;
      if (data) {
        setHoverCandle({
          time: param.time * 1000,
          open: data.open,
          high: data.high,
          low: data.low,
          close: data.close,
          volume: candleVolRef.current.get(param.time) ?? 0,
        });
      }
    });

    return () => {
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRangeChange);
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      emaSeriesRef.current = null;
      priceLinesRef.current = [];
      lastFittedTfRef.current = null;
    };
  }, [chartViewMode, timeframe]);

  // Feed candle & EMA data into Lightweight Charts
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const emaSeries = emaSeriesRef.current;
    const chart = chartRef.current;
    if (!candleSeries || !emaSeries || !chart || cleanCandles.length === 0) return;

    candleSeries.setData(
      cleanCandles.map((c) => ({
        time: toChartSec(c.time),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    emaSeries.setData(showEma ? ema20Points : []);

    // Fit visible range cleanly on first load or timeframe switch
    const fitKey = `${assetLabel}-${timeframe}`;
    if (lastFittedTfRef.current !== fitKey) {
      lastFittedTfRef.current = fitKey;
      const total = cleanCandles.length;
      const from = Math.max(0, total - 68);
      chart.timeScale().setVisibleLogicalRange({ from, to: total + 6 });
    }

    requestAnimationFrame(() => drawOverlayRef.current());
  }, [cleanCandles, ema20Points, showEma, timeframe, assetLabel]);

  // Active trade levels (Entry, SL / SL->BE, TP1, TP2) via native Lightweight Charts price lines
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    for (const pl of priceLinesRef.current) {
      try {
        series.removePriceLine(pl);
      } catch {
        // Ignore stale price line
      }
    }
    priceLinesRef.current = [];

    if (activeTrade) {
      const slLabel = activeTrade.breakevenArmed ? 'SL (BE)' : 'SL';
      const slVal = activeTrade.breakevenArmed ? activeTrade.entryPrice : activeTrade.slPrice;
      const lines = [
        {
          price: activeTrade.entryPrice,
          color: '#38BDF8',
          lineStyle: LineStyle.Dashed,
          title: `ENTRY ${activeTrade.direction}`,
        },
        {
          price: slVal,
          color: activeTrade.breakevenArmed ? '#F59E0B' : '#F43F5E',
          lineStyle: LineStyle.Dashed,
          title: slLabel,
        },
        {
          price: activeTrade.beTriggerPrice ?? activeTrade.tp1Price,
          color: '#F59E0B',
          lineStyle: LineStyle.Dotted,
          title: activeTrade.breakevenArmed ? 'BE ✓' : 'BE (+45p)',
        },
        {
          price: activeTrade.tp2Price,
          color: '#00E676',
          lineStyle: LineStyle.Solid,
          title: 'TP2',
        },
      ];
      for (const l of lines) {
        priceLinesRef.current.push(
          series.createPriceLine({
            price: l.price,
            color: l.color,
            lineWidth: 1,
            lineStyle: l.lineStyle,
            axisLabelVisible: true,
            title: l.title,
          })
        );
      }
    }
    requestAnimationFrame(() => drawOverlayRef.current());
  }, [activeTrade]);

  // Keep overlay draw function fresh with latest props & overlays
  useEffect(() => {
    drawOverlayRef.current = () => {
      const canvas = overlayCanvasRef.current;
      const chart = chartRef.current;
      const series = candleSeriesRef.current;
      const host = chartHostRef.current;
      if (!canvas || !chart || !series || !host || cleanCandles.length === 0) return;

      const dpr = window.devicePixelRatio || 1;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (w <= 0 || h <= 0) return;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const priceScaleW = chart.priceScale('right').width();
      const timeScaleH = chart.timeScale().height();
      const plotW = Math.max(40, w - priceScaleW);
      const plotH = Math.max(40, h - timeScaleH);

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();

      const ts = chart.timeScale();
      const firstSec = Math.floor(cleanCandles[0].time / 1000);
      const lastSec = Math.floor(cleanCandles[cleanCandles.length - 1].time / 1000);
      const timeToX = (ms: number): number | null => {
        const sec = Math.floor(ms / 1000);
        const coord = ts.timeToCoordinate(sec as UTCTimestamp);
        if (coord !== null) return coord;
        if (sec <= firstSec) return 0;
        if (sec >= lastSec) return plotW;
        return null;
      };
      const priceToY = (p: number): number | null => series.priceToCoordinate(p);

      // 1. Session Killzone Shading (Katana-style bottom bands when + Butiran active)
      if (showDetails && timeframe !== 'H4') {
        const tfMs = TF_DURATION_MS[timeframe];
        const sessions: Array<{ label: string; startH: number; endH: number; fill: string; text: string }> = [
          { label: 'ASIA', startH: 8, endH: 11, fill: 'rgba(14, 165, 233, 0.06)', text: 'rgba(56, 189, 248, 0.55)' },
          { label: 'LONDON', startH: 15, endH: 18, fill: 'rgba(59, 130, 246, 0.09)', text: 'rgba(96, 165, 250, 0.65)' },
          { label: 'NY', startH: 21, endH: 24, fill: 'rgba(245, 158, 11, 0.08)', text: 'rgba(251, 191, 36, 0.65)' },
        ];
        // Collect continuous runs of each session across visible candles
        let run: { label: string; fill: string; text: string; startMs: number; endMs: number } | null = null;
        const flushRun = () => {
          if (!run) return;
          const x1 = ts.timeToCoordinate(toChartSec(run.startMs));
          const x2 = ts.timeToCoordinate(toChartSec(run.endMs));
          const left = x1 ?? (run.startMs < cleanCandles[0].time ? 0 : null);
          const right = x2 ?? (run.endMs > cleanCandles[cleanCandles.length - 1].time ? plotW : null);
          if (left !== null && right !== null && right > left) {
            ctx.fillStyle = run.fill;
            ctx.fillRect(left, 0, right - left, plotH);
            if (right - left > 28) {
              ctx.font = '700 9px Inter, ui-monospace, monospace';
              ctx.fillStyle = run.text;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(run.label, (left + right) / 2, plotH - 6);
            }
          }
          run = null;
        };

        for (const c of cleanCandles) {
          const myt = toMytDate(c.time);
          const hMyt = myt.getUTCHours();
          const matched = sessions.find((s) => hMyt >= s.startH && hMyt < s.endH);
          if (matched) {
            if (run && run.label === matched.label && c.time - run.endMs <= tfMs * 1.5) {
              run.endMs = c.time + tfMs;
            } else {
              flushRun();
              run = { ...matched, startMs: c.time, endMs: c.time + tfMs };
            }
          } else {
            flushRun();
          }
        }
        flushRun();
      }

      // 1b. ATAS HVN Volume Profile (Period Histograms + HVN/POC Zones Extended Until Touched)
      if (hvnOverlay && hvnOverlay.periods.length > 0) {
        const placedHvnYs: number[] = [];
        for (const p of hvnOverlay.periods) {
          const xStart = timeToX(p.startTime);
          const xEndPeriod = p.isDeveloping ? plotW : (timeToX(p.endTime) ?? plotW);
          if (xStart !== null && xEndPeriod > 0 && xStart < plotW) {
            const left = Math.max(0, xStart);
            const spanW = Math.max(12, Math.min(plotW, xEndPeriod) - left);
            const maxBarW = Math.min(58, Math.max(14, spanW * 0.42));
            for (const bin of p.bins) {
              const y1 = priceToY(bin.price + p.tickSize * 0.5);
              const y2 = priceToY(bin.price - p.tickSize * 0.5);
              if (y1 === null || y2 === null) continue;
              const topY = Math.min(y1, y2);
              const botY = Math.max(y1, y2);
              if (botY < 0 || topY > plotH) continue;
              const bh = Math.max(1, botY - topY - 0.25);
              const bw = Math.max(1.5, bin.ratio * maxBarW);
              ctx.fillStyle = bin.isPoc
                ? p.isDeveloping
                  ? 'rgba(255, 165, 0, 0.22)'
                  : 'rgba(255, 165, 0, 0.34)'
                : p.isDeveloping
                  ? 'rgba(100, 180, 255, 0.08)'
                  : 'rgba(100, 180, 255, 0.13)';
              ctx.fillRect(left, topY, bw, bh);
            }
          }

          // HVN & POC horizontal cluster bands (extend until touched)
          for (const cl of p.clusters) {
            const cx1 = timeToX(cl.startTime);
            const cx2 = cl.touched && cl.touchedTime !== null ? timeToX(cl.touchedTime) : plotW;
            if (cx1 === null || cx2 === null) continue;
            const left = Math.max(0, cx1);
            const right = Math.min(plotW, cx2);
            if (right <= left || right < 0 || left > plotW) continue;

            const yA = priceToY(cl.top + p.tickSize * 0.5);
            const yB = priceToY(cl.bottom - p.tickSize * 0.5);
            if (yA === null || yB === null) continue;
            const topY = Math.min(yA, yB);
            const botY = Math.max(yA, yB);
            if (botY < 0 || topY > plotH) continue;
            const bandH = Math.max(2, botY - topY);

            ctx.fillStyle = cl.isPoc
              ? cl.touched
                ? 'rgba(255, 165, 0, 0.06)'
                : 'rgba(255, 165, 0, 0.14)'
              : cl.touched
                ? 'rgba(100, 149, 237, 0.05)'
                : 'rgba(100, 149, 237, 0.14)';
            ctx.fillRect(left, topY, right - left, bandH);

            if (cl.isPoc && cl.pocPrice !== null) {
              const yPoc = priceToY(cl.pocPrice);
              if (yPoc !== null && yPoc >= 0 && yPoc <= plotH) {
                ctx.save();
                ctx.strokeStyle = cl.touched ? 'rgba(255, 165, 0, 0.35)' : 'rgba(255, 165, 0, 0.85)';
                ctx.lineWidth = cl.touched ? 1 : 1.7;
                ctx.beginPath();
                ctx.moveTo(left, yPoc);
                ctx.lineTo(right, yPoc);
                ctx.stroke();
                ctx.restore();
              }
            }
          }
        }

        // Right-edge compact badges for up to 3 nearest untouched active POC/HVN zones
        const nearActive = [...hvnOverlay.activeZones]
          .filter((z) => !z.isDeveloping)
          .sort((a, b) => Math.abs(a.midpoint - currentPrice) - Math.abs(b.midpoint - currentPrice))
          .slice(0, 3);

        for (const cl of nearActive) {
          const yMid = priceToY(cl.pocPrice ?? cl.midpoint);
          if (yMid === null || yMid < 8 || yMid > plotH - 8) continue;
          if (placedHvnYs.some((py) => Math.abs(py - yMid) < 18)) continue;
          placedHvnYs.push(yMid);

          const tag = `${cl.isPoc ? 'POC' : 'HVN'} ${(cl.pocPrice ?? cl.midpoint).toFixed(2)} · ${formatCompactVolume(cl.peakVolume)} | ${cl.dominantPct}%`;
          ctx.font = '700 8.5px Inter, ui-monospace, monospace';
          const tw = ctx.measureText(tag).width + 10;
          const bh = 15;
          const bx = Math.max(6, plotW - tw - 8);
          const by = Math.max(4, Math.min(plotH - bh - 4, yMid - bh / 2));
          ctx.fillStyle = cl.isPoc ? 'rgba(46, 29, 8, 0.92)' : 'rgba(15, 28, 52, 0.92)';
          ctx.beginPath();
          ctx.roundRect(bx, by, tw, bh, 3);
          ctx.fill();
          ctx.strokeStyle = cl.isPoc ? 'rgba(255, 165, 0, 0.8)' : 'rgba(100, 149, 237, 0.75)';
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = cl.isPoc ? '#FDBA74' : '#93C5FD';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(tag, bx + 5, by + bh / 2 + 0.5);
        }
      }

      // 2. SnR / Target Signal Zones
      const placedZoneLabels: number[] = [];
      for (const z of drawZones) {
        const yTop = priceToY(z.priceHigh);
        const yBot = priceToY(z.priceLow);
        if (yTop === null || yBot === null) continue;
        if (yBot < 0 || yTop > plotH) continue;

        const isBuy = z.side === 'BUY';
        const isNearest = xmOverlay !== null || z.id === nearestBuyZone?.id || z.id === nearestSellZone?.id;
        const startX = Math.max(0, (timeToX(z.originTime) ?? 0) - 4);
        const bandW = Math.max(12, plotW - startX);
        const bandH = Math.max(4, yBot - yTop);

        const grad = ctx.createLinearGradient(startX, 0, plotW, 0);
        if (isBuy) {
          grad.addColorStop(0, isNearest ? 'rgba(56, 189, 248, 0.24)' : 'rgba(56, 189, 248, 0.11)');
          grad.addColorStop(1, isNearest ? 'rgba(56, 189, 248, 0.08)' : 'rgba(56, 189, 248, 0.03)');
        } else {
          grad.addColorStop(0, isNearest ? 'rgba(244, 63, 94, 0.24)' : 'rgba(244, 63, 94, 0.11)');
          grad.addColorStop(1, isNearest ? 'rgba(244, 63, 94, 0.08)' : 'rgba(244, 63, 94, 0.03)');
        }
        ctx.fillStyle = grad;
        ctx.fillRect(startX, yTop, bandW, bandH);

        ctx.strokeStyle = isBuy
          ? isNearest
            ? 'rgba(56, 189, 248, 0.85)'
            : 'rgba(56, 189, 248, 0.35)'
          : isNearest
            ? 'rgba(244, 63, 94, 0.85)'
            : 'rgba(244, 63, 94, 0.35)';
        ctx.lineWidth = isNearest ? 1.25 : 0.85;
        ctx.strokeRect(startX, yTop, bandW, bandH);

        if (!xmOverlay) {
          const pillText = `${z.side} · ${z.type}`;
          ctx.font = '700 9.5px Inter, ui-monospace, monospace';
          const tw = ctx.measureText(pillText).width + 12;
          let ly = Math.max(6, Math.min(plotH - 20, (yTop + yBot) / 2 - 8));
          while (placedZoneLabels.some((py) => Math.abs(py - ly) < 18) && ly < plotH - 22) ly += 18;
          placedZoneLabels.push(ly);
          const lx = Math.max(8, plotW - tw - 8);
          ctx.fillStyle = isBuy ? 'rgba(14, 116, 144, 0.92)' : 'rgba(190, 18, 60, 0.92)';
          ctx.beginPath();
          ctx.roundRect(lx, ly, tw, 16, 4);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(pillText, lx + 6, ly + 8.5);
        }
      }

      // 3. XAU Master Confluence Overlay (Channel, i-BoS/i-CHoCH, Area Signals, Target Signal pills, Buy/Sell)
      const placedBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];
      if (xmOverlay) {
        const ch = xmOverlay.channel;
        if (ch) {
          const x0 = ts.timeToCoordinate(toChartSec(ch.startTime)) ?? 0;
          const x1 = ts.timeToCoordinate(toChartSec(ch.endTime)) ?? plotW;
          const yTop0 = priceToY(ch.midStart + ch.deviation);
          const yTop1 = priceToY(ch.midEnd + ch.deviation);
          const yBot0 = priceToY(ch.midStart - ch.deviation);
          const yBot1 = priceToY(ch.midEnd - ch.deviation);
          const yMid0 = priceToY(ch.midStart);
          const yMid1 = priceToY(ch.midEnd);
          if (x1 > x0 && yTop0 !== null && yTop1 !== null && yBot0 !== null && yBot1 !== null) {
            ctx.save();
            ctx.fillStyle = 'rgba(120, 123, 134, 0.09)';
            ctx.beginPath();
            ctx.moveTo(x0, yTop0);
            ctx.lineTo(x1, yTop1);
            ctx.lineTo(x1, yBot1);
            ctx.lineTo(x0, yBot0);
            ctx.closePath();
            ctx.fill();

            ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x0, yTop0);
            ctx.lineTo(x1, yTop1);
            ctx.moveTo(x0, yBot0);
            ctx.lineTo(x1, yBot1);
            ctx.stroke();

            if (yMid0 !== null && yMid1 !== null) {
              ctx.setLineDash([4, 4]);
              ctx.beginPath();
              ctx.moveTo(x0, yMid0);
              ctx.lineTo(x1, yMid1);
              ctx.stroke();
            }
            ctx.restore();
          }
        }

        if (showStructure) {
          for (const tag of xmOverlay.tags) {
            const x1 = timeToX(tag.originTime);
            const x2 = timeToX(tag.breakTime);
            const y = priceToY(tag.price);
            if (x1 === null || x2 === null || y === null || y < 0 || y > plotH) continue;
            const isChoch = tag.type === 'i-CHoCH';
            const col = tag.direction === 'BUY' ? '#34D399' : '#FB7185';
            ctx.save();
            ctx.strokeStyle = col;
            ctx.globalAlpha = 0.85;
            ctx.lineWidth = 1.1;
            ctx.setLineDash(isChoch ? [4, 3] : []);
            ctx.beginPath();
            ctx.moveTo(x1, y);
            ctx.lineTo(x2, y);
            ctx.stroke();
            ctx.restore();

            ctx.font = '700 8.5px Inter, ui-monospace, monospace';
            const tw = ctx.measureText(tag.type).width + 8;
            const lx = Math.max(4, Math.min(plotW - tw - 4, (x1 + x2) / 2 - tw / 2));
            const ly = tag.direction === 'BUY' ? y - 14 : y + 2;
            const clash = placedBoxes.some(
              (b) => lx < b.x + b.w + 4 && lx + tw + 4 > b.x && ly < b.y + b.h + 2 && ly + 12 + 2 > b.y
            );
            if (!clash) {
              placedBoxes.push({ x: lx, y: ly, w: tw, h: 12 });
              ctx.fillStyle = 'rgba(8, 11, 15, 0.9)';
              ctx.beginPath();
              ctx.roundRect(lx, ly, tw, 12, 2);
              ctx.fill();
              ctx.fillStyle = col;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(tag.type, lx + tw / 2, ly + 6.5);
            }
          }
        }

        const placedAreaYs: number[] = [];
        for (const area of xmOverlay.areaSignals) {
          const sx = timeToX(area.createdTime);
          const yTop = priceToY(area.top);
          const yBot = priceToY(area.bottom);
          if (sx === null || yTop === null || yBot === null) continue;
          if (yBot < 0 || yTop > plotH) continue;
          const startX = Math.max(0, sx - 6);
          const boxH = Math.max(3, yBot - yTop);

          ctx.save();
          ctx.fillStyle = 'rgba(255, 109, 0, 0.16)';
          ctx.fillRect(startX, yTop, plotW - startX, boxH);
          ctx.strokeStyle = 'rgba(255, 109, 0, 0.55)';
          ctx.lineWidth = 1;
          ctx.strokeRect(startX, yTop, plotW - startX, boxH);
          ctx.restore();

          const text = `Area Signal : ${area.price.toFixed(2)}`;
          ctx.font = '700 9px Inter, ui-monospace, monospace';
          const tw = ctx.measureText(text).width + 12;
          const bh = 16;
          const bx = Math.max(4, plotW - tw - 8);
          let by = Math.max(4, Math.min(plotH - bh - 4, (yTop + yBot) / 2 - bh / 2));
          while (placedAreaYs.some((py) => Math.abs(py - by) < bh + 2) && by < plotH - bh - 4) by += bh + 2;
          placedAreaYs.push(by);

          ctx.fillStyle = 'rgba(234, 88, 12, 0.94)';
          ctx.beginPath();
          ctx.roundRect(bx, by, tw, bh, 3);
          ctx.fill();
          ctx.fillStyle = '#05070A';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, bx + 6, by + bh / 2 + 0.5);
        }

        const drawTargetPill = (zone: PriceZone | null, text: string, bg: string, above: boolean) => {
          if (!zone) return;
          const y = priceToY(above ? zone.priceHigh : zone.priceLow);
          if (y === null || y < 0 || y > plotH) return;
          const cx = ts.timeToCoordinate(toChartSec(zone.originTime)) ?? plotW * 0.72;
          ctx.font = '700 9.5px Inter, ui-monospace, monospace';
          const bw = ctx.measureText(text).width + 14;
          const bh = 18;
          const bx = Math.max(6, Math.min(plotW - bw - 6, cx - bw / 2));
          const by = Math.max(4, Math.min(plotH - bh - 4, above ? y - bh - 4 : y + 4));
          ctx.fillStyle = bg;
          ctx.beginPath();
          ctx.roundRect(bx, by, bw, bh, 4);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, bx + 7, by + bh / 2 + 0.5);
        };
        drawTargetPill(xmOverlay.sellZone, 'Target Signal SELL', 'rgba(220, 38, 38, 0.94)', true);
        drawTargetPill(xmOverlay.buyZone, 'Target Signal BUY', 'rgba(5, 150, 105, 0.94)', false);

        for (const sig of xmOverlay.signals) {
          const cx = ts.timeToCoordinate(toChartSec(sig.time));
          const bar = cleanCandles[sig.index];
          if (cx === null || !bar) continue;
          const isBuy = sig.direction === 'BUY';
          const yAnchor = priceToY(isBuy ? bar.low : bar.high);
          if (yAnchor === null) continue;
          const text = isBuy ? 'Buy' : 'Sell';
          ctx.font = '700 9px Inter, ui-monospace, monospace';
          const tw = ctx.measureText(text).width + 10;
          const bh = 14;
          const bx = Math.max(2, Math.min(plotW - tw - 2, cx - tw / 2));
          const by = Math.max(2, Math.min(plotH - bh - 2, isBuy ? yAnchor + 6 : yAnchor - bh - 6));
          ctx.fillStyle = isBuy ? 'rgba(5, 150, 105, 0.96)' : 'rgba(220, 38, 38, 0.96)';
          ctx.beginPath();
          ctx.roundRect(bx, by, tw, bh, 3);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, bx + tw / 2, by + bh / 2 + 0.5);
        }
      } else if (showStructure) {
        for (const s of structures) {
          const x1 = timeToX(s.originTime);
          const x2 = timeToX(s.breakTime);
          const y = priceToY(s.price);
          if (x1 === null || x2 === null || y === null || y < 0 || y > plotH) continue;
          const isChoch = s.type === 'CHoCH';
          const col = s.direction === 'BUY' ? '#34D399' : '#FB7185';
          ctx.save();
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.1;
          ctx.setLineDash(isChoch ? [4, 3] : []);
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
          ctx.stroke();
          ctx.restore();

          ctx.font = '700 8.5px Inter, ui-monospace, monospace';
          const tw = ctx.measureText(s.type).width + 8;
          const lx = Math.max(4, Math.min(plotW - tw - 4, (x1 + x2) / 2 - tw / 2));
          const ly = s.direction === 'BUY' ? y - 14 : y + 2;
          ctx.fillStyle = 'rgba(8, 11, 15, 0.9)';
          ctx.beginPath();
          ctx.roundRect(lx, ly, tw, 12, 2);
          ctx.fill();
          ctx.fillStyle = col;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(s.type, lx + tw / 2, ly + 6.5);
        }

        for (const bm of breakouts) {
          const bar = cleanCandles[bm.candleIndex];
          if (!bar) continue;
          const cx = ts.timeToCoordinate(toChartSec(bar.time));
          const y = priceToY(bm.type === 'RBO' ? bar.low : bar.high);
          if (cx === null || y === null) continue;
          ctx.font = '700 8.5px Inter, ui-monospace, monospace';
          ctx.fillStyle = bm.type === 'RBO' ? '#00E676' : '#F59E0B';
          ctx.textAlign = 'center';
          ctx.textBaseline = bm.type === 'RBO' ? 'top' : 'bottom';
          ctx.fillText(bm.type, cx, bm.type === 'RBO' ? y + 6 : y - 6);
        }
      }

      // 4b. XAU DOL Pro External Liquidity Target Band & Projection (gold)
      if (showDolPro && dolPro && dolPro.target !== null && dolPro.bandHigh !== null && dolPro.bandLow !== null) {
        const yT = priceToY(dolPro.target);
        const yHi = priceToY(dolPro.bandHigh);
        const yLo = priceToY(dolPro.bandLow);
        if (yT !== null && yHi !== null && yLo !== null && yLo >= 0 && yHi <= plotH) {
          const startX = Math.max(0, dolPro.originTime ? (timeToX(dolPro.originTime) ?? 0) : plotW * 0.25);
          const bandH = Math.max(4, yLo - yHi);
          ctx.save();
          ctx.fillStyle = 'rgba(237, 189, 102, 0.14)';
          ctx.fillRect(startX, yHi, plotW - startX, bandH);
          ctx.strokeStyle = 'rgba(237, 189, 102, 0.72)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(startX, yHi, plotW - startX, bandH);
          ctx.setLineDash([]);
          ctx.strokeStyle = '#EDBD66';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(startX, yT);
          ctx.lineTo(plotW, yT);
          ctx.stroke();

          // Dashed gold projection line from latest candle to DOL target
          const lastBar = cleanCandles[cleanCandles.length - 1];
          const lx = ts.timeToCoordinate(toChartSec(lastBar.time));
          const ly = priceToY(lastBar.close);
          if (lx !== null && ly !== null) {
            ctx.strokeStyle = 'rgba(237, 189, 102, 0.65)';
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(lx, ly);
            ctx.lineTo(plotW - 8, yT);
            ctx.stroke();
            ctx.setLineDash([]);
          }

          const pill = `◆ ${dolPro.grade} ${dolPro.kind}${dolPro.merged > 1 ? ` ×${dolPro.merged}` : ''} · ${dolPro.target.toFixed(2)}${dolPro.pot !== null ? ` (${dolPro.pot.toFixed(0)}%)` : ''}`;
          ctx.font = '700 9.5px Inter, ui-monospace, monospace';
          const tw = ctx.measureText(pill).width + 14;
          const bh = 18;
          const bx = Math.max(6, plotW - tw - 8);
          const by = Math.max(4, Math.min(plotH - bh - 4, yT - bh / 2));
          ctx.fillStyle = 'rgba(44, 34, 20, 0.95)';
          ctx.beginPath();
          ctx.roundRect(bx, by, tw, bh, 4);
          ctx.fill();
          ctx.strokeStyle = '#EDBD66';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#F4DCA8';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(pill, bx + 7, by + bh / 2 + 0.5);
          ctx.restore();
        }
      }

      // 4c. ATAS Heavy Absorption Wick Circles (+2σ Absorbed Volume Bursts)
      if (absOverlay && absOverlay.events.length > 0) {
        for (const ev of absOverlay.events) {
          const cx = ts.timeToCoordinate(toChartSec(ev.time));
          const cy = priceToY(ev.price);
          if (cx === null || cy === null) continue;
          const r = ev.radiusPx;
          if (cx + r < 0 || cx - r > plotW || cy + r < 0 || cy - r > plotH) continue;

          const isBuy = ev.side === 'BUY';
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = isBuy ? 'rgba(0, 210, 110, 0.28)' : 'rgba(244, 63, 94, 0.28)';
          ctx.fill();
          ctx.lineWidth = 1.35;
          ctx.strokeStyle = isBuy ? 'rgba(0, 230, 118, 0.92)' : 'rgba(251, 113, 133, 0.92)';
          ctx.stroke();

          ctx.font = '700 8.5px Inter, ui-monospace, monospace';
          ctx.fillStyle = '#FFFFFF';
          ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
          ctx.shadowBlur = 3;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ev.volumeLabel, cx, cy + 0.5);
          ctx.restore();
        }
      }

      // 4. Recent Entry Markers
      for (const em of entryMarkers) {
        const cx = ts.timeToCoordinate(toChartSec(em.time));
        const y = priceToY(em.price);
        if (cx === null || y === null || y < 0 || y > plotH) continue;
        const isBuy = em.direction === 'BUY';
        const text = `${em.direction} ENTRY`;
        ctx.font = '700 9px Inter, sans-serif';
        const tw = ctx.measureText(text).width + 10;
        const bx = Math.max(4, Math.min(plotW - tw - 4, cx - tw / 2));
        const by = Math.max(4, Math.min(plotH - 20, isBuy ? y + 12 : y - 28));
        ctx.fillStyle = isBuy ? '#2563EB' : '#DC2626';
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, 16, 4);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + tw / 2, by + 8.5);
      }

      ctx.restore();
    };
    drawOverlayRef.current();
  }, [
    cleanCandles,
    drawZones,
    nearestBuyZone,
    nearestSellZone,
    structures,
    breakouts,
    entryMarkers,
    xmOverlay,
    dolPro,
    showDolPro,
    hvnOverlay,
    absOverlay,
    currentPrice,
    showStructure,
    showDetails,
    timeframe,
  ]);

  const timeframes: ChartTimeframe[] = ['M5', 'M15', 'M30', 'H1', 'H4'];
  const tvIframeSrc = `https://s.tradingview.com/widgetembed/?frameElementId=aurix_tv_chart&symbol=${encodeURIComponent(
    tvSymbol
  )}&interval=${TV_INTERVAL_MAP[timeframe]}&hidesidetoolbar=0&symboledit=1&saveimage=1&toolbarbg=06090d&theme=dark&style=1&timezone=Asia%2FKuala_Lumpur&withdateranges=1&hideideas=1&locale=en`;

  const statusTone =
    signalStatus === 'BUY'
      ? 'bg-blue-500/20 border-blue-400/50 text-blue-300'
      : signalStatus === 'SELL'
        ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
        : 'bg-amber-500/15 border-amber-400/40 text-amber-300';

  return (
    <div className="bg-[#0B0F14] border border-[#1B2430] rounded-xl overflow-hidden flex flex-col">
      {/* Header Row (Katana-inspired clean header) */}
      <div className="px-3 sm:px-4 py-2 border-b border-[#18202B] flex flex-wrap items-center justify-between gap-2 bg-[#070A0E]">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-200">
            LIVE CHART · {assetLabel}
          </span>
          <span className="font-mono text-xs font-bold text-[#00E676]">
            ${currentPrice.toFixed(2)}
          </span>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusTone}`}>
            {signalStatus === 'WAIT' ? '⏳ WAIT' : signalStatus}
          </span>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#111822] border border-[#1E293B] text-slate-300">
            {activeKillzone ? activeKillzone.shortTag : 'Off-Session'}
          </span>
        </div>

        <div className="inline-flex p-0.5 rounded-lg bg-[#05070A] border border-[#1B2430]">
          <button
            type="button"
            onClick={() => onChartViewModeChange('confluence')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
              chartViewMode === 'confluence'
                ? 'bg-[#00E676] text-[#05070A]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            SnR Zones
          </button>
          <button
            type="button"
            onClick={() => onChartViewModeChange('tradingview')}
            className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
              chartViewMode === 'tradingview'
                ? 'bg-[#00E676] text-[#05070A]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            TradingView
          </button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="aurix-chart-tools px-3 sm:px-4 py-2 border-b border-[#1B2430] flex flex-wrap items-center justify-between gap-2 bg-[#080B0F]">
        <div className="flex items-center gap-1">
          {timeframes.map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => onTimeframeChange(tf)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                  active
                    ? 'bg-[#00E676] text-[#05070A] shadow-[0_0_12px_rgba(0,230,118,0.35)]'
                    : 'bg-[#121821] text-slate-300 hover:bg-[#1B2430] hover:text-white'
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>

        {chartViewMode === 'confluence' ? (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={onToggleEma}
              className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                showEma
                  ? 'bg-sky-500/15 border-sky-400/50 text-sky-300'
                  : 'bg-[#121821] border-[#1E293B] text-slate-400 hover:text-white'
              }`}
            >
              EMA 20
            </button>
            <button
              type="button"
              onClick={() => setShowStructure((prev) => !prev)}
              className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                showStructure
                  ? 'bg-[#00E676]/15 border-[#00E676]/45 text-[#00E676]'
                  : 'bg-[#121821] border-[#1E293B] text-slate-400 hover:text-white'
              }`}
            >
              BOS · CHoCH
            </button>
            {useXauMaster && (
              <button
                type="button"
                onClick={() => setShowXauMaster((prev) => !prev)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                  showXauMaster
                    ? 'bg-orange-500/15 border-orange-400/50 text-orange-300'
                    : 'bg-[#121821] border-[#1E293B] text-slate-400 hover:text-white'
                }`}
              >
                XAU Master
              </button>
            )}
            {dolPro && dolPro.target !== null && (
              <button
                type="button"
                onClick={() => setShowDolPro((prev) => !prev)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                  showDolPro
                    ? 'bg-amber-500/15 border-amber-400/50 text-amber-300'
                    : 'bg-[#121821] border-[#1E293B] text-slate-400 hover:text-white'
                }`}
              >
                ◆ DOL {dolPro.grade}
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowHvn((prev) => !prev)}
              title="ATAS HVN Volume Profile & POC (Extend Until Touched)"
              className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                showHvn
                  ? 'bg-blue-500/15 border-blue-400/50 text-blue-300'
                  : 'bg-[#121821] border-[#1E293B] text-slate-400 hover:text-white'
              }`}
            >
              HVN · POC
            </button>
            <button
              type="button"
              onClick={() => setShowAbsorption((prev) => !prev)}
              title="ATAS Heavy Absorption (+2σ Wick Volume Bursts)"
              className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                showAbsorption
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                  : 'bg-[#121821] border-[#1E293B] text-slate-400 hover:text-white'
              }`}
            >
              ● Absorb
            </button>
            <button
              type="button"
              onClick={() => setShowDetails((prev) => !prev)}
              title="Sesi Killzone (ASIA / LONDON / NY)"
              className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                showDetails
                  ? 'bg-violet-500/15 border-violet-400/50 text-violet-300'
                  : 'bg-[#121821] border-[#1E293B] text-slate-400 hover:text-white'
              }`}
            >
              {showDetails ? '− Butiran' : '+ Butiran'}
            </button>
            <button
              type="button"
              onClick={() => {
                const chart = chartRef.current;
                if (!chart) return;
                const total = cleanCandles.length;
                chart.timeScale().setVisibleLogicalRange({
                  from: Math.max(0, total - 68),
                  to: total + 6,
                });
              }}
              title="Reset Zum"
              className="p-1.5 rounded-md bg-[#121821] text-slate-300 hover:bg-[#1B2430] hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="text-[11px] text-slate-400 font-mono">
            TradingView Live · {tvSymbol}
          </div>
        )}
      </div>

      {/* Main Chart Surface */}
      {chartViewMode === 'confluence' ? (
        <div className="relative w-full h-[380px] sm:h-[440px] lg:h-[490px] bg-[#080B0F] select-none overflow-hidden">
          <div ref={chartHostRef} className="w-full h-full" />
          <canvas
            ref={overlayCanvasRef}
            className="pointer-events-none absolute inset-0 w-full h-full z-10"
          />

          {xmOverlay && (
            <div className="pointer-events-none absolute bottom-8 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-1.5rem)] bg-[#080B0F]/90 border border-[#243142] rounded-full px-3 py-1 text-[10.5px] font-mono text-slate-300 flex items-center gap-2 shadow-lg whitespace-nowrap overflow-hidden">
              <span className="text-slate-400">Trend Strength :</span>
              <span className="font-bold text-white">{xmOverlay.trendStrength}</span>
              <span className="text-slate-600">|</span>
              <span className="text-slate-400">HTF (H1) :</span>
              <span
                className={`font-bold ${
                  xmOverlay.htfBias === 'BULLISH'
                    ? 'text-[#00E676]'
                    : xmOverlay.htfBias === 'BEARISH'
                      ? 'text-rose-400'
                      : 'text-amber-300'
                }`}
              >
                {xmOverlay.htfBias}
              </span>
            </div>
          )}

          {hoverCandle && (
            <div className="pointer-events-none absolute top-2.5 left-3 z-20 bg-[#0B0F14]/92 border border-[#243142] rounded-lg px-3 py-1.5 text-[11px] shadow-xl backdrop-blur-sm">
              <div className="text-slate-400 font-mono mb-0.5">{formatMytShort(hoverCandle.time)} MYT</div>
              <div className="grid grid-cols-5 gap-2.5 font-mono">
                <div>
                  <span className="text-slate-500 mr-1">O</span>
                  <span className="text-white">{hoverCandle.open.toFixed(2)}</span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1">H</span>
                  <span className="text-[#00E676]">{hoverCandle.high.toFixed(2)}</span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1">L</span>
                  <span className="text-rose-400">{hoverCandle.low.toFixed(2)}</span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1">C</span>
                  <span className="text-white font-semibold">{hoverCandle.close.toFixed(2)}</span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1">V</span>
                  <span className="text-sky-300">{formatCompactVolume(hoverCandle.volume)}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="w-full h-[380px] sm:h-[440px] lg:h-[490px] bg-[#06090D]">
          <iframe
            title="TradingView Live Chart"
            src={tvIframeSrc}
            className="w-full h-full border-0"
            loading="lazy"
          />
        </div>
      )}

      {/* Nearest SELL & BUY Zone Distance + Killzone Footer Strip */}
      <div className="px-3 sm:px-4 py-2 border-t border-[#18202B] bg-[#080B0F] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex flex-wrap items-center gap-3">
          {nearestSellZone && (
            <span className="inline-flex flex-wrap items-center gap-1.5 text-slate-300">
              <span className="w-2 h-2 rounded-full bg-red-500" />
              <span className="text-red-400 font-semibold">Sell zone:</span>
              <span>
                {nearestSellZone.priceLow.toFixed(2)}–{nearestSellZone.priceHigh.toFixed(2)}
              </span>
              <span className="text-slate-400">({distanceToSellZonePips.toFixed(1)} pips)</span>
            </span>
          )}
          {nearestBuyZone && (
            <span className="inline-flex flex-wrap items-center gap-1.5 text-slate-300">
              <span className="w-2 h-2 rounded-full bg-blue-500" />
              <span className="text-blue-400 font-semibold">Buy zone:</span>
              <span>
                {nearestBuyZone.priceLow.toFixed(2)}–{nearestBuyZone.priceHigh.toFixed(2)}
              </span>
              <span className="text-slate-400">({distanceToBuyZonePips.toFixed(1)} pips)</span>
            </span>
          )}
        </div>
        <div className="text-[10.5px] text-slate-400">
          {activeKillzone
            ? lang === 'en'
              ? `${activeKillzone.name} Killzone active (${activeKillzone.label})`
              : `Killzone ${activeKillzone.name} aktif (${activeKillzone.label})`
            : lang === 'en'
              ? 'Outside trading hours (Asia 08–11 · London 15–18 · NY 21–00 MYT)'
              : 'Luar waktu Killzone (Asia 08–11 · London 15–18 · NY 21–00 MYT)'}{' '}
          · {formatMytFullTime(updatedAtMs)}
        </div>
      </div>
    </div>
  );
};
