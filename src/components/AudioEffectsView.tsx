import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  Square,
  Upload,
  Download,
  Sparkles,
  Loader2,
  AudioWaveform,
  Check,
  Plus,
  Play,
  Pause,
  Film,
  Trash2,
  RefreshCw,
  Wand2,
} from 'lucide-react';
import {
  SUPPORTED_LANGUAGES,
  type SfxRecipe,
  type TargetLanguageCode,
  type VideoSfxCue,
  type VoiceCloneProfile,
} from '../types';
import {
  buildVoiceDspChain,
  decodeAudioBufferRaw,
  decodeBase64Wav,
  decodePcm24kToAudioBuffer,
  encodeWavFromAudioBuffer,
  extractAudioFromFile,
  extractVideoStoryboardSheets,
  isolateVocalBandpassWav,
  renderCalibratedVoiceWav,
  renderSfxWav,
  renderVideoSfxMixAudio,
  resampleMonoFloatToInt16Base64,
  safeDownloadFilename,
  type StoryboardSheet,
} from '../lib/audioEngine';

export type EffectsToolMode = 'changer' | 'isolator' | 'sfx' | 'live';

interface AudioEffectsViewProps {
  voices: VoiceCloneProfile[];
  onAddVoice: (voice: VoiceCloneProfile) => void;
  initialTool?: EffectsToolMode;
  onToolChange?: (tool: EffectsToolMode) => void;
  stagedVideoFile?: File | null;
  videoUrl?: string | null;
  videoFileName?: string;
  durationSec?: number;
  originalAudioBuffer?: AudioBuffer | null;
  videoSfxCues?: VideoSfxCue[];
  onUpdateVideoSfxCues?: (cues: VideoSfxCue[]) => void;
  onStageVideoForSfx?: (file: File) => Promise<void>;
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

const SFX_PRESETS: Array<{ label: string; prompt: string; dur: number }> = [
  {
    label: 'Trovão com Chuva',
    prompt: 'Tempestade cinematográfica com trovão grave distante e chuva intensa',
    dur: 4.5,
  },
  {
    label: 'Whoosh Viral',
    prompt: 'Transição whoosh rápida e impactante para corte de vídeo viral',
    dur: 1.4,
  },
  {
    label: 'Laser Futurista',
    prompt: 'Disparo de laser sci-fi futurista com eco metálico',
    dur: 1.6,
  },
  {
    label: 'Impacto de Cinema',
    prompt: 'Batida grave épica de trailer de cinema com sub-bass prolongado',
    dur: 3.0,
  },
];

export const AudioEffectsView: React.FC<AudioEffectsViewProps> = ({
  voices,
  onAddVoice,
  initialTool,
  onToolChange,
  stagedVideoFile,
  videoUrl,
  videoFileName,
  durationSec = 0,
  originalAudioBuffer = null,
  videoSfxCues = [],
  onUpdateVideoSfxCues,
  onStageVideoForSfx,
}) => {
  const [toolMode, setToolMode] = useState<EffectsToolMode>(initialTool ?? 'changer');
  void onToolChange;

  useEffect(() => {
    if (initialTool) {
      setToolMode(initialTool);
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  }, [initialTool]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Voice Changer (Speech-to-Speech) state
  const [changerFile, setChangerFile] = useState<File | null>(null);
  const [changerPreviewUrl, setChangerPreviewUrl] = useState<string | null>(null);
  const [targetVoiceId, setTargetVoiceId] = useState<string>(voices[0]?.id || '');
  const [changerLang, setChangerLang] = useState<TargetLanguageCode>('pt-BR');
  const [preserveEmotion, setPreserveEmotion] = useState(true);
  const [isTransforming, setIsTransforming] = useState(false);
  const [changerResult, setChangerResult] = useState<{
    transcript: string;
    detectedEmotion: string;
    audioBase64: string;
    voice: VoiceCloneProfile;
  } | null>(null);

  // Recording state for Voice Changer
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);

  // Voice Isolator state
  const [isolatorFile, setIsolatorFile] = useState<File | null>(null);
  const [isolatorOrigUrl, setIsolatorOrigUrl] = useState<string | null>(null);
  const [isolatorFilteredUrl, setIsolatorFilteredUrl] = useState<string | null>(null);
  const [isIsolating, setIsIsolating] = useState(false);
  const [isolatorResult, setIsolatorResult] = useState<{
    transcript: string;
    noiseReport: string;
    isolatedProfile: VoiceCloneProfile;
    reconstructedAudioBase64: string;
  } | null>(null);

  // Sound Effects (SFX) state
  const [sfxPrompt, setSfxPrompt] = useState('');
  const [sfxDuration, setSfxDuration] = useState(3.0);
  const [preferRealisticSfx, setPreferRealisticSfx] = useState(true);
  const [eachlabsAvailable, setEachlabsAvailable] = useState<boolean | null>(null);
  const [isGeneratingSfx, setIsGeneratingSfx] = useState(false);
  const [isPlanningVideoSfx, setIsPlanningVideoSfx] = useState(false);
  const [sfxPlanStatus, setSfxPlanStatus] = useState('');
  const [isExportingVideoSfx, setIsExportingVideoSfx] = useState(false);
  const [localVideoFile, setLocalVideoFile] = useState<File | null>(null);
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [localVideoDuration, setLocalVideoDuration] = useState(0);
  const [localOriginalAudioBuffer, setLocalOriginalAudioBuffer] = useState<AudioBuffer | null>(null);
  const [localVideoSfxCues, setLocalVideoSfxCues] = useState<VideoSfxCue[]>([]);
  const [sfxVideoPlaying, setSfxVideoPlaying] = useState(false);
  const [sfxVideoCurrentTime, setSfxVideoCurrentTime] = useState(0);
  const [sfxOrigVolume, setSfxOrigVolume] = useState(0.85);
  const [sfxList, setSfxList] = useState<
    Array<{
      id: string;
      title: string;
      durationSec: number;
      subtitle: string;
      engine: 'eachlabs' | 'gemini-dsp';
      mimeType: string;
      base64Audio: string;
      url: string;
    }>
  >([]);

  const sfxVideoInputRef = useRef<HTMLInputElement>(null);
  const sfxVideoRef = useRef<HTMLVideoElement>(null);
  const sfxScheduledNodesRef = useRef<AudioBufferSourceNode[]>([]);
  const sfxDecodedCacheRef = useRef<Map<string, AudioBuffer>>(new Map());

  // Live API (gemini-4-live-translate / gemini-3.5-transcribe-live / gemini-4-live) state
  const [liveMode, setLiveMode] = useState<'translate' | 'transcribe' | 'assistant'>('translate');
  const [liveTargetLang, setLiveTargetLang] = useState<TargetLanguageCode>('en-US');
  const [liveVoice, setLiveVoice] = useState<string>('mirror');
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'active'>('idle');
  const [liveInterimText, setLiveInterimText] = useState('');
  const [liveTranscriptLog, setLiveTranscriptLog] = useState<
    Array<{ id: string; role: 'input' | 'output'; text: string }>
  >([]);

  const liveWsRef = useRef<WebSocket | null>(null);
  const liveInputCtxRef = useRef<AudioContext | null>(null);
  const liveOutputCtxRef = useRef<AudioContext | null>(null);
  const liveMicStreamRef = useRef<MediaStream | null>(null);
  const liveProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const liveNextStartRef = useRef<number>(0);
  const liveOutSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  // Playback state
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const changerInputRef = useRef<HTMLInputElement>(null);
  const isolatorInputRef = useRef<HTMLInputElement>(null);
  const activeUrlsRef = useRef<{ changer?: string | null; isoOrig?: string | null; isoFilt?: string | null; sfx: string[] }>({
    sfx: [],
  });
  activeUrlsRef.current.changer = changerPreviewUrl;
  activeUrlsRef.current.isoOrig = isolatorOrigUrl;
  activeUrlsRef.current.isoFilt = isolatorFilteredUrl;
  activeUrlsRef.current.sfx = sfxList.map((s) => s.url);

  useEffect(() => {
    const validIds = new Set(voices.map((v) => v.id));
    if (voices[0] && (!targetVoiceId || !validIds.has(targetVoiceId))) {
      setTargetVoiceId(voices[0].id);
    }
  }, [voices, targetVoiceId]);

  useEffect(() => {
    fetch('/api/capabilities')
      .then((r) => r.json())
      .then((d: { eachlabsSfx?: boolean }) => {
        setEachlabsAvailable(Boolean(d.eachlabsSfx));
      })
      .catch(() => setEachlabsAvailable(false));
  }, []);

  const stopLiveSession = () => {
    try {
      liveProcessorRef.current?.disconnect();
    } catch {
      // Ignore
    }
    liveProcessorRef.current = null;
    liveMicStreamRef.current?.getTracks().forEach((t) => t.stop());
    liveMicStreamRef.current = null;
    for (const src of liveOutSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore
      }
    }
    liveOutSourcesRef.current.clear();
    liveNextStartRef.current = 0;

    if (liveWsRef.current) {
      try {
        liveWsRef.current.close();
      } catch {
        // Ignore
      }
      liveWsRef.current = null;
    }
    liveInputCtxRef.current?.close().catch(() => {});
    liveInputCtxRef.current = null;
    liveOutputCtxRef.current?.close().catch(() => {});
    liveOutputCtxRef.current = null;
    setLiveInterimText('');
    setLiveStatus('idle');
  };

  useEffect(() => {
    return () => {
      stopLiveSession();
      for (const n of sfxScheduledNodesRef.current) {
        try {
          n.stop();
          n.disconnect();
        } catch {
          // Ignore
        }
      }
      if (timerRef.current) window.clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      try {
        activeSrcRef.current?.stop();
      } catch {
        // Ignore
      }
      audioCtxRef.current?.close().catch(() => {});
      const urls = activeUrlsRef.current;
      if (urls.changer) URL.revokeObjectURL(urls.changer);
      if (urls.isoOrig) URL.revokeObjectURL(urls.isoOrig);
      if (urls.isoFilt) URL.revokeObjectURL(urls.isoFilt);
      for (const u of urls.sfx) URL.revokeObjectURL(u);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
    };
  }, [localVideoUrl]);

  const activeSfxVideoUrl = videoUrl || localVideoUrl;
  const activeSfxVideoFile = stagedVideoFile || localVideoFile;
  const activeSfxVideoName = videoFileName || localVideoFile?.name || '';
  const activeSfxDuration = durationSec > 0 ? durationSec : localVideoDuration;
  const activeSfxOrigAudio = originalAudioBuffer || localOriginalAudioBuffer;
  const activeSfxCues = onUpdateVideoSfxCues ? videoSfxCues : localVideoSfxCues;
  const setActiveSfxCues = (updater: VideoSfxCue[] | ((prev: VideoSfxCue[]) => VideoSfxCue[])) => {
    const next = typeof updater === 'function' ? updater(activeSfxCues) : updater;
    if (onUpdateVideoSfxCues) {
      onUpdateVideoSfxCues(next);
    } else {
      setLocalVideoSfxCues(next);
    }
  };

  const stopScheduledVideoSfx = () => {
    for (const node of sfxScheduledNodesRef.current) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Ignore
      }
    }
    sfxScheduledNodesRef.current = [];
  };

  const scheduleVideoSfxFromTime = async (offsetSec: number) => {
    stopScheduledVideoSfx();
    if (activeSfxCues.length === 0) return;

    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new AudioCtx();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    for (const cue of activeSfxCues) {
      if (!cue.base64Audio) continue;
      const key = `${cue.id}:${cue.base64Audio.length}:${cue.base64Audio.slice(32, 68)}`;
      let buf = sfxDecodedCacheRef.current.get(key);
      if (!buf) {
        try {
          buf = await decodeAudioBufferRaw(cue.base64Audio, ctx);
          sfxDecodedCacheRef.current.set(key, buf);
        } catch {
          continue;
        }
      }

      const cueEnd = cue.startTime + Math.max(0.2, buf.duration);
      if (cueEnd < offsetSec + 0.02) continue;

      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      const vol = Math.max(0.1, Math.min(1.5, Number(cue.volume) || 0.9));
      gain.gain.value = vol;
      src.connect(gain);
      gain.connect(ctx.destination);

      if (cue.startTime >= offsetSec) {
        src.start(now + (cue.startTime - offsetSec));
      } else {
        const into = offsetSec - cue.startTime;
        if (into < buf.duration - 0.03) {
          src.start(now, into);
        } else {
          continue;
        }
      }
      sfxScheduledNodesRef.current.push(src);
    }
  };

  const handleToggleSfxVideoPlay = async () => {
    const vid = sfxVideoRef.current;
    if (!vid) return;
    if (vid.paused || vid.ended) {
      if (vid.ended) vid.currentTime = 0;
      vid.volume = Math.max(0, Math.min(1, sfxOrigVolume));
      await scheduleVideoSfxFromTime(vid.currentTime);
      await vid.play();
      setSfxVideoPlaying(true);
    } else {
      vid.pause();
      stopScheduledVideoSfx();
      setSfxVideoPlaying(false);
    }
  };

  const handleStageVideoInSfxTab = async (file: File) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (onStageVideoForSfx) {
      await onStageVideoForSfx(file);
      return;
    }
    const url = URL.createObjectURL(file);
    setLocalVideoFile(file);
    setLocalVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });
    try {
      const ext = await extractAudioFromFile(file);
      if (ext.durationSec > 0) setLocalVideoDuration(ext.durationSec);
      setLocalOriginalAudioBuffer(ext.originalAudioBuffer);
    } catch {
      setLocalOriginalAudioBuffer(null);
    }
  };

  const synthesizeSingleSfxPayload = async (
    promptVal: string,
    durVal: number,
  ): Promise<{
    title: string;
    durationSec: number;
    engine: 'eachlabs' | 'gemini-dsp';
    mimeType: string;
    audioBase64: string;
  }> => {
    const res = await fetch('/api/audio/sfx-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: promptVal,
        durationSec: durVal,
        preferRealistic: preferRealisticSfx,
      }),
    });
    const data = (await res.json()) as
      | {
          engine: 'eachlabs';
          title: string;
          durationSec: number;
          audioBase64: string;
          mimeType: string;
        }
      | {
          engine: 'gemini-dsp';
          recipe: SfxRecipe;
        }
      | { engine?: undefined; error?: string };

    if (!res.ok || 'error' in data || !data.engine) {
      throw new Error(('error' in data && data.error) || 'Falha ao gerar efeito sonoro.');
    }

    if (data.engine === 'eachlabs') {
      return {
        title: data.title,
        durationSec: data.durationSec,
        engine: 'eachlabs',
        mimeType: data.mimeType || 'audio/wav',
        audioBase64: data.audioBase64,
      };
    }

    const rendered = await renderSfxWav(data.recipe);
    return {
      title: data.recipe.title,
      durationSec: data.recipe.totalDurationSec,
      engine: 'gemini-dsp',
      mimeType: 'audio/wav',
      audioBase64: rendered.base64Wav,
    };
  };

  const handlePlanAndApplyVideoSfx = async () => {
    if (!activeSfxVideoUrl || isPlanningVideoSfx) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsPlanningVideoSfx(true);
    setSfxPlanStatus('Analisando cenas do vídeo para decidir os momentos exatos...');

    try {
      const vidDur =
        (sfxVideoRef.current?.duration && Number.isFinite(sfxVideoRef.current.duration)
          ? sfxVideoRef.current.duration
          : 0) ||
        activeSfxDuration ||
        10;

      let sheets: StoryboardSheet[] = [];

      try {
        const sb = await extractVideoStoryboardSheets(activeSfxVideoUrl, 640);
        if (sb.sheets.length <= 3) {
          sheets = sb.sheets;
        } else {
          sheets = [
            sb.sheets[0],
            sb.sheets[Math.floor(sb.sheets.length / 2)],
            sb.sheets[sb.sheets.length - 1],
          ];
        }
      } catch {
        sheets = [];
      }

      const planRes = await fetch('/api/audio/sfx-video-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sheets,
          durationSec: vidDur,
          userPrompt: sfxPrompt.trim(),
        }),
      });
      const planData = (await planRes.json()) as {
        cues?: Array<{
          title: string;
          prompt: string;
          startTime: number;
          durationSec: number;
          volume: number;
          reason: string;
        }>;
        error?: string;
      };
      if (!planRes.ok || !planData.cues) {
        throw new Error(planData.error || 'Não foi possível detectar efeitos para este vídeo.');
      }

      const planned = planData.cues;
      const builtCues: VideoSfxCue[] = [];
      for (let i = 0; i < planned.length; i++) {
        const p = planned[i];
        setSfxPlanStatus(`Sintetizando efeito ${i + 1} de ${planned.length}: ${p.title}...`);
        const synth = await synthesizeSingleSfxPayload(p.prompt, p.durationSec);
        builtCues.push({
          id: `vsfx_${Date.now()}_${i}`,
          title: p.title || synth.title,
          prompt: p.prompt,
          reason: p.reason,
          startTime: Number(Math.max(0, Math.min(Math.max(0, vidDur - 0.5), p.startTime)).toFixed(2)),
          durationSec: synth.durationSec,
          volume: p.volume || 0.9,
          base64Audio: synth.audioBase64,
          mimeType: synth.mimeType,
          engine: synth.engine,
          status: 'ready',
        });
      }

      setActiveSfxCues(builtCues);
      setSuccessMsg(
        sfxPrompt.trim()
          ? `${builtCues.length} efeito(s) criado(s) e posicionado(s) conforme sua descrição!`
          : `IA detectou automaticamente ${builtCues.length} momentos e aplicou os efeitos no vídeo!`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao planejar efeitos do vídeo.');
    } finally {
      setIsPlanningVideoSfx(false);
      setSfxPlanStatus('');
    }
  };

  const handleRegenerateVideoCue = async (cue: VideoSfxCue) => {
    setErrorMsg(null);
    setSfxPlanStatus(`Recriando "${cue.title}"...`);
    setIsPlanningVideoSfx(true);
    try {
      const synth = await synthesizeSingleSfxPayload(cue.prompt || cue.title, cue.durationSec);
      setActiveSfxCues((prev) =>
        prev.map((c) =>
          c.id === cue.id
            ? {
                ...c,
                base64Audio: synth.audioBase64,
                mimeType: synth.mimeType,
                durationSec: synth.durationSec,
                engine: synth.engine,
                status: 'ready',
              }
            : c,
        ),
      );
      setSuccessMsg(`Efeito "${cue.title}" atualizado!`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao recriar efeito.');
    } finally {
      setIsPlanningVideoSfx(false);
      setSfxPlanStatus('');
    }
  };

  const handleExportVideoSfxMixWav = async () => {
    if (activeSfxCues.length === 0) return;
    setErrorMsg(null);
    setIsExportingVideoSfx(true);
    try {
      const vidDur =
        (sfxVideoRef.current?.duration && Number.isFinite(sfxVideoRef.current.duration)
          ? sfxVideoRef.current.duration
          : 0) ||
        activeSfxDuration ||
        10;
      const mixed = await renderVideoSfxMixAudio({
        originalAudioBuffer: activeSfxOrigAudio,
        sfxCues: activeSfxCues,
        durationSec: vidDur,
        originalVolume: sfxOrigVolume,
      });
      const wav = encodeWavFromAudioBuffer(mixed);
      downloadBlob(
        new Blob([wav], { type: 'audio/wav' }),
        safeDownloadFilename(activeSfxVideoName || 'video_sfx', '_com_efeitos.wav', 'audio_com_sfx'),
      );
      setSuccessMsg('Áudio mixado com efeitos sonoros baixado (.wav)!');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao exportar áudio com efeitos.');
    } finally {
      setIsExportingVideoSfx(false);
    }
  };

  const handleExportVideoWithSfxMp4 = async () => {
    if (!activeSfxVideoFile || activeSfxCues.length === 0 || isExportingVideoSfx) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsExportingVideoSfx(true);
    try {
      const vidDur =
        (sfxVideoRef.current?.duration && Number.isFinite(sfxVideoRef.current.duration)
          ? sfxVideoRef.current.duration
          : 0) ||
        activeSfxDuration ||
        10;

      const mixed = await renderVideoSfxMixAudio({
        originalAudioBuffer: activeSfxOrigAudio,
        sfxCues: activeSfxCues,
        durationSec: vidDur,
        originalVolume: sfxOrigVolume,
      });
      const wav = encodeWavFromAudioBuffer(mixed);
      const bytes = new Uint8Array(wav);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const audioBase64 = btoa(bin);

      const upRes = await fetch('/api/media/upload-temp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-file-name': encodeURIComponent(activeSfxVideoFile.name),
          'x-file-mime': activeSfxVideoFile.type || 'video/mp4',
        },
        body: activeSfxVideoFile,
      });
      const upData = (await upRes.json()) as { mediaToken?: string; error?: string };
      if (!upRes.ok || !upData.mediaToken) {
        throw new Error(upData.error || 'Erro ao preparar vídeo para exportação.');
      }

      const expRes = await fetch('/api/export/mp4', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaToken: upData.mediaToken,
          audioWavBase64: audioBase64,
        }),
      });
      if (!expRes.ok) {
        const errD = (await expRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(errD.error || 'Erro ao gerar vídeo MP4 com efeitos sonoros.');
      }
      const mp4Blob = await expRes.blob();
      downloadBlob(
        mp4Blob,
        safeDownloadFilename(activeSfxVideoName || 'video_efeitos', '_sfx.mp4', 'video_com_sfx'),
      );
      setSuccessMsg('Vídeo MP4 com efeitos sonoros baixado!');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao exportar vídeo com SFX.');
    } finally {
      setIsExportingVideoSfx(false);
    }
  };

  const stopPlayback = () => {
    try {
      activeSrcRef.current?.stop();
      activeSrcRef.current?.disconnect();
    } catch {
      // Ignore
    }
    activeSrcRef.current = null;
    setPlayingId(null);
  };

  const playBase64Audio = async (
    playKey: string,
    base64Wav: string,
    voice?: Partial<VoiceCloneProfile> &
      Pick<
        VoiceCloneProfile,
        'speakingRate' | 'pitchAdjustmentSemitones' | 'warmthDb' | 'clarityDb' | 'speakerBoost'
      >,
  ) => {
    if (playingId === playKey) {
      stopPlayback();
      return;
    }
    stopPlayback();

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
      const buffer = voice ? await decodeBase64Wav(base64Wav, ctx) : await decodeAudioBufferRaw(base64Wav, ctx);
      const src = ctx.createBufferSource();
      src.buffer = buffer;

      if (voice) {
        const rate = Number.isFinite(Number(voice.speakingRate)) ? Number(voice.speakingRate) : 1.0;
        const pitch = Number.isFinite(Number(voice.pitchAdjustmentSemitones))
          ? Number(voice.pitchAdjustmentSemitones)
          : 0;
        src.playbackRate.value = Math.max(0.75, Math.min(1.35, rate * Math.pow(2, pitch / 12)));
        buildVoiceDspChain(ctx, voice, src, ctx.destination);
      } else {
        src.connect(ctx.destination);
      }

      src.onended = () => {
        setPlayingId((curr) => (curr === playKey ? null : curr));
        activeSrcRef.current = null;
      };
      activeSrcRef.current = src;
      src.start(0);
      setPlayingId(playKey);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao reproduzir áudio.');
    }
  };

  const handleStageChangerFile = (file: File) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setChangerResult(null);
    setChangerFile(file);
    setChangerPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
  };

  const handleToggleMicChanger = async () => {
    setErrorMsg(null);
    if (isRecording) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        if (timerRef.current) window.clearInterval(timerRef.current);
        streamRef.current?.getTracks().forEach((t) => t.stop());
        setIsRecording(false);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size === 0) {
          setErrorMsg('Gravação vazia. Fale mais perto do microfone e tente novamente.');
          return;
        }
        const recorded = new File([blob], 'minha_fala.webm', { type: blob.type || 'audio/webm' });
        handleStageChangerFile(recorded);
      };

      recorder.start();
      setIsRecording(true);
      setRecordingSec(0);
      timerRef.current = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    } catch {
      setErrorMsg('Permissão de microfone negada ou dispositivo indisponível.');
    }
  };

  const handleRunVoiceChanger = async () => {
    const targetVoice = voices.find((v) => v.id === targetVoiceId) ?? voices[0];
    if (!changerFile || !targetVoice) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsTransforming(true);

    try {
      const extracted = await extractAudioFromFile(changerFile);
      if (!extracted.audioBase64 || !extracted.hasAudioSignal) {
        throw new Error('O arquivo selecionado não possui áudio ou fala audível para transformar.');
      }
      const res = await fetch('/api/audio/voice-changer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: extracted.audioBase64,
          mimeType: extracted.mimeType,
          targetVoice,
          targetLanguage: changerLang,
          preserveEmotion,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao transformar a voz.');

      setChangerResult({
        transcript: data.transcript,
        detectedEmotion: data.detectedEmotion,
        audioBase64: data.audioBase64,
        voice: targetVoice,
      });
      setSuccessMsg(`Voz transformada para "${targetVoice.name}" preservando sua interpretação!`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro no Trocador de Voz.');
    } finally {
      setIsTransforming(false);
    }
  };

  const handleRunVoiceIsolator = async (file: File) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsolatorResult(null);
    setIsolatorFile(file);
    setIsolatorOrigUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setIsIsolating(true);

    try {
      const extracted = await extractAudioFromFile(file);
      if (!extracted.audioBase64 || !extracted.hasAudioSignal) {
        throw new Error('O arquivo selecionado não possui faixa de áudio ou voz para isolar.');
      }
      const bandpassWav = await isolateVocalBandpassWav(file);

      const filteredBlob = new Blob([bandpassWav], { type: 'audio/wav' });
      setIsolatorFilteredUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(filteredBlob);
      });

      const res = await fetch('/api/audio/isolate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: extracted.audioBase64,
          mimeType: extracted.mimeType,
          measuredPitchHz: extracted.measuredPitchHz,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao isolar a voz.');

      setIsolatorResult(data);
      setSuccessMsg('Voz isolada e limpa com sucesso! Você pode ouvir ou salvar na biblioteca.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao isolar voz.');
    } finally {
      setIsIsolating(false);
    }
  };

  const handleStartLiveSession = async () => {
    if (liveStatus !== 'idle') {
      stopLiveSession();
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setLiveStatus('connecting');
    setLiveInterimText('');

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const inputCtx = new AudioCtx({ sampleRate: 16000 });
      const outputCtx = new AudioCtx({ sampleRate: 24000 });
      if (inputCtx.state === 'suspended') await inputCtx.resume();
      if (outputCtx.state === 'suspended') await outputCtx.resume();
      liveInputCtxRef.current = inputCtx;
      liveOutputCtxRef.current = outputCtx;

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      liveMicStreamRef.current = stream;

      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({
        mode: liveMode,
        targetLang: liveTargetLang,
        voice: liveMode === 'assistant' && liveVoice === 'mirror' ? 'Zephyr' : liveVoice,
      });
      const ws = new WebSocket(`${wsProto}//${window.location.host}/ws/live?${params.toString()}`);
      liveWsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            status?: string;
            error?: string;
            audio?: string;
            interrupted?: boolean;
            interimTranscript?: string;
            inputTranscript?: string;
            outputTranscript?: string;
          };

          if (msg.error) {
            setErrorMsg(msg.error);
            stopLiveSession();
            return;
          }

          if (msg.status === 'ready') {
            setLiveStatus('active');
            return;
          }

          if (msg.interrupted) {
            for (const src of liveOutSourcesRef.current) {
              try {
                src.stop();
              } catch {
                // Ignore
              }
            }
            liveOutSourcesRef.current.clear();
            liveNextStartRef.current = outputCtx.currentTime;
            return;
          }

          if (msg.interimTranscript) {
            setLiveInterimText(msg.interimTranscript);
          }

          if (msg.inputTranscript?.trim()) {
            setLiveInterimText('');
            setLiveTranscriptLog((prev) => [
              ...prev.slice(-30),
              { id: `in_${Date.now()}_${Math.random()}`, role: 'input', text: msg.inputTranscript!.trim() },
            ]);
          }

          if (msg.outputTranscript?.trim()) {
            setLiveTranscriptLog((prev) => [
              ...prev.slice(-30),
              { id: `out_${Date.now()}_${Math.random()}`, role: 'output', text: msg.outputTranscript!.trim() },
            ]);
          }

          if (msg.audio && liveOutputCtxRef.current) {
            const outCtx = liveOutputCtxRef.current;
            const buf = decodePcm24kToAudioBuffer(msg.audio, outCtx);
            const src = outCtx.createBufferSource();
            src.buffer = buf;
            src.connect(outCtx.destination);
            const startAt = Math.max(outCtx.currentTime + 0.02, liveNextStartRef.current);
            liveNextStartRef.current = startAt + buf.duration;
            liveOutSourcesRef.current.add(src);
            src.onended = () => {
              liveOutSourcesRef.current.delete(src);
            };
            src.start(startAt);
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onerror = () => {
        setErrorMsg('Falha na conexão WebSocket ao vivo com o servidor.');
        stopLiveSession();
      };

      ws.onclose = () => {
        if (liveWsRef.current === ws) {
          stopLiveSession();
        }
      };

      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      liveProcessorRef.current = processor;

      processor.onaudioprocess = (e) => {
        const socket = liveWsRef.current;
        if (!socket || socket.readyState !== WebSocket.OPEN) return;
        const floatSamples = e.inputBuffer.getChannelData(0);
        const base64Pcm = resampleMonoFloatToInt16Base64(floatSamples, inputCtx.sampleRate, 16000);
        socket.send(JSON.stringify({ audio: base64Pcm }));
      };

      source.connect(processor);
      processor.connect(inputCtx.destination);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar o microfone para sessão ao vivo.',
      );
      stopLiveSession();
    }
  };

  const [ultimaReceita, setUltimaReceita] = useState<SfxRecipe | null>(null);
  const [receitas, setReceitas] = useState<SfxRecipe[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('voxframe_receitas') || '[]');
    } catch {
      return [];
    }
  });
  const gravarReceitas = (lista: SfxRecipe[]) => {
    try {
      localStorage.setItem('voxframe_receitas', JSON.stringify(lista));
      setReceitas(lista);
    } catch {
      setErrorMsg('Não foi possível salvar a receita neste navegador.');
    }
  };
  const usarReceita = async (recipe: SfxRecipe) => {
    try {
      const rendered = await renderSfxWav(recipe);
      const url = URL.createObjectURL(new Blob([rendered.wavArray], { type: 'audio/wav' }));
      setSfxList((prev) => [
        {
          id: `sfx_${Date.now()}`,
          title: recipe.title,
          durationSec: recipe.totalDurationSec,
          subtitle: `${recipe.totalDurationSec.toFixed(1)}s · receita salva`,
          engine: 'gemini-dsp',
          mimeType: 'audio/wav',
          base64Audio: rendered.base64Wav,
          url,
        },
        ...prev,
      ]);
    } catch {
      setErrorMsg('Não foi possível recriar este efeito.');
    }
  };

  const handleGenerateSfx = async (promptToUse?: string, durToUse?: number) => {
    const promptVal = (promptToUse ?? sfxPrompt).trim();
    if (!promptVal || isGeneratingSfx) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsGeneratingSfx(true);

    try {
      const res = await fetch('/api/audio/sfx-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: promptVal,
          durationSec: durToUse ?? sfxDuration,
          preferRealistic: preferRealisticSfx,
        }),
      });
      const data = (await res.json()) as
        | {
            engine: 'eachlabs';
            title: string;
            durationSec: number;
            audioBase64: string;
            mimeType: string;
          }
        | {
            engine: 'gemini-dsp';
            recipe: SfxRecipe;
            fallbackNote?: string;
          }
        | { engine?: undefined; error?: string };

      if (!res.ok || 'error' in data || !data.engine) {
        throw new Error(('error' in data && data.error) || 'Falha ao criar efeito sonoro.');
      }

      if (data.engine === 'eachlabs') {
        const binary = atob(data.audioBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([bytes], { type: data.mimeType || 'audio/wav' }));
        setSfxList((prev) => [
          {
            id: `sfx_${Date.now()}`,
            title: data.title,
            durationSec: data.durationSec,
            subtitle: `${data.durationSec.toFixed(1)}s · EachLabs Realista IA`,
            engine: 'eachlabs',
            mimeType: data.mimeType || 'audio/wav',
            base64Audio: data.audioBase64,
            url,
          },
          ...prev,
        ]);
        setSuccessMsg(`Efeito realista "${data.title}" gerado via EachLabs IA!`);
      } else if (data.engine === 'gemini-dsp') {
        setUltimaReceita(data.recipe);
        const rendered = await renderSfxWav(data.recipe);
        const url = URL.createObjectURL(new Blob([rendered.wavArray], { type: 'audio/wav' }));
        setSfxList((prev) => [
          {
            id: `sfx_${Date.now()}`,
            title: data.recipe.title,
            durationSec: data.recipe.totalDurationSec,
            subtitle: `${data.recipe.totalDurationSec.toFixed(1)}s · ${data.recipe.layers.length} camadas acústicas DSP`,
            engine: 'gemini-dsp',
            mimeType: 'audio/wav',
            base64Audio: rendered.base64Wav,
            url,
          },
          ...prev,
        ]);
        setSuccessMsg(
          data.fallbackNote ||
            `Efeito "${data.recipe.title}" sintetizado em alta qualidade.`,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao gerar efeito sonoro.');
    } finally {
      setIsGeneratingSfx(false);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Active Tool Header (switching happens exclusively in the vertical left sidebar) */}
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-semibold text-[var(--studio-ink)]">
          {toolMode === 'changer'
            ? 'Modificador de Voz'
            : toolMode === 'isolator'
              ? 'Isolador de Voz'
              : toolMode === 'sfx'
                ? 'Efeitos Sonoros'
                : 'Tradução ao Vivo'}
        </h1>
        <p className="text-sm text-zinc-600 mt-1">
          {toolMode === 'changer'
            ? 'Troque sua voz preservando emoção, pausas, ritmo e entonação originais.'
            : toolMode === 'isolator'
              ? 'Remova ruídos de fundo, vento, eco e música para isolar somente a fala limpa.'
              : toolMode === 'sfx'
                ? 'Crie efeitos sonoros ou envie um vídeo e descreva os sons para aplicar automaticamente na cena.'
                : 'Fale no microfone e receba tradução simultânea em tempo real.'}
        </p>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Mode 1: Voice Changer (Speech-to-Speech) */}
      {toolMode === 'changer' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section
            className="lg:col-span-6 min-w-0 border border-zinc-200/80 rounded-2xl p-6 space-y-5"
            style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[var(--studio-ink)]">
                1. Grave ou envie sua interpretação original
              </h2>
              <p className="text-xs text-zinc-600 mt-1">
                Sua emoção, pausas, ritmo e entonação serão preservados na nova voz escolhida.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleToggleMicChanger}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-white text-xs font-semibold transition-colors cursor-pointer ${
                  isRecording ? 'bg-red-600 hover:bg-red-500' : 'bg-violet-600 hover:bg-violet-500'
                }`}
              >
                {isRecording ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Parar ({recordingSec}s)
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5" />
                    Gravar Minha Fala
                  </>
                )}
              </button>

              <input
                ref={changerInputRef}
                type="file"
                accept="audio/*,video/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleStageChangerFile(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => changerInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-[var(--studio-ink)] text-xs font-semibold cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-blue-600" />
                Enviar Áudio ou Vídeo
              </button>
            </div>

            {changerFile && changerPreviewUrl && (
              <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2">
                <span className="block text-xs font-semibold text-[var(--studio-ink)] truncate">
                  Original: {changerFile.name}
                </span>
                <audio controls src={changerPreviewUrl} className="w-full h-9" />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-zinc-200">
              <label className="space-y-1.5 text-xs">
                <span className="font-semibold text-[var(--studio-ink)] block">Voz de Destino</span>
                <select
                  value={targetVoiceId}
                  onChange={(e) => setTargetVoiceId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200 text-[var(--studio-ink)] cursor-pointer"
                >
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.baseVoice})
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="font-semibold text-[var(--studio-ink)] block">Idioma de Saída</span>
                <select
                  value={changerLang}
                  onChange={(e) => setChangerLang(e.target.value as TargetLanguageCode)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200 text-[var(--studio-ink)] cursor-pointer"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer">
              <input
                type="checkbox"
                checked={preserveEmotion}
                onChange={(e) => setPreserveEmotion(e.target.checked)}
                className="w-4 h-4 accent-violet-600 rounded"
              />
              Preservar cadência, emoção e pausas exatas da gravação original
            </label>

            <button
              type="button"
              onClick={handleRunVoiceChanger}
              disabled={!changerFile || isTransforming}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {isTransforming ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Transformando interpretação vocal...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  Transformar Voz Agora
                </>
              )}
            </button>
          </section>

          <section
            className="lg:col-span-6 min-w-0 border border-zinc-200/80 rounded-2xl p-6 space-y-4"
            style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
          >
            <h2 className="font-display text-lg font-semibold text-[var(--studio-ink)]">
              2. Resultado Transformado
            </h2>

            {!changerResult ? (
              <div className="py-14 text-center rounded-xl bg-zinc-50 border border-dashed border-zinc-200 text-xs text-zinc-500 px-6">
                Envie ou grave um áudio ao lado, escolha a voz de destino e clique em{' '}
                <strong>Transformar Voz Agora</strong>.
              </div>
            ) : (
              <div className="space-y-4">
                <div
                  className="p-4 rounded-xl text-white flex items-center justify-between gap-4"
                  style={{ backgroundColor: 'var(--studio-gray, #3F4756)' }}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{changerResult.voice.name}</p>
                    <p className="text-xs text-zinc-200 truncate">
                      Interpretação: {changerResult.detectedEmotion}
                    </p>
                  </div>

                  <button
                    type="button"
                    aria-label={playingId === 'changer_res' ? 'Parar voz transformada' : 'Escutar voz transformada'}
                    title={playingId === 'changer_res' ? 'Parar' : 'Escutar'}
                    onClick={() =>
                      playBase64Audio('changer_res', changerResult.audioBase64, changerResult.voice)
                    }
                    className="w-9 h-9 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center cursor-pointer shrink-0"
                  >
                    {playingId === 'changer_res' ? (
                      <Square className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>
                </div>

                <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 text-xs text-zinc-700 leading-relaxed">
                  <strong className="block text-[var(--studio-ink)] mb-1">Texto capturado:</strong>
                  {changerResult.transcript}
                </div>

                <button
                  type="button"
                  onClick={async () => {
                    setErrorMsg(null);
                    try {
                      const wav = await renderCalibratedVoiceWav(
                        changerResult.audioBase64,
                        changerResult.voice,
                      );
                      downloadBlob(
                        new Blob([wav], { type: 'audio/wav' }),
                        safeDownloadFilename(
                          `voz_transformada_${changerResult.voice.baseVoice}`,
                          '.wav',
                          'voz_transformada',
                        ),
                      );
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'Falha ao baixar áudio transformado.');
                    }
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar Áudio Transformado (.wav)
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Mode 2: Voice Isolator */}
      {toolMode === 'isolator' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section
            className="lg:col-span-5 min-w-0 border border-zinc-200/80 rounded-2xl p-6 space-y-5"
            style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[var(--studio-ink)]">
                Isolador de Voz (Limpeza de Áudio)
              </h2>
              <p className="text-xs text-zinc-600 mt-1 leading-relaxed">
                Remove ruído de fundo, vento, música e eco para extrair uma voz limpa de estúdio
                pronta para clonagem.
              </p>
            </div>

            <input
              ref={isolatorInputRef}
              type="file"
              accept="audio/*,video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleRunVoiceIsolator(f);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => isolatorInputRef.current?.click()}
              disabled={isIsolating}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              {isIsolating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Isolando fala e removendo ruído...
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  Selecionar Áudio ou Vídeo com Ruído
                </>
              )}
            </button>

            {isolatorFile && isolatorOrigUrl && (
              <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2">
                <span className="text-xs font-semibold text-[var(--studio-ink)] block truncate">
                  Arquivo Original: {isolatorFile.name}
                </span>
                <audio controls src={isolatorOrigUrl} className="w-full h-9" />
              </div>
            )}
          </section>

          <section
            className="lg:col-span-7 min-w-0 border border-zinc-200/80 rounded-2xl p-6 space-y-4"
            style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
          >
            <h2 className="font-display text-lg font-semibold text-[var(--studio-ink)]">
              Faixas Vocais Isoladas
            </h2>

            {!isolatorResult && !isolatorFilteredUrl ? (
              <div className="py-14 text-center rounded-xl bg-zinc-50 border border-dashed border-zinc-200 text-xs text-zinc-500 px-6">
                Envie um áudio com música, vento ou ruído de sala ao lado para isolar a voz.
              </div>
            ) : (
              <div className="space-y-4">
                {isolatorFilteredUrl && (
                  <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--studio-ink)]">
                        Faixa Original Filtrada (Cortes de Ruído DSP)
                      </span>
                      <a
                        href={isolatorFilteredUrl}
                        download="voz_filtrada_dsp.wav"
                        className="text-xs font-semibold text-blue-600 hover:text-blue-500 shrink-0"
                      >
                        Baixar WAV
                      </a>
                    </div>
                    <audio controls src={isolatorFilteredUrl} className="w-full h-9" />
                  </div>
                )}

                {isolatorResult && (
                  <div
                    className="p-4 rounded-xl text-white space-y-3"
                    style={{ backgroundColor: 'var(--studio-gray, #3F4756)' }}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">Voz Limpa Reconstruída em Estúdio</p>
                        <p className="text-xs text-zinc-200 mt-0.5">{isolatorResult.noiseReport}</p>
                      </div>
                      <button
                        type="button"
                        aria-label={playingId === 'iso_res' ? 'Parar voz isolada' : 'Escutar voz isolada'}
                        title={playingId === 'iso_res' ? 'Parar' : 'Escutar'}
                        onClick={() =>
                          playBase64Audio(
                            'iso_res',
                            isolatorResult.reconstructedAudioBase64,
                            isolatorResult.isolatedProfile,
                          )
                        }
                        className="w-9 h-9 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center cursor-pointer shrink-0"
                      >
                        {playingId === 'iso_res' ? (
                          <Square className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        )}
                      </button>
                    </div>

                    <p className="text-xs text-zinc-100 bg-black/25 rounded-lg p-3">
                      "{isolatorResult.transcript}"
                    </p>

                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={async () => {
                          setErrorMsg(null);
                          try {
                            const wav = await renderCalibratedVoiceWav(
                              isolatorResult.reconstructedAudioBase64,
                              isolatorResult.isolatedProfile,
                            );
                            downloadBlob(new Blob([wav], { type: 'audio/wav' }), 'voz_isolada_ia.wav');
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : 'Falha ao baixar WAV isolado.');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-zinc-900 text-xs font-semibold cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Baixar WAV Limpo
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onAddVoice(isolatorResult.isolatedProfile);
                          setSuccessMsg(
                            `Voz "${isolatorResult.isolatedProfile.name}" salva na biblioteca!`,
                          );
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Salvar Voz Limpa para Clonar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Mode 3: Sound Effects (SFX) on Video & Standalone */}
      {toolMode === 'sfx' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section
            className="lg:col-span-5 min-w-0 border border-zinc-200/80 rounded-2xl p-6 space-y-5"
            style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-[var(--studio-ink)]">
                  Efeitos Sonoros no Vídeo
                </h2>
                <p className="text-xs text-zinc-600 mt-1">
                  Envie seu vídeo, descreva os sons que deseja — ou deixe em branco para a IA detectar onde colocar automaticamente.
                </p>
              </div>
              <input
                ref={sfxVideoInputRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleStageVideoInSfxTab(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => sfxVideoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                {activeSfxVideoUrl ? 'Trocar Vídeo' : 'Enviar Vídeo'}
              </button>
            </div>

            {activeSfxVideoUrl ? (
              <div className="space-y-3">
                <div className="relative rounded-xl overflow-hidden bg-zinc-950 aspect-video border border-zinc-200">
                  <video
                    ref={sfxVideoRef}
                    src={activeSfxVideoUrl}
                    playsInline
                    onLoadedMetadata={(e) => {
                      const d = e.currentTarget.duration;
                      if (Number.isFinite(d) && d > 0 && !durationSec) {
                        setLocalVideoDuration(d);
                      }
                    }}
                    onTimeUpdate={(e) => setSfxVideoCurrentTime(e.currentTarget.currentTime)}
                    onEnded={() => {
                      stopScheduledVideoSfx();
                      setSfxVideoPlaying(false);
                    }}
                    onClick={handleToggleSfxVideoPlay}
                    className="w-full h-full object-contain cursor-pointer"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleToggleSfxVideoPlay}
                      className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center cursor-pointer shrink-0"
                      aria-label={sfxVideoPlaying ? 'Pausar vídeo com SFX' : 'Reproduzir vídeo com SFX'}
                    >
                      {sfxVideoPlaying ? (
                        <Pause className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      )}
                    </button>
                    <span className="text-xs font-mono-tabular text-zinc-600">
                      {sfxVideoCurrentTime.toFixed(1)}s / {(activeSfxDuration || 0).toFixed(1)}s
                    </span>
                  </div>

                  <label className="flex items-center gap-2 text-[11px] font-medium text-zinc-600">
                    <span>Som vídeo</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={sfxOrigVolume}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setSfxOrigVolume(v);
                        if (sfxVideoRef.current) sfxVideoRef.current.volume = v;
                      }}
                      className="w-20 accent-zinc-900"
                    />
                  </label>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => sfxVideoInputRef.current?.click()}
                className="w-full py-8 px-4 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 hover:bg-zinc-100/80 text-center space-y-1.5 cursor-pointer transition-colors"
              >
                <Film className="w-6 h-6 text-zinc-400 mx-auto" />
                <p className="text-xs font-semibold text-zinc-800">
                  Clique para colocar um vídeo e adicionar efeitos sonoros
                </p>
                <p className="text-[11px] text-zinc-500">
                  Ou descreva abaixo apenas para criar um efeito avulso
                </p>
              </button>
            )}

            <div className="space-y-1.5">
              <label htmlFor="sfx-prompt" className="text-xs font-semibold text-[var(--studio-ink)] block">
                {activeSfxVideoUrl
                  ? 'Descreva o que deseja no vídeo (opcional — vazio = detecção automática)'
                  : 'Descrição do efeito sonoro'}
              </label>
              <textarea
                id="sfx-prompt"
                rows={3}
                value={sfxPrompt}
                onChange={(e) => setSfxPrompt(e.target.value)}
                placeholder={
                  activeSfxVideoUrl
                    ? 'Ex: Coloque um whoosh na abertura e impacto grave aos 4s — ou deixe vazio para detectar sozinho...'
                    : 'Ex: Vento sombrio noturno, transição whoosh suave, laser futurista, impacto grave...'
                }
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-[var(--studio-ink)] focus:border-violet-600 resize-none"
              />
            </div>

            {activeSfxVideoUrl && (
              <button
                type="button"
                onClick={handlePlanAndApplyVideoSfx}
                disabled={isPlanningVideoSfx}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
              >
                {isPlanningVideoSfx ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {sfxPlanStatus || 'Analisando vídeo e criando efeitos...'}
                  </>
                ) : (
                  <>
                    <Wand2 className="w-4 h-4" />
                    {sfxPrompt.trim()
                      ? 'Aplicar Efeitos Descritos no Vídeo'
                      : 'Detectar e Aplicar Efeitos Automaticamente'}
                  </>
                )}
              </button>
            )}

            <div className="pt-3 border-t border-zinc-200/80 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-700">Ou criar efeito sonoro avulso</span>
                <span className="font-mono-tabular font-semibold text-violet-700">
                  {sfxDuration.toFixed(1)}s
                </span>
              </div>

              <input
                type="range"
                min={1}
                max={10}
                step={0.5}
                value={sfxDuration}
                onChange={(e) => setSfxDuration(Number(e.target.value))}
                className="w-full accent-violet-600"
              />

              <div className="flex flex-wrap gap-1.5">
                {SFX_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setSfxPrompt(p.prompt);
                      setSfxDuration(p.dur);
                      handleGenerateSfx(p.prompt, p.dur);
                    }}
                    disabled={isGeneratingSfx}
                    className="px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-[var(--studio-ink)] text-[11px] font-medium cursor-pointer disabled:opacity-50"
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-2 text-xs">
                {ultimaReceita && (
                  <button
                    type="button"
                    onClick={() => gravarReceitas([ultimaReceita, ...receitas.filter((r) => r.title !== ultimaReceita.title)])}
                    className="px-2.5 py-1 rounded-lg bg-violet-600 text-white cursor-pointer"
                  >
                    Salvar receita “{ultimaReceita.title}”
                  </button>
                )}
                {receitas.map((r) => (
                  <span key={r.title} className="inline-flex rounded-lg bg-zinc-100 text-[var(--studio-ink)]">
                    <button type="button" onClick={() => usarReceita(r)} className="px-2.5 py-1 cursor-pointer">
                      {r.title}
                    </button>
                    <button
                      type="button"
                      aria-label={`Apagar ${r.title}`}
                      onClick={() => gravarReceitas(receitas.filter((x) => x.title !== r.title))}
                      className="px-2 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-zinc-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={preferRealisticSfx}
                  onChange={(e) => setPreferRealisticSfx(e.target.checked)}
                  className="w-3.5 h-3.5 accent-violet-600 rounded"
                />
                <span>
                  Efeitos realistas ({eachlabsAvailable ? 'ativo' : 'com síntese de estúdio'})
                </span>
              </label>

              <button
                type="button"
                onClick={() => handleGenerateSfx()}
                disabled={isGeneratingSfx || !sfxPrompt.trim()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
              >
                {isGeneratingSfx ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Gerando efeito avulso...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Gerar Efeito Avulso (.wav)
                  </>
                )}
              </button>
            </div>
          </section>

          <section
            className="lg:col-span-7 min-w-0 border border-zinc-200/80 rounded-2xl p-6 space-y-5"
            style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
          >
            {/* Video SFX Timeline Cues */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AudioWaveform className="w-4 h-4 text-violet-600" />
                  <h2 className="font-display text-base font-semibold text-[var(--studio-ink)]">
                    Efeitos Posicionados no Vídeo ({activeSfxCues.length})
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const nextStart = Number(Math.min(Math.max(0, activeSfxDuration - 1), sfxVideoCurrentTime || 0).toFixed(1));
                      const manualCue: VideoSfxCue = {
                        id: `vsfx_m_${Date.now()}`,
                        title: sfxPrompt.trim().slice(0, 32) || 'Novo Efeito',
                        prompt: sfxPrompt.trim() || 'Transição whoosh suave de estúdio',
                        reason: 'Adicionado manualmente',
                        startTime: nextStart,
                        durationSec: sfxDuration,
                        volume: 0.9,
                        status: 'idle',
                      };
                      setActiveSfxCues((prev) => [...prev, manualCue].sort((a, b) => a.startTime - b.startTime));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Adicionar
                  </button>

                  {activeSfxCues.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={handleExportVideoSfxMixWav}
                        disabled={isExportingVideoSfx}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Áudio (.wav)
                      </button>

                      {activeSfxVideoFile && (
                        <button
                          type="button"
                          onClick={handleExportVideoWithSfxMp4}
                          disabled={isExportingVideoSfx}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {isExportingVideoSfx ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          Baixar Vídeo (.mp4)
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {activeSfxCues.length === 0 ? (
                <div className="py-10 text-center rounded-xl bg-zinc-50 border border-dashed border-zinc-200 text-xs text-zinc-500 px-6">
                  {activeSfxVideoUrl
                    ? 'Clique em "Detectar e Aplicar Efeitos" ao lado para a IA escolher os momentos ideais no vídeo.'
                    : 'Envie um vídeo ao lado para posicionar efeitos sonoros automaticamente na linha do tempo.'}
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {activeSfxCues.map((cue) => (
                    <div
                      key={cue.id}
                      className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/90 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <button
                            type="button"
                            disabled={!cue.base64Audio}
                            onClick={() =>
                              cue.base64Audio && playBase64Audio(`vsfx_${cue.id}`, cue.base64Audio)
                            }
                            aria-label={playingId === `vsfx_${cue.id}` ? 'Parar efeito' : 'Escutar efeito'}
                            className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 disabled:opacity-35 text-white flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            {playingId === `vsfx_${cue.id}` ? (
                              <Square className="w-3 h-3 fill-current" />
                            ) : (
                              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <input
                              type="text"
                              value={cue.title}
                              onChange={(e) => {
                                const val = e.target.value;
                                setActiveSfxCues((prev) =>
                                  prev.map((c) => (c.id === cue.id ? { ...c, title: val } : c)),
                                );
                              }}
                              className="w-full text-xs font-semibold text-zinc-900 bg-transparent focus:outline-none truncate"
                            />
                            {cue.reason && (
                              <p className="text-[11px] text-zinc-500 truncate">{cue.reason}</p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <label className="inline-flex items-center gap-1 text-[11px] text-zinc-600 font-mono-tabular">
                            <span>Em</span>
                            <input
                              type="number"
                              min={0}
                              max={Math.max(60, activeSfxDuration)}
                              step={0.1}
                              value={cue.startTime}
                              onChange={(e) => {
                                const t = Math.max(0, Number(e.target.value) || 0);
                                setActiveSfxCues((prev) =>
                                  prev.map((c) => (c.id === cue.id ? { ...c, startTime: t } : c)),
                                );
                              }}
                              className="w-14 px-1.5 py-1 rounded-md bg-white border border-zinc-200 text-xs text-zinc-900"
                            />
                            <span>s</span>
                          </label>

                          <button
                            type="button"
                            onClick={() => handleRegenerateVideoCue(cue)}
                            disabled={isPlanningVideoSfx}
                            title="Recriar este efeito"
                            className="p-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setActiveSfxCues((prev) => prev.filter((c) => c.id !== cue.id))
                            }
                            title="Remover efeito"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <input
                          type="text"
                          value={cue.prompt}
                          onChange={(e) => {
                            const p = e.target.value;
                            setActiveSfxCues((prev) =>
                              prev.map((c) => (c.id === cue.id ? { ...c, prompt: p } : c)),
                            );
                          }}
                          placeholder="Descrição sonora..."
                          className="flex-1 px-2.5 py-1 rounded-lg bg-white border border-zinc-200 text-xs text-zinc-800"
                        />
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-600 shrink-0">
                          <span>Vol</span>
                          <input
                            type="range"
                            min={0.2}
                            max={1.5}
                            step={0.05}
                            value={cue.volume}
                            onChange={(e) => {
                              const vol = Number(e.target.value);
                              setActiveSfxCues((prev) =>
                                prev.map((c) => (c.id === cue.id ? { ...c, volume: vol } : c)),
                              );
                            }}
                            className="w-16 accent-zinc-900"
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Standalone SFX clips */}
            {sfxList.length > 0 && (
              <div className="pt-4 border-t border-zinc-200/80 space-y-2.5">
                <h3 className="text-xs font-semibold text-zinc-700 uppercase tracking-wide">
                  Efeitos Avulsos Gerados ({sfxList.length})
                </h3>
                {sfxList.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl bg-zinc-50 border border-zinc-200 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        aria-label={playingId === item.id ? 'Parar efeito' : 'Escutar efeito'}
                        onClick={() => playBase64Audio(item.id, item.base64Audio)}
                        className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center cursor-pointer shrink-0"
                      >
                        {playingId === item.id ? (
                          <Square className="w-3 h-3 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--studio-ink)] truncate">
                          {item.title}
                        </p>
                        <p className="text-[11px] text-zinc-500 font-mono-tabular">
                          {item.subtitle}
                        </p>
                      </div>
                    </div>

                    <a
                      href={item.url}
                      download={safeDownloadFilename(
                        item.title,
                        item.mimeType.includes('mpeg') ? '.mp3' : '.wav',
                        'efeito_sonoro',
                      )}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {item.mimeType.includes('mpeg') ? 'MP3' : 'WAV'}
                    </a>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Mode 4: Real-Time Gemini Live API (Speech Translation / Live Transcription / Voice Director) */}
      {toolMode === 'live' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section
            className="lg:col-span-5 min-w-0 border border-zinc-200/80 rounded-2xl p-6 space-y-5"
            style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[var(--studio-ink)]">
                Sessão em Tempo Real (Gemini Live API)
              </h2>
              <p className="text-xs text-zinc-600 mt-1">
                Fale no microfone com latência mínima para tradução simultânea voz-para-voz, transcrição ao vivo ou direção criativa.
              </p>
            </div>

            <div className="space-y-1.5 text-xs">
              <span className="font-semibold text-[var(--studio-ink)] block">Modo ao Vivo</span>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-zinc-100 rounded-xl">
                {(
                  [
                    { id: 'translate', label: 'Tradutor Voz' },
                    { id: 'transcribe', label: 'Transcrição' },
                    { id: 'assistant', label: 'Diretor IA' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    disabled={liveStatus !== 'idle'}
                    onClick={() => setLiveMode(m.id)}
                    className={`py-2 px-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                      liveMode === m.id
                        ? 'bg-zinc-900 text-white'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {liveMode === 'translate' && (
              <label className="space-y-1.5 text-xs block">
                <span className="font-semibold text-[var(--studio-ink)] block">
                  Idioma da Tradução Falada
                </span>
                <select
                  value={liveTargetLang}
                  disabled={liveStatus !== 'idle'}
                  onChange={(e) => setLiveTargetLang(e.target.value as TargetLanguageCode)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200 text-[var(--studio-ink)] cursor-pointer disabled:opacity-60"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {liveMode !== 'transcribe' && (
              <label className="space-y-1.5 text-xs block">
                <span className="font-semibold text-[var(--studio-ink)] block">Voz de Saída</span>
                <select
                  value={liveVoice}
                  disabled={liveStatus !== 'idle'}
                  onChange={(e) => setLiveVoice(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200 text-[var(--studio-ink)] cursor-pointer disabled:opacity-60"
                >
                  {liveMode === 'translate' && (
                    <option value="mirror">Espelhar o timbre da sua própria voz</option>
                  )}
                  <option value="Kore">Kore (Feminina clara)</option>
                  <option value="Zephyr">Zephyr (Feminina suave)</option>
                  <option value="Puck">Puck (Masculina ágil)</option>
                  <option value="Fenrir">Fenrir (Masculina expressiva)</option>
                  <option value="Charon">Charon (Barítono grave)</option>
                </select>
              </label>
            )}

            <button
              type="button"
              onClick={handleStartLiveSession}
              className={`w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-white text-sm font-semibold transition-colors cursor-pointer ${
                liveStatus === 'active'
                  ? 'bg-red-600 hover:bg-red-500'
                  : liveStatus === 'connecting'
                    ? 'bg-zinc-600'
                    : 'bg-zinc-900 hover:bg-zinc-800'
              }`}
            >
              {liveStatus === 'connecting' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Conectando áudio 16kHz / 24kHz...
                </>
              ) : liveStatus === 'active' ? (
                <>
                  <Square className="w-4 h-4 fill-current" />
                  Encerrar Sessão ao Vivo
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  Iniciar Microfone ao Vivo
                </>
              )}
            </button>
          </section>

          <section
            className="lg:col-span-7 min-w-0 border border-zinc-200/80 rounded-2xl p-6 space-y-4"
            style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AudioWaveform className="w-4 h-4 text-zinc-900 shrink-0" />
                <h2 className="font-display text-lg font-semibold text-[var(--studio-ink)] truncate">
                  Transcrição &amp; Tradução Simultânea
                </h2>
              </div>
              {liveTranscriptLog.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLiveTranscriptLog([])}
                  className="text-xs font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer shrink-0"
                >
                  Limpar histórico
                </button>
              )}
            </div>

            {liveTranscriptLog.length === 0 && !liveInterimText ? (
              <div className="py-16 text-center rounded-xl bg-zinc-50 border border-dashed border-zinc-200 text-xs text-zinc-500 px-6">
                Clique em <strong>Iniciar Microfone ao Vivo</strong> ao lado e fale naturalmente. As falas capturadas e respostas traduzidas aparecerão aqui em tempo real.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[380px] sm:max-h-[420px] overflow-y-auto pr-1" aria-live="polite">
                {liveTranscriptLog.map((entry) => (
                  <div
                    key={entry.id}
                    className={`p-3 rounded-xl text-xs leading-relaxed ${
                      entry.role === 'input'
                        ? 'bg-zinc-100 text-zinc-800 border border-zinc-200'
                        : 'bg-zinc-900 text-white'
                    }`}
                  >
                    <span className="block text-[10px] font-semibold uppercase tracking-wide opacity-70 mb-0.5">
                      {entry.role === 'input' ? 'Entrada (Você)' : 'Saída ao Vivo (IA)'}
                    </span>
                    {entry.text}
                  </div>
                ))}
                {liveInterimText && (
                  <div className="p-3 rounded-xl bg-zinc-50 border border-dashed border-zinc-300 text-xs text-zinc-600 italic">
                    {liveInterimText}...
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
