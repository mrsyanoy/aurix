import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  Power,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';

import { SignalSource } from './liveFeed';
import type { AssetId, LiveBook } from './feedTypes';

export const SessionControls = React.createContext<React.ReactNode>(null);
export type PushApiFn = (
  path: '/push/subscribe' | '/push/alerts' | '/push/test' | '/push/unsubscribe',
  payload: Record<string, unknown>
) => Promise<{ ok: boolean; error?: string; status?: number; testResult?: { ok: boolean; status?: number; error?: string } | null }>;
export const PushApiContext = React.createContext<PushApiFn | null>(null);
export const ACCESS_API_BASE = (import.meta.env.DEV && import.meta.env.VITE_LOCAL_TEST_API) || 'https://flat-art-7e0c.mohamadsyafiqrozi1103.workers.dev';

const STORAGE_ACCESS_KEY = 'xau_cd_srv_access_key';
const STORAGE_ACCESS_META = 'xau_cd_srv_access_meta';
const STORAGE_ADMIN_KEY = 'xau_cd_srv_admin_key';
const STORAGE_DEVICE_ID = 'xau_cd_srv_device_id';

interface KeyRecord {
  key: string;
  label: string;
  durationDays: number;
  lockDevice: boolean;
  deviceId: string | null;
  createdAt: number;
  activatedAt: number | null;
  expiresAt: number | null;
  revoked: boolean;
  status: 'UNUSED' | 'ACTIVE' | 'EXPIRED' | 'REVOKED';
  remainingDays: number;
  remainingHours: number;
}

type AuthRole = 'none' | 'user' | 'admin';

function lsGet(k: string): string {
  try {
    return window.localStorage.getItem(k) || '';
  } catch {
    return '';
  }
}

function lsSet(k: string, v: string): void {
  try {
    window.localStorage.setItem(k, v);
  } catch {
    // ignore storage quota / private mode errors
  }
}

function lsRemove(k: string): void {
  try {
    window.localStorage.removeItem(k);
  } catch {
    // ignore
  }
}

function getOrCreateDeviceId(): string {
  const existing = lsGet(STORAGE_DEVICE_ID);
  if (existing && existing.length >= 12) return existing;
  let generated = '';
  try {
    const arr = new Uint8Array(12);
    window.crypto.getRandomValues(arr);
    generated = 'DEV-' + Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    generated = 'DEV-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  lsSet(STORAGE_DEVICE_ID, generated);
  return generated;
}

function formatMytDate(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  const d = new Date(ms + 8 * 3600 * 1000);
  const pad = (v: number) => String(v).padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];
  return `${pad(d.getUTCDate())} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} MYT`;
}

function formatRemainingShort(expiresAt: number | null | undefined): string {
  if (!expiresAt) return 'Aktif';
  const diff = expiresAt - Date.now();
  if (diff <= 0) return 'Tamat Tempoh';
  const days = Math.floor(diff / (24 * 3600 * 1000));
  const hours = Math.floor((diff % (24 * 3600 * 1000)) / (3600 * 1000));
  if (days >= 1) return `${days}h ${hours}j lagi`;
  const mins = Math.max(1, Math.floor((diff % (3600 * 1000)) / 60000));
  return `${hours}j ${mins}m lagi`;
}

