import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Replace, Search, X } from 'lucide-react';

interface SegmentFindBarProps {
  query: string;
  replacement: string;
  matchCount: number;
  matchIndex: number;
  onQueryChange: (q: string) => void;
  onReplacementChange: (r: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onReplaceOne: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
}

export const SegmentFindBar: React.FC<SegmentFindBarProps> = ({
  query,
  replacement,
  matchCount,
  matchIndex,
  onQueryChange,
  onReplacementChange,
  onPrev,
  onNext,
  onReplaceOne,
  onReplaceAll,
  onClose,
}) => {
  const [showReplace, setShowReplace] = useState(Boolean(replacement));

  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50/90 text-xs">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (e.shiftKey) onPrev();
              else onNext();
            }
          }}
          placeholder="Buscar nas falas..."
          className="pl-8 pr-2.5 py-1.5 rounded-lg bg-white border border-zinc-200 text-xs text-zinc-900 w-44 sm:w-52 focus:border-violet-500"
        />
      </div>

      {query.trim() && (
        <span className="font-mono-tabular text-[11px] text-zinc-500 min-w-[44px]">
          {matchCount > 0 ? `${matchIndex + 1}/${matchCount}` : '0'}
        </span>
      )}

      <div className="inline-flex items-center gap-0.5">
        <button
          type="button"
          onClick={onPrev}
          disabled={matchCount === 0}
          title="Anterior"
          className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-200/70 disabled:opacity-40 cursor-pointer"
        >
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={matchCount === 0}
          title="Próxima"
          className="p-1.5 rounded-lg text-zinc-600 hover:bg-zinc-200/70 disabled:opacity-40 cursor-pointer"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      <button
        type="button"
        onClick={() => setShowReplace((v) => !v)}
        className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
          showReplace
            ? 'bg-violet-50 border-violet-300 text-violet-700'
            : 'bg-white border-zinc-200 text-zinc-600 hover:text-zinc-900'
        }`}
      >
        <Replace className="w-3 h-3" />
        Substituir
      </button>

      {showReplace && (
        <>
          <input
            type="text"
            value={replacement}
            onChange={(e) => onReplacementChange(e.target.value)}
            placeholder="Novo texto..."
            className="px-2.5 py-1.5 rounded-lg bg-white border border-zinc-200 text-xs text-zinc-900 w-36 sm:w-44 focus:border-violet-500"
          />
          <button
            type="button"
            onClick={onReplaceOne}
            disabled={!query.trim() || matchCount === 0}
            className="px-2.5 py-1.5 rounded-lg bg-white border border-zinc-200 text-[11px] font-semibold text-zinc-800 hover:bg-zinc-100 disabled:opacity-40 cursor-pointer"
          >
            Trocar 1
          </button>
          <button
            type="button"
            onClick={onReplaceAll}
            disabled={!query.trim() || matchCount === 0}
            className="px-2.5 py-1.5 rounded-lg bg-zinc-900 text-white text-[11px] font-semibold hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
          >
            Trocar Todas
          </button>
        </>
      )}

      <button
        type="button"
        onClick={onClose}
        aria-label="Fechar busca"
        className="ml-auto p-1 rounded-lg text-zinc-400 hover:text-zinc-700 cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
