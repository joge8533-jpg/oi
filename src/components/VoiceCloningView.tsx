import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileAudio,
  FileJson,
  History,
  Loader2,
  MessageSquare,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wrench,
  Zap,
} from 'lucide-react';
import type {
  BaseVoiceName,
  GeneratedAudioClip,
  TargetLanguageCode,
  VoiceCloneProfile,
  VoiceCreationVibe,
} from '../types';
import { SUPPORTED_LANGUAGES } from '../types';
import {
  buildVoiceDspChain,
  decodeBase64Wav,
  extractAudioFromFile,
  playVoicePreview,
  renderCalibratedVoiceWav,
  safeDownloadFilename,
} from '../lib/audioEngine';

interface VoiceCloningViewProps {
  voices: VoiceCloneProfile[];
  onAddVoice: (voice: VoiceCloneProfile) => void;
  onUpdateVoice: (voice: VoiceCloneProfile) => void;
  onDeleteVoice: (id: string) => void;
  onAddGeneratedAudio?: (clip: GeneratedAudioClip) => void;
  generatedAudios?: GeneratedAudioClip[];
  onInsertClipIntoVideo?: (clip: GeneratedAudioClip) => void;
  hasVideo?: boolean;
  initialMode?: 'tts' | 'create' | 'clone';
  initialTtsSubMode?: 'single' | 'dialogue';
  onModeChange?: (mode: 'tts' | 'create' | 'clone', ttsSub?: 'single' | 'dialogue') => void;
}

const ORB_GRADIENTS = [
  'from-sky-400 via-blue-500 to-indigo-600',
  'from-violet-400 via-purple-500 to-fuchsia-600',
  'from-amber-400 via-orange-500 to-rose-500',
  'from-emerald-400 via-teal-500 to-cyan-600',
  'from-rose-400 via-pink-500 to-purple-600',
];

const BASE_VOICE_OPTIONS: Array<{
  value: BaseVoiceName;
  label: string;
  desc: string;
  previewStyle: string;
}> = [
  {
    value: 'Kore',
    label: 'Kore · Feminina Clara',
    desc: 'Expressiva, natural e equilibrada',
    previewStyle: 'Clear, balanced, harmonic female voice with natural warmth.',
  },
  {
    value: 'Zephyr',
    label: 'Zephyr · Feminina Suave',
    desc: 'Aveludada, leve e melódica',
    previewStyle: 'Smooth, airy, melodic female voice with gentle studio warmth.',
  },
  {
    value: 'Charon',
    label: 'Charon · Masculina Grave',
    desc: 'Barítono profundo e marcante',
    previewStyle: 'Deep, warm, authoritative baritone male voice.',
  },
  {
    value: 'Fenrir',
    label: 'Fenrir · Masculina Moderna',
    desc: 'Quente, dinâmica e envolvente',
    previewStyle: 'Warm, textured, charismatic modern male voice.',
  },
  {
    value: 'Puck',
    label: 'Puck · Jovem Dinâmica',
    desc: 'Ágil, brilhante e energética',
    previewStyle: 'Bright, agile, energetic youthful voice with viral rhythm.',
  },
];

const VIBE_OPTIONS: Array<{ value: VoiceCreationVibe; label: string; hint: string }> = [
  {
    value: 'viral-dinamico',
    label: 'Viral Dinâmico',
    hint: 'Ritmo magnético para Reels, TikTok e YouTube Shorts',
  },
  {
    value: 'natural-conversacional',
    label: 'Natural Conversacional',
    hint: 'Respiração orgânica e fala humana espontânea',
  },
  {
    value: 'harmonico-cinematografico',
    label: 'Harmônico Cinematográfico',
    hint: 'Timbre aveludado, grave quente e presença de estúdio',
  },
  {
    value: 'podcast-envolvente',
    label: 'Podcast Envolvente',
    hint: 'Proximidade calorosa e entonação cativante',
  },
];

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

