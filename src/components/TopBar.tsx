import React from 'react';
import {
  ArrowLeft,
  Loader2,
  Moon,
  PanelLeft,
  Search,
  Square,
  Sun,
  Upload,
} from 'lucide-react';
import { alternarTema, useTema } from '../lib/tema';
import type { WorkspaceTab } from '../types';

export type { WorkspaceTab };

interface TopBarProps {
  activeTab: WorkspaceTab;
  sectionTitle: string;
  canGoBack: boolean;
  onGoBack: () => void;
  activeTaskLabel: string | null;
  onStopActivity: () => void;
  onToggleSidebar: () => void;
  onImportClick: () => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  onQuickJump: (tab: WorkspaceTab) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  sectionTitle,
  canGoBack,
  onGoBack,
  activeTaskLabel,
  onStopActivity,
  onToggleSidebar,
  onImportClick,
  searchQuery,
  onSearchQueryChange,
  onQuickJump,
}) => {
  const tema = useTema();
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return;
    if (q.includes('proj') || q.includes('salvo')) {
      onQuickJump('projects');
    } else if (q.includes('dubl') || q.includes('vídeo') || q.includes('video')) {
      onQuickJump('studio');
    } else if (q.includes('voz') || q.includes('tts') || q.includes('clon')) {
      onQuickJump('voices');
    } else if (q.includes('mús') || q.includes('music')) {
      onQuickJump('music');
    } else if (q.includes('imag') || q.includes('avatar')) {
      onQuickJump('visuals');
    } else if (
      q.includes('efeit') ||
      q.includes('sfx') ||
      q.includes('isol') ||
      q.includes('live') ||
      q.includes('vivo')
    ) {
      onQuickJump('effects');
    } else if (q.includes('ia') || q.includes('produtor') || q.includes('chat')) {
      onQuickJump('assistant');
    }
  };

  return (
    <header
      className="h-12 sm:h-14 border-b border-zinc-200/80 px-2.5 sm:px-5 flex items-center justify-between gap-2 sm:gap-3 shrink-0 transition-colors"
      style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
    >
      {/* Zone 1: Sidebar toggle + Back button + Contextual Breadcrumb */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Alternar menu lateral"
          title="Alternar menu lateral"
          className="w-9 h-9 rounded-lg text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition-colors cursor-pointer shrink-0 flex items-center justify-center"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        {canGoBack && (
          <button
            type="button"
            onClick={onGoBack}
            aria-label="Voltar para a página anterior"
            title="Sair desta página e voltar para a anterior"
            className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 transition-colors cursor-pointer shrink-0 whitespace-nowrap min-h-[34px]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden xs:inline sm:inline">Voltar</span>
          </button>
        )}

        <span className="text-zinc-300 text-sm select-none hidden sm:inline" aria-hidden="true">
          /
        </span>
        <span className="font-display text-xs sm:text-sm font-semibold text-[var(--studio-ink)] truncate whitespace-nowrap min-w-0">
          {sectionTitle}
        </span>
      </div>

      {/* Zone 2: Clean Center Search Bar */}
      <div className="hidden md:flex items-center flex-1 max-w-sm mx-auto relative">
        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 pointer-events-none" />
        <input
          type="text"
          aria-label="Buscar projetos, vozes ou ferramentas"
          value={searchQuery}
          onChange={(e) => onSearchQueryChange(e.target.value)}
          onKeyDown={handleSearchKeyDown}
          placeholder="Buscar projetos, vozes ou ferramentas..."
          className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-zinc-50 border border-zinc-200/80 text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:border-zinc-400 transition-colors"
        />
      </div>

      {/* Zone 3: Stop Activity + Quick Jumps + Import */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {activeTaskLabel && (
          <button
            type="button"
            onClick={onStopActivity}
            aria-live="polite"
            aria-label={`Parar atividade: ${activeTaskLabel}`}
            title={`Parar: ${activeTaskLabel}`}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer shadow-xs min-h-[34px]"
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <Square className="w-3 h-3 fill-current" />
            <span className="hidden sm:inline">Parar Atividade</span>
            <span className="sm:hidden">Parar</span>
          </button>
        )}

        <button
          type="button"
          onClick={alternarTema}
          title={tema === 'dark' ? 'Mudar para o modo claro' : 'Mudar para o modo noturno'}
          aria-label={tema === 'dark' ? 'Mudar para o modo claro' : 'Mudar para o modo noturno'}
          className="inline-flex items-center justify-center w-[34px] h-[34px] rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition-colors shrink-0 cursor-pointer"
        >
          {tema === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        {(activeTab === 'studio' || activeTab === 'projects') && (
          <button
            type="button"
            onClick={onImportClick}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-lg text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90 cursor-pointer min-h-[34px]"
            style={{ backgroundColor: 'var(--studio-gray, #18181B)' }}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Importar</span>
            <span className="hidden sm:inline">Vídeo</span>
          </button>
        )}
      </div>
    </header>
  );
};
