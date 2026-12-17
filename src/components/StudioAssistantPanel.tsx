import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Loader2,
  Volume2,
  Square,
  Download,
  Sparkles,
  Palette,
  RotateCcw,
  Film,
  Languages,
  Wand2,
  Paperclip,
  Play,
  Plus,
  Image as ImageIcon,
  FileText,
  X,
} from 'lucide-react';
import {
  DEFAULT_APP_CUSTOMIZATION,
  EXPANDED_PALETTE_SWATCHES,
  PALETTE_COLOR_SLOTS,
  SUPPORTED_LANGUAGES,
  type AppCustomization,
  type AssistantChatTurn,
  type AssistantResponsePayload,
  type GeneratedAudioClip,
  type PaletteColorKey,
  type TargetLanguageCode,
  type VoiceCloneProfile,
} from '../types';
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

interface StudioAssistantPanelProps {
  customization: AppCustomization;
  onUpdateCustomization: (patch: Partial<AppCustomization>, reset?: boolean) => void;
  generatedAudios: GeneratedAudioClip[];
  onAddGeneratedAudios: (clips: GeneratedAudioClip[]) => void;
  turns: AssistantChatTurn[];
  isSending: boolean;
  onSendMessage: (
    message: string,
    attachments: ClientAssistantAttachment[],
  ) => Promise<AssistantResponsePayload>;
  onInsertClipIntoVideo: (clip: GeneratedAudioClip) => void;
  onLoadMediaIntoStudio?: (file: File) => void;
  voices: VoiceCloneProfile[];
  hasVideo: boolean;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const QUICK_COMMANDS: Array<{ label: string; prompt: string }> = [
  {
    label: 'Criar áudio e dublar',
    prompt:
      'Crie um áudio viral de 10 segundos apresentando um aplicativo incrível de edição e já duble esse áudio para o inglês americano.',
  },
  {
    label: 'Criar voz harmônica',
    prompt:
      'Crie uma nova voz feminina natural, suave e harmônica chamada Clara Podcast para narrações envolventes.',
  },
  {
    label: 'Mudar visual do app',
    prompt:
      'Mude o visual do app para um estilo cinza grafite moderno com destaque roxo vibrante e título VoxFrame Pro.',
  },
  {
    label: 'Restaurar cores padrão',
    prompt: 'Restaure o visual do app para as cores padrão branco, cinza, azul e roxo.',
  },
];

export const StudioAssistantPanel: React.FC<StudioAssistantPanelProps> = ({
  customization,
  onUpdateCustomization,
  generatedAudios,
  onAddGeneratedAudios,
  turns,
  isSending,
  onSendMessage,
  onInsertClipIntoVideo,
  onLoadMediaIntoStudio,
  hasVideo,
}) => {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ClientAssistantAttachment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Audio playback state
  const [playingClipId, setPlayingClipId] = useState<string | null>(null);
  const [dubTargetByClip, setDubTargetByClip] = useState<Record<string, TargetLanguageCode>>({});
  const [dubbingClipId, setDubbingClipId] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<PaletteColorKey>('accentBlueHex');
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, isSending]);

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
    setErrorMsg(null);
    const parsed: ClientAssistantAttachment[] = [];
    for (const file of Array.from(fileList).slice(0, 4)) {
      try {
        parsed.push(await readFileAsAssistantAttachment(file));
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao importar arquivo.');
      }
    }
    if (parsed.length > 0) {
      setAttachments((prev) => [...prev, ...parsed].slice(0, 4));
    }
  };

  const stopClipPlayback = () => {
    try {
      activeSrcRef.current?.stop();
      activeSrcRef.current?.disconnect();
    } catch {
      // Ignore
    }
    activeSrcRef.current = null;
    setPlayingClipId(null);
  };

  const handlePlayClip = async (clip: GeneratedAudioClip) => {
    if (playingClipId === clip.id) {
      stopClipPlayback();
      return;
    }

    stopClipPlayback();
    try {
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        await audioCtxRef.current.resume();
      }
      const ctx = audioCtxRef.current;
      const buf = await decodeBase64Wav(clip.audioBase64, ctx);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const rate = Number.isFinite(Number(clip.speakingRate)) ? Number(clip.speakingRate) : 1.0;
      const pitch = Number.isFinite(Number(clip.pitchAdjustmentSemitones))
        ? Number(clip.pitchAdjustmentSemitones)
        : 0;
      src.playbackRate.value = Math.max(0.75, Math.min(1.35, rate * Math.pow(2, pitch / 12)));

      buildVoiceDspChain(ctx, clip, src, ctx.destination);
      src.onended = () => {
        setPlayingClipId((curr) => (curr === clip.id ? null : curr));
        activeSrcRef.current = null;
      };
      activeSrcRef.current = src;
      src.start(0);
      setPlayingClipId(clip.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao reproduzir áudio.');
    }
  };

  const handleDownloadClipWav = async (clip: GeneratedAudioClip) => {
    try {
      const wav = await renderCalibratedVoiceWav(clip.audioBase64, clip);
      downloadBlob(
        new Blob([wav], { type: 'audio/wav' }),
        safeDownloadFilename(clip.title, '.wav', 'audio_ia'),
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao exportar áudio WAV.');
    }
  };

  const handleQuickDubClip = async (clip: GeneratedAudioClip) => {
    const targetLang = dubTargetByClip[clip.id] ?? (clip.language === 'pt-BR' ? 'en-US' : 'pt-BR');
    setDubbingClipId(clip.id);
    setErrorMsg(null);
    try {
      const retRes = await fetch('/api/dubbing/retranslate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          segments: [
            {
              id: clip.id,
              originalText: clip.script,
              startTime: 0,
              endTime: Math.max(3, clip.script.split(/\s+/).length / 2.2),
              emotionCue: clip.emotionCue,
            },
          ],
          targetLanguage: targetLang,
        }),
      });
      const retData = await retRes.json();
      if (!retRes.ok) throw new Error(retData.error || 'Erro ao traduzir texto do áudio.');

      const translatedScript = retData.segments?.[0]?.translatedText || clip.script;

      const synthRes = await fetch('/api/dubbing/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: translatedScript,
          targetLanguage: targetLang,
          voiceProfile: {
            baseVoice: clip.baseVoice,
            stylePrompt:
              'Vibrant, lively, expressive human voice with warm resonance and engaging melodic cadence.',
            speakingRate: clip.speakingRate,
            stability: clip.stability ?? 50,
            similarity: clip.similarity ?? 82,
            styleExaggeration: clip.styleExaggeration ?? 35,
            speakerBoost: clip.speakerBoost ?? true,
          },
          emotionCue: clip.emotionCue,
        }),
      });
      const synthData = await synthRes.json();
      if (!synthRes.ok) throw new Error(synthData.error || 'Erro ao sintetizar dublagem.');

      const langLabel = SUPPORTED_LANGUAGES.find((l) => l.code === targetLang)?.label ?? targetLang;
      const dubbedClip: GeneratedAudioClip = {
        ...clip,
        id: `dub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: `${clip.title} (${langLabel})`,
        script: translatedScript,
        language: targetLang,
        audioBase64: synthData.audioBase64,
        createdAt: new Date().toISOString(),
        dubbedFromClipId: clip.id,
      };
      onAddGeneratedAudios([dubbedClip]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao dublar áudio.');
    } finally {
      setDubbingClipId(null);
    }
  };

  const submitMessage = async (textToSend: string, customAttachments?: ClientAssistantAttachment[]) => {
    const trimmed = textToSend.trim();
    const filesToSend = customAttachments ?? attachments;
    if ((!trimmed && filesToSend.length === 0) || isSending) return;
    setErrorMsg(null);
    setInput('');
    if (!customAttachments) setAttachments([]);

    try {
      await onSendMessage(trimmed, filesToSend);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao conversar com o assistente.');
    }
  };

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 py-7 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*,.txt,.md,.srt,.vtt,.ass,.csv,.json,.pdf"
        className="hidden"
        onChange={(e) => {
          handleAttachFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Left: In-App AI Director Chat */}
      <section
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleAttachFiles(e.dataTransfer.files);
        }}
        className={`lg:col-span-7 min-w-0 flex flex-col border rounded-2xl overflow-hidden transition-colors ${
          isDragging ? 'border-violet-500 ring-2 ring-violet-200' : 'border-zinc-200/80'
        }`}
        style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
      >
        <div
          className="px-5 py-4 text-white flex items-center justify-between gap-4"
          style={{ backgroundColor: 'var(--studio-gray, #3F4756)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Wand2 className="w-5 h-5 text-violet-300 shrink-0" />
            <div className="min-w-0">
              <h1 className="font-display text-base font-semibold">
                Produtor IA do Estúdio
              </h1>
              <p className="text-xs text-zinc-200">
                Importe vídeos, áudios, imagens ou roteiros para conversar, criar vozes e editar a linha do tempo
              </p>
            </div>
          </div>
        </div>

        {/* Chat History */}
        <div className="p-4 sm:p-5 space-y-4 h-[320px] sm:h-[410px] overflow-y-auto bg-zinc-50/70" aria-live="polite">
          {turns.map((turn) => (
            <div
              key={turn.id}
              className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                  turn.role === 'user'
                    ? 'text-white'
                    : 'bg-white border border-zinc-200 text-[var(--studio-ink)]'
                }`}
                style={
                  turn.role === 'user'
                    ? { backgroundColor: 'var(--studio-blue, #2563EB)' }
                    : undefined
                }
              >
                {turn.attachments && turn.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {turn.attachments.map((att, idx) => (
                      <span
                        key={idx}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium ${
                          turn.role === 'user'
                            ? 'bg-white/15 text-white'
                            : 'bg-zinc-100 text-zinc-700'
                        }`}
                      >
                        <Paperclip className="w-3 h-3" />
                        {att.name}
                      </span>
                    ))}
                  </div>
                )}

                <p className="whitespace-pre-wrap">{turn.text}</p>

                {turn.executedLabels && turn.executedLabels.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-zinc-200/80 space-y-1">
                    {turn.executedLabels.map((lbl, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-1.5 text-xs font-medium text-violet-700"
                      >
                        <Sparkles className="w-3 h-3 shrink-0" />
                        <span>{lbl}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}

          {isSending && (
            <div className="flex items-start">
              <div className="bg-white border border-zinc-200 rounded-xl px-4 py-3 text-xs text-zinc-600 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
                <span>Analisando pedido e arquivos importados...</span>
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Quick Command Buttons */}
        <div className="px-4 py-2.5 border-t border-zinc-200 bg-white flex flex-wrap gap-2">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd.label}
              type="button"
              onClick={() => submitMessage(cmd.prompt, [])}
              disabled={isSending}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-[var(--studio-ink)] text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {cmd.label}
            </button>
          ))}
        </div>

        {/* Pending File Attachments Strip */}
        {attachments.length > 0 && (
          <div className="px-4 pt-2.5 bg-white border-t border-zinc-100 flex flex-wrap gap-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-50 border border-zinc-200 text-xs text-zinc-800"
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
                <span className="font-medium max-w-[160px] truncate">{att.name}</span>
                <span className="text-[10px] text-zinc-400 font-mono-tabular">
                  {formatFileSize(att.sizeBytes)}
                </span>
                {(att.kind === 'video' || att.kind === 'audio') &&
                  att.rawFile &&
                  onLoadMediaIntoStudio && (
                    <button
                      type="button"
                      onClick={() => onLoadMediaIntoStudio(att.rawFile!)}
                      className="text-[11px] font-semibold text-violet-700 underline cursor-pointer ml-1"
                    >
                      Dublar agora
                    </button>
                  )}
                <button
                  type="button"
                  aria-label={`Remover anexo ${att.name}`}
                  onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                  title="Remover anexo"
                  className="text-zinc-400 hover:text-zinc-800 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitMessage(input);
          }}
          className="p-4 border-t border-zinc-200 bg-white flex flex-wrap sm:flex-nowrap items-end gap-2"
        >
          <div className="flex items-center gap-1.5 shrink-0 pb-1">
            <div className="w-9 h-9 rounded-xl bg-zinc-900 text-white flex items-center justify-center shrink-0">
              <Wand2 className="w-4 h-4" />
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isSending}
              aria-label="Importar arquivo para falar com a IA"
              title="Importar vídeo, áudio, imagem, legenda ou roteiro para a IA"
              className="w-9 h-9 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-800 flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          <textarea
            rows={2}
            aria-label="Mensagem para o Produtor IA"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitMessage(input);
              }
            }}
            placeholder="Fale com a IA ou arraste vídeos, áudios, imagens ou roteiros aqui para analisar e criar..."
            className="flex-1 min-w-[200px] px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-[var(--studio-ink)] placeholder:text-zinc-400 focus:border-violet-600 resize-none"
          />

          <button
            type="submit"
            disabled={isSending || (!input.trim() && attachments.length === 0)}
            className="inline-flex items-center gap-2 px-4 py-3 rounded-xl text-white text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer shrink-0 ml-auto"
            style={{ backgroundColor: 'var(--studio-purple, #7C3AED)' }}
          >
            {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            Enviar
          </button>
        </form>

        {errorMsg && (
          <div className="px-4 pb-3 text-xs text-red-600">{errorMsg}</div>
        )}
      </section>

      {/* Right: Generated & Dubbed Audios + Live App Appearance Inspector */}
      <section className="lg:col-span-5 min-w-0 space-y-5">
        {/* Generated & Dubbed Audios */}
        <div
          className="border border-zinc-200/80 rounded-2xl p-5 space-y-4"
          style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-[var(--studio-ink)]">
                Áudios Criados e Dublados ({generatedAudios.length})
              </h2>
              <p className="text-xs text-zinc-500">
                Escute, duble para outros idiomas, baixe em WAV ou envie para o vídeo
              </p>
            </div>
          </div>

          {generatedAudios.length === 0 ? (
            <div className="py-8 px-4 text-center rounded-xl bg-zinc-50 border border-dashed border-zinc-200 text-xs text-zinc-500 leading-relaxed">
              Peça ao assistente ao lado para criar qualquer áudio — como uma narração, anúncio,
              história ou dublagem — e os áudios aparecerão aqui prontos para ouvir e baixar.
            </div>
          ) : (
            <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
              {generatedAudios.map((clip) => {
                const isPlayingThis = playingClipId === clip.id;
                const isDubbingThis = dubbingClipId === clip.id;
                const langLabel =
                  SUPPORTED_LANGUAGES.find((l) => l.code === clip.language)?.label ?? clip.language;
                const targetDubLang =
                  dubTargetByClip[clip.id] ?? (clip.language === 'pt-BR' ? 'en-US' : 'pt-BR');

                return (
                  <div
                    key={clip.id}
                    className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-xs font-semibold text-[var(--studio-ink)] truncate">
                          {clip.title}
                        </h3>
                        <p className="text-[11px] text-zinc-500 font-mono-tabular">
                          {clip.voiceName} · {langLabel}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handlePlayClip(clip)}
                        aria-label={isPlayingThis ? `Parar ${clip.title}` : `Escutar ${clip.title}`}
                        title={isPlayingThis ? 'Parar' : 'Escutar'}
                        className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                      >
                        {isPlayingThis ? (
                          <Square className="w-3 h-3 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </button>
                    </div>

                    <p className="text-xs text-zinc-700 leading-relaxed bg-white border border-zinc-200 rounded-lg p-2.5">
                      {clip.script}
                    </p>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleDownloadClipWav(clip)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        Baixar WAV
                      </button>

                      {hasVideo && (
                        <button
                          type="button"
                          onClick={() => onInsertClipIntoVideo(clip)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          <Film className="w-3 h-3" />
                          Inserir no Vídeo
                        </button>
                      )}

                      <div className="flex items-center gap-1 ml-auto">
                        <select
                          aria-label={`Idioma para dublar ${clip.title}`}
                          value={targetDubLang}
                          onChange={(e) =>
                            setDubTargetByClip((prev) => ({
                              ...prev,
                              [clip.id]: e.target.value as TargetLanguageCode,
                            }))
                          }
                          className="px-2 py-1 rounded-lg bg-white border border-zinc-200 text-[11px] text-[var(--studio-ink)] cursor-pointer"
                        >
                          {SUPPORTED_LANGUAGES.map((l) => (
                            <option key={l.code} value={l.code}>
                              {l.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleQuickDubClip(clip)}
                          disabled={isDubbingThis}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--studio-gray,#3F4756)] hover:opacity-90 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {isDubbingThis ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Languages className="w-3 h-3 text-violet-300" />
                          )}
                          Dublar
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Live Appearance Controls (Syncs with AI changes too) */}
        <div
          className="border border-zinc-200/80 rounded-2xl p-5 space-y-4"
          style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Palette className="w-4 h-4 text-violet-600 shrink-0" />
              <h3 className="font-display text-sm font-semibold text-[var(--studio-ink)] truncate">
                Aparência Viva do App
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onUpdateCustomization(DEFAULT_APP_CUSTOMIZATION, true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 hover:text-[var(--studio-ink)] cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              Restaurar Padrão
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-zinc-600 block">Nome do Estúdio</span>
              <input
                type="text"
                value={customization.brandTitle}
                onChange={(e) => onUpdateCustomization({ brandTitle: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-50 border border-zinc-200 text-[var(--studio-ink)]"
              />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-600 block">Tamanho da Fonte ({Math.round(customization.fontScale * 100)}%)</span>
              <input
                type="range"
                min={0.9}
                max={1.15}
                step={0.05}
                value={customization.fontScale}
                onChange={(e) => onUpdateCustomization({ fontScale: Number(e.target.value) })}
                className="w-full accent-violet-600 mt-1.5"
              />
            </label>
          </div>

          <div className="space-y-3">
            <span className="text-xs text-zinc-600 block">
              Paleta expandida do estúdio (escolha um item e a cor)
            </span>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
              {PALETTE_COLOR_SLOTS.map((slot) => {
                const isSelected = selectedSlot === slot.key;
                return (
                  <button
                    key={slot.key}
                    type="button"
                    onClick={() => setSelectedSlot(slot.key)}
                    aria-pressed={isSelected}
                    className={`p-1.5 rounded-lg border text-center transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/70'
                        : 'border-zinc-200 bg-zinc-50 hover:border-violet-400'
                    }`}
                  >
                    <span
                      className="block w-full h-4 rounded border border-zinc-300/60 mb-1"
                      style={{ backgroundColor: customization[slot.key] }}
                    />
                    <span className="block text-[10px] font-semibold text-zinc-800 truncate">
                      {slot.label}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[11px] text-zinc-600 pt-1">
              <span>
                Editando: <strong>{PALETTE_COLOR_SLOTS.find((s) => s.key === selectedSlot)?.label}</strong>
              </span>
              <input
                type="color"
                aria-label="Selecionar cor personalizada"
                value={customization[selectedSlot]}
                onChange={(e) => onUpdateCustomization({ [selectedSlot]: e.target.value })}
                className="w-7 h-5 rounded cursor-pointer border border-zinc-200"
              />
            </div>

            <div className="grid grid-cols-8 gap-1.5">
              {EXPANDED_PALETTE_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  title={hex}
                  aria-label={`Aplicar cor ${hex}`}
                  onClick={() => onUpdateCustomization({ [selectedSlot]: hex })}
                  className={`w-full h-5 rounded border cursor-pointer transition-transform ${
                    customization[selectedSlot]?.toLowerCase() === hex.toLowerCase()
                      ? 'ring-2 ring-zinc-800 scale-105 border-white'
                      : 'border-zinc-300/70 hover:scale-105'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
