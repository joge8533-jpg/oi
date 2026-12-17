import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Paperclip,
  Play,
  Plus,
  Sparkles,
  Square,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AssistantChatTurn,
  AssistantResponsePayload,
  GeneratedAudioClip,
} from '../types';
import {
  formatFileSize,
  readFileAsAssistantAttachment,
  type ClientAssistantAttachment,
} from '../lib/assistantFiles';
import {
  buildVoiceDspChain,
  decodeBase64Wav,
  renderCalibratedVoiceWav,
  safeDownloadFilename,
} from '../lib/audioEngine';

interface PersistentAiBarProps {
  turns: AssistantChatTurn[];
  isSending: boolean;
  onSendMessage: (
    message: string,
    attachments: ClientAssistantAttachment[],
  ) => Promise<AssistantResponsePayload>;
  onOpenFullAssistant: () => void;
  generatedAudios: GeneratedAudioClip[];
  onInsertClipIntoVideo: (clip: GeneratedAudioClip) => void;
  onLoadMediaIntoStudio?: (file: File) => void;
  hasVideo: boolean;
}

export const PersistentAiBar: React.FC<PersistentAiBarProps> = ({
  turns,
  isSending,
  onSendMessage,
  onOpenFullAssistant,
  generatedAudios,
  onInsertClipIntoVideo,
  onLoadMediaIntoStudio,
  hasVideo,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<ClientAssistantAttachment[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playingClipId, setPlayingClipId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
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

  const handleAttachFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    const parsedList: ClientAssistantAttachment[] = [];
    for (const file of Array.from(fileList).slice(0, 4)) {
      try {
        parsedList.push(await readFileAsAssistantAttachment(file));
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao importar arquivo.');
      }
    }
    if (parsedList.length > 0) {
      setAttachments((prev) => [...prev, ...parsedList].slice(0, 4));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!prompt.trim() && attachments.length === 0) || isSending) return;
    setErrorMsg(null);
    const textToSend = prompt.trim();
    const filesToSend = [...attachments];
    setPrompt('');
    setAttachments([]);
    setExpanded(true);
    try {
      await onSendMessage(textToSend, filesToSend);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao falar com a IA.');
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
    setErrorMsg(null);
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
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao reproduzir áudio.');
    }
  };

  const handleDownloadClip = async (clip: GeneratedAudioClip) => {
    setErrorMsg(null);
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
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao baixar áudio WAV.');
    }
  };

  const visibleTurns = turns.slice(-6);
  const latestClips = generatedAudios.slice(0, 2);

  return (
    <div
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
      className={`border-t shrink-0 transition-colors ${
        isDragging ? 'border-violet-400 bg-violet-50/40' : 'border-zinc-200/90'
      }`}
      style={isDragging ? undefined : { backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
    >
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

      {/* Expandable Live Conversation Drawer */}
      {expanded && (
        <div
          aria-live="polite"
          className="border-b border-zinc-200/80 bg-[#FAFAFA] px-3 sm:px-4 py-3 max-h-[36dvh] sm:max-h-[260px] overflow-y-auto space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-zinc-700">
              Conversa com o Produtor IA
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenFullAssistant}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-700 hover:text-zinc-900 cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" />
                Abrir Tela Cheia
              </button>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
                Minimizar
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {visibleTurns.map((turn) => (
              <div
                key={turn.id}
                className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                    turn.role === 'user'
                      ? 'bg-zinc-900 text-white'
                      : 'bg-white border border-zinc-200 text-zinc-800'
                  }`}
                >
                  {turn.attachments && turn.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-1.5">
                      {turn.attachments.map((att, idx) => (
                        <span
                          key={idx}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium ${
                            turn.role === 'user'
                              ? 'bg-white/15 text-white'
                              : 'bg-zinc-100 text-zinc-700'
                          }`}
                        >
                          <Paperclip className="w-2.5 h-2.5" />
                          {att.name}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="whitespace-pre-wrap">{turn.text}</p>
                  {turn.executedLabels && turn.executedLabels.length > 0 && (
                    <div className="mt-1.5 pt-1.5 border-t border-zinc-200/70 flex flex-wrap gap-x-3 gap-y-1">
                      {turn.executedLabels.map((lbl, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-700"
                        >
                          <Sparkles className="w-3 h-3 shrink-0" />
                          {lbl}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {isSending && (
              <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-zinc-200 text-xs text-zinc-600">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600" />
                Analisando pedido e arquivos...
              </div>
            )}
          </div>

          {latestClips.length > 0 && (
            <div className="pt-2 border-t border-zinc-200/80 grid grid-cols-1 sm:grid-cols-2 gap-2">
              {latestClips.map((clip) => (
                <div
                  key={clip.id}
                  className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white border border-zinc-200 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-zinc-900 truncate">{clip.title}</p>
                    <p className="text-[10px] text-zinc-500 truncate">{clip.script}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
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
                      aria-label={`Baixar ${clip.title} em WAV`}
                      title="Baixar WAV"
                      className="p-1.5 rounded border border-zinc-200 bg-white text-zinc-700 cursor-pointer min-w-[28px] min-h-[28px] flex items-center justify-center"
                    >
                      <Download className="w-3 h-3" />
                    </button>
                    {hasVideo && (
                      <button
                        type="button"
                        onClick={() => onInsertClipIntoVideo(clip)}
                        className="px-2.5 py-1 rounded bg-violet-600 text-white text-[10px] font-semibold cursor-pointer min-h-[28px]"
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

      {/* Pending File Attachments Strip */}
      {attachments.length > 0 && (
        <div className="px-3 sm:px-4 pt-2 flex flex-wrap gap-1.5">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-100 border border-zinc-200 text-[11px] text-zinc-800"
            >
              {att.kind === 'video' ? (
                <Film className="w-3 h-3 text-emerald-600 shrink-0" />
              ) : att.kind === 'audio' ? (
                <Volume2 className="w-3 h-3 text-violet-600 shrink-0" />
              ) : att.kind === 'image' ? (
                <ImageIcon className="w-3 h-3 text-sky-600 shrink-0" />
              ) : (
                <FileText className="w-3 h-3 text-amber-600 shrink-0" />
              )}
              <span className="font-medium max-w-[140px] truncate">{att.name}</span>
              <span className="text-[10px] text-zinc-400 font-mono-tabular">
                {formatFileSize(att.sizeBytes)}
              </span>
              {(att.kind === 'video' || att.kind === 'audio') &&
                att.rawFile &&
                onLoadMediaIntoStudio && (
                  <button
                    type="button"
                    onClick={() => onLoadMediaIntoStudio(att.rawFile!)}
                    className="text-[10px] font-semibold text-zinc-900 underline cursor-pointer ml-0.5"
                  >
                    Dublar
                  </button>
                )}
              <button
                type="button"
                aria-label={`Remover anexo ${att.name}`}
                onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                className="text-zinc-400 hover:text-zinc-900 cursor-pointer p-0.5"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {errorMsg && <p className="px-4 pt-1.5 text-[11px] text-red-600">{errorMsg}</p>}

      {/* Always-Visible Compact Dock Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="px-2.5 sm:px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex items-center gap-1.5 sm:gap-2"
      >
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? 'Recolher conversa com a IA' : 'Abrir conversa com a IA'}
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Recolher conversa com a IA' : 'Abrir conversa com a IA'}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-xs font-semibold text-zinc-800 transition-colors cursor-pointer shrink-0 whitespace-nowrap min-h-[36px]"
          >
            <Wand2 className="w-3.5 h-3.5 text-violet-600" />
            <span className="hidden sm:inline">Produtor IA</span>
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5 text-zinc-500" />
            )}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Importar arquivo para falar com a IA"
            title="Importar vídeo, áudio, imagem ou roteiro"
            className="w-9 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <input
          type="text"
          aria-label="Falar com a IA integrada"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Fale com a IA ou importe vídeo, áudio, imagem ou texto..."
          className="flex-1 min-w-0 bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:border-zinc-500 transition-colors min-h-[36px]"
        />

        <button
          type="submit"
          disabled={(!prompt.trim() && attachments.length === 0) || isSending}
          aria-label="Enviar pedido para a IA"
          title="Enviar pedido para a IA"
          className="w-9 h-9 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 transition-colors"
        >
          {isSending ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ArrowUp className="w-3.5 h-3.5" />
          )}
        </button>
      </form>
    </div>
  );
};
