import type { AIEngineResult, FeedSnapshot, SignalRecord } from './engine';
import type { LiveSignal } from '../worker/strategy';
import type { EconomicRelease } from '../worker/news';
import type { AgentCouncilResult } from './council';
import type { M5AreaResult } from './m5AreaSignal';
import type { DolProResult } from './dolPro';

export type AssetId = 'XAUUSD';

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
