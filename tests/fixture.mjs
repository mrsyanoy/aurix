import { TF_DURATION_MS } from '../src/engine.ts';
export const closeMs = Date.UTC(2026, 11, 10, 7, 15); // 15:15 MYT
export const minute = 60_000;

// Build a trending series with a single swing broken on the final M15 close.
export function snapshot(sign, offset = 12.75, boundary = closeMs) {
  const candlesByTf = {};
  for (const [tf, duration] of Object.entries(TF_DURATION_MS)) {
    const end = boundary - boundary % duration;
    candlesByTf[tf] = Array.from({ length: 60 }, (_, i) => {
      const close = 2300 + sign * i * 0.5;
      const open = close - sign * 0.5;
      const pivot = tf === 'M15' && i === 54;
      return {
        time: end - (60 - i) * duration,
        open, close, volume: 1,
        high: Math.max(open, close) + (pivot && sign === 1 ? 2.35 : 0.1),
        low: Math.min(open, close) - (pivot && sign === -1 ? 2.35 : 0.1),
      };
    });
  }
  return {
    symbol: 'XAU/USD', isDemo: false, providerName: 'test', updatedAtMs: boundary,
    basisOffsetUsd: offset, candlesByTf, lastPrice: 2300 + sign * 29.5, bid: 2299.85 + sign * 29.5, ask: 2300.15 + sign * 29.5, dailyOpen: 2300,
  };
}

