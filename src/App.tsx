import { PushApiContext, SessionControls } from './AccessGate';
import { AgentCouncilPanel } from './AgentCouncilPanel';
import { NewsPlaybookPanel, getNextUpcomingNewsBadge } from './NewsPlaybookPanel';
import { KatanaStyleChart } from './KatanaStyleChart';
import { evaluateAgentCouncil } from './council';
import { applyXauMasterDecision, evaluateXauMaster, resolveStructures, resolveZones, usesXauMaster } from './xauMaster';
import { evaluateM5AreaSignal } from './m5AreaSignal';
import { evaluateDolPro, isDolSniperAligned } from './dolPro';
import { summarizeOrderflowConfluence } from './orderflowProfile';
import { NAS100_CONFIG, type AssetId } from './feedTypes';
import { useLiveBook } from './liveFeed';
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Activity,
  Award,
  ArrowDownRight,
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  Bell,
  BellRing,
  Calendar,
  CheckCircle2,
  Calculator,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  History,
  Menu,
  Newspaper,
  Sparkles,
  Trophy,
  ChevronUp,
  Clock,
  Cpu,
  Crosshair,
  Database,
  DollarSign,
  Download,
  Smartphone,
  Filter,
  Layers,
  Lock,
  Minus,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  TrendingDown,
  Trash2,
  TrendingUp,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import type {
  ChartTimeframe,
  TrendTimeframe,
  SignalDirection,
  SignalOutcome,
  HistoryPeriodFilter,
  Candle,
  PriceZone,
  StructureEvent,
  BreakoutMarker,
  ChartEntryMarker,
  KillzoneWindow,
  SignalRecord,
  EngineConfig,
  FeedSnapshot,
  IPriceFeedProvider,
} from './engine';
import {
  THIRD_EYE_M5_CONFIG,
  KILLZONE_DEFINITIONS,
  MYT_OFFSET_MS,
  toMytDate,
  roundPrice,
  getSignalGrade,
  formatZoneBadgeLabel,
  TF_DURATION_MS,
  aggregateCandles,
  calculateEMA,
  computeMTFTrends,
  detectMarketStructure,
  detectBreakoutMarkers,
  getKillzoneStatus,
  evaluateM15Confluence,
  computeTradeLevels,
  filterSignalsByPeriod,
  computePerformanceStats,
} from './engine';
export * from './engine';

// ============================================================================
// UI TYPES & CONFIGURATION
// ============================================================================

export type UiLang = 'bm' | 'en';
export type TopTabId = 'dashboard' | 'rekod';
export type MainTab =
  | 'live'
  | 'performance'
  | 'history'
  | 'news'
  | 'news-ai'
  | 'lot'
  | 'pnl'
  | 'install'
  | 'leaderboard';

const SIDEBAR_NAV_ITEMS: Array<{
  id: MainTab;
  labelBm: string;
  labelEn: string;
  topGroup: TopTabId;
}> = [
  { id: 'live', labelBm: 'Live Signal', labelEn: 'Live Signal', topGroup: 'dashboard' },
  { id: 'performance', labelBm: 'Performance', labelEn: 'Performance', topGroup: 'dashboard' },
  { id: 'history', labelBm: 'Signal History', labelEn: 'Signal History', topGroup: 'rekod' },
  { id: 'news', labelBm: 'News', labelEn: 'News', topGroup: 'dashboard' },
  { id: 'news-ai', labelBm: 'News AI', labelEn: 'News AI', topGroup: 'dashboard' },
  { id: 'lot', labelBm: 'Smart Lot', labelEn: 'Smart Lot', topGroup: 'dashboard' },
  { id: 'pnl', labelBm: 'P&L Calendar', labelEn: 'P&L Calendar', topGroup: 'rekod' },
  { id: 'install', labelBm: 'Install App', labelEn: 'Install App', topGroup: 'dashboard' },
  { id: 'leaderboard', labelBm: 'Leaderboard', labelEn: 'Leaderboard', topGroup: 'rekod' },
];

export interface PersonalPnlTradeItem {
  id: string;
  side: 'BUY' | 'SELL';
  lot: number;
  entry: number;
  exit: number;
  pips: number;
  pnlUsd: number;
  pnlCent?: number;
  isCent?: boolean;
  timeMyt: string;
}

export interface PersonalPnlEntry {
  dateKey: string; // YYYY-MM-DD (MYT)
  pnlUsd: number;
  pips: number;
  trades: number;
  note: string;
  importedIds?: string[];
  items?: PersonalPnlTradeItem[];
}
export type RiskTierId = 'low' | 'medium' | 'high';

const RISK_TIERS: Array<{
  id: RiskTierId;
  pct: number;
  labelBm: string;
  labelEn: string;
  shortBm: string;
  shortEn: string;
}> = [
  {
    id: 'low',
    pct: 2,
    labelBm: 'Low Risk (2% - Konservatif)',
    labelEn: 'Low Risk (2% - Conservative)',
    shortBm: 'Low Risk · 2%',
    shortEn: 'Low Risk · 2%',
  },
  {
    id: 'medium',
    pct: 5,
    labelBm: 'Medium Risk (5% - Standard)',
    labelEn: 'Medium Risk (5% - Standard)',
    shortBm: 'Medium · 5% Standard',
    shortEn: 'Medium · 5% Standard',
  },
  {
    id: 'high',
    pct: 10,
    labelBm: 'High Risk (10% - Agresif)',
    labelEn: 'High Risk (10% - Aggressive)',
    shortBm: 'High Risk · 10% Agresif',
    shortEn: 'High Risk · 10% Aggressive',
  },
];

export interface PriceAlertRule {
  id: string;
  asset?: AssetId;
  targetPrice: number;
  condition: 'above' | 'below';
  note: string;
  triggered: boolean;
  createdAtMs: number;
}

export interface AlertLogItem {
  id: string;
  kind: 'BUY' | 'SELL' | 'PRICE' | 'TEST';
  title: string;
  body: string;
  timestampMs: number;
}

function playAlertChime(kind: 'BUY' | 'SELL' | 'PRICE' | 'TEST'): void {
  try {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs =
      kind === 'BUY'
        ? [587.33, 880]
        : kind === 'SELL'
          ? [783.99, 523.25]
          : kind === 'PRICE'
            ? [659.25, 987.77]
            : [660, 880];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.13);
      gain.gain.setValueAtTime(0.001, now + idx * 0.13);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.13 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.13 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.13);
      osc.stop(now + idx * 0.13 + 0.24);
    });
  } catch {
    // Audio playback blocked or unavailable
  }
}

const UI_COPY: Record<
  UiLang,
  {
    tabLive: string;
    tabHistory: string;
    tabLot: string;
    tabOverall: string;
    tabPnl: string;
    activeBadge: string;
    connecting: string;
    autoLabel: string;
    pausedLabel: string;
    refreshLive: string;
    closeM15: string;
    settings: string;
    reconnect: string;
    liveSignalTitle: string;
    scalpingBadge: string;
    monitoringActive: string;
    monitoringPaused: string;
    waitingSetup: string;
    waitingSub: string;
    activeSetupDetected: string;
    scoreLabel: string;
    thresholdLabel: string;
    nearestZoneLabel: string;
    winRateSub: string;
    totalSignalsSub: string;
    netPipsSub: string;
    riskTargetTitle: string;
    riskTargetSub: string;
    mtfBarTitle: string;
    mtfBarHint: string;
    closeDetail: string;
    showDetail: string;
    scoreWord: string;
    activeZonesTitle: string;
    widthLabel: string;
    touchesWord: string;
    inZone: string;
    pipsAway: string;
    aiEngineTitle: string;
    confluenceScore: string;
    thresholdWord: string;
    nearestActiveZone: string;
    tradeLevelsTitle: string;
    previewWord: string;
    activeWord: string;
    entryRef: string;
    riskTargetFooter: string;
    killzoneTitle: string;
    activeSuffix: string;
    perfHistoryTitle: string;
    perfHistorySub: string;
    noSignalsFound: string;
    priceSource: string;
    calibration: string;
    footerTimeNote: string;
    settingsModalTitle: string;
    periodLabels: Record<HistoryPeriodFilter, string>;
    dirAllLabel: string;
    viewHistoryCta: string;
  }
> = {
  bm: {
    tabLive: 'Live Signal',
    tabHistory: 'Sejarah Isyarat',
    tabLot: 'Smart Lot Manager',
    tabOverall: 'Overall',
    tabPnl: 'Kalendar P&L',
    activeBadge: 'AKTIF',
    connecting: 'Menyambung...',
    autoLabel: 'Auto',
    pausedLabel: 'Jeda',
    refreshLive: 'Kemas Kini',
    closeM15: 'Tutup M15',
    settings: 'Tetapan',
    reconnect: 'Cuba Sambung Semula',
    liveSignalTitle: 'LIVE SIGNAL',
    scalpingBadge: 'SCALPING',
    monitoringActive: 'Pemantauan Langsung Aktif',
    monitoringPaused: 'Pemantauan Dijeda',
    waitingSetup: 'Menunggu isyarat seterusnya pada penutupan lilin M15...',
    waitingSub: 'Enjin sedang memantau retest zon H1, pecahan struktur searah dan bias MTF.',
    activeSetupDetected: 'Isyarat aktif dikesan berdasarkan pengesahan M15',
    scoreLabel: 'Skor Konfluens',
    thresholdLabel: 'Ambang',
    nearestZoneLabel: 'Zon Terdekat',
    winRateSub: 'Isyarat ditutup',
    totalSignalsSub: 'Jumlah isyarat direkod',
    netPipsSub: 'Terkumpul keseluruhan',
    riskTargetTitle: 'RISK / TARGET',
    riskTargetSub: 'SL / TP1 dalam pip',
    mtfBarTitle: 'Bar Trend MTF',
    mtfBarHint: '(Klik timeframe untuk sebab teknikal & skor)',
    closeDetail: 'Tutup',
    showDetail: 'Butiran',
    scoreWord: 'skor',
    activeZonesTitle: 'Zon Aktif H1 (Swing & Base Supply/Demand)',
    widthLabel: 'Lebar',
    touchesWord: 'sentuhan',
    inZone: 'Dalam zon',
    pipsAway: 'pip lagi',
    aiEngineTitle: 'AI Engine',
    confluenceScore: 'Skor Konfluens',
    thresholdWord: 'Ambang',
    nearestActiveZone: 'Jarak ke Zon Aktif Terdekat',
    tradeLevelsTitle: 'Tahap Dagangan (SL / TP)',
    previewWord: 'Pratonton',
    activeWord: 'Aktif',
    entryRef: 'Rujukan Entry',
    riskTargetFooter: 'SL / TP1 · 60 / 30 pip',
    killzoneTitle: 'Killzone MYT',
    activeSuffix: 'Aktif',
    perfHistoryTitle: 'Prestasi & Sejarah Isyarat',
    perfHistorySub: '(Dikira terus daripada rekod isyarat aplikasi)',
    noSignalsFound: 'Tiada rekod isyarat ditemui untuk penapis yang dipilih.',
    priceSource: 'Sumber Harga',
    calibration: 'Kalibrasi',
    footerTimeNote: 'AURIX · Semua masa dalam MYT (UTC+8)',
    settingsModalTitle: 'Tetapan Enjin, Feed & Kunci Akses',
    periodLabels: {
      Hari: 'Hari',
      Minggu: 'Minggu',
      Bulan: 'Bulan',
      Semua: 'Semua',
    },
    dirAllLabel: 'Semua',
    viewHistoryCta: 'Lihat Sejarah Isyarat',
  },
  en: {
    tabLive: 'Live Signal',
    tabHistory: 'Signal History',
    tabLot: 'Smart Lot Manager',
    tabOverall: 'Overall',
    tabPnl: 'P&L Calendar',
    activeBadge: 'ACTIVE',
    connecting: 'Connecting...',
    autoLabel: 'Auto',
    pausedLabel: 'Paused',
    refreshLive: 'Refresh',
    closeM15: 'Close M15',
    settings: 'Settings',
    reconnect: 'Reconnect Now',
    liveSignalTitle: 'LIVE SIGNAL',
    scalpingBadge: 'SCALPING',
    monitoringActive: 'Live Monitoring Active',
    monitoringPaused: 'Monitoring Paused',
    waitingSetup: 'Waiting for next confirmed M15 candle-close setup...',
    waitingSub: 'Engine is scanning H1 zone retests, directional structure breaks, and MTF alignment.',
    activeSetupDetected: 'Active setup triggered on M15 confirmation',
    scoreLabel: 'Confluence Score',
    thresholdLabel: 'Threshold',
    nearestZoneLabel: 'Nearest Zone',
    winRateSub: 'Closed signals',
    totalSignalsSub: 'Total recorded signals',
    netPipsSub: 'Accumulated total',
    riskTargetTitle: 'RISK / TARGET',
    riskTargetSub: 'SL / TP1 in pips',
    mtfBarTitle: 'MTF Trend Bar',
    mtfBarHint: '(Click any timeframe for technical reasons & score)',
    closeDetail: 'Hide',
    showDetail: 'Details',
    scoreWord: 'score',
    activeZonesTitle: 'Active H1 Zones (Swing & Supply/Demand Base)',
    widthLabel: 'Width',
    touchesWord: 'touches',
    inZone: 'Inside zone',
    pipsAway: 'pips away',
    aiEngineTitle: 'AI Engine',
    confluenceScore: 'Confluence Score',
    thresholdWord: 'Threshold',
    nearestActiveZone: 'Distance to Nearest Active Zone',
    tradeLevelsTitle: 'Trade Levels (SL / TP)',
    previewWord: 'Preview',
    activeWord: 'Active',
    entryRef: 'Reference Entry',
    riskTargetFooter: 'SL / TP1 · 60 / 30 pips',
    killzoneTitle: 'MYT Killzones',
    activeSuffix: 'Active',
    perfHistoryTitle: 'Performance & Signal History',
    perfHistorySub: '(Computed directly from application signal records)',
    noSignalsFound: 'No signal records found for the selected filters.',
    priceSource: 'Price Feed',
    calibration: 'Calibration',
    footerTimeNote: 'AURIX · All times in MYT (UTC+8)',
    settingsModalTitle: 'Engine, Feed & Access Lock Settings',
    periodLabels: {
      Hari: 'Today',
      Minggu: 'Week',
      Bulan: 'Month',
      Semua: 'All',
    },
    dirAllLabel: 'All',
    viewHistoryCta: 'View Signal History',
  },
};
export type FeedMode = 'live_binance' | 'demo';
export type ChartViewMode = 'confluence' | 'tradingview';

// ============================================================================
// UTILITY: SAFE STORAGE, PASSWORD HASH, MYT FORMATTING & PRNG
// ============================================================================

function safeStorageGet(key: string, fallback = ''): string {
  try {
    const v = window.localStorage.getItem(key);
    return v !== null ? v : fallback;
  } catch {
    return fallback;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore restricted storage
  }
}

function safeStorageRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

function hashPassword(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `cd_${(h >>> 0).toString(16)}_${str.length}`;
}

const MALAY_MONTHS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];

function formatMytFull(utcMs: number): string {
  const d = toMytDate(utcMs);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = MALAY_MONTHS[d.getUTCMonth()];
  const year = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${day} ${mon} ${year}, ${hh}:${mm}:${ss} MYT`;
}

function formatMytShort(utcMs: number): string {
  const d = toMytDate(utcMs);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = MALAY_MONTHS[d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${day} ${mon} · ${hh}:${mm}`;
}

