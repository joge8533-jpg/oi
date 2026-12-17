import React from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Sparkles, X } from 'lucide-react';

interface CheckpointBannerProps {
  warningCount: number;
  readyCount: number;
  totalCount: number;
  onJumpToNextIssue: () => void;
  onAutoAudit: () => void;
  isAuditing: boolean;
  onDismiss: () => void;
}

export const CheckpointBanner: React.FC<CheckpointBannerProps> = ({
  warningCount,
  readyCount,
  totalCount,
  onJumpToNextIssue,
  onAutoAudit,
  isAuditing,
  onDismiss,
}) => {
  if (totalCount === 0) return null;

  const hasIssues = warningCount > 0;

  return (
    <div
      role="status"
      className={`rounded-xl border px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
        hasIssues
          ? 'bg-amber-50/70 border-amber-200 text-amber-900'
          : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {hasIssues ? (
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
        ) : (
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
        )}
        <span className="font-medium truncate">
          {hasIssues
            ? `${warningCount} fala(s) com alerta de duração, erro ou texto vazio · ${readyCount}/${totalCount} prontas`
            : `Sincronia e áudio verificados (${readyCount}/${totalCount} falas prontas)`}
        </span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {hasIssues && (
          <button
            type="button"
            onClick={onJumpToNextIssue}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold hover:bg-amber-100/60 cursor-pointer"
          >
            Ir para alerta
            <ArrowRight className="w-3 h-3" />
          </button>
        )}
        <button
          type="button"
          onClick={onAutoAudit}
          disabled={isAuditing}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 text-white font-semibold hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
        >
          <Sparkles className="w-3 h-3" />
          {isAuditing ? 'Ajustando...' : 'Auto-revisar tudo'}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Ocultar aviso de revisão"
          className="p-1 rounded-lg opacity-60 hover:opacity-100 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
