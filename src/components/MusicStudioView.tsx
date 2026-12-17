import React, { useEffect, useRef, useState } from 'react';
import {
  Disc3,
  Download,
  Loader2,
  Music,
  Play,
  Sliders,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import type { AppCustomization, BackgroundMusicTrack, MusicRecipe } from '../types';
import { decodeAudioBufferRaw, renderMusicWav, safeDownloadFilename } from '../lib/audioEngine';

interface GeneratedMusicTrack {
  id: string;
  prompt: string;
  recipe: MusicRecipe;
  base64Wav: string;
  wavArray: ArrayBuffer;
  createdAt: string;
}

interface MusicStudioViewProps {
  customization: AppCustomization;
  activeBgMusicId?: string | null;
  onUseAsBackgroundMusic?: (track: BackgroundMusicTrack) => void;
}

function isHexDark(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
}

const MUSIC_PRESETS: Array<{ label: string; prompt: string; duration: number }> = [
  {
    label: 'Lo-fi para Podcast',
    prompt: 'Batida lo-fi relaxante com acordes quentes de piano elétrico e groove suave para conversa de podcast.',
    duration: 16,
  },
  {
    label: 'Trilha Épica',
    prompt: 'Trilha cinematográfica épica crescente com graves marcantes, ritmo firme e melodia inspiradora de trailer.',
    duration: 16,
  },
  {
    label: 'Pop Viral',
    prompt: 'Música pop moderna e animada com baixo dançante, brilho alegre e ritmo contagiante para vídeos curtos.',
    duration: 14,
  },
  {
    label: 'Synthwave Futurista',
    prompt: 'Synthwave anos 80 retrô futurista com sintetizador analógico brilhante e batida eletrônica constante.',
    duration: 16,
  },
];

export const MusicStudioView: React.FC<MusicStudioViewProps> = ({
  customization,
  activeBgMusicId,
  onUseAsBackgroundMusic,
}) => {
  const darkSurface = isHexDark(customization.surfaceHex);
  const cardBorderClass = darkSurface ? 'border-zinc-600/50' : 'border-zinc-200/80';
  const subtleBgClass = darkSurface
    ? 'bg-zinc-800/60 border-zinc-600/50'
    : 'bg-zinc-50 border-zinc-200';
  const mutedTextClass = darkSurface ? 'text-zinc-300' : 'text-zinc-500';

  const [prompt, setPrompt] = useState(MUSIC_PRESETS[0].prompt);
  const [durationSec, setDurationSec] = useState(16);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [tracks, setTracks] = useState<GeneratedMusicTrack[]>([]);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSrcRef = useRef<AudioBufferSourceNode | null>(null);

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

  const stopPlayback = () => {
    try {
      activeSrcRef.current?.stop();
    } catch {
      // Ignore
    }
    activeSrcRef.current = null;
    setPlayingId(null);
  };

  const handleTogglePlay = async (track: GeneratedMusicTrack) => {
    if (playingId === track.id) {
      stopPlayback();
      return;
    }
    stopPlayback();

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') await ctx.resume();

      const decoded = await decodeAudioBufferRaw(track.base64Wav, ctx);
      const src = ctx.createBufferSource();
      src.buffer = decoded;
      src.connect(ctx.destination);
      src.onended = () => setPlayingId((curr) => (curr === track.id ? null : curr));
      activeSrcRef.current = src;
      setPlayingId(track.id);
      src.start(0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao reproduzir trilha musical.');
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || isGenerating) return;
    setErrorMsg(null);
    setIsGenerating(true);

    try {
      const res = await fetch('/api/audio/music-recipe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.trim(), durationSec }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao compor arranjo musical.');
      }

      const recipe = data as MusicRecipe;
      const rendered = await renderMusicWav(recipe);
      const track: GeneratedMusicTrack = {
        id: `music_${Date.now()}`,
        prompt: prompt.trim(),
        recipe,
        base64Wav: rendered.base64Wav,
        wavArray: rendered.wavArray,
        createdAt: new Date().toISOString(),
      };
      setTracks((prev) => [track, ...prev]);
      await handleTogglePlay(track);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao gerar música.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadTrack = (track: GeneratedMusicTrack) => {
    try {
      const blob = new Blob([track.wavArray], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeDownloadFilename(track.recipe.title, '.wav', 'musica_voxframe');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao baixar faixa WAV.');
    }
  };

  return (
    <div className="max-w-[1160px] mx-auto px-4 sm:px-8 py-7 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--studio-ink)]">
            Estúdio de Música IA
          </h1>
          <p className={`text-xs mt-0.5 ${mutedTextClass}`}>
            Componha trilhas originais com acordes, baixo, melodia e bateria prontas para vídeos e fundos sonoros
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Composer Card */}
        <form
          onSubmit={handleGenerate}
          className={`lg:col-span-5 min-w-0 border rounded-2xl p-5 space-y-4 ${cardBorderClass}`}
          style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
        >
          <div className="flex items-center gap-2">
            <Music className="w-4 h-4" style={{ color: 'var(--studio-purple, #7C3AED)' }} />
            <h2 className="font-display text-sm font-semibold text-[var(--studio-ink)]">
              Descreva a Música
            </h2>
          </div>

          <div className="space-y-1.5">
            <span className={`text-[11px] font-medium block ${mutedTextClass}`}>Estilos rápidos</span>
            <div className="flex flex-wrap gap-1.5">
              {MUSIC_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setPrompt(p.prompt);
                    setDurationSec(p.duration);
                  }}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors hover:border-[var(--studio-purple)] ${subtleBgClass} text-[var(--studio-ink)]`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <label className="block space-y-1.5">
            <span className={`text-xs font-medium ${mutedTextClass}`}>Clima, instrumentos e ritmo</span>
            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ex: Música lo-fi acolhedora com piano suave, batida leve e baixo quente..."
              className={`w-full px-3 py-2.5 rounded-xl border text-xs text-[var(--studio-ink)] resize-none focus:border-[var(--studio-purple)] ${subtleBgClass}`}
            />
          </label>

          <label className="block space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className={`font-medium inline-flex items-center gap-1.5 ${mutedTextClass}`}>
                <Sliders className="w-3.5 h-3.5" />
                Duração da trilha
              </span>
              <span className="font-mono-tabular font-semibold text-[var(--studio-ink)]">
                {durationSec}s
              </span>
            </div>
            <input
              type="range"
              min={8}
              max={30}
              step={2}
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value))}
              className="w-full accent-violet-600 cursor-pointer"
            />
          </label>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={!prompt.trim() || isGenerating}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-white text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
            style={{ backgroundColor: 'var(--studio-purple, #7C3AED)' }}
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Compondo e sintetizando...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Gerar Música Agora
              </>
            )}
          </button>
        </form>

        {/* Tracks Library */}
        <section className="lg:col-span-7 min-w-0 space-y-3">
          {tracks.length === 0 ? (
            <div
              className={`border rounded-2xl p-10 text-center space-y-2 ${cardBorderClass}`}
              style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
            >
              <Disc3 className="w-9 h-9 mx-auto text-zinc-400" />
              <p className="font-display text-sm font-semibold text-[var(--studio-ink)]">
                Nenhuma trilha gerada ainda
              </p>
              <p className={`text-xs max-w-md mx-auto ${mutedTextClass}`}>
                Escolha um estilo ao lado ou descreva a batida desejada para gerar música instrumental pronta em WAV 44.1 kHz.
              </p>
            </div>
          ) : (
            tracks.map((track) => {
              const isPlaying = playingId === track.id;
              return (
                <div
                  key={track.id}
                  className={`border rounded-2xl p-4 sm:p-5 space-y-3 ${cardBorderClass}`}
                  style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="font-display text-base font-semibold text-[var(--studio-ink)] truncate">
                        {track.recipe.title}
                      </h3>
                      <div className={`flex flex-wrap items-center gap-2 text-xs font-mono-tabular mt-0.5 ${mutedTextClass}`}>
                        <span>{track.recipe.genre}</span>
                        <span aria-hidden="true">·</span>
                        <span>{track.recipe.bpm} BPM</span>
                        <span aria-hidden="true">·</span>
                        <span>{track.recipe.totalDurationSec}s</span>
                        <span aria-hidden="true">·</span>
                        <span>{track.recipe.chordNotes.length} acordes</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {onUseAsBackgroundMusic && (
                        <button
                          type="button"
                          onClick={() =>
                            onUseAsBackgroundMusic({
                              id: track.id,
                              title: track.recipe.title,
                              base64Audio: track.base64Wav,
                              mimeType: 'audio/wav',
                              durationSec: track.recipe.totalDurationSec,
                            })
                          }
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border transition-colors ${
                            activeBgMusicId === track.id
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'bg-white border-zinc-200 text-zinc-900 hover:border-violet-400'
                          }`}
                        >
                          <Music className="w-3.5 h-3.5" />
                          {activeBgMusicId === track.id
                            ? 'Trilha Ativa (-18 dB)'
                            : 'Usar na Dublagem'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleTogglePlay(track)}
                        aria-label={isPlaying ? `Parar ${track.recipe.title}` : `Escutar ${track.recipe.title}`}
                        title={isPlaying ? 'Parar' : 'Escutar'}
                        className="w-9 h-9 rounded-full text-white flex items-center justify-center shrink-0 cursor-pointer"
                        style={{ backgroundColor: 'var(--studio-blue, #2563EB)' }}
                      >
                        {isPlaying ? (
                          <Square className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadTrack(track)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-white text-xs font-semibold cursor-pointer"
                        style={{ backgroundColor: 'var(--studio-gray, #3F4756)' }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        WAV
                      </button>
                      <button
                        type="button"
                        aria-label={`Excluir trilha ${track.recipe.title}`}
                        onClick={() => {
                          if (playingId === track.id) stopPlayback();
                          setTracks((prev) => prev.filter((t) => t.id !== track.id));
                        }}
                        title="Excluir trilha"
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <p className={`text-xs leading-relaxed ${mutedTextClass}`}>
                    {track.recipe.styleSummary}
                  </p>
                </div>
              );
            })
          )}
        </section>
      </div>
    </div>
  );
};
