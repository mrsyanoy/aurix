import type { AIEngineResult, EngineConfig, FeedSnapshot, SignalRecord } from './engine';
import type { LiveSignal } from '../worker/strategy';
import type { EconomicRelease } from '../worker/news';
import type { AgentCouncilResult } from './council';
import type { M5AreaResult } from './m5AreaSignal';
import type { DolProResult } from './dolPro';

export type AssetId = 'XAUUSD' | 'NAS100';

export const NAS100_CONFIG: EngineConfig = {
  usdPerPip: 1.0,
  zoneWidthPips: 25,
  slPips: 60,
  tp1Pips: 35,
  tp2Pips: 70,
  tp3Pips: 120,
  beTriggerPips: 45,
  confluenceThreshold: 60,
  brokerOffsetUsd: 0,
  zoneEngine: 'xauMaster',
};

export type SignalFeed = {
  updatedAtMs: number;
  evaluatedMs: number;
  checkedMs: number;
  active: LiveSignal | null;
  ai: AIEngineResult;
  snapshot: FeedSnapshot;
  historyVersion: number;
  ambiguous: number;
  /** Consecutive Stop Loss count for the 2-SL Circuit Breaker. */
  consecutiveLosses?: number;
  /** UTC ms until which new entries are paused after 2 consecutive Stop Losses. */
  cooldownUntilMs?: number;
};
export type EngineControlState = {
  paused: boolean;
  reason?: string;
  updatedAtMs?: number;
  marketOpen?: boolean;
  marketClosedReason?: string;
};

export type LiveBook = { feed: SignalFeed; history: SignalRecord[]; serverTime: number;
  news?: { events: EconomicRelease[]; updatedAtMs: number | null; source: string | null; unavailable?: string };
  council?: AgentCouncilResult;
  engineControl?: EngineControlState;
  m5Sniper?: M5AreaResult;
  dolPro?: DolProResult };
