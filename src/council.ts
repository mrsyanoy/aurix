import {
  TF_DURATION_MS,
  calculateATR,
  computeMTFTrends,
  getKillzoneStatus,
  getXauMarketStatus,
  toMytDate,
  type AIEngineResult,
  type FeedSnapshot,
} from './engine.ts';
import type { EconomicRelease } from '../worker/news.ts';
import { summarizeOrderflowConfluence } from './orderflowProfile.ts';
import { analyzeAmdFromSnapshot } from './amd.ts';

export type CouncilAgentId = 'structure' | 'trend' | 'news' | 'volatility' | 'session' | 'orderflow';
export type CouncilVerdict = 'PASS' | 'CAUTION' | 'VETO';

export interface CouncilAgentReport {
  id: CouncilAgentId;
  nameBm: string;
  nameEn: string;
  verdict: CouncilVerdict;
  reasonBm: string;
  reasonEn: string;
  metric?: string;
}

export interface AgentCouncilResult {
  decision: 'ALLOW' | 'VETO';
  vetoedBy: CouncilAgentId[];
  headlineBm: string;
  headlineEn: string;
  evaluatedAtMs: number;
  agents: CouncilAgentReport[];
}

export interface EvaluateAgentCouncilInput {
  snapshot: FeedSnapshot;
  ai: AIEngineResult;
  newsEvents?: EconomicRelease[] | null;
  nowMs: number;
  asset?: string;
}

