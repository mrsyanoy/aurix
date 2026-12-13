import type { AIEngineResult, FeedSnapshot, SignalRecord } from './engine';
import type { LiveSignal } from '../worker/strategy';
import type { EconomicRelease } from '../worker/news';

export type SignalFeed = {
  updatedAtMs: number;
  evaluatedMs: number;
  checkedMs: number;
  active: LiveSignal | null;
  ai: AIEngineResult;
  snapshot: FeedSnapshot;
  historyVersion: number;
  ambiguous: number;
};
export type LiveBook = { feed: SignalFeed; history: SignalRecord[]; serverTime: number;
  news?: { events: EconomicRelease[]; updatedAtMs: number | null; source: string | null; unavailable?: string } };