export const VoiceCloningView: React.FC<VoiceCloningViewProps> = ({
  voices,
  onAddVoice,
  onUpdateVoice,
  onDeleteVoice,
  onAddGeneratedAudio,
  generatedAudios = [],
  onInsertClipIntoVideo,
  hasVideo,
  initialMode,
  initialTtsSubMode,
  onModeChange,
}) => {
  const [leftMode, setLeftMode] = useState<'tts' | 'create' | 'clone'>(initialMode ?? 'tts');
  const [ttsMode, setTtsMode] = useState<'single' | 'dialogue'>(initialTtsSubMode ?? 'single');

  // ElevenLabs right inspector tab ('settings' | 'history') + inline voice/model pickers
  const [inspectorTab, setInspectorTab] = useState<'settings' | 'history'>('settings');
  const [showVoicePicker, setShowVoicePicker] = useState(false);
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [voicePickerSearch, setVoicePickerSearch] = useState('');

  // Library Explorer state ('explore' | 'my' | 'default') + Create Voice toggle
  const [libraryTab, setLibraryTab] = useState<'explore' | 'my' | 'default'>('explore');
  const [librarySearch, setLibrarySearch] = useState('');
  const [showDesignForm, setShowDesignForm] = useState(false);
  const [showCalibrationDrawer, setShowCalibrationDrawer] = useState(false);

  useEffect(() => {
    if (initialMode) setLeftMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (initialTtsSubMode) setTtsMode(initialTtsSubMode);
  }, [initialTtsSubMode]);

  const switchLeftMode = (nextMode: 'tts' | 'create' | 'clone') => {
    setLeftMode(nextMode);
    onModeChange?.(nextMode, ttsMode);
  };

  const switchTtsSubMode = (nextSub: 'single' | 'dialogue') => {
    setTtsMode(nextSub);
    onModeChange?.('tts', nextSub);
  };

  const [ttsLang, setTtsLang] = useState<TargetLanguageCode>('pt-BR');
  const [ttsModelSpeed, setTtsModelSpeed] = useState<'studio' | 'flash'>('studio');
  const [ttsText, setTtsText] = useState(
    'Na antiga terra de Eldoria, onde os céus brilhavam e as florestas sussurravam segredos ao vento, vivia uma história pronta para ganhar voz.',
  );
  const [isGeneratingTts, setIsGeneratingTts] = useState(false);
  const [ttsClipResult, setTtsClipResult] = useState<GeneratedAudioClip | null>(null);
  const [localHistoryClips, setLocalHistoryClips] = useState<GeneratedAudioClip[]>([]);

  const [dialogueVoiceAId, setDialogueVoiceAId] = useState<string>(voices[0]?.id ?? '');
  const [dialogueVoiceBId, setDialogueVoiceBId] = useState<string>(
    voices[1]?.id ?? voices[0]?.id ?? '',
  );
  const [dialogueLines, setDialogueLines] = useState<
    Array<{ id: string; speaker: 'A' | 'B'; text: string }>
  >([
    {
      id: 'dl_1',
      speaker: 'A',
      text: 'Você já testou o novo estúdio de fala natural com controle de emoção?',
    },
    {
      id: 'dl_2',
      speaker: 'B',
      text: '<breath> Sim! A naturalidade das pausas e da entonação parece um ator real.',
    },
  ]);
  const [dialogueAudioBase64, setDialogueAudioBase64] = useState<string | null>(null);
  const [isPlayingGenerated, setIsPlayingGenerated] = useState<string | null>(null);
  const generatedAudioCtxRef = useRef<AudioContext | null>(null);
  const generatedSrcRef = useRef<AudioBufferSourceNode | null>(null);

  // Create Voice from Scratch state
  const [designName, setDesignName] = useState('');
  const [genderRegister, setGenderRegister] = useState<'feminino' | 'masculino' | 'neutro'>(
    'feminino',
  );
  const [preferredBaseVoice, setPreferredBaseVoice] = useState<BaseVoiceName | 'auto'>('auto');
  const [vibe, setVibe] = useState<VoiceCreationVibe>('viral-dinamico');
  const [designDescription, setDesignDescription] = useState('');
  const [isDesigning, setIsDesigning] = useState(false);

  // Clone by Sample state
  const [voiceName, setVoiceName] = useState('');
  const [stagedSampleFile, setStagedSampleFile] = useState<File | null>(null);
  const [stagedSampleUrl, setStagedSampleUrl] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [lastCreatedVoiceId, setLastCreatedVoiceId] = useState<string | null>(null);

  const [selectedVoiceId, setSelectedVoiceId] = useState<string | null>(
    voices[0]?.id ?? null,
  );
  const [testPhrase, setTestPhrase] = useState(
    'Você não vai acreditar no resultado quando ouvir essa voz totalmente natural, harmônica e pronta para seus vídeos.',
  );
  const [testLang, setTestLang] = useState<TargetLanguageCode>('pt-BR');
  const [isExportingSample, setIsExportingSample] = useState(false);

  const [loadingListenId, setLoadingListenId] = useState<string | null>(null);
  const [playingListenId, setPlayingListenId] = useState<string | null>(null);
  const activePreviewRef = useRef<{ stop: () => void } | null>(null);

  const [issueText, setIssueText] = useState('');
  const [isRefining, setIsRefining] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const importJsonRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const activeVoice = voices.find((v) => v.id === selectedVoiceId) ?? voices[0] ?? null;
  const activeVoiceIdx = Math.max(
    0,
    voices.findIndex((v) => v.id === activeVoice?.id),
  );

  const combinedHistory = useMemo(() => {
    const map = new Map<string, GeneratedAudioClip>();
    for (const c of generatedAudios) map.set(c.id, c);
    for (const c of localHistoryClips) if (!map.has(c.id)) map.set(c.id, c);
    return Array.from(map.values());
  }, [generatedAudios, localHistoryClips]);

  const filteredPickerVoices = useMemo(() => {
    const q = voicePickerSearch.trim().toLowerCase();
    if (!q) return voices;
    return voices.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.baseVoice.toLowerCase().includes(q) ||
        v.vocalSignature.toLowerCase().includes(q),
    );
  }, [voices, voicePickerSearch]);

  const filteredLibraryVoices = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    return voices.filter((v) => {
      if (libraryTab === 'my' && v.source === 'preset') return false;
      if (libraryTab === 'default' && v.source !== 'preset') return false;
      if (q) {
        const hay = `${v.name} ${v.baseVoice} ${v.vocalSignature}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [voices, libraryTab, librarySearch]);

  useEffect(() => {
    const validIds = new Set(voices.map((v) => v.id));
    if (voices[0] && (!selectedVoiceId || !validIds.has(selectedVoiceId))) {
      setSelectedVoiceId(voices[0].id);
    }
    if (voices[0] && (!dialogueVoiceAId || !validIds.has(dialogueVoiceAId))) {
      setDialogueVoiceAId(voices[0].id);
    }
    const fallbackB = voices[1] ?? voices[0];
    if (fallbackB && (!dialogueVoiceBId || !validIds.has(dialogueVoiceBId))) {
      setDialogueVoiceBId(fallbackB.id);
    }
  }, [voices, selectedVoiceId, dialogueVoiceAId, dialogueVoiceBId]);

  useEffect(() => {
    return () => {
      stopRecordingCleanup();
      activePreviewRef.current?.stop();
      try {
        generatedSrcRef.current?.stop();
      } catch {
        // Ignore
      }
      generatedAudioCtxRef.current?.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    return () => {
      if (stagedSampleUrl) URL.revokeObjectURL(stagedSampleUrl);
    };
  }, [stagedSampleUrl]);

  const stopGeneratedPlayback = () => {
    try {
      generatedSrcRef.current?.stop();
      generatedSrcRef.current?.disconnect();
    } catch {
      // Ignore
    }
    generatedSrcRef.current = null;
    setIsPlayingGenerated(null);
  };

  const playGeneratedBase64 = async (
    which: string,
    base64Wav: string,
    voice?:
      | Pick<
          VoiceCloneProfile,
          | 'speakingRate'
          | 'pitchAdjustmentSemitones'
          | 'warmthDb'
          | 'clarityDb'
          | 'speakerBoost'
          | 'stability'
          | 'similarity'
          | 'styleExaggeration'
        >
      | null,
  ) => {
    if (isPlayingGenerated === which) {
      stopGeneratedPlayback();
      return;
    }
    stopGeneratedPlayback();
    activePreviewRef.current?.stop();
    setPlayingListenId(null);

    try {
      if (!generatedAudioCtxRef.current || generatedAudioCtxRef.current.state === 'closed') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        generatedAudioCtxRef.current = new AudioCtx();
      }
      if (generatedAudioCtxRef.current.state === 'suspended') {
        await generatedAudioCtxRef.current.resume();
      }
      const ctx = generatedAudioCtxRef.current;
      const buf = await decodeBase64Wav(base64Wav, ctx);
      const src = ctx.createBufferSource();
      src.buffer = buf;

      if (voice) {
        src.playbackRate.value = 1.0;
        buildVoiceDspChain(ctx, voice, src, ctx.destination);
      } else {
        src.connect(ctx.destination);
      }

      src.onended = () => {
        setIsPlayingGenerated((curr) => (curr === which ? null : curr));
        generatedSrcRef.current = null;
      };
      generatedSrcRef.current = src;
      src.start(0);
      setIsPlayingGenerated(which);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao reproduzir áudio.');
    }
  };

  const handleGenerateTts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVoice || !ttsText.trim() || isGeneratingTts) return;
    if (ttsText.length > 5000) {
      setErrorMsg('O roteiro excede o limite de 5.000 caracteres. Reduza um pouco antes de gerar.');
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsGeneratingTts(true);

    try {
      const res = await fetch('/api/dubbing/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: ttsText.trim(),
          targetLanguage: ttsLang,
          voiceProfile: {
            baseVoice: activeVoice.baseVoice,
            stylePrompt: activeVoice.stylePrompt,
            speakingRate: activeVoice.speakingRate,
            pitchAdjustmentSemitones: activeVoice.pitchAdjustmentSemitones,
            warmthDb: activeVoice.warmthDb,
            clarityDb: activeVoice.clarityDb,
            stability: activeVoice.stability ?? 50,
            similarity: activeVoice.similarity ?? 85,
            styleExaggeration: activeVoice.styleExaggeration ?? 35,
            speakerBoost: activeVoice.speakerBoost ?? true,
          },
          emotionCue: 'lively, expressive, warm and captivating speech synthesis',
          modelSpeed: ttsModelSpeed,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao gerar fala.');

      const clip: GeneratedAudioClip = {
        id: `tts_${Date.now()}`,
        title: `Fala · ${activeVoice.name}`,
        script: ttsText.trim(),
        language: ttsLang,
        voiceId: activeVoice.id,
        voiceName: activeVoice.name,
        baseVoice: activeVoice.baseVoice,
        pitchAdjustmentSemitones: activeVoice.pitchAdjustmentSemitones,
        warmthDb: activeVoice.warmthDb,
        clarityDb: activeVoice.clarityDb,
        speakingRate: activeVoice.speakingRate,
        stability: activeVoice.stability ?? 50,
        similarity: activeVoice.similarity ?? 85,
        styleExaggeration: activeVoice.styleExaggeration ?? 35,
        speakerBoost: activeVoice.speakerBoost ?? true,
        audioBase64: data.audioBase64,
        emotionCue: 'lively and expressive speech',
        createdAt: new Date().toISOString(),
      };
      setTtsClipResult(clip);
      setLocalHistoryClips((prev) => [clip, ...prev]);
      onAddGeneratedAudio?.(clip);
      setSuccessMsg(`Fala gerada com "${activeVoice.name}".`);
      playGeneratedBase64('tts', clip.audioBase64, activeVoice);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha na síntese de fala.');
    } finally {
      setIsGeneratingTts(false);
    }
  };

  const handleGenerateDialogue = async (e: React.FormEvent) => {
    e.preventDefault();
    const voiceA = voices.find((v) => v.id === dialogueVoiceAId) ?? voices[0];
    const voiceB = voices.find((v) => v.id === dialogueVoiceBId) ?? voices[1] ?? voices[0];
    const validLines = dialogueLines.filter((l) => l.text.trim().length > 0);
    if (!voiceA || !voiceB || validLines.length === 0 || isGeneratingTts) return;

    setErrorMsg(null);
    setSuccessMsg(null);
    setIsGeneratingTts(true);

    try {
      const res = await fetch('/api/audio/dialogue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: validLines.map((l) => ({ speaker: l.speaker, text: l.text.trim() })),
          targetLanguage: ttsLang,
          voiceA,
          voiceB,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao gerar diálogo.');

      setDialogueAudioBase64(data.audioBase64);
      setSuccessMsg(`Diálogo gerado com "${voiceA.name}" e "${voiceB.name}".`);
      playGeneratedBase64('dialogue', data.audioBase64);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao gerar diálogo multi-locutor.');
    } finally {
      setIsGeneratingTts(false);
    }
  };

  const stopRecordingCleanup = () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    audioCtxRef.current?.close().catch(() => {});
    timerRef.current = null;
    rafRef.current = null;
    streamRef.current = null;
    audioCtxRef.current = null;
  };

  const handleQuickListen = async (
    listenKey: string,
    voice: Pick<
      VoiceCloneProfile,
      | 'baseVoice'
      | 'stylePrompt'
      | 'speakingRate'
      | 'pitchAdjustmentSemitones'
      | 'warmthDb'
      | 'clarityDb'
      | 'stability'
      | 'similarity'
      | 'styleExaggeration'
      | 'speakerBoost'
    >,
    customText?: string,
  ) => {
    if (playingListenId === listenKey) {
      activePreviewRef.current?.stop();
      activePreviewRef.current = null;
      setPlayingListenId(null);
      return;
    }

    stopGeneratedPlayback();
    activePreviewRef.current?.stop();
    activePreviewRef.current = null;
    setPlayingListenId(null);
    setLoadingListenId(listenKey);
    setErrorMsg(null);

    try {
      const handle = await playVoicePreview({
        voice,
        text: customText,
        targetLanguage: testLang,
        onEnded: () => {
          setPlayingListenId((curr) => (curr === listenKey ? null : curr));
          activePreviewRef.current = null;
        },
      });
      activePreviewRef.current = handle;
      setPlayingListenId(listenKey);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao reproduzir áudio da voz.');
    } finally {
      setLoadingListenId((curr) => (curr === listenKey ? null : curr));
    }
  };

  const handleDesignVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setLastCreatedVoiceId(null);
    setIsDesigning(true);

    try {
      const res = await fetch('/api/voices/design', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voiceName: designName.trim() || 'Voz Estúdio',
          genderRegister,
          vibe,
          description: designDescription.trim(),
          preferredBaseVoice,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao criar voz.');

      const created = data as VoiceCloneProfile;
      onAddVoice(created);
      setSelectedVoiceId(created.id);
      setLastCreatedVoiceId(created.id);
      setDesignName('');
      setDesignDescription('');
      setShowDesignForm(false);
      setSuccessMsg(`Voz "${created.name}" criada e pronta para escutar.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao criar voz.');
    } finally {
      setIsDesigning(false);
    }
  };

  const stageCloneFile = (file: File) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const url = URL.createObjectURL(file);
    setStagedSampleUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });
    setStagedSampleFile(file);
    if (!voiceName.trim()) {
      setVoiceName(file.name.replace(/\.[^/.]+$/, ''));
    }
  };

  const handleStartCloning = async () => {
    if (!stagedSampleFile) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setLastCreatedVoiceId(null);
    setIsAnalyzing(true);

    try {
      const extracted = await extractAudioFromFile(stagedSampleFile);
      if (!extracted.audioBase64 || !extracted.hasAudioSignal) {
        throw new Error(
          'Este vídeo ou arquivo não possui faixa de áudio ou fala audível para clonar a voz.',
        );
      }
      const res = await fetch('/api/voices/clone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: extracted.audioBase64,
          mimeType: extracted.mimeType,
          voiceName:
            voiceName.trim() || stagedSampleFile.name.replace(/\.[^/.]+$/, '') || 'Voz Clonada',
          measuredPitchHz: extracted.measuredPitchHz,
          durationSec: extracted.durationSec,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Erro ao analisar amostra de voz.');
      }

      const newProfile = data as VoiceCloneProfile;
      onAddVoice(newProfile);
      setSelectedVoiceId(newProfile.id);
      setLastCreatedVoiceId(newProfile.id);
      setVoiceName('');
      setStagedSampleFile(null);
      setStagedSampleUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setSuccessMsg(`Voz "${newProfile.name}" clonada com sucesso.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha na clonagem de voz.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleStartRecording = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        stopRecordingCleanup();
        setIsRecording(false);
        if (blob.size === 0) {
          setErrorMsg('Gravação vazia. Fale mais perto do microfone por alguns segundos e tente novamente.');
          return;
        }
        const sampleFile = new File([blob], `gravacao_${voices.length + 1}.webm`, {
          type: blob.type || 'audio/webm',
        });
        stageCloneFile(sampleFile);
      };

      recorder.start();
      setIsRecording(true);
      setRecordingSec(0);

      timerRef.current = window.setInterval(() => {
        setRecordingSec((prev) => prev + 1);
      }, 1000);

      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const renderMeter = () => {
        const canvas = canvasRef.current;
        if (canvas) {
          const g = canvas.getContext('2d');
          if (g) {
            analyser.getByteFrequencyData(freqData);
            g.clearRect(0, 0, canvas.width, canvas.height);
            const barWidth = canvas.width / freqData.length;
            for (let i = 0; i < freqData.length; i++) {
              const h = Math.max(3, (freqData[i] / 255) * canvas.height);
              g.fillStyle = i % 2 === 0 ? '#18181B' : '#6D28D9';
              g.fillRect(
                i * barWidth + 1,
                (canvas.height - h) / 2,
                Math.max(2, barWidth - 3),
                h,
              );
            }
          }
        }
        rafRef.current = requestAnimationFrame(renderMeter);
      };
      renderMeter();
    } catch {
      setErrorMsg('Permissão de microfone negada ou dispositivo de áudio indisponível.');
      stopRecordingCleanup();
      setIsRecording(false);
    }
  };

  const handleStopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleRefineVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVoice || !issueText.trim()) return;
    setIsRefining(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await fetch('/api/voices/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentProfile: activeVoice,
          issueDescription: issueText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao corrigir a voz.');

      const updated = data as VoiceCloneProfile;
      onUpdateVoice(updated);
      setLastCreatedVoiceId(updated.id);
      setIssueText('');
      setSuccessMsg(`Voz "${updated.name}" recalibrada.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao corrigir voz.');
    } finally {
      setIsRefining(false);
    }
  };

  const handleExportVoiceSampleWav = async () => {
    if (!activeVoice) return;
    setIsExportingSample(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const referenceMonologue =
        testPhrase.trim().length > 25
          ? testPhrase.trim()
          : 'Olá! Esta é a amostra oficial de referência desta voz, gravada com entonação natural, harmônica e clareza de estúdio.';

      const res = await fetch('/api/dubbing/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: referenceMonologue,
          targetLanguage: testLang,
          voiceProfile: activeVoice,
          emotionCue: 'natural, warm, harmonic and crystal clear reference',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao gerar amostra para exportação.');

      const wavArray = await renderCalibratedVoiceWav(data.audioBase64, activeVoice);
      downloadBlob(
        new Blob([wavArray], { type: 'audio/wav' }),
        safeDownloadFilename(`${activeVoice.name}_amostra`, '.wav', 'voz_clonada_amostra'),
      );
      setSuccessMsg(`Amostra WAV de "${activeVoice.name}" baixada.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao exportar amostra de voz.');
    } finally {
      setIsExportingSample(false);
    }
  };

  const handleExportVoiceJson = () => {
    if (!activeVoice) return;
    const json = JSON.stringify(activeVoice, null, 2);
    downloadBlob(
      new Blob([json], { type: 'application/json' }),
      safeDownloadFilename(activeVoice.name, '.voxvoice.json', 'voz_voxframe'),
    );
    setSuccessMsg(`Perfil portátil "${activeVoice.name}.voxvoice.json" exportado.`);
  };

  const handleImportVoiceJson = async (file: File) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as VoiceCloneProfile;
      if (!parsed.baseVoice || !parsed.stylePrompt) {
        throw new Error('Arquivo .voxvoice.json inválido.');
      }
      const imported: VoiceCloneProfile = {
        ...parsed,
        id: `imported_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: parsed.name || 'Voz Importada',
        createdAt: new Date().toISOString(),
      };
      onAddVoice(imported);
      setSelectedVoiceId(imported.id);
      setLastCreatedVoiceId(imported.id);
      setSuccessMsg(`Voz "${imported.name}" importada.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao importar arquivo de voz.');
    }
  };

  const resetActiveVoiceSettings = () => {
    if (!activeVoice) return;
    onUpdateVoice({
      ...activeVoice,
      speakingRate: 1.0,
      stability: 50,
      similarity: 85,
      styleExaggeration: 35,
      speakerBoost: true,
    });
  };

  const lastCreatedVoice = voices.find((v) => v.id === lastCreatedVoiceId) ?? null;

  // =========================================================================
  // VIEW 1: ELEVENLABS SPLIT TEXT-TO-SPEECH WORKSPACE
  // =========================================================================
  if (leftMode === 'tts') {
    const stabilityVal = activeVoice?.stability ?? 50;
    const similarityVal = activeVoice?.similarity ?? 85;
    const styleVal = activeVoice?.styleExaggeration ?? 35;

    return (
      <div
        className="h-full min-h-full flex flex-col lg:grid lg:grid-cols-12"
        style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
      >
        {/* Left Main Writing Canvas (~66%) */}
        <div className="lg:col-span-8 min-w-0 flex flex-col justify-between min-h-[480px] lg:min-h-[540px] border-b lg:border-b-0 border-zinc-200/80">
          {/* Top Editor Bar */}
          <div className="px-4 sm:px-8 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-100">
                <button
                  type="button"
                  onClick={() => switchTtsSubMode('single')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    ttsMode === 'single'
                      ? 'bg-white text-zinc-900 shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-900'
                  }`}
                >
                  Locutor Único
                </button>
                <button
                  type="button"
                  onClick={() => switchTtsSubMode('dialogue')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    ttsMode === 'dialogue'
                      ? 'bg-white text-zinc-900 shadow-sm'
                      : 'text-zinc-500 hover:text-zinc-900'
                  }`}
                >
                  Diálogo (2 Vozes)
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={ttsLang}
                aria-label="Idioma do roteiro"
                onChange={(e) => setTtsLang(e.target.value as TargetLanguageCode)}
                className="px-3 py-1.5 rounded-lg bg-zinc-50 border border-zinc-200 text-xs font-medium text-zinc-800 focus:border-zinc-400 cursor-pointer"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => switchLeftMode('create')}
                className="px-3 py-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 text-xs font-medium text-zinc-700 cursor-pointer whitespace-nowrap"
              >
                Explorar Vozes
              </button>
            </div>
          </div>

          {ttsMode === 'single' ? (
            <form
              onSubmit={handleGenerateTts}
              className="flex-1 flex flex-col justify-between px-4 sm:px-8 py-6 gap-5"
            >
              {/* Clean Open Canvas Textarea */}
              <textarea
                id="tts-script"
                aria-label="Roteiro para transformar em fala"
                maxLength={5000}
                value={ttsText}
                onChange={(e) => setTtsText(e.target.value)}
                placeholder="Comece a digitar ou cole qualquer texto para transformar em fala natural. Use <break time=&quot;2s&quot; /> para pausas ou adicione emoção..."
                className="flex-1 w-full min-h-[240px] sm:min-h-[260px] bg-transparent text-[15px] leading-relaxed text-zinc-900 placeholder:text-zinc-400 resize-none"
              />

              {/* Helpful Quick Starters & ElevenLabs Pause/Emotion Tags */}
              <div className="space-y-4">
                <div className="space-y-2">
                  <span className="text-[11px] font-medium text-zinc-400 block">
                    Comece com ou insira pausas e emoções
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setTtsText(
                          'Você não é pago pelo seu tempo. Você é pago pelo valor que entrega. <break time="1.5s" /> Lembre-se disso todos os dias.',
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-700 cursor-pointer"
                    >
                      Narrar história
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTtsText(
                          'Ela exclamou animada: "Que dia incrível para lançar algo novo!" <break time="1s" /> Enquanto ele respondeu com voz grave e calma.',
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-700 cursor-pointer"
                    >
                      Atuação com emoção
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTtsText((prev) => `${prev.trim()} <break time="2s" /> `)
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-xs font-mono-tabular text-zinc-700 cursor-pointer"
                    >
                      + Pausa 2s
                    </button>
                    <button
                      type="button"
                      onClick={() => setTtsText((prev) => `${prev.trim()} <breath> `)}
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-xs font-medium text-zinc-700 cursor-pointer"
                    >
                      + Respiração
                    </button>
                    <button
                      type="button"
                      onClick={() => setTtsText((prev) => `${prev.trim()} <laugh> `)}
                      className="px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-xs font-medium text-zinc-700 cursor-pointer"
                    >
                      + Risada
                    </button>
                  </div>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                    {errorMsg}
                  </div>
                )}

                {/* Bottom Action Footer */}
                <div className="pt-4 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-xs text-zinc-500 font-mono-tabular">
                    <span>{ttsText.length} / 5.000 caracteres</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-sans">
                      {ttsModelSpeed === 'studio' ? 'Estúdio v2' : 'Flash v2.5'}
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={isGeneratingTts || !ttsText.trim() || ttsText.length > 5000 || !activeVoice}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isGeneratingTts ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Gerando fala...
                      </>
                    ) : ttsClipResult ? (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" />
                        Regerar Fala
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Gerar Fala
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <form
              onSubmit={handleGenerateDialogue}
              className="flex-1 flex flex-col justify-between px-4 sm:px-8 py-6 gap-5"
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-zinc-700 block">Locutor A</span>
                    <select
                      value={dialogueVoiceAId}
                      onChange={(e) => setDialogueVoiceAId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200 text-zinc-900 cursor-pointer"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} ({v.baseVoice})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-zinc-700 block">Locutor B</span>
                    <select
                      value={dialogueVoiceBId}
                      onChange={(e) => setDialogueVoiceBId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200 text-zinc-900 cursor-pointer"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} ({v.baseVoice})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="space-y-2.5 max-h-[320px] overflow-y-auto pr-1">
                  {dialogueLines.map((line, idx) => (
                    <div
                      key={line.id}
                      className="p-3 rounded-xl bg-zinc-50 border border-zinc-200/80 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setDialogueLines((prev) =>
                                prev.map((item) =>
                                  item.id === line.id
                                    ? { ...item, speaker: item.speaker === 'A' ? 'B' : 'A' }
                                    : item,
                                ),
                              )
                            }
                            className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold text-white cursor-pointer ${
                              line.speaker === 'A' ? 'bg-zinc-900' : 'bg-violet-600'
                            }`}
                          >
                            Locutor {line.speaker}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDialogueLines((prev) =>
                                prev.map((item) =>
                                  item.id === line.id
                                    ? { ...item, text: `${item.text.trim()} <laugh>` }
                                    : item,
                                ),
                              )
                            }
                            className="px-2 py-0.5 rounded bg-white border border-zinc-200 text-[11px] text-zinc-600 cursor-pointer"
                          >
                            + Risada
                          </button>
                        </div>

                        {dialogueLines.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setDialogueLines((prev) => prev.filter((item) => item.id !== line.id))
                            }
                            className="text-[11px] text-zinc-400 hover:text-red-600 cursor-pointer"
                          >
                            Remover
                          </button>
                        )}
                      </div>

                      <textarea
                        rows={2}
                        aria-label={`Fala ${idx + 1} do Locutor ${line.speaker}`}
                        value={line.text}
                        placeholder={`Fala ${idx + 1}...`}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDialogueLines((prev) =>
                            prev.map((item) =>
                              item.id === line.id ? { ...item, text: val } : item,
                            ),
                          );
                        }}
                        className="w-full px-3 py-2 rounded-lg bg-white border border-zinc-200 text-sm text-zinc-900 focus:border-zinc-400 resize-none"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  {errorMsg}
                </div>
              )}

              <div className="pt-4 border-t border-zinc-100 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setDialogueLines((prev) => [
                      ...prev,
                      {
                        id: `dl_${Date.now()}`,
                        speaker: prev[prev.length - 1]?.speaker === 'A' ? 'B' : 'A',
                        text: '',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Adicionar Fala
                </button>

                <button
                  type="submit"
                  disabled={isGeneratingTts}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
                >
                  {isGeneratingTts ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Gerando Diálogo...
                    </>
                  ) : (
                    <>
                      <MessageSquare className="w-3.5 h-3.5" />
                      Gerar Diálogo
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* Pinned ElevenLabs Bottom Audio Player Bar */}
          {(ttsClipResult || dialogueAudioBase64) && (
            <div className="px-4 sm:px-8 py-3.5 border-t border-zinc-200/80 bg-[#FAFAFA] flex flex-wrap items-center justify-between gap-4">
              {ttsMode === 'single' && ttsClipResult ? (
                <>
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      aria-label={isPlayingGenerated === 'tts' ? 'Pausar fala gerada' : 'Reproduzir fala gerada'}
                      onClick={() =>
                        playGeneratedBase64('tts', ttsClipResult.audioBase64, activeVoice)
                      }
                      className="w-9 h-9 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {isPlayingGenerated === 'tts' ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>

                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-900 truncate">
                        {ttsClipResult.script}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        {ttsClipResult.voiceName} · Pronto para baixar ou usar na dublagem
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        setErrorMsg(null);
                        try {
                          const wav = await renderCalibratedVoiceWav(
                            ttsClipResult.audioBase64,
                            ttsClipResult,
                          );
                          downloadBlob(
                            new Blob([wav], { type: 'audio/wav' }),
                            safeDownloadFilename(`fala_${ttsClipResult.baseVoice}`, '.wav', 'fala_tts'),
                          );
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Falha ao exportar áudio WAV.');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      WAV
                    </button>

                    {onInsertClipIntoVideo && (
                      <button
                        type="button"
                        onClick={() => onInsertClipIntoVideo(ttsClipResult)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {hasVideo ? 'Inserir no Vídeo' : 'Abrir na Timeline'}
                      </button>
                    )}
                  </div>
                </>
              ) : dialogueAudioBase64 ? (
                <>
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      aria-label={isPlayingGenerated === 'dialogue' ? 'Pausar diálogo gerado' : 'Reproduzir diálogo gerado'}
                      onClick={() => playGeneratedBase64('dialogue', dialogueAudioBase64)}
                      className="w-9 h-9 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {isPlayingGenerated === 'dialogue' ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>
                    <div>
                      <p className="text-xs font-semibold text-zinc-900">
                        Diálogo Multi-Locutor Gerado
                      </p>
                      <p className="text-[11px] text-zinc-500">Áudio em alta definição pronto</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      setErrorMsg(null);
                      try {
                        const wav = await renderCalibratedVoiceWav(dialogueAudioBase64, {
                          pitchAdjustmentSemitones: 0,
                          warmthDb: 1,
                          clarityDb: 2,
                          speakingRate: 1,
                          speakerBoost: true,
                        });
                        downloadBlob(
                          new Blob([wav], { type: 'audio/wav' }),
                          'dialogo_estudio.wav',
                        );
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'Falha ao exportar diálogo WAV.');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Baixar .wav
                  </button>
                </>
              ) : null}
            </div>
          )}
        </div>

        {/* Right Sticky Inspector Panel (Settings | History) matching ElevenLabs */}
        <aside
          className="lg:col-span-4 min-w-0 lg:border-l border-zinc-200/80 flex flex-col"
          style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
        >
          {/* Inspector Tabs */}
          <div className="px-5 pt-4 border-b border-zinc-200/80 flex items-center gap-6">
            <button
              type="button"
              onClick={() => setInspectorTab('settings')}
              className={`pb-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                inspectorTab === 'settings'
                  ? 'border-zinc-900 text-zinc-900'
                  : 'border-transparent text-zinc-400 hover:text-zinc-700'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              Configurações
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab('history')}
              className={`pb-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                inspectorTab === 'history'
                  ? 'border-zinc-900 text-zinc-900'
                  : 'border-transparent text-zinc-400 hover:text-zinc-700'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Histórico ({combinedHistory.length})
            </button>
          </div>

          {inspectorTab === 'settings' && activeVoice ? (
            <div className="p-5 space-y-5 overflow-y-auto flex-1">
              {/* 1. Voice Card Selector */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-zinc-700 block">Voz</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowVoicePicker((v) => !v);
                    setShowModelPicker(false);
                  }}
                  aria-expanded={showVoicePicker}
                  className="w-full p-3 rounded-xl border border-zinc-200 hover:border-zinc-300 bg-white flex items-center justify-between gap-3 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-6 h-6 rounded-full bg-gradient-to-br ${
                        ORB_GRADIENTS[activeVoiceIdx % ORB_GRADIENTS.length]
                      } shrink-0`}
                    />
                    <span className="text-xs font-semibold text-zinc-900 truncate">
                      {activeVoice.name}
                    </span>
                    <span className="text-[11px] text-zinc-400 font-mono-tabular shrink-0">
                      {activeVoice.baseVoice}
                    </span>
                  </div>
                  <ChevronRight
                    className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${
                      showVoicePicker ? 'rotate-90' : ''
                    }`}
                  />
                </button>

                {showVoicePicker && (
                  <div className="p-2.5 rounded-xl border border-zinc-200 bg-zinc-50/70 space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        aria-label="Filtrar vozes"
                        value={voicePickerSearch}
                        onChange={(e) => setVoicePickerSearch(e.target.value)}
                        placeholder="Filtrar vozes..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white border border-zinc-200 text-xs text-zinc-900"
                      />
                    </div>
                    <div className="max-h-48 overflow-y-auto divide-y divide-zinc-100">
                      {filteredPickerVoices.map((v, idx) => {
                        const listenKey = `picker_${v.id}`;
                        const isBusy = loadingListenId === listenKey;
                        const isPlayingThis = playingListenId === listenKey;
                        return (
                          <div
                            key={v.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              setSelectedVoiceId(v.id);
                              setShowVoicePicker(false);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedVoiceId(v.id);
                                setShowVoicePicker(false);
                              }
                            }}
                            className={`py-2 px-2 rounded-lg flex items-center justify-between gap-2 cursor-pointer ${
                              v.id === activeVoice.id ? 'bg-white shadow-xs' : 'hover:bg-white/70'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-5 h-5 rounded-full bg-gradient-to-br ${
                                  ORB_GRADIENTS[idx % ORB_GRADIENTS.length]
                                } shrink-0`}
                              />
                              <span className="text-xs font-medium text-zinc-900 truncate">
                                {v.name}
                              </span>
                            </div>
                            <button
                              type="button"
                              aria-label={isPlayingThis ? `Parar prévia de ${v.name}` : `Escutar prévia de ${v.name}`}
                              title={isPlayingThis ? 'Parar' : 'Escutar voz'}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleQuickListen(listenKey, v);
                              }}
                              disabled={isBusy}
                              className="w-7 h-7 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : isPlayingThis ? (
                                <Square className="w-2.5 h-2.5 fill-current" />
                              ) : (
                                <Play className="w-3 h-3 fill-current ml-0.5" />
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* 2. Model Card Selector (with ElevenLabs rainbow bottom highlight bar) */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-zinc-700 block">Modelo</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowModelPicker((v) => !v);
                    setShowVoicePicker(false);
                  }}
                  className="w-full rounded-xl border border-zinc-200 hover:border-zinc-300 bg-white overflow-hidden text-left cursor-pointer transition-colors"
                >
                  <div className="p-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900">
                        {ttsModelSpeed === 'studio'
                          ? 'Estúdio Expressivo v2'
                          : 'Flash Rápido v2.5'}
                      </p>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        {ttsModelSpeed === 'studio'
                          ? 'Máxima emoção, pausas e naturalidade'
                          : 'Baixa latência para testes ágeis'}
                      </p>
                    </div>
                    <ChevronDown
                      className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${
                        showModelPicker ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                  <div className="h-[2.5px] w-full bg-gradient-to-r from-sky-400 via-violet-500 to-rose-400" />
                </button>

                {showModelPicker && (
                  <div className="grid grid-cols-1 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setTtsModelSpeed('studio');
                        setShowModelPicker(false);
                      }}
                      className={`p-3 rounded-xl border text-left cursor-pointer ${
                        ttsModelSpeed === 'studio'
                          ? 'border-zinc-900 bg-zinc-50'
                          : 'border-zinc-200 hover:border-zinc-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
                          <Sparkles className="w-3.5 h-3.5 text-violet-600" />
                          Estúdio Expressivo v2
                        </span>
                        <span className="text-[10px] font-medium text-zinc-500">Recomendado</span>
                      </div>
                      <p className="text-[11px] text-zinc-500 mt-1">
                        Ideal para vídeos, narrações e emoção realista em português.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setTtsModelSpeed('flash');
                        setShowModelPicker(false);
                      }}
                      className={`p-3 rounded-xl border text-left cursor-pointer ${
                        ttsModelSpeed === 'flash'
                          ? 'border-zinc-900 bg-zinc-50'
                          : 'border-zinc-200 hover:border-zinc-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
                          <Zap className="w-3.5 h-3.5 text-sky-600" />
                          Flash Rápido v2.5
                        </span>
                        <span className="text-[10px] font-medium text-zinc-500">Ultra rápido</span>
                      </div>
                      <p className="text-[11px] text-zinc-500 mt-1">
                        Menor latência para rascunhos e respostas rápidas.
                      </p>
                    </button>
                  </div>
                )}
              </div>

              {/* 3. Speed Slider */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-800">Velocidade</span>
                  <span className="font-mono-tabular text-zinc-600 font-medium">
                    {activeVoice.speakingRate.toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.75}
                  max={1.25}
                  step={0.05}
                  value={activeVoice.speakingRate}
                  onChange={(e) =>
                    onUpdateVoice({ ...activeVoice, speakingRate: Number(e.target.value) })
                  }
                  className="w-full accent-zinc-900 cursor-pointer"
                />
                <div className="flex justify-between text-[11px] text-zinc-400">
                  <span>Mais lento</span>
                  <span>Mais rápido</span>
                </div>
              </div>

              {/* 4. Stability Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-800">Estabilidade</span>
                  <span className="font-mono-tabular px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-900 font-semibold text-[11px]">
                    {stabilityVal}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={stabilityVal}
                  onChange={(e) =>
                    onUpdateVoice({ ...activeVoice, stability: Number(e.target.value) })
                  }
                  className="w-full accent-zinc-900 cursor-pointer"
                />
                <div className="flex justify-between text-[11px] text-zinc-400">
                  <span>Mais variável</span>
                  <span>Mais estável</span>
                </div>
                {stabilityVal < 30 && (
                  <p className="text-[11px] text-amber-700">
                    Abaixo de 30% gera entonação mais emocional e expressiva.
                  </p>
                )}
              </div>

              {/* 5. Similarity Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-800">Similaridade</span>
                  <span className="font-mono-tabular px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-900 font-semibold text-[11px]">
                    {similarityVal}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={similarityVal}
                  onChange={(e) =>
                    onUpdateVoice({ ...activeVoice, similarity: Number(e.target.value) })
                  }
                  className="w-full accent-zinc-900 cursor-pointer"
                />
                <div className="flex justify-between text-[11px] text-zinc-400">
                  <span>Baixa</span>
                  <span>Alta</span>
                </div>
              </div>

              {/* 6. Style Exaggeration Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-zinc-800">Exagero de Estilo</span>
                  <span className="font-mono-tabular px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-900 font-semibold text-[11px]">
                    {styleVal}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={styleVal}
                  onChange={(e) =>
                    onUpdateVoice({ ...activeVoice, styleExaggeration: Number(e.target.value) })
                  }
                  className="w-full accent-zinc-900 cursor-pointer"
                />
                <div className="flex justify-between text-[11px] text-zinc-400">
                  <span>Nenhum</span>
                  <span>Exagerado</span>
                </div>
              </div>

              {/* 7. Speaker Boost + Reset Values */}
              <div className="pt-3 border-t border-zinc-100 flex items-center justify-between">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeVoice.speakerBoost ?? true}
                    onChange={(e) =>
                      onUpdateVoice({ ...activeVoice, speakerBoost: e.target.checked })
                    }
                    className="w-4 h-4 accent-zinc-900 rounded"
                  />
                  Speaker Boost
                </label>

                <button
                  type="button"
                  onClick={resetActiveVoiceSettings}
                  className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Restaurar padrão
                </button>
              </div>
            </div>
          ) : (
            <div className="p-5 space-y-3 overflow-y-auto flex-1">
              {combinedHistory.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <History className="w-6 h-6 text-zinc-300 mx-auto" />
                  <p className="text-xs font-medium text-zinc-600">
                    Nenhum áudio gerado ainda
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Gere sua primeira fala ao lado para ouvir, baixar ou carregar no roteiro.
                  </p>
                </div>
              ) : (
                combinedHistory.map((clip) => (
                  <div
                    key={clip.id}
                    className="p-3 rounded-xl border border-zinc-200/80 bg-zinc-50/60 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-900 truncate">
                          {clip.voiceName}
                        </p>
                        <p className="text-[11px] text-zinc-600 line-clamp-2 mt-0.5">
                          {clip.script}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={
                          isPlayingGenerated === `hist_${clip.id}`
                            ? `Parar áudio de ${clip.voiceName}`
                            : `Escutar áudio de ${clip.voiceName}`
                        }
                        onClick={() =>
                          playGeneratedBase64(
                            `hist_${clip.id}`,
                            clip.audioBase64,
                            voices.find((v) => v.id === clip.voiceId) ?? clip,
                          )
                        }
                        className="w-7 h-7 rounded-full bg-zinc-900 text-white flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        {isPlayingGenerated === `hist_${clip.id}` ? (
                          <Square className="w-3 h-3 fill-current" />
                        ) : (
                          <Play className="w-3 h-3 fill-current ml-0.5" />
                        )}
                      </button>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setTtsText(clip.script);
                          setInspectorTab('settings');
                        }}
                        className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
                      >
                        Carregar texto
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            setErrorMsg(null);
                            try {
                              const wav = await renderCalibratedVoiceWav(clip.audioBase64, clip);
                              downloadBlob(
                                new Blob([wav], { type: 'audio/wav' }),
                                safeDownloadFilename(clip.voiceName, '.wav', 'audio_voz'),
                              );
                            } catch (err) {
                              setErrorMsg(err instanceof Error ? err.message : 'Falha ao exportar áudio WAV.');
                            }
                          }}
                          className="text-[11px] font-semibold text-zinc-700 hover:text-zinc-900 cursor-pointer"
                        >
                          WAV
                        </button>
                        {onInsertClipIntoVideo && (
                          <button
                            type="button"
                            onClick={() => onInsertClipIntoVideo(clip)}
                            className="text-[11px] font-semibold text-violet-700 hover:text-violet-900 cursor-pointer"
                          >
                            No Vídeo
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </aside>
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: ELEVENLABS VOICE LIBRARY & VOICE DESIGN ('create')
  // =========================================================================
  if (leftMode === 'create') {
    return (
      <div className="max-w-[1180px] mx-auto px-4 sm:px-8 py-8 space-y-6">
        {/* Top Library Header matching ElevenLabs Explore / My Voices / Default Voices */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200/80 pb-4">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setLibraryTab('explore')}
              className={`pb-2 -mb-4 text-sm font-semibold border-b-2 cursor-pointer transition-colors ${
                libraryTab === 'explore'
                  ? 'border-zinc-900 text-zinc-900'
                  : 'border-transparent text-zinc-500 hover:text-zinc-900'
              }`}
            >
              Explorar ({voices.length})
            </button>
            <button
              type="button"
              onClick={() => setLibraryTab('my')}
              className={`pb-2 -mb-4 text-sm font-semibold border-b-2 cursor-pointer transition-colors ${
                libraryTab === 'my'
                  ? 'border-zinc-900 text-zinc-900'
                  : 'border-transparent text-zinc-500 hover:text-zinc-900'
              }`}
            >
              Minhas Vozes
            </button>
            <button
              type="button"
              onClick={() => setLibraryTab('default')}
              className={`pb-2 -mb-4 text-sm font-semibold border-b-2 cursor-pointer transition-colors ${
                libraryTab === 'default'
                  ? 'border-zinc-900 text-zinc-900'
                  : 'border-transparent text-zinc-500 hover:text-zinc-900'
              }`}
            >
              Vozes Padrão
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importJsonRef}
              type="file"
              accept=".json,.voxvoice.json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImportVoiceJson(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => importJsonRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-700 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Importar Perfil
            </button>

            <button
              type="button"
              onClick={() => switchLeftMode('clone')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5" />
              Clonar Voz
            </button>

            <button
              type="button"
              onClick={() => setShowDesignForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Criar Nova Voz
            </button>
          </div>
        </div>

        {/* Search & Quick Filter Row */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Buscar vozes na biblioteca"
              value={librarySearch}
              onChange={(e) => setLibrarySearch(e.target.value)}
              placeholder="Buscar vozes na biblioteca por nome, timbre ou estilo..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowCalibrationDrawer((v) => !v)}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
              showCalibrationDrawer
                ? 'border-zinc-900 bg-zinc-900 text-white'
                : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Calibrar / Corrigir Voz Selecionada
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            {errorMsg}
          </div>
        )}

        {successMsg && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-medium">
              <Check className="w-4 h-4 text-emerald-600" />
              {successMsg}
            </span>
            {lastCreatedVoice && (
              <button
                type="button"
                aria-label={playingListenId === `banner_${lastCreatedVoice.id}` ? 'Parar prévia' : 'Escutar voz'}
                title={playingListenId === `banner_${lastCreatedVoice.id}` ? 'Parar' : 'Escutar'}
                onClick={() => handleQuickListen(`banner_${lastCreatedVoice.id}`, lastCreatedVoice)}
                className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                {loadingListenId === `banner_${lastCreatedVoice.id}` ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : playingListenId === `banner_${lastCreatedVoice.id}` ? (
                  <Square className="w-3 h-3 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>
            )}
          </div>
        )}

        {/* Expandable Design Voice Form */}
        {showDesignForm && (
          <form
            onSubmit={handleDesignVoice}
            className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-zinc-900">
                  Design de Voz por IA
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Escolha um timbre base, defina o registro e gere uma voz sob medida.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDesignForm(false)}
                className="text-xs text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                Fechar
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="space-y-4">
                <label className="block space-y-1.5 text-xs">
                  <span className="font-semibold text-zinc-700 block">Nome da voz</span>
                  <input
                    type="text"
                    value={designName}
                    onChange={(e) => setDesignName(e.target.value)}
                    placeholder="Ex: Narrador Reels Viral, Voz Suave Podcast..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-zinc-200 text-sm text-zinc-900 focus:border-zinc-400"
                  />
                </label>

                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-zinc-700">Registro vocal</span>
                  <div className="grid grid-cols-3 gap-2">
                    {(['feminino', 'masculino', 'neutro'] as const).map((reg) => (
                      <button
                        key={reg}
                        type="button"
                        onClick={() => setGenderRegister(reg)}
                        className={`py-2 px-3 rounded-lg text-xs font-medium border cursor-pointer capitalize ${
                          genderRegister === reg
                            ? 'bg-zinc-900 border-zinc-900 text-white'
                            : 'bg-white border-zinc-200 text-zinc-700'
                        }`}
                      >
                        {reg}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-xs font-semibold text-zinc-700">Estilo harmônico</span>
                  <div className="grid grid-cols-2 gap-2">
                    {VIBE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setVibe(opt.value)}
                        className={`p-2.5 rounded-xl border text-left cursor-pointer ${
                          vibe === opt.value
                            ? 'bg-white border-zinc-900 ring-1 ring-zinc-900'
                            : 'bg-white border-zinc-200 hover:border-zinc-300'
                        }`}
                      >
                        <span className="block text-xs font-semibold text-zinc-900">{opt.label}</span>
                        <span className="block text-[11px] text-zinc-500 mt-0.5 line-clamp-1">
                          {opt.hint}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-zinc-700">Voz base</span>
                    <button
                      type="button"
                      onClick={() => setPreferredBaseVoice('auto')}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                        preferredBaseVoice === 'auto'
                          ? 'bg-zinc-900 text-white'
                          : 'text-zinc-500 hover:text-zinc-900'
                      }`}
                    >
                      Automático
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {BASE_VOICE_OPTIONS.map((opt) => {
                      const isChosen = preferredBaseVoice === opt.value;
                      const listenKey = `base_${opt.value}`;
                      const isBusy = loadingListenId === listenKey;
                      const isPlayingThis = playingListenId === listenKey;
                      return (
                        <div
                          key={opt.value}
                          role="button"
                          tabIndex={0}
                          onClick={() => setPreferredBaseVoice(opt.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setPreferredBaseVoice(opt.value);
                            }
                          }}
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border cursor-pointer ${
                            isChosen
                              ? 'bg-white border-zinc-900 ring-1 ring-zinc-900'
                              : 'bg-white border-zinc-200 hover:border-zinc-300'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold text-zinc-900">
                              {opt.label}
                            </span>
                            <span className="block text-[11px] text-zinc-500 truncate">
                              {opt.desc}
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-label={isPlayingThis ? `Parar prévia de ${opt.label}` : `Escutar prévia de ${opt.label}`}
                            title={isPlayingThis ? 'Parar' : 'Escutar'}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleQuickListen(listenKey, {
                                baseVoice: opt.value,
                                stylePrompt: opt.previewStyle,
                                speakingRate: 1.0,
                                pitchAdjustmentSemitones: 0,
                                warmthDb: 2,
                                clarityDb: 2,
                              });
                            }}
                            disabled={isBusy}
                            className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : isPlayingThis ? (
                              <Square className="w-3 h-3 fill-current" />
                            ) : (
                              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <label className="block space-y-1.5 text-xs">
                  <span className="font-semibold text-zinc-700 block">
                    Detalhes extras (opcional)
                  </span>
                  <input
                    type="text"
                    value={designDescription}
                    onChange={(e) => setDesignDescription(e.target.value)}
                    placeholder="Ex: Jovem, sorriso na voz, grave envolvente..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-zinc-200 text-sm text-zinc-900"
                  />
                </label>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isDesigning}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {isDesigning ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Criando voz...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Criar Voz Agora
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* Voice List Rows matching ElevenLabs Voice Library table */}
        <div className="border border-zinc-200/80 rounded-2xl bg-white divide-y divide-zinc-100 overflow-hidden">
          {filteredLibraryVoices.length === 0 ? (
            <div className="py-12 text-center text-sm text-zinc-500">
              Nenhuma voz encontrada para esta busca.
            </div>
          ) : (
            filteredLibraryVoices.map((voice, idx) => {
              const isSelected = activeVoice?.id === voice.id;
              const listenKey = `lib_${voice.id}`;
              const isLoadingListen = loadingListenId === listenKey;
              const isPlayingListen = playingListenId === listenKey;
              const sourceLabel =
                voice.source === 'designed'
                  ? 'Criada'
                  : voice.source === 'video-auto'
                    ? 'Clonada do vídeo'
                    : voice.source === 'custom-sample'
                      ? 'Clonada'
                      : 'Padrão';

              return (
                <div
                  key={voice.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedVoiceId(voice.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedVoiceId(voice.id);
                    }
                  }}
                  className={`px-4 sm:px-5 py-4 flex flex-wrap items-center justify-between gap-4 cursor-pointer transition-colors ${
                    isSelected ? 'bg-zinc-50' : 'hover:bg-zinc-50/70'
                  }`}
                >
                  <div className="flex items-center gap-4 min-w-0 flex-1">
                    <div
                      className={`w-10 h-10 rounded-full bg-gradient-to-br ${
                        ORB_GRADIENTS[idx % ORB_GRADIENTS.length]
                      } shrink-0`}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-zinc-900 truncate">
                          {voice.name}
                        </span>
                        <span className="text-xs text-zinc-400 font-mono-tabular">
                          {sourceLabel} · {voice.baseVoice} · {Math.round(voice.estimatedPitchHz)} Hz
                        </span>
                      </div>
                      <p className="text-xs text-zinc-500 truncate mt-0.5">
                        {voice.vocalSignature}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      aria-label={isPlayingListen ? `Parar ${voice.name}` : `Escutar ${voice.name}`}
                      title={isPlayingListen ? 'Parar' : 'Escutar voz'}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleQuickListen(listenKey, voice);
                      }}
                      disabled={isLoadingListen}
                      className="w-9 h-9 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {isLoadingListen ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : isPlayingListen ? (
                        <Square className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedVoiceId(voice.id);
                        switchLeftMode('tts');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer"
                    >
                      <AudioLines className="w-3.5 h-3.5" />
                      Usar no TTS
                    </button>

                    <button
                      type="button"
                      aria-label={`Calibrar timbre de ${voice.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedVoiceId(voice.id);
                        setShowCalibrationDrawer(true);
                      }}
                      title="Calibrar timbre e EQ"
                      className="p-2 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-600 cursor-pointer"
                    >
                      <Sliders className="w-3.5 h-3.5" />
                    </button>

                    {voice.source !== 'preset' && (
                      <button
                        type="button"
                        aria-label={`Remover voz ${voice.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteVoice(voice.id);
                        }}
                        title="Remover voz"
                        className="p-2 rounded-lg text-zinc-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Calibration & Refinement Drawer */}
        {showCalibrationDrawer && activeVoice && (
          <div className="rounded-2xl border border-zinc-200 bg-white p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-zinc-800" />
                <h3 className="font-display text-base font-semibold text-zinc-900">
                  Calibração Avançada e Correção — {activeVoice.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCalibrationDrawer(false)}
                className="text-xs text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                Ocultar
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs text-zinc-700">
                  <span>Ajuste de Tom</span>
                  <span className="font-mono-tabular font-semibold">
                    {activeVoice.pitchAdjustmentSemitones > 0
                      ? `+${activeVoice.pitchAdjustmentSemitones}`
                      : activeVoice.pitchAdjustmentSemitones}{' '}
                    st
                  </span>
                </div>
                <input
                  type="range"
                  min={-5}
                  max={5}
                  step={0.5}
                  value={activeVoice.pitchAdjustmentSemitones}
                  onChange={(e) =>
                    onUpdateVoice({
                      ...activeVoice,
                      pitchAdjustmentSemitones: Number(e.target.value),
                    })
                  }
                  className="w-full accent-zinc-900"
                />
              </label>

              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs text-zinc-700">
                  <span>Velocidade</span>
                  <span className="font-mono-tabular font-semibold">
                    {activeVoice.speakingRate.toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.85}
                  max={1.2}
                  step={0.05}
                  value={activeVoice.speakingRate}
                  onChange={(e) =>
                    onUpdateVoice({
                      ...activeVoice,
                      speakingRate: Number(e.target.value),
                    })
                  }
                  className="w-full accent-zinc-900"
                />
              </label>

              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs text-zinc-700">
                  <span>Calor (EQ)</span>
                  <span className="font-mono-tabular font-semibold">
                    {activeVoice.warmthDb > 0 ? `+${activeVoice.warmthDb}` : activeVoice.warmthDb} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-6}
                  max={8}
                  step={1}
                  value={activeVoice.warmthDb}
                  onChange={(e) =>
                    onUpdateVoice({ ...activeVoice, warmthDb: Number(e.target.value) })
                  }
                  className="w-full accent-zinc-900"
                />
              </label>

              <label className="block space-y-1.5">
                <div className="flex justify-between text-xs text-zinc-700">
                  <span>Clareza (EQ)</span>
                  <span className="font-mono-tabular font-semibold">
                    {activeVoice.clarityDb > 0 ? `+${activeVoice.clarityDb}` : activeVoice.clarityDb} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-6}
                  max={8}
                  step={1}
                  value={activeVoice.clarityDb}
                  onChange={(e) =>
                    onUpdateVoice({ ...activeVoice, clarityDb: Number(e.target.value) })
                  }
                  className="w-full accent-zinc-900"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-4 border-t border-zinc-100">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-700">
                    Testar ou Exportar Amostra
                  </span>
                  <select
                    aria-label="Idioma da amostra de teste"
                    value={testLang}
                    onChange={(e) => setTestLang(e.target.value as TargetLanguageCode)}
                    className="px-2.5 py-1 rounded-lg bg-zinc-50 border border-zinc-200 text-xs text-zinc-900"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  rows={2}
                  aria-label="Frase de teste da voz"
                  value={testPhrase}
                  onChange={(e) => setTestPhrase(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-xs text-zinc-900 resize-none"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-label={playingListenId === `panel_${activeVoice.id}` ? 'Parar frase de teste' : 'Escutar frase de teste'}
                    title={playingListenId === `panel_${activeVoice.id}` ? 'Parar' : 'Escutar'}
                    onClick={() => handleQuickListen(`panel_${activeVoice.id}`, activeVoice, testPhrase)}
                    disabled={loadingListenId === `panel_${activeVoice.id}`}
                    className="w-9 h-9 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {loadingListenId === `panel_${activeVoice.id}` ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : playingListenId === `panel_${activeVoice.id}` ? (
                      <Square className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportVoiceSampleWav}
                    disabled={isExportingSample}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                  >
                    <FileAudio className="w-3.5 h-3.5" />
                    {isExportingSample ? 'Exportando...' : 'Amostra WAV'}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportVoiceJson}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer"
                  >
                    <FileJson className="w-3.5 h-3.5" />
                    Perfil JSON
                  </button>
                </div>
              </div>

              <form onSubmit={handleRefineVoice} className="space-y-2.5">
                <div className="flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5 text-zinc-700" />
                  <span className="text-xs font-semibold text-zinc-700">
                    Corrigir Voz por Descrição
                  </span>
                </div>
                <textarea
                  rows={2}
                  value={issueText}
                  onChange={(e) => setIssueText(e.target.value)}
                  placeholder="Ex: Ficou rápida demais, quero mais grave e natural..."
                  className="w-full px-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-xs text-zinc-900 resize-none"
                />
                <button
                  type="submit"
                  disabled={isRefining || !issueText.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {isRefining ? 'Recalibrando...' : 'Corrigir Voz'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VIEW 3: INSTANT VOICE CLONING ('clone')
  // =========================================================================
  return (
    <div className="max-w-[1180px] mx-auto px-4 sm:px-8 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      <section
        className="lg:col-span-5 min-w-0 border border-zinc-200/80 rounded-2xl p-6 space-y-5"
        style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold text-zinc-900">
              Clonagem Instantânea de Voz
            </h1>
            <p className="text-xs text-zinc-500 mt-0.5">
              Grave pelo microfone ou envie um áudio/vídeo para clonar o timbre.
            </p>
          </div>
          <button
            type="button"
            onClick={() => switchLeftMode('create')}
            className="text-xs font-semibold text-zinc-600 hover:text-zinc-900 cursor-pointer shrink-0"
          >
            Biblioteca →
          </button>
        </div>

        <label className="block space-y-1.5 text-xs">
          <span className="font-semibold text-zinc-700 block">Nome da voz clonada</span>
          <input
            type="text"
            value={voiceName}
            onChange={(e) => setVoiceName(e.target.value)}
            placeholder="Ex: Minha Voz Studio, Narrador Canal..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-zinc-900 focus:border-zinc-400"
          />
        </label>

        <div className="p-4 rounded-xl bg-zinc-900 text-white space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium">Gravar pelo Microfone</span>
            <span className="font-mono-tabular text-xs text-zinc-300">
              {String(Math.floor(recordingSec / 60)).padStart(2, '0')}:
              {String(recordingSec % 60).padStart(2, '0')}
            </span>
          </div>

          <canvas
            ref={canvasRef}
            width={360}
            height={44}
            className="w-full h-11 rounded-lg bg-zinc-800 border border-white/10"
          />

          {!isRecording ? (
            <button
              type="button"
              onClick={handleStartRecording}
              disabled={isAnalyzing}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white text-zinc-900 hover:bg-zinc-100 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Mic className="w-3.5 h-3.5" />
              Gravar Amostra
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStopRecording}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Parar Gravação
            </button>
          )}
        </div>

        <div className="pt-2 border-t border-zinc-100 space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) stageCloneFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isRecording || isAnalyzing}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-900 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-4 h-4" />
            Selecionar Áudio ou Vídeo
          </button>

          {stagedSampleFile && (
            <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-900 truncate">
                  {stagedSampleFile.name}
                </span>
                <span className="text-zinc-500 shrink-0">Pronta</span>
              </div>
              {stagedSampleUrl && <audio controls src={stagedSampleUrl} className="w-full h-8" />}
              <button
                type="button"
                onClick={handleStartCloning}
                disabled={isAnalyzing}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Analisando timbre...
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Iniciar Clonagem
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
            {errorMsg}
          </div>
        )}

        {successMsg && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between gap-2">
            <span>{successMsg}</span>
            {lastCreatedVoice && (
              <button
                type="button"
                aria-label={playingListenId === `banner_${lastCreatedVoice.id}` ? 'Parar voz clonada' : 'Escutar voz clonada'}
                title={playingListenId === `banner_${lastCreatedVoice.id}` ? 'Parar' : 'Escutar'}
                onClick={() => handleQuickListen(`banner_${lastCreatedVoice.id}`, lastCreatedVoice)}
                className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                {loadingListenId === `banner_${lastCreatedVoice.id}` ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : playingListenId === `banner_${lastCreatedVoice.id}` ? (
                  <Square className="w-3 h-3 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>
            )}
          </div>
        )}
      </section>

      <section
        className="lg:col-span-7 min-w-0 border border-zinc-200/80 rounded-2xl p-6 space-y-4"
        style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-900">
              Vozes Clonadas e Salvas ({voices.length})
            </h2>
            <p className="text-xs text-zinc-500">
              Escute qualquer voz ou clique em Usar no TTS
            </p>
          </div>
          <button
            type="button"
            onClick={() => switchLeftMode('tts')}
            className="text-xs font-semibold text-zinc-700 hover:text-zinc-900 cursor-pointer"
          >
            Ir para Texto em Fala →
          </button>
        </div>

        <div className="divide-y divide-zinc-100">
          {voices.map((voice, idx) => {
            const listenKey = `clone_lib_${voice.id}`;
            const isLoadingListen = loadingListenId === listenKey;
            const isPlayingListen = playingListenId === listenKey;
            return (
              <div key={voice.id} className="py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-full bg-gradient-to-br ${
                      ORB_GRADIENTS[idx % ORB_GRADIENTS.length]
                    } shrink-0`}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-zinc-900 truncate">{voice.name}</p>
                    <p className="text-[11px] text-zinc-500 truncate">{voice.vocalSignature}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    aria-label={isPlayingListen ? `Parar ${voice.name}` : `Escutar ${voice.name}`}
                    title={isPlayingListen ? 'Parar' : 'Escutar'}
                    onClick={() => handleQuickListen(listenKey, voice)}
                    disabled={isLoadingListen}
                    className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {isLoadingListen ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : isPlayingListen ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedVoiceId(voice.id);
                      switchLeftMode('tts');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-zinc-900 text-white text-xs font-semibold cursor-pointer"
                  >
                    Usar
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