function formatMytTime(utcMs: number): string {
  const myt = toMytDate(utcMs);
  const hh = String(myt.getUTCHours()).padStart(2, '0');
  const mm = String(myt.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} MYT`;
}

function evaluateStructureAgent(ai: AIEngineResult): CouncilAgentReport {
  const nearZone = Boolean(ai.nearestZone && ai.distanceToNearestZonePips <= 20);
  if (ai.status !== 'WAIT') {
    const zoneNote = ai.nearestZone ? ` berhampiran ${ai.nearestZone.type}` : '';
    const zoneNoteEn = ai.nearestZone ? ` near ${ai.nearestZone.type}` : '';
    return {
      id: 'structure',
      nameBm: 'Ejen Zon & Struktur',
      nameEn: 'Structure Agent',
      verdict: 'PASS',
      reasonBm: `Struktur & zon disahkan untuk isyarat ${ai.status}${zoneNote}.`,
      reasonEn: `Structure & zone confirmed for ${ai.status} setup${zoneNoteEn}.`,
      metric: ai.nearestZone
        ? `${ai.status} · ${ai.distanceToNearestZonePips.toFixed(1)}p`
        : ai.status,
    };
  }

  if (nearZone && ai.nearestZone) {
    return {
      id: 'structure',
      nameBm: 'Ejen Zon & Struktur',
      nameEn: 'Structure Agent',
      verdict: 'PASS',
      reasonBm: `Harga berada dekat zon ${ai.nearestZone.type} (${ai.distanceToNearestZonePips.toFixed(1)} pip). Bersedia untuk pengesahan M15.`,
      reasonEn: `Price is near ${ai.nearestZone.type} zone (${ai.distanceToNearestZonePips.toFixed(1)} pips). Ready for M15 confirmation.`,
      metric: `${ai.distanceToNearestZonePips.toFixed(1)}p · ${ai.nearestZone.type}`,
    };
  }

  return {
    id: 'structure',
    nameBm: 'Ejen Zon & Struktur',
    nameEn: 'Structure Agent',
    verdict: 'CAUTION',
    reasonBm: ai.nearestZone
      ? `Harga masih jauh dari zon ${ai.nearestZone.type} (${ai.distanceToNearestZonePips.toFixed(1)} pip > 20 pip). Tunggu pullback ke zon.`
      : 'Tiada zon H1 aktif berhampiran harga semasa. Tunggu struktur baharu.',
    reasonEn: ai.nearestZone
      ? `Price is far from ${ai.nearestZone.type} zone (${ai.distanceToNearestZonePips.toFixed(1)} pips > 20 pips). Wait for zone pullback.`
      : 'No active H1 zone near current price. Wait for fresh structure.',
    metric: ai.nearestZone ? `${ai.distanceToNearestZonePips.toFixed(1)}p` : 'No zone',
  };
}

function evaluateTrendAgent(snapshot: FeedSnapshot): CouncilAgentReport {
  const trends = computeMTFTrends(snapshot.candlesByTf);
  const bullCount = trends.filter((t) => t.status === 'BULL').length;
  const bearCount = trends.filter((t) => t.status === 'BEAR').length;

  if (bullCount >= 3) {
    return {
      id: 'trend',
      nameBm: 'Ejen Trend MTF',
      nameEn: 'MTF Trend Agent',
      verdict: 'PASS',
      reasonBm: `Trend MTF selari menaik (${bullCount}/5 BULL, ${bearCount}/5 BEAR).`,
      reasonEn: `MTF trend aligned bullish (${bullCount}/5 BULL, ${bearCount}/5 BEAR).`,
      metric: `${bullCount}/5 BULL`,
    };
  }

  if (bearCount >= 3) {
    return {
      id: 'trend',
      nameBm: 'Ejen Trend MTF',
      nameEn: 'MTF Trend Agent',
      verdict: 'PASS',
      reasonBm: `Trend MTF selari menurun (${bearCount}/5 BEAR, ${bullCount}/5 BULL).`,
      reasonEn: `MTF trend aligned bearish (${bearCount}/5 BEAR, ${bullCount}/5 BULL).`,
      metric: `${bearCount}/5 BEAR`,
    };
  }

  return {
    id: 'trend',
    nameBm: 'Ejen Trend MTF',
    nameEn: 'MTF Trend Agent',
    verdict: 'CAUTION',
    reasonBm: `Trend MTF bercampur (${bullCount}/5 BULL, ${bearCount}/5 BEAR) — belum mencapai 3/5 selari.`,
    reasonEn: `MTF trend mixed (${bullCount}/5 BULL, ${bearCount}/5 BEAR) — below 3/5 alignment.`,
    metric: `${bullCount}B / ${bearCount}S`,
  };
}

function evaluateNewsAgent(
  newsEvents: EconomicRelease[] | null | undefined,
  nowMs: number
): CouncilAgentReport {
  const events = Array.isArray(newsEvents) ? newsEvents : [];
  let closestVeto: { ev: EconomicRelease; eventMs: number; diffMin: number } | null = null;
  let closestCaution: { ev: EconomicRelease; eventMs: number; diffMin: number } | null = null;

  for (const ev of events) {
    if (!ev || ev.impact !== 'High') continue;
    const isUsd =
      String(ev.currency || '').toUpperCase() === 'USD' ||
      String(ev.country || '').toUpperCase() === 'US';
    if (!isUsd) continue;

    const eventMs = Date.parse(ev.dateUtc);
    if (!Number.isFinite(eventMs)) continue;

    const diffMin = (eventMs - nowMs) / 60_000;
    // VETO: 30 min before to 15 min after event release
    if (diffMin <= 30 && diffMin >= -15) {
      if (!closestVeto || Math.abs(diffMin) < Math.abs(closestVeto.diffMin)) {
        closestVeto = { ev, eventMs, diffMin };
      }
    } else if (diffMin > 30 && diffMin <= 60) {
      if (!closestCaution || diffMin < closestCaution.diffMin) {
        closestCaution = { ev, eventMs, diffMin };
      }
    }
  }

  if (closestVeto) {
    const mytStr = formatMytTime(closestVeto.eventMs);
    return {
      id: 'news',
      nameBm: 'Ejen Berita USD',
      nameEn: 'US News Agent',
      verdict: 'VETO',
      reasonBm: `Berita USD Berimpak Tinggi aktif: ${closestVeto.ev.title} (${mytStr}) — elak entry dalam tetingkap -30m/+15m.`,
      reasonEn: `High-impact USD news window: ${closestVeto.ev.title} (${mytStr}) — avoid entries within -30m/+15m.`,
      metric: mytStr,
    };
  }

  if (closestCaution) {
    const mytStr = formatMytTime(closestCaution.eventMs);
    const mins = Math.round(closestCaution.diffMin);
    return {
      id: 'news',
      nameBm: 'Ejen Berita USD',
      nameEn: 'US News Agent',
      verdict: 'CAUTION',
      reasonBm: `Berita USD Berimpak Tinggi akan tiba: ${closestCaution.ev.title} (${mytStr}, ${mins} minit lagi).`,
      reasonEn: `Upcoming High-impact USD news: ${closestCaution.ev.title} (${mytStr}, in ${mins} min).`,
      metric: `${mins}m · ${mytStr}`,
    };
  }

  return {
    id: 'news',
    nameBm: 'Ejen Berita USD',
    nameEn: 'US News Agent',
    verdict: 'PASS',
    reasonBm: 'Tiada berita USD berimpak tinggi dalam tempoh 60 minit terdekat.',
    reasonEn: 'No high-impact USD news within the next 60 minutes.',
    metric: 'Clear',
  };
}

function evaluateVolatilityAgent(snapshot: FeedSnapshot, nowMs: number, asset?: string): CouncilAgentReport {
  const provider = String(snapshot.providerName || '');
  if (/paused/i.test(provider)) {
    return {
      id: 'volatility',
      nameBm: 'Ejen Volatiliti & Risiko',
      nameEn: 'Volatility & Risk Agent',
      verdict: 'VETO',
      reasonBm: 'Enjin signal dijeda secara manual oleh Admin (OFF).',
      reasonEn: 'Signal engine is manually paused by Admin (OFF).',
      metric: 'PAUSED',
    };
  }

  if (/closed/i.test(provider)) {
    return {
      id: 'volatility',
      nameBm: 'Ejen Volatiliti & Risiko',
      nameEn: 'Volatility & Risk Agent',
      verdict: 'VETO',
      reasonBm: 'Pasaran sedang tutup — tiada kecairan untuk entry.',
      reasonEn: 'Market is currently closed — no liquidity for entries.',
      metric: 'CLOSED',
    };
  }

  const mkt = getXauMarketStatus(nowMs);
  if (!mkt.isOpen) {
    return {
      id: 'volatility',
      nameBm: 'Ejen Volatiliti & Risiko',
      nameEn: 'Volatility & Risk Agent',
      verdict: 'VETO',
      reasonBm: 'Pasaran XAU/USD tutup hujung minggu (Sabtu–Ahad) — tiada kecairan broker untuk entry.',
      reasonEn: 'XAU/USD market is closed for the weekend (Sat–Sun) — no broker liquidity for entries.',
      metric: 'CLOSED',
    };
  }

  const myt = toMytDate(nowMs);
  const day = myt.getUTCDay(); // 1 = Monday
  const hour = myt.getUTCHours();
  if (day === 1 && hour >= 6 && hour < 10) {
    return {
      id: 'volatility',
      nameBm: 'Ejen Volatiliti & Risiko',
      nameEn: 'Volatility & Risk Agent',
      verdict: 'VETO',
      reasonBm: 'Isnin awal — pembukaan minggu terlalu volatile, jangan entry lagi.',
      reasonEn: 'Early Monday open (06:00–10:00 MYT) — weekly open is too volatile, do not enter yet.',
      metric: 'MON OPEN',
    };
  }

  const m15 = snapshot.candlesByTf?.M15 ?? [];
  const atr14 = calculateATR(m15, 14);
  const latest = m15.length > 0 ? m15[m15.length - 1] : null;

  if (latest && atr14 > 0) {
    const latestRange = latest.high - latest.low;
    const ratio = latestRange / atr14;
    if (latestRange > 2.2 * atr14) {
      return {
        id: 'volatility',
        nameBm: 'Ejen Volatiliti & Risiko',
        nameEn: 'Volatility & Risk Agent',
        verdict: 'VETO',
        reasonBm: `Lonjakan volatiliti ekstrem pada M15 (${ratio.toFixed(2)}× ATR14 > 2.2×) — risiko stop-hunt tinggi.`,
        reasonEn: `Extreme M15 volatility spike (${ratio.toFixed(2)}× ATR14 > 2.2×) — high stop-hunt risk.`,
        metric: `${ratio.toFixed(2)}× ATR`,
      };
    }
    if (latestRange > 1.6 * atr14) {
      return {
        id: 'volatility',
        nameBm: 'Ejen Volatiliti & Risiko',
        nameEn: 'Volatility & Risk Agent',
        verdict: 'CAUTION',
        reasonBm: `Volatiliti M15 meningkat (${ratio.toFixed(2)}× ATR14 > 1.6×) — kawal saiz lot.`,
        reasonEn: `Elevated M15 volatility (${ratio.toFixed(2)}× ATR14 > 1.6×) — manage position size.`,
        metric: `${ratio.toFixed(2)}× ATR`,
      };
    }
    return {
      id: 'volatility',
      nameBm: 'Ejen Volatiliti & Risiko',
      nameEn: 'Volatility & Risk Agent',
      verdict: 'PASS',
      reasonBm: `Volatiliti M15 terkawal (${ratio.toFixed(2)}× ATR14).`,
      reasonEn: `M15 volatility normal (${ratio.toFixed(2)}× ATR14).`,
      metric: `${ratio.toFixed(2)}× ATR`,
    };
  }

  return {
    id: 'volatility',
    nameBm: 'Ejen Volatiliti & Risiko',
    nameEn: 'Volatility & Risk Agent',
    verdict: 'PASS',
    reasonBm: 'Volatiliti dalam julat normal.',
    reasonEn: 'Volatility within normal range.',
    metric: 'Normal',
  };
}

function evaluateSessionAgent(nowMs: number, asset?: string): CouncilAgentReport {
  const { activeWindow } = getKillzoneStatus(nowMs);
  if (activeWindow) {
    return {
      id: 'session',
      nameBm: 'Ejen Sesi Killzone',
      nameEn: 'Killzone Session Agent',
      verdict: 'PASS',
      reasonBm: `Sesi Killzone ${activeWindow.name} sedang aktif (${activeWindow.label}).`,
      reasonEn: `${activeWindow.name} Killzone session is active (${activeWindow.label}).`,
      metric: `${activeWindow.shortTag} · ${activeWindow.label}`,
    };
  }

  // Strictly block Off-Session entries (backtest showed Off-Session drives the bulk of losses)
  return {
    id: 'session',
    nameBm: 'Ejen Sesi Killzone',
    nameEn: 'Killzone Session Agent',
    verdict: 'VETO',
    reasonBm: 'Di luar sesi Killzone MYT (Asia 08–11 · London 15–18 · NY 21–00) — entry XAUUSD disekat untuk elak overtrading luar sesi.',
    reasonEn: 'Outside MYT Killzone windows (Asia 08–11 · London 15–18 · NY 21–00) — XAUUSD entries are blocked off-session.',
    metric: 'OFF-SESSION',
  };
}

function evaluateOrderflowAmdAgent(
  snapshot: FeedSnapshot,
  ai: AIEngineResult,
  nowMs: number,
): CouncilAgentReport {
  const m5 = snapshot.candlesByTf?.M5 ?? [];
  const closedM5 = m5.filter((c) => c.time + TF_DURATION_MS.M5 <= nowMs);
  const of = summarizeOrderflowConfluence(m5, closedM5, 'M5', snapshot.lastPrice, 1.5);
  const amd = analyzeAmdFromSnapshot(snapshot, nowMs);
  const dir = ai.status === 'BUY' || ai.status === 'SELL' ? ai.status : ai.candidateDirection;

  const pocPx = of.atActiveHvn?.pocPrice ?? of.atActiveHvn?.midpoint ?? of.hvn.nearestActivePoc?.pocPrice ?? of.hvn.nearestActivePoc?.midpoint ?? null;
  const pocTag = of.atActiveHvn
    ? `Zon HVN ${pocPx?.toFixed(1)}`
    : pocPx !== null
      ? `POC ${pocPx.toFixed(1)}`
      : 'HVN Scan';
  const metric = `${pocTag} · ${amd.shortBadge}`;

  // 1. Choppy Asia sweep on both sides -> CAUTION
  if (amd.phase === 'INVALID_CHOP') {
    return {
      id: 'orderflow',
      nameBm: 'Ejen Orderflow & AMD',
      nameEn: 'Orderflow & AMD Agent',
      verdict: 'CAUTION',
      reasonBm: `${amd.reasonBm} Pantau zon ${pocTag} sebelum entry penuh.`,
      reasonEn: `${amd.reasonEn} Watch ${pocTag} before full size.`,
      metric,
    };
  }

  // 2. Opposing heavy wick absorption -> CAUTION
  if (of.recentAbsorption && (dir === 'BUY' || dir === 'SELL') && of.recentAbsorption.side !== dir) {
    return {
      id: 'orderflow',
      nameBm: 'Ejen Orderflow & AMD',
      nameEn: 'Orderflow & AMD Agent',
      verdict: 'CAUTION',
      reasonBm: `Amaran: Serapan volume lawan arah (● Absorb ${of.recentAbsorption.side} @ ${of.recentAbsorption.price.toFixed(2)}, ${of.recentAbsorption.zScore}σ) dikesan.`,
      reasonEn: `Caution: Opposing heavy absorption (● Absorb ${of.recentAbsorption.side} @ ${of.recentAbsorption.price.toFixed(2)}, ${of.recentAbsorption.zScore}σ) detected.`,
      metric: `● ABSORB ${of.recentAbsorption.side} · ${amd.shortBadge}`,
    };
  }

  // 3. Opposing confirmed AMD Distribution -> CAUTION
  if (amd.phase === 'DISTRIBUTION' && (dir === 'BUY' || dir === 'SELL') && amd.signal !== dir) {
    return {
      id: 'orderflow',
      nameBm: 'Ejen Orderflow & AMD',
      nameEn: 'Orderflow & AMD Agent',
      verdict: 'CAUTION',
      reasonBm: `Fasa AMD Distribution (${amd.signal}) bertentangan dengan bias ${dir}. Pertimbang saiz lot lebih kecil.`,
      reasonEn: `AMD Distribution (${amd.signal}) opposes ${dir} bias. Consider reduced lot size.`,
      metric,
    };
  }

  // 4. High-conviction alignment (at active HVN/POC, aligned Absorption, or aligned AMD Distribution) -> PASS
  const alignedSignals: string[] = [];
  const alignedSignalsEn: string[] = [];
  if (of.atActiveHvn) {
    alignedSignals.push(`harga di zon ${of.atActiveHvn.isPoc ? 'POC' : 'HVN'} aktif (${pocPx?.toFixed(2)})`);
    alignedSignalsEn.push(`price at active ${of.atActiveHvn.isPoc ? 'POC' : 'HVN'} (${pocPx?.toFixed(2)})`);
  }
  if (of.recentAbsorption && of.recentAbsorption.side === dir) {
    alignedSignals.push(`● Absorb ${of.recentAbsorption.side} (${of.recentAbsorption.zScore}σ)`);
    alignedSignalsEn.push(`● Absorb ${of.recentAbsorption.side} (${of.recentAbsorption.zScore}σ)`);
  }
  if (amd.phase === 'DISTRIBUTION' && amd.signal === dir) {
    alignedSignals.push(`AMD Distribution ${amd.signal} sah`);
    alignedSignalsEn.push(`AMD Distribution ${amd.signal} confirmed`);
  }

  if (alignedSignals.length > 0) {
    return {
      id: 'orderflow',
      nameBm: 'Ejen Orderflow & AMD',
      nameEn: 'Orderflow & AMD Agent',
      verdict: 'PASS',
      reasonBm: `Konfluens institusi: ${alignedSignals.join(' + ')}.`,
      reasonEn: `Institutional confluence: ${alignedSignalsEn.join(' + ')}.`,
      metric: of.recentAbsorption ? `● ABSORB ${of.recentAbsorption.side} · ${amd.shortBadge}` : metric,
    };
  }

  return {
    id: 'orderflow',
    nameBm: 'Ejen Orderflow & AMD',
    nameEn: 'Orderflow & AMD Agent',
    verdict: 'PASS',
    reasonBm: `${amd.reasonBm}${pocPx !== null ? ` POC aktif terdekat: ${pocPx.toFixed(2)}.` : ''}`,
    reasonEn: `${amd.reasonEn}${pocPx !== null ? ` Nearest active POC: ${pocPx.toFixed(2)}.` : ''}`,
    metric,
  };
}

export function evaluateAgentCouncil({
  snapshot,
  ai,
  newsEvents,
  nowMs,
  asset,
}: EvaluateAgentCouncilInput): AgentCouncilResult {
  const agents: CouncilAgentReport[] = [
    evaluateStructureAgent(ai),
    evaluateTrendAgent(snapshot),
    evaluateNewsAgent(newsEvents, nowMs),
    evaluateVolatilityAgent(snapshot, nowMs, asset),
    evaluateSessionAgent(nowMs, asset),
    evaluateOrderflowAmdAgent(snapshot, ai, nowMs),
  ];

  const totalAgents = agents.length;
  const vetoedBy = agents.filter((a) => a.verdict === 'VETO').map((a) => a.id);
  const decision: 'ALLOW' | 'VETO' = vetoedBy.length > 0 ? 'VETO' : 'ALLOW';
  const passCount = agents.filter((a) => a.verdict === 'PASS').length;
  const cautionCount = agents.filter((a) => a.verdict === 'CAUTION').length;

  let headlineBm: string;
  let headlineEn: string;

  if (decision === 'VETO') {
    const vetoNamesBm = agents
      .filter((a) => a.verdict === 'VETO')
      .map((a) => a.nameBm)
      .join(', ');
    const vetoNamesEn = agents
      .filter((a) => a.verdict === 'VETO')
      .map((a) => a.nameEn)
      .join(', ');
    headlineBm = `VETO — Entry disekat oleh ${vetoNamesBm}.`;
    headlineEn = `VETO — Entry blocked by ${vetoNamesEn}.`;
  } else if (cautionCount > 0) {
    headlineBm = `ALLOW (${passCount}/${totalAgents} PASS · ${cautionCount} amaran) — Tiada veto, pantau syarat berhati-hati.`;
    headlineEn = `ALLOW (${passCount}/${totalAgents} PASS · ${cautionCount} caution) — No veto, monitor caution flags.`;
  } else {
    headlineBm = `ALLOW (${totalAgents}/${totalAgents} PASS) — Semua ejen majlis sebulat suara menyokong keadaan pasaran.`;
    headlineEn = `ALLOW (${totalAgents}/${totalAgents} PASS) — All council agents unanimously clear market conditions.`;
  }

  return {
    decision,
    vetoedBy,
    headlineBm,
    headlineEn,
    evaluatedAtMs: nowMs,
    agents,
  };
}
