import React, { useState } from 'react';
import {
  AudioLines,
  ChevronDown,
  Cpu,
  Download,
  Eraser,
  Film,
  FolderOpen,
  Home,
  Image as ImageIcon,
  Layers,
  Mic,
  Music,
  Palette,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { PALETTE_COLOR_SLOTS, type AppCustomization, type WorkspaceTab } from '../types';
import { setLocalOnlyMode, setLowCpuMode, usePerformancePrefs } from '../lib/performancePrefs';
import type { EffectsToolMode } from './AudioEffectsView';

interface StudioSidebarProps {
  isOpen: boolean;
  onCloseMobile: () => void;
  activeTab: WorkspaceTab;
  voiceMode: 'tts' | 'create' | 'clone';
  effectsTool: EffectsToolMode;
  hasMedia: boolean;
  projectsCount: number;
  customization: AppCustomization;
  onUpdateCustomization: (patch: Partial<AppCustomization>, reset?: boolean) => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onOpenVoiceMode: (mode: 'tts' | 'create' | 'clone', ttsSub?: 'single' | 'dialogue') => void;
  onOpenEffectsTool: (tool: EffectsToolMode) => void;
}

export const StudioSidebar: React.FC<StudioSidebarProps> = ({
  isOpen,
  onCloseMobile,
  activeTab,
  voiceMode,
  effectsTool,
  hasMedia,
  projectsCount,
  customization,
  onUpdateCustomization,
  onNavigateTab,
  onOpenVoiceMode,
  onOpenEffectsTool,
}) => {
  const [showPalette, setShowPalette] = useState(false);
  const { lowCpuMode, localOnlyMode } = usePerformancePrefs();

  const navBtnClass = (active: boolean) =>
    `w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13px] transition-colors cursor-pointer whitespace-nowrap min-h-[36px] ${
      active
        ? 'bg-zinc-200/85 text-zinc-900 font-semibold'
        : 'text-zinc-600 font-medium hover:text-zinc-900 hover:bg-zinc-100'
    }`;

  const closeIfMobile = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      onCloseMobile();
    }
  };

  if (!isOpen) {
    return null;
  }

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-zinc-900/35 backdrop-blur-[1px] md:hidden"
        onClick={onCloseMobile}
        aria-hidden="true"
      />
      <aside
        aria-label="Menu principal do estúdio"
        className="fixed md:static inset-y-0 left-0 z-50 w-[236px] sm:w-[228px] shrink-0 flex flex-col justify-between bg-[#FAFAFA] border-r border-zinc-200/85 shadow-xl md:shadow-none"
      >
        <div className="p-2.5 sm:p-3 space-y-4 overflow-y-auto">
          {/* Top Brand + Creative Platform Header */}
          <div className="space-y-2.5 px-1 pt-0.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  onNavigateTab('home');
                  closeIfMobile();
                }}
                className="flex items-center gap-2 text-zinc-900 cursor-pointer hover:opacity-80 transition-opacity min-w-0"
              >
                <span className="inline-flex items-center gap-[2px] px-1.5 py-1 rounded bg-zinc-900 text-white shrink-0">
                  <span className="w-[3px] h-3.5 bg-white rounded-[1px]" />
                  <span className="w-[2px] h-3.5 bg-white rounded-[1px]" />
                </span>
                <span className="font-display text-[17px] font-bold tracking-tight truncate">
                  {customization.brandTitle}
                </span>
              </button>

              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Fechar menu lateral"
                className="md:hidden p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                onNavigateTab('home');
                closeIfMobile();
              }}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white border border-zinc-200/80 text-xs font-medium text-zinc-700 hover:border-zinc-300 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2 truncate">
                <span className="w-4 h-4 rounded bg-zinc-900 text-white text-[9px] font-bold flex items-center justify-center shrink-0">
                  C
                </span>
                <span className="truncate">Estúdio Criativo</span>
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            </button>
          </div>

          {/* Primary Navigation */}
          <nav aria-label="Navegação principal" className="space-y-0.5">
            <button
              type="button"
              aria-current={activeTab === 'home' ? 'page' : undefined}
              onClick={() => {
                onNavigateTab('home');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'home')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Home className="w-4 h-4 shrink-0" />
                Início
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === 'projects' ? 'page' : undefined}
              onClick={() => {
                onNavigateTab('projects');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'projects')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <FolderOpen className="w-4 h-4 shrink-0" />
                Meus Projetos
              </span>
              {projectsCount > 0 && (
                <span className="text-[11px] font-mono-tabular text-zinc-500">
                  {projectsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              aria-current={activeTab === 'voices' && voiceMode === 'create' ? 'page' : undefined}
              onClick={() => {
                onOpenVoiceMode('create');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'voices' && voiceMode === 'create')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Layers className="w-4 h-4 shrink-0" />
                Vozes
              </span>
            </button>
          </nav>

          {/* Estúdio Rápido */}
          <div className="space-y-0.5 pt-2 border-t border-zinc-200/70">
            <span className="px-2.5 text-[11px] font-medium text-zinc-500 block mb-1.5">
              Estúdio Rápido
            </span>

            <button
              type="button"
              aria-current={activeTab === 'voices' && voiceMode === 'tts' ? 'page' : undefined}
              onClick={() => {
                onOpenVoiceMode('tts', 'single');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'voices' && voiceMode === 'tts')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <AudioLines className="w-4 h-4 shrink-0" />
                Texto em Fala
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === 'effects' && effectsTool === 'changer' ? 'page' : undefined}
              onClick={() => {
                onOpenEffectsTool('changer');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'effects' && effectsTool === 'changer')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <RefreshCw className="w-4 h-4 shrink-0" />
                Modificador de Voz
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === 'effects' && effectsTool === 'sfx' ? 'page' : undefined}
              onClick={() => {
                onOpenEffectsTool('sfx');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'effects' && effectsTool === 'sfx')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Sparkles className="w-4 h-4 shrink-0" />
                Efeitos Sonoros
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === 'effects' && effectsTool === 'isolator' ? 'page' : undefined}
              onClick={() => {
                onOpenEffectsTool('isolator');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'effects' && effectsTool === 'isolator')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Eraser className="w-4 h-4 shrink-0" />
                Isolador de Voz
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === 'effects' && effectsTool === 'live' ? 'page' : undefined}
              onClick={() => {
                onOpenEffectsTool('live');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'effects' && effectsTool === 'live')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Mic className="w-4 h-4 shrink-0" />
                Tradução ao Vivo
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === 'music' ? 'page' : undefined}
              onClick={() => {
                onNavigateTab('music');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'music')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Music className="w-4 h-4 shrink-0" />
                Música IA
              </span>
            </button>
          </div>

          {/* Products Section */}
          <div className="space-y-0.5 pt-2 border-t border-zinc-200/70">
            <span className="px-2.5 text-[11px] font-medium text-zinc-500 block mb-1.5">
              Produção
            </span>

            <button
              type="button"
              aria-current={activeTab === 'studio' ? 'page' : undefined}
              onClick={() => {
                onNavigateTab('studio');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'studio')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Film className="w-4 h-4 shrink-0" />
                Dublagem
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === 'voices' && voiceMode === 'clone' ? 'page' : undefined}
              onClick={() => {
                onOpenVoiceMode('clone');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'voices' && voiceMode === 'clone')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Mic className="w-4 h-4 shrink-0" />
                Clonar Voz
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === 'visuals' ? 'page' : undefined}
              onClick={() => {
                onNavigateTab('visuals');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'visuals')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <ImageIcon className="w-4 h-4 shrink-0" />
                Imagem & Avatar
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === 'assistant' ? 'page' : undefined}
              onClick={() => {
                onNavigateTab('assistant');
                closeIfMobile();
              }}
              className={navBtnClass(activeTab === 'assistant')}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Wand2 className="w-4 h-4 shrink-0" />
                Produtor IA
              </span>
            </button>

            <button
              type="button"
              aria-current={activeTab === 'export' ? 'page' : undefined}
              onClick={() => {
                if (hasMedia) {
                  onNavigateTab('export');
                  closeIfMobile();
                }
              }}
              disabled={!hasMedia}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-colors whitespace-nowrap min-h-[36px] ${
                !hasMedia
                  ? 'text-zinc-400 cursor-not-allowed font-medium'
                  : activeTab === 'export'
                    ? 'bg-zinc-200/85 text-zinc-900 font-semibold cursor-pointer'
                    : 'text-zinc-600 font-medium hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer'
              }`}
            >
              <Download className="w-4 h-4 shrink-0" />
              Exportar Vídeo
            </button>
          </div>
        </div>

        {/* Bottom Compact Performance, Privacy & Palette Controls */}
        <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-zinc-200/80 bg-[#FAFAFA] space-y-1.5">
          <button
            type="button"
            aria-pressed={lowCpuMode}
            onClick={() => setLowCpuMode(!lowCpuMode)}
            title="Otimiza fila de áudio, captura de quadros e FFmpeg para PC de 2 núcleos"
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer min-h-[34px] ${
              lowCpuMode
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100'
            }`}
          >
            <span className="inline-flex items-center gap-2 truncate">
              <Cpu className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Modo 2 Núcleos</span>
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-wide shrink-0">
              {lowCpuMode ? 'Ativo' : 'Normal'}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={localOnlyMode}
            onClick={() => setLocalOnlyMode(!localOnlyMode)}
            title="Envia apenas chamadas locais ao estúdio quando ativo"
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer min-h-[34px] ${
              localOnlyMode
                ? 'bg-sky-50 text-sky-800 border border-sky-200'
                : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100'
            }`}
          >
            <span className="inline-flex items-center gap-2 truncate">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Modo Privado Local</span>
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-wide shrink-0">
              {localOnlyMode ? 'Sim' : 'Não'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('vox-replay-intro'));
              closeIfMobile();
            }}
            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition-colors cursor-pointer min-h-[34px]"
          >
            <span className="inline-flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-zinc-500" />
              Rever Abertura 3D
            </span>
          </button>

          {typeof navigator !== 'undefined' && !navigator.userAgent.includes('Electron') && (
            <a
              href="/download-atualizador"
              download="Atualizar-Tela-VoxStudio.bat"
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition-colors cursor-pointer min-h-[34px]"
            >
              <span className="inline-flex items-center gap-2">
                <Download className="w-3.5 h-3.5 text-zinc-500" />
                Atualizador PC (.bat)
              </span>
            </a>
          )}

          <button
            type="button"
            aria-expanded={showPalette}
            onClick={() => setShowPalette((v) => !v)}
            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition-colors cursor-pointer min-h-[34px]"
          >
            <span className="inline-flex items-center gap-2">
              <Palette className="w-3.5 h-3.5 text-zinc-500" />
              Cores do App
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${
                showPalette ? 'rotate-180' : ''
              }`}
            />
          </button>

          {showPalette && (
            <div className="px-1 space-y-2">
              <div className="grid grid-cols-5 gap-1.5">
                {PALETTE_COLOR_SLOTS.map((slot) => (
                  <label
                    key={slot.key}
                    title={slot.label}
                    className="relative w-full h-6 rounded-md border border-zinc-300 overflow-hidden cursor-pointer hover:scale-105 transition-transform"
                    style={{ backgroundColor: customization[slot.key] }}
                  >
                    <input
                      type="color"
                      aria-label={`Cor ${slot.label}`}
                      value={customization[slot.key]}
                      onChange={(e) => onUpdateCustomization({ [slot.key]: e.target.value })}
                      className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                    />
                  </label>
                ))}
              </div>
              <button
                type="button"
                onClick={() => onUpdateCustomization({}, true)}
                className="w-full text-[11px] font-medium text-zinc-500 hover:text-zinc-900 text-right cursor-pointer"
              >
                Restaurar padrão
              </button>
            </div>
          )}

          <div className="flex items-center gap-2.5 px-2 py-1">
            <div className="w-7 h-7 rounded-full bg-zinc-900 text-white text-xs font-semibold flex items-center justify-center shrink-0">
              V
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-zinc-900 truncate">Meu Espaço</p>
              <p className="text-[11px] text-zinc-500 truncate">
                {lowCpuMode ? 'Modo PC 2 Núcleos' : 'Estúdio Local'}
              </p>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
};
