import React, { useMemo, useState } from 'react';
import {
  ArrowUp,
  Download,
  Film,
  Globe,
  Languages,
  Loader2,
  Play,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  SUPPORTED_LANGUAGES,
  type AppCustomization,
  type DubbingHistoryItem,
  type SavedStudioProject,
  type TargetLanguageCode,
  type VoiceCloneProfile,
} from '../types';

interface DubbingLobbyViewProps {
  customization: AppCustomization;
  targetLanguage: TargetLanguageCode;
  onTargetLanguageChange: (lang: TargetLanguageCode) => void;
  dubbingMode: 'speech' | 'silent';
  onDubbingModeChange: (mode: 'speech' | 'silent') => void;
  silentNarrationPrompt: string;
  onSilentNarrationPromptChange: (val: string) => void;
  preSelectedVoiceId: string;
  onPreSelectedVoiceIdChange: (id: string) => void;
  speakerSimilarity: number;
  onSpeakerSimilarityChange: (val: number) => void;
  voices: VoiceCloneProfile[];
  voicesById: Record<string, VoiceCloneProfile>;
  onSelectVideoClick: () => void;
  onDropFile: (file: File) => void;
  onRunDemoVideo: () => void;
  isCreatingDemo: boolean;
  onListenVoice: (listenKey: string, voice: VoiceCloneProfile | undefined, customText?: string) => void;
  loadingListenId: string | null;
  playingListenId: string | null;
  savedProjects?: SavedStudioProject[];
  onOpenProject?: (project: SavedStudioProject, goToExport?: boolean) => Promise<void>;
  history: DubbingHistoryItem[];
  onDeleteHistoryItem: (id: string) => void;
  errorMsg: string | null;
}

function isHexDark(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
}

function formatDurationShort(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
}

