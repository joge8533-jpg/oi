import React, { useEffect, useState } from 'react';
import { BookOpen, Loader2, Plus, Sparkles, Trash2, X } from 'lucide-react';
import type { DubSegment, GlossaryEntry, TargetLanguageCode } from '../../types';
import { getStudioRequestHeaders } from '../../lib/performancePrefs';

interface GlossaryModalProps {
  glossary: GlossaryEntry[];
  onChangeGlossary: (next: GlossaryEntry[]) => void;
  targetLanguage: TargetLanguageCode;
  segments: DubSegment[];
  onClose: () => void;
}

export const GlossaryModal: React.FC<GlossaryModalProps> = ({
  glossary,
  onChangeGlossary,
  targetLanguage,
  segments,
  onClose,
}) => {
  const [sourceTerm, setSourceTerm] = useState('');
  const [targetTerm, setTargetTerm] = useState('');
  const [pronunciationHint, setPronunciationHint] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/glossary', { headers: getStudioRequestHeaders() })
      .then((r) => r.json())
      .then((data: { entries?: Record<string, string> }) => {
        if (!active || !data.entries) return;
        const existingKeys = new Set(glossary.map((g) => g.sourceTerm.toLowerCase()));
        const fromDisk: GlossaryEntry[] = Object.entries(data.entries)
          .filter(([k]) => !existingKeys.has(k.toLowerCase()))
          .map(([k, v]) => ({
            id: `disk_${k.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
            sourceTerm: k,
            targetTerm: v,
            pronunciationHint: v,
            locked: true,
          }));
        if (fromDisk.length > 0 && glossary.length === 0) {
          onChangeGlossary(fromDisk);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const syncGlobalDictionary = async (list: GlossaryEntry[]) => {
    setSavingGlobal(true);
    try {
      const map: Record<string, string> = {};
      for (const entry of list) {
        if (entry.sourceTerm.trim() && entry.targetTerm.trim()) {
          map[entry.sourceTerm.trim()] = entry.pronunciationHint?.trim() || entry.targetTerm.trim();
        }
      }
      await fetch('/api/glossary', {
        method: 'PUT',
        headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ entries: map }),
      });
      setStatusMsg('Glossário salvo no projeto e no dicionário local.');
    } catch {
      setStatusMsg('Glossário salvo neste projeto.');
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceTerm.trim() || !targetTerm.trim()) return;
    const next: GlossaryEntry[] = [
      ...glossary,
      {
        id: `gl_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        sourceTerm: sourceTerm.trim(),
        targetTerm: targetTerm.trim(),
        pronunciationHint: pronunciationHint.trim() || undefined,
        locked: true,
      },
    ];
    onChangeGlossary(next);
    setSourceTerm('');
    setTargetTerm('');
    setPronunciationHint('');
    void syncGlobalDictionary(next);
  };

  const handleRemove = (id: string) => {
    const next = glossary.filter((g) => g.id !== id);
    onChangeGlossary(next);
    void syncGlobalDictionary(next);
  };

  const handleAutoExtract = async () => {
    if (segments.length === 0) return;
    setExtracting(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/dubbing/extract-glossary', {
        method: 'POST',
        headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          targetLanguage,
          lines: segments.map((s) => s.originalText || s.translatedText).filter(Boolean),
        }),
      });
      const data = (await res.json()) as {
        entries?: Array<{ sourceTerm: string; targetTerm: string; pronunciationHint?: string }>;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Erro ao extrair termos.');
      const existing = new Set(glossary.map((g) => g.sourceTerm.toLowerCase()));
      const additions: GlossaryEntry[] = (data.entries || [])
        .filter((t) => t.sourceTerm && t.targetTerm && !existing.has(t.sourceTerm.toLowerCase()))
        .map((t, i) => ({
          id: `gl_auto_${Date.now()}_${i}`,
          sourceTerm: t.sourceTerm,
          targetTerm: t.targetTerm,
          pronunciationHint: t.pronunciationHint,
          locked: true,
        }));
      if (additions.length === 0) {
        setStatusMsg('Nenhum termo novo encontrado além dos já cadastrados.');
      } else {
        const next = [...glossary, ...additions];
        onChangeGlossary(next);
        await syncGlobalDictionary(next);
        setStatusMsg(`${additions.length} termo(s) importante(s) adicionado(s) com IA.`);
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Falha na extração automática.');
    } finally {
      setExtracting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div
        className="w-full max-w-2xl rounded-2xl border border-zinc-200 shadow-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
      >
        <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <BookOpen className="w-4 h-4" />
            </span>
            <div>
              <h2 className="font-display text-sm font-bold text-[var(--studio-ink)]">
                Glossário de Termos &amp; Pronúncia ({glossary.length})
              </h2>
              <p className="text-[11px] text-zinc-500">
                Garante tradução e pronúncia consistentes para nomes, marcas e termos técnicos
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAutoExtract}
              disabled={extracting || segments.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-50 border border-violet-200 text-violet-700 hover:bg-violet-100 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {extracting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              Extrair com IA
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          <div className="max-h-60 overflow-y-auto rounded-xl border border-zinc-200 divide-y divide-zinc-100 bg-zinc-50/40">
            {glossary.length === 0 ? (
              <p className="p-6 text-center text-xs text-zinc-500">
                Nenhum termo no glossário ainda. Adicione nomes próprios ou clique em &ldquo;Extrair com IA&rdquo;.
              </p>
            ) : (
              glossary.map((entry) => (
                <div
                  key={entry.id}
                  className="grid grid-cols-[1fr_20px_1fr_1fr_32px] items-center gap-2 px-3 py-2 text-xs"
                >
                  <span className="font-medium text-zinc-900 truncate">{entry.sourceTerm}</span>
                  <span className="text-zinc-400 text-center">→</span>
                  <span className="font-semibold text-violet-700 truncate">{entry.targetTerm}</span>
                  <span className="text-[11px] text-zinc-500 truncate">
                    {entry.pronunciationHint || '—'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemove(entry.id)}
                    aria-label={`Remover termo ${entry.sourceTerm}`}
                    className="p-1 text-zinc-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="text"
              value={sourceTerm}
              onChange={(e) => setSourceTerm(e.target.value)}
              placeholder="Termo original (ex: API)"
              className="px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200 text-xs text-zinc-900"
            />
            <input
              type="text"
              value={targetTerm}
              onChange={(e) => setTargetTerm(e.target.value)}
              placeholder="Como traduzir / falar"
              className="px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200 text-xs text-zinc-900"
            />
            <input
              type="text"
              value={pronunciationHint}
              onChange={(e) => setPronunciationHint(e.target.value)}
              placeholder="Dica fonética (opcional)"
              className="px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200 text-xs text-zinc-900"
            />
            <button
              type="submit"
              disabled={!sourceTerm.trim() || !targetTerm.trim() || savingGlobal}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Adicionar
            </button>
          </form>

          {statusMsg && (
            <p className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
              {statusMsg}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
