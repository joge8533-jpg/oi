import React, { useMemo, useRef, useState } from 'react';
import { ClipboardPaste, FileText, X } from 'lucide-react';
import type { DubSegment } from '../../types';
import { parsePastedTranslation, type PasteMappingRow } from '../../lib/dubbingUtils';

interface PasteTranslationModalProps {
  segments: DubSegment[];
  onApply: (rows: PasteMappingRow[]) => void;
  onClose: () => void;
}

export const PasteTranslationModal: React.FC<PasteTranslationModalProps> = ({
  segments,
  onApply,
  onClose,
}) => {
  const [text, setText] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const plan = useMemo(() => parsePastedTranslation(text, segments), [text, segments]);

  const handleFile = async (file?: File) => {
    if (!file) return;
    const raw = await file.text().catch(() => '');
    if (raw) setText(raw);
  };

  return (
    <div className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div
        className="w-full max-w-2xl rounded-2xl border border-zinc-200 shadow-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
      >
        <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-violet-100 text-violet-700 flex items-center justify-center">
              <ClipboardPaste className="w-4 h-4" />
            </span>
            <div>
              <h2 className="font-display text-sm font-bold text-[var(--studio-ink)]">
                Colar Tradução em Lote (SRT, VTT ou Lista)
              </h2>
              <p className="text-[11px] text-zinc-500">
                Substitua todas as falas traduzidas de uma vez mantendo os tempos do vídeo
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <textarea
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Cole um arquivo .srt, .vtt ou uma linha por segmento (ex: 1. Olá pessoal...)"
            className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-xs text-zinc-900 focus:bg-white focus:border-violet-500 leading-relaxed"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".srt,.vtt,.txt"
                className="hidden"
                onChange={(e) => {
                  void handleFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-800 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Carregar arquivo .srt/.vtt/.txt
              </button>
              {text.trim() && (
                <span className="text-[11px] font-medium text-zinc-500">
                  Formato:{' '}
                  {plan.mode === 'srt'
                    ? 'Legenda SRT/VTT'
                    : plan.mode === 'numbered'
                      ? 'Lista Numerada'
                      : 'Linha por Fala'}
                </span>
              )}
            </div>

            {text.trim() && (
              <span className="font-mono-tabular text-[11px] text-zinc-600">
                {plan.matchedCount} de {segments.length} falas preenchidas
                {plan.unusedCount > 0 ? ` (${plan.unusedCount} extras)` : ''}
              </span>
            )}
          </div>

          {plan.rows.length > 0 && (
            <div className="max-h-52 overflow-y-auto rounded-xl border border-zinc-200 divide-y divide-zinc-100 bg-zinc-50/50">
              {plan.rows.slice(0, 60).map((r) => (
                <div
                  key={r.segmentId}
                  className="grid grid-cols-[26px_1fr_1fr] gap-2.5 px-3 py-2 text-[11px]"
                >
                  <span className="font-mono-tabular text-zinc-400">{r.index + 1}</span>
                  <span className="truncate text-zinc-500">{r.before}</span>
                  <span className={r.matched ? 'truncate text-zinc-900 font-medium' : 'text-rose-500'}>
                    {r.matched ? r.after : 'Sem correspondência'}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={plan.matchedCount === 0}
              onClick={() => {
                onApply(plan.rows);
                onClose();
              }}
              className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
            >
              Aplicar {plan.matchedCount} falas
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
