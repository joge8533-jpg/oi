import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Film,
  FileAudio,
  Captions,
  Loader2,
  Check,
  Music,
  Upload,
  X,
  Sliders,
} from 'lucide-react';
import type {
  BackgroundMusicTrack,
  DubSegment,
  VideoSfxCue,
  VoiceCloneProfile,
} from '../types';
import {
  arrayBufferToBase64,
  buildSrtContent,
  decodeAudioBufferRaw,
  encodeWavFromAudioBuffer,
  renderDubbedAudioMix,
  safeDownloadFilename,
} from '../lib/audioEngine';
import { buildAssContent, buildTxtTranscript, buildVttContent } from '../lib/dubbingUtils';
import { getStudioRequestHeaders, usePerformancePrefs } from '../lib/performancePrefs';

interface ExportViewProps {
  videoUrl: string | null;
  stagedFile?: File | null;
  transcodedMediaToken?: string | null;
  videoFileName: string;
  durationSec: number;
  segments: DubSegment[];
  voicesById: Record<string, VoiceCloneProfile>;
  speakerVoiceMap: Record<string, string>;
  originalAudioBuffer: AudioBuffer | null;
  originalVolume: number;
  dubbedVolume: number;
  onOriginalVolumeChange: (v: number) => void;
  onDubbedVolumeChange: (v: number) => void;
  hasEmbeddedSubtitles?: boolean;
  backgroundMusicTrack?: BackgroundMusicTrack | null;
  onSelectBackgroundMusic?: (track: BackgroundMusicTrack | null) => void;
  sfxCues?: VideoSfxCue[];
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const ExportView: React.FC<ExportViewProps> = ({
  videoUrl,
  stagedFile,
  transcodedMediaToken,
  videoFileName,
  durationSec,
  segments,
  voicesById,
  speakerVoiceMap,
  originalAudioBuffer,
  originalVolume,
  dubbedVolume,
  onOriginalVolumeChange,
  onDubbedVolumeChange,
  hasEmbeddedSubtitles = false,
  backgroundMusicTrack,
  onSelectBackgroundMusic,
  sfxCues = [],
}) => {
  const { lowCpuMode } = usePerformancePrefs();
  const [burnSubtitles, setBurnSubtitles] = useState(false);
  const [fast2CoreRender, setFast2CoreRender] = useState<boolean>(lowCpuMode);

  useEffect(() => {
    setFast2CoreRender(lowCpuMode);
  }, [lowCpuMode]);

  useEffect(() => {
    if (hasEmbeddedSubtitles) {
      setBurnSubtitles(false);
    }
  }, [hasEmbeddedSubtitles]);

  const [studioMastering, setStudioMastering] = useState(true);
  const [backgroundMusicDb, setBackgroundMusicDb] = useState(-18);
  const musicInputRef = useRef<HTMLInputElement>(null);

  const [isExportingVideo, setIsExportingVideo] = useState(false);
  const [isExportingWav, setIsExportingWav] = useState(false);
  const [isExportingMp3, setIsExportingMp3] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const uploadedTokenRef = useRef<{ file: File; token: string } | null>(null);

  const readySegments = segments.filter((s) => s.status === 'ready' && s.audioBase64);
  const baseName = videoFileName.replace(/\.[^/.]+$/, '') || 'video_dublado';

  const decodeBackgroundTrack = async (): Promise<AudioBuffer | null> => {
    if (!backgroundMusicTrack?.base64Audio) return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const temp = new AudioCtx();
    try {
      return await decodeAudioBufferRaw(backgroundMusicTrack.base64Audio, temp);
    } finally {
      await temp.close().catch(() => {});
    }
  };

  const handleUploadBgMusic = async (file: File) => {
    if (!onSelectBackgroundMusic) return;
    setErrorMsg(null);
    try {
      const arr = await file.arrayBuffer();
      const bytes = new Uint8Array(arr);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const base64Audio = btoa(binary);
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(arr.slice(0));
      await ctx.close().catch(() => {});
      onSelectBackgroundMusic({
        id: `bg_${Date.now()}`,
        title: file.name.replace(/\.[^/.]+$/, ''),
        base64Audio,
        mimeType: file.type || 'audio/mpeg',
        durationSec: decoded.duration,
      });
    } catch {
      setErrorMsg('Não foi possível decodificar a música escolhida. Use MP3 ou WAV.');
    }
  };

  const handleExportSubtitles = (format: 'srt' | 'vtt' | 'ass' | 'txt') => {
    setErrorMsg(null);
    let content = '';
    if (format === 'srt') content = buildSrtContent(segments, true);
    else if (format === 'vtt') content = buildVttContent(segments, true);
    else if (format === 'ass') content = buildAssContent(segments, baseName);
    else content = buildTxtTranscript(segments, true);

    if (!content.trim() || segments.length === 0) {
      setErrorMsg(`Não há legendas com texto para exportar em .${format}.`);
      return;
    }
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const suffix = format === 'txt' ? 'roteiro' : 'legendas';
    triggerDownload(
      blob,
      safeDownloadFilename(`${baseName}_${suffix}`, `.${format}`, `dublagem_${suffix}`),
    );
    setStatusMessage(`Arquivo .${format.toUpperCase()} baixado com sucesso.`);
  };

  const maxSegEnd = segments.reduce(
    (m, s) => Math.max(m, Number.isFinite(s.endTime) ? s.endTime : 0),
    0,
  );
  const safeDuration = Math.max(Number.isFinite(durationSec) ? durationSec : 0, maxSegEnd, 1);

  const renderMixWavBuffer = async (padTail: boolean) => {
    const bgBuffer = await decodeBackgroundTrack();
    return await renderDubbedAudioMix({
      durationSec: safeDuration,
      segments,
      voicesById,
      speakerVoiceMap,
      originalAudioBuffer,
      originalVolume,
      dubbedVolume,
      includeOriginal: originalVolume > 0,
      isSfxBackgroundOnly: hasEmbeddedSubtitles,
      backgroundMusicBuffer: bgBuffer,
      backgroundMusicDb,
      sfxCues,
      studioMastering,
      tailPaddingSec: padTail && studioMastering ? 3 : 0,
    });
  };

  const handleExportWav = async () => {
    setErrorMsg(null);
    setStatusMessage(null);
    setIsExportingWav(true);
    try {
      const mixed = await renderMixWavBuffer(true);
      const wavArray = encodeWavFromAudioBuffer(mixed);
      const blob = new Blob([wavArray], { type: 'audio/wav' });
      triggerDownload(blob, safeDownloadFilename(`${baseName}_audio_dublado`, '.wav', 'audio_dublado'));
      setStatusMessage('Faixa de áudio masterizada (.wav) baixada.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao exportar áudio WAV.');
    } finally {
      setIsExportingWav(false);
    }
  };

  const handleExportMp3 = async () => {
    setErrorMsg(null);
    setStatusMessage(null);
    setIsExportingMp3(true);
    try {
      const mixed = await renderMixWavBuffer(true);
      const wavArray = encodeWavFromAudioBuffer(mixed);
      const audioWavBase64 = arrayBufferToBase64(wavArray);
      const res = await fetch('/api/export/render', {
        method: 'POST',
        headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          format: 'mp3',
          audioWavBase64,
          lowCpuMode: fast2CoreRender,
        }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Falha ao converter áudio para MP3.');
      }
      const mp3Blob = await res.blob();
      triggerDownload(mp3Blob, safeDownloadFilename(`${baseName}_audio_dublado`, '.mp3', 'audio_dublado'));
      setStatusMessage('Faixa de áudio compactada (.mp3) baixada.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao exportar áudio MP3.');
    } finally {
      setIsExportingMp3(false);
    }
  };

  const handleExportVideo = async () => {
    if (!videoUrl) return;
    setErrorMsg(null);
    setStatusMessage(null);
    setIsExportingVideo(true);
    setExportProgress(10);

    let videoEl: HTMLVideoElement | null = null;
    let ctx: AudioContext | null = null;
    let canvasStream: MediaStream | null = null;
    let combinedStream: MediaStream | null = null;

    try {
      setExportProgress(25);
      const mixedAudioBuffer = await renderMixWavBuffer(false);

      // Primary path: Background-safe FFmpeg server-side MP4 (H.264 + AAC) muxing
      if (stagedFile || transcodedMediaToken) {
        try {
          const uploadStagedFile = async (): Promise<string> => {
            if (!stagedFile) {
              throw new Error('Arquivo de vídeo ausente para reenvio.');
            }
            const upRes = await fetch('/api/media/upload-temp', {
              method: 'POST',
              headers: getStudioRequestHeaders({
                'Content-Type': 'application/octet-stream',
                'x-file-name': encodeURIComponent(stagedFile.name),
                'x-file-mime': stagedFile.type || 'video/mp4',
              }),
              body: stagedFile,
            });
            const upData = (await upRes.json().catch(() => ({}))) as { mediaToken?: string; error?: string };
            if (!upRes.ok || !upData.mediaToken) {
              throw new Error(upData.error || 'Falha no envio do vídeo para muxagem.');
            }
            uploadedTokenRef.current = { file: stagedFile, token: upData.mediaToken };
            return upData.mediaToken;
          };

          setExportProgress(45);
          let token = transcodedMediaToken || '';
          if (!token && stagedFile) {
            if (uploadedTokenRef.current?.file === stagedFile) {
              token = uploadedTokenRef.current.token;
            } else {
              token = await uploadStagedFile();
            }
          }

          setExportProgress(68);
          const wavArray = encodeWavFromAudioBuffer(mixedAudioBuffer);
          const audioWavBase64 = arrayBufferToBase64(wavArray);
          const srtContent = burnSubtitles ? buildSrtContent(segments, true) : undefined;

          const runMp4Export = (mediaToken: string) =>
            fetch('/api/export/render', {
              method: 'POST',
              headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({
                mediaToken,
                audioWavBase64,
                format: 'mp4',
                srtContent,
                burnSubtitles,
                lowCpuMode: fast2CoreRender,
              }),
            });

          let mp4Res = await runMp4Export(token);

          if (mp4Res.status === 404 && stagedFile) {
            uploadedTokenRef.current = null;
            token = await uploadStagedFile();
            mp4Res = await runMp4Export(token);
          }

          if (!mp4Res.ok) {
            const errJson = (await mp4Res.json().catch(() => ({}))) as { error?: string };
            throw new Error(errJson.error || 'Falha ao gerar MP4 no servidor.');
          }

          setExportProgress(95);
          const mp4Blob = await mp4Res.blob();
          triggerDownload(mp4Blob, safeDownloadFilename(`${baseName}_dublado`, '.mp4', 'video_dublado'));
          setExportProgress(100);
          setStatusMessage('Vídeo MP4 (H.264 + AAC) exportado com sucesso e pronto para compartilhar!');
          return;
        } catch (serverErr) {
          console.warn('Server MP4 export fallback:', serverErr);
          if (typeof MediaRecorder === 'undefined') {
            throw serverErr;
          }
        }
      }

      if (typeof MediaRecorder === 'undefined') {
        throw new Error('Seu navegador não suporta gravação de vídeo. Use a exportação de Áudio (.wav / .mp3).');
      }

      const mimeCandidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4',
      ];
      const supportedMime =
        mimeCandidates.find((m) => {
          try {
            return MediaRecorder.isTypeSupported(m);
          } catch {
            return false;
          }
        }) || '';
      if (!supportedMime) {
        throw new Error(
          'Nenhum codec de vídeo WebM/MP4 suportado neste navegador. Exporte o Áudio Masterizado abaixo.',
        );
      }
      const isMp4Output = supportedMime.includes('mp4');

      videoEl = document.createElement('video');
      videoEl.src = videoUrl;
      videoEl.muted = true;
      videoEl.playsInline = true;
      await new Promise<void>((resolve, reject) => {
        if (!videoEl) return reject(new Error('Elemento de vídeo indisponível.'));
        videoEl.onloadedmetadata = () => resolve();
        videoEl.onerror = () => reject(new Error('Erro ao carregar vídeo para exportação.'));
      });

      const width = videoEl.videoWidth || 1280;
      const height = videoEl.videoHeight || 720;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const g = canvas.getContext('2d');
      if (!g) throw new Error('Contexto Canvas 2D indisponível.');

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const dest = ctx.createMediaStreamDestination();
      const mixSource = ctx.createBufferSource();
      mixSource.buffer = mixedAudioBuffer;
      mixSource.connect(dest);

      canvasStream = canvas.captureStream(fast2CoreRender ? 24 : 30);
      combinedStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);

      const recorder = new MediaRecorder(combinedStream, { mimeType: supportedMime });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      const totalDur = Math.max(
        Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : safeDuration,
        1,
      );

      const activeVideo = videoEl;
      const activeCtx = ctx;

      await new Promise<void>((resolve, reject) => {
        let rafId = 0;
        let stopped = false;

        const finish = () => {
          if (stopped) return;
          stopped = true;
          cancelAnimationFrame(rafId);
          try {
            mixSource.stop();
          } catch {
            // Already stopped
          }
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
        };

        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: isMp4Output ? 'video/mp4' : 'video/webm' });
          triggerDownload(
            blob,
            safeDownloadFilename(`${baseName}_dublado`, isMp4Output ? '.mp4' : '.webm', 'video_dublado'),
          );
          resolve();
        };

