import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

import type { AssetId, LiveBook } from './feedTypes';
type SignalRequest = (signal: AbortSignal, prev?: LiveBook, asset?: AssetId) => Promise<LiveBook>;
export const SignalSource = createContext<SignalRequest | null>(null);

// Only the authenticated service can publish a live signal. Never fall back to
// local evaluation or demo history during an outage or on a new device.
export function useLiveBook(enabled: boolean, asset: AssetId = 'XAUUSD') {
  const read = useContext(SignalSource);
  const [state, setState] = useState<{book?: LiveBook, failed: boolean}>({failed:false});
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const last = useRef<LiveBook>();
  const lastSuccess = useRef(0);
  useEffect(() => {
    last.current = undefined;
    setState({failed:false});
    if (!enabled || !read) {
      setLoading(false);
      return;
    }
    let done = false;
    let busy = false;
    let controller: AbortController | undefined;
    const sync = async () => {
      if (busy || done) return;
      busy = true;
      setLoading(true);
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 12000);
      try {
        const reply = await read(controller.signal, last.current, asset);
        if (done) return;
        const {feed, serverTime} = reply;
        const snapshot = feed.snapshot ?? last.current?.feed.snapshot;
        const history = reply.history ?? last.current?.history;
        const news = reply.news ?? last.current?.news;
        const council = reply.council ?? last.current?.council;
        const age = serverTime - feed.updatedAtMs;
        const maxAge = asset === 'NAS100' ? 240000 : 150000;
        if (!Number.isFinite(age) || age < 0 || age > maxAge || !snapshot || snapshot.isDemo ||
            !history || history.length !== feed.historyVersion ||
            (feed.active?.direction ?? 'WAIT') !== feed.ai.status ||
            (last.current && last.current.feed.updatedAtMs > feed.updatedAtMs)) throw new Error('Feed unavailable');
        last.current = {feed:{...feed, snapshot}, history, serverTime, news, council};
        lastSuccess.current = Date.now();
        setState({book:last.current, failed:false});
      } catch {
        if (!done) setState({failed:true});
      } finally {
        clearTimeout(timeout);
        if (!done) setLoading(false);
        busy = false;
      }
    };
    void sync();
    const timer = window.setInterval(() => {
      if (!document.hidden) void sync();
    }, 15000);
    const resume = () => {
      if (!document.hidden) {
        if (Date.now() - lastSuccess.current > 30000) setState({failed:false});
        void sync();
      }
    };
    const forceRefresh = () => {
      last.current = undefined;
      setState({failed:false});
      void sync();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    window.addEventListener('aurix-force-refresh', forceRefresh);
    return () => {
      done = true;
      controller?.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('aurix-force-refresh', forceRefresh);
    };
  }, [read, enabled, asset, revision]);
  return {...state, loading, refresh};
}