function formatMytAxisTime(utcMs: number, tf: ChartTimeframe): string {
  const d = toMytDate(utcMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  if (tf === 'H1') {
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${day}/${d.getUTCMonth() + 1} ${hh}:00`;
  }
  return `${hh}:${mm}`;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// MODULE 2: PRICE FEED ADAPTERS (src/feed/binanceFeed.ts & demoPriceFeed.ts)
// ============================================================================

const ANCHOR_UTC_MS = Date.UTC(2026, 11, 10, 15, 0, 0);

async function fetchLiveBinanceTick(basisOffsetUsd: number): Promise<number | null> {
  try {
    const resp = await fetch('https://data-api.binance.vision/api/v3/ticker/price?symbol=PAXGUSDT', {
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const raw = Number(data && data.price);
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return roundPrice(raw + basisOffsetUsd);
  } catch {
    return null;
  }
}

function buildInitialM5Series(seed = 20261210): Candle[] {
  const rand = mulberry32(seed);
  const totalBars = 1800;
  const startTime = ANCHOR_UTC_MS - (totalBars - 1) * TF_DURATION_MS.M5;

  const waypoints: Array<{ idx: number; price: number }> = [
    { idx: 0, price: 3762.0 },
    { idx: 180, price: 3784.0 },
    { idx: 320, price: 3768.5 },
    { idx: 500, price: 3796.0 },
    { idx: 660, price: 3774.0 },
    { idx: 840, price: 3808.5 },
    { idx: 1000, price: 3788.0 },
    { idx: 1140, price: 3816.0 },
    { idx: 1280, price: 3792.0 },
    { idx: 1410, price: 3802.0 },
    { idx: 1520, price: 3769.0 },
    { idx: 1600, price: 3782.5 },
    { idx: 1650, price: 3771.0 },
    { idx: 1710, price: 3791.5 },
    { idx: 1750, price: 3796.8 },
    { idx: 1778, price: 3783.2 },
    { idx: 1794, price: 3786.9 },
    { idx: 1799, price: 3787.4 },
  ];

  const getTarget = (i: number): number => {
    for (let w = 0; w < waypoints.length - 1; w++) {
      const a = waypoints[w];
      const b = waypoints[w + 1];
      if (i >= a.idx && i <= b.idx) {
        const t = (i - a.idx) / Math.max(1, b.idx - a.idx);
        const smooth = (1 - Math.cos(t * Math.PI)) / 2;
        return a.price + (b.price - a.price) * smooth;
      }
    }
    return waypoints[waypoints.length - 1].price;
  };

  const candles: Candle[] = [];
  let prevClose = waypoints[0].price;

  for (let i = 0; i < totalBars; i++) {
    const time = startTime + i * TF_DURATION_MS.M5;
    const target = getTarget(i);
    const drift = (target - prevClose) * 0.42;
    const noise = (rand() - 0.5) * 1.45;
    const open = roundPrice(prevClose);
    const close = roundPrice(open + drift + noise);
    const bodyHigh = Math.max(open, close);
    const bodyLow = Math.min(open, close);
    const upperWick = roundPrice(rand() * 0.95 + 0.12);
    const lowerWick = roundPrice(rand() * 0.95 + 0.12);

    const high = roundPrice(bodyHigh + upperWick);
    const low = roundPrice(bodyLow - lowerWick);
    const volume = Math.round(120 + rand() * 380 + Math.abs(close - open) * 90);

    candles.push({ time, open, high, low, close, volume });
    prevClose = close;
  }

  return candles;
}

class DemoXauPriceFeed implements IPriceFeedProvider {
  public readonly id = 'demo-xau-feed';
  public readonly name = 'DEMO Feed Adapter (Simulated XAU/USD)';
  public readonly isDemo = true;

  private m5Candles: Candle[];
  private updatedAtMs: number;
  private rand: () => number;
  private tickCounter = 0;

  constructor(seed = 20261210) {
    this.rand = mulberry32(seed + 77);
    this.m5Candles = buildInitialM5Series(seed);
    this.updatedAtMs = ANCHOR_UTC_MS + 2 * 60 * 1000 + 19 * 1000;
  }

  public getSnapshot(): FeedSnapshot {
    const last = this.m5Candles[this.m5Candles.length - 1];
    const h1 = aggregateCandles(this.m5Candles, 'H1');
    const h4 = aggregateCandles(this.m5Candles, 'H4');
    const m30 = aggregateCandles(this.m5Candles, 'M30');
    const m15 = aggregateCandles(this.m5Candles, 'M15');

    const lastMyt = toMytDate(last.time);
    const mytDayStartUtc =
      Date.UTC(lastMyt.getUTCFullYear(), lastMyt.getUTCMonth(), lastMyt.getUTCDate(), 0, 0, 0) -
      MYT_OFFSET_MS;
    const dayCandle = this.m5Candles.find((c) => c.time >= mytDayStartUtc) || this.m5Candles[0];

    return {
      symbol: 'XAU/USD',
      isDemo: true,
      providerName: this.name,
      lastPrice: last.close,
      bid: roundPrice(last.close - 0.12),
      ask: roundPrice(last.close + 0.12),
      dailyOpen: dayCandle.open,
      updatedAtMs: this.updatedAtMs,
      basisOffsetUsd: 0,
      candlesByTf: {
        M5: this.m5Candles.slice(-160),
        M15: m15.slice(-140),
        M30: m30.slice(-120),
        H1: h1.slice(-110),
        H4: h4.slice(-60),
      },
    };
  }

  public stepTick(): FeedSnapshot {
    this.tickCounter += 1;
    const last = this.m5Candles[this.m5Candles.length - 1];
    const delta = (this.rand() - 0.485) * 0.72;
    const nextClose = roundPrice(Math.max(3750, Math.min(3835, last.close + delta)));
    const updated: Candle = {
      ...last,
      close: nextClose,
      high: roundPrice(Math.max(last.high, nextClose)),
      low: roundPrice(Math.min(last.low, nextClose)),
      volume: last.volume + Math.round(10 + this.rand() * 25),
    };
    this.m5Candles = [...this.m5Candles.slice(0, -1), updated];
    this.updatedAtMs += 3000;

    if (this.tickCounter % 12 === 0) {
      const nextTime = updated.time + TF_DURATION_MS.M5;
      this.m5Candles = [
        ...this.m5Candles,
        {
          time: nextTime,
          open: updated.close,
          high: updated.close,
          low: updated.close,
          close: updated.close,
          volume: 40,
        },
      ];
    }

    return this.getSnapshot();
  }

  public stepM15CandleClose(): FeedSnapshot {
    const nextCandles = [...this.m5Candles];
    let last = nextCandles[nextCandles.length - 1];
    const cyclePhase = Math.sin(nextCandles.length * 0.14);
    const bias = cyclePhase * 1.1;

    for (let k = 0; k < 3; k++) {
      const open = last.close;
      const move = bias + (this.rand() - 0.5) * 2.4;
      const close = roundPrice(Math.max(3756, Math.min(3824, open + move)));
      const high = roundPrice(Math.max(open, close) + 0.25 + this.rand() * 1.15);
      const low = roundPrice(Math.min(open, close) - 0.25 - this.rand() * 1.15);
      const candle: Candle = {
        time: last.time + TF_DURATION_MS.M5,
        open,
        high,
        low,
        close,
        volume: Math.round(180 + this.rand() * 340),
      };
      nextCandles.push(candle);
      last = candle;
    }

    this.m5Candles = nextCandles;
    this.updatedAtMs = last.time + TF_DURATION_MS.M5;
    return this.getSnapshot();
  }

  public reset(): FeedSnapshot {
    this.rand = mulberry32(20261210 + 77);
    this.m5Candles = buildInitialM5Series(20261210);
    this.updatedAtMs = ANCHOR_UTC_MS + 2 * 60 * 1000 + 19 * 1000;
    this.tickCounter = 0;
    return this.getSnapshot();
  }
}

function createInitialDemoSignals(anchorUtcMs = Date.now()): SignalRecord[] {
  const H = 60 * 60 * 1000;
  const D = 24 * H;
  return [
    {
      id: 'SIG-261210-03',
      direction: 'BUY',
      timestampMs: anchorUtcMs - 1.5 * H,
      entryPrice: 3783.4,
      zoneLabel: 'RBS',
      structureLabel: 'BOS',
      confluenceScore: 84,
      outcome: 'TP2 Hit',
      pips: 60,
      session: 'New York',
    },
    {
      id: 'SIG-261210-02',
      direction: 'SELL',
      timestampMs: anchorUtcMs - 4.75 * H,
      entryPrice: 3796.2,
      zoneLabel: 'SBR',
      structureLabel: 'CHoCH',
      confluenceScore: 76,
      outcome: 'TP1 Hit',
      pips: 30,
      session: 'London',
    },
    {
      id: 'SIG-261210-01',
      direction: 'BUY',
      timestampMs: anchorUtcMs - 9.5 * H,
      entryPrice: 3771.8,
      zoneLabel: 'SnR Support',
      structureLabel: 'BOS',
      confluenceScore: 68,
      outcome: 'Breakeven',
      pips: 0,
      session: 'Asia',
    },
    {
      id: 'SIG-261209-02',
      direction: 'SELL',
      timestampMs: anchorUtcMs - 1 * D - 1.25 * H,
      entryPrice: 3814.5,
      zoneLabel: 'SnR Resistance',
      structureLabel: 'CHoCH',
      confluenceScore: 86,
      outcome: 'TP3 Hit',
      pips: 100,
      session: 'New York',
    },
    {
      id: 'SIG-261209-01',
      direction: 'BUY',
      timestampMs: anchorUtcMs - 1 * D - 7 * H,
      entryPrice: 3789.0,
      zoneLabel: 'RBS',
      structureLabel: 'BOS',
      confluenceScore: 64,
      outcome: 'Stop Loss',
      pips: -60,
      session: 'London',
    },
    {
      id: 'SIG-261208-01',
      direction: 'BUY',
      timestampMs: anchorUtcMs - 2 * D - 2 * H,
      entryPrice: 3774.6,
      zoneLabel: 'SnR Support',
      structureLabel: 'CHoCH',
      confluenceScore: 81,
      outcome: 'TP2 Hit',
      pips: 60,
      session: 'New York',
    },
    {
      id: 'SIG-261207-01',
      direction: 'SELL',
      timestampMs: anchorUtcMs - 3 * D - 6.5 * H,
      entryPrice: 3807.2,
      zoneLabel: 'SnR Resistance',
      structureLabel: 'BOS',
      confluenceScore: 73,
      outcome: 'TP1 Hit',
      pips: 30,
      session: 'London',
    },
    {
      id: 'SIG-261205-01',
      direction: 'BUY',
      timestampMs: anchorUtcMs - 5 * D - 1.75 * H,
      entryPrice: 3769.4,
      zoneLabel: 'RBS',
      structureLabel: 'BOS',
      confluenceScore: 66,
      outcome: 'Stop Loss',
      pips: -60,
      session: 'New York',
    },
    {
      id: 'SIG-261202-01',
      direction: 'SELL',
      timestampMs: anchorUtcMs - 8 * D - 6 * H,
      entryPrice: 3822.1,
      zoneLabel: 'SBR',
      structureLabel: 'CHoCH',
      confluenceScore: 88,
      outcome: 'TP3 Hit',
      pips: 100,
      session: 'London',
    },
    {
      id: 'SIG-261128-01',
      direction: 'BUY',
      timestampMs: anchorUtcMs - 12 * D - 1.5 * H,
      entryPrice: 3758.9,
      zoneLabel: 'SnR Support',
      structureLabel: 'BOS',
      confluenceScore: 76,
      outcome: 'TP2 Hit',
      pips: 60,
      session: 'New York',
    },
    {
      id: 'SIG-261124-01',
      direction: 'SELL',
      timestampMs: anchorUtcMs - 16 * D - 13 * H,
      entryPrice: 3804.0,
      zoneLabel: 'SnR Resistance',
      structureLabel: 'BOS',
      confluenceScore: 63,
      outcome: 'Breakeven',
      pips: 0,
      session: 'Asia',
    },
    {
      id: 'SIG-261119-01',
      direction: 'BUY',
      timestampMs: anchorUtcMs - 21 * D - 7.25 * H,
      entryPrice: 3765.5,
      zoneLabel: 'RBS',
      structureLabel: 'CHoCH',
      confluenceScore: 81,
      outcome: 'TP2 Hit',
      pips: 60,
      session: 'London',
    },
    {
      id: 'SIG-261106-01',
      direction: 'SELL',
      timestampMs: anchorUtcMs - 34 * D - 1.5 * H,
      entryPrice: 3841.3,
      zoneLabel: 'SnR Resistance',
      structureLabel: 'CHoCH',
      confluenceScore: 84,
      outcome: 'TP3 Hit',
      pips: 100,
      session: 'New York',
    },
    {
      id: 'SIG-261102-01',
      direction: 'BUY',
      timestampMs: anchorUtcMs - 38 * D - 6.5 * H,
      entryPrice: 3748.2,
      zoneLabel: 'SnR Support',
      structureLabel: 'BOS',
      confluenceScore: 62,
      outcome: 'Stop Loss',
      pips: -60,
      session: 'London',
    },
    {
      id: 'SIG-261028-01',
      direction: 'SELL',
      timestampMs: anchorUtcMs - 43 * D - 2 * H,
      entryPrice: 3819.7,
      zoneLabel: 'SBR',
      structureLabel: 'BOS',
      confluenceScore: 73,
      outcome: 'TP1 Hit',
      pips: 30,
      session: 'New York',
    },
  ];
}

// ============================================================================
// MODULE 4: UI COMPONENTS (src/components/*)
// ============================================================================

interface CandlestickChartProps {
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
  htfCandles: Candle[];
  useXauMaster: boolean;
}

const TV_INTERVAL_MAP: Record<ChartTimeframe, string> = {
  M5: '5',
  M15: '15',
  M30: '30',
  H1: '60',
  H4: '240',
};

const InteractiveCandlestickChart: React.FC<CandlestickChartProps> = ({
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
  htfCandles,
  useXauMaster,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [visibleCount, setVisibleCount] = useState<number>(56);
  const [rightOffset, setRightOffset] = useState<number>(-8);
  const [yScale, setYScale] = useState<number>(1);
  const [yOffset, setYOffset] = useState<number>(0);
  const [cursorStyle, setCursorStyle] = useState<'crosshair' | 'grabbing' | 'ns-resize'>('crosshair');
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    candle: Candle;
    priceAtCursor: number;
  } | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 430,
  });
  const [showStructure, setShowStructure] = useState(true);
  const [showXauMaster, setShowXauMaster] = useState(true);

  // XAU Master runs on closed candles only, so it never repaints.
  const xmOverlay = useMemo(() => {
    if (!useXauMaster || !showXauMaster) return null;
    const tfMs = TF_DURATION_MS[timeframe];
    const closed = candles.filter((c) => c.time + tfMs <= updatedAtMs);
    const htfClosed = htfCandles.filter((c) => c.time + TF_DURATION_MS.H1 <= updatedAtMs);
    return evaluateXauMaster(closed, htfClosed, { smcEnabled: timeframe !== 'H4' }, { tfMs, htfTfMs: TF_DURATION_MS.H1 });
  }, [useXauMaster, showXauMaster, candles, htfCandles, timeframe, updatedAtMs]);
  const drawZones = xmOverlay ? xmOverlay.zones : zones;

  const dragRef = useRef<{
    active: boolean;
    mode: 'pan' | 'yscale';
    startX: number;
    startY: number;
    startOffset: number;
    startYScale: number;
    startYOffset: number;
  }>({
    active: false,
    mode: 'pan',
    startX: 0,
    startY: 0,
    startOffset: 0,
    startYScale: 1,
    startYOffset: 0,
  });

  useEffect(() => {
    setRightOffset(-8);
    setYScale(1);
    setYOffset(0);
  }, [timeframe]);

  useEffect(() => {
    if (chartViewMode !== 'confluence') return;
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [chartViewMode]);

  const ema20 = useMemo(() => calculateEMA(candles, 20), [candles]);

  const viewSlice = useMemo(() => {
    const total = candles.length;
    const clampedCount = Math.min(Math.max(14, visibleCount), Math.max(14, total));
    const minOffset = -Math.floor(clampedCount * 0.65);
    const maxOffset = Math.max(0, total - Math.max(6, Math.floor(clampedCount * 0.35)));
    const offset = Math.min(Math.max(minOffset, rightOffset), maxOffset);
    let startIdx: number;
    let endIdx: number;
    if (offset >= 0) {
      endIdx = total - offset;
      startIdx = Math.max(0, endIdx - clampedCount);
    } else {
      const futureSlots = -offset;
      const visibleBars = Math.max(4, clampedCount - futureSlots);
      endIdx = total;
      startIdx = Math.max(0, total - visibleBars);
    }
    return {
      startIdx,
      endIdx,
      slotCount: clampedCount,
      minOffset,
      maxOffset,
      slice: candles.slice(startIdx, endIdx),
      emaSlice: ema20.slice(startIdx, endIdx),
    };
  }, [candles, ema20, visibleCount, rightOffset]);

  const priceBounds = useMemo(() => {
    let minP = Number.POSITIVE_INFINITY;
    let maxP = Number.NEGATIVE_INFINITY;
    for (const c of viewSlice.slice) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    if (!Number.isFinite(minP) || !Number.isFinite(maxP)) {
      minP = currentPrice - 15;
      maxP = currentPrice + 15;
    }
    const pad = Math.max(2.2, (maxP - minP) * 0.14);
    const baseMin = minP - pad;
    const baseMax = maxP + pad;
    const mid = (baseMin + baseMax) / 2 + yOffset;
    const halfSpan = ((baseMax - baseMin) / 2) / Math.max(0.35, Math.min(3.5, yScale));
    return { min: mid - halfSpan, max: mid + halfSpan };
  }, [viewSlice.slice, currentPrice, yScale, yOffset]);

  const CHART_PAD = { top: 20, right: 78, bottom: 28, left: 10 };

  useEffect(() => {
    if (chartViewMode !== 'confluence') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const { width, height } = canvasSize;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const plotW = Math.max(50, width - CHART_PAD.left - CHART_PAD.right);
    const plotH = Math.max(50, height - CHART_PAD.top - CHART_PAD.bottom);

    const priceToY = (p: number) =>
      CHART_PAD.top + ((priceBounds.max - p) / Math.max(0.01, priceBounds.max - priceBounds.min)) * plotH;

    const n = viewSlice.slice.length;
    const stepX = plotW / Math.max(1, viewSlice.slotCount);
    const idxToX = (localIdx: number) => CHART_PAD.left + localIdx * stepX + stepX * 0.5;

    ctx.fillStyle = '#06090D';
    ctx.fillRect(0, 0, width, height);

    // 1. Vertical Killzone Shading (ASIA / LDN / US) behind candles
    ctx.save();
    ctx.beginPath();
    ctx.rect(CHART_PAD.left, CHART_PAD.top, plotW, plotH);
    ctx.clip();

    let prevSessionTag: string | null = null;
    for (let i = 0; i < n; i++) {
      const h = toMytDate(viewSlice.slice[i].time).getUTCHours();
      const kz = KILLZONE_DEFINITIONS.find((w) => h >= w.startHour && h < w.endHour);
      if (kz) {
        const xLeft = CHART_PAD.left + i * stepX;
        ctx.fillStyle =
          kz.shortTag === 'US'
            ? 'rgba(245, 158, 11, 0.065)'
            : kz.shortTag === 'LDN'
              ? 'rgba(0, 230, 118, 0.05)'
              : 'rgba(56, 189, 248, 0.045)';
        ctx.fillRect(xLeft, CHART_PAD.top, stepX + 0.5, plotH);

        if (prevSessionTag !== kz.shortTag) {
          ctx.fillStyle =
            kz.shortTag === 'US'
              ? 'rgba(251, 191, 36, 0.75)'
              : kz.shortTag === 'LDN'
                ? 'rgba(0, 230, 118, 0.7)'
                : 'rgba(56, 189, 248, 0.7)';
          ctx.font = '700 9.5px Inter, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(kz.shortTag, xLeft + 3, CHART_PAD.top + plotH - 4);
        }
        prevSessionTag = kz.shortTag;
      } else {
        prevSessionTag = null;
      }
    }
    ctx.restore();

    // 2. Gridlines & Y-Axis Labels
    const gridRows = 6;
    ctx.font = '11px Inter, ui-monospace, SFMono-Regular, monospace';
    ctx.textBaseline = 'middle';
    for (let r = 0; r <= gridRows; r++) {
      const ratio = r / gridRows;
      const y = CHART_PAD.top + ratio * plotH;
      const priceVal = priceBounds.max - ratio * (priceBounds.max - priceBounds.min);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(CHART_PAD.left, y);
      ctx.lineTo(CHART_PAD.left + plotW, y);
      ctx.stroke();

      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'left';
      ctx.fillText(priceVal.toFixed(2), CHART_PAD.left + plotW + 8, y);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(CHART_PAD.left, CHART_PAD.top, plotW, plotH);
    ctx.clip();

    // 3. H1 Confirmed BUY (Sky/Blue) & SELL (Rose/Red) Zones — Sleek TradingView Glass Style
    const placedZoneYs: number[] = [];
    const orderedZones = drawZones
      .slice()
      .sort((a, b) => {
        const aNear = a.id === nearestBuyZone?.id || a.id === nearestSellZone?.id ? 1 : 0;
        const bNear = b.id === nearestBuyZone?.id || b.id === nearestSellZone?.id ? 1 : 0;
        return bNear - aNear;
      });

    for (const z of orderedZones) {
      const yTop = priceToY(z.priceHigh);
      const yBot = priceToY(z.priceLow);
      const bandH = Math.max(4, yBot - yTop);
      if (yBot < CHART_PAD.top || yTop > CHART_PAD.top + plotH) continue;

      const isBuy = z.side === 'BUY';
      const isNearest = xmOverlay !== null || z.id === nearestBuyZone?.id || z.id === nearestSellZone?.id;

      // Subtle left-to-right gradient fill so candles stay super crisp
      const grad = ctx.createLinearGradient(CHART_PAD.left, 0, CHART_PAD.left + plotW, 0);
      if (isBuy) {
        grad.addColorStop(0, isNearest ? 'rgba(56, 189, 248, 0.04)' : 'rgba(56, 189, 248, 0.02)');
        grad.addColorStop(1, isNearest ? 'rgba(56, 189, 248, 0.16)' : 'rgba(56, 189, 248, 0.08)');
      } else {
        grad.addColorStop(0, isNearest ? 'rgba(244, 63, 94, 0.04)' : 'rgba(244, 63, 94, 0.02)');
        grad.addColorStop(1, isNearest ? 'rgba(244, 63, 94, 0.16)' : 'rgba(244, 63, 94, 0.08)');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(CHART_PAD.left, yTop, plotW, bandH);

      // Hairline zone borders (solid for nearest active zone, dashed for secondary)
      ctx.save();
      ctx.strokeStyle = isBuy
        ? isNearest
          ? 'rgba(56, 189, 248, 0.65)'
          : 'rgba(56, 189, 248, 0.28)'
        : isNearest
          ? 'rgba(251, 113, 133, 0.65)'
          : 'rgba(251, 113, 133, 0.28)';
      ctx.lineWidth = isNearest ? 1.1 : 0.8;
      if (!isNearest) ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(CHART_PAD.left, yTop);
      ctx.lineTo(CHART_PAD.left + plotW, yTop);
      ctx.moveTo(CHART_PAD.left, yBot);
      ctx.lineTo(CHART_PAD.left + plotW, yBot);
      ctx.stroke();
      ctx.restore();

      // Right-aligned compact glass pill (collision-avoided so labels never stack on candles)
      const sideLabel = isBuy ? 'BUY' : 'SELL';
      const badgeText = `${sideLabel} · ${z.priceLow.toFixed(2)}–${z.priceHigh.toFixed(2)} · ${formatZoneBadgeLabel(z)}`;
      ctx.font = isNearest ? '600 9.5px Inter, ui-monospace, monospace' : '500 9px Inter, ui-monospace, monospace';
      const tw = ctx.measureText(badgeText).width;
      const bw = Math.min(plotW - 16, tw + 16);
      const bh = 17;
      const bx = CHART_PAD.left + plotW - bw - 8;
      let by = Math.max(CHART_PAD.top + 4, Math.min(CHART_PAD.top + plotH - bh - 4, yTop + (bandH - bh) / 2));

      // Skip secondary label if it collides vertically with an already-placed tag
      const collides = placedZoneYs.some((py) => Math.abs(py - by) < bh + 4);
      if (collides) {
        if (!isNearest) continue;
        // Nudge nearest tag slightly so it stays visible
        by = Math.max(CHART_PAD.top + 4, Math.min(CHART_PAD.top + plotH - bh - 4, by - (bh + 5)));
      }
      placedZoneYs.push(by);

      ctx.save();
      ctx.fillStyle = isNearest ? 'rgba(9, 13, 20, 0.92)' : 'rgba(9, 13, 20, 0.78)';
      ctx.strokeStyle = isBuy
        ? isNearest
          ? 'rgba(56, 189, 248, 0.55)'
          : 'rgba(56, 189, 248, 0.25)'
        : isNearest
          ? 'rgba(251, 113, 133, 0.55)'
          : 'rgba(251, 113, 133, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 4);
      ctx.fill();
      ctx.stroke();

      // Left accent bar inside pill
      ctx.fillStyle = isBuy ? '#38BDF8' : '#FB7185';
      ctx.beginPath();
      ctx.roundRect(bx + 1, by + 2, 2.5, bh - 4, 2);
      ctx.fill();

      ctx.fillStyle = isNearest ? '#F8FAFC' : '#CBD5E1';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText, bx + 8, by + bh / 2 + 0.5);
      ctx.restore();
    }

    // 5. BOS & CHoCH Structural Lines (Minimalist TradingView SMC Style + Collision Guard)
    const firstVisTime = viewSlice.slice[0]?.time ?? 0;
    const lastVisTime = viewSlice.slice[n - 1]?.time ?? 0;
    const placedStructBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];

    if (showStructure && !xmOverlay) {
      for (const s of structures) {
        if (s.breakTime < firstVisTime || s.originTime > lastVisTime) continue;
        const y = priceToY(s.price);
        if (y < CHART_PAD.top || y > CHART_PAD.top + plotH) continue;

        let startLocal = viewSlice.slice.findIndex((c) => c.time >= s.originTime);
        let endLocal = viewSlice.slice.findIndex((c) => c.time >= s.breakTime);
        if (startLocal < 0) startLocal = 0;
        if (endLocal < 0) endLocal = n - 1;
        if (endLocal <= startLocal) endLocal = Math.min(n - 1, startLocal + 2);

        const x1 = idxToX(startLocal);
        const x2 = idxToX(endLocal);
        const isChoch = s.type === 'CHoCH';
        const strokeCol = isChoch
          ? 'rgba(0, 230, 118, 0.72)'
          : s.direction === 'BUY'
            ? 'rgba(52, 211, 153, 0.55)'
            : 'rgba(251, 113, 133, 0.55)';

        ctx.save();
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = isChoch ? 1.15 : 0.9;
        ctx.setLineDash(isChoch ? [3, 3] : [4, 4]);
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.stroke();
        ctx.restore();

        const label = `${s.type} ${s.direction === 'BUY' ? '↑' : '↓'}`;
        ctx.font = '600 8.5px Inter, ui-monospace, monospace';
        const lw = ctx.measureText(label).width + 10;
        const lh = 14;
        const lx = Math.min(CHART_PAD.left + plotW - lw - 6, Math.max(CHART_PAD.left + 6, (x1 + x2) / 2 - lw / 2));
        const ly = s.direction === 'BUY' ? y - lh - 3 : y + 3;

        const overlaps = placedStructBoxes.some(
          (b) => lx < b.x + b.w + 4 && lx + lw + 4 > b.x && ly < b.y + b.h + 3 && ly + lh + 3 > b.y
        );
        if (overlaps) continue;
        placedStructBoxes.push({ x: lx, y: ly, w: lw, h: lh });

        ctx.save();
        ctx.fillStyle = 'rgba(8, 12, 18, 0.86)';
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.roundRect(lx, ly, lw, lh, 3);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isChoch ? '#00E676' : s.direction === 'BUY' ? '#34D399' : '#FB7185';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, lx + lw / 2, ly + lh / 2 + 0.5);
        ctx.restore();
      }
    }

    // 5b. XAU Master overlay (Pine port): trend channel, i-BoS / i-CHoCH, Area Signals, Buy/Sell labels, Target Signal pills
    if (xmOverlay) {
      const toLocal = (idx: number) => idx - viewSlice.startIdx;

      // Shaded trend channel (linear regression +/- deviation)
      const ch = xmOverlay.channel;
      if (ch) {
        const i0 = Math.max(ch.startIndex, viewSlice.startIdx);
        const i1 = Math.min(ch.endIndex, viewSlice.startIdx + n - 1);
        if (i1 > i0) {
          const span = Math.max(1, ch.endIndex - ch.startIndex);
          const slope = (ch.midEnd - ch.midStart) / span;
          const priceAt = (idx: number, off: number) => ch.midStart + slope * (idx - ch.startIndex) + off;
          const x0 = idxToX(toLocal(i0));
          const x1 = idxToX(toLocal(i1));
          ctx.save();
          ctx.fillStyle = 'rgba(120, 123, 134, 0.09)';
          ctx.beginPath();
          ctx.moveTo(x0, priceToY(priceAt(i0, ch.deviation)));
          ctx.lineTo(x1, priceToY(priceAt(i1, ch.deviation)));
          ctx.lineTo(x1, priceToY(priceAt(i1, -ch.deviation)));
          ctx.lineTo(x0, priceToY(priceAt(i0, -ch.deviation)));
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = 'rgba(120, 123, 134, 0.55)';
          ctx.lineWidth = 1;
          for (const off of [ch.deviation, -ch.deviation]) {
            ctx.beginPath();
            ctx.moveTo(x0, priceToY(priceAt(i0, off)));
            ctx.lineTo(x1, priceToY(priceAt(i1, off)));
            ctx.stroke();
          }
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(x0, priceToY(priceAt(i0, 0)));
          ctx.lineTo(x1, priceToY(priceAt(i1, 0)));
          ctx.stroke();
          ctx.restore();
        }
      }

      // i-BoS / i-CHoCH tags
      if (showStructure) {
        for (const tag of xmOverlay.tags) {
          if (tag.breakTime < firstVisTime || tag.originTime > lastVisTime) continue;
          const y = priceToY(tag.price);
          if (y < CHART_PAD.top || y > CHART_PAD.top + plotH) continue;
          let sLocal = viewSlice.slice.findIndex((c) => c.time >= tag.originTime);
          if (sLocal < 0) sLocal = 0;
          const eLocal = Math.min(n - 1, Math.max(sLocal + 1, toLocal(tag.breakIndex)));
          const x1 = idxToX(sLocal);
          const x2 = idxToX(eLocal);
          const isChoch = tag.type === 'i-CHoCH';
          const col = tag.direction === 'BUY' ? '#34D399' : '#FB7185';

          ctx.save();
          ctx.strokeStyle = col;
          ctx.globalAlpha = 0.8;
          ctx.lineWidth = 1;
          ctx.setLineDash(isChoch ? [4, 3] : []);
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
          ctx.stroke();
          ctx.restore();

          ctx.font = '600 8.5px Inter, ui-monospace, monospace';
          const tw = ctx.measureText(tag.type).width + 8;
          const lx = Math.min(CHART_PAD.left + plotW - tw - 6, Math.max(CHART_PAD.left + 6, (x1 + x2) / 2 - tw / 2));
          const ly = tag.direction === 'BUY' ? y - 14 : y + 2;
          const clash = placedStructBoxes.some(
            (b) => lx < b.x + b.w + 4 && lx + tw + 4 > b.x && ly < b.y + b.h + 2 && ly + 12 + 2 > b.y
          );
          if (!clash) {
            placedStructBoxes.push({ x: lx, y: ly, w: tw, h: 12 });
            ctx.fillStyle = 'rgba(8, 12, 18, 0.88)';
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

      // Area Signals: orange boxes extended to the right margin with a right-aligned label
      const placedAreaLabels: number[] = [];
      for (const area of xmOverlay.areaSignals) {
        const createdLocal = toLocal(area.createdIndex);
        if (createdLocal > n - 1) continue;
        const yTop = priceToY(area.top);
        const yBot = priceToY(area.bottom);
        if (yBot < CHART_PAD.top || yTop > CHART_PAD.top + plotH) continue;
        const startX = idxToX(Math.max(0, createdLocal - 1)) - stepX / 2;
        const endX = CHART_PAD.left + plotW;
        const boxH = Math.max(3, yBot - yTop);

        ctx.save();
        ctx.fillStyle = 'rgba(255, 109, 0, 0.16)';
        ctx.fillRect(startX, yTop, endX - startX, boxH);
        ctx.strokeStyle = 'rgba(255, 109, 0, 0.5)';
        ctx.lineWidth = 1;
        ctx.strokeRect(startX, yTop, endX - startX, boxH);
        ctx.restore();

        const text = `Area Signal : ${area.price.toFixed(2)}`;
        ctx.save();
        ctx.font = '700 9px Inter, ui-monospace, monospace';
        const tw = ctx.measureText(text).width + 12;
        const bh = 16;
        const bx = CHART_PAD.left + plotW - tw - 8;
        let by = Math.max(CHART_PAD.top + 4, Math.min(CHART_PAD.top + plotH - bh - 4, (yTop + yBot) / 2 - bh / 2));
        while (placedAreaLabels.some((py) => Math.abs(py - by) < bh + 2) && by < CHART_PAD.top + plotH - bh - 4) by += bh + 2;
        placedAreaLabels.push(by);
        ctx.fillStyle = 'rgba(234, 88, 12, 0.94)';
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, bh, 3);
        ctx.fill();
        ctx.fillStyle = '#05070A';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + 6, by + bh / 2 + 0.5);
        ctx.restore();
      }

      // Target Signal pills sit on the swing high / swing low bar
      const drawTargetPill = (zone: PriceZone | null, text: string, bg: string, above: boolean) => {
        if (!zone) return;
        const y = priceToY(above ? zone.priceHigh : zone.priceLow);
        if (y < CHART_PAD.top || y > CHART_PAD.top + plotH) return;
        let local = viewSlice.slice.findIndex((c) => c.time >= zone.originTime);
        if (local < 0) local = n - 1;
        ctx.save();
        ctx.font = '700 9.5px Inter, ui-monospace, monospace';
        const bw = ctx.measureText(text).width + 14;
        const bh = 18;
        const bx = Math.max(CHART_PAD.left + 6, Math.min(CHART_PAD.left + plotW - bw - 6, idxToX(local) - bw / 2));
        const by = Math.max(CHART_PAD.top + 4, Math.min(CHART_PAD.top + plotH - bh - 4, above ? y - bh - 3 : y + 3));
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 4);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + 7, by + bh / 2 + 0.5);
        ctx.restore();
      };
      drawTargetPill(xmOverlay.sellZone, 'Target Signal SELL', 'rgba(220, 38, 38, 0.94)', true);
      drawTargetPill(xmOverlay.buyZone, 'Target Signal BUY', 'rgba(5, 150, 105, 0.94)', false);
    }

    // 6. Candlesticks (Crisp TradingView proportions — clear bodies even on tight M5/M15 ticks)
    const candleW = Math.max(4, Math.min(13, stepX * 0.68));
    for (let i = 0; i < n; i++) {
      const c = viewSlice.slice[i];
      const cx = idxToX(i);
      const isBull = c.close >= c.open;
      const bodyColor = isBull ? '#00E676' : '#F43F5E';
      const wickColor = isBull ? 'rgba(0, 230, 118, 0.88)' : 'rgba(244, 63, 94, 0.88)';

      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);

      ctx.strokeStyle = wickColor;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      const rawBodyH = Math.abs(yClose - yOpen);
      const bodyH = Math.max(2.5, rawBodyH);
      const bodyTop = rawBodyH < 2.5 ? (yOpen + yClose) / 2 - bodyH / 2 : Math.min(yOpen, yClose);
      ctx.fillStyle = bodyColor;
      if (candleW >= 5) {
        ctx.beginPath();
        ctx.roundRect(cx - candleW / 2, bodyTop, candleW, bodyH, 1);
        ctx.fill();
      } else {
        ctx.fillRect(cx - candleW / 2, bodyTop, candleW, bodyH);
      }
    }

    // 7. SBO & RBO Minimalist Breakout Markers
    if (showStructure && !xmOverlay) {
      for (const bm of breakouts) {
        const localIdx = bm.candleIndex - viewSlice.startIdx;
        if (localIdx < 0 || localIdx >= n) continue;
        const bar = viewSlice.slice[localIdx];
        const cx = idxToX(localIdx);
        const isRbo = bm.type === 'RBO';

        if (isRbo) {
          const tipY = priceToY(bar.low) + 6;
          if (tipY > CHART_PAD.top + plotH - 18) continue;
          ctx.fillStyle = '#00E676';
          ctx.beginPath();
          ctx.moveTo(cx, tipY);
          ctx.lineTo(cx - 4, tipY + 6);
          ctx.lineTo(cx + 4, tipY + 6);
          ctx.closePath();
          ctx.fill();

          ctx.font = '700 8.5px Inter, ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText('RBO', cx, tipY + 8);
        } else {
          const tipY = priceToY(bar.high) - 6;
          if (tipY < CHART_PAD.top + 18) continue;
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.moveTo(cx, tipY);
          ctx.lineTo(cx - 4, tipY - 6);
          ctx.lineTo(cx + 4, tipY - 6);
          ctx.closePath();
          ctx.fill();

          ctx.font = '700 8.5px Inter, ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText('SBO', cx, tipY - 8);
        }
      }
    }

    // 7b. XAU Master Buy / Sell signal labels (confirmed closed candles only)
    if (xmOverlay) {
      for (const sig of xmOverlay.signals) {
        const local = sig.index - viewSlice.startIdx;
        if (local < 0 || local >= n) continue;
        const bar = viewSlice.slice[local];
        const isBuy = sig.direction === 'BUY';
        const text = isBuy ? 'Buy' : 'Sell';
        ctx.save();
        ctx.font = '700 9px Inter, ui-monospace, monospace';
        const tw = ctx.measureText(text).width + 10;
        const bh = 14;
        const cx = idxToX(local);
        const rawY = isBuy ? priceToY(bar.low) + 8 : priceToY(bar.high) - 8 - bh;
        const by = Math.max(CHART_PAD.top + 2, Math.min(CHART_PAD.top + plotH - bh - 2, rawY));
        const bx = Math.max(CHART_PAD.left + 2, Math.min(CHART_PAD.left + plotW - tw - 2, cx - tw / 2));
        ctx.fillStyle = isBuy ? 'rgba(5, 150, 105, 0.96)' : 'rgba(220, 38, 38, 0.96)';
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, bh, 3);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + tw / 2, by + bh / 2 + 0.5);
        ctx.restore();
      }
    }

    // 8. EMA 20 Overlay
    if (showEma && viewSlice.emaSlice.length === n) {
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = idxToX(i);
        const y = priceToY(viewSlice.emaSlice[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // 9. Entry Labels
    for (const em of entryMarkers) {
      const localIdx = viewSlice.slice.findIndex((c) => Math.abs(c.time - em.time) <= TF_DURATION_MS[timeframe]);
      if (localIdx < 0) continue;
      const bar = viewSlice.slice[localIdx];
      const x = idxToX(localIdx);
      const isBuy = em.direction === 'BUY';
      const y = isBuy ? priceToY(bar.low) + 28 : priceToY(bar.high) - 28;

      const text = `${em.direction} ENTRY`;
      ctx.font = '700 9.5px Inter, sans-serif';
      const tw = ctx.measureText(text).width + 12;
      const bx = Math.min(CHART_PAD.left + plotW - tw - 4, Math.max(CHART_PAD.left + 4, x - tw / 2));
      const by = Math.max(CHART_PAD.top + 4, Math.min(CHART_PAD.top + plotH - 22, y - 9));

      ctx.fillStyle = isBuy ? '#2563EB' : '#DC2626';
      ctx.strokeStyle = isBuy ? '#93C5FD' : '#FCA5A5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, 17, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + tw / 2, by + 8.5);
    }

    // 10. Live Price Dashed Line
    const spotY = priceToY(currentPrice);
    if (spotY >= CHART_PAD.top && spotY <= CHART_PAD.top + plotH) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#00E676';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(CHART_PAD.left, spotY);
      ctx.lineTo(CHART_PAD.left + plotW, spotY);
      ctx.stroke();
      ctx.restore();
    }

    // 11. Crosshair
    if (hoverInfo) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hoverInfo.x, CHART_PAD.top);
      ctx.lineTo(hoverInfo.x, CHART_PAD.top + plotH);
      ctx.moveTo(CHART_PAD.left, hoverInfo.y);
      ctx.lineTo(CHART_PAD.left + plotW, hoverInfo.y);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // End clip

    // 12. Right-Axis Price Tags for Nearest BUY & SELL Zones + Live Spot
    const drawRightTag = (priceVal: number, bg: string, fg: string) => {
      const y = priceToY(priceVal);
      if (y < CHART_PAD.top || y > CHART_PAD.top + plotH) return;
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(CHART_PAD.left + plotW + 3, y - 9, 70, 18, 3);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.font = '700 10px Inter, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(priceVal.toFixed(2), CHART_PAD.left + plotW + 38, y);
    };

    const tagSellZone = xmOverlay ? xmOverlay.sellZone : nearestSellZone;
    const tagBuyZone = xmOverlay ? xmOverlay.buyZone : nearestBuyZone;
    if (tagSellZone) {
      drawRightTag(tagSellZone.priceHigh, '#DC2626', '#FFFFFF');
      drawRightTag(tagSellZone.priceLow, '#991B1B', '#FFFFFF');
    }
    if (tagBuyZone) {
      drawRightTag(tagBuyZone.priceHigh, '#2563EB', '#FFFFFF');
      drawRightTag(tagBuyZone.priceLow, '#1E40AF', '#FFFFFF');
    }
    drawRightTag(currentPrice, '#00E676', '#05070A');

    // 13. X-Axis MYT Timestamps
    const tickInterval = Math.max(1, Math.floor(n / 6));
    ctx.fillStyle = '#64748B';
    ctx.font = '10.5px Inter, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i < n; i += tickInterval) {
      const c = viewSlice.slice[i];
      const x = idxToX(i);
      ctx.fillText(formatMytAxisTime(c.time, timeframe), x, CHART_PAD.top + plotH + 8);
    }

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(CHART_PAD.left + plotW, CHART_PAD.top);
    ctx.lineTo(CHART_PAD.left + plotW, CHART_PAD.top + plotH);
    ctx.moveTo(CHART_PAD.left, CHART_PAD.top + plotH);
    ctx.lineTo(CHART_PAD.left + plotW, CHART_PAD.top + plotH);
    ctx.stroke();
  }, [
    chartViewMode,
    canvasSize,
    viewSlice,
    priceBounds,
    zones,
    nearestBuyZone,
    nearestSellZone,
    structures,
    breakouts,
    entryMarkers,
    currentPrice,
    showEma,
    showStructure,
    xmOverlay,
    drawZones,
    hoverInfo,
    timeframe,
  ]);

  // Non-passive native wheel listener so mouse scroll zooms/pans the chart without scrolling the page
  useEffect(() => {
    if (chartViewMode !== 'confluence') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const horizontalScroll = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
      if (horizontalScroll) {
        const rawDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const step = rawDelta > 0 ? -3 : 3;
        setRightOffset((prev) => {
          const minOffset = -Math.floor(visibleCount * 0.65);
          const maxOffset = Math.max(0, candles.length - Math.max(6, Math.floor(visibleCount * 0.35)));
          return Math.min(maxOffset, Math.max(minOffset, prev + step));
        });
      } else {
        const step = Math.max(2, Math.round(visibleCount * 0.12));
        const delta = e.deltaY > 0 ? step : -step;
        setVisibleCount((prev) => Math.min(140, Math.max(14, prev + delta)));
      }
    };
    canvas.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onNativeWheel);
  }, [chartViewMode, candles.length, visibleCount]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      const plotW = Math.max(50, canvasSize.width - CHART_PAD.left - CHART_PAD.right);
      const plotH = Math.max(50, canvasSize.height - CHART_PAD.top - CHART_PAD.bottom);

      if (dragRef.current.active) {
        if (dragRef.current.mode === 'yscale') {
          const dy = y - dragRef.current.startY;
          const factor = Math.exp(-dy * 0.008);
          setYScale(Math.max(0.35, Math.min(3.5, dragRef.current.startYScale * factor)));
        } else {
          const dx = x - dragRef.current.startX;
          const dy = y - dragRef.current.startY;
          const barsDelta = Math.round((dx / plotW) * visibleCount);
          const minOffset = -Math.floor(visibleCount * 0.65);
          const maxOffset = Math.max(0, candles.length - Math.max(6, Math.floor(visibleCount * 0.35)));
          setRightOffset(Math.min(maxOffset, Math.max(minOffset, dragRef.current.startOffset + barsDelta)));
          const priceSpan = Math.max(1, priceBounds.max - priceBounds.min);
          const priceDelta = (dy / plotH) * priceSpan;
          setYOffset(dragRef.current.startYOffset + priceDelta);
        }
        return;
      }

      if (x >= CHART_PAD.left + plotW) {
        setCursorStyle('ns-resize');
        setHoverInfo(null);
        return;
      }

      setCursorStyle('crosshair');

      if (
        x < CHART_PAD.left ||
        x > CHART_PAD.left + plotW ||
        y < CHART_PAD.top ||
        y > CHART_PAD.top + plotH ||
        viewSlice.slice.length === 0
      ) {
        setHoverInfo(null);
        return;
      }

      const ratioX = (x - CHART_PAD.left) / plotW;
      const rawIdx = Math.floor(ratioX * viewSlice.slotCount);
      const localIdx = Math.min(viewSlice.slice.length - 1, Math.max(0, rawIdx));
      const ratioY = (y - CHART_PAD.top) / plotH;
      const priceAtCursor = roundPrice(priceBounds.max - ratioY * (priceBounds.max - priceBounds.min));

      setHoverInfo({
        x,
        y,
        candle: viewSlice.slice[localIdx],
        priceAtCursor,
      });
    },
    [canvasSize, candles.length, priceBounds, viewSlice.slice, visibleCount]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const plotW = Math.max(50, canvasSize.width - CHART_PAD.left - CHART_PAD.right);
    const isPriceAxis = x >= CHART_PAD.left + plotW;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unsupported
    }
    dragRef.current = {
      active: true,
      mode: isPriceAxis ? 'yscale' : 'pan',
      startX: x,
      startY: y,
      startOffset: rightOffset,
      startYScale: yScale,
      startYOffset: yOffset,
    };
    setCursorStyle(isPriceAxis ? 'ns-resize' : 'grabbing');
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current.active = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    setCursorStyle('crosshair');
  };

  const handleDoubleClick = () => {
    setVisibleCount(56);
    setRightOffset(-8);
    setYScale(1);
    setYOffset(0);
  };

  const timeframes: ChartTimeframe[] = ['M5', 'M15', 'M30', 'H1', 'H4'];
  const tvIframeSrc = `https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(
    tvSymbol
  )}&interval=${TV_INTERVAL_MAP[timeframe]}&hidesidetoolbar=0&symboledit=1&saveimage=1&toolbarbg=06090d&theme=dark&style=1&timezone=Asia%2FKuala_Lumpur&withdateranges=1&hideideas=1&locale=en`;

  return (
    <div className="bg-[#0B0F14] border border-[#1B2430] rounded-xl overflow-hidden flex flex-col">
      {/* Chart Toolbar */}
      <div className="aurix-chart-tools px-3 sm:px-4 py-2.5 border-b border-[#1B2430] flex flex-wrap items-center justify-between gap-2 bg-[#080B0F]">
        <div className="flex flex-wrap items-center gap-2">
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

          <div className="h-4 w-px bg-[#1E293B] hidden sm:block" />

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
            <div className="h-4 w-px bg-[#1E293B] mx-0.5 hidden sm:block" />

            <button
              type="button"
              onClick={() => setVisibleCount((v) => Math.max(14, v - 10))}
              title="Zum Masuk"
              className="p-1.5 rounded-md bg-[#121821] text-slate-300 hover:bg-[#1B2430] hover:text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setVisibleCount((v) => Math.min(140, v + 10))}
              title="Zum Keluar"
              className="p-1.5 rounded-md bg-[#121821] text-slate-300 hover:bg-[#1B2430] hover:text-white cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setVisibleCount(56);
                setRightOffset(-8);
                setYScale(1);
                setYOffset(0);
              }}
              title="Set Semula Paparan"
              className="p-1.5 rounded-md bg-[#121821] text-slate-300 hover:bg-[#1B2430] hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono bg-[#00E676]/10 text-[#00E676] border border-[#00E676]/30">
            <span className="w-1.5 h-1.5 rounded-full bg-[#00E676]" />
            {tvSymbol} · {timeframe}
          </span>
        )}
      </div>

      {/* Legend Strip */}
      <div className="px-3 sm:px-4 py-1.5 border-b border-[#151D27] bg-[#070A0E] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        {chartViewMode === 'confluence' ? (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-600/70 border border-blue-400" />
                BUY (SnR / RBS)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-red-600/70 border border-red-400" />
                SELL (SnR / SBR)
              </span>
              <span className="inline-flex items-center gap-1 text-[#00E676] font-mono font-bold">
                ↑ RBO
              </span>
              <span className="inline-flex items-center gap-1 text-orange-400 font-mono font-bold">
                ↓ SBO
              </span>
              <span className="inline-flex items-center gap-1 text-slate-300 font-mono">
                CHoCH / BOS
              </span>
            </div>
            <span className="hidden sm:inline text-[10px] text-slate-500">{lang === 'en' ? 'Mouse wheel to zoom · Drag chart to pan · Drag right price axis to scale' : 'Skrol tetikus untuk zum · Seret carta untuk pan · Seret paksi harga tepi untuk skala'}</span>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between w-full gap-2">
            <span>{lang === 'en' ? 'TradingView Live Chart (MYT) synced with the confluence engine timeframe.' : 'Carta TradingView Live (MYT) disegerakkan dengan timeframe enjin konfluens.'}</span>
            <span className="text-[10px] text-[#00E676]">{lang === 'en' ? 'Switch to "SnR Zones" for H1 zones, SBO/RBO & CHoCH' : 'Tukar ke "SnR Zones" untuk zon H1, SBO/RBO & CHoCH'}</span>
          </div>
        )}
      </div>

      {/* Canvas or TradingView */}
      {chartViewMode === 'confluence' ? (
        <div ref={containerRef} className="relative w-full h-[360px] sm:h-[430px] lg:h-[480px] select-none">
          <canvas
            ref={canvasRef}
            onPointerMove={handlePointerMove}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onDoubleClick={handleDoubleClick}
            onPointerLeave={() => {
              if (!dragRef.current.active) {
                setHoverInfo(null);
                setCursorStyle('crosshair');
              }
            }}
            style={{ cursor: cursorStyle }}
            className="w-full h-full block touch-none"
          />

          {xmOverlay && (
            <div className="pointer-events-none absolute bottom-7 left-1/2 -translate-x-1/2 max-w-[calc(100%-1.5rem)] bg-[#080B0F]/90 border border-[#243142] rounded-full px-3 py-1 text-[10.5px] font-mono text-slate-300 flex items-center gap-2 shadow-lg whitespace-nowrap overflow-hidden">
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

          {hoverInfo && (
            <div className="pointer-events-none absolute top-2.5 left-3 bg-[#0B0F14]/95 border border-[#243142] rounded-lg px-3 py-2 text-[11px] shadow-xl backdrop-blur-sm">
              <div className="text-slate-400 font-mono mb-1">{formatMytShort(hoverInfo.candle.time)} MYT</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono">
                <div>
                  <span className="text-slate-500 mr-1">O</span>
                  <span className="text-white">{hoverInfo.candle.open.toFixed(2)}</span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1">H</span>
                  <span className="text-[#00E676]">{hoverInfo.candle.high.toFixed(2)}</span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1">L</span>
                  <span className="text-rose-400">{hoverInfo.candle.low.toFixed(2)}</span>
                </div>
                <div>
                  <span className="text-slate-500 mr-1">C</span>
                  <span className="text-white font-semibold">{hoverInfo.candle.close.toFixed(2)}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="w-full h-[380px] sm:h-[440px] lg:h-[490px] bg-[#06090D]">
          <iframe
            title="TradingView Live XAU/USD"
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
          · {formatMytFull(updatedAtMs).split(', ')[1]}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// MAIN APPLICATION COMPONENT
// ============================================================================

export default function App() {
  const sessionControls = React.useContext(SessionControls);
  const postPush = React.useContext(PushApiContext);
  const [mode, setMode] = useState<FeedMode>('live_binance');
  const [asset, setAssetState] = useState<AssetId>(() =>
    safeStorageGet('aurix_asset', 'XAUUSD') === 'NAS100' ? 'NAS100' : 'XAUUSD'
  );
  const setAsset = useCallback((next: AssetId) => {
    setAssetState(next);
    safeStorageSet('aurix_asset', next);
  }, []);
  const live = useLiveBook(mode === 'live_binance', asset);
  if (mode === 'live_binance' && !live.book) {
    const en = safeStorageGet('xau_cd_lang', 'bm') === 'en';
    return (
      <main className="min-h-dvh grid place-items-center bg-[#05070A] px-5 text-slate-100">
        <section className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-800 bg-[#0B0F14] p-6">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-black tracking-widest">AURIX</h1>
            <div className="inline-flex p-0.5 rounded-lg bg-[#05070A] border border-[#1E293B]">
              {(['XAUUSD', 'NAS100'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setAsset(id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                    asset === id ? 'bg-[#00E676] text-[#05070A]' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {id === 'XAUUSD' ? 'XAU/USD' : 'NAS100'}
                </button>
              ))}
            </div>
          </div>
          <p role="status" className="text-sm text-slate-300">{live.failed
            ? (en ? `${asset === 'NAS100' ? 'NAS100' : 'XAU/USD'} live signals are unavailable. Reconnecting automatically.` : `Isyarat langsung ${asset === 'NAS100' ? 'NAS100' : 'XAU/USD'} belum tersedia. Sambungan akan dicuba semula.`)
            : (en ? `Syncing ${asset === 'NAS100' ? 'NAS100 (NQ=F)' : 'XAU/USD'} signals and history…` : `Menyegerakkan isyarat ${asset === 'NAS100' ? 'NAS100 (NQ=F)' : 'XAU/USD'} dan rekod…`)}</p>
          {live.failed && <div className="flex flex-wrap gap-3">
            <button className="rounded-lg bg-emerald-400 px-4 py-3 font-semibold text-black" onClick={live.refresh}>{en ? 'Retry' : 'Cuba lagi'}</button>
            {asset === 'NAS100' && <button className="rounded-lg border border-slate-700 px-3 py-3 text-slate-200" onClick={() => setAsset('XAUUSD')}>XAU/USD</button>}
            <button className="px-3 py-3 text-amber-300" onClick={() => setMode('demo')}>{en ? 'Open demo' : 'Buka demo'}</button>
          </div>}
          {sessionControls}
        </section>
      </main>
    );
  }
  return <Dashboard key={`${mode}-${asset}`} live={mode === 'demo' ? null : live}
    feedMode={mode} setFeedMode={setMode} asset={asset} setAsset={setAsset} />;
}

type Detail = SignalRecord | (Omit<SignalRecord, 'outcome'|'pips'> & {outcome:'Open', pips:0});

function Dashboard({live, feedMode, setFeedMode, asset, setAsset}: {
  live: ReturnType<typeof useLiveBook> | null;
  feedMode: FeedMode;
  setFeedMode: (mode:FeedMode) => void;
  asset: AssetId;
  setAsset: (asset: AssetId) => void;
}) {
  const demoFeedRef = useRef<IPriceFeedProvider | null>(null);
  if (!live && !demoFeedRef.current) demoFeedRef.current = new DemoXauPriceFeed(20261210);
  const sessionControls = React.useContext(SessionControls);
  const postPush = React.useContext(PushApiContext);
  const book = live?.book;
  const active = book?.feed.active;
  const feedLoading = live?.loading ?? false;
  const [quote, setSnapshot] = useState<FeedSnapshot>(() => book?.feed.snapshot ?? demoFeedRef.current!.getSnapshot());
  const snapshot = book && quote.candlesByTf !== book.feed.snapshot.candlesByTf ? book.feed.snapshot : quote;
  const [demoConfig, setConfig] = useState<EngineConfig>(() => ({
    ...THIRD_EYE_M5_CONFIG,
    brokerOffsetUsd: Number(safeStorageGet('xau_cd_broker_offset', '0')) || 0,
  }));
  const config = live ? (asset === 'NAS100' ? NAS100_CONFIG : THIRD_EYE_M5_CONFIG) : demoConfig;
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('M5');
  const [selectedMtfDetail, setSelectedMtfDetail] = useState<TrendTimeframe | null>(null);
  const [chartViewMode, setChartViewMode] = useState<ChartViewMode>('confluence');
  const [isAutoLive, setIsAutoLive] = useState<boolean>(true);
  const [showEma, setShowEma] = useState<boolean>(true);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showAlerts, setShowAlerts] = useState<boolean>(false);
  const [soundAlertsEnabled, setSoundAlertsEnabled] = useState<boolean>(
    () => safeStorageGet('xau_cd_alert_sound', '1') !== '0'
  );
  const [browserNotifEnabled, setBrowserNotifEnabled] = useState<boolean>(() => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      return safeStorageGet('xau_cd_push_enabled', '1') !== '0';
    }
    return false;
  });
  const [browserNotifNote, setBrowserNotifNote] = useState<string | null>(null);
  const [vapidPublicKey, setVapidPublicKey] = useState<string>(
    () =>
      safeStorageGet('xau_cd_vapid_pub', '') ||
      'BHead8rsh7z5lR0e2y8tl31n9ws6L8gRdnEydYRSnq68A-P7eOcioCG9EGx_IMZmuKaZS7O9yxKs4PpONfs3Ukk'
  );
  const [pushSubJson, setPushSubJson] = useState<string>(() =>
    safeStorageGet('xau_cd_push_sub', '')
  );
  const [pushSubStatus, setPushSubStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [pushSubscribing, setPushSubscribing] = useState<boolean>(false);
  const [alertPriceInput, setAlertPriceInput] = useState<string>('');
  const [alertCondition, setAlertCondition] = useState<'above' | 'below'>('above');
  const [priceAlerts, setPriceAlerts] = useState<PriceAlertRule[]>(() => {
    try {
      const raw = safeStorageGet('xau_cd_price_alerts', '[]');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [alertLog, setAlertLog] = useState<AlertLogItem[]>([]);
  const prevSignalStatusRef = useRef<string>('');
  const [lang, setLang] = useState<UiLang>(() =>
    safeStorageGet('xau_cd_lang', 'bm') === 'en' ? 'en' : 'bm'
  );
  const [activeTab, setActiveTab] = useState<MainTab>('live');
  const [activeTopTab, setActiveTopTab] = useState<TopTabId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [showScrollTop, setShowScrollTop] = useState<boolean>(false);
  const [monthlyGoalUsd, setMonthlyGoalUsd] = useState<number>(() => {
    const v = Number(safeStorageGet('xau_cd_monthly_goal', '3000'));
    return Number.isFinite(v) && v > 0 ? v : 3000;
  });

  useEffect(() => {
    const onScroll = () => {
      setShowScrollTop(window.scrollY > 200);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const scrollToTopSmooth = useCallback(() => {
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  }, []);

  const handleSelectSidebarTab = useCallback(
    (id: MainTab) => {
      if (id === 'performance') setDirectionFilter('Semua');
      setActiveTab(id);
      const meta = SIDEBAR_NAV_ITEMS.find((x) => x.id === id);
      if (meta) setActiveTopTab(meta.topGroup);
      setMobileMenuOpen(false);
      scrollToTopSmooth();
    },
    [scrollToTopSmooth]
  );

  const handleSelectTopTab = useCallback(
    (top: TopTabId) => {
      setActiveTopTab(top);
      setActiveTab(top === 'dashboard' ? 'live' : 'history');
      scrollToTopSmooth();
    },
    [scrollToTopSmooth]
  );
  const [selectedNewsId, setSelectedNewsId] = useState<string>('n1');
  const [showInstallModal, setShowInstallModal] = useState<boolean>(false);
  const [selectedSignal, setSelectedSignal] = useState<Detail | null>(null);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<{
    prompt: () => Promise<void>;
  } | null>(null);

  // Personal P&L Calendar State (saved locally per device)
  const [pnlEntries, setPnlEntries] = useState<Record<string, PersonalPnlEntry>>(() => {
    try {
      const raw = safeStorageGet('xau_cd_personal_pnl', '{}');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [pnlCalYear, setPnlCalYear] = useState<number>(() => toMytDate(Date.now()).getUTCFullYear());
  const [pnlCalMonth, setPnlCalMonth] = useState<number>(() => toMytDate(Date.now()).getUTCMonth());
  const [selectedPnlDate, setSelectedPnlDate] = useState<string>(() => {
    const d = toMytDate(Date.now());
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  });
  const [pnlUsdInput, setPnlUsdInput] = useState<string>('');
  const [pnlPipsInput, setPnlPipsInput] = useState<string>('');
  const [pnlTradesInput, setPnlTradesInput] = useState<string>('1');
  const [pnlNoteInput, setPnlNoteInput] = useState<string>('');
  const [pipCalcSide, setPipCalcSide] = useState<'BUY' | 'SELL'>('SELL');
  const [pipCalcLot, setPipCalcLot] = useState<string>('0.03');
  const [pipCalcEntry, setPipCalcEntry] = useState<string>('');
  const [pipCalcExit, setPipCalcExit] = useState<string>('');
  const [lotAccountMode, setLotAccountMode] = useState<'standard' | 'cent'>(() =>
    safeStorageGet('aurix_lot_acct_mode', 'standard') === 'cent' ? 'cent' : 'standard'
  );
  const [lotCapitalInput, setLotCapitalInput] = useState<string>(() =>
    safeStorageGet('aurix_lot_acct_mode', 'standard') === 'cent' ? '2400' : '1000'
  );
  const [lotRiskTier, setLotRiskTier] = useState<RiskTierId>('medium');
  const [lotSlPips, setLotSlPips] = useState<number>(40);
  const [periodFilter, setPeriodFilter] = useState<HistoryPeriodFilter>('Semua');
  const [directionFilter, setDirectionFilter] = useState<'Semua' | SignalDirection>('Semua');

  const handleLangChange = useCallback((next: UiLang) => {
    setLang(next);
    safeStorageSet('xau_cd_lang', next);
  }, []);

  const t = UI_COPY[lang];
  const [demoHistory, setDemoHistory] = useState<SignalRecord[]>(() => live ? [] : createInitialDemoSignals());
  const signalHistory = book?.history ?? demoHistory;
  useEffect(() => {
    if (selectedSignal?.outcome === 'Open' && live && active?.id !== selectedSignal.id) {
      setSelectedSignal(signalHistory.find(row => row.id === selectedSignal.id) ?? null);
    }
  }, [active, signalHistory, selectedSignal, live]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Local Password Lock State
  const [passHash, setPassHash] = useState<string>(() => safeStorageGet('xau_cd_passhash', ''));
  const [isLocked, setIsLocked] = useState<boolean>(() => Boolean(safeStorageGet('xau_cd_passhash', '')));
  const [unlockInput, setUnlockInput] = useState<string>('');
  const [unlockError, setUnlockError] = useState<boolean>(false);
  const [newPassInput, setNewPassInput] = useState<string>('');
  const [confirmPassInput, setConfirmPassInput] = useState<string>('');

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    const version = import.meta.env.VITE_APP_VERSION?.trim();
    if (!version) return;
    const previous = safeStorageGet('aurix_seen_version', '');
    if (previous && previous !== version) {
      showToast(`Aurix dikemas kini · ${version.slice(0, 7)}`);
    }
    safeStorageSet('aurix_seen_version', version);
  }, [showToast]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type === 'AURIX_APP_UPDATED') {
        showToast(lang === 'en' ? 'Aurix update available · refresh the app' : 'Kemas kini Aurix tersedia · muat semula app');
      }
    };
    navigator.serviceWorker.addEventListener('message', onWorkerMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onWorkerMessage);
  }, [lang, showToast]);

  const dispatchAlert = useCallback(
    (kind: 'BUY' | 'SELL' | 'PRICE' | 'TEST', title: string, body: string) => {
      const entry: AlertLogItem = {
        id: `ALT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        kind,
        title,
        body,
        timestampMs: Date.now(),
      };
      setAlertLog((prev) => [entry, ...prev].slice(0, 20));
      setToastMsg(`${title} · ${body}`);
      if (soundAlertsEnabled) {
        playAlertChime(kind);
      }
      if (browserNotifEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const showViaSw = async () => {
          try {
            if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
              const reg = await navigator.serviceWorker.getRegistration();
              if (reg && typeof reg.showNotification === 'function') {
                await reg.showNotification(title, {
                  body,
                  icon: './icon-192.png',
                  badge: './icon-192.png',
                  tag: `xau-${kind.toLowerCase()}`,
                });
                return;
              }
            }
            new Notification(title, { body, icon: './icon-192.png' });
          } catch {
            try {
              new Notification(title, { body });
            } catch {
              // Ignore browser notification errors in restricted contexts
            }
          }
        };
        void showViaSw();
      }
    },
    [soundAlertsEnabled, browserNotifEnabled]
  );


  const handleToggleSoundAlerts = useCallback(() => {
    setSoundAlertsEnabled((prev) => {
      const next = !prev;
      safeStorageSet('xau_cd_alert_sound', next ? '1' : '0');
      if (next) playAlertChime('TEST');
      return next;
    });
  }, []);

  const handleToggleBrowserNotif = useCallback(async () => {
    if (browserNotifEnabled) {
      setBrowserNotifEnabled(false);
      safeStorageSet('xau_cd_push_enabled', '0');
      setBrowserNotifNote(null);
      return;
    }
    try {
      if (typeof Notification === 'undefined') {
        setBrowserNotifNote(
          lang === 'en'
            ? 'Browser push is unavailable here — Sound & In-App Alerts remain active.'
            : 'Notifikasi pelayar tidak disokong di sini — Amaran Bunyi & Dalam Aplikasi kekal aktif.'
        );
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        setBrowserNotifEnabled(true);
        safeStorageSet('xau_cd_push_enabled', '1');
        setBrowserNotifNote(null);
        showToast(lang === 'en' ? 'App Push Notifications enabled' : 'Notifikasi Push Aplikasi diaktifkan');
      } else {
        setBrowserNotifEnabled(false);
        setBrowserNotifNote(
          lang === 'en'
            ? 'Browser blocked push permission — Sound & In-App Alerts are still active.'
            : 'Pelayar menyekat kebenaran notifikasi — Amaran Bunyi & Dalam Aplikasi masih aktif.'
        );
      }
    } catch {
      setBrowserNotifEnabled(false);
      setBrowserNotifNote(
        lang === 'en'
          ? 'Browser push blocked in this environment — Sound & In-App Alerts work automatically.'
          : 'Notifikasi pelayar disekat dalam persekitaran ini — Amaran Bunyi & Dalam Aplikasi tetap berfungsi.'
      );
    }
  }, [browserNotifEnabled, lang, showToast]);

  const syncAlertsToServer = useCallback(
    (nextAlerts: PriceAlertRule[]) => {
      if (!postPush || !pushSubJson) return;
      try {
        const sub = JSON.parse(pushSubJson);
        void postPush('/push/alerts', {
          subscription: sub,
          priceAlerts: nextAlerts.map((r) => ({
            id: r.id,
            asset: r.asset || 'XAUUSD',
            condition: r.condition,
            targetPrice: r.targetPrice,
            triggered: r.triggered,
          })),
        }).catch(() => {});
      } catch {
        // ignore invalid stored subscription
      }
    },
    [postPush, pushSubJson]
  );

  const handleAddPriceAlert = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const target = Number(alertPriceInput);
      if (!Number.isFinite(target) || target <= 0) return;
      const assetLabel = asset === 'NAS100' ? 'NAS100' : 'XAU/USD';
      const rule: PriceAlertRule = {
        id: `PA-${Date.now()}`,
        asset,
        targetPrice: roundPrice(target),
        condition: alertCondition,
        note: `${assetLabel} ${alertCondition === 'above' ? '≥' : '≤'} ${target.toFixed(2)}`,
        triggered: false,
        createdAtMs: Date.now(),
      };
      setPriceAlerts((prev) => {
        const next = [rule, ...prev].slice(0, 15);
        safeStorageSet('xau_cd_price_alerts', JSON.stringify(next));
        syncAlertsToServer(next);
        return next;
      });
      setAlertPriceInput('');
      showToast(
        lang === 'en'
          ? `24/7 Price alert set: ${rule.note}`
          : `Amaran harga 24/7 ditetapkan: ${rule.note}`
      );
    },
    [alertPriceInput, alertCondition, asset, lang, showToast, syncAlertsToServer]
  );

  const handleDeletePriceAlert = useCallback(
    (id: string) => {
      setPriceAlerts((prev) => {
        const next = prev.filter((r) => r.id !== id);
        safeStorageSet('xau_cd_price_alerts', JSON.stringify(next));
        syncAlertsToServer(next);
        return next;
      });
    },
    [syncAlertsToServer]
  );

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as unknown as { prompt: () => Promise<void> });
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  const handleSelectPnlDate = useCallback(
    (dateKey: string) => {
      setSelectedPnlDate(dateKey);
      const existing = pnlEntries[dateKey];
      if (existing) {
        setPnlUsdInput(String(existing.pnlUsd));
        setPnlPipsInput(String(existing.pips));
        setPnlTradesInput(String(existing.trades));
        setPnlNoteInput(existing.note);
      } else {
        setPnlUsdInput('');
        setPnlPipsInput('');
        setPnlTradesInput('1');
        setPnlNoteInput('');
      }
    },
    [pnlEntries]
  );

  const handleSavePnlEntry = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const usd = Number(pnlUsdInput);
      const pips = Number(pnlPipsInput || '0');
      const trades = Math.max(1, Math.round(Number(pnlTradesInput || '1')));
      if (!Number.isFinite(usd)) return;
      const entry: PersonalPnlEntry = {
        dateKey: selectedPnlDate,
        pnlUsd: roundPrice(usd),
        pips: Number.isFinite(pips) ? Math.round(pips * 10) / 10 : 0,
        trades,
        note: pnlNoteInput.trim(),
        importedIds: pnlEntries[selectedPnlDate]?.importedIds,
        items: pnlEntries[selectedPnlDate]?.items,
      };
      setPnlEntries((prev) => {
        const next = { ...prev, [selectedPnlDate]: entry };
        safeStorageSet('xau_cd_personal_pnl', JSON.stringify(next));
        return next;
      });
      showToast(
        lang === 'en'
          ? `Saved P&L for ${selectedPnlDate}: ${usd >= 0 ? '+' : ''}$${usd.toFixed(2)}`
          : `Rekod P&L disimpan (${selectedPnlDate}): ${usd >= 0 ? '+' : ''}$${usd.toFixed(2)}`
      );
    },
    [pnlUsdInput, pnlPipsInput, pnlTradesInput, pnlNoteInput, selectedPnlDate, lang, showToast, pnlEntries]
  );

  const handleAppendPnlTrade = useCallback(
    (trade: Omit<PersonalPnlTradeItem, 'id' | 'timeMyt'>) => {
      const myt = toMytDate(Date.now());
      const timeMyt = `${String(myt.getUTCHours()).padStart(2, '0')}:${String(myt.getUTCMinutes()).padStart(2, '0')} MYT`;
      const newItem: PersonalPnlTradeItem = {
        ...trade,
        id: `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timeMyt,
      };
      setPnlEntries((prev) => {
        const existing = prev[selectedPnlDate];
        const prevItems = existing?.items ?? [];
        const items = [...prevItems, newItem];
        const nextUsd = roundPrice((existing?.pnlUsd ?? 0) + newItem.pnlUsd);
        const nextPips = Math.round(((existing?.pips ?? 0) + newItem.pips) * 10) / 10;
        const nextTrades = (existing?.trades ?? 0) + 1;
        const tradeSummary = `${newItem.side} ${newItem.lot} (${newItem.entry.toFixed(2)}→${newItem.exit.toFixed(2)})`;
        const nextNote = existing?.note ? `${existing.note} | ${tradeSummary}` : tradeSummary;
        const updated: PersonalPnlEntry = {
          dateKey: selectedPnlDate,
          pnlUsd: nextUsd,
          pips: nextPips,
          trades: nextTrades,
          note: nextNote,
          importedIds: existing?.importedIds,
          items,
        };
        const next = { ...prev, [selectedPnlDate]: updated };
        safeStorageSet('xau_cd_personal_pnl', JSON.stringify(next));
        setPnlUsdInput(nextUsd.toFixed(2));
        setPnlPipsInput(nextPips.toFixed(1));
        setPnlTradesInput(String(nextTrades));
        setPnlNoteInput(nextNote);
        return next;
      });
      showToast(
        lang === 'en'
          ? `Trade saved to ${selectedPnlDate} (${newItem.pnlUsd >= 0 ? '+' : '-'}$${Math.abs(newItem.pnlUsd).toFixed(2)})`
          : `Trade ditambah ke ${selectedPnlDate} (${newItem.isCent && newItem.pnlCent !== undefined ? `${newItem.pnlCent >= 0 ? '+' : ''}${newItem.pnlCent.toFixed(2)} sen` : `${newItem.pnlUsd >= 0 ? '+' : '-'}$${Math.abs(newItem.pnlUsd).toFixed(2)}`})`
      );
    },
    [selectedPnlDate, lang, showToast]
  );

  const handleRemovePnlTradeItem = useCallback(
    (dateKey: string, itemId: string) => {
      setPnlEntries((prev) => {
        const existing = prev[dateKey];
        if (!existing?.items) return prev;
        const target = existing.items.find((x) => x.id === itemId);
        if (!target) return prev;
        const remaining = existing.items.filter((x) => x.id !== itemId);
        const nextTrades = Math.max(0, existing.trades - 1);
        if (remaining.length === 0 && nextTrades === 0) {
          const next = { ...prev };
          delete next[dateKey];
          safeStorageSet('xau_cd_personal_pnl', JSON.stringify(next));
          setPnlUsdInput('');
          setPnlPipsInput('');
          setPnlTradesInput('1');
          setPnlNoteInput('');
          return next;
        }
        const nextUsd = roundPrice(existing.pnlUsd - target.pnlUsd);
        const nextPips = Math.round((existing.pips - target.pips) * 10) / 10;
        const updated: PersonalPnlEntry = {
          ...existing,
          pnlUsd: nextUsd,
          pips: nextPips,
          trades: Math.max(remaining.length, nextTrades),
          items: remaining,
        };
        const next = { ...prev, [dateKey]: updated };
        safeStorageSet('xau_cd_personal_pnl', JSON.stringify(next));
        setPnlUsdInput(nextUsd.toFixed(2));
        setPnlPipsInput(nextPips.toFixed(1));
        setPnlTradesInput(String(updated.trades));
        return next;
      });
    },
    []
  );

  const handleDeletePnlEntry = useCallback(
    (dateKey: string) => {
      setPnlEntries((prev) => {
        const next = { ...prev };
        delete next[dateKey];
        safeStorageSet('xau_cd_personal_pnl', JSON.stringify(next));
        return next;
      });
      setPnlUsdInput('');
      setPnlPipsInput('');
      setPnlTradesInput('1');
      setPnlNoteInput('');
    },
    []
  );

  const handleImportSignalsToPnl = useCallback(() => {
    const next: Record<string, PersonalPnlEntry> = { ...pnlEntries };
    for (const s of signalHistory) {
      const d = toMytDate(s.closedAtMs ?? s.timestampMs);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      const cur = next[key] ?? { dateKey: key, pnlUsd: 0, pips: 0, trades: 0, note: 'Imported from Signal History' };
      if (cur.importedIds?.includes(s.id)) continue;
      const usdDelta = roundPrice(s.pips * 1.0); // 0.10 lot = $1/pip
      next[key] = {
        ...cur,
        pnlUsd: roundPrice(cur.pnlUsd + usdDelta),
        pips: Math.round((cur.pips + s.pips) * 10) / 10,
        trades: cur.trades + 1,
        importedIds: [...(cur.importedIds ?? []), s.id],
      };
    }
    setPnlEntries(next);
    safeStorageSet('xau_cd_personal_pnl', JSON.stringify(next));
    showToast(
      lang === 'en'
        ? 'Imported signal records into Personal P&L Calendar (0.10 lot basis).'
        : 'Rekod isyarat diimport ke Kalendar P&L (anggaran 0.10 lot).'
    );
  }, [pnlEntries, signalHistory, lang, showToast]);

  const pnlMonthStats = useMemo(() => {
    const prefix = `${pnlCalYear}-${String(pnlCalMonth + 1).padStart(2, '0')}-`;
    let netUsd = 0;
    let netPips = 0;
    let winDays = 0;
    let lossDays = 0;
    let totalTrades = 0;
    for (const entry of Object.values(pnlEntries)) {
      if (!entry.dateKey.startsWith(prefix)) continue;
      netUsd += entry.pnlUsd;
      netPips += entry.pips;
      totalTrades += entry.trades;
      if (entry.pnlUsd > 0) winDays += 1;
      else if (entry.pnlUsd < 0) lossDays += 1;
    }
    return {
      netUsd: roundPrice(netUsd),
      netPips: Math.round(netPips * 10) / 10,
      winDays,
      lossDays,
      totalTrades,
    };
  }, [pnlEntries, pnlCalYear, pnlCalMonth]);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3400);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const refreshLiveBinance = live?.refresh;
  const publishedSnapshot = book?.feed.snapshot;
  useEffect(() => {
    if (!publishedSnapshot) return;
    setSnapshot(publishedSnapshot);
    if (asset !== 'XAUUSD') return;
    let cancelled = false;
    // A local quote may update the price display only. Closed candles, setup,
    // entry, trade levels and the published ledger all come from the Worker.
    const tick = async () => {
      if (document.hidden) return;
      const price = await fetchLiveBinanceTick(publishedSnapshot.basisOffsetUsd);
      if (cancelled || price === null) return;
      setSnapshot(prev => ({...prev, lastPrice:price, bid:roundPrice(price - 0.15),
        ask:roundPrice(price + 0.15), updatedAtMs:Date.now()}));
    };
    void tick();
    const timer = setInterval(tick, 3000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [publishedSnapshot, asset]);

  useEffect(() => {
    if (live || !isAutoLive) return;
    const timer = setInterval(() => setSnapshot(demoFeedRef.current!.stepTick()), 1500);
    return () => clearInterval(timer);
  }, [isAutoLive, live]);

  // Run Signal Engine
  const mtfTrends = useMemo(() => computeMTFTrends(snapshot.candlesByTf), [snapshot.candlesByTf]);
  const h1Zones = useMemo(
    () => resolveZones(snapshot.candlesByTf, snapshot.lastPrice, config),
    [snapshot.candlesByTf, snapshot.lastPrice, config]
  );

  const activeTfCandles = snapshot.candlesByTf[timeframe];
  const chartStructures = useMemo(() => detectMarketStructure(activeTfCandles), [activeTfCandles]);
  const chartBreakouts = useMemo(() => detectBreakoutMarkers(activeTfCandles), [activeTfCandles]);
  const m15Structures = useMemo(
    () => resolveStructures(snapshot.candlesByTf, config),
    [snapshot.candlesByTf, config]
  );

  const aiState = useMemo(() => {
    if (book?.feed.ai) return book.feed.ai;
    const baseAi = evaluateM15Confluence(
      snapshot.candlesByTf,
      h1Zones,
      m15Structures,
      mtfTrends,
      config,
      snapshot.updatedAtMs
    );
    if (!usesXauMaster(config)) return baseAi;
    const closedM15 = snapshot.candlesByTf.M15.filter((c) => c.time + TF_DURATION_MS.M15 <= snapshot.updatedAtMs);
    const closedH1 = snapshot.candlesByTf.H1.filter((c) => c.time + TF_DURATION_MS.H1 <= snapshot.updatedAtMs);
    const lastClosedM15 = closedM15[closedM15.length - 1];
    if (!lastClosedM15) return baseAi;
    return applyXauMasterDecision(baseAi, evaluateXauMaster(closedM15, closedH1), lastClosedM15.time);
  }, [book, snapshot.candlesByTf, h1Zones, m15Structures, mtfTrends, config, snapshot.updatedAtMs]);

  const tradeLevels = useMemo(
    () => active?.levels ?? computeTradeLevels(aiState, snapshot.lastPrice, config),
    [active, aiState, snapshot.lastPrice, config]
  );

  const m5Sniper = useMemo(() => {
    if (asset !== 'XAUUSD') return null;
    if (book?.m5Sniper) return book.m5Sniper;
    const closedM5 = snapshot.candlesByTf.M5.filter((c) => c.time + TF_DURATION_MS.M5 <= snapshot.updatedAtMs);
    const closedH1 = snapshot.candlesByTf.H1.filter((c) => c.time + TF_DURATION_MS.H1 <= snapshot.updatedAtMs);
    return evaluateM5AreaSignal(closedM5, closedH1);
  }, [asset, book?.m5Sniper, snapshot.candlesByTf.M5, snapshot.candlesByTf.H1, snapshot.updatedAtMs]);

  const dolPro = useMemo(() => {
    if (asset !== 'XAUUSD') return null;
    if (book?.dolPro) return book.dolPro;
    const closedM5 = snapshot.candlesByTf.M5.filter((c) => c.time + TF_DURATION_MS.M5 <= snapshot.updatedAtMs);
    const closedH1 = snapshot.candlesByTf.H1.filter((c) => c.time + TF_DURATION_MS.H1 <= snapshot.updatedAtMs);
    const closedH4 = snapshot.candlesByTf.H4.filter((c) => c.time + TF_DURATION_MS.H4 <= snapshot.updatedAtMs);
    return evaluateDolPro({ M5: closedM5, H1: closedH1, H4: closedH4 });
  }, [asset, book?.dolPro, snapshot.candlesByTf.M5, snapshot.candlesByTf.H1, snapshot.candlesByTf.H4, snapshot.updatedAtMs]);

  const orderflowInfo = useMemo(() => {
    const tfMs = TF_DURATION_MS[timeframe];
    const closed = activeTfCandles.filter((c) => c.time + tfMs <= snapshot.updatedAtMs);
    const tol = asset === 'NAS100' ? 15 : 1.5;
    return summarizeOrderflowConfluence(activeTfCandles, closed, timeframe, snapshot.lastPrice, tol);
  }, [activeTfCandles, timeframe, snapshot.updatedAtMs, snapshot.lastPrice, asset]);

  const killzoneInfo = useMemo(() => getKillzoneStatus(snapshot.updatedAtMs), [snapshot.updatedAtMs]);

  const entryMarkers = useMemo<ChartEntryMarker[]>(() => {
    const markers: ChartEntryMarker[] = signalHistory.slice(0, 6).map((s) => ({
      id: s.id,
      time: s.timestampMs,
      price: s.entryPrice,
      direction: s.direction,
      label: `${s.direction} ENTRY`,
      score: s.confluenceScore,
    }));

    if (aiState.status !== 'WAIT') {
      const alreadyHas = markers.some((m) => Math.abs(m.time - aiState.m15CloseTime) < 15 * 60 * 1000);
      if (!alreadyHas) {
        markers.unshift({
          id: 'LIVE-ENTRY',
          time: aiState.m15CloseTime,
          price: aiState.m15ClosePrice,
          direction: aiState.status,
          label: `${aiState.status} ENTRY`,
          score: aiState.confluenceScore,
        });
      }
    }
    return markers;
  }, [signalHistory, aiState]);

  const handleStepM15Close = useCallback(() => {
    if (feedMode === 'live_binance') {
      refreshLiveBinance?.();
      return;
    }
    if (!demoFeedRef.current) return;
    const nextSnap = demoFeedRef.current.stepM15CandleClose();
    setSnapshot(nextSnap);

    const nextMtf = computeMTFTrends(nextSnap.candlesByTf);
    const nextZones = resolveZones(nextSnap.candlesByTf, nextSnap.lastPrice, config);
    const nextM15Struct = resolveStructures(nextSnap.candlesByTf, config);
    const baseNextAi = evaluateM15Confluence(
      nextSnap.candlesByTf,
      nextZones,
      nextM15Struct,
      nextMtf,
      config,
      nextSnap.updatedAtMs
    );
    const lastNextM15 = nextSnap.candlesByTf.M15[nextSnap.candlesByTf.M15.length - 1];
    const nextAi =
      usesXauMaster(config) && lastNextM15
        ? applyXauMasterDecision(
            baseNextAi,
            evaluateXauMaster(nextSnap.candlesByTf.M15, nextSnap.candlesByTf.H1),
            lastNextM15.time
          )
        : baseNextAi;

    if (nextAi.status !== 'WAIT') {
      const kz = getKillzoneStatus(nextSnap.updatedAtMs).activeWindow;
      const outcomes: Array<{ outcome: SignalOutcome; pips: number }> = [
        { outcome: 'TP1 Hit', pips: config.tp1Pips },
        { outcome: 'TP2 Hit', pips: config.tp2Pips },
        { outcome: 'TP3 Hit', pips: config.tp3Pips },
        { outcome: 'Breakeven', pips: 0 },
        { outcome: 'Stop Loss', pips: -config.slPips },
      ];
      const idx = nextAi.confluenceScore >= 80 ? 1 : nextAi.confluenceScore >= 70 ? 0 : 3;
      const picked = outcomes[idx];
      const latestStruct = nextM15Struct[nextM15Struct.length - 1];

      const newRec: SignalRecord = {
        id: `SIG-DEMO-${String(signalHistory.length + 1).padStart(3, '0')}`,
        direction: nextAi.status,
        timestampMs: nextSnap.updatedAtMs,
        entryPrice: nextSnap.lastPrice,
        zoneLabel: nextAi.nearestZone?.type ?? (nextAi.status === 'BUY' ? 'RBS' : 'SBR'),
        structureLabel: latestStruct?.type ?? 'BOS',
        confluenceScore: nextAi.confluenceScore,
        outcome: picked.outcome,
        pips: picked.pips,
        session: kz ? (kz.name as SignalRecord['session']) : 'Off-Session',
      };
      setDemoHistory((prev) => [newRec, ...prev]);
      showToast(`Isyarat ${nextAi.status} dijana pada tutup lilin M15 (${nextSnap.lastPrice.toFixed(2)})`);
    } else {
      showToast(`Lilin M15 ditutup @ ${nextSnap.lastPrice.toFixed(2)} — Status: WAIT (Skor ${nextAi.confluenceScore})`);
    }
  }, [feedMode, refreshLiveBinance, config, signalHistory.length, showToast]);

  const handleResetDefaults = useCallback(() => {
    if (feedMode !== 'demo') return;
    setConfig(THIRD_EYE_M5_CONFIG);
    safeStorageSet('xau_cd_broker_offset', '0');
    if (demoFeedRef.current) {
      setSnapshot(demoFeedRef.current.reset());
    }
    setDemoHistory(createInitialDemoSignals());
    showToast('Tetapan lalai telah ditetapkan semula');
  }, [feedMode, showToast]);

  const handleSetPassword = () => {
    if (newPassInput.length < 4) {
      showToast('Kata laluan mestilah sekurang-kurangnya 4 aksara.');
      return;
    }
    if (newPassInput !== confirmPassInput) {
      showToast('Pengesahan kata laluan tidak sepadan.');
      return;
    }
    const hashed = hashPassword(newPassInput);
    setPassHash(hashed);
    safeStorageSet('xau_cd_passhash', hashed);
    setNewPassInput('');
    setConfirmPassInput('');
    showToast('Kata laluan akses disimpan! Gunakan ikon kunci di atas bila-bila masa.');
  };

  const handleRemovePassword = () => {
    setPassHash('');
    setIsLocked(false);
    safeStorageRemove('xau_cd_passhash');
    showToast('Kunci kata laluan telah dibuang.');
  };

  const handleUnlockSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hashPassword(unlockInput) === passHash) {
      setIsLocked(false);
      setUnlockInput('');
      setUnlockError(false);
      showToast('Akses dibuka.');
    } else {
      setUnlockError(true);
    }
  };

  const periodFilteredSignals = useMemo(
    () => filterSignalsByPeriod(signalHistory, periodFilter, book?.serverTime ?? snapshot.updatedAtMs),
    [signalHistory, periodFilter, book?.serverTime, snapshot.updatedAtMs]
  );

  const displayedSignals = useMemo(() => {
    if (directionFilter === 'Semua') return periodFilteredSignals;
    return periodFilteredSignals.filter((s) => s.direction === directionFilter);
  }, [periodFilteredSignals, directionFilter]);

  const perfStats = useMemo(() => computePerformanceStats(displayedSignals), [displayedSignals]);
  const allTimeStats = useMemo(() => computePerformanceStats(signalHistory), [signalHistory]);

  const sessionRanking = useMemo(() => {
    const groups = new Map<string, SignalRecord[]>();
    for (const s of signalHistory) {
      const list = groups.get(s.session) ?? [];
      list.push(s);
      groups.set(s.session, list);
    }
    return Array.from(groups.entries())
      .map(([name, list]) => ({ name, ...computePerformanceStats(list) }))
      .sort((a, b) => b.netPips - a.netPips);
  }, [signalHistory]);

  const zoneRanking = useMemo(() => {
    const groups = new Map<string, SignalRecord[]>();
    for (const s of signalHistory) {
      const key = s.zoneLabel.split(' ')[0] === 'SnR' ? s.zoneLabel.split(' ').slice(0, 2).join(' ') : s.zoneLabel.split(' ')[0];
      const list = groups.get(key) ?? [];
      list.push(s);
      groups.set(key, list);
    }
    return Array.from(groups.entries())
      .map(([name, list]) => ({ name, ...computePerformanceStats(list) }))
      .sort((a, b) => b.netPips - a.netPips);
  }, [signalHistory]);

  const dailyPerfSeries = useMemo(() => {
    const byDay = new Map<
      string,
      { label: string; sortKey: number; wins: number; total: number; netPips: number }
    >();
    const source = displayedSignals;
    for (const s of source) {
      const d = toMytDate(s.closedAtMs ?? s.timestampMs);
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const key = `${d.getUTCFullYear()}-${mm}-${dd}`;
      const existing = byDay.get(key) ?? {
        label: `${dd}/${mm}`,
        sortKey: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
        wins: 0,
        total: 0,
        netPips: 0,
      };
      existing.total += 1;
      if (s.pips > 0) existing.wins += 1;
      existing.netPips = Math.round((existing.netPips + s.pips) * 10) / 10;
      byDay.set(key, existing);
    }
    return Array.from(byDay.values())
      .sort((a, b) => a.sortKey - b.sortKey)
      .slice(-8)
      .map((row) => ({
        ...row,
        winRate: row.total > 0 ? Math.round((row.wins / row.total) * 1000) / 10 : 0,
      }));
  }, [displayedSignals]);

  const highImpactUsdNews = useMemo(
    () => (book?.news?.events ?? []).filter((event) => event.impact === 'High' || event.impact === 'Medium'),
    [book?.news?.events]
  );
  const selectedNewsItem = useMemo(
    () => highImpactUsdNews.find((item) => item.id === selectedNewsId) ?? highImpactUsdNews[0] ?? null,
    [highImpactUsdNews, selectedNewsId]
  );
  const activeSignalCount = aiState.status === 'BUY' || aiState.status === 'SELL' ? 1 : 0;

  const handleSubscribeWebPush = useCallback(async () => {
    const pubKey = vapidPublicKey.trim();
    if (!pubKey) {
      setPushSubStatus({
        ok: false,
        msg:
          lang === 'en'
            ? 'Enter your VAPID Public Key first (generated via npx web-push generate-vapid-keys).'
            : 'Masukkan VAPID Public Key anda dahulu (dijana melalui npx web-push generate-vapid-keys).',
      });
      return;
    }
    setPushSubscribing(true);
    setPushSubStatus(null);
    try {
      if (typeof Notification === 'undefined' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
        setPushSubStatus({
          ok: false,
          msg:
            lang === 'en'
              ? 'Publish to GitHub Pages (HTTPS) and install the app on your phone to register Web Push.'
              : 'Publish ke GitHub Pages (HTTPS) dan pasang aplikasi di telefon untuk mendaftar Web Push.',
        });
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setPushSubStatus({
          ok: false,
          msg:
            lang === 'en'
              ? 'Notification permission was denied. Please allow notifications in browser/phone settings.'
              : 'Kebenaran notifikasi ditolak. Sila benarkan notifikasi dalam tetapan pelayar/telefon.',
        });
        return;
      }
      setBrowserNotifEnabled(true);
      safeStorageSet('xau_cd_push_enabled', '1');

      let reg = await navigator.serviceWorker.getRegistration('./');
      if (!reg) {
        reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      }
      reg = await navigator.serviceWorker.ready;
      if (!reg || !reg.pushManager) {
        setPushSubStatus({
          ok: false,
          msg:
            lang === 'en'
              ? 'PushManager is unavailable here. On iPhone/iPad, open this app from your Home Screen icon (Share → Add to Home Screen). On PC, open in Chrome/Edge (not an embedded preview).'
              : 'PushManager tidak tersedia di sini. Jika guna iPhone/iPad, buka aplikasi dari ikon Skrin Utama (Share → Add to Home Screen). Jika di PC, buka dalam Chrome/Edge sebenar (bukan panel pratonton).',
        });
        return;
      }

      const padding = '='.repeat((4 - (pubKey.length % 4)) % 4);
      const base64 = (pubKey + padding).replace(/-/g, '+').replace(/_/g, '/');
      const rawData = window.atob(base64);
      const appServerKey = new Uint8Array(rawData.length);
      for (let i = 0; i < rawData.length; i++) appServerKey[i] = rawData.charCodeAt(i);

      let sub = await reg.pushManager.getSubscription();
      if (sub) {
        const existingKey = sub.options?.applicationServerKey
          ? new Uint8Array(sub.options.applicationServerKey)
          : null;
        const keyMatches =
          existingKey &&
          existingKey.length === appServerKey.length &&
          existingKey.every((b, idx) => b === appServerKey[idx]);
        if (!keyMatches) {
          await sub.unsubscribe().catch(() => {});
          sub = null;
        }
      }
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey,
        });
      }
      const subObj = sub.toJSON();
      const subText = JSON.stringify(subObj);
      setPushSubJson(subText);
      safeStorageSet('xau_cd_push_sub', subText);

      if (postPush) {
        const syncRes = await postPush('/push/subscribe', {
          subscription: subObj,
          priceAlerts: priceAlerts.map((r) => ({
            id: r.id,
            asset: r.asset || 'XAUUSD',
            condition: r.condition,
            targetPrice: r.targetPrice,
            triggered: r.triggered,
          })),
          test: true,
        });
        if (!syncRes.ok) {
          throw new Error(syncRes.error || 'Server push sync failed');
        }
      }

      setPushSubStatus({
        ok: true,
        msg:
          lang === 'en'
            ? 'Auto 24/7 Push activated! XAU/USD, NAS100 & Price Alerts will be pushed to this device even when the screen is locked.'
            : 'Push 24/7 automatik telah aktif! Isyarat XAU/USD, NAS100 & Amaran Harga akan masuk terus ke peranti ini walaupun skrin dikunci.',
      });
      if (soundAlertsEnabled) playAlertChime('TEST');
    } catch (err) {
      const errDetail = err instanceof Error ? `${err.name}: ${err.message}` : String(err || 'Unknown error');
      setPushSubStatus({
        ok: false,
        msg:
          lang === 'en'
            ? `Subscribe failed (${errDetail}). Make sure you opened https://mrsyanoy.github.io/aurix/ in Chrome/Edge or iPhone Safari Home Screen app (not an embedded IDE browser).`
            : `Gagal mendaftar (${errDetail}). Pastikan anda buka https://mrsyanoy.github.io/aurix/ dalam pelayar sebenar (Chrome/Edge di PC/Android, atau Safari → Add to Home Screen di iPhone — bukan browser dalaman IDE).`,
      });
    } finally {
      setPushSubscribing(false);
    }
  }, [vapidPublicKey, lang, soundAlertsEnabled, postPush, priceAlerts]);

  const handleTestServerPush = useCallback(async () => {
    if (!postPush || !pushSubJson) return;
    setPushSubscribing(true);
    setPushSubStatus(null);
    try {
      const res = await postPush('/push/test', { subscription: JSON.parse(pushSubJson) });
      if (res.ok) {
        setPushSubStatus({
          ok: true,
          msg:
            lang === 'en'
              ? 'Server test push sent! Check your phone/desktop notifications.'
              : 'Push ujian dari pelayan Cloudflare berjaya dihantar! Semak notifikasi peranti anda.',
        });
      } else {
        setPushSubStatus({
          ok: false,
          msg: res.error || (lang === 'en' ? 'Server push test failed.' : 'Ujian push pelayan gagal.'),
        });
      }
    } catch (err) {
      setPushSubStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Push test error',
      });
    } finally {
      setPushSubscribing(false);
    }
  }, [postPush, pushSubJson, lang]);
  const armedPriceAlertCount = useMemo(
    () => priceAlerts.filter((r) => !r.triggered).length,
    [priceAlerts]
  );

  // Watch live XAU/USD price against armed custom price alerts
  useEffect(() => {
    if (!book || snapshot.updatedAtMs === book.feed.snapshot.updatedAtMs) return;
    const price = snapshot.lastPrice;
    if (!Number.isFinite(price) || priceAlerts.length === 0) return;
    const hitIds: string[] = [];
    for (const r of priceAlerts) {
      if (r.triggered) continue;
      const crossed =
        (r.condition === 'above' && price >= r.targetPrice) ||
        (r.condition === 'below' && price <= r.targetPrice);
      if (crossed) {
        hitIds.push(r.id);
        dispatchAlert(
          'PRICE',
          lang === 'en' ? 'XAU/USD Price Alert' : 'Amaran Harga XAU/USD',
          `XAU/USD ${r.condition === 'above' ? '≥' : '≤'} ${r.targetPrice.toFixed(2)} (Spot ${price.toFixed(2)})`
        );
      }
    }
    if (hitIds.length > 0) {
      setPriceAlerts((prev) => {
        const next = prev.map((r) => (hitIds.includes(r.id) ? { ...r, triggered: true } : r));
        safeStorageSet('xau_cd_price_alerts', JSON.stringify(next));
        return next;
      });
    }
  }, [snapshot.lastPrice, snapshot.updatedAtMs, book, priceAlerts, dispatchAlert, lang]);

  useEffect(() => {
    if (!active || prevSignalStatusRef.current === active.id) return;
    prevSignalStatusRef.current = active.id;
    if (safeStorageGet('aurix_last_alert') === active.id) return;
    safeStorageSet('aurix_last_alert', active.id);
    dispatchAlert(active.direction,
      'AURIX · ' + active.direction + ' @ ' + active.entryPrice.toFixed(2),
      'SL ' + active.levels.slPrice.toFixed(2) + ' · TP1 ' + active.levels.tp1Price.toFixed(2) +
        ' · ' + formatMytShort(active.timestampMs) + ' MYT');
  }, [active, dispatchAlert]);

  const lotCalc = useMemo(() => {
    const capital = Number(lotCapitalInput);
    const tier = RISK_TIERS.find((r) => r.id === lotRiskTier) ?? RISK_TIERS[1];
    const isCent = lotAccountMode === 'cent';
    // Standard XAUUSD: 1.00 lot = $10/pip. Cent XAUUSD: 1.00 cent lot = 10 sen/pip ($0.10/pip).
    const unitPerPipPerLot = isCent ? 10 : Math.max(0.1, config.usdPerPip * 100);
    const sl = Math.max(5, lotSlPips);
    const rr2Pips = sl * 2;
    if (!Number.isFinite(capital) || capital <= 0) {
      return {
        valid: false,
        isCent,
        capital: 0,
        tier,
        riskUnits: 0,
        riskUsd: 0,
        dailyLimitUnits: 0,
        dailyLimitUsd: 0,
        recommendedLot: 0,
        unitPerPipActual: 0,
        usdPerPipActual: 0,
        rr2Pips,
        rr2Units: 0,
        rr2Usd: 0,
        tp1Units: 0,
        tp2Units: 0,
        tp3Units: 0,
        tp1Usd: 0,
        tp2Usd: 0,
        tp3Usd: 0,
        tierLots: RISK_TIERS.map((r) => ({ ...r, lot: 0, riskUnits: 0, riskUsd: 0 })),
      };
    }
    const toUsd = (units: number) => (isCent ? units / 100 : units);
    const calcForPct = (pct: number) => {
      const riskUnits = (capital * pct) / 100;
      const rawLot = riskUnits / (sl * unitPerPipPerLot);
      const lot = Math.floor(rawLot * 100) / 100;
      return { riskUnits, riskUsd: toUsd(riskUnits), lot };
    };
    const activeTier = calcForPct(tier.pct);
    const unitPerPipActual = activeTier.lot * unitPerPipPerLot;
    const rr2Units = unitPerPipActual * rr2Pips;
    const tp1Units = unitPerPipActual * tradeLevels.tp1Pips;
    const tp2Units = unitPerPipActual * tradeLevels.tp2Pips;
    const tp3Units = unitPerPipActual * tradeLevels.tp3Pips;
    return {
      valid: true,
      isCent,
      capital,
      tier,
      riskUnits: activeTier.riskUnits,
      riskUsd: activeTier.riskUsd,
      dailyLimitUnits: activeTier.riskUnits * 2,
      dailyLimitUsd: activeTier.riskUsd * 2,
      recommendedLot: activeTier.lot,
      unitPerPipActual,
      usdPerPipActual: toUsd(unitPerPipActual),
      rr2Pips,
      rr2Units,
      rr2Usd: toUsd(rr2Units),
      tp1Units,
      tp2Units,
      tp3Units,
      tp1Usd: toUsd(tp1Units),
      tp2Usd: toUsd(tp2Units),
      tp3Usd: toUsd(tp3Units),
      tierLots: RISK_TIERS.map((r) => ({ ...r, ...calcForPct(r.pct) })),
    };
  }, [lotCapitalInput, lotRiskTier, lotSlPips, lotAccountMode, config.usdPerPip, tradeLevels.tp1Pips, tradeLevels.tp2Pips, tradeLevels.tp3Pips]);

  const activeMtfReason = useMemo(
    () => (selectedMtfDetail ? mtfTrends.find((t) => t.timeframe === selectedMtfDetail) ?? null : null),
    [mtfTrends, selectedMtfDetail]
  );

  const bullCount = mtfTrends.filter((t) => t.status === 'BULL').length;
  const bearCount = mtfTrends.filter((t) => t.status === 'BEAR').length;
  const mtfSummaryDir = bullCount >= bearCount && bullCount > 0 ? 'BUY' : bearCount > 0 ? 'SELL' : 'WAIT';
  const mtfSummaryCount = Math.max(bullCount, bearCount);

  const dailyDeltaUsd = roundPrice(snapshot.lastPrice - snapshot.dailyOpen);
  const dailyDeltaPct = snapshot.dailyOpen > 0 ? (dailyDeltaUsd / snapshot.dailyOpen) * 100 : 0;
  const isUpDay = dailyDeltaUsd >= 0;
  const zoneDistance = (zone: PriceZone | null) => zone
    ? Math.max(zone.priceLow - snapshot.lastPrice, snapshot.lastPrice - zone.priceHigh, 0) / config.usdPerPip
    : 0;

  const nextNewsBadge = useMemo(
    () =>
      getNextUpcomingNewsBadge(
        book?.news?.events ?? [],
        book?.serverTime ?? snapshot.updatedAtMs
      ),
    [book?.news?.events, book?.serverTime, snapshot.updatedAtMs]
  );

  const councilResult = useMemo(
    () =>
      book?.council ??
      evaluateAgentCouncil({
        snapshot,
        ai: aiState,
        newsEvents: book?.news?.events,
        nowMs: snapshot.updatedAtMs,
        asset,
      }),
    [book?.council, book?.news?.events, snapshot, aiState, asset]
  );

  return (
    <div className="aurix-app min-h-screen bg-[#05070A] text-white font-sans selection:bg-[#00E676]/30 selection:text-white">
      {/* PASSWORD LOCK OVERLAY */}
      {isLocked && (
        <div className="fixed inset-0 z-50 bg-[#05070A]/95 backdrop-blur-xl flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#0B0F14] border border-[#00E676]/40 rounded-2xl p-6 space-y-4 text-center shadow-2xl">
            <div className="w-12 h-12 mx-auto rounded-xl bg-[#00E676]/15 border border-[#00E676]/40 flex items-center justify-center">
              <Lock className="w-6 h-6 text-[#00E676]" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold tracking-tight text-white">AURIX</h2>
              <p className="text-xs text-slate-400 mt-1">
                Masukkan kata laluan akses anda untuk membuka dashboard dagangan.
              </p>
            </div>
            <form onSubmit={handleUnlockSubmit} className="space-y-3 text-left">
              <input
                type="password"
                value={unlockInput}
                onChange={(e) => {
                  setUnlockInput(e.target.value);
                  setUnlockError(false);
                }}
                placeholder="Kata laluan..."
                autoComplete="current-password"
                className="w-full rounded-xl bg-[#05070A] border border-[#243142] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#00E676]"
              />
              {unlockError && (
                <p className="text-xs text-rose-400">Kata laluan tidak tepat. Sila cuba lagi.</p>
              )}
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-[#00E676] hover:brightness-110 text-[#05070A] font-bold text-sm transition cursor-pointer"
              >
                Buka Kunci
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-16 right-4 max-sm:left-4 max-sm:wrap-anywhere z-50 bg-[#0D131B] border border-[#00E676]/50 text-white px-4 py-2.5 rounded-lg shadow-2xl flex items-center gap-2 text-xs font-medium">
          <Zap className="w-4 h-4 text-[#00E676] shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Floating Scroll-to-Top Button */}
      {showScrollTop && (
        <button
          type="button"
          onClick={scrollToTopSmooth}
          aria-label={lang === 'en' ? 'Scroll to top' : 'Skrol ke atas'}
          title={lang === 'en' ? 'Back to top' : 'Kembali ke atas'}
          className="fixed bottom-4 right-4 max-sm:bottom-[max(.75rem,env(safe-area-inset-bottom))] max-sm:size-11 justify-center z-40 px-3 py-2.5 rounded-full bg-[#00E676] text-[#05070A] font-bold text-xs shadow-[0_0_20px_rgba(0,230,118,0.45)] hover:brightness-110 active:scale-95 transition-all inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowUp className="w-4 h-4" />
          <span className="hidden sm:inline">{lang === 'en' ? 'Top' : 'Atas'}</span>
        </button>
      )}

      {/* TOP HEADER BAR */}
      <header className="sm:sticky top-0 z-30 bg-[#05070A]/95 backdrop-blur-md border-b border-[#18202B]">
        <div className="max-w-[1520px] mx-auto px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Tutup sidebar' : 'Buka sidebar'}
              className="lg:hidden p-2 max-sm:size-11 shrink-0 grid place-items-center rounded-lg bg-[#0E141C] border border-[#1E293B] text-white hover:border-[#00E676]/60 hover:text-[#00E676] transition-colors cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <div className="w-9 h-9 rounded-lg bg-[#00E676]/15 border border-[#00E676]/40 flex items-center justify-center shrink-0">
              <Crosshair className="w-5 h-5 text-[#00E676]" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm sm:text-base font-bold tracking-tight text-white">
                  AURIX
                </h1>
                {snapshot.isDemo ? (
                  <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded bg-amber-500/20 text-amber-300 border border-amber-400/40 inline-flex items-center gap-1">
                    <WifiOff className="w-3 h-3" /> DEMO
                  </span>
                ) : (() => {
                  const isPaused = Boolean(book?.engineControl?.paused) || /paused/i.test(snapshot.providerName);
                  const isClosed = !isPaused && (book?.engineControl?.marketOpen === false || /closed/i.test(snapshot.providerName));
                  const badgeLabel = asset === 'NAS100'
                    ? isPaused ? 'NAS100 · PAUSED' : isClosed ? 'NAS100 · CLOSED' : 'LIVE · NQ=F'
                    : isPaused ? 'GOLD · PAUSED' : isClosed ? 'GOLD · CLOSED' : 'LIVE · GOLD';
                  const badgeTone = isPaused
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                    : isClosed
                      ? 'bg-amber-500/15 text-amber-300 border-amber-400/40'
                      : 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/40';
                  return (
                    <span className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded border inline-flex items-center gap-1 ${badgeTone}`}>
                      {isPaused || isClosed ? <Pause className="w-3 h-3" /> : <Wifi className="w-3 h-3" />} {badgeLabel}
                    </span>
                  );
                })()}
              </div>
              <p className="text-xs sm:text-[11px] text-slate-400 flex items-center gap-1.5">
                <Clock className="w-3 h-3 text-[#00E676]" />
                <span className="font-mono">{formatMytFull(snapshot.updatedAtMs)}</span>
              </p>
            </div>
          </div>

          <div className="flex max-sm:w-full items-center gap-3 sm:gap-5 bg-[#0B0F14] border border-[#1B2430] rounded-lg px-2.5 sm:px-3.5 py-1.5">
            <div className="max-sm:flex max-sm:w-full max-sm:items-center max-sm:justify-between max-sm:gap-2">
              <div className="text-[11px] sm:text-[10px] uppercase tracking-wider text-slate-400 font-semibold flex max-sm:flex-col max-sm:items-start items-center sm:gap-1.5">
                <span>{asset === 'NAS100' ? 'NAS100 · NQ=F' : 'XAU/USD · PAXG'}</span>
                {feedLoading && <span className="text-[#00E676]">· {t.connecting}</span>}
              </div>
              <div className="flex flex-wrap justify-end items-baseline gap-x-2">
                <span className="text-lg sm:text-xl font-bold font-mono tracking-tight text-white">
                  {snapshot.lastPrice.toFixed(2)}
                </span>
                <span
                  className={`text-xs font-mono font-semibold inline-flex items-center ${
                    isUpDay ? 'text-[#00E676]' : 'text-rose-400'
                  }`}
                >
                  {isUpDay ? (
                    <ArrowUpRight className="w-3.5 h-3.5 mr-0.5" />
                  ) : (
                    <ArrowDownRight className="w-3.5 h-3.5 mr-0.5" />
                  )}
                  {isUpDay ? '+' : ''}
                  {dailyDeltaUsd.toFixed(2)} ({isUpDay ? '+' : ''}
                  {dailyDeltaPct.toFixed(2)}%)
                </span>
              </div>
            </div>
            <div className="hidden md:flex items-center gap-3 border-l border-[#1B2430] pl-3 text-[11px] font-mono">
              <div>
                <div className="text-slate-500 text-[10px]">BID</div>
                <div className="text-slate-200">{snapshot.bid.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-slate-500 text-[10px]">ASK</div>
                <div className="text-slate-200">{snapshot.ask.toFixed(2)}</div>
              </div>
            </div>
          </div>

          <div className="aurix-actions flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* XAU/USD | NAS100 Asset Switcher */}
            {feedMode !== 'demo' && (
              <div className="inline-flex p-0.5 rounded-lg bg-[#0B0F14] border border-[#1E293B]" aria-label="Asset switcher">
                <button
                  type="button"
                  onClick={() => setAsset('XAUUSD')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                    asset === 'XAUUSD'
                      ? 'bg-[#00E676] text-[#05070A]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  XAU/USD
                </button>
                <button
                  type="button"
                  onClick={() => setAsset('NAS100')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                    asset === 'NAS100'
                      ? 'bg-[#00E676] text-[#05070A]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  NAS100
                </button>
              </div>
            )}

            {/* BM | EN Language Switcher */}
            <div className="inline-flex p-0.5 rounded-lg bg-[#0B0F14] border border-[#1E293B]" aria-label="Language switcher">
              <button
                type="button"
                onClick={() => handleLangChange('bm')}
                className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                  lang === 'bm'
                    ? 'bg-[#00E676] text-[#05070A]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                BM
              </button>
              <button
                type="button"
                onClick={() => handleLangChange('en')}
                className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                  lang === 'en'
                    ? 'bg-[#00E676] text-[#05070A]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                EN
              </button>
            </div>

            {/* Alerts Button */}
            <button
              type="button"
              onClick={() => setShowAlerts(true)}
              className={`px-2.5 py-1.5 max-sm:min-h-10 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                soundAlertsEnabled || armedPriceAlertCount > 0
                  ? 'bg-[#00E676]/12 border-[#00E676]/45 text-[#00E676] hover:bg-[#00E676]/20'
                  : 'bg-[#0E141C] border-[#1E293B] text-slate-300 hover:text-white'
              }`}
              title={lang === 'en' ? 'Alerts & Notifications' : 'Amaran & Notifikasi'}
            >
              {soundAlertsEnabled ? (
                <BellRing className="w-3.5 h-3.5" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
              <span>{lang === 'en' ? 'Alerts' : 'Amaran'}</span>
              {armedPriceAlertCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-[#00E676] text-[#05070A] font-mono text-[10px] font-black">
                  {armedPriceAlertCount}
                </span>
              )}
            </button>

            {/* Active Signal Counter */}
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-bold border ${
                activeSignalCount > 0
                  ? 'bg-[#00E676]/15 border-[#00E676]/50 text-[#00E676]'
                  : 'bg-[#0B0F14] border-[#1E293B] text-slate-300'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeSignalCount > 0 ? 'bg-[#00E676] animate-pulse' : 'bg-slate-500'
                }`}
              />
              {activeSignalCount} {t.activeBadge}
            </span>

            <div className="inline-flex p-0.5 rounded-lg bg-[#0B0F14] border border-[#1E293B]">
              <button
                type="button"
                onClick={() => setFeedMode('live_binance')}
                className={`px-2 py-1 max-sm:min-h-9 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                  feedMode === 'live_binance'
                    ? 'bg-[#00E676] text-[#05070A]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Live
              </button>
              <button
                type="button"
                onClick={() => setFeedMode('demo')}
                className={`px-2 py-1 max-sm:min-h-9 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                  feedMode === 'demo'
                    ? 'bg-amber-400 text-[#05070A]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                DEMO
              </button>
            </div>

            <div className="aurix-tools sm:contents">
            <button
              type="button"
              hidden={!!live}
              onClick={() => setIsAutoLive((v) => !v)}
              className={`px-2.5 py-1.5 max-sm:min-h-10 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                isAutoLive
                  ? 'bg-[#00E676]/15 border-[#00E676]/50 text-[#00E676]'
                  : 'bg-[#0E141C] border-[#1E293B] text-slate-200 hover:border-slate-500'
              }`}
              title={isAutoLive ? t.autoLabel : t.pausedLabel}
            >
              {isAutoLive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isAutoLive ? t.autoLabel : t.pausedLabel}</span>
            </button>

            <button
              type="button"
              onClick={handleStepM15Close}
              className="px-2.5 py-1.5 max-sm:min-h-10 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 bg-[#0E141C] border border-[#1E293B] text-slate-200 hover:border-[#00E676]/60 hover:text-[#00E676] transition-colors cursor-pointer"
              title={feedMode === 'live_binance' ? t.refreshLive : t.closeM15}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${feedLoading ? 'animate-spin' : ''}`} />
              <span className="hidden md:inline">
                {feedMode === 'live_binance' ? t.refreshLive : t.closeM15}
              </span>
            </button>

            {passHash && (
              <button
                type="button"
                onClick={() => setIsLocked(true)}
                title="Lock Dashboard"
                className="p-1.5 rounded-lg bg-[#0E141C] border border-[#00E676]/40 text-[#00E676] hover:bg-[#00E676]/15 transition-colors cursor-pointer"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (deferredInstallPrompt) {
                  deferredInstallPrompt.prompt().catch(() => setShowInstallModal(true));
                } else {
                  setShowInstallModal(true);
                }
              }}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 bg-[#0E141C] border border-[#1E293B] text-slate-200 hover:border-[#00E676]/60 hover:text-[#00E676] transition-colors cursor-pointer"
              title={lang === 'en' ? 'Install app on your phone' : 'Pasang aplikasi di telefon'}
            >
              <Smartphone className="w-3.5 h-3.5 text-[#00E676]" />
              <span className="hidden lg:inline">{lang === 'en' ? 'Install App' : 'Pasang App'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 bg-[#0E141C] border border-[#1E293B] text-slate-200 hover:border-[#00E676]/60 hover:text-white transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#00E676]" />
              <span>{t.settings}</span>
            </button>
            </div>
          </div>
        </div>
      </header>

      {/* TOP SUB-BAR: TWO PRIMARY TABS (Dashboard & Rekod) */}
      <div className="bg-[#070B0F] border-b border-[#16202A] px-3 sm:px-5 py-2">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex max-sm:w-full max-sm:*:flex-1 max-sm:*:min-h-10 max-sm:*:text-sm items-center p-1 rounded-xl bg-[#0B0F14] border border-[#1B2430] gap-1">
            <button
              type="button"
              onClick={() => handleSelectTopTab('dashboard')}
              className={`px-4 py-1.5 rounded-lg text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                activeTopTab === 'dashboard'
                  ? 'bg-[#00E676] text-[#05070A] shadow-[0_0_14px_rgba(0,230,118,0.28)]'
                  : 'text-slate-300 hover:text-white hover:bg-[#121821]'
              }`}
            >
              Dashboard
            </button>
            <button
              type="button"
              onClick={() => handleSelectTopTab('rekod')}
              className={`px-4 py-1.5 rounded-lg text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                activeTopTab === 'rekod'
                  ? 'bg-[#00E676] text-[#05070A] shadow-[0_0_14px_rgba(0,230,118,0.28)]'
                  : 'text-slate-300 hover:text-white hover:bg-[#121821]'
              }`}
            >
              Rekod
            </button>
          </div>

          <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono text-slate-400">
            <span className="w-2 h-2 rounded-full bg-[#00E676] animate-pulse" />
            <span>{!isAutoLive ? t.monitoringPaused : live ? t.monitoringActive : 'Simulasi · DEMO'}</span>
          </div>
        </div>
      </div>

      {/* BODY SHELL: 9-ITEM LEFT SIDEBAR + MAIN CONTENT */}
      <div className="flex flex-1 min-h-[calc(100vh-7rem)] relative max-w-[1600px] w-full mx-auto">
        {/* Mobile Backdrop */}
        {mobileMenuOpen && (
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 z-30 bg-black/70 backdrop-blur-xs lg:hidden"
            aria-hidden="true"
          />
        )}

        {/* LEFT SIDEBAR: 9 ORDERED ITEMS */}
        <aside
          aria-label="Navigasi sisi"
          className={`fixed lg:sticky top-16 left-0 z-40 h-[calc(100dvh-4rem)] max-sm:pb-2 bg-[#080C11] border-r border-[#16202A] flex flex-col justify-between transition-all duration-200 shrink-0 ${
            mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          } ${sidebarCollapsed ? 'w-60 lg:w-[68px]' : 'w-60'}`}
        >
          <div className="p-2.5 flex-1 overflow-y-auto">
            <ul className="space-y-1">
              {SIDEBAR_NAV_ITEMS.map((item) => {
                const isActive = activeTab === item.id;
                const IconComp =
                  item.id === 'live'
                    ? Radio
                    : item.id === 'performance'
                      ? BarChart3
                      : item.id === 'history'
                        ? History
                        : item.id === 'news'
                          ? Newspaper
                          : item.id === 'news-ai'
                            ? Sparkles
                            : item.id === 'lot'
                              ? Calculator
                              : item.id === 'pnl'
                                ? Calendar
                                : item.id === 'install'
                                  ? Smartphone
                                  : Trophy;
                const label = lang === 'en' ? item.labelEn : item.labelBm;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectSidebarTab(item.id)}
                      title={label}
                      className={`w-full group relative flex items-center gap-3 px-3 py-2.5 max-sm:min-h-11 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                        isActive
                          ? 'bg-[#00E676]/15 text-white border border-[#00E676]/45 shadow-[0_0_16px_rgba(0,230,118,0.12)]'
                          : 'text-slate-300 hover:text-white hover:bg-[#101720] border border-transparent'
                      } ${sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''}`}
                    >
                      {isActive && (
                        <span
                          className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-[#00E676]"
                          aria-hidden="true"
                        />
                      )}
                      <IconComp
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-[#00E676]' : 'text-slate-400 group-hover:text-[#00E676]'
                        }`}
                      />
                      <span className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                        {label}
                      </span>
                      {!sidebarCollapsed && item.id === 'live' && activeSignalCount > 0 && (
                        <span className="ml-auto px-1.5 py-0.5 rounded bg-[#00E676] text-[#05070A] font-mono text-[10px] font-black">
                          {activeSignalCount}
                        </span>
                      )}
                      {!sidebarCollapsed && item.id === 'history' && (
                        <span className="ml-auto px-1.5 py-0.5 rounded bg-[#141C26] text-slate-300 font-mono text-[10px] font-bold">
                          {signalHistory.length}
                        </span>
                      )}
                      {!sidebarCollapsed && item.id === 'news-ai' && nextNewsBadge && (
                        <span
                          title={nextNewsBadge.title}
                          className={`ml-auto px-1.5 py-0.5 rounded font-mono text-[10px] font-bold tracking-tight border ${
                            nextNewsBadge.isSoon
                              ? 'bg-rose-500/20 text-rose-300 border-rose-500/45'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                          }`}
                        >
                          {lang === 'en' ? nextNewsBadge.labelEn : nextNewsBadge.labelBm}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="p-2.5 lg:hidden">{sessionControls}</div>
          <div className="hidden lg:flex p-2.5 border-t border-[#16202A]">
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              aria-label={sidebarCollapsed ? 'Kembangkan sidebar' : 'Kecilkan sidebar'}
              className="w-full flex items-center justify-center p-2 rounded-lg bg-[#0D131A] border border-[#1B2632] text-slate-400 hover:text-[#00E676] hover:border-[#00E676]/50 transition-colors cursor-pointer"
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-4 h-4" />
              ) : (
                <ChevronLeft className="w-4 h-4" />
              )}
            </button>
          </div>
        </aside>

        <div className="fixed bottom-3 left-3 z-40 hidden lg:block">{sessionControls}</div>
        {/* MAIN CONTENT AREA */}
        <main className="flex-1 min-w-0 px-2.5 sm:px-5 py-3 sm:py-4 space-y-3 sm:space-y-4">
          {!live ? (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-3 text-sm text-amber-200">
              {lang === 'en' ? 'DEMO · Simulated signals and results' : 'DEMO · Isyarat dan prestasi simulasi'}
            </div>
          ) : ['history', 'performance', 'leaderboard'].includes(activeTab) && (
            <div className="text-sm leading-relaxed text-slate-300">
              {lang === 'en'
                ? 'Closed signals only. Moving +45 pips shifts SL to Breakeven (0p); outcomes settle at TP2 (+60p/+70p), Breakeven, or SL. Open signals and uncertain outcomes are excluded.'
                : 'Rekod hanya dikira selepas tutup di TP2 (+60p/+70p), Breakeven (SL dialih ke entry selepas +45 pip), atau SL. Isyarat terbuka dan keputusan tidak pasti dikecualikan.'}
              {book!.feed.ambiguous > 0 && <span className="ml-2 text-amber-300">{lang === 'en' ? 'Uncertain' : 'Tidak pasti'} · {book!.feed.ambiguous}</span>}
            </div>
          )}

        {activeTab === 'live' && (
          <>
            {/* TOP PANEL: LIVE SIGNAL (ATAS SEKALI) */}
            <section className="aurix-signal bg-[#0B0F14] border border-[#1B2430] rounded-xl p-3 sm:p-4 space-y-3 sm:space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <div className="inline-flex items-center gap-2">
                    <Radio className="w-4 h-4 text-[#00E676]" />
                    <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                      {live ? t.liveSignalTitle : 'DEMO'}
                    </h2>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-black uppercase tracking-wider bg-[#00E676]/15 text-[#00E676] border border-[#00E676]/40">
                    {t.scalpingBadge}
                  </span>
                  {book?.feed.cooldownUntilMs && book.feed.cooldownUntilMs > Date.now() && (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/15 text-amber-300 border border-amber-400/45">
                      🛡️ CIRCUIT BREAKER · HINGGA {formatMytShort(book.feed.cooldownUntilMs).split(' · ')[1]} MYT
                    </span>
                  )}
                </div>

                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#070B10] border border-[#1D2836] text-[11px] font-mono">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isAutoLive ? 'bg-[#00E676] animate-pulse' : 'bg-amber-400'
                    }`}
                  />
                  <span className={isAutoLive ? 'text-[#00E676]' : 'text-amber-300'}>
                    {!isAutoLive ? t.monitoringPaused : live ? t.monitoringActive : 'Simulasi · DEMO'}
                  </span>
                </div>
              </div>

              {aiState.status === 'BUY' || aiState.status === 'SELL' ? (
                <div
                  className={`rounded-xl p-3 sm:p-4 border flex flex-wrap items-center justify-between gap-3 ${
                    aiState.status === 'BUY'
                      ? 'bg-blue-600/15 border-blue-500/50'
                      : 'bg-red-600/15 border-red-500/50'
                  }`}
                >
                  <div className="aurix-setup flex items-center gap-3">
                    <div
                      className={`w-12 h-12 shrink-0 rounded-xl flex items-center justify-center font-black text-sm border ${
                        aiState.status === 'BUY'
                          ? 'bg-blue-600/30 border-blue-400 text-blue-100'
                          : 'bg-red-600/30 border-red-400 text-red-100'
                      }`}
                    >
                      {aiState.status}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm sm:text-base font-black text-white">
                          XAUUSD · {aiState.status} @ {tradeLevels.entryPrice.toFixed(2)}
                        </span>
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-[#00E676]/20 text-[#00E676] border border-[#00E676]/40">
                          {getSignalGrade(aiState.confluenceScore)}
                        </span>
                        {asset === 'XAUUSD' && (aiState.status === 'BUY' || aiState.status === 'SELL') && isDolSniperAligned(aiState.status, dolPro) && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-500/20 text-amber-200 border border-amber-400/60">
                            ◆ SNIPER DOL {dolPro?.grade} · TARGET {dolPro?.target?.toFixed(2)}
                          </span>
                        )}
                        {active?.breakevenArmed && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-500/20 text-amber-200 border border-amber-400/45">
                            SL → BREAKEVEN
                          </span>
                        )}
                      </div>
                      <p className="text-sm sm:text-xs text-slate-300 mt-0.5">{active && <strong className="block mb-1 font-mono text-slate-100">{formatMytShort(active.timestampMs)} MYT · #{Math.floor(active.timestampMs / 60000)}</strong>}{aiState.biasSummary}</p>
                    </div>
                  </div>
                  <div className="aurix-signal-summary flex items-center gap-3 font-mono text-xs">
                    <div className="bg-[#080B0F] border border-[#1E293B] rounded-lg px-3 py-1.5 text-center">
                      <div className="text-[10px] text-slate-400">{t.scoreLabel}</div>
                      <div className="font-bold text-[#00E676]">{aiState.confluenceScore}/100</div>
                    </div>
                    <div className="bg-[#080B0F] border border-[#1E293B] rounded-lg px-3 py-1.5 text-center">
                      <div className="text-[10px] text-slate-400">{t.nearestZoneLabel}</div>
                      <div className="font-bold text-white">{zoneDistance(aiState.nearestZone).toFixed(1)} pip</div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSignal(active ? {...active, outcome:'Open', pips:0} : {
                          id: `DEMO-${Math.floor(aiState.m15CloseTime / 60000) % 9000 + 1000}`,
                          direction: aiState.status as SignalDirection,
                          timestampMs: aiState.m15CloseTime || Date.now(),
                          entryPrice: snapshot.lastPrice,
                          zoneLabel: aiState.nearestZone?.type ?? (aiState.status === 'BUY' ? 'SnR Support' : 'SnR Resistance'),
                          structureLabel: aiState.status === 'BUY' ? 'BOS' : 'CHoCH',
                          confluenceScore: aiState.confluenceScore,
                          outcome: 'Open',
                          pips: 0,
                          session: killzoneInfo.activeWindow ? killzoneInfo.activeWindow.name : 'Off-Session',
                        })
                      }
                      className="px-3 py-2 rounded-lg bg-[#00E676] text-[#05070A] font-bold text-xs hover:brightness-110 cursor-pointer"
                    >
                      {lang === 'en' ? 'Details' : 'Butiran'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl p-4 sm:p-5 bg-[#080B0F] border border-[#18202B] flex flex-col items-center text-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#00E676]/10 border border-[#00E676]/30 flex items-center justify-center">
                    <Wifi className="w-5 h-5 text-[#00E676]" />
                  </div>
                  <div>
                    <div className="text-sm sm:text-base font-bold text-white">
                      {lang === 'en' ? 'Waiting for price to reach a zone' : 'Menunggu harga mencapai zon aktif'}
                    </div>
                    <p className="text-sm sm:text-xs text-slate-400 mt-1 max-w-md mx-auto">
                      {lang === 'en'
                        ? 'The engine checks support & resistance zones continuously. A signal triggers on M15 close the moment a setup forms.'
                        : 'Enjin menyemak zon sokongan & rintangan secara berterusan. Isyarat dijana pada penutupan M15 sebaik sahaja setup terbentuk.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 font-mono text-[11px] pt-0.5">
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border ${
                        killzoneInfo.activeWindow
                          ? 'bg-[#00E676]/10 border-[#00E676]/40 text-[#00E676]'
                          : 'bg-amber-500/10 border-amber-500/35 text-amber-300'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          killzoneInfo.activeWindow ? 'bg-[#00E676] animate-pulse' : 'bg-amber-400'
                        }`}
                      />
                      {killzoneInfo.activeWindow
                        ? lang === 'en'
                          ? `${killzoneInfo.activeWindow.name} Killzone Active (${killzoneInfo.activeWindow.label})`
                          : `Killzone ${killzoneInfo.activeWindow.name} Aktif (${killzoneInfo.activeWindow.label})`
                        : lang === 'en'
                          ? 'Outside trading hours · Asia opens 08:00 MYT'
                          : 'Luar waktu dagangan · Asia dibuka 08:00 MYT'}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-[#0D131B] border border-[#1E293B] text-slate-300">
                      {t.scoreLabel}: <strong className="text-[#00E676]">{aiState.confluenceScore}</strong>/{config.confluenceThreshold}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-[#0D131B] border border-[#1E293B] text-slate-300">
                      {t.nearestZoneLabel}: <strong className="text-white">{zoneDistance(aiState.nearestZone).toFixed(1)} pip</strong>
                    </span>
                  </div>
                </div>
              )}

              {/* ZONES BEING WATCHED (Nearest Active H1 SnR / RBS / SBR Zones) */}
              <div className="rounded-xl bg-[#080B0F] border border-[#18202B] p-2.5 sm:p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    {lang === 'en' ? 'ZONES BEING WATCHED' : 'ZON DIPANTAU'}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#111923] border border-[#223042] text-[10px] font-mono font-bold text-[#00E676]">
                    SNR
                  </span>
                </div>
                <div className="divide-y divide-[#151E29]">
                  {h1Zones
                    .filter((z) => z.active)
                    .map((z) => ({
                      zone: z,
                      distPips: zoneDistance(z),
                    }))
                    .sort((a, b) => a.distPips - b.distPips)
                    .slice(0, 4)
                    .map(({ zone, distPips }, idx) => {
                      const isBuyZone = zone.side === 'BUY';
                      const zoneTypeText =
                        zone.type === 'SBR'
                          ? 'SBR · S→R'
                          : zone.type === 'RBS'
                            ? 'RBS · R→S'
                            : `${zone.type} ×${zone.touches}`;
                      return (
                        <div
                          key={zone.id}
                          className="aurix-zone py-2.5 sm:py-2 first:pt-0.5 last:pb-0.5 flex items-center justify-between gap-3"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider shrink-0 border ${
                                isBuyZone
                                  ? 'bg-blue-600/20 border-blue-500/45 text-blue-300'
                                  : 'bg-red-600/20 border-red-500/45 text-red-300'
                              }`}
                            >
                              {zone.side}
                            </span>
                            <span className="text-[13px] sm:text-xs font-medium text-slate-300">
                              {zoneTypeText}
                            </span>
                            {idx === 0 && (
                              <span className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold uppercase bg-[#00E676]/15 text-[#00E676] border border-[#00E676]/35 shrink-0">
                                {lang === 'en' ? 'NEAR' : 'DEKAT'}
                              </span>
                            )}
                          </div>
                          <div className="text-right font-mono shrink-0">
                            <div
                              className={`text-xs font-bold ${
                                isBuyZone ? 'text-blue-400' : 'text-rose-400'
                              }`}
                            >
                              {zone.priceLow.toFixed(2)} - {zone.priceHigh.toFixed(2)}
                            </div>
                            <div className="text-xs text-slate-400 sm:text-[10px] sm:text-slate-500">
                              {distPips.toFixed(1)} {lang === 'en' ? 'pips away' : 'pip lagi'}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* Compact 4-Card KPI Strip (Win Rate, Total Signals, Net Pips, Risk / Target) */}
              <div className="aurix-metrics grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5">
                <div className="bg-[#080B0F] border border-[#18202B] rounded-xl p-3">
                  <div className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold">
                    Win Rate
                  </div>
                  <div className="text-xl sm:text-2xl font-black font-mono text-[#00E676] mt-0.5">
                    {allTimeStats.totalSignals ? allTimeStats.winRate.toFixed(1) + '%' : '—'}
                  </div>
                  <div className="text-[10.5px] text-slate-500 mt-0.5">{t.winRateSub}</div>
                </div>

                <div className="bg-[#080B0F] border border-[#18202B] rounded-xl p-3">
                  <div className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold">
                    Total Signals
                  </div>
                  <div className="text-xl sm:text-2xl font-black font-mono text-white mt-0.5">
                    {allTimeStats.totalSignals}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSelectSidebarTab('history')}
                    className="text-[10.5px] text-[#00E676] hover:underline mt-0.5 cursor-pointer"
                  >
                    {t.viewHistoryCta} →
                  </button>
                </div>

                <div className="bg-[#080B0F] border border-[#18202B] rounded-xl p-3">
                  <div className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold">
                    Net Pips
                  </div>
                  <div
                    className={`text-xl sm:text-2xl font-black font-mono mt-0.5 ${
                      allTimeStats.netPips >= 0 ? 'text-[#00E676]' : 'text-rose-400'
                    }`}
                  >
                    {allTimeStats.netPips > 0 ? '+' : ''}
                    {allTimeStats.netPips.toFixed(1)}
                  </div>
                  <div className="text-[10.5px] text-slate-500 mt-0.5">{t.netPipsSub}</div>
                </div>

                <div className="bg-[#080B0F] border border-[#18202B] rounded-xl p-3">
                  <div className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold">
                    {t.riskTargetTitle}
                  </div>
                  <div className="text-xl sm:text-2xl font-black font-mono text-rose-400 mt-0.5">
                    {tradeLevels.slPips} <span className="text-slate-500">/</span>{' '}
                    <span className="text-[#00E676]">{tradeLevels.tp1Pips}</span>
                  </div>
                  <div className="text-[10.5px] text-slate-500 mt-0.5">{t.riskTargetSub}</div>
                </div>
              </div>
            </section>

        {/* INTERACTIVE MTF TREND STRIP + SELARI GUIDANCE + PER-TF TECHNICAL REASONS */}
        <section className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#00E676]" />
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                {t.mtfBarTitle}
              </span>
              <span className="text-[10.5px] text-slate-500 hidden sm:inline">
                {t.mtfBarHint}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
              <div className="grid grid-cols-5 gap-1 sm:gap-1.5 max-sm:w-full sm:flex-none">
                {mtfTrends.map((tr) => {
                  const isBull = tr.status === 'BULL';
                  const isBear = tr.status === 'BEAR';
                  const isSelected = selectedMtfDetail === tr.timeframe;
                  return (
                    <button
                      key={tr.timeframe}
                      type="button"
                      onClick={() =>
                        setSelectedMtfDetail((prev) => (prev === tr.timeframe ? null : tr.timeframe))
                      }
                      className={`flex flex-col sm:flex-row items-center justify-center sm:justify-between gap-0.5 sm:gap-1.5 px-0 sm:px-3 py-1.5 rounded-lg border text-xs font-mono transition-all cursor-pointer ${
                        isSelected
                          ? 'ring-1 ring-[#00E676] bg-[#101922] border-[#00E676]/70'
                          : isBull
                            ? 'bg-[#00E676]/10 border-[#00E676]/35 hover:border-[#00E676]'
                            : isBear
                              ? 'bg-rose-500/10 border-rose-500/35 hover:border-rose-400'
                              : 'bg-amber-500/10 border-amber-500/35 hover:border-amber-400'
                      }`}
                    >
                      <span className="font-bold text-white">{tr.timeframe}</span>
                      <span
                        className={`inline-flex items-center gap-0.5 font-bold text-[11px] ${
                          isBull ? 'text-[#00E676]' : isBear ? 'text-rose-400' : 'text-amber-300'
                        }`}
                      >
                        {isBull && <TrendingUp className="w-3 h-3 hidden sm:inline" />}
                        {isBear && <TrendingDown className="w-3 h-3 hidden sm:inline" />}
                        {tr.timeframe === 'M15' && <Zap className="w-3 h-3 text-amber-300 hidden sm:inline" />}{tr.status}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Overall MTF Ratio Badge (e.g. MTF SELL 3/5) */}
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#080B0F] border border-[#1E293B] text-[11px] font-mono">
                <span className="text-slate-400">MTF</span>
                <span
                  className={`font-bold px-1.5 py-0.5 rounded text-[10px] ${
                    mtfSummaryDir === 'BUY'
                      ? 'bg-blue-600/30 text-blue-300'
                      : mtfSummaryDir === 'SELL'
                        ? 'bg-red-600/30 text-red-300'
                        : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {mtfSummaryDir}
                </span>
                <span className="text-slate-200 font-bold">{mtfSummaryCount}/5</span>
              </div>
            </div>
          </div>

          {/* SELARI Alignment Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#080B0F] border border-[#151D27] rounded-lg px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                  aiState.alignmentBadge === 'SELARI'
                    ? 'bg-[#00E676]/20 text-[#00E676] border border-[#00E676]/40'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                }`}
              >
                {aiState.alignmentBadge}
              </span>
              {aiState.volatility && (
                <span
                  title={aiState.volatility.reason}
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase tracking-wider border ${
                    aiState.volatility.regime === 'NORMAL'
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                      : aiState.volatility.regime === 'HIGH_VOLATILITY'
                        ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                        : 'bg-rose-500/20 text-rose-200 border-rose-400/50'
                  }`}
                >
                  {aiState.volatility.defenseMode ? '🛡️ ' : '● '}
                  {aiState.volatility.label}
                </span>
              )}
              <span className="text-slate-200">{aiState.alignmentHeadline}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-[11px] font-mono text-slate-400">
              <span>
                S <strong className="text-blue-300">{mtfTrends[1]?.nearestS?.toFixed(2) ?? '--'}</strong>
              </span>
              <span>·</span>
              <span>
                R <strong className="text-red-300">{mtfTrends[1]?.nearestR?.toFixed(2) ?? '--'}</strong>
              </span>
              <button
                type="button"
                onClick={() => setSelectedMtfDetail((prev) => (prev ? null : timeframe))}
                className="ml-1 inline-flex items-center gap-0.5 text-[#00E676] hover:underline cursor-pointer font-sans"
              >
                {selectedMtfDetail ? (
                  <>
                    {t.closeDetail} <ChevronUp className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    {t.showDetail} <ChevronDown className="w-3.5 h-3.5" />
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Per-Timeframe Technical Reasons Drawer (M5/M15/M30/H1/H4 Score, HH/HL, EMA20/50, ATR, MACD, RSI, ADX) */}
          {activeMtfReason && (
            <div className="bg-[#070A0F] border border-[#1D2836] rounded-lg px-3.5 py-2.5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11.5px] text-slate-300 border-b border-[#141D28] pb-2">
                <span className="font-bold text-white">{activeMtfReason.timeframe}</span>
                <span>
                  {t.scoreWord}{' '}
                  <strong
                    className={
                      activeMtfReason.tfScore > 0
                        ? 'text-[#00E676]'
                        : activeMtfReason.tfScore < 0
                          ? 'text-rose-400'
                          : 'text-amber-300'
                    }
                  >
                    {activeMtfReason.tfScore > 0
                      ? `+${activeMtfReason.tfScore}`
                      : activeMtfReason.tfScore}
                  </strong>
                </span>
                <span className="text-slate-500">·</span>
                <span className="text-white font-semibold">{activeMtfReason.structureLabel}</span>
                <span className="text-slate-500">·</span>
                <span>
                  EMA20 <strong className="text-sky-300">{activeMtfReason.ema20.toFixed(2)}</strong> / EMA50{' '}
                  <strong className="text-slate-200">{activeMtfReason.ema50.toFixed(2)}</strong>
                </span>
                <span className="text-slate-500">·</span>
                <span>
                  ATR <strong className="text-white">{activeMtfReason.atr14.toFixed(2)}</strong>
                </span>
                <span className="text-slate-500">·</span>
                <span>
                  S <strong className="text-blue-300">{activeMtfReason.nearestS.toFixed(2)}</strong> · R{' '}
                  <strong className="text-red-300">{activeMtfReason.nearestR.toFixed(2)}</strong>
                </span>
              </div>

              <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 text-[11.5px] text-slate-300">
                {activeMtfReason.reasons.map((r) => (
                  <li key={r} className="flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#00E676] shrink-0" />
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* AURIX 5-AGENT COUNCIL */}
        <AgentCouncilPanel council={councilResult} lang={lang} />

        {/* M5 AREA SIGNAL SNIPER (Third Eye OB Retest · HTF-Aligned Alert) */}
        {asset === 'XAUUSD' && m5Sniper && (
          <section className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-3 sm:p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-orange-500/15 text-orange-300 border border-orange-400/40">
                M5 AREA SNIPER
              </span>
              <span className="text-xs font-mono text-slate-300">
                Struktur:{' '}
                <strong className={m5Sniper.structure === 'BULL' ? 'text-[#00E676]' : m5Sniper.structure === 'BEAR' ? 'text-rose-400' : 'text-slate-300'}>
                  {m5Sniper.structure === 'BULL' ? 'Naik' : m5Sniper.structure === 'BEAR' ? 'Turun' : 'Neutral'}
                </strong>
              </span>
              <span className="text-xs font-mono text-slate-300">
                ADX 14: <strong className="text-amber-300">{m5Sniper.adxLabel} ({m5Sniper.adx.toFixed(1)})</strong>
              </span>
              <span className="text-xs font-mono text-slate-300">
                HTF H1:{' '}
                <strong className={m5Sniper.htfBias === 'BULLISH' ? 'text-[#00E676]' : m5Sniper.htfBias === 'BEARISH' ? 'text-rose-400' : 'text-amber-300'}>
                  {m5Sniper.htfBias}
                </strong>
              </span>
              {m5Sniper.demandZone && (
                <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/35 text-[11px] font-mono text-emerald-300">
                  Area BUY: {m5Sniper.demandZone.midpoint.toFixed(2)}
                </span>
              )}
              {m5Sniper.supplyZone && (
                <span className="px-2 py-0.5 rounded bg-rose-500/10 border border-rose-500/35 text-[11px] font-mono text-rose-300">
                  Area SELL: {m5Sniper.supplyZone.midpoint.toFixed(2)}
                </span>
              )}
              {dolPro && dolPro.target !== null && (
                <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/45 text-[11px] font-mono text-amber-200">
                  ◆ DOL {dolPro.grade} {dolPro.side === 1 ? '▲' : '▼'} {dolPro.kind} {dolPro.target.toFixed(2)}
                  {dolPro.pot !== null ? ` (${dolPro.pot.toFixed(0)}%)` : ''}
                </span>
              )}
              {orderflowInfo.hvn.nearestActivePoc && (
                <span className="px-2 py-0.5 rounded bg-blue-500/15 border border-blue-400/45 text-[11px] font-mono text-blue-200">
                  ▮ {orderflowInfo.atActiveHvn ? 'DI ZON HVN' : 'POC'}{' '}
                  {(
                    orderflowInfo.atActiveHvn?.pocPrice ??
                    orderflowInfo.atActiveHvn?.midpoint ??
                    orderflowInfo.hvn.nearestActivePoc.pocPrice ??
                    orderflowInfo.hvn.nearestActivePoc.midpoint
                  ).toFixed(2)}{' '}
                  ({orderflowInfo.hvn.nearestActivePoc.dominantSide} {orderflowInfo.hvn.nearestActivePoc.dominantPct}%)
                </span>
              )}
              {orderflowInfo.recentAbsorption && (
                <span
                  className={`px-2 py-0.5 rounded border text-[11px] font-mono ${
                    orderflowInfo.recentAbsorption.side === 'BUY'
                      ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                      : 'bg-rose-500/15 border-rose-400/45 text-rose-200'
                  }`}
                >
                  ● ABSORB {orderflowInfo.recentAbsorption.side} @ {orderflowInfo.recentAbsorption.price.toFixed(2)} ({orderflowInfo.recentAbsorption.zScore}σ)
                </span>
              )}
            </div>

            {m5Sniper.latestQualifiedSignal ? (
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] bg-[#070B10] border border-[#223042] rounded-lg px-2.5 py-1.5">
                <span className={`font-black ${m5Sniper.latestQualifiedSignal.direction === 'BUY' ? 'text-[#00E676]' : 'text-rose-400'}`}>
                  🎯 {m5Sniper.latestQualifiedSignal.direction} @ {m5Sniper.latestQualifiedSignal.entry.toFixed(2)}
                </span>
                <span className="text-rose-300">SL {m5Sniper.latestQualifiedSignal.sl.toFixed(2)} ({m5Sniper.latestQualifiedSignal.slPips}p)</span>
                <span className="text-emerald-300">TP1 {m5Sniper.latestQualifiedSignal.tp1.toFixed(2)}</span>
                <span className="text-[#00E676]">TP2 {m5Sniper.latestQualifiedSignal.tp2.toFixed(2)}</span>
                <span className="text-slate-500">{formatMytShort(m5Sniper.latestQualifiedSignal.time)} MYT</span>
              </div>
            ) : (
              <span className="text-[11px] font-mono text-slate-400">
                Menunggu retest Area Signal M5 (Killzone · Auto-Push)
              </span>
            )}
          </section>
        )}

        {/* PRIMARY DESKTOP CHART-FIRST GRID */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT / MAIN COLUMN: Interactive Chart + Active H1 Zones */}
          <div className="lg:col-span-8 space-y-4">
            <KatanaStyleChart
              candles={activeTfCandles}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              chartViewMode={chartViewMode}
              onChartViewModeChange={setChartViewMode}
              zones={h1Zones}
              nearestBuyZone={aiState.nearestBuyZone}
              nearestSellZone={aiState.nearestSellZone}
              distanceToBuyZonePips={zoneDistance(aiState.nearestBuyZone)}
              distanceToSellZonePips={zoneDistance(aiState.nearestSellZone)}
              structures={chartStructures}
              breakouts={chartBreakouts}
              entryMarkers={entryMarkers}
              currentPrice={snapshot.lastPrice}
              activeKillzone={killzoneInfo.activeWindow}
              updatedAtMs={snapshot.updatedAtMs}
              showEma={showEma}
              onToggleEma={() => setShowEma((v) => !v)}
              lang={lang}
              tvSymbol={asset === 'NAS100' ? 'PEPPERSTONE:NAS100' : 'PEPPERSTONE:XAUUSD'}
              assetLabel={asset}
              htfCandles={snapshot.candlesByTf.H1}
              useXauMaster={usesXauMaster(config)}
              dolPro={dolPro}
              signalStatus={aiState.status}
              activeTrade={
                active
                  ? {
                      direction: active.direction,
                      entryPrice: active.levels.entryPrice,
                      slPrice: active.levels.slPrice,
                      tp1Price: active.levels.tp1Price,
                      tp2Price: active.levels.tp2Price,
                      beTriggerPrice: active.levels.beTriggerPrice,
                      breakevenArmed: active.breakevenArmed,
                    }
                  : null
              }
            />

            {/* Confirmed H1 Zones List (Clean Rows matching reference) */}
            <div className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#00E676]" />
                  <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-white">
                    {t.activeZonesTitle}
                  </h2>
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  {t.widthLabel}: <strong className="text-white">{config.zoneWidthPips} pip</strong> · USD{' '}
                  <strong className="text-white">{config.usdPerPip.toFixed(2)}</strong>/pip ($
                  {(config.zoneWidthPips * config.usdPerPip).toFixed(2)})
                </span>
              </div>

              <div className="divide-y divide-[#151D27] border border-[#18202B] rounded-lg overflow-hidden">
                {h1Zones.map((z) => {
                  const isBuy = z.side === 'BUY';
                  const distUsd =
                    snapshot.lastPrice < z.priceLow
                      ? z.priceLow - snapshot.lastPrice
                      : snapshot.lastPrice > z.priceHigh
                        ? snapshot.lastPrice - z.priceHigh
                        : 0;
                  const distPips = Math.round((distUsd / config.usdPerPip) * 10) / 10;

                  return (
                    <div
                      key={z.id}
                      className="aurix-zone px-3 py-2.5 bg-[#080B0F] hover:bg-[#0F151E] flex items-center justify-between gap-3 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`text-[10.5px] font-bold px-2 py-0.5 rounded uppercase shrink-0 ${
                            isBuy
                              ? 'bg-blue-600/25 text-blue-300 border border-blue-500/40'
                              : 'bg-red-600/25 text-red-300 border border-red-500/40'
                          }`}
                        >
                          {z.side}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13px] sm:text-xs font-semibold text-white">
                            {formatZoneBadgeLabel(z)}
                          </div>
                          <div className="text-xs text-slate-400 sm:text-[10.5px] sm:text-slate-500">
                            {z.source} · {z.touches} {t.touchesWord}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono text-xs font-bold ${
                            isBuy ? 'text-blue-300' : 'text-red-300'
                          }`}
                        >
                          {z.priceLow.toFixed(2)} – {z.priceHigh.toFixed(2)}
                        </div>
                        <div className="text-[10.5px] font-mono text-slate-400">
                          {distPips === 0 ? t.inZone : `${distPips.toFixed(1)} ${t.pipsAway}`}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* RIGHT SIDEBAR: AI Engine + Separate SL/TP Trade Levels + MYT Killzones */}
          <div className="lg:col-span-4 space-y-4">
            {/* PANEL 1: AI ENGINE */}
            <div className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-4 space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-[#00E676]" />
                  <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                    AI Engine
                  </h2>
                </div>
                <span className="text-[11px] font-mono text-slate-400">Pengesahan M15 Close</span>
              </div>

              <div className="grid grid-cols-2 gap-3 items-stretch">
                <div
                  className={`rounded-lg p-3 border flex flex-col justify-center items-center ${
                    aiState.status === 'BUY'
                      ? 'bg-blue-600/20 border-blue-500/60 text-blue-300'
                      : aiState.status === 'SELL'
                        ? 'bg-red-600/20 border-red-500/60 text-red-300'
                        : 'bg-slate-800/40 border-slate-600/50 text-slate-200'
                  }`}
                >
                  <span className="text-[10px] uppercase tracking-widest text-slate-400 mb-0.5">
                    Status Isyarat
                  </span>
                  <span className="text-2xl font-black tracking-wide">{aiState.status}</span>
                </div>

                <div className="rounded-lg p-3 bg-[#080B0F] border border-[#1B2430] flex flex-col justify-center">
                  <div className="flex max-sm:flex-wrap items-baseline justify-between">
                    <span className="text-[10px] uppercase tracking-wider text-slate-400">
                      {t.confluenceScore}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      Ambang {aiState.threshold}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span
                      className={`text-2xl font-black font-mono ${
                        aiState.confluenceScore >= aiState.threshold
                          ? 'text-[#00E676]'
                          : 'text-amber-300'
                      }`}
                    >
                      {aiState.confluenceScore}
                    </span>
                    <span className="text-xs text-slate-500 font-mono">/ 100</span>
                  </div>
                  <div className="w-full h-1.5 bg-[#151D27] rounded-full mt-2 overflow-hidden relative">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${aiState.confluenceScore}%`,
                        backgroundColor:
                          aiState.confluenceScore >= aiState.threshold ? '#00E676' : '#F59E0B',
                      }}
                    />
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-white"
                      style={{ left: `${aiState.threshold}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="bg-[#080B0F] border border-[#151D27] rounded-lg px-3 py-2">
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-slate-400">Ambang Konfluens (Lalai 60)</span>
                  <span className="font-mono font-bold text-[#00E676]">
                    {config.confluenceThreshold}
                  </span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={90}
                  step={5}
                  disabled={!!live} value={config.confluenceThreshold}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, confluenceThreshold: Number(e.target.value) }))
                  }
                  className="w-full accent-[#00E676] cursor-pointer h-1.5"
                />
              </div>

              <div className="text-xs text-slate-300 leading-relaxed bg-[#080B0F] border border-[#151D27] rounded-lg p-3">
                {aiState.biasSummary}
              </div>

              <div className="flex max-sm:flex-wrap max-sm:gap-1 items-center justify-between bg-[#080B0F] border border-[#1B2430] rounded-lg px-3 py-2.5 text-xs">
                <span className="text-slate-400">{t.nearestActiveZone}</span>
                <div className="text-right">
                  <div className="font-mono font-bold text-white">
                    {zoneDistance(aiState.nearestZone) === 0
                      ? '0.0 pip (Dalam Zon)'
                      : `${zoneDistance(aiState.nearestZone).toFixed(1)} pip`}
                  </div>
                  {aiState.nearestZone && (
                    <div
                      className={`text-[10px] font-semibold ${
                        aiState.nearestZone.side === 'BUY' ? 'text-blue-400' : 'text-red-400'
                      }`}
                    >
                      {formatZoneBadgeLabel(aiState.nearestZone)} ·{' '}
                      {aiState.nearestZone.priceLow.toFixed(2)}–
                      {aiState.nearestZone.priceHigh.toFixed(2)}
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                {aiState.factors.map((f) => (
                  <div
                    key={f.label}
                    className="flex items-center justify-between text-[11px] py-1 border-b border-[#141B24] last:border-0"
                  >
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          f.passed ? 'text-[#00E676]' : 'text-slate-600'
                        }`}
                      />
                      <div>
                        <div className="text-slate-200 font-medium">{f.label}</div>
                        <div className="text-[10px] text-slate-500">{f.detail}</div>
                      </div>
                    </div>
                    <span className="font-mono text-slate-300 shrink-0 ml-2">
                      {f.maxPoints > 0 ? `${f.points}/${f.maxPoints}` : f.passed ? 'INFO' : '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* PANEL 2: TRADE LEVELS (Strictly Separate from Confluence Score) */}
            <div className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap gap-1.5 items-center justify-between">
                <div className="flex items-center gap-2">
                  <Target className="w-4 h-4 text-[#00E676]" />
                  <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                    Tahap Dagangan (SL &amp; TP)
                  </h2>
                </div>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                    tradeLevels.direction === 'BUY'
                      ? 'bg-blue-600/25 text-blue-300 border border-blue-500/40'
                      : 'bg-red-600/25 text-red-300 border border-red-500/40'
                  }`}
                >
                  {tradeLevels.isPreview
                    ? `${t.previewWord} ${tradeLevels.direction}`
                    : `${t.activeWord} ${tradeLevels.direction}`}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs bg-[#080B0F] border border-[#151D27] rounded-lg px-3 py-2">
                <span className="text-slate-400">{t.entryRef}</span>
                <span className="font-mono font-bold text-white">
                  {tradeLevels.entryPrice.toFixed(2)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div
                  className={`rounded-lg p-2.5 border ${
                    active?.breakevenArmed
                      ? 'bg-amber-950/30 border-amber-400/50'
                      : 'bg-rose-950/30 border-rose-500/40'
                  }`}
                >
                  <div
                    className={`flex items-center justify-between text-[10px] font-semibold ${
                      active?.breakevenArmed ? 'text-amber-300' : 'text-rose-300'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      <ShieldAlert className="w-3 h-3" /> {active?.breakevenArmed ? 'SL (BE)' : 'SL'}
                    </span>
                    <span className="font-mono">
                      {active?.breakevenArmed ? '0 pip' : `-${tradeLevels.slPips} pip`}
                    </span>
                  </div>
                  <div className="font-mono text-sm font-bold text-white mt-1">
                    {active?.breakevenArmed
                      ? tradeLevels.entryPrice.toFixed(2)
                      : tradeLevels.slPrice.toFixed(2)}
                  </div>
                  {tradeLevels.lotScale != null && tradeLevels.lotScale < 1 && !active?.breakevenArmed && (
                    <button
                      type="button"
                      onClick={() => setLotSlPips(tradeLevels.slPips)}
                      title="Guna SL dinamik dalam Kalkulator Lot"
                      className="mt-1.5 w-full text-left px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-[10px] font-mono text-amber-200 hover:bg-amber-500/25 transition-colors"
                    >
                      🛡️ Lot Dinamik: {tradeLevels.lotScale.toFixed(2)}×
                    </button>
                  )}
                </div>

                <div className="rounded-lg p-2.5 bg-[#00E676]/10 border border-[#00E676]/35">
                  <div className="flex items-center justify-between text-[10px] text-[#00E676] font-semibold">
                    <span>{active?.breakevenArmed ? 'TP1 · BE ✓' : `TP1 (BE @ +${tradeLevels.beTriggerPips ?? 45}p)`}</span>
                    <span className="font-mono">+{tradeLevels.tp1Pips} pip</span>
                  </div>
                  <div className="font-mono text-sm font-bold text-white mt-1">
                    {tradeLevels.tp1Price.toFixed(2)}
                  </div>
                </div>

                <div className="rounded-lg p-2.5 bg-[#00E676]/10 border border-[#00E676]/35">
                  <div className="flex items-center justify-between text-[10px] text-[#00E676] font-semibold">
                    <span>TP2</span>
                    <span className="font-mono">+{tradeLevels.tp2Pips} pip</span>
                  </div>
                  <div className="font-mono text-sm font-bold text-white mt-1">
                    {tradeLevels.tp2Price.toFixed(2)}
                  </div>
                </div>

                <div className="rounded-lg p-2.5 bg-[#00E676]/15 border border-[#00E676]/50">
                  <div className="flex items-center justify-between text-[10px] text-[#00E676] font-semibold">
                    <span>TP3</span>
                    <span className="font-mono">+{tradeLevels.tp3Pips} pip</span>
                  </div>
                  <div className="font-mono text-sm font-bold text-white mt-1">
                    {tradeLevels.tp3Price.toFixed(2)}
                  </div>
                </div>
              </div>

              <div className="text-[11px] text-slate-500 flex items-center justify-between pt-0.5">
                <span>{t.riskTargetFooter}</span>
                <span>USD {config.usdPerPip.toFixed(2)}/pip</span>
              </div>
            </div>

            {/* PANEL 3: FIXED MYT KILLZONES */}
            <div className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Radio className="w-4 h-4 text-[#00E676]" />
                  <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                    {t.killzoneTitle}
                  </h2>
                </div>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase ${
                    killzoneInfo.activeWindow
                      ? 'bg-[#00E676]/20 text-[#00E676] border border-[#00E676]/40'
                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/35'
                  }`}
                >
                  {killzoneInfo.activeWindow ? `${killzoneInfo.activeWindow.name} ${t.activeSuffix}` : 'CLOSED'}
                </span>
              </div>

              <div className="space-y-2">
                {killzoneInfo.windows.map((kz) => (
                  <div
                    key={kz.id}
                    className={`flex items-center justify-between px-3 py-2 rounded-lg border text-xs ${
                      kz.isActive
                        ? 'bg-[#00E676]/12 border-[#00E676]/50 text-white'
                        : 'bg-[#080B0F] border-[#151D27] text-slate-400'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          kz.isActive ? 'bg-[#00E676] animate-pulse' : 'bg-slate-600'
                        }`}
                      />
                      <span className="font-semibold">{kz.name}</span>
                    </div>
                    <span className="font-mono text-[11px]">{kz.label}</span>
                  </div>
                ))}
              </div>

              <div className="pt-1">
                <div className="relative h-2 bg-[#141B24] rounded-full overflow-hidden">
                  {killzoneInfo.windows.map((kz) => (
                    <div
                      key={kz.id}
                      className={`absolute top-0 bottom-0 ${
                        kz.isActive ? 'bg-[#00E676]' : 'bg-[#00E676]/30'
                      }`}
                      style={{
                        left: `${(kz.startHour / 24) * 100}%`,
                        width: `${((kz.endHour - kz.startHour) / 24) * 100}%`,
                      }}
                    />
                  ))}
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_6px_#fff]"
                    style={{ left: `${(killzoneInfo.mytHourDecimal / 24) * 100}%` }}
                  />
                </div>
                <div className="flex justify-between text-[10px] font-mono text-slate-500 mt-1">
                  <span>00:00</span>
                  <span>08:00</span>
                  <span>15:00</span>
                  <span>21:00</span>
                  <span>24:00</span>
                </div>
              </div>
            </div>
          </div>
        </section>
          </>
        )}

        {/* TAB 2: PERFORMANCE METRICS & CARD-ROW SIGNAL HISTORY */}
        {activeTab === 'history' && (
        <section className="aurix-history bg-[#0B0F14] border border-[#1B2430] rounded-xl p-3 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#00E676]" />
              <h2 className="text-sm sm:text-base font-bold text-white">
                {t.perfHistoryTitle}
              </h2>
              <span className="text-[11px] text-slate-500 hidden sm:inline">
                {t.perfHistorySub}
              </span>
            </div>

            <div className="flex flex-wrap max-sm:w-full items-center gap-2">
              <div className="aurix-filter inline-flex items-center bg-[#080B0F] border border-[#1B2430] rounded-lg p-1 gap-1">
                {(['Hari', 'Minggu', 'Bulan', 'Semua'] as HistoryPeriodFilter[]).map((p) => {
                  const active = periodFilter === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPeriodFilter(p)}
                      className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#00E676] text-[#05070A]'
                          : 'text-slate-300 hover:text-white hover:bg-[#141C26]'
                      }`}
                    >
                      {t.periodLabels[p]}
                    </button>
                  );
                })}
              </div>

              <div className="aurix-filter inline-flex items-center bg-[#080B0F] border border-[#1B2430] rounded-lg p-1 gap-1">
                <Filter className="w-3.5 h-3.5 text-slate-500 ml-1.5 mr-0.5" />
                {(['Semua', 'BUY', 'SELL'] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => setDirectionFilter(dir)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                      directionFilter === dir
                        ? dir === 'BUY'
                          ? 'bg-blue-600 text-white'
                          : dir === 'SELL'
                            ? 'bg-red-600 text-white'
                            : 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {dir === 'Semua' ? t.dirAllLabel : dir}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* KPI Summary Row */}
          <div className="aurix-metrics grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 sm:gap-2.5">
            <div className="bg-[#080B0F] border border-[#1B2430] rounded-lg p-3">
              <div className="text-[11px] text-slate-400">Win Rate</div>
              <div className="text-xl font-black font-mono text-[#00E676] mt-0.5">
                {perfStats.totalSignals ? perfStats.winRate.toFixed(1) + '%' : '—'}
              </div>
            </div>

            <div className="bg-[#080B0F] border border-[#1B2430] rounded-lg p-3">
              <div className="text-[11px] text-slate-400">Total Signals</div>
              <div className="text-xl font-black font-mono text-white mt-0.5">
                {perfStats.totalSignals}
              </div>
            </div>

            <div className="bg-[#080B0F] border border-[#1B2430] rounded-lg p-3">
              <div className="text-[11px] text-slate-400">Net Pips</div>
              <div
                className={`text-xl font-black font-mono mt-0.5 ${
                  perfStats.netPips >= 0 ? 'text-[#00E676]' : 'text-rose-400'
                }`}
              >
                {perfStats.netPips > 0 ? '+' : ''}
                {perfStats.netPips.toFixed(1)}
              </div>
            </div>

            <div className="bg-[#080B0F] border border-[#00E676]/25 rounded-lg p-3">
              <div className="text-[11px] text-slate-400">TP Hit</div>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <span className="text-xl font-black font-mono text-[#00E676]">
                  {perfStats.tpHitCount}
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  ({perfStats.tpHitPct.toFixed(0)}%)
                </span>
              </div>
            </div>

            <div className="bg-[#080B0F] border border-amber-500/25 rounded-lg p-3">
              <div className="text-[11px] text-slate-400">Breakeven</div>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <span className="text-xl font-black font-mono text-amber-300">
                  {perfStats.breakevenCount}
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  ({perfStats.breakevenPct.toFixed(0)}%)
                </span>
              </div>
            </div>

            <div className="bg-[#080B0F] border border-rose-500/25 rounded-lg p-3">
              <div className="text-[11px] text-slate-400">Stop Loss</div>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <span className="text-xl font-black font-mono text-rose-400">
                  {perfStats.stopLossCount}
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  ({perfStats.stopLossPct.toFixed(0)}%)
                </span>
              </div>
            </div>
          </div>

          {/* Card-Row Signal History (Clean mobile & desktop list with A+/A/B grade badges) */}
          <div className="space-y-2">
            {displayedSignals.length === 0 ? (
              <div className="py-8 px-3 text-center text-sm sm:text-xs text-slate-400 bg-[#080B0F] border border-[#18202B] rounded-lg">
                {t.noSignalsFound}
              </div>
            ) : (
              displayedSignals.map((sig) => {
                const isBuy = sig.direction === 'BUY';
                const isWin = sig.pips > 0;
                const isLoss = sig.pips < 0;
                const grade = getSignalGrade(sig.confluenceScore);

                return (
                  <button
                    key={sig.id}
                    type="button"
                    onClick={() => setSelectedSignal(sig)}
                    className="aurix-record w-full text-left bg-[#080B0F] hover:bg-[#0E141D] border border-[#18202B] hover:border-[#00E676]/45 rounded-xl px-2.5 sm:px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer group"
                  >
                    {/* Left: BUY/SELL Square Badge + Details */}
                      <div className="flex items-start sm:items-center gap-2 sm:gap-3 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-lg flex items-center justify-center font-black text-xs shrink-0 border ${
                          isBuy
                            ? 'bg-blue-600/20 border-blue-500/50 text-blue-300'
                            : 'bg-red-600/20 border-red-500/50 text-red-300'
                        }`}
                      >
                        {sig.direction}
                      </div>

                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-xs sm:text-sm text-white">XAUUSD</span>
                          <span className="px-1.5 py-0.5 rounded bg-[#141C26] text-slate-300 font-mono text-[10px]">
                            M15
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
                              grade === 'A+'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                                : grade === 'A'
                                  ? 'bg-[#00E676]/15 text-[#00E676] border border-[#00E676]/35'
                                  : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {grade}
                          </span>
                          <span className="font-mono text-xs text-slate-200 font-semibold">
                            @ {sig.entryPrice.toFixed(2)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                          <span className="font-mono">{formatMytShort(sig.closedAtMs ?? sig.timestampMs)} MYT</span>
                          <span className="hidden sm:inline">·</span>
                          <span className="text-slate-300">
                            {sig.zoneLabel} ({sig.structureLabel})
                          </span>
                          <span className="hidden sm:inline">·</span>
                          <span className="hidden sm:inline">{sig.session}</span>
                        </div>
                      </div>
                    </div>

                    {/* Right: Outcome Pill + Pips */}
                    <div className="text-right shrink-0">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          isWin
                            ? 'bg-[#00E676]/15 text-[#00E676]'
                            : isLoss
                              ? 'bg-rose-500/15 text-rose-400'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {isWin ? `WIN · ${sig.outcome}` : isLoss ? 'LOSS' : 'BE'}
                      </span>
                      <div
                        className={`font-mono text-xs sm:text-sm font-bold mt-0.5 ${
                          isWin ? 'text-[#00E676]' : isLoss ? 'text-rose-400' : 'text-amber-300'
                        }`}
                      >
                        {sig.pips > 0 ? `+${sig.pips.toFixed(1)}` : sig.pips.toFixed(1)} pip
                      </div>
                      <div className="text-[10px] text-slate-500 group-hover:text-[#00E676] transition-colors mt-0.5">
                        {lang === 'en' ? 'View details ›' : 'Lihat butiran ›'}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>
        )}

        {/* TAB 3: SMART LOT MANAGER */}
        {activeTab === 'lot' && (
          <section className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#18202B] pb-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-[#00E676]" />
                  <h2 className="text-sm sm:text-base font-bold uppercase tracking-wider text-white">
                    SMART LOT MANAGER
                  </h2>
                </div>
                <p className="text-xs sm:text-sm text-slate-400 max-w-2xl">
                  {lotAccountMode === 'cent' ? (
                    lang === 'en' ? (
                      <>
                        Cent Account mode: enter capital in <strong className="text-white">cents</strong> (e.g.{' '}
                        <strong className="text-[#00E676]">2400¢ = $24</strong>). Uses{' '}
                        <strong className="text-white">{lotSlPips}-pip SL</strong> &amp;{' '}
                        <strong className="text-[#00E676]">2:1 R:R ({lotSlPips * 2}-pip TP)</strong> (1.00 cent lot = 10¢/pip).
                      </>
                    ) : (
                      <>
                        Mod Akaun Sen: masukkan modal dalam <strong className="text-white">sen</strong> (cth:{' '}
                        <strong className="text-[#00E676]">2400 sen = $24</strong>). Menggunakan{' '}
                        <strong className="text-white">SL {lotSlPips} pip</strong> &amp;{' '}
                        <strong className="text-[#00E676]">R:R 2:1 (TP {lotSlPips * 2} pip)</strong> (1.00 lot sen = 10 sen/pip).
                      </>
                    )
                  ) : lang === 'en' ? (
                    <>
                      Calculate the exact lot size to use based on your account capital and risk tolerance.
                      Formula uses a strict <strong className="text-white">{lotSlPips}-pip Stop Loss</strong>{' '}
                      (XAU/USD standard: 1.00 lot = ${(config.usdPerPip * 100).toFixed(2)}/pip).
                    </>
                  ) : (
                    <>
                      Kira saiz lot tepat mengikut modal akaun dan tahap risiko anda. Formula menggunakan{' '}
                      <strong className="text-white">Stop Loss {lotSlPips} pip</strong> (standard XAU/USD:
                      1.00 lot = ${(config.usdPerPip * 100).toFixed(2)}/pip).
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Account Mode Toggle: Standard USD vs Cent Account */}
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#080B0F] border border-[#1B2430]">
                  {(
                    [
                      { id: 'standard', label: 'Standard ($)' },
                      { id: 'cent', label: lang === 'en' ? 'Cent (¢)' : 'Akaun Sen (¢)' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setLotAccountMode(m.id);
                        safeStorageSet('aurix_lot_acct_mode', m.id);
                        if (m.id === 'cent' && Number(lotCapitalInput) === 1000) setLotCapitalInput('2400');
                        if (m.id === 'standard' && Number(lotCapitalInput) === 2400) setLotCapitalInput('1000');
                      }}
                      className={`px-3 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                        lotAccountMode === m.id
                          ? 'bg-[#00E676] text-[#05070A]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {/* SL Pips Selector */}
                <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#080B0F] border border-[#1B2430]">
                  {[30, 40, 60].map((slVal) => (
                    <button
                      key={slVal}
                      type="button"
                      onClick={() => setLotSlPips(slVal)}
                      className={`px-3 py-1 rounded-md text-xs font-mono font-bold transition-colors cursor-pointer ${
                        lotSlPips === slVal
                          ? 'bg-[#00E676] text-[#05070A]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      SL {slVal}p
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Calculator Card */}
              <div className="lg:col-span-6 bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 sm:p-5 space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="smart-lot-capital"
                    className="block text-[11px] font-bold uppercase tracking-wider text-slate-400"
                  >
                    {lotAccountMode === 'cent'
                      ? lang === 'en'
                        ? `CENT CAPITAL (¢) — ≈ $${(Number(lotCapitalInput || 0) / 100).toFixed(2)} USD`
                        : `MODAL AKAUN SEN (¢) — ≈ $${(Number(lotCapitalInput || 0) / 100).toFixed(2)} USD`
                      : lang === 'en'
                        ? 'ACCOUNT CAPITAL ($)'
                        : 'MODAL AKAUN ($)'}
                  </label>
                  <input
                    id="smart-lot-capital"
                    type="number"
                    min="0"
                    step={lotAccountMode === 'cent' ? '100' : '10'}
                    value={lotCapitalInput}
                    onChange={(e) => setLotCapitalInput(e.target.value)}
                    placeholder={lotAccountMode === 'cent' ? '2400' : '1000'}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-white font-mono text-base"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {(lotAccountMode === 'cent' ? [1000, 2400, 5000, 10000, 25000] : [100, 300, 500, 1000, 5000]).map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setLotCapitalInput(String(amt))}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition-colors cursor-pointer ${
                          Number(lotCapitalInput) === amt
                            ? 'bg-[#00E676]/15 border-[#00E676]/60 text-[#00E676] font-bold'
                            : 'bg-[#0D131B] border-[#1E293B] text-slate-400 hover:text-white'
                        }`}
                      >
                        {lotAccountMode === 'cent' ? `${amt.toLocaleString()}¢ ($${amt / 100})` : `$${amt.toLocaleString()}`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="smart-lot-risk"
                    className="block text-[11px] font-bold uppercase tracking-wider text-slate-400"
                  >
                    {lang === 'en' ? 'RISK LEVEL' : 'TAHAP RISIKO'}
                  </label>
                  <select
                    id="smart-lot-risk"
                    value={lotRiskTier}
                    onChange={(e) => setLotRiskTier(e.target.value as RiskTierId)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-white text-sm font-medium cursor-pointer"
                  >
                    {RISK_TIERS.map((r) => (
                      <option key={r.id} value={r.id}>
                        {lang === 'en' ? r.labelEn : r.labelBm}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Recommended Lot Size Display Box */}
                <div className="rounded-xl p-5 bg-[#05070A] border border-[#00E676]/40 text-center space-y-1.5 shadow-[0_0_24px_rgba(0,230,118,0.08)]">
                  <div className="text-[11px] font-bold uppercase tracking-widest text-[#00E676]">
                    {lotAccountMode === 'cent'
                      ? lang === 'en'
                        ? 'RECOMMENDED CENT LOT'
                        : 'SAIZ LOT SEN DISYORKAN'
                      : lang === 'en'
                        ? 'RECOMMENDED LOT SIZE'
                        : 'SAIZ LOT DISYORKAN'}
                  </div>
                  <div className="text-4xl sm:text-5xl font-black font-mono text-white tracking-tight">
                    {lotCalc.recommendedLot.toFixed(2)}
                  </div>
                  <div className="text-xs text-slate-400">
                    {!lotCalc.valid
                      ? lang === 'en'
                        ? 'Enter capital to calculate.'
                        : 'Masukkan modal untuk mengira.'
                      : lotCalc.recommendedLot < 0.01
                        ? lang === 'en'
                          ? `Capital too small for ${lotSlPips}-pip SL at ${lotCalc.tier.pct}% risk (min 0.01 lot).`
                          : `Modal terlalu kecil untuk SL ${lotSlPips} pip pada risiko ${lotCalc.tier.pct}% (min 0.01 lot).`
                        : lotCalc.isCent
                          ? lang === 'en'
                            ? `Max risk ${Math.round(lotCalc.riskUnits)}¢ ($${lotCalc.riskUsd.toFixed(2)} · ${lotCalc.tier.pct}%) · ${lotCalc.unitPerPipActual.toFixed(1)}¢/pip`
                            : `Risiko maks ${Math.round(lotCalc.riskUnits)} sen ($${lotCalc.riskUsd.toFixed(2)} · ${lotCalc.tier.pct}%) · ${lotCalc.unitPerPipActual.toFixed(1)} sen/pip`
                          : lang === 'en'
                            ? `Max risk $${lotCalc.riskUsd.toFixed(2)} (${lotCalc.tier.pct}%) · $${lotCalc.usdPerPipActual.toFixed(2)}/pip`
                            : `Risiko maks $${lotCalc.riskUsd.toFixed(2)} (${lotCalc.tier.pct}%) · $${lotCalc.usdPerPipActual.toFixed(2)}/pip`}
                  </div>
                </div>

                {lotCalc.tier.pct >= 10 && (
                  <div className="rounded-lg bg-amber-500/10 border border-amber-500/35 px-3 py-2 text-[11px] text-amber-200">
                    {lang === 'en'
                      ? `Risk Guardian: 10% risk per trade means 2 consecutive SLs = -20% (-$${lotCalc.dailyLimitUsd.toFixed(2)}). Stop trading for the day if Daily Loss Limit is hit.`
                      : `Risk Guardian: Risiko 10% setiap entry bermaksud 2 SL berturut-turut = -20% (-$${lotCalc.dailyLimitUsd.toFixed(2)}). Wajib berhenti hari itu jika Had Kerugian Harian tercapai.`}
                  </div>
                )}
              </div>

              {/* Right Breakdown & Tier Comparison */}
              <div className="lg:col-span-6 space-y-4">
                <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    {lang === 'en' ? 'Risk Tier Comparison' : 'Perbandingan Tahap Risiko'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {lotCalc.tierLots.map((item) => {
                      const selected = item.id === lotRiskTier;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setLotRiskTier(item.id)}
                          className={`text-left rounded-xl p-3 border transition-all cursor-pointer ${
                            selected
                              ? 'bg-[#00E676]/12 border-[#00E676]/60'
                              : 'bg-[#05070A] border-[#1B2430] hover:border-slate-600'
                          }`}
                        >
                          <div className="text-[11px] font-bold text-slate-300">
                            {lang === 'en' ? item.shortEn : item.shortBm}
                          </div>
                          <div className="text-2xl font-black font-mono text-white mt-1">
                            {item.lot.toFixed(2)}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                            {lotCalc.isCent
                              ? `${Math.round(item.riskUnits)}¢ ($${item.riskUsd.toFixed(2)})`
                              : `${lang === 'en' ? 'Risk' : 'Risiko'}: $${item.riskUsd.toFixed(2)}`}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Risk Guardian: 2:1 R:R Target & Daily Loss Guard (2 SL) */}
                <div className="bg-[#080B0F] border border-[#00E676]/30 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-[#00E676]">
                      {lang === 'en' ? 'Risk Guardian · 2:1 R:R & Daily Limit' : 'Risk Guardian · Sasaran R:R 2:1 & Had Harian'}
                    </div>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#00E676]/15 text-[#00E676]">
                      Breakeven 33.3%
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono">
                    <div className="rounded-lg p-3 bg-rose-500/10 border border-rose-500/35">
                      <div className="text-[10px] text-rose-300 font-bold">
                        {lang === 'en' ? `1× SL (-${lotSlPips}p)` : `1× SL (-${lotSlPips}p)`}
                      </div>
                      <div className="text-sm font-black text-white mt-1">
                        {lotCalc.isCent
                          ? `-${Math.round(lotCalc.unitPerPipActual * lotSlPips)}¢`
                          : `-$${(lotCalc.usdPerPipActual * lotSlPips).toFixed(2)}`}
                      </div>
                      {lotCalc.isCent && (
                        <div className="text-[10px] text-rose-300/80">
                          -${(lotCalc.usdPerPipActual * lotSlPips).toFixed(2)} USD
                        </div>
                      )}
                    </div>
                    <div className="rounded-lg p-3 bg-[#00E676]/12 border border-[#00E676]/45">
                      <div className="text-[10px] text-[#00E676] font-bold">
                        TP 2:1 (+{lotCalc.rr2Pips}p)
                      </div>
                      <div className="text-sm font-black text-white mt-1">
                        {lotCalc.isCent ? `+${Math.round(lotCalc.rr2Units)}¢` : `+$${lotCalc.rr2Usd.toFixed(2)}`}
                      </div>
                      {lotCalc.isCent && (
                        <div className="text-[10px] text-[#00E676]/85">+${lotCalc.rr2Usd.toFixed(2)} USD</div>
                      )}
                    </div>
                    <div className="rounded-lg p-3 bg-amber-500/10 border border-amber-500/35">
                      <div className="text-[10px] text-amber-300 font-bold">
                        {lang === 'en' ? 'Daily Stop (2 SL)' : 'Had Harian (2 SL)'}
                      </div>
                      <div className="text-sm font-black text-white mt-1">
                        {lotCalc.isCent
                          ? `-${Math.round(lotCalc.dailyLimitUnits)}¢`
                          : `-$${lotCalc.dailyLimitUsd.toFixed(2)}`}
                      </div>
                      {lotCalc.isCent && (
                        <div className="text-[10px] text-amber-300/80">-${lotCalc.dailyLimitUsd.toFixed(2)} USD</div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 space-y-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    {lang === 'en'
                      ? 'Projected Payout at Signal TP1 / TP2 / TP3'
                      : 'Unjuran Pulangan pada TP1 / TP2 / TP3 Isyarat'}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono">
                    <div className="rounded-lg p-3 bg-rose-500/10 border border-rose-500/35">
                      <div className="text-[10px] text-rose-300 font-bold">SL (-{lotSlPips}p)</div>
                      <div className="text-sm font-black text-white mt-1">
                        -${(lotCalc.usdPerPipActual * lotSlPips).toFixed(2)}
                      </div>
                    </div>
                    <div className="rounded-lg p-3 bg-[#00E676]/10 border border-[#00E676]/30">
                      <div className="text-[10px] text-[#00E676] font-bold">
                        TP1 (+{tradeLevels.tp1Pips}p)
                      </div>
                      <div className="text-sm font-black text-white mt-1">
                        +${lotCalc.tp1Usd.toFixed(2)}
                      </div>
                    </div>
                    <div className="rounded-lg p-3 bg-[#00E676]/12 border border-[#00E676]/40">
                      <div className="text-[10px] text-[#00E676] font-bold">
                        TP2 (+{tradeLevels.tp2Pips}p)
                      </div>
                      <div className="text-sm font-black text-white mt-1">
                        +${lotCalc.tp2Usd.toFixed(2)}
                      </div>
                    </div>
                    <div className="rounded-lg p-3 bg-[#00E676]/15 border border-[#00E676]/55">
                      <div className="text-[10px] text-[#00E676] font-bold">
                        TP3 (+{tradeLevels.tp3Pips}p)
                      </div>
                      <div className="text-sm font-black text-white mt-1">
                        +${lotCalc.tp3Usd.toFixed(2)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* SECTION 2: PERFORMANCE (OVERALL PERFORMANCE) */}
        {activeTab === 'performance' && (
          <div className="space-y-4">
            <section className="aurix-performance bg-[#0B0F14] border border-[#1B2430] rounded-xl p-3 sm:p-6 space-y-4 sm:space-y-5">
              {/* Header + Period Filter Pills */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#00E676]" />
                  <h2 className="text-sm sm:text-base font-bold uppercase tracking-wider text-white">
                    {lang === 'en' ? 'OVERALL PERFORMANCE' : 'PRESTASI KESELURUHAN'}
                  </h2>
                </div>

                <div className="aurix-filter inline-flex items-center bg-[#080B0F] border border-[#1B2430] rounded-full p-1 gap-1">
                  {(['Hari', 'Minggu', 'Bulan', 'Semua'] as HistoryPeriodFilter[]).map((pKey) => {
                    const active = periodFilter === pKey;
                    return (
                      <button
                        key={pKey}
                        type="button"
                        onClick={() => setPeriodFilter(pKey)}
                        className={`px-3.5 py-1 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#00E676] text-[#05070A]'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {t.periodLabels[pKey]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Donut Win Rate Ring + TP Hits / Break-Even / Stop Loss Breakdown */}
              <div className="flex flex-col min-[420px]:flex-row items-center gap-4 sm:gap-6 bg-[#080B0F] border border-[#18202B] rounded-xl p-3 sm:p-5">
                {(() => {
                  const r = 46;
                  const circ = 2 * Math.PI * r;
                  const pct = Math.max(0, Math.min(100, perfStats.winRate));
                  const dashOffset = circ * (1 - pct / 100);
                  return (
                    <div className="relative w-28 h-28 shrink-0 flex items-center justify-center">
                      <svg className="w-full h-full -rotate-90" viewBox="0 0 112 112">
                        <circle
                          cx="56"
                          cy="56"
                          r={r}
                          fill="none"
                          stroke="#18202B"
                          strokeWidth="10"
                        />
                        <circle
                          cx="56"
                          cy="56"
                          r={r}
                          fill="none"
                          stroke="#00E676"
                          strokeWidth="10"
                          strokeLinecap="round"
                          strokeDasharray={circ}
                          strokeDashoffset={dashOffset}
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-xl font-black font-mono text-white">
                          {perfStats.totalSignals ? perfStats.winRate.toFixed(0) + '%' : '—'}
                        </span>
                        <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                          WIN RATE
                        </span>
                      </div>
                    </div>
                  );
                })()}

                <div className="flex-1 w-full space-y-2.5 text-[13px] sm:text-xs">
                  <div className="flex items-center justify-between border-b border-[#141C26] pb-2">
                    <span className="inline-flex items-center gap-2 text-slate-200 font-medium">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#00E676]" />
                      TP Hits
                    </span>
                    <span className="font-mono font-bold text-[#00E676]">
                      {perfStats.tpHitCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b border-[#141C26] pb-2">
                    <span className="inline-flex items-center gap-2 text-slate-200 font-medium">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                      Break-Even
                    </span>
                    <span className="font-mono font-bold text-amber-300">
                      {perfStats.breakevenCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-b border-[#141C26] pb-2">
                    <span className="inline-flex items-center gap-2 text-slate-200 font-medium">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                      Stop Loss
                    </span>
                    <span className="font-mono font-bold text-rose-400">
                      {perfStats.stopLossCount}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono pt-0.5">
                    {perfStats.totalSignals}{' '}
                    {lang === 'en' ? 'signals recorded' : 'isyarat direkodkan'}
                  </div>
                </div>
              </div>

              {/* Combined WIN RATE % Line + PIPS / DAY Bar Chart */}
              <div className="bg-[#080B0F] border border-[#18202B] rounded-xl p-4 space-y-3">
                {(() => {
                  const W = 720;
                  const H = 220;
                  const padL = 42;
                  const padR = 18;
                  const padT = 18;
                  const padB = 28;
                  const plotW = W - padL - padR;
                  const plotH = H - padT - padB;
                  const pts = dailyPerfSeries;
                  const maxAbsPips = Math.max(40, ...pts.map((d) => Math.abs(d.netPips)));
                  const stepX = pts.length > 0 ? plotW / pts.length : plotW;

                  const linePoints = pts
                    .map((d, i) => {
                      const cx = padL + i * stepX + stepX * 0.5;
                      const cy = padT + (1 - Math.min(100, Math.max(0, d.winRate)) / 100) * plotH;
                      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
                    })
                    .join(' ');

                  const areaPath =
                    pts.length > 0
                      ? `M ${(padL + stepX * 0.5).toFixed(1)},${(padT + plotH).toFixed(1)} ` +
                        pts
                          .map((d, i) => {
                            const cx = padL + i * stepX + stepX * 0.5;
                            const cy = padT + (1 - Math.min(100, Math.max(0, d.winRate)) / 100) * plotH;
                            return `L ${cx.toFixed(1)},${cy.toFixed(1)}`;
                          })
                          .join(' ') +
                        ` L ${(padL + (pts.length - 1) * stepX + stepX * 0.5).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
                      : '';

                  return (
                    <div className="w-full overflow-x-auto">
                      <svg
                        viewBox={`0 0 ${W} ${H}`}
                        className="w-full min-w-[460px] h-56 select-none"
                      >
                        <defs>
                          <linearGradient id="wrAreaGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#00E676" stopOpacity="0.22" />
                            <stop offset="100%" stopColor="#00E676" stopOpacity="0.0" />
                          </linearGradient>
                        </defs>

                        {[0, 25, 50, 75, 100].map((pctTick) => {
                          const y = padT + (1 - pctTick / 100) * plotH;
                          return (
                            <g key={pctTick}>
                              <line
                                x1={padL}
                                y1={y}
                                x2={W - padR}
                                y2={y}
                                stroke="rgba(148,163,184,0.12)"
                                strokeDasharray="3 3"
                              />
                              <text
                                x={padL - 8}
                                y={y + 3}
                                textAnchor="end"
                                fill="#64748B"
                                fontSize="10"
                                fontFamily="monospace"
                              >
                                {pctTick}%
                              </text>
                            </g>
                          );
                        })}

                        {/* PIPS / DAY Bars */}
                        {pts.map((d, i) => {
                          const cx = padL + i * stepX + stepX * 0.5;
                          const barW = Math.min(28, stepX * 0.34);
                          const ratio = Math.min(1, Math.abs(d.netPips) / maxAbsPips);
                          const barH = Math.max(8, ratio * plotH * 0.85);
                          const barY = padT + plotH - barH;
                          const isPos = d.netPips >= 0;
                          return (
                            <g key={d.label}>
                              <rect
                                x={cx - barW / 2}
                                y={barY}
                                width={barW}
                                height={barH}
                                rx="4"
                                fill={isPos ? 'rgba(0, 230, 118, 0.28)' : 'rgba(244, 63, 94, 0.3)'}
                                stroke={isPos ? '#00E676' : '#F43F5E'}
                                strokeWidth="1"
                              >
                                <title>{`${d.label}: Win Rate ${d.winRate}% · ${d.netPips >= 0 ? '+' : ''}${d.netPips} pips (${d.total} signals)`}</title>
                              </rect>
                              <text
                                x={cx}
                                y={H - 8}
                                textAnchor="middle"
                                fill="#94A3B8"
                                fontSize="10"
                                fontFamily="monospace"
                              >
                                {d.label}
                              </text>
                            </g>
                          );
                        })}

                        {/* WIN RATE % Area & Line */}
                        {areaPath && <path d={areaPath} fill="url(#wrAreaGrad)" />}
                        {pts.length > 1 && (
                          <polyline
                            fill="none"
                            stroke="#00E676"
                            strokeWidth="2.4"
                            strokeLinejoin="round"
                            strokeLinecap="round"
                            points={linePoints}
                          />
                        )}
                        {pts.map((d, i) => {
                          const cx = padL + i * stepX + stepX * 0.5;
                          const cy = padT + (1 - Math.min(100, Math.max(0, d.winRate)) / 100) * plotH;
                          return (
                            <circle
                              key={`dot-${d.label}`}
                              cx={cx}
                              cy={cy}
                              r="4"
                              fill="#05070A"
                              stroke="#00E676"
                              strokeWidth="2.2"
                            >
                              <title>{`${d.label}: Win Rate ${d.winRate}% · ${d.netPips >= 0 ? '+' : ''}${d.netPips} pips`}</title>
                            </circle>
                          );
                        })}
                      </svg>
                    </div>
                  );
                })()}

                <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-3.5 h-0.5 bg-[#00E676] inline-block" />
                    WIN RATE %
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#00E676]/30 border border-[#00E676] inline-block" />
                    PIPS / DAY
                  </span>
                </div>
              </div>

              {/* 3 Bottom Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 text-center">
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                    TOTAL SIGNALS
                  </div>
                  <div className="text-2xl font-black font-mono text-white mt-1">
                    {perfStats.totalSignals}
                  </div>
                </div>
                <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 text-center">
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                    WIN RATE
                  </div>
                  <div className="text-2xl font-black font-mono text-[#00E676] mt-1">
                    {perfStats.totalSignals ? perfStats.winRate.toFixed(1) + '%' : '—'}
                  </div>
                </div>
                <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 text-center">
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                    NET PIPS
                  </div>
                  <div
                    className={`text-2xl font-black font-mono mt-1 ${
                      perfStats.netPips >= 0 ? 'text-[#00E676]' : 'text-rose-400'
                    }`}
                  >
                    {perfStats.netPips > 0 ? '+' : ''}
                    {perfStats.netPips.toFixed(1)}
                  </div>
                </div>
              </div>
            </section>

          </div>
        )}

        {activeTab === 'news' && (
          <section className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2"><Calendar className="w-4 h-4 text-[#00E676]" /><h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-white">KALENDAR EKONOMI AS · WAKTU MYT</h3></div>
              <span className="text-[10.5px] font-mono text-slate-500">{book?.news?.source ?? 'Sumber belum disambungkan'}</span>
            </div>
            {book?.news?.updatedAtMs ? <p className="text-[11px] text-slate-500">Dikemas kini: {formatMytShort(book.news.updatedAtMs)} MYT · Masa acara ditukar daripada UTC.</p> : null}
            {highImpactUsdNews.length ? <div className="divide-y divide-[#151D27] border border-[#18202B] rounded-xl overflow-hidden">
              {highImpactUsdNews.map((item) => (
                <button key={item.id} type="button" onClick={() => setSelectedNewsId(item.id)} className={'w-full text-left px-3.5 py-3 flex flex-wrap items-center justify-between gap-2 transition-colors ' + (item.id === selectedNewsItem?.id ? 'bg-[#101824] border-l-2 border-l-[#00E676]' : 'bg-[#080B0F]')}>
                  <div><div className="text-xs sm:text-sm font-bold text-white">{item.title}</div><div className="text-[11px] text-slate-400 mt-0.5">Sebelum {item.previous ?? '—'} · Ramalan {item.estimate ?? '—'} · Sebenar {item.actual ?? '—'} {item.unit ?? ''}</div></div>
                  <span className="text-[11px] font-mono text-slate-400">{formatMytShort(Date.parse(item.dateUtc))} MYT · {item.impact}</span>
                </button>
              ))}
            </div> : <p className="rounded-lg bg-[#080B0F] p-4 text-sm text-slate-300">{book?.news?.unavailable === 'provider_not_configured' ? 'Sumber kalendar belum dipasang. News AI tidak akan memaparkan angka rekaan.' : 'Data kalendar belum tersedia. Cuba semula apabila sambungan dipulihkan.'}</p>}
            <p className="text-[11px] text-slate-500">Sumber: <a href="https://site.financialmodelingprep.com/developer/docs/stable/economics-calendar" target="_blank" rel="noreferrer" className="text-slate-300 underline">Financial Modeling Prep</a>. Ini kalendar keluaran ekonomi, bukan suapan artikel berita.</p>
          </section>
        )}

        {activeTab === 'news-ai' && (
          <NewsPlaybookPanel
            events={book?.news?.events ?? []}
            source={book?.news?.source ?? null}
            updatedAtMs={book?.news?.updatedAtMs ?? null}
            unavailable={book?.news?.unavailable}
            nearestSellZone={aiState.nearestSellZone}
            nearestBuyZone={aiState.nearestBuyZone}
            lastPrice={snapshot.lastPrice}
            h1Ema50={mtfTrends.find((t) => t.timeframe === 'H1')?.ema50 ?? null}
            dailyDeltaPct={dailyDeltaPct}
            asset={asset}
            council={councilResult}
            lang={lang}
            nowMs={book?.serverTime ?? snapshot.updatedAtMs}
          />
        )}
        {/* TAB 5: PERSONAL P&L CALENDAR */}
        {activeTab === 'pnl' && (
          <section className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#18202B] pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#00E676]" />
                  <h2 className="text-sm sm:text-base font-bold uppercase tracking-wider text-white">
                    {lang === 'en' ? 'PERSONAL P&L CALENDAR' : 'KALENDAR P&L PERIBADI'}
                  </h2>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  {lang === 'en'
                    ? 'Click any day on the calendar to log your daily XAU/USD profit or loss (saved on your device).'
                    : 'Klik mana-mana tarikh pada kalendar untuk merekod untung/rugi harian XAU/USD anda (disimpan dalam peranti).'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!live || !signalHistory.length} onClick={handleImportSignalsToPnl}
                  className="px-3 py-1.5 rounded-lg bg-[#121821] hover:bg-[#1B2430] border border-[#243142] text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  {lang === 'en' ? 'Sync from Signal History' : 'Isi daripada Sejarah Isyarat'}
                </button>
                <div className="inline-flex items-center bg-[#080B0F] border border-[#1B2430] rounded-lg p-1 gap-1 text-xs font-mono">
                  <button
                    type="button"
                    onClick={() => {
                      if (pnlCalMonth === 0) {
                        setPnlCalMonth(11);
                        setPnlCalYear((y) => y - 1);
                      } else {
                        setPnlCalMonth((m) => m - 1);
                      }
                    }}
                    className="px-2 py-1 rounded hover:bg-[#141C26] text-slate-300 cursor-pointer"
                  >
                    ‹
                  </button>
                  <span className="px-2 font-bold text-white min-w-[110px] text-center">
                    {new Date(Date.UTC(pnlCalYear, pnlCalMonth, 1)).toLocaleString(
                      lang === 'en' ? 'en-US' : 'ms-MY',
                      { month: 'short', year: 'numeric', timeZone: 'UTC' }
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (pnlCalMonth === 11) {
                        setPnlCalMonth(0);
                        setPnlCalYear((y) => y + 1);
                      } else {
                        setPnlCalMonth((m) => m + 1);
                      }
                    }}
                    className="px-2 py-1 rounded hover:bg-[#141C26] text-slate-300 cursor-pointer"
                  >
                    ›
                  </button>
                </div>
              </div>
            </div>

            {/* PIPS & P/L CALCULATOR (XAU/USD & NAS100 · Cent / Standard) */}
            {(() => {
              const lotVal = Number.parseFloat(pipCalcLot);
              const entryVal = Number.parseFloat(pipCalcEntry);
              const exitVal = Number.parseFloat(pipCalcExit);
              const valid =
                Number.isFinite(lotVal) &&
                lotVal > 0 &&
                Number.isFinite(entryVal) &&
                entryVal > 0 &&
                Number.isFinite(exitVal) &&
                exitVal > 0;
              const priceDiff = valid ? (pipCalcSide === 'BUY' ? exitVal - entryVal : entryVal - exitVal) : 0;
              const isNas = asset === 'NAS100';
              const pips = isNas ? priceDiff : priceDiff * 10;
              const rawContractValue = isNas ? priceDiff * lotVal * 1 : priceDiff * lotVal * 100;
              const isCent = lotAccountMode === 'cent';
              const pnlCent = isCent ? rawContractValue : rawContractValue * 100;
              const pnlUsd = isCent ? rawContractValue / 100 : rawContractValue;
              const isWin = pnlUsd >= 0;

              const applyCalcToPnlForm = (mode: 'replace' | 'add') => {
                if (!valid) return;
                const tradeLabel = `${pipCalcSide} ${lotVal} lot (${entryVal.toFixed(2)}→${exitVal.toFixed(2)}${isCent ? `, ${pnlCent >= 0 ? '+' : ''}${pnlCent.toFixed(2)} sen` : ''})`;
                if (mode === 'add') {
                  const curUsd = Number.parseFloat(pnlUsdInput) || 0;
                  const curPips = Number.parseFloat(pnlPipsInput) || 0;
                  const curTrades = Math.max(0, Number.parseInt(pnlTradesInput, 10) || 0);
                  setPnlUsdInput((curUsd + pnlUsd).toFixed(2));
                  setPnlPipsInput((curPips + pips).toFixed(1));
                  setPnlTradesInput(String(curTrades + 1));
                  setPnlNoteInput((prev) => (prev.trim() ? `${prev.trim()} | ${tradeLabel}` : tradeLabel));
                } else {
                  setPnlUsdInput(pnlUsd.toFixed(2));
                  setPnlPipsInput(pips.toFixed(1));
                  setPnlTradesInput('1');
                  setPnlNoteInput(tradeLabel);
                }
              };

              return (
                <div className="rounded-xl bg-[#080B0F] border border-[#1B2430] p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Calculator className="w-4 h-4 text-[#00E676]" />
                      <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-white">
                        {lang === 'en'
                          ? `PIPS & P/L CALCULATOR (${asset === 'NAS100' ? 'NAS100' : 'XAU/USD'})`
                          : `KALKULATOR PIPS & UNTUNG/RUGI (${asset === 'NAS100' ? 'NAS100' : 'XAU/USD'})`}
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="inline-flex p-0.5 rounded-lg bg-[#05070A] border border-[#1B2430]">
                        <button
                          type="button"
                          onClick={() => setPipCalcSide('BUY')}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                            pipCalcSide === 'BUY' ? 'bg-[#00E676] text-[#05070A]' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          BUY
                        </button>
                        <button
                          type="button"
                          onClick={() => setPipCalcSide('SELL')}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                            pipCalcSide === 'SELL' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          SELL
                        </button>
                      </div>

                      <div className="inline-flex p-0.5 rounded-lg bg-[#05070A] border border-[#1B2430]">
                        <button
                          type="button"
                          onClick={() => setLotAccountMode('cent')}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                            isCent ? 'bg-amber-400 text-[#05070A]' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {lang === 'en' ? 'Cent (¢)' : 'Akaun Sen (¢)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setLotAccountMode('standard')}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                            !isCent ? 'bg-sky-400 text-[#05070A]' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          Standard ($)
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10.5px] font-bold uppercase text-slate-400 mb-1">
                        {lang === 'en' ? 'Lot Size' : 'Saiz Lot'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={pipCalcLot}
                        onChange={(e) => setPipCalcLot(e.target.value)}
                        placeholder="0.03"
                        className="w-full px-3 py-2 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[10.5px] font-bold uppercase text-slate-400">
                          {lang === 'en' ? 'Entry Price' : 'Harga Entry'}
                        </label>
                        {snapshot.lastPrice > 0 && (
                          <button
                            type="button"
                            onClick={() => setPipCalcEntry(snapshot.lastPrice.toFixed(2))}
                            className="text-[10px] font-mono text-[#00E676] hover:underline cursor-pointer"
                          >
                            {lang === 'en' ? 'Use Spot' : 'Harga Semasa'}
                          </button>
                        )}
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        value={pipCalcEntry}
                        onChange={(e) => setPipCalcEntry(e.target.value)}
                        placeholder="cth: 3703.93"
                        className="w-full px-3 py-2 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] font-bold uppercase text-slate-400 mb-1">
                        {lang === 'en' ? 'TP / Close Price' : 'Harga TP / Tutup'}
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={pipCalcExit}
                        onChange={(e) => setPipCalcExit(e.target.value)}
                        placeholder="cth: 3692.55"
                        className="w-full px-3 py-2 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-xs font-mono text-white"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#05070A] border border-[#18202B] px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center gap-4 font-mono">
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">
                          {isNas ? 'Points' : 'Pips'}
                        </div>
                        <div className={`text-sm font-black ${!valid ? 'text-slate-500' : isWin ? 'text-[#00E676]' : 'text-rose-400'}`}>
                          {valid ? `${pips >= 0 ? '+' : ''}${pips.toFixed(1)} ${isNas ? 'pts' : 'pips'}` : '—'}
                        </div>
                      </div>

                      {isCent && (
                        <div>
                          <div className="text-[10px] uppercase text-amber-400/80">
                            {lang === 'en' ? 'P/L (Cent)' : 'Untung / Rugi (Sen)'}
                          </div>
                          <div className={`text-sm font-black ${!valid ? 'text-slate-500' : isWin ? 'text-amber-300' : 'text-rose-400'}`}>
                            {valid ? `${pnlCent >= 0 ? '+' : ''}${pnlCent.toFixed(2)} sen` : '—'}
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="text-[10px] uppercase text-slate-500">
                          {lang === 'en' ? 'P/L (USD)' : 'Untung / Rugi ($)'}
                        </div>
                        <div className={`text-sm font-black ${!valid ? 'text-slate-500' : isWin ? 'text-[#00E676]' : 'text-rose-400'}`}>
                          {valid ? `${pnlUsd >= 0 ? '+' : '-'}$${Math.abs(pnlUsd).toFixed(2)}` : '—'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!valid}
                        onClick={() => {
                          if (!valid) return;
                          handleAppendPnlTrade({
                            side: pipCalcSide,
                            lot: lotVal,
                            entry: entryVal,
                            exit: exitVal,
                            pips: Math.round(pips * 10) / 10,
                            pnlUsd: roundPrice(pnlUsd),
                            pnlCent: roundPrice(pnlCent),
                            isCent,
                          });
                          setPipCalcEntry('');
                          setPipCalcExit('');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#00E676] text-[#05070A] font-bold text-xs hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {lang === 'en' ? '+ Save Trade to Day' : '+ Simpan Trade ke Hari Ini'}
                      </button>
                      <button
                        type="button"
                        disabled={!valid}
                        onClick={() => applyCalcToPnlForm('replace')}
                        className="px-3 py-1.5 rounded-lg bg-[#121821] hover:bg-[#1B2430] border border-[#243142] text-slate-200 font-bold text-xs disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {lang === 'en' ? 'Fill Form Only' : 'Isi Borang Sahaja'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Monthly KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="bg-[#080B0F] border border-[#18202B] rounded-xl p-3">
                <div className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold">
                  {lang === 'en' ? 'Monthly Net P&L' : 'P&L Bersih Bulanan'}
                </div>
                <div
                  className={`text-xl font-black font-mono mt-0.5 ${
                    pnlMonthStats.netUsd >= 0 ? 'text-[#00E676]' : 'text-rose-400'
                  }`}
                >
                  {pnlMonthStats.netUsd >= 0 ? '+' : '-'}${Math.abs(pnlMonthStats.netUsd).toFixed(2)}
                </div>
              </div>
              <div className="bg-[#080B0F] border border-[#18202B] rounded-xl p-3">
                <div className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold">
                  {lang === 'en' ? 'Monthly Pips' : 'Pip Bulanan'}
                </div>
                <div
                  className={`text-xl font-black font-mono mt-0.5 ${
                    pnlMonthStats.netPips >= 0 ? 'text-[#00E676]' : 'text-rose-400'
                  }`}
                >
                  {pnlMonthStats.netPips >= 0 ? '+' : ''}
                  {pnlMonthStats.netPips.toFixed(1)}
                </div>
              </div>
              <div className="bg-[#080B0F] border border-[#18202B] rounded-xl p-3">
                <div className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold">
                  {lang === 'en' ? 'Win / Loss Days' : 'Hari Untung / Rugi'}
                </div>
                <div className="text-xl font-black font-mono mt-0.5">
                  <span className="text-[#00E676]">{pnlMonthStats.winDays}W</span>{' '}
                  <span className="text-slate-600">/</span>{' '}
                  <span className="text-rose-400">{pnlMonthStats.lossDays}L</span>
                </div>
              </div>
              <div className="bg-[#080B0F] border border-[#18202B] rounded-xl p-3">
                <div className="text-[10.5px] uppercase tracking-wider text-slate-400 font-semibold">
                  {lang === 'en' ? 'Trades Logged' : 'Jumlah Dagangan'}
                </div>
                <div className="text-xl font-black font-mono text-white mt-0.5">
                  {pnlMonthStats.totalTrades}
                </div>
              </div>
            </div>

            {/* Monthly Goal Progress Bar */}
            <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-3.5 sm:p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold uppercase tracking-wider text-slate-300">
                  {lang === 'en' ? 'MONTHLY GOAL' : 'SASARAN BULANAN'}
                </span>
                <div className="flex items-center gap-2 font-mono">
                  <span className="text-slate-400">{lang === 'en' ? 'Target ($):' : 'Sasaran ($):'}</span>
                  <input
                    type="number"
                    min="10"
                    step="50"
                    value={monthlyGoalUsd}
                    onChange={(e) => {
                      const val = Math.max(10, Number(e.target.value) || 0);
                      setMonthlyGoalUsd(val);
                      safeStorageSet('xau_cd_monthly_goal', String(val));
                    }}
                    className="w-24 px-2 py-1 rounded bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-right text-white font-mono text-xs"
                  />
                </div>
              </div>
              <div className="h-2 rounded-full bg-[#141C26] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#00E676] transition-all duration-300"
                  style={{
                    width: `${Math.min(100, Math.max(0, (pnlMonthStats.netUsd / Math.max(1, monthlyGoalUsd)) * 100))}%`,
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono">
                <span className={pnlMonthStats.netUsd >= 0 ? 'text-[#00E676] font-bold' : 'text-rose-400 font-bold'}>
                  ${pnlMonthStats.netUsd.toFixed(2)}
                </span>
                <span className="text-slate-400">
                  {Math.min(100, Math.max(0, (pnlMonthStats.netUsd / Math.max(1, monthlyGoalUsd)) * 100)).toFixed(1)}% · ${monthlyGoalUsd.toLocaleString()}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Calendar Grid */}
              <div className="lg:col-span-8 bg-[#080B0F] border border-[#1B2430] rounded-xl p-3 sm:p-4">
                <div className="grid grid-cols-7 gap-1.5 mb-2 text-center text-[10.5px] font-bold uppercase text-slate-500">
                  {(lang === 'en'
                    ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
                    : ['Ahd', 'Isn', 'Sel', 'Rab', 'Kha', 'Jum', 'Sab']
                  ).map((dLabel) => (
                    <div key={dLabel}>{dLabel}</div>
                  ))}
                </div>
                {(() => {
                  const firstDay = new Date(Date.UTC(pnlCalYear, pnlCalMonth, 1)).getUTCDay();
                  const daysInMonth = new Date(Date.UTC(pnlCalYear, pnlCalMonth + 1, 0)).getUTCDate();
                  const cells: Array<number | null> = [];
                  for (let i = 0; i < firstDay; i++) cells.push(null);
                  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
                  return (
                    <div className="grid grid-cols-7 gap-1.5">
                      {cells.map((dayNum, idx) => {
                        if (dayNum === null) {
                          return <div key={`empty-${idx}`} className="h-16 sm:h-20 rounded-lg bg-[#05070A]/40" />;
                        }
                        const key = `${pnlCalYear}-${String(pnlCalMonth + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
                        const rec = pnlEntries[key];
                        const isSel = selectedPnlDate === key;
                        const isProfit = rec && rec.pnlUsd > 0;
                        const isLoss = rec && rec.pnlUsd < 0;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => handleSelectPnlDate(key)}
                            className={`h-16 sm:h-20 p-1.5 rounded-lg border text-left flex flex-col justify-between transition-all cursor-pointer ${
                              isSel
                                ? 'ring-1 ring-[#00E676] border-[#00E676] bg-[#0F1B17]'
                                : isProfit
                                  ? 'bg-[#00E676]/12 border-[#00E676]/40 hover:border-[#00E676]'
                                  : isLoss
                                    ? 'bg-rose-500/12 border-rose-500/40 hover:border-rose-400'
                                    : 'bg-[#05070A] border-[#18202B] hover:border-slate-600'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[10.5px] font-mono">
                              <span className={isSel ? 'text-[#00E676] font-bold' : 'text-slate-400'}>
                                {dayNum}
                              </span>
                              {rec && (
                                <span className="text-[9px] text-slate-400 hidden sm:inline">
                                  {rec.trades}t
                                </span>
                              )}
                            </div>
                            {rec ? (
                              <div className="font-mono leading-tight">
                                <div
                                  className={`text-[10.5px] sm:text-xs font-black truncate ${
                                    isProfit ? 'text-[#00E676]' : isLoss ? 'text-rose-400' : 'text-amber-300'
                                  }`}
                                >
                                  {rec.pnlUsd >= 0 ? '+' : '-'}${Math.abs(rec.pnlUsd) < 10 ? Math.abs(rec.pnlUsd).toFixed(2) : Math.abs(rec.pnlUsd).toFixed(0)}
                                </div>
                                <div className="text-[9px] text-slate-400 hidden sm:block truncate">
                                  {rec.pips >= 0 ? '+' : ''}
                                  {rec.pips}p
                                </div>
                              </div>
                            ) : (
                              <span className="text-[9px] text-slate-700">—</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              {/* Right Daily Entry Editor */}
              <div className="lg:col-span-4 bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-white">
                      {lang === 'en' ? 'Log Daily P&L' : 'Rekod P&L Harian'}
                    </div>
                    <div className="text-[11px] font-mono text-[#00E676]">{selectedPnlDate} (MYT)</div>
                  </div>
                  {pnlEntries[selectedPnlDate] && (
                    <button
                      type="button"
                      onClick={() => handleDeletePnlEntry(selectedPnlDate)}
                      className="p-1.5 rounded-md bg-rose-950/50 border border-rose-500/40 text-rose-300 hover:bg-rose-900/50 cursor-pointer"
                      title={lang === 'en' ? 'Delete entry' : 'Padam rekod'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <form onSubmit={handleSavePnlEntry} className="space-y-3">
                  <div>
                    <label className="block text-[10.5px] font-bold uppercase text-slate-400 mb-1">
                      {lang === 'en' ? 'Net Profit / Loss ($)' : 'Untung / Rugi Bersih ($)'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={pnlUsdInput}
                      onChange={(e) => setPnlUsdInput(e.target.value)}
                      placeholder="e.g. 45.00 or -25.00"
                      className="w-full px-3 py-2 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-sm font-mono text-white"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10.5px] font-bold uppercase text-slate-400 mb-1">
                        {lang === 'en' ? 'Net Pips' : 'Pip Bersih'}
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        value={pnlPipsInput}
                        onChange={(e) => setPnlPipsInput(e.target.value)}
                        placeholder="e.g. 60"
                        className="w-full px-3 py-2 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-xs font-mono text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10.5px] font-bold uppercase text-slate-400 mb-1">
                        {lang === 'en' ? 'Trades' : 'Bil. Trade'}
                      </label>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        value={pnlTradesInput}
                        onChange={(e) => setPnlTradesInput(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-xs font-mono text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10.5px] font-bold uppercase text-slate-400 mb-1">
                      {lang === 'en' ? 'Session / Note' : 'Sesi / Catatan'}
                    </label>
                    <input
                      type="text"
                      value={pnlNoteInput}
                      onChange={(e) => setPnlNoteInput(e.target.value)}
                      placeholder={lang === 'en' ? 'e.g. London SBR retest TP2' : 'cth: London retest SBR TP2'}
                      className="w-full px-3 py-2 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-xs text-white"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-lg bg-[#00E676] text-[#05070A] font-bold text-xs hover:brightness-110 cursor-pointer"
                  >
                    {lang === 'en' ? 'Save Daily P&L' : 'Simpan P&L Harian'}
                  </button>
                </form>

                {/* Individual Trade List for Selected Day */}
                {(pnlEntries[selectedPnlDate]?.items?.length ?? 0) > 0 && (
                  <div className="pt-3 border-t border-[#18202B] space-y-2">
                    <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                      <span>
                        {lang === 'en'
                          ? `Logged Trades (${pnlEntries[selectedPnlDate].items!.length})`
                          : `Senarai Trade Hari Ini (${pnlEntries[selectedPnlDate].items!.length})`}
                      </span>
                      <span className="font-mono text-[#00E676]">
                        {pnlEntries[selectedPnlDate].pnlUsd >= 0 ? '+' : '-'}$
                        {Math.abs(pnlEntries[selectedPnlDate].pnlUsd).toFixed(2)}
                      </span>
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                      {pnlEntries[selectedPnlDate].items!.map((item, idx) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-[#05070A] border border-[#18202B] px-2.5 py-1.5 text-[11px] font-mono"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-slate-500">#{idx + 1}</span>
                              <span
                                className={`font-bold ${
                                  item.side === 'BUY' ? 'text-[#00E676]' : 'text-rose-400'
                                }`}
                              >
                                {item.side}
                              </span>
                              <span className="text-slate-300">{item.lot}</span>
                              <span className="text-slate-500 text-[10px]">{item.timeMyt}</span>
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {item.entry.toFixed(2)}→{item.exit.toFixed(2)} ·{' '}
                              {item.pips >= 0 ? '+' : ''}
                              {item.pips.toFixed(1)}p
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="text-right leading-tight">
                              <div
                                className={`font-bold ${
                                  item.pnlUsd >= 0 ? 'text-[#00E676]' : 'text-rose-400'
                                }`}
                              >
                                {item.pnlUsd >= 0 ? '+' : '-'}${Math.abs(item.pnlUsd).toFixed(2)}
                              </div>
                              {item.isCent && item.pnlCent !== undefined && (
                                <div className="text-[9.5px] text-amber-300">
                                  {item.pnlCent >= 0 ? '+' : ''}
                                  {item.pnlCent.toFixed(2)} sen
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemovePnlTradeItem(selectedPnlDate, item.id)}
                              className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 cursor-pointer"
                              title={lang === 'en' ? 'Remove trade' : 'Padam trade ini'}
                            >
                              ×
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* SECTION 8: INSTALL APP (PWA PHONE SETUP) */}
        {activeTab === 'install' && (
          <section className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#18202B] pb-4">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-5 h-5 text-[#00E676]" />
                <div>
                  <h2 className="text-sm sm:text-base font-bold uppercase tracking-wider text-white">
                    {lang === 'en' ? 'INSTALL APP ON YOUR PHONE' : 'PASANG APLIKASI DI TELEFON'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {lang === 'en'
                      ? 'Add AURIX to your home screen for full-screen native app access.'
                      : 'Tambah AURIX ke skrin utama telefon untuk paparan skrin penuh seperti aplikasi.'}
                  </p>
                </div>
              </div>
              {deferredInstallPrompt && (
                <button
                  type="button"
                  onClick={() => deferredInstallPrompt.prompt().catch(() => {})}
                  className="px-4 py-2 rounded-lg bg-[#00E676] text-[#05070A] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>{lang === 'en' ? 'Install Now' : 'Pasang Sekarang'}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-300">
              <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 space-y-2.5">
                <div className="text-sm font-bold text-[#00E676]">Android (Chrome / Brave)</div>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-300">
                  <li>{lang === 'en' ? 'Open your published GitHub Pages URL.' : 'Buka pautan GitHub Pages anda.'}</li>
                  <li>{lang === 'en' ? 'Tap the ⋮ browser menu at top-right.' : 'Tekan menu pelayar ⋮ di penjuru kanan atas.'}</li>
                  <li>{lang === 'en' ? 'Tap "Add to Home screen" or "Install app".' : 'Pilih "Add to Home screen" atau "Install app".'}</li>
                  <li>{lang === 'en' ? 'Confirm Install — the green AURIX icon appears on your phone.' : 'Sahkan pemasangan — ikon hijau AURIX akan muncul di telefon anda.'}</li>
                </ol>
              </div>

              <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 space-y-2.5">
                <div className="text-sm font-bold text-blue-300">iPhone / iPad (Safari)</div>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-300">
                  <li>{lang === 'en' ? 'Open your published URL in Safari.' : 'Buka pautan laman web anda dalam Safari.'}</li>
                  <li>{lang === 'en' ? 'Tap the Share button at the bottom bar.' : 'Tekan butang Share di bahagian bawah skrin.'}</li>
                  <li>{lang === 'en' ? 'Scroll down and tap "Add to Home Screen".' : 'Tatal ke bawah dan tekan "Add to Home Screen".'}</li>
                  <li>{lang === 'en' ? 'Tap "Add" — opens full screen without address bar.' : 'Tekan "Add" — terbuka skrin penuh tanpa bar alamat.'}</li>
                </ol>
              </div>
            </div>

            <div className="rounded-xl bg-[#00E676]/10 border border-[#00E676]/35 px-4 py-3 text-xs text-[#00E676]">
              {lang === 'en'
                ? 'Once installed, open Alerts in the top bar and turn on App Push Notifications to receive signals directly on your phone.'
                : 'Selepas dipasang, buka butang Amaran di bar atas dan aktifkan Notifikasi Push Aplikasi untuk menerima isyarat terus ke telefon anda.'}
            </div>
          </section>
        )}

        {/* SECTION 9: LEADERBOARD (SESSION & ZONE PERFORMANCE RANKING) */}
        {activeTab === 'leaderboard' && (
          <section className="bg-[#0B0F14] border border-[#1B2430] rounded-xl p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#18202B] pb-4">
              <div className="flex items-center gap-2.5">
                <Trophy className="w-5 h-5 text-[#00E676]" />
                <div>
                  <h2 className="text-sm sm:text-base font-bold uppercase tracking-wider text-white">
                    {lang === 'en' ? 'SESSION & SETUP LEADERBOARD' : 'KEDUDUKAN SESI & SETUP TERBAIK'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {lang === 'en'
                      ? 'Ranked strictly from your recorded signal history by Killzone session and H1 zone type.'
                      : 'Disusun terus daripada rekod sejarah isyarat aplikasi mengikut sesi Killzone dan jenis zon H1.'}
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                {allTimeStats.totalSignals} {lang === 'en' ? 'signals analyzed' : 'isyarat dianalisis'}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Killzone Session Ranking */}
              <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  {lang === 'en' ? 'Top Killzone Sessions' : 'Sesi Killzone Paling Menguntungkan'}
                </h3>
                <div className="space-y-2">
                  {sessionRanking.map((row, idx) => (
                    <div
                      key={row.name}
                      className="px-3.5 py-2.5 rounded-lg bg-[#05070A] border border-[#18202B] flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center font-mono text-xs font-black ${
                            idx === 0
                              ? 'bg-[#00E676] text-[#05070A]'
                              : 'bg-[#141C26] text-slate-300'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <div>
                          <div className="text-xs sm:text-sm font-bold text-white">{row.name}</div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {row.totalSignals} signals · WR {row.winRate.toFixed(1)}%
                          </div>
                        </div>
                      </div>
                      <div
                        className={`font-mono text-sm font-black ${
                          row.netPips >= 0 ? 'text-[#00E676]' : 'text-rose-400'
                        }`}
                      >
                        {row.netPips >= 0 ? '+' : ''}
                        {row.netPips.toFixed(1)} pip
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Zone Type Ranking */}
              <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  {lang === 'en' ? 'Top H1 Zone Types' : 'Jenis Zon H1 Paling Berkesan'}
                </h3>
                <div className="space-y-2">
                  {zoneRanking.map((row, idx) => (
                    <div
                      key={row.name}
                      className="px-3.5 py-2.5 rounded-lg bg-[#05070A] border border-[#18202B] flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center font-mono text-xs font-black ${
                            idx === 0
                              ? 'bg-[#00E676] text-[#05070A]'
                              : 'bg-[#141C26] text-slate-300'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <div>
                          <div className="text-xs sm:text-sm font-bold text-white">{row.name}</div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {row.totalSignals} signals · WR {row.winRate.toFixed(1)}%
                          </div>
                        </div>
                      </div>
                      <div
                        className={`font-mono text-sm font-black ${
                          row.netPips >= 0 ? 'text-[#00E676]' : 'text-rose-400'
                        }`}
                      >
                        {row.netPips >= 0 ? '+' : ''}
                        {row.netPips.toFixed(1)} pip
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* FOOTER */}
        <footer className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pb-4 pt-1">
          <div className="flex items-center gap-2">
            <Database className="w-3.5 h-3.5 text-[#00E676]" />
            <span>
              {t.priceSource}: <strong className="text-slate-300">{snapshot.providerName}</strong>
              {!snapshot.isDemo && (
                <span className="ml-1.5 font-mono text-slate-400">
                  ({t.calibration}: {snapshot.basisOffsetUsd >= 0 ? '+' : ''}
                  {snapshot.basisOffsetUsd.toFixed(2)} USD)
                </span>
              )}
            </span>
          </div>
          <span>{t.footerTimeNote}</span>
        </footer>
        </main>
      </div>

      {/* INSTALL APP ON PHONE (PWA) MODAL */}
      {showInstallModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0B0F14] border border-[#243142] rounded-xl w-full max-w-md overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-[#1B2430] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Download className="w-4 h-4 text-[#00E676]" />
                <h3 className="text-sm font-bold text-white">
                  {lang === 'en' ? 'Install App on Your Phone' : 'Pasang Aplikasi di Telefon'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallModal(false)}
                className="p-2 max-sm:min-h-10 max-sm:min-w-10 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-[#141C26] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs text-slate-300">
              <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-3.5 space-y-1">
                <div className="font-bold text-[#00E676]">Android (Chrome / Brave)</div>
                <p>
                  {lang === 'en'
                    ? 'Open your published GitHub Pages URL → tap the ⋮ menu → tap "Add to Home screen" or "Install app".'
                    : 'Buka pautan GitHub Pages anda → tekan menu ⋮ → pilih "Add to Home screen" atau "Install app".'}
                </p>
              </div>
              <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-3.5 space-y-1">
                <div className="font-bold text-blue-300">iPhone / iPad (Safari)</div>
                <p>
                  {lang === 'en'
                    ? 'Open your published URL in Safari → tap the Share button → tap "Add to Home Screen".'
                    : 'Buka pautan anda dalam Safari → tekan butang Share → pilih "Add to Home Screen".'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallModal(false)}
                className="w-full py-2.5 max-sm:min-h-11 rounded-lg bg-[#00E676] text-[#05070A] font-bold text-xs hover:brightness-110 cursor-pointer"
              >
                {lang === 'en' ? 'Got it' : 'Faham'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ALERTS & NOTIFICATIONS MODAL */}
      {showAlerts && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#0B0F14] border border-[#243142] rounded-xl w-full max-w-lg overflow-hidden shadow-2xl my-auto">
            <div className="px-4 py-3 border-b border-[#1B2430] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4 text-[#00E676]" />
                <h3 className="text-sm font-bold text-white">
                  {lang === 'en' ? 'Alerts & Notifications' : 'Amaran & Notifikasi'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAlerts(false)}
                className="p-2 max-sm:min-h-10 max-sm:min-w-10 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-[#141C26] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Channel 1: Sound Chime */}
              <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  {soundAlertsEnabled ? (
                    <Volume2 className="w-4 h-4 text-[#00E676] shrink-0" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                  <div>
                    <div className="text-xs font-bold text-white">
                      {lang === 'en' ? 'Sound Chime Alerts' : 'Amaran Bunyi (Chime)'}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {lang === 'en'
                        ? 'Plays instant tone on BUY/SELL signals & price hits'
                        : 'Bunyi automatik apabila isyarat BUY/SELL atau harga tercapai'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      dispatchAlert(
                        'TEST',
                        lang === 'en' ? 'Test Alert · AURIX' : 'Ujian Amaran · AURIX',
                        `XAU/USD Spot ${snapshot.lastPrice.toFixed(2)}`
                      )
                    }
                    className="px-2.5 py-1 rounded-md bg-[#121821] hover:bg-[#1B2430] border border-[#243142] text-[11px] font-semibold text-slate-200 cursor-pointer"
                  >
                    {lang === 'en' ? 'Test' : 'Uji'}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleSoundAlerts}
                    className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                      soundAlertsEnabled
                        ? 'bg-[#00E676] text-[#05070A]'
                        : 'bg-[#141C26] text-slate-400 border border-[#243142]'
                    }`}
                  >
                    {soundAlertsEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              {/* Channel 2: Native App & Phone PWA Push Notifications */}
              <div className="bg-[#080B0F] border border-[#00E676]/40 rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Bell className="w-4 h-4 text-[#00E676] shrink-0" />
                    <div>
                      <div className="text-xs font-bold text-white">
                        {lang === 'en'
                          ? 'App Push Notifications (Phone & Desktop)'
                          : 'Notifikasi Push Aplikasi (Telefon & PC)'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {lang === 'en'
                          ? 'Native alerts directly from this installed website/app — no Telegram or third-party apps'
                          : 'Amaran terus daripada aplikasi website ini sendiri — tanpa Telegram atau aplikasi luar'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const sz = aiState.nearestSellZone;
                        const entry = sz ? sz.priceLow : snapshot.lastPrice;
                        const sl = entry + config.slPips * config.usdPerPip;
                        const tp1 = entry - config.tp1Pips * config.usdPerPip;
                        const tp3 = entry - config.tp3Pips * config.usdPerPip;
                        const zRange = sz
                          ? `${sz.priceLow.toFixed(2)}–${sz.priceHigh.toFixed(2)}`
                          : `${entry.toFixed(2)}–${(entry + 3).toFixed(2)}`;
                        const zType = sz ? (sz.type === 'SBR' ? 'SBR · S→R' : `${sz.type} ×${sz.touches}`) : 'SBR · S→R';
                        const tp2 = entry - config.tp2Pips * config.usdPerPip;
                        dispatchAlert(
                          'TEST',
                          'UJIAN / TEST · AURIX',
                          `ZONE: ${zRange.replace('–', ' - ')}\nSL: ${sl.toFixed(2)}\nTP: ${tp2.toFixed(2)}\n${zType} (M15 Reject)`
                        );
                      }}
                      className="px-2.5 py-1 rounded-md bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/45 text-[11px] font-bold text-rose-300 cursor-pointer"
                    >
                      {lang === 'en' ? 'Test SELL' : 'Uji SELL'}
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleBrowserNotif}
                      className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        browserNotifEnabled
                          ? 'bg-[#00E676] text-[#05070A]'
                          : 'bg-[#141C26] text-slate-200 border border-[#243142] hover:border-[#00E676]/50'
                      }`}
                    >
                      {browserNotifEnabled ? 'ON' : lang === 'en' ? 'Enable Push' : 'Aktifkan Push'}
                    </button>
                  </div>
                </div>
                {typeof navigator !== 'undefined' &&
                  /iPhone|iPad|iPod/i.test(navigator.userAgent) &&
                  !(navigator as Navigator & { standalone?: boolean }).standalone && (
                    <p className="text-[11px] text-[#00E676] bg-[#00E676]/10 border border-[#00E676]/30 rounded-lg px-2.5 py-1.5">
                      {lang === 'en'
                        ? 'iPhone / iPad detected: Tap Share → Add to Home Screen first, then open this app from your Home Screen to enable iOS Web Push.'
                        : 'iPhone / iPad dikesan: Tekan Share → Add to Home Screen dahulu, kemudian buka aplikasi ini dari skrin utama untuk aktifkan iOS Web Push.'}
                    </p>
                  )}
                {browserNotifNote && (
                  <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
                    {browserNotifNote}
                  </p>
                )}
              </div>

              {/* Channel 2B: 24/7 Lock-Screen Background Web Push (Auto Cloudflare Worker) */}
              <div className="bg-[#080B0F] border border-[#00E676]/40 rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#00E676]" />
                    <div className="text-xs font-bold text-white">
                      {lang === 'en'
                        ? 'Auto 24/7 Lock-Screen Push (Cloudflare)'
                        : 'Push Automatik 24/7 (Walaupun Skrin Dikunci)'}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-[#00E676]/15 text-[#00E676]">
                    {pushSubJson
                      ? lang === 'en'
                        ? 'AUTO 24/7 ON'
                        : 'AKTIF 24/7'
                      : 'AUTO'}
                  </span>
                </div>

                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {lang === 'en'
                    ? '1-click automatic setup: receives XAU/USD, NAS100 & your Custom Price Alerts 24/7 even when the phone screen is locked — no manual JSON or GitHub Secrets needed.'
                    : 'Tetapan automatik 1-klik: terima isyarat XAU/USD, NAS100 & Amaran Harga anda 24/7 walaupun skrin telefon dikunci — tanpa perlu salin JSON secara manual.'}
                </p>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={pushSubscribing || !vapidPublicKey.trim()}
                    onClick={handleSubscribeWebPush}
                    className="flex-1 px-3 py-2 rounded-lg bg-[#00E676] text-[#05070A] text-xs font-extrabold hover:brightness-110 disabled:opacity-40 cursor-pointer"
                  >
                    {pushSubscribing
                      ? lang === 'en'
                        ? 'Connecting...'
                        : 'Menyambung...'
                      : pushSubJson
                        ? lang === 'en'
                          ? 'Re-Sync Push 24/7'
                          : 'Segerakkan Semula Push 24/7'
                        : lang === 'en'
                          ? 'Enable Auto Push 24/7'
                          : 'Aktifkan Push 24/7 (Auto)'}
                  </button>
                  {pushSubJson && (
                    <button
                      type="button"
                      disabled={pushSubscribing}
                      onClick={handleTestServerPush}
                      className="px-3 py-2 rounded-lg bg-[#121821] hover:bg-[#1B2430] border border-[#00E676]/45 text-xs font-bold text-[#00E676] disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      {lang === 'en' ? 'Test Server Push' : 'Uji Push Pelayan'}
                    </button>
                  )}
                </div>

                {pushSubStatus && (
                  <p
                    className={`text-[11px] rounded-lg px-2.5 py-1.5 border ${
                      pushSubStatus.ok
                        ? 'bg-[#00E676]/10 border-[#00E676]/40 text-[#00E676]'
                        : 'bg-amber-500/10 border-amber-500/35 text-amber-300'
                    }`}
                  >
                    {pushSubStatus.msg}
                  </p>
                )}

                <div className="text-[10.5px] text-slate-400 bg-[#05070A] border border-[#18202B] rounded-lg px-2.5 py-2 space-y-0.5">
                  <div>
                    1. {lang === 'en' ? 'On iPhone: tap Share → Add to Home Screen, then open AURIX from your Home Screen.' : 'Di iPhone: tekan Share → Add to Home Screen, kemudian buka AURIX dari Skrin Utama.'}
                  </div>
                  <div>
                    2. {lang === 'en' ? 'Tap Enable Auto Push 24/7 above and allow notifications — done! All your Price Alerts below sync automatically.' : 'Tekan Aktifkan Push 24/7 (Auto) di atas dan benarkan notifikasi — siap! Semua Amaran Harga di bawah turut aktif 24/7.'}
                  </div>
                </div>
              </div>

              {/* Custom Price Alerts */}
              <div className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-white">
                    {lang === 'en'
                      ? `Custom ${asset === 'NAS100' ? 'NAS100' : 'XAU/USD'} Price Alerts (24/7)`
                      : `Amaran Harga ${asset === 'NAS100' ? 'NAS100' : 'XAU/USD'} Tersuai (24/7)`}
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">
                    Spot: <strong className="text-[#00E676]">{snapshot.lastPrice.toFixed(2)}</strong>
                  </span>
                </div>

                {/* Quick-fill from Nearest BUY / SELL Zone */}
                <div className="flex flex-wrap gap-1.5">
                  {aiState.nearestSellZone && (
                    <button
                      type="button"
                      onClick={() => {
                        setAlertCondition('above');
                        setAlertPriceInput(aiState.nearestSellZone!.priceLow.toFixed(2));
                      }}
                      className="px-2 py-1 rounded-md text-[10.5px] font-mono bg-red-600/15 border border-red-500/40 text-red-300 hover:bg-red-600/25 cursor-pointer"
                    >
                      + SELL Zone ({aiState.nearestSellZone.priceLow.toFixed(2)})
                    </button>
                  )}
                  {aiState.nearestBuyZone && (
                    <button
                      type="button"
                      onClick={() => {
                        setAlertCondition('below');
                        setAlertPriceInput(aiState.nearestBuyZone!.priceHigh.toFixed(2));
                      }}
                      className="px-2 py-1 rounded-md text-[10.5px] font-mono bg-blue-600/15 border border-blue-500/40 text-blue-300 hover:bg-blue-600/25 cursor-pointer"
                    >
                      + BUY Zone ({aiState.nearestBuyZone.priceHigh.toFixed(2)})
                    </button>
                  )}
                </div>

                <form onSubmit={handleAddPriceAlert} className="flex flex-wrap sm:flex-nowrap gap-2">
                  <select
                    value={alertCondition}
                    onChange={(e) => setAlertCondition(e.target.value as 'above' | 'below')}
                    className="px-2.5 py-1.5 rounded-lg bg-[#05070A] border border-[#243142] text-xs text-white font-semibold cursor-pointer"
                  >
                    <option value="above">{lang === 'en' ? 'Price ≥ (Above)' : 'Harga ≥ (Atas)'}</option>
                    <option value="below">{lang === 'en' ? 'Price ≤ (Below)' : 'Harga ≤ (Bawah)'}</option>
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    value={alertPriceInput}
                    onChange={(e) => setAlertPriceInput(e.target.value)}
                    placeholder={snapshot.lastPrice.toFixed(2)}
                    className="flex-1 min-w-[110px] px-3 py-1.5 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none text-xs text-white font-mono"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 rounded-lg bg-[#00E676] text-[#05070A] font-bold text-xs hover:brightness-110 cursor-pointer"
                  >
                    {lang === 'en' ? 'Add' : 'Tambah'}
                  </button>
                </form>

                {priceAlerts.length > 0 && (
                  <div className="divide-y divide-[#151D27] border border-[#18202B] rounded-lg overflow-hidden">
                    {priceAlerts.map((r) => (
                      <div
                        key={r.id}
                        className="px-3 py-2 bg-[#05070A] flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 font-mono">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              r.triggered
                                ? 'bg-slate-800 text-slate-400'
                                : r.condition === 'above'
                                  ? 'bg-red-600/20 text-red-300'
                                  : 'bg-blue-600/20 text-blue-300'
                            }`}
                          >
                            {r.triggered
                              ? lang === 'en'
                                ? 'HIT'
                                : 'TERCAPAI'
                              : r.condition === 'above'
                                ? '≥'
                                : '≤'}
                          </span>
                          <span className={r.triggered ? 'line-through text-slate-500' : 'text-white font-bold'}>
                            {r.targetPrice.toFixed(2)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeletePriceAlert(r.id)}
                          className="p-1 rounded text-slate-500 hover:text-rose-400 cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Alert Log */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    {lang === 'en' ? 'Recent Alert Log' : 'Log Amaran Terkini'}
                  </span>
                  {alertLog.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setAlertLog([])}
                      className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
                    >
                      {lang === 'en' ? 'Clear' : 'Padam'}
                    </button>
                  )}
                </div>
                {alertLog.length === 0 ? (
                  <div className="text-center py-3 text-[11px] text-slate-500 bg-[#080B0F] border border-[#18202B] rounded-lg">
                    {lang === 'en' ? 'No alerts triggered yet.' : 'Belum ada amaran tercetus.'}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {alertLog.map((item) => (
                      <div
                        key={item.id}
                        className="px-3 py-2 rounded-lg bg-[#080B0F] border border-[#18202B] flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-white truncate">{item.title}</div>
                          <div className="text-[11px] text-slate-400 truncate">{item.body}</div>
                        </div>
                        <span className="font-mono text-[10px] text-slate-500 shrink-0">
                          {formatMytShort(item.timestampMs)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SETTINGS & PASSWORD LOCK MODAL */}
      {showSettings && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#0B0F14] border border-[#243142] rounded-xl w-full max-w-lg overflow-hidden shadow-2xl my-auto">
            <div className="px-4 py-3 border-b border-[#1B2430] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#00E676]" />
                <h3 className="text-sm font-bold text-white">{t.settingsModalTitle}</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="p-2 max-sm:min-h-10 max-sm:min-w-10 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-[#1B2430] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              <div className="bg-[#080B0F] border border-[#1B2430] rounded-lg p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-white font-semibold flex items-center gap-1.5">
                    <Database className="w-3.5 h-3.5 text-[#00E676]" />
                    Sumber Data Harga
                  </span>
                  <span className="text-[10px] font-mono text-[#00E676]">Tanpa API Key</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFeedMode('live_binance')}
                    className={`py-2 px-3 rounded-lg font-semibold border transition-colors cursor-pointer ${
                      feedMode === 'live_binance'
                        ? 'bg-[#00E676]/15 border-[#00E676] text-[#00E676]'
                        : 'bg-[#0B0F14] border-[#1E293B] text-slate-400 hover:text-white'
                    }`}
                  >
                    Live Binance PAXG + Gold-API
                  </button>
                  <button
                    type="button"
                    onClick={() => setFeedMode('demo')}
                    className={`py-2 px-3 rounded-lg font-semibold border transition-colors cursor-pointer ${
                      feedMode === 'demo'
                        ? 'bg-amber-500/15 border-amber-400 text-amber-300'
                        : 'bg-[#0B0F14] border-[#1E293B] text-slate-400 hover:text-white'
                    }`}
                  >
                    Mod DEMO (Simulasi)
                  </button>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <label className="text-slate-400">{live ? (lang === 'en' ? 'Live settings are managed centrally' : 'Tetapan Live dikawal oleh pelayan') : 'Pelarasan Offset Broker (USD)'}</label>
                  <input
                    type="number"
                    step="0.10"
                    disabled={!!live} value={config.brokerOffsetUsd}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      const clean = Number.isFinite(val) ? val : 0;
                      setConfig((prev) => ({ ...prev, brokerOffsetUsd: clean }));
                      safeStorageSet('xau_cd_broker_offset', clean.toFixed(2));
                    }}
                    className="w-24 rounded-md bg-[#05070A] border border-[#243142] px-2.5 py-1 text-right font-mono text-white focus:outline-none focus:border-[#00E676]"
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-1.5">
                  <label className="text-slate-300 font-medium">Lebar Zon H1 (pip)</label>
                  <span className="font-mono font-bold text-[#00E676]">
                    {config.zoneWidthPips} pip (${(config.zoneWidthPips * config.usdPerPip).toFixed(2)})
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={80}
                  step={5}
                  disabled={!!live} value={config.zoneWidthPips}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, zoneWidthPips: Number(e.target.value) }))
                  }
                  className="w-full accent-[#00E676] cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-slate-500 mt-0.5">
                  <span>10 pip</span>
                  <span>Lalai: 30 pip</span>
                  <span>80 pip</span>
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-1.5">
                  <label className="text-slate-300 font-medium">Nilai Setiap Pip (USD / pip)</label>
                  <span className="font-mono font-bold text-[#00E676]">
                    USD {config.usdPerPip.toFixed(2)}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {[0.01, 0.05, 0.1, 0.25, 0.5, 1.0].map((val) => (
                    <button
                      key={val}
                      type="button"
                      disabled={!!live} onClick={() => setConfig((prev) => ({ ...prev, usdPerPip: val }))}
                      className={`py-1.5 rounded-md font-mono text-[11px] font-semibold border transition-colors cursor-pointer ${
                        config.usdPerPip === val
                          ? 'bg-[#00E676] text-[#05070A] border-[#00E676]'
                          : 'bg-[#080B0F] text-slate-300 border-[#1E293B] hover:border-slate-500'
                      }`}
                    >
                      {val.toFixed(2)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex justify-between mb-1.5">
                  <label className="text-slate-300 font-medium">Ambang {t.confluenceScore}</label>
                  <span className="font-mono font-bold text-[#00E676]">
                    {config.confluenceThreshold} / 100
                  </span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={90}
                  step={5}
                  disabled={!!live} value={config.confluenceThreshold}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, confluenceThreshold: Number(e.target.value) }))
                  }
                  className="w-full accent-[#00E676] cursor-pointer"
                />
              </div>

              <div className="bg-[#080B0F] border border-[#00E676]/30 rounded-lg p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-white font-semibold flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#00E676]" />
                    Kunci Kata Laluan (Login Akses)
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      passHash ? 'bg-[#00E676]/20 text-[#00E676]' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {passHash ? 'Aktif' : 'Belum Ditetapkan'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  Tetapkan kata laluan sendiri untuk mengunci dashboard pada pelayar ini (disimpan secara tempatan).
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="password"
                    value={newPassInput}
                    onChange={(e) => setNewPassInput(e.target.value)}
                    placeholder="Kata laluan baru (min 4)"
                    className="rounded-lg bg-[#05070A] border border-[#243142] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#00E676]"
                  />
                  <input
                    type="password"
                    value={confirmPassInput}
                    onChange={(e) => setConfirmPassInput(e.target.value)}
                    placeholder="Sahkan kata laluan"
                    className="rounded-lg bg-[#05070A] border border-[#243142] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#00E676]"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSetPassword}
                    className="flex-1 py-1.5 px-3 rounded-lg bg-[#00E676] text-[#05070A] font-bold text-xs hover:brightness-110 cursor-pointer"
                  >
                    Simpan Kata Laluan
                  </button>
                  {passHash && (
                    <button
                      type="button"
                      onClick={handleRemovePassword}
                      className="py-1.5 px-3 rounded-lg bg-rose-950/50 border border-rose-500/40 text-rose-300 font-semibold text-xs hover:bg-rose-900/50 cursor-pointer"
                    >
                      Buang
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-[#1B2430] flex items-center justify-between gap-2 bg-[#080B0F]">
              <button
                type="button"
                disabled={!!live} hidden={!!live}
                onClick={handleResetDefaults}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-300 hover:text-white border border-[#1E293B] hover:bg-[#141C26] cursor-pointer"
              >
                Set Semula Lalai
              </button>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="px-4 py-1.5 rounded-lg text-xs font-bold bg-[#00E676] text-[#05070A] hover:brightness-110 cursor-pointer"
              >
                Simpan &amp; Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SIGNAL DETAILS MODAL (Klik mana-mana isyarat dalam Signal History atau Live Signal) */}
      {selectedSignal && (() => {
        const sig = selectedSignal;
        const isBuy = sig.direction === 'BUY';
        const isLivePreview = sig.outcome === 'Open';
        const isWin = !isLivePreview && sig.pips > 0;
        const isLoss = !isLivePreview && sig.pips < 0;
        const numericDigits = sig.id.replace(/\D/g, '');
        const displayNum = sig.id.startsWith('LIVE-') ? String(Math.floor(sig.timestampMs / 60000)) : numericDigits
          ? numericDigits.slice(-4)
          : String(1000 + (Math.abs(Math.round(sig.entryPrice * 100)) % 8999));

        const halfZone = (config.zoneWidthPips * config.usdPerPip) / 2;
        const zoneLow = sig.zoneLow ?? sig.entryPrice - halfZone;
        const zoneHigh = sig.zoneHigh ?? sig.entryPrice + halfZone;
        const sign = isBuy ? 1 : -1;
        const slPrice = sig.levels?.slPrice ?? sig.entryPrice - sign * config.slPips * config.usdPerPip;
        const tp1Price = sig.levels?.tp1Price ?? sig.entryPrice + sign * config.tp1Pips * config.usdPerPip;
        const tp2Price = sig.levels?.tp2Price ?? sig.entryPrice + sign * config.tp2Pips * config.usdPerPip;
        const tp3Price = sig.levels?.tp3Price ?? sig.entryPrice + sign * config.tp3Pips * config.usdPerPip;

        const strategyName =
          sig.zoneLabel === 'RBS'
            ? 'SnR Klasik · RBS (R→S)'
            : sig.zoneLabel === 'SBR'
              ? 'SnR Klasik · SBR (S→R)'
              : 'SnR Klasik';

        const riskLevel =
          sig.confluenceScore >= 75
            ? { label: lang === 'en' ? 'Low Risk' : 'Risiko Rendah', cls: 'text-[#00E676]' }
            : sig.confluenceScore >= 60
              ? { label: lang === 'en' ? 'Medium Risk' : 'Risiko Sederhana', cls: 'text-amber-300' }
              : { label: lang === 'en' ? 'High Risk' : 'Risiko Tinggi', cls: 'text-rose-400' };

        const statusInfo = isLivePreview
          ? { label: !live ? 'DEMO' : lang === 'en' ? 'Active Live Setup' : 'Setup Aktif Semasa', cls: 'text-[#00E676]' }
          : isWin
            ? {
                label: `${lang === 'en' ? 'Win' : 'Menang'} (+${sig.pips.toFixed(1)} pips)`,
                cls: 'text-[#00E676]',
              }
            : isLoss
              ? {
                  label: `${lang === 'en' ? 'Loss' : 'Rugi'} (${sig.pips.toFixed(1)} pips)`,
                  cls: 'text-rose-400',
                }
              : {
                  label: `Break-Even (${sig.pips.toFixed(1)} pips)`,
                  cls: 'text-amber-300',
                };

        const issuedMyt = (() => {
          const d = toMytDate(sig.publishedAtMs ?? sig.timestampMs);
          const yyyy = d.getUTCFullYear();
          const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
          const dd = String(d.getUTCDate()).padStart(2, '0');
          const hh = String(d.getUTCHours()).padStart(2, '0');
          const mi = String(d.getUTCMinutes()).padStart(2, '0');
          const ss = String(d.getUTCSeconds()).padStart(2, '0');
          return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} MYT`;
        })();

        const zoneTag =
          sig.zoneLabel === 'RBS'
            ? '[RBS]'
            : sig.zoneLabel === 'SBR'
              ? '[SBR]'
              : '[SNR]';
        const zoneArrow =
          sig.zoneLabel === 'RBS'
            ? 'RBS · R→S'
            : sig.zoneLabel === 'SBR'
              ? 'SBR · S→R'
              : sig.zoneLabel;

        return (
          <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4"
            onClick={() => setSelectedSignal(null)}
          >
            <div
              className="aurix-detail w-full max-w-md max-h-full overflow-y-auto overscroll-contain bg-[#0B0F14] border border-[#1E2B3A] rounded-2xl shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-3.5 pt-2.5 sm:px-5 sm:pt-5 pb-4 space-y-3 sm:space-y-4">
                <div className="relative flex items-center justify-between sm:justify-center">
                  <h3 className="text-base sm:text-xl font-black tracking-wide text-white font-mono wrap-anywhere">
                    {lang === 'en' ? 'SIGNAL DETAILS' : 'BUTIRAN ISYARAT'} #{displayNum}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setSelectedSignal(null)}
                    aria-label="Close signal details"
                    className="sm:absolute right-0 p-1.5 shrink-0 max-sm:size-10 grid place-items-center rounded-lg text-slate-400 hover:text-white hover:bg-[#141C26] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Top Meta Lines */}
                <div className="space-y-1.5 text-sm">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-slate-400 font-medium">
                      {lang === 'en' ? 'Asset / Direction:' : 'Aset / Arah:'}
                    </span>
                    <span className={`font-black ${isBuy ? 'text-[#00E676]' : 'text-rose-400'}`}>
                      XAUUSD {sig.direction}
                    </span>
                    <span className="text-slate-400 text-xs">(M15 Scalping)</span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-slate-400 font-medium">
                      {lang === 'en' ? 'Strategy:' : 'Strategi:'}
                    </span>
                    <span className="font-bold text-[#00E676]">{strategyName}</span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-slate-400 font-medium">
                      {lang === 'en' ? 'Risk Level:' : 'Tahap Risiko:'}
                    </span>
                    <span className={`font-bold ${riskLevel.cls}`}>{riskLevel.label}</span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-slate-400 font-medium">Status:</span>
                    <span className={`font-bold ${statusInfo.cls}`}>{statusInfo.label}</span>
                    {sig.closedAtMs && <span className="text-xs text-slate-300">· {formatMytShort(sig.closedAtMs)} MYT</span>}
                  </div>
                </div>

                {/* WHY THIS SIGNAL? Callout Box */}
                <div className="rounded-xl bg-[#070B10] border border-[#1A2431] border-l-2 border-l-[#00E676] p-3.5 space-y-1.5">
                  <div className="text-[10.5px] font-black uppercase tracking-wider text-[#00E676]">
                    {lang === 'en' ? 'WHY THIS SIGNAL?' : 'KENAPA ISYARAT INI?'}
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed font-mono">
                    {zoneTag}{' '}
                    {lang === 'en'
                      ? `Candle M15 reject ${zoneArrow} ${zoneLow.toFixed(2)}–${zoneHigh.toFixed(2)}`
                      : `Lilin M15 tolak ${zoneArrow} ${zoneLow.toFixed(2)}–${zoneHigh.toFixed(2)}`}
                  </p>
                  <div className="text-[11px] text-slate-400 font-mono space-y-0.5">
                    <div>
                      • {lang === 'en' ? 'Zone' : 'Zon'} {zoneLow.toFixed(2)} - {zoneHigh.toFixed(2)}
                    </div>
                    <div>
                      • {lang === 'en' ? 'Structure' : 'Struktur'}: {sig.structureLabel} ·{' '}
                      {lang === 'en' ? 'Score' : 'Skor'} {sig.confluenceScore}/100 · {sig.session}
                    </div>
                  </div>
                </div>

                {/* Exact Entry / SL / TP Levels */}
                <div className="space-y-1.5 text-sm font-mono pt-0.5 max-sm:*:flex-wrap max-sm:*:gap-x-2">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-sans">
                      {lang === 'en' ? 'Entry Price:' : 'Harga Entry:'}
                    </span>
                    <span className="font-bold text-[#00E676]">{sig.entryPrice.toFixed(2)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-sans">
                      {lang === 'en' ? 'Entry Zone:' : 'Zon Entry:'}
                    </span>
                    <span className="font-bold text-white">
                      {zoneLow.toFixed(2)} - {zoneHigh.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-sans">Stop Loss:</span>
                    <span className="font-bold text-rose-400">
                      {slPrice.toFixed(2)}{' '}
                      <span className="text-[10px] text-rose-400/75">(-{config.slPips}p)</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-sans">TP 1:</span>
                    <span className="font-bold text-[#00E676]">
                      {tp1Price.toFixed(2)}{' '}
                      <span className="text-[10px] text-[#00E676]/75">(+{config.tp1Pips}p)</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-sans">TP 2:</span>
                    <span className="font-bold text-[#00E676]">
                      {tp2Price.toFixed(2)}{' '}
                      <span className="text-[10px] text-[#00E676]/75">(+{config.tp2Pips}p)</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-sans">TP 3:</span>
                    <span className="font-bold text-[#00E676]">
                      {tp3Price.toFixed(2)}{' '}
                      <span className="text-[10px] text-[#00E676]/75">(+{config.tp3Pips}p)</span>
                    </span>
                  </div>
                </div>

                {/* Issued Footer */}
                <div className="pt-2 border-t border-[#18202B] text-[11px] font-mono text-slate-500">
                  {lang === 'en' ? 'Issued:' : 'Dikeluarkan:'} {issuedMyt}
                </div>

                {/* Centered Close Button */}
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setSelectedSignal(null)}
                    className="px-8 py-2 max-sm:min-h-11 max-sm:w-full rounded-xl bg-[#00E676] text-[#05070A] font-black text-sm hover:brightness-110 transition-all cursor-pointer"
                  >
                    {lang === 'en' ? 'Close' : 'Tutup'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