        recorder.onerror = () => {
          cancelAnimationFrame(rafId);
          reject(new Error('Erro durante a gravação do vídeo final.'));
        };

        const draw = () => {
          g.drawImage(activeVideo, 0, 0, width, height);
          const t = activeVideo.currentTime;
          setExportProgress(Math.min(99, Math.round((t / totalDur) * 100)));

          if (burnSubtitles) {
            const cue = segments.find((s) => t >= s.startTime && t <= s.endTime);
            if (cue?.translatedText) {
              const fontSize = Math.max(18, Math.round(height * 0.036));
              g.font = `600 ${fontSize}px sans-serif`;
              g.textAlign = 'center';
              const text = cue.translatedText;
              const metrics = g.measureText(text);
              const boxW = Math.min(width * 0.9, metrics.width + 36);
              const boxH = fontSize + 20;
              const boxX = (width - boxW) / 2;
              const boxY = height - boxH - Math.round(height * 0.06);

              g.fillStyle = 'rgba(24, 24, 27, 0.88)';
              g.fillRect(boxX, boxY, boxW, boxH);
              g.fillStyle = '#FFFFFF';
              g.fillText(text, width / 2, boxY + fontSize + 5, width * 0.86);
            }
          }

          if (!activeVideo.paused && !activeVideo.ended) {
            rafId = requestAnimationFrame(draw);
          }
        };

