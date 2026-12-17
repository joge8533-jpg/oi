import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  AudioLines,
  ChevronRight,
  Eraser,
  FileText,
  Film,
  Image as ImageIcon,
  Languages,
  Loader2,
  Mic,
  Music,
  Palette,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Sliders,
  Sparkles,
  Square,
  Users,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import {
  EXPANDED_PALETTE_SWATCHES,
  PALETTE_COLOR_SLOTS,
  type AppCustomization,
  type AssistantResponsePayload,
  type GeneratedAudioClip,
  type PaletteColorKey,
  type VoiceCloneProfile,
  type WorkspaceTab,
} from '../types';
import type { EffectsToolMode } from './AudioEffectsView';
import {
  buildVoiceDspChain,
  decodeBase64Wav,
  renderCalibratedVoiceWav,
  safeDownloadFilename,
} from '../lib/audioEngine';
import {
  formatFileSize,
  readFileAsAssistantAttachment,
  type ClientAssistantAttachment,
} from '../lib/assistantFiles';

interface StudioLandingHubProps {
  customization: AppCustomization;
  onUpdateCustomization: (patch: Partial<AppCustomization>, reset?: boolean) => void;
  voices: VoiceCloneProfile[];
  onSelectVideoClick: () => void;
  onRunDemoVideo: () => void;
  isCreatingDemo: boolean;
  onListenVoice: (listenKey: string, voice: VoiceCloneProfile | undefined, customText?: string) => void;
  loadingListenId: string | null;
  playingListenId: string | null;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onOpenVoiceMode: (mode: 'tts' | 'create' | 'clone', ttsSub?: 'single' | 'dialogue') => void;
  onOpenEffectsTool: (tool: EffectsToolMode) => void;
  onOpenVisualMode: (mode: 'image' | 'avatar') => void;
  onSubmitProducerPrompt: (
    prompt: string,
    attachments?: ClientAssistantAttachment[],
  ) => Promise<AssistantResponsePayload>;
  onInsertClipIntoVideo: (clip: GeneratedAudioClip) => void;
  onLoadMediaIntoStudio?: (file: File) => void;
  hasVideo: boolean;
  projectsCount?: number;
  errorMsg: string | null;
}

const VOICE_ORB_GRADIENTS = [
  'from-sky-400 via-blue-500 to-indigo-600',
  'from-violet-400 via-purple-500 to-fuchsia-600',
  'from-amber-400 via-orange-500 to-rose-500',
  'from-emerald-400 via-teal-500 to-cyan-600',
  'from-rose-400 via-pink-500 to-purple-600',
];

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