function formatRelativeDate(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.max(1, Math.floor(diffMs / 60000));
  if (mins < 60) return `há ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `há ${hours}h`;
  const days = Math.floor(hours / 24);
  return `há ${days}d`;
}

export const DubbingLobbyView: React.FC<DubbingLobbyViewProps> = ({
  customization,
  targetLanguage,
  onTargetLanguageChange,
  dubbingMode,
  onDubbingModeChange,
  silentNarrationPrompt,
  onSilentNarrationPromptChange,
  preSelectedVoiceId,
  onPreSelectedVoiceIdChange,
  speakerSimilarity,
  onSpeakerSimilarityChange,
  voices,
  voicesById,
  onSelectVideoClick,
  onDropFile,
  onRunDemoVideo,
  isCreatingDemo,
  onListenVoice,
  loadingListenId,
  playingListenId,
  savedProjects = [],
  onOpenProject,
  history,
  onDeleteHistoryItem,
  errorMsg,
}) => {
  const darkSurface = isHexDark(customization.surfaceHex);
  const cardBorderClass = darkSurface ? 'border-zinc-700' : 'border-zinc-200';
  const subtleBgClass = darkSurface
    ? 'bg-zinc-800/60 border-zinc-700'
    : 'bg-[#FAFAFA] border-zinc-200';
  const mutedTextClass = darkSurface ? 'text-zinc-300' : 'text-zinc-500';

  const [showSimilarityPanel, setShowSimilarityPanel] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterLanguage, setFilterLanguage] = useState<string>('all');
  const [filterMode, setFilterMode] = useState<'all' | 'speech' | 'silent'>('all');
  const [sortOrder, setSortOrder] = useState<'recent' | 'oldest'>('recent');

  const unifiedEntries = useMemo(() => {
    const projectByName = new Map<string, SavedStudioProject>();
    for (const p of savedProjects) {
      if (!projectByName.has(p.name)) {
        projectByName.set(p.name, p);
      }
    }
    const items: Array<{ history: DubbingHistoryItem; project?: SavedStudioProject }> = history.map(
      (h) => ({
        history: h,
        project: projectByName.get(h.name),
      }),
    );
    const seenNames = new Set(history.map((h) => h.name));
    for (const proj of savedProjects) {
      if (!seenNames.has(proj.name)) {
        seenNames.add(proj.name);
        items.push({
          history: {
            id: proj.id,
            name: proj.name,
            targetLanguage: proj.targetLanguage,
            durationSec: proj.durationSec,
            format: proj.name.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase() || '.mp4',
            mode: proj.dubbingMode,
            speakerSimilarity: proj.speakerSimilarity,
            status: 'Concluída',
            speakerCount: Math.max(1, proj.speakers.length),
            createdAt: proj.updatedAt,
          },
          project: proj,
        });
      }
    }
    return items;
  }, [history, savedProjects]);

  const filteredHistory = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = unifiedEntries.filter(({ history: item }) => {
      if (q && !item.name.toLowerCase().includes(q)) return false;
      if (filterLanguage !== 'all' && item.targetLanguage !== filterLanguage) return false;
      if (filterMode !== 'all' && item.mode !== filterMode) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      const ta = new Date(a.history.createdAt).getTime();
      const tb = new Date(b.history.createdAt).getTime();
      return sortOrder === 'recent' ? tb - ta : ta - tb;
    });
  }, [unifiedEntries, searchTerm, filterLanguage, filterMode, sortOrder]);

  const langLabel = (code: TargetLanguageCode) =>
    SUPPORTED_LANGUAGES.find((l) => l.code === code)?.label ?? code;

  return (
    <div className="flex-1 w-full max-w-[1180px] mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6 sm:space-y-7">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold text-[var(--studio-ink)]">Dublagem</h1>
          <p className={`text-xs mt-0.5 ${mutedTextClass}`}>
            Envie vídeos com fala ou vídeos sem som escolhendo a voz e o idioma antes de iniciar
          </p>
        </div>

        <button
          type="button"
          onClick={onRunDemoVideo}
          disabled={isCreatingDemo}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-white text-xs font-semibold transition-opacity hover:opacity-90 cursor-pointer disabled:opacity-60 whitespace-nowrap min-h-[38px]"
          style={{ backgroundColor: 'var(--studio-gray, #18181B)' }}
        >
          {isCreatingDemo ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Gerando Exemplo...
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              Testar Vídeo Exemplo
            </>
          )}
        </button>
      </div>

      {/* Main Dropzone Card */}
      <section
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const file = e.dataTransfer.files?.[0];
          if (file) onDropFile(file);
        }}
        className={`border rounded-2xl p-4 sm:p-5 space-y-4 ${cardBorderClass}`}
        style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
      >
        {/* Drop Area */}
        <div
          role="button"
          tabIndex={0}
          aria-label="Selecionar ou soltar arquivo de vídeo para dublagem"
          onClick={onSelectVideoClick}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectVideoClick();
            }
          }}
          className={`rounded-xl border border-dashed min-h-[160px] px-5 py-7 flex flex-col sm:flex-row items-center justify-center gap-4 sm:gap-5 cursor-pointer transition-colors hover:border-zinc-900 ${
            darkSurface
              ? 'border-zinc-600 bg-zinc-800/40'
              : 'border-zinc-300 bg-[#FAFAFA]'
          }`}
        >
          <div className="flex items-center justify-center w-11 h-11 rounded-xl bg-zinc-900/5 text-zinc-800 shrink-0">
            <Upload className="w-5 h-5" />
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectVideoClick();
              }}
              className="px-4 py-2 rounded-xl border border-zinc-200 bg-white text-zinc-900 text-xs font-semibold hover:bg-zinc-50 transition-colors cursor-pointer whitespace-nowrap min-h-[38px]"
            >
              Selecionar arquivos
            </button>
            <span className={`text-xs sm:text-sm ${mutedTextClass} inline-flex items-center gap-1.5`}>
              <Globe className="w-3.5 h-3.5 text-violet-600 shrink-0" />
              ou solte vídeo/áudio aqui
            </span>
          </div>
        </div>

        {/* Bottom Configuration Bar matching Screenshot 1 */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Mode Switch: Fala vs Sem Som */}
            <div className={`inline-flex items-center p-0.5 rounded-lg border ${subtleBgClass}`}>
              <button
                type="button"
                onClick={() => onDubbingModeChange('speech')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  dubbingMode === 'speech' ? 'text-white' : `${mutedTextClass}`
                }`}
                style={
                  dubbingMode === 'speech'
                    ? { backgroundColor: 'var(--studio-gray, #18181B)' }
                    : undefined
                }
              >
                <Volume2 className="w-3.5 h-3.5" />
                Fala
              </button>
              <button
                type="button"
                onClick={() => onDubbingModeChange('silent')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  dubbingMode === 'silent' ? 'text-white' : `${mutedTextClass}`
                }`}
                style={
                  dubbingMode === 'silent'
                    ? { backgroundColor: 'var(--studio-purple, #6D28D9)' }
                    : undefined
                }
              >
                <VolumeX className="w-3.5 h-3.5" />
                Legendas / Sem Som
              </button>
            </div>

            {/* Language Selector */}
            <label
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs ${subtleBgClass}`}
            >
              <Languages className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span className={`${mutedTextClass} hidden sm:inline`}>Escolha os idiomas:</span>
              <select
                value={targetLanguage}
                onChange={(e) => onTargetLanguageChange(e.target.value as TargetLanguageCode)}
                className="bg-transparent font-semibold text-[var(--studio-ink)] focus:outline-none cursor-pointer"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code} className="text-zinc-900">
                    {l.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Voice + Speaker Similarity Toggle */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs ${subtleBgClass}`}
              >
                <span className={`${mutedTextClass} whitespace-nowrap`}>Voz:</span>
                <select
                  value={preSelectedVoiceId}
                  onChange={(e) => onPreSelectedVoiceIdChange(e.target.value)}
                  className="max-w-[160px] bg-transparent font-semibold text-[var(--studio-ink)] focus:outline-none truncate cursor-pointer"
                >
                  {dubbingMode === 'speech' && (
                    <option value="auto" className="text-zinc-900">
                      Clonar do vídeo (auto)
                    </option>
                  )}
                  {voices.map((v) => (
                    <option key={v.id} value={v.id} className="text-zinc-900">
                      {v.name}
                    </option>
                  ))}
                </select>
                {preSelectedVoiceId !== 'auto' && voicesById[preSelectedVoiceId] && (
                  <button
                    type="button"
                    onClick={() =>
                      onListenVoice('lobby_pre_voice', voicesById[preSelectedVoiceId])
                    }
                    disabled={loadingListenId === 'lobby_pre_voice'}
                    aria-label={playingListenId === 'lobby_pre_voice' ? 'Parar prévia da voz' : 'Escutar voz selecionada'}
                    title={playingListenId === 'lobby_pre_voice' ? 'Parar' : 'Escutar voz selecionada'}
                    className="ml-1 w-7 h-7 rounded-full text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: 'var(--studio-gray, #18181B)' }}
                  >
                    {loadingListenId === 'lobby_pre_voice' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : playingListenId === 'lobby_pre_voice' ? (
                      <Square className="w-2.5 h-2.5 fill-current" />
                    ) : (
                      <Play className="w-3 h-3 fill-current ml-0.5" />
                    )}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowSimilarityPanel((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                  showSimilarityPanel
                    ? 'border-zinc-900 text-[var(--studio-ink)]'
                    : `${subtleBgClass} ${mutedTextClass}`
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Similaridade de falantes ({speakerSimilarity}%)
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onSelectVideoClick}
            aria-label="Selecionar arquivo de vídeo"
            title="Enviar arquivo de vídeo"
            className="w-9 h-9 rounded-full flex items-center justify-center text-white transition-opacity hover:opacity-90 cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--studio-gray, #18181B)' }}
          >
            <ArrowUp className="w-4 h-4" />
          </button>
        </div>

        {/* Expandable Speaker Similarity & Silent Video Direction */}
        {(showSimilarityPanel || dubbingMode === 'silent') && (
          <div className={`p-3.5 rounded-xl border grid grid-cols-1 md:grid-cols-2 gap-4 ${subtleBgClass}`}>
            {showSimilarityPanel && (
              <label className="space-y-1.5 block">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--studio-ink)]">
                    Similaridade de falantes
                  </span>
                  <span className="font-mono-tabular font-semibold text-[var(--studio-blue)]">
                    {speakerSimilarity}%
                  </span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={100}
                  step={5}
                  value={speakerSimilarity}
                  onChange={(e) => onSpeakerSimilarityChange(Number(e.target.value))}
                  className="w-full accent-zinc-900 cursor-pointer"
                />
                <p className={`text-[11px] ${mutedTextClass}`}>
                  Controla quanto o timbre clonado preserva as nuances originais do locutor.
                </p>
              </label>
            )}

            {dubbingMode === 'silent' && (
              <label className="space-y-1.5 block md:col-span-2">
                <span className="block text-xs font-semibold text-[var(--studio-ink)]">
                  Direção extra apenas se NÃO houver legendas na tela (opcional)
                </span>
                <input
                  type="text"
                  value={silentNarrationPrompt}
                  onChange={(e) => onSilentNarrationPromptChange(e.target.value)}
                  placeholder="Deixe vazio para ler quadro a quadro e dublar exatamente as legendas do vídeo."
                  className="w-full px-3 py-2 rounded-lg bg-white border border-zinc-200 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-[var(--studio-purple)]"
                />
              </label>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            {errorMsg}
          </div>
        )}
      </section>

      {/* Previous Dubbings Search, Filters & Table */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Pesquisar dublagens anteriores"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Pesquise suas dublagens anteriores..."
              className={`w-full pl-10 pr-4 py-2.5 rounded-xl border text-xs text-[var(--studio-ink)] placeholder:text-zinc-400 focus:border-[var(--studio-blue)] ${cardBorderClass}`}
              style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Filtrar por idioma"
              value={filterLanguage}
              onChange={(e) => setFilterLanguage(e.target.value)}
              className={`px-3 py-2 rounded-xl border text-xs font-medium text-[var(--studio-ink)] cursor-pointer ${cardBorderClass}`}
              style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
            >
              <option value="all" className="text-zinc-900">
                + Idioma (Todos)
              </option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} className="text-zinc-900">
                  {l.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar por modo"
              value={filterMode}
              onChange={(e) => setFilterMode(e.target.value as 'all' | 'speech' | 'silent')}
              className={`px-3 py-2 rounded-xl border text-xs font-medium text-[var(--studio-ink)] cursor-pointer ${cardBorderClass}`}
              style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
            >
              <option value="all" className="text-zinc-900">
                + Modo (Todos)
              </option>
              <option value="speech" className="text-zinc-900">
                Com Fala
              </option>
              <option value="silent" className="text-zinc-900">
                Sem Som
              </option>
            </select>

            <select
              aria-label="Ordenar histórico"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as 'recent' | 'oldest')}
              className={`px-3 py-2 rounded-xl border text-xs font-medium text-[var(--studio-ink)] cursor-pointer ${cardBorderClass}`}
              style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
            >
              <option value="recent" className="text-zinc-900">
                Mais recentes
              </option>
              <option value="oldest" className="text-zinc-900">
                Mais antigas
              </option>
            </select>
          </div>
        </div>

        {/* History Table */}
        <div
          className={`border rounded-2xl overflow-hidden ${cardBorderClass}`}
          style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className={`border-b text-[11px] font-semibold ${cardBorderClass} ${mutedTextClass}`}>
                  <th className="py-3 px-4">Nome</th>
                  <th className="py-3 px-4">Idiomas</th>
                  <th className="py-3 px-4">Duração</th>
                  <th className="py-3 px-4">Formato</th>
                  <th className="py-3 px-4">Modo</th>
                  <th className="py-3 px-4 text-right">Similaridade</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200/60 text-xs">
                {filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan={7} className={`py-10 px-4 text-center ${mutedTextClass}`}>
                      {unifiedEntries.length === 0
                        ? 'Nenhuma dublagem registrada ainda. Selecione um vídeo acima para começar.'
                        : 'Nenhuma dublagem corresponde aos filtros selecionados.'}
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map(({ history: item, project }) => (
                    <tr
                      key={item.id}
                      onClick={() => {
                        if (project && onOpenProject) {
                          void onOpenProject(project, false);
                        }
                      }}
                      className={`${project && onOpenProject ? 'cursor-pointer' : ''} ${
                        darkSurface ? 'hover:bg-zinc-700/35' : 'hover:bg-zinc-50/90'
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3 min-w-0">
                          {project?.thumbnailDataUrl ? (
                            <img
                              src={project.thumbnailDataUrl}
                              alt={`Capa ${item.name}`}
                              className="w-12 h-8 rounded-lg object-cover border border-zinc-200 shrink-0"
                            />
                          ) : (
                            <div
                              className={`w-12 h-8 rounded-lg border flex items-center justify-center shrink-0 ${subtleBgClass}`}
                            >
                              <Film
                                className="w-4 h-4"
                                style={{ color: 'var(--studio-blue, #18181B)' }}
                              />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-[var(--studio-ink)] truncate max-w-[240px]">
                              {item.name}
                            </p>
                            <p className={`text-[11px] ${mutedTextClass}`}>
                              {formatRelativeDate(item.createdAt)} · {item.speakerCount} locutor(es)
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-[var(--studio-ink)] whitespace-nowrap">
                        {langLabel(item.targetLanguage)}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-[var(--studio-ink)] whitespace-nowrap">
                        {formatDurationShort(item.durationSec)}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-[var(--studio-ink)] whitespace-nowrap">
                        {item.format}
                      </td>
                      <td className="py-3.5 px-4 text-[var(--studio-ink)] whitespace-nowrap">
                        {item.mode === 'silent' ? 'Sem Som' : 'Com Fala'}
                      </td>
                      <td className="py-3.5 px-4 font-mono-tabular text-right text-[var(--studio-ink)] whitespace-nowrap">
                        {item.speakerSimilarity}%
                      </td>
                      <td
                        className="py-3.5 px-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {project && onOpenProject && (
                            <>
                              <button
                                type="button"
                                onClick={() => void onOpenProject(project, false)}
                                title="Abrir projeto no Estúdio"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 text-white text-[11px] font-semibold hover:bg-zinc-800 cursor-pointer"
                              >
                                <Play className="w-3 h-3 fill-current" />
                                Abrir
                              </button>
                              <button
                                type="button"
                                onClick={() => void onOpenProject(project, true)}
                                title="Ir direto para Exportar MP4/WAV"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 text-[11px] font-semibold cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            aria-label={`Remover ${item.name} do histórico`}
                            onClick={() => onDeleteHistoryItem(item.id)}
                            title="Remover do histórico"
                            className="p-2 rounded-md text-zinc-400 hover:text-red-500 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
};
