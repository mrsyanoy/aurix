import React from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Layers,
  Newspaper,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import type { AgentCouncilResult, CouncilAgentId, CouncilVerdict } from './council';

interface AgentCouncilPanelProps {
  council: AgentCouncilResult;
  lang?: string;
}

const AGENT_ICONS: Record<CouncilAgentId, React.ComponentType<{ className?: string }>> = {
  structure: Layers,
  trend: TrendingUp,
  news: Newspaper,
  volatility: Activity,
  session: Clock,
  orderflow: BarChart3,
};

function getVerdictStyles(verdict: CouncilVerdict) {
  switch (verdict) {
    case 'PASS':
      return {
        card: 'bg-[#080B0F] border-[#1B2430] hover:border-[#00E676]/45',
        badge: 'bg-[#00E676]/15 text-[#00E676] border border-[#00E676]/40',
        icon: 'text-[#00E676]',
        dot: 'bg-[#00E676]',
      };
    case 'CAUTION':
      return {
        card: 'bg-[#080B0F] border-amber-500/30 hover:border-amber-400/50',
        badge: 'bg-amber-500/15 text-amber-300 border border-amber-400/40',
        icon: 'text-amber-300',
        dot: 'bg-amber-400',
      };
    case 'VETO':
      return {
        card: 'bg-rose-950/25 border-rose-500/55 hover:border-rose-400/70',
        badge: 'bg-rose-500/20 text-rose-300 border border-rose-500/50',
        icon: 'text-rose-400',
        dot: 'bg-rose-400',
      };
  }
}

function getVerdictLabel(verdict: CouncilVerdict, isEn: boolean): string {
  if (verdict === 'PASS') return isEn ? 'PASS' : 'LULUS';
  if (verdict === 'CAUTION') return isEn ? 'CAUTION' : 'BERHATI-HATI';
  return 'VETO';
}

export const AgentCouncilPanel: React.FC<AgentCouncilPanelProps> = ({ council, lang }) => {
  const isEn = lang === 'en';
  const isVeto = council.decision === 'VETO';
  const vetoAgents = council.agents.filter((a) => a.verdict === 'VETO');
  const passCount = council.agents.filter((a) => a.verdict === 'PASS').length;
  const cautionCount = council.agents.filter((a) => a.verdict === 'CAUTION').length;

  return (
    <section
      className={`bg-[#0B0F14] border rounded-xl p-3.5 sm:p-4 space-y-3 ${
        isVeto ? 'border-rose-500/50' : 'border-[#1B2430]'
      }`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          {isVeto ? (
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <ShieldCheck className="w-4 h-4 text-[#00E676] shrink-0" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-white">
                {isEn ? `AURIX ${council.agents.length}-Agent Council` : `Majlis ${council.agents.length} Ejen AURIX`}
              </h2>
              <span className="text-[10.5px] font-mono text-slate-400">
                {passCount}/{council.agents.length} {isEn ? 'PASS' : 'LULUS'}
                {cautionCount > 0 ? ` · ${cautionCount} ${isEn ? 'CAUTION' : 'AWAS'}` : ''}
                {vetoAgents.length > 0 ? ` · ${vetoAgents.length} VETO` : ''}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {isEn ? council.headlineEn : council.headlineBm}
            </p>
          </div>
        </div>

        {/* Consensus Badge */}
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wider shrink-0 ${
            isVeto
              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/50'
              : 'bg-[#00E676]/15 text-[#00E676] border border-[#00E676]/45'
          }`}
        >
          {isVeto ? (
            <>
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{isEn ? 'DO NOT ENTER — VETO' : 'JANGAN ENTRY — VETO'}</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{isEn ? 'ALLOW ENTRY' : 'LULUS ENTRY'}</span>
            </>
          )}
        </span>
      </div>

      {/* Prominent VETO Warning Banner */}
      {isVeto && vetoAgents.length > 0 && (
        <div className="bg-rose-950/40 border border-rose-500/50 rounded-lg px-3.5 py-2.5 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-rose-300 uppercase tracking-wider">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              {isEn
                ? `Entry Blocked by ${vetoAgents.length} Council Veto`
                : `Entry Disekat oleh ${vetoAgents.length} Veto Majlis`}
            </span>
          </div>
          <ul className="space-y-1">
            {vetoAgents.map((agent) => (
              <li key={agent.id} className="text-xs text-rose-100/90 leading-snug flex flex-wrap items-baseline gap-1.5">
                <span className="font-bold text-rose-300">
                  {isEn ? agent.nameEn : agent.nameBm}:
                </span>
                <span>{isEn ? agent.reasonEn : agent.reasonBm}</span>
                {agent.metric && (
                  <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 font-mono text-[10px] text-rose-200">
                    {agent.metric}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 6 Specialist Agents Responsive Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
        {council.agents.map((agent) => {
          const Icon = AGENT_ICONS[agent.id] ?? Activity;
          const styles = getVerdictStyles(agent.verdict);
          const verdictLabel = getVerdictLabel(agent.verdict, isEn);
          const agentName = isEn ? agent.nameEn : agent.nameBm;
          const agentReason = isEn ? agent.reasonEn : agent.reasonBm;

          return (
            <div
              key={agent.id}
              className={`rounded-lg border p-2.5 transition-colors flex flex-col justify-between gap-2 ${styles.card}`}
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${styles.icon}`} />
                    <span className="text-[11.5px] font-bold text-white leading-tight truncate" title={agentName}>
                      {agentName}
                    </span>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase tracking-wider shrink-0 ${styles.badge}`}
                  >
                    {verdictLabel}
                  </span>
                </div>

                <p className="text-[11px] text-slate-300 leading-snug line-clamp-2" title={agentReason}>
                  {agentReason}
                </p>
              </div>

              {agent.metric && (
                <div className="flex items-center justify-between pt-1 border-t border-[#151D27]">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-slate-400 truncate">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${styles.dot}`} />
                    <span className="truncate">{agent.metric}</span>
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