        activeVideo.onended = () => {
          setExportProgress(100);
          finish();
        };

        recorder.start(250);
        activeVideo
          .play()
          .then(() => {
            if (activeCtx.state === 'suspended') {
              activeCtx.resume().catch(() => {});
            }
            mixSource.start(0);
            draw();
          })
          .catch((err) => {
            finish();
            reject(err);
          });
      });

      setStatusMessage(
        `Vídeo dublado (.${isMp4Output ? 'mp4' : 'webm'}) renderizado e baixado com sucesso.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao exportar vídeo dublado.');
    } finally {
      if (videoEl) {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      }
      canvasStream?.getTracks().forEach((t) => t.stop());
      combinedStream?.getTracks().forEach((t) => t.stop());
      await ctx?.close().catch(() => {});
      setIsExportingVideo(false);
    }
  };

  return (
    <div className="max-w-[960px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      <div>
        <h1 className="font-display text-2xl font-semibold text-[var(--studio-ink)]">
          Exportar Vídeo Dublado
        </h1>
        <p className="text-sm text-zinc-600 mt-1.5">
          {readySegments.length} de {segments.length} falas sintetizadas prontas para masterização
          final.
        </p>
      </div>

      {/* Mix Balance Card */}
      <div
        className="border border-zinc-200/80 rounded-2xl p-6 space-y-5"
        style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
      >
        <h2 className="font-display text-base font-semibold text-[var(--studio-ink)]">
          Mixagem de Áudio e Legendas
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <label className="block space-y-2">
            <div className="flex justify-between text-xs text-zinc-700">
              <span>Fundo Original (ambiente/música)</span>
              <span className="font-mono-tabular text-blue-600 font-medium">
                {Math.round(originalVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={originalVolume}
              onChange={(e) => onOriginalVolumeChange(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </label>

          <label className="block space-y-2">
            <div className="flex justify-between text-xs text-zinc-700">
              <span>Vozes Clonadas Dubladas</span>
              <span className="font-mono-tabular text-violet-700 font-medium">
                {Math.round(dubbedVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.3}
              max={1.5}
              step={0.05}
              value={dubbedVolume}
              onChange={(e) => onDubbedVolumeChange(Number(e.target.value))}
              className="w-full accent-violet-600"
            />
          </label>
        </div>

        <div className="pt-4 border-t border-zinc-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-zinc-700" />
              <span className="text-xs font-semibold text-[var(--studio-ink)]">
                Masterização de Estúdio &amp; Trilha de Fundo
              </span>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
              <input
                type="checkbox"
                checked={studioMastering}
                onChange={(e) => setStudioMastering(e.target.checked)}
                className="w-4 h-4 rounded accent-zinc-900"
              />
              Fades suaves (500ms/2s) + compressão vocal 0 dB
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-zinc-50 border border-zinc-200">
            <div className="flex items-center gap-2.5 min-w-0">
              <Music className="w-4 h-4 text-violet-600 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--studio-ink)] truncate">
                  {backgroundMusicTrack
                    ? `Trilha ativa: ${backgroundMusicTrack.title}`
                    : 'Nenhuma trilha de música de fundo selecionada'}
                </p>
                <p className="text-[11px] text-zinc-500">
                  Loop automático com fade-in de 3s e fade-out de 5s sob a fala.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={musicInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadBgMusic(f);
                  e.target.value = '';
                }}
              />
              {onSelectBackgroundMusic && (
                <button
                  type="button"
                  onClick={() => musicInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-zinc-200 hover:bg-zinc-100 text-xs font-semibold text-zinc-800 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Enviar Música (MP3/WAV)
                </button>
              )}
              {backgroundMusicTrack && onSelectBackgroundMusic && (
                <button
                  type="button"
                  aria-label="Remover trilha de fundo"
                  onClick={() => onSelectBackgroundMusic(null)}
                  title="Remover trilha de fundo"
                  className="p-1.5 rounded-lg text-zinc-500 hover:text-red-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {backgroundMusicTrack && (
            <label className="block space-y-1.5">
              <div className="flex justify-between text-xs text-zinc-700">
                <span>Nível da trilha de fundo (padrão estúdio -18 dB)</span>
                <span className="font-mono-tabular font-semibold text-violet-700">
                  {backgroundMusicDb} dB
                </span>
              </div>
              <input
                type="range"
                min={-30}
                max={-6}
                step={1}
                value={backgroundMusicDb}
                onChange={(e) => setBackgroundMusicDb(Number(e.target.value))}
                className="w-full accent-violet-600"
              />
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2.5 text-sm text-zinc-700 cursor-pointer">
            <input
              type="checkbox"
              checked={burnSubtitles}
              onChange={(e) => setBurnSubtitles(e.target.checked)}
              className="w-4 h-4 rounded accent-violet-600"
            />
            Gravar legendas traduzidas diretamente no vídeo exportado
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
            <input
              type="checkbox"
              checked={fast2CoreRender}
              onChange={(e) => setFast2CoreRender(e.target.checked)}
              className="w-4 h-4 rounded accent-emerald-600"
            />
            Renderização Rápida 2 Núcleos
          </label>
        </div>
      </div>

      {/* Export Action Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div
          className="text-white rounded-2xl p-5 flex flex-col justify-between gap-5"
          style={{ backgroundColor: 'var(--studio-gray, #3F4756)' }}
        >
          <div>
            <Film className="w-5 h-5 text-blue-300 mb-3" />
            <h3 className="font-display text-base font-semibold">Vídeo Completo (MP4)</h3>
            <p className="text-xs text-zinc-200 mt-1 leading-relaxed">
              Exporta em MP4 (H.264 + AAC) de forma rápida e compatível com celular, WhatsApp e redes.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportVideo}
            disabled={!videoUrl || readySegments.length === 0 || isExportingVideo}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            {isExportingVideo ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Renderizando {exportProgress}%
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                Baixar Vídeo (.mp4)
              </>
            )}
          </button>
        </div>

        <div
          className="border border-zinc-200/80 rounded-2xl p-5 flex flex-col justify-between gap-5"
          style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
        >
          <div>
            <FileAudio className="w-5 h-5 text-violet-600 mb-3" />
            <h3 className="font-display text-base font-semibold text-[var(--studio-ink)]">
              Áudio Masterizado
            </h3>
            <p className="text-xs text-zinc-600 mt-1 leading-relaxed">
              Mixdown em alta fidelidade (WAV 44.1 kHz estéreo ou MP3 leve 192 kbps).
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleExportWav}
              disabled={readySegments.length === 0 || isExportingWav || isExportingMp3}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {isExportingWav ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              WAV
            </button>
            <button
              type="button"
              onClick={handleExportMp3}
              disabled={readySegments.length === 0 || isExportingWav || isExportingMp3}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {isExportingMp3 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              MP3
            </button>
          </div>
        </div>

        <div
          className="border border-zinc-200/80 rounded-2xl p-5 flex flex-col justify-between gap-5"
          style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
        >
          <div>
            <Captions className="w-5 h-5 text-blue-600 mb-3" />
            <h3 className="font-display text-base font-semibold text-[var(--studio-ink)]">
              Legendas e Roteiro
            </h3>
            <p className="text-xs text-zinc-600 mt-1 leading-relaxed">
              Sincronize suas legendas e falas em SRT, WebVTT, ASS estilizado ou roteiro TXT.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleExportSubtitles('srt')}
              disabled={segments.length === 0}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--studio-gray,#3F4756)] hover:opacity-90 disabled:opacity-45 text-white text-xs font-semibold transition-opacity cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              SRT
            </button>
            <button
              type="button"
              onClick={() => handleExportSubtitles('vtt')}
              disabled={segments.length === 0}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 disabled:opacity-45 text-zinc-900 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              VTT
            </button>
            <button
              type="button"
              onClick={() => handleExportSubtitles('ass')}
              disabled={segments.length === 0}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 disabled:opacity-45 text-zinc-900 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              ASS
            </button>
            <button
              type="button"
              onClick={() => handleExportSubtitles('txt')}
              disabled={segments.length === 0}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 disabled:opacity-45 text-zinc-900 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              TXT
            </button>
          </div>
        </div>
      </div>

      {readySegments.length === 0 && (
        <div className="p-4 rounded-xl bg-violet-50 border border-violet-200 text-xs text-violet-800">
          Gere a fala dublada dos segmentos na aba Estúdio antes de exportar o vídeo ou áudio final.
        </div>
      )}

      {statusMessage && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{statusMessage}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
          {errorMsg}
        </div>
      )}
    </div>
  );
};