export const StudioLandingHub: React.FC<StudioLandingHubProps> = ({
  customization,
  onUpdateCustomization,
  voices,
  onRunDemoVideo,
  isCreatingDemo,
  onListenVoice,
  loadingListenId,
  playingListenId,
  onNavigateTab,
  onOpenVoiceMode,
  onOpenEffectsTool,
  onOpenVisualMode,
  onSubmitProducerPrompt,
  onInsertClipIntoVideo,
  onLoadMediaIntoStudio,
  hasVideo,
  projectsCount = 0,
  errorMsg,
}) => {
  const greeting = useMemo(() => getGreeting(), []);

  const [showPalette, setShowPalette] = useState(false);
  const [producerPrompt, setProducerPrompt] = useState('');
  const [attachments, setAttachments] = useState<ClientAssistantAttachment[]>([]);
  const [isSendingProducer, setIsSendingProducer] = useState(false);
  const [producerReply, setProducerReply] = useState<AssistantResponsePayload | null>(null);
  const [producerError, setProducerError] = useState<string | null>(null);
  const [selectedPaletteSlot, setSelectedPaletteSlot] = useState<PaletteColorKey>('accentBlueHex');

  const [playingClipId, setPlayingClipId] = useState<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      try {
        activeSrcRef.current?.stop();
      } catch {
        // Ignore
      }
      audioCtxRef.current?.close().catch(() => {});
    };
  }, []);

  const handleAttachFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setProducerError(null);
    const next: ClientAssistantAttachment[] = [];
    for (const file of Array.from(fileList).slice(0, 4)) {
      try {
        const parsed = await readFileAsAssistantAttachment(file);
        next.push(parsed);
      } catch (err) {
        setProducerError(err instanceof Error ? err.message : 'Erro ao importar arquivo.');
      }
    }
    if (next.length > 0) {
      setAttachments((prev) => [...prev, ...next].slice(0, 4));
    }
  };

  const handleRunProducer = async (e: React.FormEvent) => {
    e.preventDefault();
    const promptText = producerPrompt.trim();
    if ((!promptText && attachments.length === 0) || isSendingProducer) return;
    setProducerError(null);
    setIsSendingProducer(true);
    try {
      const res = await onSubmitProducerPrompt(promptText, attachments);
      setProducerReply(res);
      setProducerPrompt('');
      setAttachments([]);
    } catch (err) {
      setProducerError(err instanceof Error ? err.message : 'Erro ao executar comando.');
    } finally {
      setIsSendingProducer(false);
    }
  };

  const handleTogglePlayClip = async (clip: GeneratedAudioClip) => {
    if (playingClipId === clip.id) {
      try {
        activeSrcRef.current?.stop();
      } catch {
        // Ignore
      }
      setPlayingClipId(null);
      return;
    }
    try {
      activeSrcRef.current?.stop();
    } catch {
      // Ignore
    }
    setProducerError(null);
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') await ctx.resume();

      const buf = await decodeBase64Wav(clip.audioBase64, ctx);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const rate = Number.isFinite(Number(clip.speakingRate)) ? Number(clip.speakingRate) : 1.0;
      const pitch = Number.isFinite(Number(clip.pitchAdjustmentSemitones))
        ? Number(clip.pitchAdjustmentSemitones)
        : 0;
      src.playbackRate.value = Math.max(0.75, Math.min(1.35, rate * Math.pow(2, pitch / 12)));
      buildVoiceDspChain(ctx, clip, src, ctx.destination);
      src.onended = () => setPlayingClipId((curr) => (curr === clip.id ? null : curr));
      activeSrcRef.current = src;
      setPlayingClipId(clip.id);
      src.start(0);
    } catch (err) {
      setProducerError(err instanceof Error ? err.message : 'Falha ao reproduzir áudio.');
    }
  };

  const handleDownloadClip = async (clip: GeneratedAudioClip) => {
    setProducerError(null);
    try {
      const wav = await renderCalibratedVoiceWav(clip.audioBase64, clip);
      const blob = new Blob([wav], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeDownloadFilename(clip.title, '.wav', 'audio_ia');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setProducerError(err instanceof Error ? err.message : 'Falha ao baixar áudio WAV.');
    }
  };

  // 7 crafted studio tiles with distinct visual depth (zero overlap with "Criar ou clonar uma voz" below)
  const featureTiles = [
    {
      id: 'instant-speech',
      label: 'Texto em Fala',
      hint: 'Narração por roteiro',
      onClick: () => onOpenVoiceMode('tts', 'single'),
      cardSurface:
        'bg-gradient-to-br from-sky-50 via-white to-blue-100/70 border-sky-200/70 hover:border-sky-300',
      badgeBg: 'from-sky-500 to-blue-600 shadow-sky-500/25',
      motifColor: 'text-sky-500/20',
      icon: <AudioLines className="w-5 h-5 text-white" />,
      motif: (
        <svg viewBox="0 0 80 40" className="w-16 h-8" fill="none">
          <rect x="6" y="14" width="4" height="12" rx="2" fill="currentColor" />
          <rect x="16" y="6" width="4" height="28" rx="2" fill="currentColor" />
          <rect x="26" y="10" width="4" height="20" rx="2" fill="currentColor" />
          <rect x="36" y="2" width="4" height="36" rx="2" fill="currentColor" />
          <rect x="46" y="11" width="4" height="18" rx="2" fill="currentColor" />
          <rect x="56" y="7" width="4" height="26" rx="2" fill="currentColor" />
          <rect x="66" y="15" width="4" height="10" rx="2" fill="currentColor" />
        </svg>
      ),
    },
    {
      id: 'dubbed-video',
      label: 'Dublar Vídeo',
      hint: 'Áudio ou legenda',
      onClick: () => onNavigateTab('studio'),
      cardSurface:
        'bg-gradient-to-br from-emerald-50 via-white to-teal-100/70 border-emerald-200/70 hover:border-emerald-300',
      badgeBg: 'from-emerald-500 to-teal-600 shadow-emerald-500/25',
      motifColor: 'text-emerald-500/20',
      icon: <Languages className="w-5 h-5 text-white" />,
      motif: (
        <svg viewBox="0 0 64 48" className="w-14 h-10" fill="none">
          <rect x="6" y="8" width="40" height="26" rx="6" stroke="currentColor" strokeWidth="3" />
          <path d="M18 34L14 42L26 34" fill="currentColor" />
          <rect x="24" y="18" width="32" height="22" rx="5" fill="currentColor" />
        </svg>
      ),
    },
    {
      id: 'live-translate',
      label: 'Tradução ao Vivo',
      hint: 'Voz em tempo real',
      onClick: () => onOpenEffectsTool('live'),
      cardSurface:
        'bg-gradient-to-br from-cyan-50 via-white to-sky-100/70 border-cyan-200/70 hover:border-cyan-300',
      badgeBg: 'from-cyan-500 to-sky-600 shadow-cyan-500/25',
      motifColor: 'text-cyan-500/20',
      icon: <Radio className="w-5 h-5 text-white" />,
      motif: (
        <svg viewBox="0 0 64 48" className="w-14 h-10" fill="none">
          <circle cx="32" cy="24" r="8" stroke="currentColor" strokeWidth="2.5" />
          <circle cx="32" cy="24" r="16" stroke="currentColor" strokeWidth="2.5" strokeDasharray="4 4" />
          <circle cx="32" cy="24" r="23" stroke="currentColor" strokeWidth="2" />
        </svg>
      ),
    },
    {
      id: 'music',
      label: 'Música IA',
      hint: 'Trilhas originais',
      onClick: () => onNavigateTab('music'),
      cardSurface:
        'bg-gradient-to-br from-amber-50 via-white to-orange-100/70 border-amber-200/70 hover:border-amber-300',
      badgeBg: 'from-amber-500 to-orange-600 shadow-amber-500/25',
      motifColor: 'text-amber-500/20',
      icon: <Music className="w-5 h-5 text-white" />,
      motif: (
        <svg viewBox="0 0 72 44" className="w-16 h-9" fill="none">
          <path d="M4 12H68M4 22H68M4 32H68" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="20" cy="30" r="5" fill="currentColor" />
          <circle cx="46" cy="22" r="5" fill="currentColor" />
        </svg>
      ),
    },
    {
      id: 'sfx',
      label: 'Efeitos Sonoros',
      hint: 'Impactos e ambiência',
      onClick: () => onOpenEffectsTool('sfx'),
      cardSurface:
        'bg-gradient-to-br from-rose-50 via-white to-pink-100/70 border-rose-200/70 hover:border-rose-300',
      badgeBg: 'from-rose-500 to-pink-600 shadow-rose-500/25',
      motifColor: 'text-rose-500/20',
      icon: <Sparkles className="w-5 h-5 text-white" />,
      motif: (
        <svg viewBox="0 0 64 48" className="w-14 h-10" fill="none">
          <path
            d="M32 4L36 18L50 22L36 26L32 40L28 26L14 22L28 18L32 4Z"
            fill="currentColor"
          />
        </svg>
      ),
    },
    {
      id: 'isolator',
      label: 'Isolador de Voz',
      hint: 'Remove ruído e eco',
      onClick: () => onOpenEffectsTool('isolator'),
      cardSurface:
        'bg-gradient-to-br from-teal-50 via-white to-emerald-100/70 border-teal-200/70 hover:border-teal-300',
      badgeBg: 'from-teal-500 to-emerald-600 shadow-teal-500/25',
      motifColor: 'text-teal-500/20',
      icon: <Eraser className="w-5 h-5 text-white" />,
      motif: (
        <svg viewBox="0 0 72 44" className="w-16 h-9" fill="none">
          <path
            d="M4 22C14 8 22 36 36 22C50 8 58 36 68 22"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
      ),
    },
    {
      id: 'visuals',
      label: 'Imagem & Avatar',
      hint: 'Capas e apresentador',
      onClick: () => onOpenVisualMode('avatar'),
      cardSurface:
        'bg-gradient-to-br from-indigo-50 via-white to-violet-100/70 border-indigo-200/70 hover:border-indigo-300',
      badgeBg: 'from-indigo-500 to-violet-600 shadow-indigo-500/25',
      motifColor: 'text-indigo-500/20',
      icon: <ImageIcon className="w-5 h-5 text-white" />,
      motif: (
        <svg viewBox="0 0 64 48" className="w-14 h-10" fill="none">
          <rect x="10" y="6" width="44" height="34" rx="6" stroke="currentColor" strokeWidth="2.5" />
          <circle cx="24" cy="18" r="4" fill="currentColor" />
          <path d="M14 36L28 24L38 32L46 25L52 36" stroke="currentColor" strokeWidth="2.5" />
        </svg>
      ),
    },
  ];

  // Voice-exclusive crafting cards (NO overlap with the 7 studio tiles above)
  const voiceCraftCards = [
    {
      id: 'clone-voice',
      title: 'Clonar Sua Voz',
      subtitle: 'Suba uma gravação ou use o microfone para criar uma réplica vocal fiel',
      onClick: () => onOpenVoiceMode('clone'),
      icon: <Mic className="w-4 h-4 text-white" />,
      iconGradient: 'from-violet-600 to-purple-600',
      cardAccent: 'hover:border-violet-300 hover:bg-violet-50/35',
    },
    {
      id: 'design-voice',
      title: 'Desenhar Voz por IA',
      subtitle: 'Gere uma voz exclusiva escolhendo gênero, estilo narrativo e descrição',
      onClick: () => onOpenVoiceMode('create'),
      icon: <Sliders className="w-4 h-4 text-white" />,
      iconGradient: 'from-amber-500 to-orange-600',
      cardAccent: 'hover:border-amber-300 hover:bg-amber-50/35',
    },
    {
      id: 'dialogue-voices',
      title: 'Diálogo com 2 Vozes',
      subtitle: 'Crie conversas naturais alternando duas vozes diferentes no mesmo áudio',
      onClick: () => onOpenVoiceMode('tts', 'dialogue'),
      icon: <Users className="w-4 h-4 text-white" />,
      iconGradient: 'from-sky-500 to-indigo-600',
      cardAccent: 'hover:border-sky-300 hover:bg-sky-50/35',
    },
    {
      id: 'voice-changer',
      title: 'Modificador de Voz',
      subtitle: 'Transforme uma gravação existente em outra voz mantendo ritmo e emoção',
      onClick: () => onOpenEffectsTool('changer'),
      icon: <RefreshCw className="w-4 h-4 text-white" />,
      iconGradient: 'from-emerald-500 to-teal-600',
      cardAccent: 'hover:border-emerald-300 hover:bg-emerald-50/35',
    },
  ];

  return (
    <div className="flex-1 w-full max-w-[1160px] mx-auto px-4 sm:px-8 lg:px-10 py-6 sm:py-9 space-y-7 sm:space-y-8">
      <input
        ref={attachInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*,.txt,.md,.srt,.vtt,.ass,.csv,.json,.pdf"
        className="hidden"
        onChange={(e) => {
          handleAttachFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Greeting Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <p className="text-xs font-medium text-zinc-500">Meu Espaço</p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[var(--studio-ink)]">
            {greeting}, Criador
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onRunDemoVideo}
            disabled={isCreatingDemo}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {isCreatingDemo ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Gerando Vídeo...
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                Testar Vídeo Exemplo
              </>
            )}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {/* Always-Visible AI Producer Bar with File Import */}
      <section className="rounded-2xl border border-zinc-200/90 bg-white shadow-xs p-3.5 space-y-3">
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-1">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-zinc-50 border border-zinc-200 text-xs text-zinc-800"
              >
                {att.kind === 'video' ? (
                  <Film className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : att.kind === 'audio' ? (
                  <Volume2 className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                ) : att.kind === 'image' ? (
                  <ImageIcon className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                )}
                <span className="font-medium max-w-[170px] truncate">{att.name}</span>
                <span className="text-[10px] text-zinc-400 font-mono-tabular">
                  {formatFileSize(att.sizeBytes)}
                </span>
                {(att.kind === 'video' || att.kind === 'audio') &&
                  att.rawFile &&
                  onLoadMediaIntoStudio && (
                    <button
                      type="button"
                      onClick={() => onLoadMediaIntoStudio(att.rawFile!)}
                      className="text-[11px] font-semibold text-zinc-900 underline cursor-pointer ml-1"
                    >
                      Dublar agora
                    </button>
                  )}
                <button
                  type="button"
                  aria-label={`Remover anexo ${att.name}`}
                  onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                  title="Remover anexo"
                  className="text-zinc-400 hover:text-zinc-800 cursor-pointer p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleRunProducer} className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-zinc-900 to-zinc-700 text-white flex items-center justify-center shrink-0">
              <Wand2 className="w-4 h-4" />
            </div>
            <button
              type="button"
              onClick={() => attachInputRef.current?.click()}
              aria-label="Importar arquivo para falar com o Produtor IA"
              title="Importar vídeo, áudio, imagem, legenda ou texto para a IA"
              className="w-9 h-9 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 hover:text-zinc-900 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          <input
            type="text"
            aria-label="Falar com o Produtor IA"
            value={producerPrompt}
            onChange={(e) => setProducerPrompt(e.target.value)}
            placeholder="Fale com o Produtor IA: importe vídeos, áudios, imagens ou roteiros para criar vozes, áudios e dublagens..."
            className="flex-1 min-w-0 bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:border-zinc-500 transition-colors"
          />

          <button
            type="submit"
            disabled={(!producerPrompt.trim() && attachments.length === 0) || isSendingProducer}
            aria-label="Enviar para o Produtor IA"
            title="Enviar para a IA"
            className="w-10 h-10 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 transition-colors"
          >
            {isSendingProducer ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowUp className="w-4 h-4" />
            )}
          </button>
        </form>

        {producerError && <p className="text-xs text-red-600 px-1">{producerError}</p>}

        {producerReply && (
          <div className="bg-zinc-50/80 border border-zinc-200/80 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <p className="text-xs text-zinc-800 leading-relaxed whitespace-pre-wrap">
                {producerReply.reply}
              </p>
              <button
                type="button"
                onClick={() => onNavigateTab('assistant')}
                className="text-xs font-semibold text-zinc-900 hover:underline shrink-0 cursor-pointer"
              >
                Abrir Chat →
              </button>
            </div>
            {producerReply.generatedAudios && producerReply.generatedAudios.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-zinc-200/70">
                {producerReply.generatedAudios.map((clip) => (
                  <div
                    key={clip.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white border border-zinc-200/80"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-900 truncate">{clip.title}</p>
                      <p className="text-[11px] text-zinc-500 truncate">{clip.script}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTogglePlayClip(clip)}
                        aria-label={playingClipId === clip.id ? `Parar ${clip.title}` : `Escutar ${clip.title}`}
                        title={playingClipId === clip.id ? 'Parar' : 'Escutar'}
                        className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                      >
                        {playingClipId === clip.id ? (
                          <Square className="w-3 h-3 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadClip(clip)}
                        className="px-2.5 py-1 rounded-md border border-zinc-200 bg-white text-zinc-700 text-xs font-medium cursor-pointer"
                      >
                        WAV
                      </button>
                      {hasVideo && (
                        <button
                          type="button"
                          onClick={() => onInsertClipIntoVideo(clip)}
                          className="px-2.5 py-1 rounded-md bg-violet-600 text-white text-xs font-medium cursor-pointer"
                        >
                          No Vídeo
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 7 Upgraded Studio Feature Tiles (balanced grid: zero orphan tile at 2-col, 4-col, or 7-col) */}
      <section aria-label="Ferramentas do estúdio" className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {featureTiles.map((tile, idx) => (
          <button
            key={tile.id}
            type="button"
            onClick={tile.onClick}
            className={`group relative overflow-hidden rounded-2xl border p-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.99] cursor-pointer flex flex-col justify-between gap-4 min-h-[120px] ring-1 ring-inset ring-white/80 ${
              idx === 0 ? 'col-span-2 lg:col-span-1' : ''
            } ${tile.cardSurface}`}
          >
            {/* Subtle Studio Motif Graphic */}
            <div
              className={`absolute -right-1.5 -top-1 pointer-events-none transition-transform duration-300 group-hover:scale-110 ${tile.motifColor}`}
              aria-hidden="true"
            >
              {tile.motif}
            </div>

            {/* Sculpted Gradient Icon Medallion */}
            <div
              className={`relative z-10 w-10 h-10 rounded-xl bg-gradient-to-br ${tile.badgeBg} shadow-md flex items-center justify-center group-hover:scale-105 transition-transform duration-200`}
            >
              {tile.icon}
            </div>

            {/* Crisp Label + Subtitle */}
            <div className="relative z-10 min-w-0">
              <p className="text-xs font-bold text-zinc-900 leading-tight truncate">{tile.label}</p>
              <p className="text-[11px] text-zinc-600 mt-0.5 leading-tight truncate">{tile.hint}</p>
            </div>
          </button>
        ))}
      </section>

      {/* Two-Column Lower Section: Voice Library + Create or Clone a Voice (Zero duplicates) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-8 items-start">
        {/* Left: Latest from the library */}
        <div className="lg:col-span-7 min-w-0 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[var(--studio-ink)]">
              Biblioteca de Vozes ({voices.length})
            </h2>
            <button
              type="button"
              onClick={() => onOpenVoiceMode('create')}
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
            >
              Explorar Biblioteca
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-zinc-100 border border-zinc-200/80 rounded-2xl bg-white px-4">
            {voices.slice(0, 5).map((voice, idx) => {
              const listenKey = `home_voice_${voice.id}`;
              const isBusy = loadingListenId === listenKey;
              const isPlayingThis = playingListenId === listenKey;
              const orbGrad = VOICE_ORB_GRADIENTS[idx % VOICE_ORB_GRADIENTS.length];

              return (
                <div
                  key={voice.id}
                  className="py-3.5 flex items-center justify-between gap-4 group"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-full bg-gradient-to-br ${orbGrad} shrink-0 shadow-inner`}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-zinc-900 truncate">{voice.name}</p>
                        <span className="text-[11px] font-mono-tabular text-zinc-400">
                          {voice.baseVoice} · {Math.round(voice.estimatedPitchHz)} Hz
                        </span>
                      </div>
                      <p className="text-xs text-zinc-500 truncate mt-0.5">
                        {voice.vocalSignature}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onListenVoice(listenKey, voice)}
                      disabled={isBusy}
                      aria-label={isPlayingThis ? `Parar ${voice.name}` : `Escutar ${voice.name}`}
                      title={isPlayingThis ? 'Parar' : 'Escutar voz'}
                      className="w-9 h-9 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      {isBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : isPlayingThis ? (
                        <Square className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Create or clone a voice — voice-craft actions only */}
        <div className="lg:col-span-5 min-w-0 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[var(--studio-ink)]">
              Criar ou clonar uma voz
            </h2>
            <button
              type="button"
              onClick={() => setShowPalette((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
            >
              <Palette className="w-3.5 h-3.5" />
              Paleta
            </button>
          </div>

          <div className="space-y-2.5">
            {voiceCraftCards.map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={card.onClick}
                className={`group w-full p-3.5 rounded-2xl border border-zinc-200/85 bg-white transition-all duration-150 flex items-center justify-between gap-3.5 text-left cursor-pointer hover:shadow-xs ${card.cardAccent}`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl bg-gradient-to-br ${card.iconGradient} shadow-xs flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform`}
                  >
                    {card.icon}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-zinc-900">{card.title}</p>
                    <p className="text-xs text-zinc-500 mt-0.5 leading-snug">{card.subtitle}</p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-zinc-400 group-hover:text-zinc-800 group-hover:translate-x-0.5 transition-all shrink-0" />
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Expandable Full Color Palette Customizer */}
      {showPalette && (
        <section className="rounded-2xl border border-zinc-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Palette className="w-4 h-4 text-zinc-700" />
              <h3 className="font-display text-sm font-semibold text-zinc-900">
                Paleta de Cores do App
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onUpdateCustomization({}, true)}
              className="text-xs font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
            >
              Restaurar Padrão
            </button>
          </div>

          <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
            {PALETTE_COLOR_SLOTS.map((slot) => {
              const isSelected = selectedPaletteSlot === slot.key;
              return (
                <button
                  key={slot.key}
                  type="button"
                  onClick={() => setSelectedPaletteSlot(slot.key)}
                  className={`p-1.5 rounded-xl border text-center cursor-pointer transition-all ${
                    isSelected
                      ? 'border-zinc-900 ring-1 ring-zinc-900 bg-zinc-50'
                      : 'border-zinc-200 hover:border-zinc-300'
                  }`}
                >
                  <span
                    className="block w-full h-4 rounded-md border border-zinc-200 mb-1"
                    style={{ backgroundColor: customization[slot.key] }}
                  />
                  <span className="block text-[10px] font-medium text-zinc-700 truncate">
                    {slot.label}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-8 sm:grid-cols-12 gap-1.5">
            {EXPANDED_PALETTE_SWATCHES.map((hex) => {
              const active =
                customization[selectedPaletteSlot]?.toLowerCase() === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Aplicar cor ${hex}`}
                  title={hex}
                  onClick={() => onUpdateCustomization({ [selectedPaletteSlot]: hex })}
                  className={`w-full aspect-square rounded-md border transition-transform cursor-pointer ${
                    active
                      ? 'scale-110 ring-2 ring-zinc-900 border-white'
                      : 'border-zinc-200 hover:scale-105'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