async function apiPost<T = Record<string, unknown>>(path: string, payload: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${ACCESS_API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return data;
}

export const AccessGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [role, setRole] = useState<AuthRole>('none');
  const [checking, setChecking] = useState<boolean>(true);
  const [userRecord, setUserRecord] = useState<KeyRecord | null>(null);
  const [adminKeyValue, setAdminKeyValue] = useState<string>('');
  const [offlineNote, setOfflineNote] = useState<string | null>(null);

  // Login screen state
  const [loginMode, setLoginMode] = useState<'user' | 'admin'>('user');
  const [keyInput, setKeyInput] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Admin modal state
  const [showAdminModal, setShowAdminModal] = useState<boolean>(false);
  const [records, setRecords] = useState<KeyRecord[]>([]);
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [adminErr, setAdminErr] = useState<string | null>(null);
  const [adminToast, setAdminToast] = useState<string | null>(null);
  const [enginePaused, setEnginePaused] = useState<boolean>(false);
  const [engineReasonInput, setEngineReasonInput] = useState<string>('');
  const [xauMarketInfo, setXauMarketInfo] = useState<{ isOpen: boolean; reasonBm: string } | null>(null);
  const [engineBusy, setEngineBusy] = useState<boolean>(false);
  const [resetBusy, setResetBusy] = useState<'none' | 'refresh' | 'full'>('none');
  const [quickSyncBanner, setQuickSyncBanner] = useState<string | null>(null);
  const [storageStats, setStorageStats] = useState<{
    xauClosedRows: number;
    xauAmbiguousRows: number;
    xauOpenRows: number;
    nasHistoryRows: number;
    lastUpdatedMs: number | null;
    xauPrice: number | null;
  } | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'UNUSED' | 'EXPIRED' | 'REVOKED'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Create key form state
  const [newLabel, setNewLabel] = useState<string>('');
  const [newDuration, setNewDuration] = useState<number>(14);
  const [newLockDevice, setNewLockDevice] = useState<boolean>(true);
  const [newStartNow, setNewStartNow] = useState<boolean>(false);
  const [newCustomKey, setNewCustomKey] = useState<string>('');
  const [creatingKey, setCreatingKey] = useState<boolean>(false);
  const [lastCreated, setLastCreated] = useState<KeyRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const showTempToast = useCallback((msg: string) => {
    setAdminToast(msg);
    window.setTimeout(() => setAdminToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  const copyText = useCallback(
    async (text: string, tag: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopiedId(tag);
        showTempToast('Disalin ke papan klip!');
        window.setTimeout(() => setCopiedId((prev) => (prev === tag ? null : prev)), 1800);
      } catch {
        showTempToast('Gagal menyalin automatik — sila salin secara manual.');
      }
    },
    [showTempToast]
  );

  const handleLogout = useCallback(() => {
    lsRemove(STORAGE_ACCESS_KEY);
    lsRemove(STORAGE_ACCESS_META);
    lsRemove(STORAGE_ADMIN_KEY);
    setRole('none');
    setUserRecord(null);
    setAdminKeyValue('');
    setShowAdminModal(false);
    setOfflineNote(null);
    setErrorMsg(null);
    setKeyInput('');
  }, []);

  const verifyUserKey = useCallback(async (key: string, silent: boolean) => {
    const deviceId = getOrCreateDeviceId();
    try {
      const data = await apiPost<{ ok: boolean; error?: string; reason?: string } & Partial<KeyRecord>>('/verify', {
        key,
        deviceId,
      });
      if (data.ok && data.key) {
        const rec = data as KeyRecord;
        lsSet(STORAGE_ACCESS_KEY, rec.key);
        lsSet(STORAGE_ACCESS_META, JSON.stringify(rec));
        setUserRecord(rec);
        setRole('user');
        setOfflineNote(null);
        setErrorMsg(null);
        return true;
      }
      lsRemove(STORAGE_ACCESS_KEY);
      lsRemove(STORAGE_ACCESS_META);
      setRole('none');
      setUserRecord(null);
      setErrorMsg(data.error || 'Access Key tidak sah atau telah tamat tempoh.');
      return false;
    } catch {
      if (silent) {
        const cachedRaw = lsGet(STORAGE_ACCESS_META);
        if (cachedRaw) {
          try {
            const cached = JSON.parse(cachedRaw) as KeyRecord;
            if (cached.expiresAt && Date.now() < cached.expiresAt) {
              setUserRecord(cached);
              setRole('user');
              setOfflineNote('Mod luar talian (disahkan dari cache)');
              return true;
            }
          } catch {
            // ignore
          }
        }
      }
      setErrorMsg('Tidak dapat menyambung ke pelayan Access Key. Sila semak sambungan internet anda.');
      return false;
    }
  }, []);

  // Initial session check on mount
  useEffect(() => {
    let active = true;
    (async () => {
      const savedAdmin = lsGet(STORAGE_ADMIN_KEY);
      if (savedAdmin) {
        try {
          const res = await apiPost<{ ok: boolean }>('/admin/login', { adminKey: savedAdmin });
          if (active && res.ok) {
            setAdminKeyValue(savedAdmin);
            setRole('admin');
            setChecking(false);
            return;
          }
          lsRemove(STORAGE_ADMIN_KEY);
        } catch {
          if (active) {
            setAdminKeyValue(savedAdmin);
            setRole('admin');
            setOfflineNote('Admin (luar talian)');
            setChecking(false);
            return;
          }
        }
      }

      const savedKey = lsGet(STORAGE_ACCESS_KEY);
      if (savedKey) {
        await verifyUserKey(savedKey, true);
      }
      if (active) setChecking(false);
    })();
    return () => {
      active = false;
    };
  }, [verifyUserKey]);

  // Periodic background verification every 5 minutes for regular users (catches expiry & admin revoke!)
  useEffect(() => {
    if (role !== 'user') return;
    const savedKey = lsGet(STORAGE_ACCESS_KEY);
    if (!savedKey) return;
    const timer = window.setInterval(() => {
      verifyUserKey(savedKey, true);
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [role, verifyUserKey]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = keyInput.trim();
    if (!cleaned) {
      setErrorMsg(loginMode === 'admin' ? 'Sila masukkan Admin Key.' : 'Sila masukkan Access Key anda.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (loginMode === 'admin') {
        const res = await apiPost<{ ok: boolean; error?: string }>('/admin/login', { adminKey: cleaned });
        if (res.ok) {
          lsSet(STORAGE_ADMIN_KEY, cleaned);
          setAdminKeyValue(cleaned);
          setRole('admin');
          setShowAdminModal(true);
          setKeyInput('');
        } else {
          setErrorMsg(res.error || 'Admin Key tidak tepat.');
        }
      } else {
        await verifyUserKey(cleaned, false);
      }
    } catch {
      setErrorMsg('Ralat rangkaian semasa menyemak kunci. Sila cuba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  const fetchAdminKeys = useCallback(async () => {
    if (!adminKeyValue) return;
    setLoadingList(true);
    setAdminErr(null);
    try {
      const res = await apiPost<{ ok: boolean; records?: KeyRecord[]; error?: string }>('/admin/list', {
        adminKey: adminKeyValue,
      });
      if (res.ok && Array.isArray(res.records)) {
        setRecords(res.records);
      } else {
        setAdminErr(res.error || 'Gagal memuatkan senarai Access Key.');
      }
    } catch {
      setAdminErr('Tidak dapat berhubung dengan pelayan Cloudflare Worker.');
    } finally {
      setLoadingList(false);
    }
  }, [adminKeyValue]);

  const fetchEngineControl = useCallback(async () => {
    if (!adminKeyValue) return;
    try {
      const res = await apiPost<{
        ok: boolean;
        control?: { paused: boolean; reason?: string };
        xauMarket?: { isOpen: boolean; reasonBm: string };
      }>('/admin/engine', { adminKey: adminKeyValue });
      if (res.ok && res.control) {
        setEnginePaused(Boolean(res.control.paused));
        setEngineReasonInput(res.control.reason || '');
        if (res.xauMarket) setXauMarketInfo(res.xauMarket);
      }
    } catch {
      // Ignore transient fetch errors; user can retry via toggle
    }
  }, [adminKeyValue]);

  const handleToggleEngine = async (nextPaused: boolean) => {
    if (!adminKeyValue) return;
    setEngineBusy(true);
    setAdminErr(null);
    try {
      const res = await apiPost<{
        ok: boolean;
        control?: { paused: boolean; reason?: string };
        xauMarket?: { isOpen: boolean; reasonBm: string };
        error?: string;
      }>('/admin/engine', {
        adminKey: adminKeyValue,
        action: 'set',
        paused: nextPaused,
        reason: nextPaused ? engineReasonInput.trim() : '',
      });
      if (res.ok && res.control) {
        setEnginePaused(Boolean(res.control.paused));
        setEngineReasonInput(res.control.reason || '');
        if (res.xauMarket) setXauMarketInfo(res.xauMarket);
        showTempToast(
          res.control.paused
            ? 'Enjin signal DIMATIKAN (OFF) — tiada signal & settlement baharu.'
            : 'Enjin signal DIHIDUPKAN (ON) — berjalan ikut jadual pasaran.'
        );
      } else {
        setAdminErr(res.error || 'Gagal mengemas kini status suis enjin.');
      }
    } catch {
      setAdminErr('Ralat sambungan semasa menukar suis enjin.');
    } finally {
      setEngineBusy(false);
    }
  };

  const fetchStorageStats = useCallback(async () => {
    if (!adminKeyValue) return;
    try {
      const res = await apiPost<{
        ok: boolean;
        stats?: {
          xauClosedRows: number;
          xauAmbiguousRows: number;
          xauOpenRows: number;
          nasHistoryRows: number;
          lastUpdatedMs: number | null;
          xauPrice: number | null;
        };
      }>('/admin/reset', { adminKey: adminKeyValue, action: 'stats' });
      if (res.ok && res.stats) {
        setStorageStats(res.stats);
      }
    } catch {
      // Ignore transient stat read error
    }
  }, [adminKeyValue]);

  const handleResetCloudflare = useCallback(
    async (mode: 'refresh' | 'full') => {
      if (!adminKeyValue) return;
      if (
        mode === 'full' &&
        !window.confirm(
          'Reset Penuh akan memadam SEMUA sejarah rekod signal lama (XAUUSD & NAS100) di Cloudflare D1 dan memuat semula data live baharu dari kosong. Access Key pelanggan TIDAK akan dipadam. Teruskan?'
        )
      ) {
        return;
      }
      setResetBusy(mode);
      setAdminErr(null);
      try {
        const res = await apiPost<{
          ok: boolean;
          mode?: string;
          removedRows?: number;
          after?: {
            xauClosedRows: number;
            xauAmbiguousRows: number;
            xauOpenRows: number;
            nasHistoryRows: number;
            lastUpdatedMs: number | null;
            xauPrice: number | null;
          };
          xauSyncErr?: string | null;
          error?: string;
        }>('/admin/reset', { adminKey: adminKeyValue, mode });
        if (res.ok) {
          if (res.after) setStorageStats(res.after);
          window.dispatchEvent(new CustomEvent('aurix-force-refresh'));
          const pxTxt = res.after?.xauPrice ? ` · XAU Live $${res.after.xauPrice.toFixed(2)}` : '';
          const msg =
            mode === 'full'
              ? `Reset Penuh selesai! Rekod signal dikosongkan & data live dimuat semula${pxTxt}.`
              : `Cache Cloudflare dibersihkan (${res.removedRows ?? 0} rekod lapuk dipadam) & data live disegarkan${pxTxt}.`;
          showTempToast(msg);
          setQuickSyncBanner(msg);
          window.setTimeout(() => setQuickSyncBanner((prev) => (prev === msg ? null : prev)), 4500);
        } else {
          setAdminErr(res.error || 'Gagal reset data Cloudflare.');
        }
      } catch {
        setAdminErr('Ralat sambungan semasa reset data Cloudflare.');
      } finally {
        setResetBusy('none');
      }
    },
    [adminKeyValue, showTempToast]
  );

  useEffect(() => {
    if (role === 'admin' && showAdminModal) {
      fetchAdminKeys();
      fetchEngineControl();
      fetchStorageStats();
    }
  }, [role, showAdminModal, fetchAdminKeys, fetchEngineControl, fetchStorageStats]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminKeyValue) return;
    setCreatingKey(true);
    setAdminErr(null);
    try {
      const res = await apiPost<{ ok: boolean; record?: KeyRecord; error?: string }>('/admin/create', {
        adminKey: adminKeyValue,
        label: newLabel.trim(),
        durationDays: Math.max(1, Number(newDuration) || 14),
        lockDevice: newLockDevice,
        startImmediately: newStartNow,
        customKey: newCustomKey.trim() || undefined,
      });
      if (res.ok && res.record) {
        setLastCreated(res.record);
        setNewLabel('');
        setNewCustomKey('');
        showTempToast(`Access Key ${res.record.key} (${res.record.durationDays} hari) berjaya dijana!`);
        await fetchAdminKeys();
      } else {
        setAdminErr(res.error || 'Gagal menjana Access Key.');
      }
    } catch {
      setAdminErr('Ralat sambungan semasa menjana key.');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleKeyAction = async (
    key: string,
    action: 'revoke' | 'unrevoke' | 'extend' | 'reset_device' | 'toggle_lock' | 'delete',
    extraDays?: number
  ) => {
    if (!adminKeyValue) return;
    if (action === 'delete' && !window.confirm(`Padam Access Key ${key} secara kekal?`)) return;
    setBusyKey(`${key}:${action}`);
    setAdminErr(null);
    try {
      const res = await apiPost<{ ok: boolean; error?: string }>('/admin/action', {
        adminKey: adminKeyValue,
        key,
        action,
        extraDays,
      });
      if (res.ok) {
        const msgMap: Record<typeof action, string> = {
          revoke: `${key} disekat.`,
          unrevoke: `${key} diaktifkan semula.`,
          extend: `${key} dilanjutkan +${extraDays || 14} hari.`,
          reset_device: `Kunci peranti ${key} direset.`,
          toggle_lock: `Tetapan had peranti ${key} dikemas kini.`,
          delete: `${key} dipadam.`,
        };
        showTempToast(msgMap[action]);
        if (action === 'delete' && lastCreated?.key === key) setLastCreated(null);
        await fetchAdminKeys();
      } else {
        setAdminErr(res.error || 'Tindakan gagal.');
      }
    } catch {
      setAdminErr('Ralat sambungan ke pelayan.');
    } finally {
      setBusyKey(null);
    }
  };

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (!q) return true;
      return r.key.toLowerCase().includes(q) || (r.label || '').toLowerCase().includes(q);
    });
  }, [records, statusFilter, searchQuery]);

  const counts = useMemo(() => {
    return {
      ALL: records.length,
      ACTIVE: records.filter((r) => r.status === 'ACTIVE').length,
      UNUSED: records.filter((r) => r.status === 'UNUSED').length,
      EXPIRED: records.filter((r) => r.status === 'EXPIRED').length,
      REVOKED: records.filter((r) => r.status === 'REVOKED').length,
    };
  }, [records]);

  const buildWhatsappMessage = (rec: KeyRecord) => {
    const startNote = rec.activatedAt
      ? `Tamat pada: ${formatMytDate(rec.expiresAt)}`
      : `Tempoh ${rec.durationDays} hari bermula sebaik sahaja anda login buat kali pertama.`;
    return [
      `🔑 *Akses AURIX*`,
      ``,
      `Pautan App: https://mrsyanoy.github.io/aurix/`,
      `Access Key: *${rec.key}*`,
      `Tempoh: *${rec.durationDays} Hari*`,
      startNote,
      rec.lockDevice ? `Nota: Key ini terhad untuk 1 peranti sahaja.` : '',
    ]
      .filter(Boolean)
      .join('\n');
  };

  const renderLoginVideoBg = () => (
    <>
      <style>{`
        @keyframes aurixFloat {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-6px); }
        }
        @keyframes aurixPulseGlow {
          0%, 100% { box-shadow: 0 0 24px rgba(0, 230, 118, 0.22), 0 0 48px rgba(212, 175, 55, 0.12); }
          50% { box-shadow: 0 0 36px rgba(0, 230, 118, 0.38), 0 0 64px rgba(212, 175, 55, 0.22); }
        }
        .aurix-float-card {
          animation: aurixFloat 6s ease-in-out infinite;
        }
        .aurix-glow-badge {
          animation: aurixPulseGlow 4s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .aurix-float-card, .aurix-glow-badge { animation: none; }
        }
      `}</style>
      <video
        className="fixed inset-0 w-full h-full object-cover pointer-events-none select-none z-0"
        src="./login-bg.mp4"
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
      />
      <div className="fixed inset-0 z-0 pointer-events-none bg-gradient-to-b from-[#05070A]/45 via-[#05070A]/35 to-[#05070A]/75" />
    </>
  );

  // Loading state while validating stored session
  const readSignals = useCallback(async (signal: AbortSignal, prev?: LiveBook, asset: AssetId = 'XAUUSD') => {
    const auth = role === 'admin' ? {adminKey: adminKeyValue}
      : {key:userRecord?.key, deviceId:getOrCreateDeviceId()};
    const response = await fetch(ACCESS_API_BASE + '/signals', {
      method: 'POST', signal, cache: 'no-store',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({...auth, asset, historyVersion:prev?.feed.historyVersion,
        snapshotMs:prev?.feed.snapshot.updatedAtMs}),
    });
    if (!response.ok) throw new Error('Signal sync failed');
    return response.json();
  }, [role, adminKeyValue, userRecord?.key]);

  const postPush = useCallback<PushApiFn>(
    async (path, payload) => {
      const auth =
        role === 'admin'
          ? { adminKey: adminKeyValue, deviceId: getOrCreateDeviceId() }
          : { key: userRecord?.key, deviceId: getOrCreateDeviceId() };
      return apiPost<{ ok: boolean; error?: string; status?: number; testResult?: { ok: boolean; status?: number; error?: string } | null }>(
        path,
        { ...auth, ...payload }
      );
    },
    [role, adminKeyValue, userRecord?.key]
  );

  if (checking) {
    return (
      <div className="relative min-h-screen bg-[#05070A] text-white flex flex-col items-center justify-center p-6 gap-3 overflow-hidden">
        {renderLoginVideoBg()}
        <div className="relative z-10 flex flex-col items-center gap-3 bg-[#0B0F14]/65 backdrop-blur-xl border border-white/15 rounded-2xl px-8 py-6 shadow-2xl">
          <div className="w-12 h-12 rounded-2xl bg-[#00E676]/15 border border-[#00E676]/40 flex items-center justify-center animate-pulse">
            <KeyRound className="w-6 h-6 text-[#00E676]" />
          </div>
          <div className="text-sm font-semibold text-slate-100">Menyemak pengesahan Access Key...</div>
          <div className="text-xs text-slate-400 font-mono tracking-widest">AURIX</div>
        </div>
      </div>
    );
  }

  // Locked screen when not authenticated
  if (role === 'none') {
    return (
      <div className="relative min-h-dvh bg-[#05070A] text-white flex items-center justify-center p-3 sm:p-4">
        {renderLoginVideoBg()}
        <div className="aurix-float-card relative z-10 w-full min-w-0 max-w-md bg-[#0B0F14]/85 sm:bg-[#0B0F14]/65 backdrop-blur-xl border border-white/15 rounded-2xl p-4 sm:p-6 shadow-[0_24px_70px_rgba(0,0,0,0.75)] space-y-4 sm:space-y-5">
          <div className="text-center space-y-2">
            <div className="aurix-glow-badge w-14 h-14 mx-auto rounded-2xl bg-[#00E676]/15 border border-[#00E676]/45 flex items-center justify-center">
              {loginMode === 'admin' ? (
                <ShieldCheck className="w-7 h-7 text-[#00E676]" />
              ) : (
                <Lock className="w-7 h-7 text-[#00E676]" />
              )}
            </div>
            <h1 className="text-2xl font-extrabold tracking-widest text-white drop-shadow">AURIX</h1>
            <p className="text-sm sm:text-xs text-slate-300 text-balance">
              {loginMode === 'admin'
                ? 'Log masuk Admin untuk mengurus & menjana Access Key pengguna.'
                : 'Masukkan Access Key anda untuk membuka dashboard dagangan live.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#05070A]/70 border border-white/10">
            <button
              type="button"
              onClick={() => {
                setLoginMode('user');
                setErrorMsg(null);
                setKeyInput('');
              }}
              className={`py-2 rounded-lg text-xs max-sm:min-h-11 max-sm:text-[13px] text-balance font-bold transition cursor-pointer ${
                loginMode === 'user'
                  ? 'bg-[#00E676] text-[#05070A]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Access Key Pengguna
            </button>
            <button
              type="button"
              onClick={() => {
                setLoginMode('admin');
                setErrorMsg(null);
                setKeyInput('');
              }}
              className={`py-2 rounded-lg text-xs max-sm:min-h-11 max-sm:text-[13px] font-bold transition cursor-pointer ${
                loginMode === 'admin'
                  ? 'bg-[#00E676] text-[#05070A]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Admin Panel
            </button>
          </div>

          <form onSubmit={handleLoginSubmit} className="space-y-3">
            <div>
              <label htmlFor="access-code" className="block text-[13px] sm:text-[11px] font-semibold text-slate-300 mb-1.5">
                {loginMode === 'admin' ? 'Kata Laluan Admin (ADMIN_KEY)' : 'Kod Access Key'}
              </label>
              <input
                id="access-code" type={loginMode === 'admin' ? 'password' : 'text'}
                value={keyInput}
                onChange={(e) => {
                  setKeyInput(e.target.value);
                  setErrorMsg(null);
                }}
                placeholder={loginMode === 'admin' ? 'Masukkan ADMIN_KEY...' : 'Contoh: GOLD-XXXX-XXXX'}
                autoComplete="off"
                spellCheck={false}
                className="w-full min-w-0 rounded-xl bg-[#05070A]/75 border border-white/15 focus:border-[#00E676] focus:outline-none px-3 sm:px-3.5 py-2.5 text-base sm:text-sm font-mono text-white sm:tracking-wider max-sm:placeholder:text-sm"
              />
            </div>

            {errorMsg && (
              <div className="flex items-start gap-2 rounded-xl bg-rose-500/15 border border-rose-500/40 px-3 py-2.5 text-xs text-rose-200">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !keyInput.trim()}
              className="w-full py-2.5 max-sm:min-h-12 rounded-xl bg-[#00E676] hover:brightness-110 disabled:opacity-60 text-[#05070A] font-extrabold text-sm transition cursor-pointer flex items-center justify-center gap-2"
            >
              <KeyRound className="w-4 h-4" />
              {submitting
                ? 'Mengesahkan...'
                : loginMode === 'admin'
                  ? 'Masuk sebagai Admin'
                  : 'Aktifkan & Buka Dashboard'}
            </button>
          </form>

          <div className="text-xs leading-relaxed sm:text-[11px] text-slate-300 sm:text-slate-400 text-center text-balance pt-2 border-t border-white/10">
            Pengesahan pelayan masa nyata · Hubungi Admin jika tiada key atau tamat tempoh.
          </div>
        </div>
      </div>
    );
  }

  const controls = (
    <div className="aurix-session flex items-center gap-1.5 bg-[#0B0F14]/95 border border-[#243142] backdrop-blur-md rounded-full px-3 py-1.5 shadow-2xl text-xs sm:text-[11px]">
        {role === 'admin' ? (
          <>
            <button
              type="button"
              onClick={() => setShowAdminModal(true)}
              className="inline-flex items-center gap-1.5 text-[#00E676] font-bold hover:underline cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Admin Keys</span>
            </button>
            <span className="text-slate-600">|</span>
            <button
              type="button"
              disabled={resetBusy !== 'none'}
              onClick={() => handleResetCloudflare('refresh')}
              title="Padam cache lapuk Cloudflare & muat semula harga/carta live sekarang"
              className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 font-semibold disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${resetBusy !== 'none' ? 'animate-spin' : ''}`} />
              <span>{resetBusy !== 'none' ? 'Reset...' : 'Reset Data'}</span>
            </button>
            <span className="text-slate-600">|</span>
            <button
              type="button"
              onClick={handleLogout}
              title="Log keluar Admin"
              className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-400 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="inline">Keluar</span>
            </button>
          </>
        ) : (
          <>
            <KeyRound className="w-3.5 h-3.5 text-[#00E676] shrink-0" />
            <span className="font-mono text-slate-200 font-semibold">
              {formatRemainingShort(userRecord?.expiresAt)}
            </span>
            {offlineNote && <span className="text-[10px] text-amber-400">({offlineNote})</span>}
            <span className="text-slate-600">|</span>
            <button
              type="button"
              onClick={handleLogout}
              title="Log keluar Access Key"
              className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-400 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="inline">Keluar</span>
            </button>
          </>
        )}
      </div>
  );

  return (
    <>
      <SignalSource.Provider value={readSignals}>
        <PushApiContext.Provider value={postPush}>
          <SessionControls.Provider value={controls}>
            {quickSyncBanner && !showAdminModal && (
              <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-xl bg-[#0B0F14]/95 border border-[#00E676]/50 px-3.5 py-2.5 text-xs font-semibold text-[#00E676] shadow-2xl flex items-center gap-2 backdrop-blur-md">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{quickSyncBanner}</span>
              </div>
            )}
            {children}
          </SessionControls.Provider>
        </PushApiContext.Provider>
      </SignalSource.Provider>

      {/* ADMIN ACCESS KEY MANAGER MODAL */}
      {role === 'admin' && showAdminModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="aurix-admin bg-[#0B0F14] border border-[#243142] rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl my-auto">
            {/* Header */}
            <div className="px-4 py-3.5 border-b border-[#1B2430] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#00E676]" />
                <div>
                  <h2 className="text-sm font-extrabold text-white">Panel Admin · Pengurusan Access Key</h2>
                  <p className="text-[11px] text-slate-400">
                    Jana key, pantau baki masa, reset peranti &amp; sekat akses.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAdminModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#141C26] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 sm:p-4 space-y-4 max-h-[80vh] overflow-y-auto overscroll-contain">
              {adminToast && (
                <div className="rounded-xl bg-[#00E676]/15 border border-[#00E676]/40 px-3 py-2 text-xs font-semibold text-[#00E676] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{adminToast}</span>
                </div>
              )}

              {adminErr && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-3 py-2 text-xs text-rose-300 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{adminErr}</span>
                </div>
              )}

              {/* Engine ON/OFF Master Switch + Automatic Weekend Schedule Status */}
              <div className="bg-[#080B0F] border border-[#243142] rounded-xl p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Power className={`w-4 h-4 ${enginePaused ? 'text-rose-400' : 'text-[#00E676]'}`} />
                    <span className="text-xs font-bold text-white">Suis Enjin Signal (ON / OFF)</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {xauMarketInfo && (
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                          xauMarketInfo.isOpen
                            ? 'bg-[#00E676]/10 border-[#00E676]/35 text-[#00E676]'
                            : 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                        }`}
                      >
                        {xauMarketInfo.isOpen ? 'XAU: Pasaran Buka' : 'XAU: Tutup Hujung Minggu (Auto)'}
                      </span>
                    )}
                    <span
                      className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                        enginePaused
                          ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                          : 'bg-[#00E676]/15 border-[#00E676]/40 text-[#00E676]'
                      }`}
                    >
                      {enginePaused ? 'SUIS ADMIN: OFF' : 'SUIS ADMIN: ON'}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Sabtu &amp; Ahad ditutup secara automatik (Jumaat 17:00 ET – Ahad 18:00 ET). Guna suis manual ini untuk jeda tambahan semasa cuti umum atau penyelenggaraan.
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    value={engineReasonInput}
                    onChange={(e) => setEngineReasonInput(e.target.value)}
                    placeholder="Nota jeda (pilihan, cth: Cuti Umum US)"
                    className="flex-1 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none px-3 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    disabled={engineBusy}
                    onClick={() => handleToggleEngine(!enginePaused)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shrink-0 ${
                      enginePaused
                        ? 'bg-[#00E676] text-[#05070A] hover:brightness-110'
                        : 'bg-rose-500/20 text-rose-200 border border-rose-500/50 hover:bg-rose-500/30'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                    {engineBusy
                      ? 'Menyimpan...'
                      : enginePaused
                        ? 'Hidupkan Enjin (ON)'
                        : 'Matikan Enjin (OFF)'}
                  </button>
                </div>
              </div>

              {/* Cloudflare Storage Reset & Instant Live Re-Sync Card */}
              <div className="bg-[#080B0F] border border-sky-500/35 rounded-xl p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <RefreshCw className={`w-4 h-4 text-sky-400 ${resetBusy !== 'none' ? 'animate-spin' : ''}`} />
                    <span className="text-xs font-bold text-white">Reset &amp; Segarkan Data Cloudflare (D1 / Cache)</span>
                  </div>
                  {storageStats && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-500/10 border border-sky-400/35 text-sky-200">
                      XAU: {storageStats.xauClosedRows} rekod · Lapuk: {storageStats.xauAmbiguousRows} · NAS: {storageStats.nasHistoryRows}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Jika carta atau signal terasa lambat / tersangkut, klik <strong>Reset Cache &amp; Muat Semula Live</strong> untuk memadam cache lapuk dan menarik semula harga &amp; lilin terkini serta-merta. Access Key pelanggan kekal selamat.
                </p>
                <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2">
                  <button
                    type="button"
                    disabled={resetBusy !== 'none'}
                    onClick={() => handleResetCloudflare('refresh')}
                    className="flex-1 px-3.5 py-2 rounded-lg text-xs font-extrabold cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5 bg-sky-500 text-[#05070A] hover:brightness-110"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${resetBusy === 'refresh' ? 'animate-spin' : ''}`} />
                    {resetBusy === 'refresh'
                      ? 'Sedang Reset & Tarik Data Live...'
                      : 'Reset Cache & Muat Semula Live'}
                  </button>
                  <button
                    type="button"
                    disabled={resetBusy !== 'none'}
                    onClick={() => handleResetCloudflare('full')}
                    className="px-3 py-2 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5 bg-rose-500/15 text-rose-300 border border-rose-500/45 hover:bg-rose-500/25"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {resetBusy === 'full' ? 'Memadam...' : 'Reset Penuh (Kosongkan Sejarah)'}
                  </button>
                </div>
              </div>

              {/* Create New Key Form */}
              <form
                onSubmit={handleCreateKey}
                className="bg-[#080B0F] border border-[#00E676]/30 rounded-xl p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center gap-1.5 justify-between">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Plus className="w-4 h-4 text-[#00E676]" />
                    Jana Access Key Baru
                  </span>
                  <span className="text-[10px] font-mono text-[#00E676] bg-[#00E676]/10 px-2 py-0.5 rounded-full">
                    Default: 14 Hari (2 Minggu)
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10.5px] text-slate-400 mb-1">Nama / Nota Pengguna (pilihan)</label>
                    <input
                      type="text"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      placeholder="Contoh: Ali · 2 Minggu"
                      className="w-full rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none px-3 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-slate-400 mb-1">
                      Kod Tersuai (kosongkan = auto jana)
                    </label>
                    <input
                      type="text"
                      value={newCustomKey}
                      onChange={(e) => setNewCustomKey(e.target.value)}
                      placeholder="Auto: GOLD-XXXX-XXXX"
                      className="w-full rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none px-3 py-1.5 text-xs font-mono text-white uppercase"
                    />
                  </div>
                </div>

                {/* Duration selector */}
                <div className="space-y-1.5">
                  <label className="block text-[10.5px] text-slate-400">Tempoh Sah (Hari)</label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { days: 7, label: '7 Hari' },
                      { days: 14, label: '14 Hari (2 Minggu)' },
                      { days: 30, label: '30 Hari (1 Bulan)' },
                      { days: 90, label: '90 Hari' },
                    ].map((opt) => (
                      <button
                        key={opt.days}
                        type="button"
                        onClick={() => setNewDuration(opt.days)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                          newDuration === opt.days
                            ? 'bg-[#00E676] text-[#05070A] border-[#00E676]'
                            : 'bg-[#05070A] text-slate-300 border-[#243142] hover:border-[#00E676]/50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={newDuration}
                      onChange={(e) => setNewDuration(Math.max(1, Number(e.target.value) || 1))}
                      className="w-20 rounded-lg bg-[#05070A] border border-[#243142] focus:border-[#00E676] focus:outline-none px-2.5 py-1 text-xs font-mono text-white"
                      title="Tempoh tersuai dalam hari"
                    />
                  </div>
                </div>

                {/* Toggles */}
                <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-300">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newLockDevice}
                      onChange={(e) => setNewLockDevice(e.target.checked)}
                      className="accent-[#00E676] w-3.5 h-3.5"
                    />
                    <span>Kunci 1 peranti (elak kongsi key)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newStartNow}
                      onChange={(e) => setNewStartNow(e.target.checked)}
                      className="accent-[#00E676] w-3.5 h-3.5"
                    />
                    <span>Mula kira sekarang (jika tidak: mula bila login pertama)</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={creatingKey}
                  className="w-full py-2 rounded-lg bg-[#00E676] hover:brightness-110 disabled:opacity-45 text-[#05070A] font-extrabold text-xs cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  {creatingKey ? 'Menjana...' : `Jana Access Key (${newDuration} Hari)`}
                </button>
              </form>

              {/* Newly Created Key Banner */}
              {lastCreated && (
                <div className="bg-[#00E676]/10 border border-[#00E676]/45 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="text-[10.5px] font-bold text-[#00E676] uppercase tracking-wider">
                        Key Baru Sedia Dihantar
                      </div>
                      <div className="text-lg font-mono font-black text-white tracking-wider">
                        {lastCreated.key}
                      </div>
                      <div className="text-[11px] text-slate-300">
                        {lastCreated.label ? `${lastCreated.label} · ` : ''}
                        {lastCreated.durationDays} hari · {lastCreated.lockDevice ? 'Had 1 Peranti' : 'Bebas Peranti'}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => copyText(lastCreated.key, `new:${lastCreated.key}`)}
                        className="px-3 py-1.5 rounded-lg bg-[#05070A] border border-[#00E676]/50 text-[#00E676] text-xs font-bold hover:bg-[#00E676]/15 cursor-pointer inline-flex items-center gap-1.5"
                      >
                        {copiedId === `new:${lastCreated.key}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        Salin Key
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText(buildWhatsappMessage(lastCreated), `wa:${lastCreated.key}`)}
                        className="px-3 py-1.5 rounded-lg bg-[#00E676] text-[#05070A] text-xs font-bold hover:brightness-110 cursor-pointer inline-flex items-center gap-1.5"
                      >
                        {copiedId === `wa:${lastCreated.key}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        Salin Mesej WA
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Key List Header & Filters */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        { id: 'ALL', label: `Semua (${counts.ALL})` },
                        { id: 'ACTIVE', label: `Aktif (${counts.ACTIVE})` },
                        { id: 'UNUSED', label: `Belum Guna (${counts.UNUSED})` },
                        { id: 'EXPIRED', label: `Tamat (${counts.EXPIRED})` },
                        { id: 'REVOKED', label: `Disekat (${counts.REVOKED})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setStatusFilter(tab.id)}
                        className={`px-2.5 py-1 rounded-md text-[10.5px] font-bold cursor-pointer ${
                          statusFilter === tab.id
                            ? 'bg-[#1D2B3A] text-[#00E676] border border-[#00E676]/40'
                            : 'bg-[#080B0F] text-slate-400 border border-[#1B2430] hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cari key / nama..."
                      className="w-full sm:w-44 rounded-lg bg-[#05070A] border border-[#243142] px-2.5 py-1.5 sm:py-1 text-xs sm:text-[11px] text-white focus:outline-none focus:border-[#00E676]"
                    />
                    <button
                      type="button"
                      onClick={fetchAdminKeys}
                      disabled={loadingList}
                      className="p-1.5 rounded-lg bg-[#080B0F] border border-[#243142] text-slate-300 hover:text-white cursor-pointer"
                      title="Muat semula senarai"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* Records */}
                {loadingList && records.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-400">Memuatkan senarai Access Key...</div>
                ) : filteredRecords.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500 bg-[#080B0F] border border-[#1B2430] rounded-xl">
                    Tiada Access Key dalam senarai ini lagi. Klik <strong>Jana Access Key</strong> di atas untuk mencipta key pertama anda.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredRecords.map((rec) => {
                      const badgeClass =
                        rec.status === 'ACTIVE'
                          ? 'bg-[#00E676]/15 text-[#00E676] border-[#00E676]/35'
                          : rec.status === 'UNUSED'
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                            : rec.status === 'EXPIRED'
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                              : 'bg-rose-500/15 text-rose-300 border-rose-500/35';
                      const statusText =
                        rec.status === 'ACTIVE'
                          ? `AKTIF · ${formatRemainingShort(rec.expiresAt)}`
                          : rec.status === 'UNUSED'
                            ? `BELUM GUNA · ${rec.durationDays} HARI`
                            : rec.status === 'EXPIRED'
                              ? 'TAMAT TEMPOH'
                              : 'DISEKAT';

                      return (
                        <div
                          key={rec.key}
                          className="bg-[#080B0F] border border-[#1B2430] rounded-xl p-3 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2 flex-wrap">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-mono font-extrabold text-sm text-white tracking-wider">
                                  {rec.key}
                                </span>
                                <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${badgeClass}`}>
                                  {statusText}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                {rec.label && <span className="text-slate-200 font-semibold">{rec.label}</span>}
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="w-3 h-3" />
                                  {rec.activatedAt
                                    ? `Tamat: ${formatMytDate(rec.expiresAt)}`
                                    : `Mula kira bila login (${rec.durationDays} hari)`}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Smartphone className="w-3 h-3" />
                                  {rec.lockDevice
                                    ? rec.deviceId
                                      ? '1 Peranti (Berdaftar)'
                                      : '1 Peranti (Kosong)'
                                    : 'Bebas Peranti'}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => copyText(rec.key, `k:${rec.key}`)}
                                className="px-2 py-1 rounded-md bg-[#121821] hover:bg-[#1B2430] border border-[#243142] text-[10.5px] font-semibold text-slate-200 cursor-pointer inline-flex items-center gap-1"
                              >
                                {copiedId === `k:${rec.key}` ? <Check className="w-3 h-3 text-[#00E676]" /> : <Copy className="w-3 h-3" />}
                                Key
                              </button>
                              <button
                                type="button"
                                onClick={() => copyText(buildWhatsappMessage(rec), `w:${rec.key}`)}
                                className="px-2 py-1 rounded-md bg-[#121821] hover:bg-[#1B2430] border border-[#243142] text-[10.5px] font-semibold text-[#00E676] cursor-pointer"
                              >
                                WA
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#141C26]">
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => handleKeyAction(rec.key, 'extend', 14)}
                              className="px-2.5 py-1 rounded-md bg-[#00E676]/10 hover:bg-[#00E676]/20 border border-[#00E676]/35 text-[10.5px] font-bold text-[#00E676] cursor-pointer inline-flex items-center gap-1"
                            >
                              <CalendarPlus className="w-3 h-3" />
                              +14 Hari
                            </button>
                            {rec.deviceId && (
                              <button
                                type="button"
                                disabled={Boolean(busyKey)}
                                onClick={() => handleKeyAction(rec.key, 'reset_device')}
                                className="px-2.5 py-1 rounded-md bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/35 text-[10.5px] font-bold text-sky-300 cursor-pointer inline-flex items-center gap-1"
                              >
                                <Smartphone className="w-3 h-3" />
                                Reset Peranti
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => handleKeyAction(rec.key, rec.revoked ? 'unrevoke' : 'revoke')}
                              className={`px-2.5 py-1 rounded-md border text-[10.5px] font-bold cursor-pointer inline-flex items-center gap-1 ${
                                rec.revoked
                                  ? 'bg-[#00E676]/10 hover:bg-[#00E676]/20 border-[#00E676]/35 text-[#00E676]'
                                  : 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/35 text-amber-300'
                              }`}
                            >
                              {rec.revoked ? <Unlock className="w-3 h-3" /> : <Ban className="w-3 h-3" />}
                              {rec.revoked ? 'Aktifkan Semula' : 'Sekat'}
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => handleKeyAction(rec.key, 'delete')}
                              className="px-2.5 py-1 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/35 text-[10.5px] font-bold text-rose-300 cursor-pointer inline-flex items-center gap-1 ml-auto"
                            >
                              <Trash2 className="w-3 h-3" />
                              Padam
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default AccessGate;
