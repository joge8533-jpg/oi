import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Sparkles,
  Loader2,
  RefreshCw,
  Mic,
  Captions,
  CheckCircle2,
  AlertCircle,
  Square,
  Plus,
  ArrowLeft,
  ShieldCheck,
  Undo2,
  Redo2,
  BookOpen,
  ClipboardPaste,
  Search,
  Scissors,
  Combine,
  Trash2,
  CheckSquare,
} from 'lucide-react';
import { TopBar } from './components/TopBar';
import { StudioSidebar } from './components/StudioSidebar';
import { formatTimecode } from './components/TimelineTrack';
import { DubTimelinePro } from './components/dubbing/DubTimelinePro';
import { CastingBoard } from './components/dubbing/CastingBoard';
import { SegmentFindBar } from './components/dubbing/SegmentFindBar';
import { PasteTranslationModal } from './components/dubbing/PasteTranslationModal';
import { GlossaryModal } from './components/dubbing/GlossaryModal';
import { CheckpointBanner } from './components/dubbing/CheckpointBanner';
import { VoiceCloningView } from './components/VoiceCloningView';
import { ExportView } from './components/ExportView';
import { StudioAssistantPanel } from './components/StudioAssistantPanel';
import { AudioEffectsView, type EffectsToolMode } from './components/AudioEffectsView';
import { StudioLandingHub } from './components/StudioLandingHub';
import { DubbingLobbyView } from './components/DubbingLobbyView';
import { MusicStudioView } from './components/MusicStudioView';
import { VisualAvatarView } from './components/VisualAvatarView';
import { ProjectsView } from './components/ProjectsView';
import { PersistentAiBar } from './components/PersistentAiBar';
import type { ClientAssistantAttachment } from './lib/assistantFiles';
import { getStudioRequestHeaders, usePerformancePrefs } from './lib/performancePrefs';
import { useTema } from './lib/tema';
import {
  computeSegmentFitDiagnostics,
  detectAudioOnsets,
  mergeDubSegments,
  splitSegmentAtMidpoint,
  UndoRedoHistory,
  type PasteMappingRow,
} from './lib/dubbingUtils';
import {
  DEFAULT_APP_CUSTOMIZATION,
  NIGHT_APP_CUSTOMIZATION,
  SUPPORTED_LANGUAGES,
  type AnalyzeVideoResponse,
  type AppCustomization,
  type AssistantChatTurn,
  type AssistantResponsePayload,
  type BackgroundMusicTrack,
  type DetectedSpeaker,
  type DubSegment,
  type DubbingAuditReport,
  type DubbingHistoryItem,
  type GeneratedAudioClip,
  type GlossaryEntry,
  type SavedStudioProject,
  type TargetLanguageCode,
  type TimingFitStrategy,
  type VideoSfxCue,
  type VisualArtRecipe,
  type VoiceCloneProfile,
  type WorkspaceTab,
} from './types';
import {
  buildVoiceDspChain,
  captureVideoCoverDataUrl,
  captureVideoCoverFromFile,
  decodeAudioBufferRaw,
  decodeBase64Wav,
  extractAudioAnalysisChunks,
  extractAudioFromFile,
  extractQuickVisualProbeSheet,
  extractVideoStoryboardSheets,
  inspectAndNormalizeSegmentAudio,
  playVoicePreview,
  prepareSegmentPlayback,
  renderMusicWav,
  renderSfxWav,
  setBoundedLruCache,
  type ExtractedAudioResult,
} from './lib/audioEngine';
import {
  deleteSavedClip,
  deleteStudioProject,
  loadProjectVideoFile,
  loadSavedClips,
  loadSavedProjects,
  saveAudioClip,
  saveStudioProject,
} from './lib/projectsStore';
import { generateDemoPresentationVideo } from './lib/demoVideo';

const VOICES_STORAGE_KEY = 'voxframe_cloned_voices_v1';
const CUSTOMIZATION_STORAGE_KEY = 'voxframe_ui_customization_v2';
const DUBBING_HISTORY_STORAGE_KEY = 'voxframe_dubbing_history_v1';

const ACTING_CUES: Array<{ label: string; tag: string }> = [
  { label: 'Riso', tag: '<laugh>' },
  { label: 'Risadinha', tag: '<chuckle>' },
  { label: 'Suspiro', tag: '<sigh>' },
  { label: 'Espanto', tag: '<gasp>' },
  { label: 'Pausa', tag: '<breath>' },
];

function loadSavedDubbingHistory(): DubbingHistoryItem[] {
  try {
    const raw = localStorage.getItem(DUBBING_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DubbingHistoryItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadSavedCustomization(): AppCustomization {
  try {
    const raw = localStorage.getItem(CUSTOMIZATION_STORAGE_KEY);
    if (!raw) return DEFAULT_APP_CUSTOMIZATION;
    return { ...DEFAULT_APP_CUSTOMIZATION, ...(JSON.parse(raw) as Partial<AppCustomization>) };
  } catch {
    return DEFAULT_APP_CUSTOMIZATION;
  }
}

const DEFAULT_VOICES: VoiceCloneProfile[] = [
  {
    id: 'preset_charon',
    name: 'Estúdio Grave Harmônico',
    source: 'preset',
    baseVoice: 'Charon',
    estimatedPitchHz: 114,
    pitchAdjustmentSemitones: 0,
    warmthDb: 2,
    clarityDb: 2.5,
    speakingRate: 1.0,
    stability: 50,
    similarity: 85,
    styleExaggeration: 35,
    speakerBoost: true,
    vocalSignature: 'Barítono profundo, vivo e envolvente para narração e dublagem.',
    stylePrompt:
      'Deep, vibrant, warm harmonic male studio actor with natural breathing, expressive pitch contour, and magnetic viral pacing.',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'preset_kore',
    name: 'Estúdio Clara Natural',
    source: 'preset',
    baseVoice: 'Kore',
    estimatedPitchHz: 205,
    pitchAdjustmentSemitones: 0,
    warmthDb: 2,
    clarityDb: 2.5,
    speakingRate: 1.02,
    stability: 50,
    similarity: 85,
    styleExaggeration: 35,
    speakerBoost: true,
    vocalSignature: 'Timbre feminino vivo, limpo e expressivo com ritmo cativante.',
    stylePrompt:
      'Vibrant, clear, expressive female voice actor with warm natural smile, lively melodic inflection, and captivating conversational cadence.',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

function prettifyVoiceName(rawName: string): string {
  const cleaned = rawName.trim();
  if (/^(voice_preview_|preview_|clone_sample_)/i.test(cleaned) || (!cleaned.includes(' ') && cleaned.includes('_'))) {
    const stripped = cleaned
      .replace(/^(voice_preview_|preview_|clone_sample_)/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!stripped) return 'Voz Personalizada';
    return stripped
      .split(' ')
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
      .join(' ');
  }
  return cleaned;
}

function loadSavedVoices(): VoiceCloneProfile[] {
  try {
    const raw = localStorage.getItem(VOICES_STORAGE_KEY);
    if (!raw) return DEFAULT_VOICES;
    const parsed = JSON.parse(raw) as VoiceCloneProfile[];
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_VOICES;
    return parsed.map((v) => ({ ...v, name: prettifyVoiceName(v.name) }));
  } catch {
    return DEFAULT_VOICES;
  }
}

interface NavSnapshot {
  tab: WorkspaceTab;
  voiceMode: 'tts' | 'create' | 'clone';
  voiceTtsSub: 'single' | 'dialogue';
  effectsTool: EffectsToolMode;
  visualMode: 'image' | 'avatar';
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Atividade interrompida', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Atividade interrompida', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export default function App() {
  const { lowCpuMode } = usePerformancePrefs();
  const lowCpuModeRef = useRef(lowCpuMode);
  lowCpuModeRef.current = lowCpuMode;

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('home');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [voiceInitialMode, setVoiceInitialMode] = useState<'tts' | 'create' | 'clone'>('tts');
  const [voiceInitialTtsSub, setVoiceInitialTtsSub] = useState<'single' | 'dialogue'>('single');
  const [effectsInitialTool, setEffectsInitialTool] = useState<EffectsToolMode>('changer');
  const [visualInitialMode, setVisualInitialMode] = useState<'image' | 'avatar'>('image');
  const [navHistory, setNavHistory] = useState<NavSnapshot[]>([]);
  const navHistoryRef = useRef<NavSnapshot[]>([]);
  navHistoryRef.current = navHistory;
  const tema = useTema();
  const [targetLanguage, setTargetLanguage] = useState<TargetLanguageCode>('pt-BR');
  const [speakerSimilarity, setSpeakerSimilarity] = useState(85);
  const [timingStrategy, setTimingStrategy] = useState<TimingFitStrategy>('smart_fit');
  const [glossary, setGlossary] = useState<GlossaryEntry[]>([]);
  const [customization, setCustomization] = useState<AppCustomization>(loadSavedCustomization);
  const effectiveCustomization = useMemo<AppCustomization>(
    () =>
      tema === 'dark'
        ? {
            ...customization,
            canvasBgHex: NIGHT_APP_CUSTOMIZATION.canvasBgHex,
            surfaceHex: NIGHT_APP_CUSTOMIZATION.surfaceHex,
            graySurfaceHex: NIGHT_APP_CUSTOMIZATION.graySurfaceHex,
            inkHex: NIGHT_APP_CUSTOMIZATION.inkHex,
            accentBlueHex: NIGHT_APP_CUSTOMIZATION.accentBlueHex,
          }
        : customization,
    [customization, tema],
  );
  const [generatedAudios, setGeneratedAudios] = useState<GeneratedAudioClip[]>([]);
  const [savedProjects, setSavedProjects] = useState<SavedStudioProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [dubbingHistory, setDubbingHistory] = useState<DubbingHistoryItem[]>(loadSavedDubbingHistory);
  const [backgroundMusicTrack, setBackgroundMusicTrack] = useState<BackgroundMusicTrack | null>(null);
  const [aiTurns, setAiTurns] = useState<AssistantChatTurn[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Olá! Eu sou a IA integrada do estúdio. Você pode conversar comigo por texto ou importar vídeos, áudios, imagens e roteiros — posso criar vozes, gerar e dublar áudios, mudar cores e editar sua linha do tempo.',
    },
  ]);
  const [isSendingAiCommand, setIsSendingAiCommand] = useState(false);
  const aiTurnsRef = useRef<AssistantChatTurn[]>(aiTurns);
  aiTurnsRef.current = aiTurns;

  const currentNavRef = useRef<NavSnapshot>({
    tab: 'home',
    voiceMode: 'tts',
    voiceTtsSub: 'single',
    effectsTool: 'changer',
    visualMode: 'image',
  });
  currentNavRef.current = {
    tab: activeTab,
    voiceMode: voiceInitialMode,
    voiceTtsSub: voiceInitialTtsSub,
    effectsTool: effectsInitialTool,
    visualMode: visualInitialMode,
  };

  const navigateToView = useCallback((next: Partial<NavSnapshot> & { tab: WorkspaceTab }) => {
    const prev = currentNavRef.current;
    const target: NavSnapshot = {
      tab: next.tab,
      voiceMode: next.voiceMode ?? prev.voiceMode,
      voiceTtsSub: next.voiceTtsSub ?? prev.voiceTtsSub,
      effectsTool: next.effectsTool ?? prev.effectsTool,
      visualMode: next.visualMode ?? prev.visualMode,
    };
    const isSame =
      prev.tab === target.tab &&
      (target.tab !== 'voices' ||
        (prev.voiceMode === target.voiceMode && prev.voiceTtsSub === target.voiceTtsSub)) &&
      (target.tab !== 'effects' || prev.effectsTool === target.effectsTool) &&
      (target.tab !== 'visuals' || prev.visualMode === target.visualMode);
    if (isSame) return;

    const updatedHist = [...navHistoryRef.current.slice(-24), prev];
    navHistoryRef.current = updatedHist;
    setNavHistory(updatedHist);
    setActiveTab(target.tab);
    if (next.voiceMode) setVoiceInitialMode(next.voiceMode);
    if (next.voiceTtsSub) setVoiceInitialTtsSub(next.voiceTtsSub);
    if (next.effectsTool) setEffectsInitialTool(next.effectsTool);
    if (next.visualMode) setVisualInitialMode(next.visualMode);
  }, []);

  const handleGoBack = useCallback(() => {
    const hist = navHistoryRef.current;
    if (hist.length === 0) return;
    const previous = hist[hist.length - 1];
    const remaining = hist.slice(0, -1);
    navHistoryRef.current = remaining;
    setNavHistory(remaining);
    setActiveTab(previous.tab);
    setVoiceInitialMode(previous.voiceMode);
    setVoiceInitialTtsSub(previous.voiceTtsSub);
    setEffectsInitialTool(previous.effectsTool);
    setVisualInitialMode(previous.visualMode);
  }, []);

  useEffect(() => {
    let active = true;
    loadSavedProjects().then(async (list) => {
      if (!active) return;
      const hist = loadSavedDubbingHistory();
      const existingNames = new Set(list.map((p) => p.name.toLowerCase()));
      const missing: SavedStudioProject[] = [];
      for (const h of hist) {
        if (!existingNames.has(h.name.toLowerCase())) {
          existingNames.add(h.name.toLowerCase());
          const synthetic: SavedStudioProject = {
            id: h.id || `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: h.name,
            createdAt: h.createdAt,
            updatedAt: h.createdAt,
            targetLanguage: h.targetLanguage,
            dubbingMode: h.mode,
            detectedSourceLang: 'Detectado automaticamente',
            hasEmbeddedSubtitles: false,
            durationSec: h.durationSec,
            speakerSimilarity: h.speakerSimilarity,
            originalVolume: 0.15,
            dubbedVolume: 1.1,
            speakers: [],
            speakerVoiceMap: {},
            segments: [],
            hasStoredVideoBlob: false,
          };
          missing.push(synthetic);
          saveStudioProject(synthetic, null).catch(() => {});
        }
      }
      const mergedList = missing.length > 0 ? [...list, ...missing] : list;
      setSavedProjects(mergedList);

      const projectsNeedingCovers = mergedList.filter(
        (p) =>
          (!p.thumbnailDataUrl || p.thumbnailRule !== 'first_frame_v1') &&
          /\.(mp4|mov|webm|mkv|m4v|avi|3gp|ogv)$/i.test(p.name),
      );
      if (projectsNeedingCovers.length > 0 && !lowCpuModeRef.current) {
        window.setTimeout(async () => {
          for (const proj of projectsNeedingCovers) {
            if (!active) break;
            try {
              const videoFile = await loadProjectVideoFile(proj.id);
              if (!videoFile || !active) continue;
              let thumb = '';
              if (videoFile.size <= 40 * 1024 * 1024) {
                thumb = await captureVideoCoverFromFile(videoFile);
              } else {
                const tempUrl = URL.createObjectURL(videoFile);
                try {
                  thumb = await captureVideoCoverDataUrl(tempUrl).catch(() => '');
                } finally {
                  URL.revokeObjectURL(tempUrl);
                }
              }
              if (!thumb || !active) continue;
              const updatedProj: SavedStudioProject = {
                ...proj,
                thumbnailDataUrl: thumb,
                thumbnailRule: 'first_frame_v1',
              };
              await saveStudioProject(updatedProj, null).catch(() => {});
              if (active) {
                setSavedProjects((prev) =>
                  prev.map((item) =>
                    item.id === proj.id
                      ? { ...item, thumbnailDataUrl: thumb, thumbnailRule: 'first_frame_v1' }
                      : item,
                  ),
                );
              }
              await new Promise((r) => window.setTimeout(r, 250));
            } catch {
              // Non-blocking cover backfill
            }
          }
        }, 2500);
      }
    });
    loadSavedClips().then((clips) => {
      if (active && clips.length > 0) setGeneratedAudios(clips);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(DUBBING_HISTORY_STORAGE_KEY, JSON.stringify(dubbingHistory));
    } catch {
      // Ignore quota errors
    }
  }, [dubbingHistory]);

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOMIZATION_STORAGE_KEY, JSON.stringify(customization));
    } catch {
      // Ignore quota errors
    }
    const root = document.documentElement;
    root.style.setProperty('--studio-canvas', effectiveCustomization.canvasBgHex);
    root.style.setProperty('--studio-surface', effectiveCustomization.surfaceHex);
    root.style.setProperty('--studio-gray', effectiveCustomization.graySurfaceHex);
    root.style.setProperty('--studio-ink', effectiveCustomization.inkHex);
    root.style.setProperty('--studio-blue', effectiveCustomization.accentBlueHex);
    root.style.setProperty('--studio-purple', effectiveCustomization.accentPurpleHex);
    root.style.setProperty('--studio-cyan', effectiveCustomization.accentCyanHex || '#0EA5E9');
    root.style.setProperty('--studio-amber', effectiveCustomization.accentAmberHex || '#F59E0B');
    root.style.setProperty('--studio-emerald', effectiveCustomization.accentEmeraldHex || '#10B981');
    root.style.setProperty('--studio-rose', effectiveCustomization.accentRoseHex || '#F43F5E');
    root.style.fontSize = `${Math.round(16 * effectiveCustomization.fontScale)}px`;
  }, [customization, effectiveCustomization]);

  const handleUpdateCustomization = useCallback(
    (patch: Partial<AppCustomization>, reset?: boolean) => {
      if (reset) {
        setCustomization(DEFAULT_APP_CUSTOMIZATION);
      } else {
        setCustomization((prev) => ({ ...prev, ...patch }));
      }
    },
    [],
  );

  const [voices, setVoices] = useState<VoiceCloneProfile[]>(loadSavedVoices);
  useEffect(() => {
    try {
      localStorage.setItem(VOICES_STORAGE_KEY, JSON.stringify(voices));
    } catch {
      // Ignore quota errors
    }
  }, [voices]);

  const voicesById = useMemo(() => {
    const map: Record<string, VoiceCloneProfile> = {};
    for (const v of voices) map[v.id] = v;
    return map;
  }, [voices]);
  const voicesByIdRef = useRef<Record<string, VoiceCloneProfile>>(voicesById);
  voicesByIdRef.current = voicesById;

  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [hasAnalyzedCurrentFile, setHasAnalyzedCurrentFile] = useState(false);
  const [dubbingMode, setDubbingMode] = useState<'speech' | 'silent'>('speech');
  const [preSelectedVoiceId, setPreSelectedVoiceId] = useState<string>('auto');
  const [silentNarrationPrompt, setSilentNarrationPrompt] = useState<string>('');

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoFileName, setVideoFileName] = useState<string>('');
  const [videoThumbnailDataUrl, setVideoThumbnailDataUrl] = useState<string>('');
  const [duration, setDuration] = useState<number>(0);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [originalAudioBuffer, setOriginalAudioBuffer] = useState<AudioBuffer | null>(null);
  const [detectedSourceLang, setDetectedSourceLang] = useState<string>('');
  const [hasEmbeddedSubtitles, setHasEmbeddedSubtitles] = useState<boolean>(false);
  const [voiceDetectState, setVoiceDetectState] = useState<'pending' | 'detected' | 'none'>('pending');
  const [subtitleDetectState, setSubtitleDetectState] = useState<'pending' | 'detected' | 'none'>(
    'pending',
  );

  const [speakers, setSpeakers] = useState<DetectedSpeaker[]>([]);
  const [speakerVoiceMap, setSpeakerVoiceMap] = useState<Record<string, string>>({});
  const speakerVoiceMapRef = useRef<Record<string, string>>(speakerVoiceMap);
  speakerVoiceMapRef.current = speakerVoiceMap;
  const [segments, setSegments] = useState<DubSegment[]>([]);
  const segmentsRef = useRef<DubSegment[]>(segments);
  segmentsRef.current = segments;
  const [videoSfxCues, setVideoSfxCues] = useState<VideoSfxCue[]>([]);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [selectedSegmentIds, setSelectedSegmentIds] = useState<Set<string>>(() => new Set());
  const [transcodedMediaToken, setTranscodedMediaToken] = useState<string | null>(null);
  const isTranscodingPreviewRef = useRef<boolean>(false);

  // Pro Dubbing tools state
  const historyRef = useRef(new UndoRedoHistory<DubSegment[]>(40));
  const [historyTick, setHistoryTick] = useState(0);
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findReplacement, setFindReplacement] = useState('');
  const [findMatchIdx, setFindMatchIdx] = useState(0);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [showGlossaryModal, setShowGlossaryModal] = useState(false);
  const [checkpointDismissed, setCheckpointDismissed] = useState(false);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeStage, setAnalyzeStage] = useState<string>('');
  const [isCreatingDemo, setIsCreatingDemo] = useState(false);
  const [isBatchDubbing, setIsBatchDubbing] = useState(false);
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditReport, setAuditReport] = useState<DubbingAuditReport | null>(null);
  const [isRetranslating, setIsRetranslating] = useState(false);
  const [pendingAiDubTrigger, setPendingAiDubTrigger] = useState(false);
  const [pendingAiAutoAnalyze, setPendingAiAutoAnalyze] = useState(false);
  const [pendingAiRetranslateLang, setPendingAiRetranslateLang] =
    useState<TargetLanguageCode | null>(null);
  const [aiVisualRecipe, setAiVisualRecipe] = useState<VisualArtRecipe | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [originalVolume, setOriginalVolume] = useState(0.15);
  const [dubbedVolume, setDubbedVolume] = useState(1.1);
  const [showSubtitles, setShowSubtitles] = useState(false);

  const [loadingSpeakerListenId, setLoadingSpeakerListenId] = useState<string | null>(null);
  const [playingSpeakerListenId, setPlayingSpeakerListenId] = useState<string | null>(null);
  const speakerPreviewRef = useRef<{ stop: () => void } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeNodesRef = useRef<AudioBufferSourceNode[]>([]);
  const decodedCacheRef = useRef<Map<string, AudioBuffer>>(new Map());
  const preparedCacheRef = useRef<
    Map<
      string,
      {
        buffer: AudioBuffer;
        playbackRate: number;
        rawEffectiveDuration: number;
        maxWindow: number;
      }
    >
  >(new Map());
  const dubClockRef = useRef<{ videoStart: number; ctxStart: number } | null>(null);
  const lastResyncMsRef = useRef<number>(0);
  const lastUiTimeRef = useRef<number>(-1);
  const extractedAudioCacheRef = useRef<{ file: File; result: ExtractedAudioResult } | null>(null);
  const rafPlayRef = useRef<number | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const taskCancelledRef = useRef<boolean>(false);

  const audioOnsets = useMemo(() => detectAudioOnsets(originalAudioBuffer), [originalAudioBuffer]);

  const commitSegmentsWithHistory = useCallback(
    (updater: DubSegment[] | ((prev: DubSegment[]) => DubSegment[])) => {
      setSegments((prev) => {
        historyRef.current.push(prev.map((s) => ({ ...s })));
        setHistoryTick((n) => n + 1);
        return typeof updater === 'function' ? updater(prev) : updater;
      });
    },
    [],
  );

  const handleUndo = useCallback(() => {
    const prev = historyRef.current.undo(segmentsRef.current.map((s) => ({ ...s })));
    if (!prev) return;
    preparedCacheRef.current.clear();
    setSegments(prev);
    setHistoryTick((n) => n + 1);
  }, []);

  const handleRedo = useCallback(() => {
    const next = historyRef.current.redo(segmentsRef.current.map((s) => ({ ...s })));
    if (!next) return;
    preparedCacheRef.current.clear();
    setSegments(next);
    setHistoryTick((n) => n + 1);
  }, []);

  const canUndo = useMemo(() => historyRef.current.canUndo(), [historyTick]);
  const canRedo = useMemo(() => historyRef.current.canRedo(), [historyTick]);

  const stopScheduledDubAudio = useCallback(() => {
    for (const node of activeNodesRef.current) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Already stopped
      }
    }
    activeNodesRef.current = [];
    dubClockRef.current = null;
  }, []);

  const beginAbortableTask = useCallback((): AbortSignal => {
    if (activeAbortRef.current) {
      try {
        activeAbortRef.current.abort(new DOMException('Substituído por nova atividade', 'AbortError'));
      } catch {
        // Ignore
      }
    }
    taskCancelledRef.current = false;
    const controller = new AbortController();
    activeAbortRef.current = controller;
    return controller.signal;
  }, []);

  const activeTaskLabel = useMemo(() => {
    if (isCreatingDemo) return 'Criando vídeo de demonstração';
    if (isAnalyzing) return analyzeStage || 'Analisando vídeo';
    if (isAuditing) return analyzeStage || 'Verificando erros';
    if (isBatchDubbing) return analyzeStage || 'Dublando falas';
    if (isRetranslating) return 'Retraduzindo falas';
    if (loadingSpeakerListenId || playingSpeakerListenId) return 'Reproduzindo prévia de voz';
    if (isPlaying) return 'Reproduzindo vídeo';
    return null;
  }, [
    isCreatingDemo,
    isAnalyzing,
    isAuditing,
    isBatchDubbing,
    isRetranslating,
    analyzeStage,
    loadingSpeakerListenId,
    playingSpeakerListenId,
    isPlaying,
  ]);

  const handleStopActiveTask = useCallback(() => {
    const hadBackgroundTask =
      isCreatingDemo || isAnalyzing || isAuditing || isBatchDubbing || isRetranslating;

    taskCancelledRef.current = true;
    if (activeAbortRef.current) {
      try {
        activeAbortRef.current.abort(
          new DOMException('Atividade interrompida pelo usuário', 'AbortError'),
        );
      } catch {
        // Ignore
      }
      activeAbortRef.current = null;
    }

    const video = videoRef.current;
    if (video && !video.paused) {
      video.pause();
    }
    stopScheduledDubAudio();
    speakerPreviewRef.current?.stop();
    speakerPreviewRef.current = null;
    setIsPlaying(false);
    setPlayingSpeakerListenId(null);
    setLoadingSpeakerListenId(null);

    setIsCreatingDemo(false);
    setIsAnalyzing(false);
    setIsAuditing(false);
    setIsBatchDubbing(false);
    setIsRetranslating(false);
    setAnalyzeStage('');
    setSegments((prev) =>
      prev.map((item) =>
        item.status === 'generating'
          ? { ...item, status: 'idle', errorMessage: undefined }
          : item,
      ),
    );

    if (hadBackgroundTask) {
      setErrorMsg('Atividade interrompida.');
    }
  }, [
    isCreatingDemo,
    isAnalyzing,
    isAuditing,
    isBatchDubbing,
    isRetranslating,
    stopScheduledDubAudio,
  ]);

  const persistProjectSnapshot = useCallback(
    async (overrides?: Partial<SavedStudioProject> & { videoFile?: File | null }) => {
      const fileToSave = overrides?.videoFile !== undefined ? overrides.videoFile : stagedFile;
      const resolvedName = overrides?.name || videoFileName || fileToSave?.name;
      const segsToSave = overrides?.segments ?? segments;
      const sfxToSave = overrides?.sfxCues ?? videoSfxCues;
      if (!resolvedName && segsToSave.length === 0 && sfxToSave.length === 0) return null;

      const projId = overrides?.id ?? activeProjectId ?? `proj_${Date.now()}`;
      const existing = savedProjects.find((p) => p.id === projId);
      const shouldForceFirstFrameRefresh =
        existing?.thumbnailRule !== 'first_frame_v1' && Boolean(fileToSave || videoUrl);
      let resolvedThumb =
        overrides?.thumbnailDataUrl ||
        videoThumbnailDataUrl ||
        (!shouldForceFirstFrameRefresh ? existing?.thumbnailDataUrl : '') ||
        '';
      if (!resolvedThumb) {
        if (fileToSave) {
          resolvedThumb = await captureVideoCoverFromFile(fileToSave, videoUrl || undefined).catch(() => '');
        } else if (videoUrl) {
          resolvedThumb = await captureVideoCoverDataUrl(videoUrl).catch(() => '');
        }
        if (resolvedThumb) setVideoThumbnailDataUrl(resolvedThumb);
      }

      const nowIso = new Date().toISOString();
      const snapshot: SavedStudioProject = {
        id: projId,
        name: resolvedName || 'Projeto sem título',
        createdAt: existing?.createdAt || overrides?.createdAt || nowIso,
        updatedAt: nowIso,
        targetLanguage: overrides?.targetLanguage ?? targetLanguage,
        dubbingMode: overrides?.dubbingMode ?? dubbingMode,
        timingStrategy: overrides?.timingStrategy ?? timingStrategy,
        detectedSourceLang: overrides?.detectedSourceLang ?? detectedSourceLang,
        hasVoiceDetected:
          overrides?.hasVoiceDetected !== undefined
            ? overrides.hasVoiceDetected
            : voiceDetectState === 'detected',
        hasEmbeddedSubtitles: overrides?.hasEmbeddedSubtitles ?? hasEmbeddedSubtitles,
        durationSec: overrides?.durationSec ?? duration,
        speakerSimilarity: overrides?.speakerSimilarity ?? speakerSimilarity,
        originalVolume: overrides?.originalVolume ?? originalVolume,
        dubbedVolume: overrides?.dubbedVolume ?? dubbedVolume,
        speakers: overrides?.speakers ?? speakers,
        speakerVoiceMap: overrides?.speakerVoiceMap ?? speakerVoiceMap,
        segments: segsToSave,
        glossary: overrides?.glossary ?? glossary,
        sfxCues: sfxToSave,
        thumbnailDataUrl: resolvedThumb || undefined,
        thumbnailRule: resolvedThumb ? 'first_frame_v1' : existing?.thumbnailRule,
        auditReport: overrides?.auditReport !== undefined ? overrides.auditReport : auditReport,
        backgroundMusicTrack:
          overrides?.backgroundMusicTrack !== undefined
            ? overrides.backgroundMusicTrack
            : backgroundMusicTrack,
        hasStoredVideoBlob: existing?.hasStoredVideoBlob ?? Boolean(fileToSave),
      };

      const { savedVideoBlob } = await saveStudioProject(snapshot, fileToSave);
      const savedEntry: SavedStudioProject = { ...snapshot, hasStoredVideoBlob: savedVideoBlob };
      setActiveProjectId(projId);
      setSavedProjects((prev) => [savedEntry, ...prev.filter((p) => p.id !== projId)]);
      return projId;
    },
    [
      stagedFile,
      videoFileName,
      segments,
      videoSfxCues,
      activeProjectId,
      savedProjects,
      videoThumbnailDataUrl,
      videoUrl,
      targetLanguage,
      dubbingMode,
      timingStrategy,
      detectedSourceLang,
      voiceDetectState,
      hasEmbeddedSubtitles,
      duration,
      speakerSimilarity,
      originalVolume,
      dubbedVolume,
      speakers,
      speakerVoiceMap,
      glossary,
      auditReport,
      backgroundMusicTrack,
    ],
  );

  const handleAddGeneratedClips = useCallback((clips: GeneratedAudioClip[]) => {
    if (clips.length === 0) return;
    setGeneratedAudios((prev) => [...clips, ...prev]);
    for (const clip of clips) {
      saveAudioClip(clip).catch(() => {});
    }
  }, []);

  const handleDeleteSavedClip = useCallback(async (clipId: string) => {
    await deleteSavedClip(clipId);
    setGeneratedAudios((prev) => prev.filter((c) => c.id !== clipId));
  }, []);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
      stopScheduledDubAudio();
      speakerPreviewRef.current?.stop();
      if (rafPlayRef.current) cancelAnimationFrame(rafPlayRef.current);
      audioCtxRef.current?.close().catch(() => {});
    };
  }, [stopScheduledDubAudio]);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const getOrCreateAudioCtx = useCallback(() => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const scheduleDubFromTime = useCallback(
    async (startOffsetSec: number) => {
      stopScheduledDubAudio();
      const ctx = getOrCreateAudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const maxCacheEntries = lowCpuModeRef.current ? 36 : 96;
      const readySegs = segments
        .filter((seg) => seg.status === 'ready' && Boolean(seg.audioBase64))
        .sort((a, b) => a.startTime - b.startTime);

      const preparedList: Array<{
        seg: DubSegment;
        voice: VoiceCloneProfile | undefined;
        prepared: {
          buffer: AudioBuffer;
          playbackRate: number;
          rawEffectiveDuration: number;
          maxWindow: number;
        };
      }> = [];

      const activeVoiceMap = speakerVoiceMapRef.current;
      const activeVoicesById = voicesByIdRef.current;

      for (let i = 0; i < readySegs.length; i++) {
        const seg = readySegs[i];
        if (!seg.audioBase64 || seg.endTime < startOffsetSec - 0.1) continue;
        const nextStart = readySegs[i + 1]?.startTime;
        const voiceId = activeVoiceMap[seg.speakerId];
        const voice = voiceId ? activeVoicesById[voiceId] : undefined;

        const cacheKey = `${seg.id}:${seg.audioBase64.length}:${seg.audioBase64.slice(44, 92)}`;
        let rawBuffer = decodedCacheRef.current.get(cacheKey);
        if (!rawBuffer) {
          try {
            rawBuffer = await decodeBase64Wav(seg.audioBase64, ctx);
            setBoundedLruCache(decodedCacheRef.current, cacheKey, rawBuffer, maxCacheEntries);
          } catch {
            continue;
          }
        }

        const prepKey = `${cacheKey}:${voice?.id ?? 'default'}:${voice?.pitchAdjustmentSemitones ?? 0}:${voice?.speakingRate ?? 1}:${seg.speed ?? 1}:${nextStart ?? 'end'}:${seg.startTime}:${seg.endTime}`;
        let prepared = preparedCacheRef.current.get(prepKey);
        if (!prepared) {
          prepared = prepareSegmentPlayback(seg, voice, rawBuffer, ctx, nextStart);
          setBoundedLruCache(preparedCacheRef.current, prepKey, prepared, maxCacheEntries);
        }

        preparedList.push({ seg, voice, prepared });
        if (i > 0 && i % (lowCpuModeRef.current ? 4 : 6) === 0) {
          await new Promise((r) => window.setTimeout(r, 0));
        }
      }

      const liveVideoTime = videoRef.current?.currentTime ?? startOffsetSec;
      const anchorTime = Math.abs(liveVideoTime - startOffsetSec) < 0.8 ? liveVideoTime : startOffsetSec;
      const now = ctx.currentTime;
      dubClockRef.current = { videoStart: anchorTime, ctxStart: now };

      for (const { seg, voice, prepared } of preparedList) {
        const { buffer, playbackRate, rawEffectiveDuration, maxWindow } = prepared;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = playbackRate;

        const segGain = Math.max(0.3, Math.min(1.6, seg.gain ?? 1));
        const targetSegVol = dubbedVolume * segGain;
        const gain = ctx.createGain();
        buildVoiceDspChain(ctx, voice, src, gain);
        gain.connect(ctx.destination);

        if (seg.startTime >= anchorTime) {
          const delay = seg.startTime - anchorTime;
          const startAt = now + delay;
          gain.gain.setValueAtTime(0.0001, startAt);
          gain.gain.linearRampToValueAtTime(targetSegVol, startAt + 0.004);
          src.start(startAt);
          if (rawEffectiveDuration > maxWindow) {
            gain.gain.setValueAtTime(targetSegVol, Math.max(startAt + 0.005, startAt + maxWindow - 0.03));
            gain.gain.linearRampToValueAtTime(0.0001, startAt + maxWindow);
            src.stop(startAt + maxWindow + 0.01);
          }
        } else {
          const elapsedPlaySec = anchorTime - seg.startTime;
          const elapsedInBuffer = elapsedPlaySec * playbackRate;
          const remainingMax = maxWindow - elapsedPlaySec;
          if (elapsedInBuffer < buffer.duration - 0.05 && remainingMax > 0.05) {
            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.linearRampToValueAtTime(targetSegVol, now + 0.005);
            src.start(now, elapsedInBuffer);
            if (rawEffectiveDuration - elapsedPlaySec > remainingMax) {
              gain.gain.setValueAtTime(targetSegVol, Math.max(now + 0.006, now + remainingMax - 0.03));
              gain.gain.linearRampToValueAtTime(0.0001, now + remainingMax);
              src.stop(now + remainingMax + 0.01);
            }
          } else {
            continue;
          }
        }

        activeNodesRef.current.push(src);
      }

      for (const sfxCue of videoSfxCues) {
        if (!sfxCue.base64Audio) continue;
        const sfxKey = `sfx:${sfxCue.id}:${sfxCue.base64Audio.length}:${sfxCue.base64Audio.slice(32, 68)}`;
        let sfxBuf = decodedCacheRef.current.get(sfxKey);
        if (!sfxBuf) {
          try {
            sfxBuf = await decodeAudioBufferRaw(sfxCue.base64Audio, ctx);
            setBoundedLruCache(decodedCacheRef.current, sfxKey, sfxBuf, maxCacheEntries);
          } catch {
            continue;
          }
        }
        const cueEnd = sfxCue.startTime + Math.max(0.2, sfxBuf.duration);
        if (cueEnd < anchorTime + 0.02) continue;

        const src = ctx.createBufferSource();
        src.buffer = sfxBuf;
        const gain = ctx.createGain();
        gain.gain.value = Math.max(0.1, Math.min(1.5, Number(sfxCue.volume) || 0.9));
        src.connect(gain);
        gain.connect(ctx.destination);

        if (sfxCue.startTime >= anchorTime) {
          src.start(now + (sfxCue.startTime - anchorTime));
        } else {
          const into = anchorTime - sfxCue.startTime;
          if (into < sfxBuf.duration - 0.03) {
            src.start(now, into);
          } else {
            continue;
          }
        }
        activeNodesRef.current.push(src);
      }
    },
    [
      segments,
      videoSfxCues,
      speakerVoiceMap,
      voicesById,
      dubbedVolume,
      getOrCreateAudioCtx,
      stopScheduledDubAudio,
    ],
  );

  useEffect(() => {
    if (!isPlaying) {
      if (rafPlayRef.current) cancelAnimationFrame(rafPlayRef.current);
      return;
    }

    const tick = () => {
      const video = videoRef.current;
      if (video) {
        const t = video.currentTime;
        const uiThrottleSec = lowCpuModeRef.current ? 0.18 : 0.085;
        if (Math.abs(t - lastUiTimeRef.current) >= uiThrottleSec || video.paused || video.ended) {
          lastUiTimeRef.current = t;
          setCurrentTime(t);
        }

        const hasActiveDub = segments.some(
          (s) => s.status === 'ready' && t >= s.startTime - 0.18 && t <= s.endTime + 0.45,
        );
        const duckRatio = hasEmbeddedSubtitles || dubbingMode === 'silent' ? 0.55 : 0.12;
        const targetVol = hasActiveDub
          ? Math.min(originalVolume, originalVolume * duckRatio)
          : originalVolume;
        const nextVol = video.volume + (targetVol - video.volume) * 0.18;
        video.volume = Math.max(0, Math.min(1, Math.abs(targetVol - nextVol) < 0.01 ? targetVol : nextVol));

        const clock = dubClockRef.current;
        const ctx = audioCtxRef.current;
        if (clock && ctx && !video.paused) {
          const expectedVideoTime = clock.videoStart + (ctx.currentTime - clock.ctxStart);
          const drift = Math.abs(t - expectedVideoTime);
          const nowMs = performance.now();
          if (drift > 0.22 && nowMs - lastResyncMsRef.current > 800) {
            lastResyncMsRef.current = nowMs;
            scheduleDubFromTime(t);
          }
        }
      }
      rafPlayRef.current = requestAnimationFrame(tick);
    };

    rafPlayRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafPlayRef.current) cancelAnimationFrame(rafPlayRef.current);
    };
  }, [
    isPlaying,
    segments,
    originalVolume,
    hasEmbeddedSubtitles,
    dubbingMode,
    scheduleDubFromTime,
  ]);

  const handleTogglePlay = async () => {
    const video = videoRef.current;
    if (!video) return;

    if (video.paused || video.ended) {
      if (video.ended) video.currentTime = 0;
      const ctx = getOrCreateAudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      try {
        const prePlayTime = video.currentTime;
        await scheduleDubFromTime(prePlayTime);
        await video.play();
        if (Math.abs(video.currentTime - prePlayTime) > 0.05) {
          await scheduleDubFromTime(video.currentTime);
        }
        setIsPlaying(true);
      } catch (err) {
        stopScheduledDubAudio();
        setIsPlaying(false);
        setErrorMsg(
          err instanceof Error
            ? `Não foi possível reproduzir o vídeo: ${err.message}`
            : 'Não foi possível reproduzir o vídeo no navegador.',
        );
      }
    } else {
      video.pause();
      stopScheduledDubAudio();
      setIsPlaying(false);
    }
  };

  const handleSeek = useCallback(
    async (time: number) => {
      const video = videoRef.current;
      if (!video) return;
      const clamped = Math.max(0, Math.min(duration || video.duration || 0, time));
      video.currentTime = clamped;
      setCurrentTime(clamped);
      if (!video.paused) {
        await scheduleDubFromTime(clamped);
      }
    },
    [duration, scheduleDubFromTime],
  );

  const transcodeStagedVideoFallback = useCallback(
    async (file: File) => {
      if (isTranscodingPreviewRef.current) return;
      isTranscodingPreviewRef.current = true;
      setErrorMsg(null);
      setAnalyzeStage('Convertendo codec de vídeo para reprodução no navegador (H.264/MP4)...');
      try {
        const upRes = await fetch('/api/media/upload-temp', {
          method: 'POST',
          headers: getStudioRequestHeaders({
            'Content-Type': 'application/octet-stream',
            'x-file-name': encodeURIComponent(file.name),
            'x-file-mime': file.type || 'video/mp4',
          }),
          body: file,
        });
        const upData = (await upRes.json().catch(() => ({}))) as { mediaToken?: string; error?: string };
        if (!upRes.ok || !upData.mediaToken) {
          throw new Error(upData.error || 'Falha ao enviar vídeo para conversão.');
        }

        const trRes = await fetch('/api/media/transcode-preview', {
          method: 'POST',
          headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            mediaToken: upData.mediaToken,
            extractAudio: true,
            lowCpuMode: lowCpuModeRef.current,
          }),
        });
        const trData = (await trRes.json().catch(() => ({}))) as {
          previewToken?: string;
          previewUrl?: string;
          durationSec?: number;
          hasAudio?: boolean;
          audioBase64?: string;
          thumbnailDataUrl?: string;
          error?: string;
        };
        if (!trRes.ok || !trData.previewUrl) {
          throw new Error(trData.error || 'Falha ao converter vídeo.');
        }

        setTranscodedMediaToken(trData.previewToken || upData.mediaToken);
        setVideoUrl((prev) => {
          if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
          return trData.previewUrl!;
        });
        if (trData.durationSec && trData.durationSec > 0) {
          setDuration(trData.durationSec);
        }
        if (trData.hasAudio && trData.audioBase64) {
          const ctx = getOrCreateAudioCtx();
          try {
            const wavBytes = Uint8Array.from(atob(trData.audioBase64), (c) => c.charCodeAt(0));
            const decoded = await ctx.decodeAudioData(wavBytes.buffer.slice(0));
            setOriginalAudioBuffer(decoded);
            setDubbingMode('speech');
          } catch {
            // Keep existing mode
          }
        }
        const coverAfterTranscode =
          trData.thumbnailDataUrl ||
          (await captureVideoCoverDataUrl(trData.previewUrl).catch(() => ''));
        if (coverAfterTranscode) {
          setVideoThumbnailDataUrl(coverAfterTranscode);
          await persistProjectSnapshot({
            thumbnailDataUrl: coverAfterTranscode,
            thumbnailRule: 'first_frame_v1',
            durationSec: trData.durationSec || duration || 10,
            videoFile: file,
          }).catch(() => {});
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? `Formato de vídeo incompatível com este navegador (${err.message}).`
            : 'Não foi possível reproduzir nem converter este arquivo de vídeo.',
        );
      } finally {
        isTranscodingPreviewRef.current = false;
        setAnalyzeStage('');
      }
    },
    [duration, getOrCreateAudioCtx, persistProjectSnapshot],
  );

  const loadMediaFileInternal = async (file: File, stayOnCurrentTab = false) => {
    setErrorMsg(null);
    if (!stayOnCurrentTab) {
      navigateToView({ tab: 'studio' });
    }
    stopScheduledDubAudio();
    setIsPlaying(false);
    decodedCacheRef.current.clear();
    preparedCacheRef.current.clear();
    historyRef.current.clear();
    setHistoryTick((n) => n + 1);
    setSelectedSegmentIds(new Set());
    setCheckpointDismissed(false);
    setTranscodedMediaToken(null);

    const objectUrl = URL.createObjectURL(file);
    setVideoUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return objectUrl;
    });
    const newProjId = `proj_${Date.now()}`;
    setActiveProjectId(newProjId);
    setVideoFileName(file.name);
    setVideoThumbnailDataUrl('');
    setStagedFile(file);
    setHasAnalyzedCurrentFile(false);
    setDetectedSourceLang('');
    setHasEmbeddedSubtitles(false);
    setVoiceDetectState('pending');
    setSubtitleDetectState('pending');
    setSegments([]);
    setVideoSfxCues([]);
    setSpeakers([]);
    setSelectedSegmentId(null);
    setAuditReport(null);

    let extractedDur = 0;
    extractedAudioCacheRef.current = null;
    try {
      const extracted = await extractAudioFromFile(file);
      extractedAudioCacheRef.current = { file, result: extracted };
      if (extracted.durationSec > 0) {
        extractedDur = extracted.durationSec;
        setDuration(extracted.durationSec);
      }
      setWaveformPeaks(extracted.waveformPeaks);
      setOriginalAudioBuffer(extracted.originalAudioBuffer);
      setShowSubtitles(false);
      if (!extracted.hasAudioSignal) {
        setDubbingMode('silent');
        setVoiceDetectState('none');
        setPreSelectedVoiceId((curr) => (curr === 'auto' ? voices[0]?.id || 'auto' : curr));
      } else {
        setDubbingMode('speech');
        setVoiceDetectState(extracted.hasLikelyVoice ? 'detected' : 'none');
      }
    } catch {
      setWaveformPeaks(Array.from({ length: 160 }, () => 0.06));
      setOriginalAudioBuffer(null);
      setDubbingMode('silent');
      setVoiceDetectState('none');
      setShowSubtitles(false);
      setPreSelectedVoiceId((curr) => (curr === 'auto' ? voices[0]?.id || 'auto' : curr));
    }

    const coverThumb = await captureVideoCoverFromFile(file, objectUrl).catch(() => '');
    if (coverThumb) setVideoThumbnailDataUrl(coverThumb);

    await persistProjectSnapshot({
      id: newProjId,
      name: file.name,
      durationSec: extractedDur || 10,
      segments: [],
      sfxCues: [],
      thumbnailDataUrl: coverThumb || undefined,
      thumbnailRule: coverThumb ? 'first_frame_v1' : undefined,
      videoFile: file,
    });
  };

  const handleSelectMediaFile = async (file: File) => {
    await loadMediaFileInternal(file, false);
  };

  const handleStageVideoForSfx = async (file: File) => {
    await loadMediaFileInternal(file, true);
  };

  const selectMediaFileRef = useRef(handleSelectMediaFile);
  selectMediaFileRef.current = handleSelectMediaFile;

  const analyzeStoryboardInChunks = async (
    targetVideoUrl: string,
    fallbackDuration: number,
    signal?: AbortSignal,
  ): Promise<{ resolvedDurationSec: number; analyzed: AnalyzeVideoResponse }> => {
    if (signal?.aborted) {
      throw new DOMException('Atividade interrompida', 'AbortError');
    }
    setAnalyzeStage(
      lowCpuModeRef.current
        ? 'Capturando quadros em modo leve 2 núcleos...'
        : 'Capturando vídeo em alta definição (quadro a quadro)...',
    );
    const storyboard = await extractVideoStoryboardSheets(
      targetVideoUrl,
      lowCpuModeRef.current ? 360 : 900,
      (done, total) => {
        if (done === total || done % 9 === 0) {
          setAnalyzeStage(`Capturando quadro ${done} de ${total}...`);
        }
      },
      signal,
      { lowCpuMode: lowCpuModeRef.current },
    );

    const resolvedDurationSec =
      storyboard.durationSec > 0 ? storyboard.durationSec : fallbackDuration;
    if (storyboard.durationSec > 0) {
      setDuration(storyboard.durationSec);
    }

    const sheets = storyboard.sheets;
    const windows: Array<typeof sheets> = [];
    const batchSize = lowCpuModeRef.current ? 1 : 2;
    for (let i = 0; i < sheets.length; i += batchSize) {
      const slice = sheets.slice(i, i + batchSize);
      if (slice.length > 0) windows.push(slice);
    }

    const collectedSegments: AnalyzeVideoResponse['segments'] = [];
    let anyEmbeddedSubs = false;
    let lastSpeakers: AnalyzeVideoResponse['speakers'] = [];
    let lastLang = 'Legenda na tela (Quadro a Quadro)';

    let completedWindows = 0;
    const concurrency = 1;
    const queue = windows.map((chunkSheets, wIdx) => ({ chunkSheets, wIdx }));

    const runWindow = async (item: { chunkSheets: typeof sheets; wIdx: number }) => {
      const { chunkSheets } = item;
      let res: Response | null = null;
      let parsedData: { error?: string } & Partial<AnalyzeVideoResponse> = {};
      const retryDelays = [1500, 3500];
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        if (signal?.aborted) {
          throw new DOMException('Atividade interrompida', 'AbortError');
        }
        res = await fetch('/api/dubbing/analyze-silent', {
          method: 'POST',
          headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
          signal,
          body: JSON.stringify({
            sheets: chunkSheets,
            durationSec: resolvedDurationSec,
            targetLanguage,
            narrationPrompt: silentNarrationPrompt,
            glossary,
            timingStrategy,
          }),
        });
        parsedData = await res.json().catch(() => ({}));
        const isDailyQuota = Boolean(
          parsedData.error && parsedData.error.toLowerCase().includes('cota diária'),
        );
        if ((res.status !== 429 && res.status !== 502 && res.status !== 503 && res.status !== 504) || isDailyQuota) {
          break;
        }
        if (attempt < retryDelays.length) {
          await waitWithSignal(retryDelays[attempt], signal);
        }
      }

      if (!res) throw new Error('Falha de conexão ao analisar os quadros.');
      if (!res.ok) {
        throw new Error(parsedData.error || `Falha ao analisar os quadros do vídeo (HTTP ${res.status}).`);
      }
      const chunkResult = parsedData as AnalyzeVideoResponse;
      if (chunkResult.hasEmbeddedSubtitles) anyEmbeddedSubs = true;
      if (chunkResult.detectedSourceLanguage) lastLang = chunkResult.detectedSourceLanguage;
      if (chunkResult.speakers?.length) lastSpeakers = chunkResult.speakers;
      if (chunkResult.segments?.length) {
        collectedSegments.push(...chunkResult.segments);
      }
      completedWindows += 1;
      const wStart = chunkSheets[0].startSec;
      const wEnd = chunkSheets[chunkSheets.length - 1].endSec;
      setAnalyzeStage(
        windows.length === 1
          ? `Lendo ${storyboard.frameCount} quadros e tempos exatos das legendas...`
          : `Lendo bloco ${completedWindows} de ${windows.length} (${formatTimecode(wStart)} – ${formatTimecode(wEnd)})...`,
      );
    };

    for (let i = 0; i < queue.length; i += concurrency) {
      if (signal?.aborted) {
        throw new DOMException('Atividade interrompida', 'AbortError');
      }
      const pair = queue.slice(i, i + concurrency);
      await Promise.all(pair.map((item) => runWindow(item)));
    }

    const norm = (text: string) =>
      text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\p{L}\p{N}\s]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();

    const sorted = [...collectedSegments].sort((a, b) => a.startTime - b.startTime);
    const merged: AnalyzeVideoResponse['segments'] = [];

    for (const seg of sorted) {
      const prev = merged[merged.length - 1];
      if (prev) {
        const na = norm(prev.originalText);
        const nb = norm(seg.originalText);
        const wordsA = na.split(' ').filter(Boolean);
        const wordsB = nb.split(' ').filter(Boolean);
        const setA = new Set(wordsA);
        const sharedWords = wordsB.filter((w) => setA.has(w)).length;
        const wordRatio = sharedWords / Math.max(1, Math.min(wordsA.length, wordsB.length));

        const timeOverlaps =
          seg.startTime < prev.endTime - 0.12 || Math.abs(seg.startTime - prev.startTime) <= 0.6;
        const closeAndIdentical =
          seg.startTime <= prev.endTime + 0.35 &&
          Boolean(na && nb) &&
          (na === nb || (na.length >= 4 && nb.includes(na)) || (nb.length >= 4 && na.includes(nb)));

        if (closeAndIdentical || (timeOverlaps && wordRatio >= 0.55)) {
          if (nb.length > na.length) {
            prev.originalText = seg.originalText;
            prev.translatedText = seg.translatedText;
            if (seg.wordTimings && seg.wordTimings.length >= (prev.wordTimings?.length ?? 0)) {
              prev.wordTimings = seg.wordTimings;
            }
          }
          prev.startTime = Math.min(prev.startTime, seg.startTime);
          prev.endTime = Math.max(prev.endTime, seg.endTime);
          continue;
        }
      }
      merged.push({ ...seg });
    }

    const dedupeStutteredWords = (txt: string) =>
      txt
        .replace(/\s+/g, ' ')
        .replace(/(^|[^\p{L}])(\p{L}{2,})\s+\2(?=$|[^\p{L}])/giu, '$1$2')
        .replace(/(^|[^\p{L}])(\p{L}{2,})\s+\2(?=$|[^\p{L}])/giu, '$1$2')
        .trim();

    const coalesced: AnalyzeVideoResponse['segments'] = [];
    for (const seg of merged) {
      const cleanOrig = dedupeStutteredWords(seg.originalText);
      const cleanTrans = dedupeStutteredWords(seg.translatedText || seg.originalText);
      const prev = coalesced[coalesced.length - 1];
      if (prev) {
        const prevEndsSentence = /[.!?,…]$/.test(prev.originalText.trim());
        const prevWordCount = prev.originalText.split(/\s+/).filter(Boolean).length;
        const currWordCount = cleanOrig.split(/\s+/).filter(Boolean).length;
        const gap = seg.startTime - prev.endTime;
        const combinedDur = seg.endTime - prev.startTime;
        const isFragmentBurst =
          prevWordCount <= 3 || currWordCount <= 3 || prev.endTime - prev.startTime < 1.0;

        if (
          !prevEndsSentence &&
          gap <= 0.38 &&
          isFragmentBurst &&
          combinedDur <= 3.8 &&
          prevWordCount + currWordCount <= 12
        ) {
          prev.endTime = Math.max(prev.endTime, seg.endTime);
          prev.originalText = dedupeStutteredWords(`${prev.originalText} ${cleanOrig}`);
          prev.translatedText = dedupeStutteredWords(`${prev.translatedText} ${cleanTrans}`);
          prev.wordTimings = [...(prev.wordTimings ?? []), ...(seg.wordTimings ?? [])];
          continue;
        }
      }
      coalesced.push({
        ...seg,
        originalText: cleanOrig,
        translatedText: cleanTrans,
      });
    }

    for (let i = 1; i < coalesced.length; i++) {
      if (coalesced[i].startTime < coalesced[i - 1].endTime) {
        const prevMinEnd = coalesced[i - 1].startTime + 0.32;
        if (coalesced[i].startTime >= prevMinEnd + 0.03) {
          coalesced[i - 1].endTime = Number(
            Math.max(prevMinEnd, coalesced[i].startTime - 0.03).toFixed(2),
          );
        } else {
          coalesced[i - 1].endTime = Number(prevMinEnd.toFixed(2));
          coalesced[i].startTime = Number((coalesced[i - 1].endTime + 0.02).toFixed(2));
          if (coalesced[i].endTime <= coalesced[i].startTime + 0.25) {
            coalesced[i].endTime = Math.min(
              resolvedDurationSec,
              Number((coalesced[i].startTime + 0.45).toFixed(2)),
            );
          }
        }
      }
    }

    return {
      resolvedDurationSec,
      analyzed: {
        detectedSourceLanguage: anyEmbeddedSubs ? 'Legenda na tela (Quadro a Quadro)' : lastLang,
        hasEmbeddedSubtitles: anyEmbeddedSubs,
        speakers: lastSpeakers,
        segments: coalesced,
      },
    };
  };

  const handleStartVideoAnalysis = async () => {
    if (!stagedFile || !videoUrl) return;
    const signal = beginAbortableTask();
    setErrorMsg(null);
    setIsAnalyzing(true);
    setCheckpointDismissed(false);

    try {
      if (dubbingMode === 'silent') {
        const refDur = videoRef.current?.duration;
        const fallbackDur =
          refDur && Number.isFinite(refDur) && refDur > 0 ? refDur : duration > 0 ? duration : 12;

        const { resolvedDurationSec, analyzed } = await analyzeStoryboardInChunks(
          videoUrl,
          fallbackDur,
          signal,
        );
        if (signal.aborted) return;

        setDetectedSourceLang(analyzed.detectedSourceLanguage);
        const embeddedSubs = Boolean(analyzed.hasEmbeddedSubtitles);
        setHasEmbeddedSubtitles(embeddedSubs);
        setSubtitleDetectState(embeddedSubs ? 'detected' : 'none');
        if (!originalAudioBuffer) setVoiceDetectState('none');
        setShowSubtitles(false);
        if (embeddedSubs && originalAudioBuffer) {
          setOriginalVolume((curr) => (curr <= 0.16 ? 0.25 : curr));
        }

        const chosenVoiceId =
          preSelectedVoiceId !== 'auto' && voicesById[preSelectedVoiceId]
            ? preSelectedVoiceId
            : voices[0]?.id || '';
        const chosenVoice = voicesById[chosenVoiceId] || voices[0];
        const nextSpeakers: DetectedSpeaker[] = [
          {
            speakerId: 'narrador',
            speakerLabel: embeddedSubs ? 'Dublador das Legendas' : 'Narrador Principal',
            assignedVoiceId: chosenVoiceId,
            detectedPitchHz: chosenVoice?.estimatedPitchHz ?? 150,
            vocalSummary:
              chosenVoice?.vocalSignature ||
              (embeddedSubs
                ? 'Voz escolhida para dublar exatamente as legendas do vídeo.'
                : 'Voz escolhida para narração.'),
          },
        ];
        const nextMap = { narrador: chosenVoiceId };
        setSpeakers(nextSpeakers);
        setSpeakerVoiceMap(nextMap);

        const mappedSegments: DubSegment[] = analyzed.segments.map((seg, idx) => ({
          id: `seg_${Date.now()}_${idx}`,
          speakerId: 'narrador',
          startTime: seg.startTime,
          endTime: seg.endTime,
          originalText: seg.originalText,
          translatedText: seg.translatedText,
          emotionCue: seg.emotionCue,
          wordTimings: seg.wordTimings,
          status: 'idle',
        }));
        setSegments(mappedSegments);
        setSelectedSegmentId(mappedSegments[0]?.id ?? null);
        setHasAnalyzedCurrentFile(true);

        if (mappedSegments.length === 0) {
          setErrorMsg(
            'Nenhuma legenda visível foi encontrada quadro a quadro neste vídeo. Se quiser narrar um vídeo sem legendas, descreva no campo opcional ou clique em "+ Adicionar Fala".',
          );
          return;
        }

        const extMatch = stagedFile.name.match(/\.[a-z0-9]+$/i);
        setDubbingHistory((prev) => [
          {
            id: `dub_${Date.now()}`,
            name: stagedFile.name,
            targetLanguage,
            durationSec: resolvedDurationSec,
            format: extMatch ? extMatch[0].toLowerCase() : '.mp4',
            mode: 'silent',
            speakerSimilarity,
            status: 'Concluída',
            speakerCount: 1,
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);

        const projId = await persistProjectSnapshot({
          name: stagedFile.name,
          dubbingMode: 'silent',
          detectedSourceLang: analyzed.detectedSourceLanguage,
          hasEmbeddedSubtitles: embeddedSubs,
          durationSec: resolvedDurationSec,
          speakers: nextSpeakers,
          speakerVoiceMap: nextMap,
          segments: mappedSegments,
          videoFile: stagedFile,
        });

        const finalResult = await synthesizeSegmentsBatched(
          mappedSegments,
          chosenVoice,
          (done, total) => {
            setAnalyzeStage(`Dublando falas em lote (${done} de ${total})...`);
          },
          signal,
        );
        if (projId && finalResult) {
          await persistProjectSnapshot({
            id: projId,
            name: stagedFile.name,
            dubbingMode: 'silent',
            detectedSourceLang: analyzed.detectedSourceLanguage,
            hasEmbeddedSubtitles: embeddedSubs,
            durationSec: resolvedDurationSec,
            speakers: nextSpeakers,
            speakerVoiceMap: nextMap,
            segments: finalResult.segments,
            auditReport: finalResult.report,
            videoFile: stagedFile,
          });
        }
        return;
      }

      const cachedAudio =
        extractedAudioCacheRef.current?.file === stagedFile
          ? extractedAudioCacheRef.current.result
          : null;
      if (!cachedAudio) {
        setAnalyzeStage('Extraindo áudio e medindo frequência vocal...');
      }
      const extracted = cachedAudio ?? (await extractAudioFromFile(stagedFile));
      if (!cachedAudio) {
        extractedAudioCacheRef.current = { file: stagedFile, result: extracted };
      }
      if (signal.aborted) return;
      if (extracted.durationSec > 0) setDuration(extracted.durationSec);
      setWaveformPeaks(extracted.waveformPeaks);
      setOriginalAudioBuffer(extracted.originalAudioBuffer);

      if (!extracted.audioBase64 || !extracted.hasAudioSignal) {
        setDubbingMode('silent');
        const { resolvedDurationSec, analyzed } = await analyzeStoryboardInChunks(
          videoUrl,
          extracted.durationSec || duration || 12,
          signal,
        );
        if (signal.aborted) return;
        const chosenVoiceId =
          preSelectedVoiceId !== 'auto' && voicesById[preSelectedVoiceId]
            ? preSelectedVoiceId
            : voices[0]?.id || '';
        const chosenVoice = voicesById[chosenVoiceId] || voices[0];
        const embeddedSubs = Boolean(analyzed.hasEmbeddedSubtitles);
        setHasEmbeddedSubtitles(embeddedSubs);
        setVoiceDetectState('none');
        setSubtitleDetectState(embeddedSubs ? 'detected' : 'none');
        setShowSubtitles(false);
        setDetectedSourceLang(analyzed.detectedSourceLanguage);
        const nextSpeakers: DetectedSpeaker[] = [
          {
            speakerId: 'narrador',
            speakerLabel: 'Dublador das Legendas',
            assignedVoiceId: chosenVoiceId,
            detectedPitchHz: chosenVoice?.estimatedPitchHz ?? 150,
            vocalSummary: chosenVoice?.vocalSignature || 'Voz selecionada para dublar legendas.',
          },
        ];
        const nextMap = { narrador: chosenVoiceId };
        setSpeakers(nextSpeakers);
        setSpeakerVoiceMap(nextMap);
        const silentSegs: DubSegment[] = analyzed.segments.map((seg, idx) => ({
          id: `seg_${Date.now()}_${idx}`,
          speakerId: 'narrador',
          startTime: seg.startTime,
          endTime: seg.endTime,
          originalText: seg.originalText,
          translatedText: seg.translatedText,
          emotionCue: seg.emotionCue,
          wordTimings: seg.wordTimings,
          status: 'idle',
        }));
        setSegments(silentSegs);
        setSelectedSegmentId(silentSegs[0]?.id ?? null);
        setHasAnalyzedCurrentFile(true);
        if (silentSegs.length === 0) {
          setErrorMsg('Este vídeo não possui áudio com fala nem legendas visíveis na tela.');
          return;
        }
        const extMatch = stagedFile.name.match(/\.[a-z0-9]+$/i);
        setDubbingHistory((prev) => [
          {
            id: `dub_${Date.now()}`,
            name: stagedFile.name,
            targetLanguage,
            durationSec: resolvedDurationSec,
            format: extMatch ? extMatch[0].toLowerCase() : '.mp4',
            mode: 'silent',
            speakerSimilarity,
            status: 'Concluída',
            speakerCount: 1,
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);
        const projId = await persistProjectSnapshot({
          name: stagedFile.name,
          dubbingMode: 'silent',
          detectedSourceLang: analyzed.detectedSourceLanguage,
          hasEmbeddedSubtitles: embeddedSubs,
          durationSec: resolvedDurationSec,
          speakers: nextSpeakers,
          speakerVoiceMap: nextMap,
          segments: silentSegs,
          videoFile: stagedFile,
        });
        const finalResult = await synthesizeSegmentsBatched(
          silentSegs,
          chosenVoice,
          (done, total) => {
            setAnalyzeStage(`Dublando falas em lote (${done} de ${total})...`);
          },
          signal,
        );
        if (projId && finalResult) {
          await persistProjectSnapshot({
            id: projId,
            name: stagedFile.name,
            dubbingMode: 'silent',
            detectedSourceLang: analyzed.detectedSourceLanguage,
            hasEmbeddedSubtitles: embeddedSubs,
            durationSec: resolvedDurationSec,
            speakers: nextSpeakers,
            speakerVoiceMap: nextMap,
            segments: finalResult.segments,
            auditReport: finalResult.report,
            videoFile: stagedFile,
          });
        }
        return;
      }

      const isVideoFileForProbe =
        stagedFile.type.startsWith('video/') ||
        /\.(mp4|mov|webm|mkv|m4v|avi|3gp|ogv)$/i.test(stagedFile.name);
      setAnalyzeStage('Detectando voz, legendas e idioma do vídeo...');
      const previewSheetBase64 = isVideoFileForProbe
        ? await extractQuickVisualProbeSheet(videoUrl, lowCpuModeRef.current ? 4 : 6).catch(() => '')
        : '';
      if (signal.aborted) return;

      let analyzed: AnalyzeVideoResponse;
      if (extracted.originalAudioBuffer && extracted.originalAudioBuffer.duration > 195) {
        const audioChunks = await extractAudioAnalysisChunks(extracted.originalAudioBuffer, 180);
        const mergedSpeakers: AnalyzeVideoResponse['speakers'] = [];
        const mergedSegments: AnalyzeVideoResponse['segments'] = [];
        let primaryLang = 'Desconhecido';
        let anyVoice = false;
        let anySubtitles = false;
        for (let cIdx = 0; cIdx < audioChunks.length; cIdx++) {
          if (signal.aborted) return;
          const chunk = audioChunks[cIdx];
          setAnalyzeStage(`Analisando bloco de áudio ${cIdx + 1} de ${audioChunks.length}...`);
          const cRes = await fetch('/api/dubbing/analyze', {
            method: 'POST',
            headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
            signal,
            body: JSON.stringify({
              audioBase64: chunk.audioBase64,
              mimeType: chunk.mimeType,
              targetLanguage,
              measuredPitchHz: chunk.measuredPitchHz,
              speakerSimilarity,
              previewSheetBase64: cIdx === 0 ? previewSheetBase64 : undefined,
              glossary,
              timingStrategy,
            }),
          });
          const cData = await cRes.json();
          if (!cRes.ok) throw new Error(cData.error || 'Falha ao analisar bloco de áudio.');
          const cAnalyzed = cData as AnalyzeVideoResponse;
          if (cAnalyzed.hasVoice !== false && (cAnalyzed.segments?.length ?? 0) > 0) anyVoice = true;
          if (cAnalyzed.hasEmbeddedSubtitles) anySubtitles = true;
          if (cIdx === 0 && cAnalyzed.detectedSourceLanguage) {
            primaryLang = cAnalyzed.detectedSourceLanguage;
          }
          if (mergedSpeakers.length === 0 && cAnalyzed.speakers?.length) {
            mergedSpeakers.push(...cAnalyzed.speakers);
          }
          for (const seg of cAnalyzed.segments ?? []) {
            mergedSegments.push({
              ...seg,
              startTime: Number((seg.startTime + chunk.startSec).toFixed(2)),
              endTime: Number((seg.endTime + chunk.startSec).toFixed(2)),
            });
          }
        }
        analyzed = {
          detectedSourceLanguage: primaryLang,
          hasVoice: anyVoice && mergedSegments.length > 0,
          hasEmbeddedSubtitles: anySubtitles,
          speakers: mergedSpeakers,
          segments: mergedSegments,
        };
      } else {
        const res = await fetch('/api/dubbing/analyze', {
          method: 'POST',
          headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
          signal,
          body: JSON.stringify({
            audioBase64: extracted.audioBase64,
            mimeType: extracted.mimeType,
            targetLanguage,
            measuredPitchHz: extracted.measuredPitchHz,
            speakerSimilarity,
            previewSheetBase64: previewSheetBase64 || undefined,
            glossary,
            timingStrategy,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Falha ao analisar o áudio do vídeo.');
        }
        analyzed = data as AnalyzeVideoResponse;
      }
      if (signal.aborted) return;

      const confirmedVoice = analyzed.hasVoice !== false && (analyzed.segments?.length ?? 0) > 0;
      const confirmedSubtitles = Boolean(analyzed.hasEmbeddedSubtitles);
      setVoiceDetectState(confirmedVoice ? 'detected' : 'none');
      setSubtitleDetectState(confirmedSubtitles ? 'detected' : 'none');
      setHasEmbeddedSubtitles(confirmedSubtitles);
      setDetectedSourceLang(analyzed.detectedSourceLanguage);

      const createdClones: VoiceCloneProfile[] = [];
      const newMap: Record<string, string> = {};
      const detectedSpeakers: DetectedSpeaker[] = [];
      const shortFileLabel = stagedFile.name.replace(/\.[^/.]+$/, '').slice(0, 18);
      const useCustomPreSelected =
        preSelectedVoiceId !== 'auto' && Boolean(voicesById[preSelectedVoiceId]);

      const rawAnalyzedSpeakers =
        analyzed.speakers.length > 0
          ? analyzed.speakers
          : analyzed.segments.length > 0
            ? [
                {
                  speakerId: analyzed.segments[0]?.speakerId || 'speaker_1',
                  speakerLabel: 'Locutor 1',
                  genderEstimate: 'neutral',
                  estimatedPitchHz: extracted.measuredPitchHz || 145,
                  baseVoice: 'Kore' as const,
                  pitchAdjustmentSemitones: 0,
                  warmthDb: 2,
                  clarityDb: 2,
                  speakingRate: 1.0,
                  vocalSignature: 'Voz detectada automaticamente no vídeo.',
                  stylePrompt: 'Natural, clear, expressive studio narration voice.',
                },
              ]
            : [];

      for (const sp of rawAnalyzedSpeakers) {
        const cloneId = `auto_${Date.now()}_${sp.speakerId}`;
        const cloneProfile: VoiceCloneProfile = {
          id: cloneId,
          name: `${sp.speakerLabel} (${shortFileLabel})`,
          source: 'video-auto',
          baseVoice: sp.baseVoice,
          estimatedPitchHz: sp.estimatedPitchHz,
          pitchAdjustmentSemitones: sp.pitchAdjustmentSemitones,
          warmthDb: sp.warmthDb,
          clarityDb: Math.max(2, sp.clarityDb),
          speakingRate: sp.speakingRate,
          stability: 50,
          similarity: 85,
          styleExaggeration: 35,
          speakerBoost: true,
          vocalSignature: sp.vocalSignature,
          stylePrompt: sp.stylePrompt,
          createdAt: new Date().toISOString(),
        };
        createdClones.push(cloneProfile);

        const assignedId = useCustomPreSelected ? preSelectedVoiceId : cloneId;
        const assignedProfile = useCustomPreSelected ? voicesById[preSelectedVoiceId] : cloneProfile;

        newMap[sp.speakerId] = assignedId;
        detectedSpeakers.push({
          speakerId: sp.speakerId,
          speakerLabel: sp.speakerLabel,
          assignedVoiceId: assignedId,
          detectedPitchHz: assignedProfile.estimatedPitchHz,
          vocalSummary: assignedProfile.vocalSignature,
        });
      }

      if (createdClones.length > 0) {
        const nextVoicesById = { ...voicesByIdRef.current };
        for (const c of createdClones) nextVoicesById[c.id] = c;
        voicesByIdRef.current = nextVoicesById;
        setVoices((prev) => [...createdClones, ...prev]);
      }

      speakerVoiceMapRef.current = newMap;
      setSpeakers(detectedSpeakers);
      setSpeakerVoiceMap(newMap);

      const fallbackSpeakerId = detectedSpeakers[0]?.speakerId || 'narrador';
      const mappedSegments: DubSegment[] = analyzed.segments
        .filter((seg) => Boolean((seg.translatedText || seg.originalText || '').trim()))
        .map((seg, idx) => ({
          id: `seg_${Date.now()}_${idx}`,
          speakerId: newMap[seg.speakerId] ? seg.speakerId : fallbackSpeakerId,
          startTime: seg.startTime,
          endTime: seg.endTime,
          originalText: seg.originalText || seg.translatedText,
          translatedText: seg.translatedText || seg.originalText,
          emotionCue: seg.emotionCue || 'natural and engaging',
          status: 'idle',
        }));
      let finalMapped = mappedSegments;
      let initialAuditReport: DubbingAuditReport | null = null;
      if (mappedSegments.length > 0) {
        setAnalyzeStage('Verificando sincronia e consistência das falas...');
        const auditRes = await runPreDeliveryAuditAndRepair(mappedSegments, {
          skipAudioResynthesis: true,
          resolvedDurationSec: extracted.durationSec || duration || 10,
          signal,
        });
        finalMapped = auditRes.segments;
        initialAuditReport = auditRes.report;
      }
      if (signal.aborted) return;
      setSegments(finalMapped);
      setSelectedSegmentId(finalMapped[0]?.id ?? null);
      setHasAnalyzedCurrentFile(true);

      const extMatch = stagedFile.name.match(/\.[a-z0-9]+$/i);
      setDubbingHistory((prev) => [
        {
          id: `dub_${Date.now()}`,
          name: stagedFile.name,
          targetLanguage,
          durationSec: extracted.durationSec || duration || 10,
          format: extMatch ? extMatch[0].toLowerCase() : '.mp4',
          mode: 'speech',
          speakerSimilarity,
          status: 'Concluída',
          speakerCount: Math.max(1, detectedSpeakers.length),
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);

      const isVideoFile =
        stagedFile.type.startsWith('video/') ||
        /\.(mp4|mov|webm|mkv|m4v|avi|3gp|ogv)$/i.test(stagedFile.name);
      if (mappedSegments.length === 0 && isVideoFile) {
        setDubbingMode('silent');
        const { analyzed: silentAnalyzed } = await analyzeStoryboardInChunks(
          videoUrl,
          extracted.durationSec || duration || 10,
          signal,
        );
        if (signal.aborted) return;
        const embeddedSubs = Boolean(silentAnalyzed.hasEmbeddedSubtitles);
        setHasEmbeddedSubtitles(embeddedSubs);
        setSubtitleDetectState(embeddedSubs ? 'detected' : 'none');
        if (silentAnalyzed.segments?.length) {
          const chosenVoiceId =
            preSelectedVoiceId !== 'auto' && voicesById[preSelectedVoiceId]
              ? preSelectedVoiceId
              : voices[0]?.id || '';
          const chosenVoice = voicesById[chosenVoiceId] || voices[0];
          setShowSubtitles(false);
          setDetectedSourceLang(silentAnalyzed.detectedSourceLanguage);
          setOriginalVolume((curr) => (curr <= 0.16 ? 0.25 : curr));
          const nextSpeakers: DetectedSpeaker[] = [
            {
              speakerId: 'narrador',
              speakerLabel: 'Dublador das Legendas',
              assignedVoiceId: chosenVoiceId,
              detectedPitchHz: chosenVoice?.estimatedPitchHz ?? 150,
              vocalSummary: chosenVoice?.vocalSignature || 'Voz selecionada para dublar legendas.',
            },
          ];
          const nextMap = { narrador: chosenVoiceId };
          setSpeakers(nextSpeakers);
          setSpeakerVoiceMap(nextMap);
          const frameSegs: DubSegment[] = silentAnalyzed.segments.map((seg, idx) => ({
            id: `seg_${Date.now()}_${idx}`,
            speakerId: 'narrador',
            startTime: seg.startTime,
            endTime: seg.endTime,
            originalText: seg.originalText,
            translatedText: seg.translatedText,
            emotionCue: seg.emotionCue,
            wordTimings: seg.wordTimings,
            status: 'idle',
          }));
          setSegments(frameSegs);
          setSelectedSegmentId(frameSegs[0]?.id ?? null);
          const projId = await persistProjectSnapshot({
            name: stagedFile.name,
            dubbingMode: 'silent',
            detectedSourceLang: silentAnalyzed.detectedSourceLanguage,
            hasVoiceDetected: false,
            hasEmbeddedSubtitles: embeddedSubs,
            durationSec: extracted.durationSec || duration || 10,
            speakers: nextSpeakers,
            speakerVoiceMap: nextMap,
            segments: frameSegs,
            videoFile: stagedFile,
          });
          const finalResult = await synthesizeSegmentsBatched(
            frameSegs,
            chosenVoice,
            (done, total) => {
              setAnalyzeStage(`Dublando falas em lote (${done} de ${total})...`);
            },
            signal,
          );
          if (projId && finalResult) {
            await persistProjectSnapshot({
              id: projId,
              name: stagedFile.name,
              dubbingMode: 'silent',
              detectedSourceLang: silentAnalyzed.detectedSourceLanguage,
              hasVoiceDetected: false,
              hasEmbeddedSubtitles: embeddedSubs,
              durationSec: extracted.durationSec || duration || 10,
              speakers: nextSpeakers,
              speakerVoiceMap: nextMap,
              segments: finalResult.segments,
              auditReport: finalResult.report,
              videoFile: stagedFile,
            });
          }
          return;
        }
        setErrorMsg('Nenhuma fala no áudio ou legenda visível na tela foi detectada.');
      } else if (mappedSegments.length === 0) {
        setErrorMsg(
          'Nenhuma fala detectada no áudio. Se o vídeo tiver legendas na tela, selecione "Legenda na Tela / Sem Som".',
        );
      } else {
        await persistProjectSnapshot({
          name: stagedFile.name,
          dubbingMode: 'speech',
          detectedSourceLang: analyzed.detectedSourceLanguage,
          durationSec: extracted.durationSec || duration || 10,
          speakers: detectedSpeakers,
          speakerVoiceMap: newMap,
          segments: finalMapped,
          auditReport: initialAuditReport,
          videoFile: stagedFile,
        });
      }
    } catch (err) {
      if (isAbortError(err) || taskCancelledRef.current) {
        setErrorMsg('Atividade interrompida.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao processar arquivo.');
      }
    } finally {
      setIsAnalyzing(false);
      setAnalyzeStage('');
    }
  };

  const handleRunDemoVideo = async () => {
    const signal = beginAbortableTask();
    setErrorMsg(null);
    setIsCreatingDemo(true);
    try {
      const demoFile = await generateDemoPresentationVideo();
      if (signal.aborted) return;
      setIsCreatingDemo(false);
      await handleSelectMediaFile(demoFile);
    } catch (err) {
      setIsCreatingDemo(false);
      if (isAbortError(err) || taskCancelledRef.current) {
        setErrorMsg('Atividade interrompida.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao criar vídeo de demonstração.');
      }
    }
  };

  const handleListenSpeakerVoice = async (
    speakerId: string,
    voice: VoiceCloneProfile | undefined,
    customText?: string,
  ) => {
    if (!voice) return;
    if (playingSpeakerListenId === speakerId) {
      speakerPreviewRef.current?.stop();
      speakerPreviewRef.current = null;
      setPlayingSpeakerListenId(null);
      return;
    }

    speakerPreviewRef.current?.stop();
    speakerPreviewRef.current = null;
    setPlayingSpeakerListenId(null);
    setLoadingSpeakerListenId(speakerId);

    try {
      const handle = await playVoicePreview({
        voice,
        text: customText,
        targetLanguage,
        onEnded: () => {
          setPlayingSpeakerListenId((curr) => (curr === speakerId ? null : curr));
          speakerPreviewRef.current = null;
        },
      });
      speakerPreviewRef.current = handle;
      setPlayingSpeakerListenId(speakerId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao escutar voz.');
    } finally {
      setLoadingSpeakerListenId((curr) => (curr === speakerId ? null : curr));
    }
  };

  const synthesizeSegment = async (
    seg: DubSegment,
    voiceOverride?: VoiceCloneProfile,
    signal?: AbortSignal,
  ): Promise<{
    ok: boolean;
    audioBase64?: string;
    quotaExhausted?: boolean;
    aborted?: boolean;
    errorMessage?: string;
  }> => {
    if (signal?.aborted) {
      return { ok: false, aborted: true };
    }
    const cleanSpeechText = (seg.translatedText || seg.originalText || '').trim();
    if (!cleanSpeechText) {
      return { ok: false, errorMessage: 'Fala vazia.' };
    }
    const voiceId = speakerVoiceMapRef.current[seg.speakerId];
    const voice = voiceOverride ?? (voiceId ? voicesByIdRef.current[voiceId] : undefined) ?? voices[0];

    setSegments((prev) =>
      prev.map((item) =>
        item.id === seg.id ? { ...item, status: 'generating', errorMessage: undefined } : item,
      ),
    );

    try {
      const requestBody = JSON.stringify({
        text: seg.translatedText,
        targetLanguage,
        voiceProfile: voice
          ? {
              baseVoice: voice.baseVoice,
              stylePrompt: voice.stylePrompt,
              speakingRate: voice.speakingRate,
              pitchAdjustmentSemitones: voice.pitchAdjustmentSemitones,
              warmthDb: voice.warmthDb,
              clarityDb: voice.clarityDb,
              stability: voice.stability ?? 50,
              similarity: voice.similarity ?? 85,
              styleExaggeration: voice.styleExaggeration ?? 35,
              speakerBoost: voice.speakerBoost ?? true,
            }
          : undefined,
        emotionCue: seg.emotionCue,
        direction: seg.direction,
        glossary,
        targetDurationSec: Math.max(0.4, seg.endTime - seg.startTime),
        modelSpeed: 'studio',
      });

      let res: Response | null = null;
      let data: { audioBase64?: string; error?: string } = {};
      const retryDelays = [2500, 5000];
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        if (signal?.aborted) {
          throw new DOMException('Atividade interrompida', 'AbortError');
        }
        res = await fetch('/api/dubbing/synthesize', {
          method: 'POST',
          headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
          signal,
          body: requestBody,
        });
        data = await res.json().catch(() => ({}));
        const isDailyQuota = Boolean(
          data.error && data.error.toLowerCase().includes('cota diária'),
        );
        if ((res.status !== 429 && res.status !== 503) || isDailyQuota) {
          break;
        }
        if (attempt < retryDelays.length) {
          await waitWithSignal(retryDelays[attempt], signal);
        }
      }

      if (!res) throw new Error('Falha de conexão com o sintetizador.');
      if (!res.ok) throw new Error(data.error || 'Erro ao gerar áudio.');

      setSegments((prev) =>
        prev.map((item) =>
          item.id === seg.id
            ? {
                ...item,
                audioBase64: data.audioBase64,
                status: 'ready',
                errorMessage: undefined,
                qcFlagged: false,
                qcReason: undefined,
              }
            : item,
        ),
      );
      return { ok: true, audioBase64: data.audioBase64 };
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        setSegments((prev) =>
          prev.map((item) =>
            item.id === seg.id ? { ...item, status: 'idle', errorMessage: undefined } : item,
          ),
        );
        return { ok: false, aborted: true };
      }
      const msg = err instanceof Error ? err.message : 'Falha na síntese';
      const quotaExhausted =
        msg.toLowerCase().includes('cota diária') ||
        msg.toLowerCase().includes('limite de requisições');
      setSegments((prev) =>
        prev.map((item) =>
          item.id === seg.id ? { ...item, status: 'error', errorMessage: msg } : item,
        ),
      );
      return { ok: false, quotaExhausted, errorMessage: msg };
    }
  };

  const runPreDeliveryAuditAndRepair = async (
    sourceSegments: DubSegment[],
    options?: {
      voiceOverride?: VoiceCloneProfile;
      skipAudioResynthesis?: boolean;
      resolvedDurationSec?: number;
      onStage?: (msg: string) => void;
      signal?: AbortSignal;
    },
  ): Promise<{ segments: DubSegment[]; report: DubbingAuditReport }> => {
    const signal = options?.signal;
    if (signal?.aborted) {
      throw new DOMException('Atividade interrompida', 'AbortError');
    }
    setIsAuditing(true);
    const working: DubSegment[] = [...sourceSegments]
      .map((s) => ({ ...s }))
      .sort((a, b) => a.startTime - b.startTime);

    let normalizedVolumeCount = 0;
    let resynthesizedAudioCount = 0;
    let repairedTimingsCount = 0;
    let repairedTextsCount = 0;

    const brokenAudioIds = new Set<string>();
    const measuredDurationMap = new Map<string, number>();

    try {
      const stageCb = options?.onStage ?? setAnalyzeStage;
      stageCb('Verificando qualidade de áudio, legenda e sincronia antes da entrega...');

      const ctx = getOrCreateAudioCtx();

      if (!options?.skipAudioResynthesis) {
        const pitchSamplesBySpeaker = new Map<string, Array<{ segId: string; pitchHz: number }>>();
        let anyNormalized = false;
        const batchStep = lowCpuModeRef.current ? 2 : 6;
        for (let i = 0; i < working.length; i += batchStep) {
          if (signal?.aborted) throw new DOMException('Atividade interrompida', 'AbortError');
          const batch = working.slice(i, i + batchStep);
          await Promise.all(
            batch.map(async (seg) => {
              if (seg.status === 'ready' && seg.audioBase64) {
                const check = await inspectAndNormalizeSegmentAudio(seg.audioBase64, ctx);
                if (!check.ok || check.needsResynthesis) {
                  brokenAudioIds.add(seg.id);
                } else {
                  measuredDurationMap.set(seg.id, check.durationSec);
                  seg.audioDurationSec = check.durationSec;
                  const arr = pitchSamplesBySpeaker.get(seg.speakerId) ?? [];
                  arr.push({ segId: seg.id, pitchHz: check.measuredPitchHz });
                  pitchSamplesBySpeaker.set(seg.speakerId, arr);
                  if (check.wasNormalized && check.normalizedBase64) {
                    seg.audioBase64 = check.normalizedBase64;
                    normalizedVolumeCount++;
                    anyNormalized = true;
                  }
                }
              } else {
                brokenAudioIds.add(seg.id);
              }
            }),
          );
          if (lowCpuModeRef.current) {
            await new Promise((r) => window.setTimeout(r, 0));
          }
        }
        if (anyNormalized) {
          decodedCacheRef.current.clear();
          preparedCacheRef.current.clear();
        }

        for (const [, samples] of pitchSamplesBySpeaker.entries()) {
          if (samples.length < 3) continue;
          const sortedHz = [...samples.map((x) => x.pitchHz)].sort((a, b) => a - b);
          const medianHz = sortedHz[Math.floor(sortedHz.length / 2)];
          for (const sample of samples) {
            const ratio = Math.abs(sample.pitchHz - medianHz) / Math.max(70, medianHz);
            const crossesGender =
              (medianHz <= 145 && sample.pitchHz >= 188) ||
              (medianHz >= 185 && sample.pitchHz <= 135);
            if (ratio > 0.38 || crossesGender) {
              brokenAudioIds.add(sample.segId);
            }
          }
        }
      }

      if (signal?.aborted) throw new DOMException('Atividade interrompida', 'AbortError');

      const effectiveDur =
        options?.resolvedDurationSec || duration || working[working.length - 1]?.endTime || 10;
      const auditPayload = working.map((seg, idx) => {
        const nextStart = working[idx + 1]?.startTime;
        const slotDurationSec =
          typeof nextStart === 'number' && nextStart > seg.startTime
            ? Math.max(0.35, nextStart - seg.startTime - 0.025)
            : Math.max(0.4, seg.endTime - seg.startTime + 0.18);
        return {
          id: seg.id,
          startTime: seg.startTime,
          endTime: seg.endTime,
          slotDurationSec,
          originalText: seg.originalText,
          translatedText: seg.translatedText,
          emotionCue: seg.emotionCue,
          measuredAudioSec: measuredDurationMap.get(seg.id),
          audioSilentOrBroken: brokenAudioIds.has(seg.id),
        };
      });

      const hasTimingOverlap = working.some((s, idx) => {
        if (s.startTime < 0 || s.endTime > effectiveDur + 0.05) return true;
        return idx > 0 && s.startTime < working[idx - 1].endTime - 0.01;
      });
      const hasSuspiciousTextOrOverflow = auditPayload.some((p) => {
        const txt = (p.translatedText || '').trim();
        const words = txt.split(/\s+/).filter(Boolean).length;
        const overflow =
          typeof p.measuredAudioSec === 'number' &&
          p.measuredAudioSec > 0 &&
          p.measuredAudioSec > p.slotDurationSec * 1.12;
        const dense = words / Math.max(0.4, p.slotDurationSec) > 3.1 && words > 4;
        const dirtyTag = /\[[^\]]{1,24}\]|\([^)]{1,24}\)/.test(txt);
        const stutter = /(^|[^\p{L}])(\p{L}{2,})\s+\2(?=$|[^\p{L}])/iu.test(txt);
        return !txt || overflow || dense || dirtyTag || stutter || Boolean(p.audioSilentOrBroken);
      });

      const repairedTextIds = new Set<string>();
      if (hasTimingOverlap || hasSuspiciousTextOrOverflow) {
        try {
          const auditRes = await fetch('/api/dubbing/audit-repair', {
            method: 'POST',
            headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
            signal,
            body: JSON.stringify({
              segments: auditPayload,
              targetLanguage,
              durationSec: effectiveDur,
              hasEmbeddedSubtitles,
              glossary,
              timingStrategy,
            }),
          });
          if (auditRes.ok) {
            const auditData = (await auditRes.json()) as {
              repairs?: Array<{
                id: string;
                translatedText: string;
                startTime: number;
                endTime: number;
                reason: string;
              }>;
              timingRepairsCount?: number;
              textRepairsCount?: number;
            };
            repairedTimingsCount = auditData.timingRepairsCount ?? 0;
            repairedTextsCount = auditData.textRepairsCount ?? 0;

            if (auditData.repairs?.length) {
              const repairMap = new Map(auditData.repairs.map((r) => [r.id, r]));
              for (let i = 0; i < working.length; i++) {
                const r = repairMap.get(working[i].id);
                if (!r) continue;
                const prevText = working[i].translatedText.trim();
                if (r.translatedText && r.translatedText.trim() !== prevText) {
                  working[i].translatedText = r.translatedText.trim();
                  repairedTextIds.add(working[i].id);
                }
                working[i].startTime = r.startTime;
                working[i].endTime = r.endTime;
              }
              decodedCacheRef.current.clear();
              preparedCacheRef.current.clear();
            }
          }
        } catch (err) {
          if (isAbortError(err) || signal?.aborted) {
            throw new DOMException('Atividade interrompida', 'AbortError');
          }
        }
      }

      if (!options?.skipAudioResynthesis) {
        const toResynthesize = working.filter(
          (s) => brokenAudioIds.has(s.id) || repairedTextIds.has(s.id),
        );
        if (toResynthesize.length > 0) {
          for (let rIdx = 0; rIdx < toResynthesize.length; rIdx++) {
            if (signal?.aborted) throw new DOMException('Atividade interrompida', 'AbortError');
            const targetSeg = toResynthesize[rIdx];
            stageCb(
              `Corrigindo ${rIdx + 1} de ${toResynthesize.length} trecho(s) automaticamente antes da entrega...`,
            );
            const outcome = await synthesizeSegment(targetSeg, options?.voiceOverride, signal);
            if (outcome.aborted) {
              throw new DOMException('Atividade interrompida', 'AbortError');
            }
            if (outcome.ok && outcome.audioBase64) {
              resynthesizedAudioCount++;
              const recheck = await inspectAndNormalizeSegmentAudio(outcome.audioBase64, ctx);
              targetSeg.audioBase64 =
                recheck.wasNormalized && recheck.normalizedBase64
                  ? recheck.normalizedBase64
                  : outcome.audioBase64;
              targetSeg.audioDurationSec = recheck.durationSec || undefined;
              targetSeg.status = 'ready';
              targetSeg.errorMessage = undefined;
            } else if (outcome.quotaExhausted) {
              break;
            }
          }
        }
      }

      const readyFinal = working.filter(
        (s) => s.status === 'ready' && Boolean(s.audioBase64),
      ).length;
      const warningsCount = options?.skipAudioResynthesis
        ? 0
        : working.filter((s) => s.status !== 'ready' || !s.audioBase64).length;

      const totalFixes =
        repairedTimingsCount +
        repairedTextsCount +
        resynthesizedAudioCount +
        normalizedVolumeCount;

      const summary =
        totalFixes === 0 && warningsCount === 0
          ? `Verificado antes da entrega: ${working.length} trecho(s) aprovados sem erros.`
          : warningsCount === 0
            ? `Verificado e corrigido automaticamente: ${repairedTextsCount} texto(s), ${repairedTimingsCount} tempo(s), ${resynthesizedAudioCount} áudio(s) e ${normalizedVolumeCount} volume(s).`
            : `Auditoria concluída com ${readyFinal}/${working.length} trechos prontos (${totalFixes} correções aplicadas).`;

      const report: DubbingAuditReport = {
        checkedCount: working.length,
        passedCount: options?.skipAudioResynthesis ? working.length : readyFinal,
        repairedTimingsCount,
        repairedTextsCount,
        resynthesizedAudioCount,
        normalizedVolumeCount,
        remainingWarnings: warningsCount,
        summary,
        completedAt: new Date().toISOString(),
      };

      setSegments(working);
      setAuditReport(report);
      return { segments: working, report };
    } finally {
      setIsAuditing(false);
    }
  };

  const synthesizeSegmentsBatched = async (
    targetSegments: DubSegment[],
    voiceOverride?: VoiceCloneProfile,
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<{ segments: DubSegment[]; report: DubbingAuditReport } | null> => {
    const workingSnapshot = targetSegments.map((s) => ({ ...s }));
    const pending = workingSnapshot.filter(
      (s) => !(s.status === 'ready' && s.audioBase64) && Boolean((s.translatedText || '').trim()),
    );

    if (pending.length > 0) {
      let completed = 0;
      let quotaHit = false;
      let quotaErrorMsg = '';

      onProgress?.(0, pending.length);

      const failedQueue: DubSegment[] = [];
      const concurrency = lowCpuModeRef.current ? 1 : 3;
      for (let i = 0; i < pending.length; i += concurrency) {
        if (quotaHit || signal?.aborted) break;
        const chunk = pending.slice(i, i + concurrency);
        await Promise.all(
          chunk.map(async (seg) => {
            const outcome = await synthesizeSegment(seg, voiceOverride, signal);
            if (outcome.aborted) {
              throw new DOMException('Atividade interrompida', 'AbortError');
            }
            if (outcome.ok && outcome.audioBase64) {
              seg.audioBase64 = outcome.audioBase64;
              seg.status = 'ready';
              seg.errorMessage = undefined;
              completed += 1;
              onProgress?.(completed, pending.length);
            } else if (outcome.quotaExhausted) {
              quotaHit = true;
              quotaErrorMsg = outcome.errorMessage || 'Cota diária gratuita de voz atingida.';
            } else {
              failedQueue.push(seg);
            }
          }),
        );
      }

      if (signal?.aborted) {
        throw new DOMException('Atividade interrompida', 'AbortError');
      }

      if (!quotaHit && failedQueue.length > 0) {
        for (const retrySeg of failedQueue) {
          if (signal?.aborted) throw new DOMException('Atividade interrompida', 'AbortError');
          await waitWithSignal(1400, signal);
          const outcome = await synthesizeSegment(retrySeg, voiceOverride, signal);
          if (outcome.aborted) {
            throw new DOMException('Atividade interrompida', 'AbortError');
          }
          if (outcome.ok && outcome.audioBase64) {
            retrySeg.audioBase64 = outcome.audioBase64;
            retrySeg.status = 'ready';
            retrySeg.errorMessage = undefined;
            completed += 1;
            onProgress?.(completed, pending.length);
          } else if (outcome.quotaExhausted) {
            quotaHit = true;
            quotaErrorMsg = outcome.errorMessage || 'Cota diária gratuita de voz atingida.';
            break;
          }
        }
      }

      if (quotaHit && quotaErrorMsg) {
        setErrorMsg(quotaErrorMsg);
        return null;
      }
    }

    if (signal?.aborted) {
      throw new DOMException('Atividade interrompida', 'AbortError');
    }

    return await runPreDeliveryAuditAndRepair(workingSnapshot, {
      voiceOverride,
      onStage: (msg) => setAnalyzeStage(msg),
      signal,
    });
  };

  const handleDubAll = async (forceRegenerate = false, onlyIds?: Set<string>) => {
    if (segments.length === 0) return;
    const signal = beginAbortableTask();
    setIsBatchDubbing(true);
    setErrorMsg(null);
    let sourceSegs = segments;
    if (forceRegenerate) {
      decodedCacheRef.current.clear();
      preparedCacheRef.current.clear();
      sourceSegs = segments.map((s) =>
        !onlyIds || onlyIds.has(s.id)
          ? {
              ...s,
              status: 'idle',
              audioBase64: undefined,
              errorMessage: undefined,
            }
          : s,
      );
      setSegments(sourceSegs);
    }
    try {
      const targetSegs = onlyIds
        ? sourceSegs.filter((s) => onlyIds.has(s.id))
        : sourceSegs;
      if (onlyIds) {
        for (const seg of targetSegs) {
          if (signal.aborted) break;
          await synthesizeSegment(seg, undefined, signal);
        }
      } else {
        const result = await synthesizeSegmentsBatched(sourceSegs, undefined, undefined, signal);
        if (result && !signal.aborted) {
          await persistProjectSnapshot({
            segments: result.segments,
            auditReport: result.report,
          });
        }
      }
    } catch (err) {
      if (isAbortError(err) || taskCancelledRef.current) {
        setErrorMsg('Atividade interrompida.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Falha ao dublar segmentos.');
      }
    } finally {
      setIsBatchDubbing(false);
      setAnalyzeStage('');
    }
  };

  const handleRetranslate = async (newLang: TargetLanguageCode, overrideStrategy?: TimingFitStrategy) => {
    const activeStrategy = overrideStrategy ?? timingStrategy;
    setTargetLanguage(newLang);
    if (segments.length === 0) return;

    const signal = beginAbortableTask();
    setIsRetranslating(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/dubbing/retranslate', {
        method: 'POST',
        headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
        signal,
        body: JSON.stringify({
          segments: segments.map((s) => ({
            id: s.id,
            originalText: s.originalText,
            startTime: s.startTime,
            endTime: s.endTime,
            emotionCue: s.emotionCue,
          })),
          targetLanguage: newLang,
          glossary,
          timingStrategy: activeStrategy,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao retraduzir falas.');

      const map = new Map<string, string>(
        (data.segments as Array<{ id: string; translatedText: string }>).map((x) => [
          x.id,
          x.translatedText,
        ]),
      );

      const updatedSegs: DubSegment[] = segments.map((s) => ({
        ...s,
        translatedText: map.get(s.id) ?? s.translatedText,
        status: 'idle',
        audioBase64: undefined,
      }));
      commitSegmentsWithHistory(updatedSegs);
      await persistProjectSnapshot({
        targetLanguage: newLang,
        timingStrategy: activeStrategy,
        segments: updatedSegs,
      });
    } catch (err) {
      if (isAbortError(err) || taskCancelledRef.current) {
        setErrorMsg('Atividade interrompida.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao alterar idioma.');
      }
    } finally {
      setIsRetranslating(false);
    }
  };

  useEffect(() => {
    if (pendingAiRetranslateLang && segments.length > 0 && !isRetranslating) {
      const lang = pendingAiRetranslateLang;
      setPendingAiRetranslateLang(null);
      handleRetranslate(lang);
    }
  }, [pendingAiRetranslateLang, segments.length, isRetranslating]);

  useEffect(() => {
    if (pendingAiDubTrigger && segments.length > 0 && !isBatchDubbing && !isRetranslating) {
      setPendingAiDubTrigger(false);
      handleDubAll(true);
    }
  }, [pendingAiDubTrigger, segments.length, isBatchDubbing, isRetranslating]);

  useEffect(() => {
    if (pendingAiAutoAnalyze && stagedFile && videoUrl && !isAnalyzing) {
      setPendingAiAutoAnalyze(false);
      handleStartVideoAnalysis();
    }
  }, [pendingAiAutoAnalyze, stagedFile, videoUrl, isAnalyzing]);

  const handleInsertClipIntoVideo = useCallback(
    (clip: GeneratedAudioClip) => {
      const estDur = Math.max(2, Math.min(14, clip.script.split(/\s+/).length / 2.2));
      const speakerId = speakers[0]?.speakerId || 'narrador';
      commitSegmentsWithHistory((prev) => {
        const lastEnd = prev.length > 0 ? prev[prev.length - 1].endTime : 0;
        const start = Number((lastEnd > 0 ? lastEnd + 0.2 : 0).toFixed(1));
        const end = Number((start + estDur).toFixed(1));
        const newSeg: DubSegment = {
          id: `seg_ai_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          speakerId,
          startTime: start,
          endTime: end,
          originalText: `[Áudio IA: ${clip.title}]`,
          translatedText: clip.script,
          emotionCue: clip.emotionCue,
          audioBase64: clip.audioBase64,
          status: 'ready',
        };
        setSelectedSegmentId(newSeg.id);
        return [...prev, newSeg];
      });
      if (clip.voiceId && speakers.length === 0) {
        setSpeakers([
          {
            speakerId: 'narrador',
            speakerLabel: 'Narrador Principal',
            assignedVoiceId: clip.voiceId,
            detectedPitchHz: 150,
            vocalSummary: clip.voiceName,
          },
        ]);
        setSpeakerVoiceMap({ narrador: clip.voiceId });
      }
      setHasAnalyzedCurrentFile(true);
      navigateToView({ tab: 'studio' });
    },
    [speakers, navigateToView, commitSegmentsWithHistory],
  );

  // Timeline / Segment Pro Actions
  const handleUpdateSegmentTiming = useCallback(
    (segmentId: string, nextStart: number, nextEnd: number) => {
      preparedCacheRef.current.clear();
      commitSegmentsWithHistory((prev) =>
        prev.map((s) =>
          s.id === segmentId
            ? {
                ...s,
                startTime: Number(nextStart.toFixed(2)),
                endTime: Number(nextEnd.toFixed(2)),
              }
            : s,
        ),
      );
    },
    [commitSegmentsWithHistory],
  );

  const handleSplitSegment = useCallback(
    (segId: string) => {
      const target = segmentsRef.current.find((s) => s.id === segId);
      if (!target) return;
      const pair = splitSegmentAtMidpoint(target);
      if (!pair) {
        setErrorMsg('Esta fala é curta demais para ser dividida (mínimo 0,5s).');
        return;
      }
      preparedCacheRef.current.clear();
      commitSegmentsWithHistory((prev) =>
        prev.flatMap((s) => (s.id === segId ? [pair[0], pair[1]] : [s])),
      );
      setSelectedSegmentId(pair[0].id);
    },
    [commitSegmentsWithHistory],
  );

  const handleMergeSelected = useCallback(() => {
    const picked = segmentsRef.current.filter((s) => selectedSegmentIds.has(s.id));
    if (picked.length < 2) return;
    const merged = mergeDubSegments(picked);
    if (!merged) return;
    preparedCacheRef.current.clear();
    commitSegmentsWithHistory((prev) => {
      const firstIdx = prev.findIndex((s) => selectedSegmentIds.has(s.id));
      const remaining = prev.filter((s) => !selectedSegmentIds.has(s.id));
      remaining.splice(Math.max(0, firstIdx), 0, merged);
      return remaining;
    });
    setSelectedSegmentIds(new Set());
    setSelectedSegmentId(merged.id);
  }, [commitSegmentsWithHistory, selectedSegmentIds]);

  const handleDeleteSegments = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      commitSegmentsWithHistory((prev) => prev.filter((s) => !idSet.has(s.id)));
      setSelectedSegmentIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      if (selectedSegmentId && idSet.has(selectedSegmentId)) {
        setSelectedSegmentId(null);
      }
    },
    [commitSegmentsWithHistory, selectedSegmentId],
  );

  const handleApplyPastedTranslation = useCallback(
    (rows: PasteMappingRow[]) => {
      const map = new Map(rows.filter((r) => r.matched && r.after.trim()).map((r) => [r.segmentId, r.after.trim()]));
      if (map.size === 0) {
        setShowPasteModal(false);
        return;
      }
      preparedCacheRef.current.clear();
      commitSegmentsWithHistory((prev) =>
        prev.map((s) =>
          map.has(s.id)
            ? {
                ...s,
                translatedText: map.get(s.id)!,
                status: 'idle',
                audioBase64: undefined,
                audioDurationSec: undefined,
              }
            : s,
        ),
      );
      setShowPasteModal(false);
    },
    [commitSegmentsWithHistory],
  );

  const handleAssignSpeakerVoice = useCallback(
    async (speakerId: string, newVoiceId: string) => {
      const nextMap = {
        ...speakerVoiceMapRef.current,
        [speakerId]: newVoiceId,
      };
      speakerVoiceMapRef.current = nextMap;
      setSpeakerVoiceMap(nextMap);
      decodedCacheRef.current.clear();
      preparedCacheRef.current.clear();

      const speakerSegs = segmentsRef.current.filter((s) => s.speakerId === speakerId);
      if (speakerSegs.length === 0) return;

      const updatedSegs = segmentsRef.current.map((s) =>
        s.speakerId === speakerId
          ? {
              ...s,
              status: 'idle' as const,
              audioBase64: undefined,
              errorMessage: undefined,
            }
          : s,
      );
      setSegments(updatedSegs);

      const signal = beginAbortableTask();
      setIsBatchDubbing(true);
      setErrorMsg(null);
      try {
        const res = await synthesizeSegmentsBatched(
          updatedSegs,
          undefined,
          (done, total) => setAnalyzeStage(`Re-dublando com nova voz (${done} de ${total})...`),
          signal,
        );
        if (res && !signal.aborted) {
          await persistProjectSnapshot({
            speakerVoiceMap: nextMap,
            segments: res.segments,
            auditReport: res.report,
          });
        }
      } catch (err) {
        if (!isAbortError(err)) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Falha ao atualizar a voz do locutor.',
          );
        }
      } finally {
        setIsBatchDubbing(false);
        setAnalyzeStage('');
      }
    },
    [beginAbortableTask, persistProjectSnapshot],
  );

  // Find & Replace matching
  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    return segments
      .filter(
        (s) =>
          s.translatedText.toLowerCase().includes(q) ||
          s.originalText.toLowerCase().includes(q),
      )
      .map((s) => s.id);
  }, [segments, findQuery]);

  const jumpToMatch = useCallback(
    (idx: number) => {
      if (findMatches.length === 0) return;
      const safeIdx = ((idx % findMatches.length) + findMatches.length) % findMatches.length;
      setFindMatchIdx(safeIdx);
      const id = findMatches[safeIdx];
      setSelectedSegmentId(id);
      const seg = segmentsRef.current.find((s) => s.id === id);
      if (seg) void handleSeek(seg.startTime);
    },
    [findMatches, handleSeek],
  );

  const handleReplaceOne = useCallback(() => {
    const q = findQuery.trim();
    if (!q || findMatches.length === 0) return;
    const safeIdx = findMatchIdx % findMatches.length;
    const targetId = findMatches[safeIdx];
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    commitSegmentsWithHistory((prev) =>
      prev.map((s) =>
        s.id === targetId
          ? {
              ...s,
              translatedText: s.translatedText.replace(regex, findReplacement),
              status: 'idle',
              audioBase64: undefined,
            }
          : s,
      ),
    );
  }, [findQuery, findReplacement, findMatches, findMatchIdx, commitSegmentsWithHistory]);

  const handleReplaceAll = useCallback(() => {
    const q = findQuery.trim();
    if (!q || findMatches.length === 0) return;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'gi');
    const matchSet = new Set(findMatches);
    commitSegmentsWithHistory((prev) =>
      prev.map((s) =>
        matchSet.has(s.id)
          ? {
              ...s,
              translatedText: s.translatedText.replace(regex, findReplacement),
              status: 'idle',
              audioBase64: undefined,
            }
          : s,
      ),
    );
  }, [findQuery, findReplacement, findMatches, commitSegmentsWithHistory]);

  // Keyboard shortcuts for Studio workflow
  useEffect(() => {
    if (activeTab !== 'studio' || !videoUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (showFindBar) setShowFindBar(false);
        if (showPasteModal) setShowPasteModal(false);
        if (showGlossaryModal) setShowGlossaryModal(false);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFindBar(true);
        return;
      }

      if (inInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedSegmentId) {
        e.preventDefault();
        handleSplitSegment(selectedSegmentId);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm' && selectedSegmentIds.size >= 2) {
        e.preventDefault();
        handleMergeSelected();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    videoUrl,
    showFindBar,
    showPasteModal,
    showGlossaryModal,
    selectedSegmentId,
    selectedSegmentIds,
    handleUndo,
    handleRedo,
    handleSplitSegment,
    handleMergeSelected,
  ]);

  const handleSendAssistantCommand = useCallback(
    async (
      message: string,
      history: Array<{ role: 'user' | 'assistant'; text: string }>,
      attachments: ClientAssistantAttachment[] = [],
    ): Promise<AssistantResponsePayload> => {
      const attachmentPayload = attachments.map((att) => ({
        id: att.id,
        name: att.name,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        kind: att.kind,
        base64Data: att.base64Data,
        textContent: att.textContent,
      }));

      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: getStudioRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          message,
          history,
          attachments: attachmentPayload,
          appContext: {
            activeTab,
            targetLanguage,
            dubbingMode,
            hasVideo: Boolean(videoUrl),
            videoDurationSec: duration,
            videoFileName,
            customization,
            voices,
            segments: segments.map((s) => ({
              id: s.id,
              startTime: s.startTime,
              endTime: s.endTime,
              originalText: s.originalText,
              translatedText: s.translatedText,
              status: s.status,
            })),
          },
        }),
      });

      const data = (await res.json()) as AssistantResponsePayload & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao executar comando do assistente.');
      }

      if (data.uiUpdates) {
        const { resetTheme, ...rest } = data.uiUpdates;
        handleUpdateCustomization(rest, resetTheme);
      }

      if (data.createdVoices?.length) {
        setVoices((prev) => [...(data.createdVoices ?? []), ...prev]);
      }

      if (data.refinedVoices?.length) {
        const refinedMap = new Map(data.refinedVoices.map((v) => [v.id, v]));
        setVoices((prev) => prev.map((v) => refinedMap.get(v.id) ?? v));
      }

      if (data.generatedAudios?.length) {
        handleAddGeneratedClips(data.generatedAudios);
      }

      if (data.studioUpdates) {
        const su = data.studioUpdates;
        if (su.targetLanguage) setTargetLanguage(su.targetLanguage);
        if (su.dubbingMode) setDubbingMode(su.dubbingMode);
        if (typeof su.originalVolume === 'number') setOriginalVolume(su.originalVolume);
        if (typeof su.dubbedVolume === 'number') setDubbedVolume(su.dubbedVolume);
        if (typeof su.showSubtitles === 'boolean') setShowSubtitles(su.showSubtitles);
        if (su.assignVoiceIdToAll) {
          const vid = su.assignVoiceIdToAll;
          setPreSelectedVoiceId(vid);
          decodedCacheRef.current.clear();
          preparedCacheRef.current.clear();
          const nextMap: Record<string, string> = { ...speakerVoiceMapRef.current };
          for (const sp of speakers) nextMap[sp.speakerId] = vid;
          if (Object.keys(nextMap).length === 0) nextMap.narrador = vid;
          speakerVoiceMapRef.current = nextMap;
          setSpeakerVoiceMap(nextMap);
          setSegments((prev) =>
            prev.map((s) => ({
              ...s,
              status: 'idle',
              audioBase64: undefined,
              errorMessage: undefined,
            })),
          );
        }
        if (su.openAttachedMediaInStudio) {
          const mediaAtt = attachments.find(
            (a) => (a.kind === 'video' || a.kind === 'audio') && Boolean(a.rawFile),
          );
          if (mediaAtt?.rawFile) {
            await selectMediaFileRef.current(mediaAtt.rawFile);
          }
        }
        if (su.navigateTab || su.voiceMode || su.effectsTool || su.visualMode) {
          if (!su.openAttachedMediaInStudio) {
            navigateToView({
              tab: su.navigateTab ?? activeTab,
              voiceMode: su.voiceMode,
              voiceTtsSub: su.voiceTtsSub,
              effectsTool: su.effectsTool,
              visualMode: su.visualMode,
            });
          } else {
            if (su.voiceMode) setVoiceInitialMode(su.voiceMode);
            if (su.voiceTtsSub) setVoiceInitialTtsSub(su.voiceTtsSub);
            if (su.effectsTool) setEffectsInitialTool(su.effectsTool);
            if (su.visualMode) setVisualInitialMode(su.visualMode);
          }
        }
      }

      if (data.generatedSfx && data.generatedSfx.length > 0) {
        const newVideoSfx: VideoSfxCue[] = [];
        const standaloneSfxClips: GeneratedAudioClip[] = [];
        for (const item of data.generatedSfx) {
          let b64 = item.audioBase64;
          let mime = item.mimeType || 'audio/wav';
          let dur = item.durationSec;
          if (!b64 && item.recipe) {
            const rendered = await renderSfxWav(item.recipe);
            b64 = rendered.base64Wav;
            mime = 'audio/wav';
            dur = item.recipe.totalDurationSec;
          }
          if (b64 && item.applyToVideoAtSec !== undefined) {
            newVideoSfx.push({
              id: item.id,
              title: item.title,
              prompt: item.prompt,
              startTime: item.applyToVideoAtSec,
              durationSec: dur,
              volume: 0.9,
              base64Audio: b64,
              mimeType: mime,
              engine: item.engine,
              status: 'ready',
            });
          } else if (b64) {
            standaloneSfxClips.push({
              id: item.id,
              title: `SFX: ${item.title}`,
              script: item.prompt,
              language: targetLanguage,
              voiceId: '',
              voiceName: 'Efeito Sonoro IA',
              baseVoice: 'Kore',
              pitchAdjustmentSemitones: 0,
              warmthDb: 0,
              clarityDb: 0,
              speakingRate: 1,
              audioBase64: b64,
              emotionCue: 'sfx',
              createdAt: new Date().toISOString(),
            });
          }
        }
        if (standaloneSfxClips.length > 0) {
          handleAddGeneratedClips(standaloneSfxClips);
        }
        if (newVideoSfx.length > 0) {
          const mergedCues = [...videoSfxCues, ...newVideoSfx].sort((a, b) => a.startTime - b.startTime);
          setVideoSfxCues(mergedCues);
          await persistProjectSnapshot({ sfxCues: mergedCues });
        }
      }

      if (data.generatedMusic) {
        try {
          const rendered = await renderMusicWav(data.generatedMusic);
          const track: BackgroundMusicTrack = {
            id: `music_${Date.now()}`,
            title: data.generatedMusic.title,
            base64Audio: rendered.base64Wav,
            mimeType: 'audio/wav',
            durationSec: data.generatedMusic.totalDurationSec,
          };
          setBackgroundMusicTrack(track);
          await persistProjectSnapshot({ backgroundMusicTrack: track });
        } catch {
          // Ignore non-fatal music synth error in chat
        }
      }

      if (data.generatedVisual) {
        setAiVisualRecipe(data.generatedVisual);
      }

      if (data.cueOperations?.length) {
        for (const op of data.cueOperations) {
          if (op.insertAudioClipsIntoTimeline && data.generatedAudios?.length) {
            const lastClip = data.generatedAudios[data.generatedAudios.length - 1];
            handleInsertClipIntoVideo(lastClip);
          } else if (op.mode === 'replace') {
            const mapped: DubSegment[] = op.cues.map((c, idx) => ({
              id: c.id || `seg_ai_${Date.now()}_${idx}`,
              speakerId: c.speakerId || speakers[0]?.speakerId || 'narrador',
              startTime: c.startTime,
              endTime: c.endTime,
              originalText: c.originalText,
              translatedText: c.translatedText,
              emotionCue: c.emotionCue,
              status: 'idle',
            }));
            commitSegmentsWithHistory(mapped);
            setSelectedSegmentId(mapped[0]?.id ?? null);
            setHasAnalyzedCurrentFile(true);
          } else if (op.mode === 'append') {
            const mapped: DubSegment[] = op.cues.map((c, idx) => ({
              id: c.id || `seg_ai_${Date.now()}_${idx}`,
              speakerId: c.speakerId || speakers[0]?.speakerId || 'narrador',
              startTime: c.startTime,
              endTime: c.endTime,
              originalText: c.originalText,
              translatedText: c.translatedText,
              emotionCue: c.emotionCue,
              status: 'idle',
            }));
            commitSegmentsWithHistory((prev) => [...prev, ...mapped]);
            setHasAnalyzedCurrentFile(true);
          } else if (op.mode === 'update') {
            const byId = new Map(op.cues.filter((c) => c.id).map((c) => [c.id!, c]));
            commitSegmentsWithHistory((prev) =>
              prev.map((seg) => {
                const patch = byId.get(seg.id);
                if (!patch) return seg;
                return {
                  ...seg,
                  startTime: patch.startTime ?? seg.startTime,
                  endTime: patch.endTime ?? seg.endTime,
                  translatedText: patch.translatedText ?? seg.translatedText,
                  emotionCue: patch.emotionCue ?? seg.emotionCue,
                  status: 'idle',
                };
              }),
            );
          }
        }
      }

      if (data.studioUpdates?.autoStartAnalyzeAndDub) {
        setPendingAiAutoAnalyze(true);
      }
      if (data.studioUpdates?.triggerRetranslate) {
        setPendingAiRetranslateLang(data.studioUpdates.targetLanguage ?? targetLanguage);
      }
      if (data.studioUpdates?.triggerDubAll) {
        setPendingAiDubTrigger(true);
      }

      return data;
    },
    [
      activeTab,
      targetLanguage,
      dubbingMode,
      videoUrl,
      duration,
      videoFileName,
      customization,
      voices,
      segments,
      speakers,
      videoSfxCues,
      handleUpdateCustomization,
      handleInsertClipIntoVideo,
      handleAddGeneratedClips,
      persistProjectSnapshot,
      commitSegmentsWithHistory,
      navigateToView,
    ],
  );

  const submitAssistantTurn = useCallback(
    async (
      message: string,
      attachments: ClientAssistantAttachment[] = [],
    ): Promise<AssistantResponsePayload> => {
      const trimmed = message.trim();
      const displayText =
        trimmed ||
        (attachments.length > 0
          ? `Analise ${attachments.length === 1 ? 'o arquivo importado' : 'os arquivos importados'}.`
          : '');
      const userTurn: AssistantChatTurn = {
        id: `u_${Date.now()}`,
        role: 'user',
        text: displayText,
        attachments:
          attachments.length > 0
            ? attachments.map((a) => ({
                name: a.name,
                mimeType: a.mimeType,
                kind: a.kind,
                sizeBytes: a.sizeBytes,
              }))
            : undefined,
      };
      const recentHistory = [...aiTurnsRef.current, userTurn]
        .slice(-8)
        .map((t) => ({ role: t.role, text: t.text }));

      setAiTurns((prev) => [...prev, userTurn]);
      setIsSendingAiCommand(true);
      try {
        const result = await handleSendAssistantCommand(trimmed, recentHistory, attachments);
        setAiTurns((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: result.reply,
            executedLabels: result.executedLabels,
          },
        ]);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao conversar com o assistente.';
        setAiTurns((prev) => [
          ...prev,
          {
            id: `e_${Date.now()}`,
            role: 'assistant',
            text: `Não consegui concluir esse pedido: ${msg}`,
          },
        ]);
        throw err;
      } finally {
        setIsSendingAiCommand(false);
      }
    },
    [handleSendAssistantCommand],
  );

  const activeSubtitle = useMemo(() => {
    return segments.find((s) => currentTime >= s.startTime && currentTime <= s.endTime);
  }, [segments, currentTime]);

  const readyCount = segments.filter((s) => s.status === 'ready').length;

  const issueSegments = useMemo(() => {
    return segments.filter((seg, idx) => {
      const diag = computeSegmentFitDiagnostics(
        seg,
        voicesById[speakerVoiceMap[seg.speakerId]],
        segments[idx + 1]?.startTime,
      );
      return (
        diag.severity === 'overflow' ||
        diag.severity === 'error' ||
        diag.severity === 'empty' ||
        Boolean(seg.qcFlagged)
      );
    });
  }, [segments, voicesById, speakerVoiceMap]);

  const sectionTitle = useMemo(() => {
    switch (activeTab) {
      case 'home':
        return 'Início';
      case 'projects':
        return 'Meus Projetos';
      case 'studio':
        return videoUrl ? 'Estúdio de Dublagem' : 'Dublagem';
      case 'voices':
        return voiceInitialMode === 'tts'
          ? 'Texto em Fala'
          : voiceInitialMode === 'clone'
            ? 'Criação & Clonagem de Voz'
            : 'Vozes';
      case 'effects':
        return effectsInitialTool === 'sfx'
          ? 'Efeitos Sonoros'
          : effectsInitialTool === 'isolator'
            ? 'Isolador de Voz'
            : effectsInitialTool === 'live'
              ? 'Tradução ao Vivo'
              : 'Modificador de Voz';
      case 'music':
        return 'Música IA';
      case 'visuals':
        return visualInitialMode === 'avatar' ? 'Avatar Falante' : 'Imagem & Capa';
      case 'assistant':
        return 'Produtor IA';
      case 'export':
        return 'Exportar Vídeo';
      default:
        return customization.brandTitle;
    }
  }, [activeTab, videoUrl, voiceInitialMode, effectsInitialTool, visualInitialMode, customization.brandTitle]);

  const handleCloseActiveVideo = () => {
    stopScheduledDubAudio();
    decodedCacheRef.current.clear();
    preparedCacheRef.current.clear();
    historyRef.current.clear();
    setHistoryTick((n) => n + 1);
    setSelectedSegmentIds(new Set());
    setIsPlaying(false);
    setVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setTranscodedMediaToken(null);
    setActiveProjectId(null);
    setStagedFile(null);
    setVideoFileName('');
    setVideoThumbnailDataUrl('');
    setDuration(0);
    setOriginalAudioBuffer(null);
    setWaveformPeaks([]);
    setDetectedSourceLang('');
    setHasAnalyzedCurrentFile(false);
    setHasEmbeddedSubtitles(false);
    setVoiceDetectState('pending');
    setSubtitleDetectState('pending');
    setShowSubtitles(false);
    setSegments([]);
    setVideoSfxCues([]);
    setSpeakers([]);
    setSelectedSegmentId(null);
    setAuditReport(null);
    setErrorMsg(null);
  };

  const handleOpenSavedProject = useCallback(
    async (project: SavedStudioProject, goToExport?: boolean) => {
      handleStopActiveTask();
      setErrorMsg(null);
      setTranscodedMediaToken(null);
      decodedCacheRef.current.clear();
      preparedCacheRef.current.clear();
      historyRef.current.clear();
      setHistoryTick((n) => n + 1);
      setSelectedSegmentIds(new Set());
      setCheckpointDismissed(false);

      setTargetLanguage(project.targetLanguage);
      setDubbingMode(project.dubbingMode);
      setTimingStrategy(project.timingStrategy ?? 'smart_fit');
      setGlossary(project.glossary ?? []);
      setDetectedSourceLang(project.detectedSourceLang);
      setHasEmbeddedSubtitles(project.hasEmbeddedSubtitles);
      setVoiceDetectState(
        project.hasVoiceDetected !== undefined
          ? project.hasVoiceDetected
            ? 'detected'
            : 'none'
          : project.segments.length > 0 && project.dubbingMode === 'speech'
            ? 'detected'
            : 'pending',
      );
      setSubtitleDetectState(
        project.segments.length > 0
          ? project.hasEmbeddedSubtitles
            ? 'detected'
            : 'none'
          : 'pending',
      );
      setShowSubtitles(false);
      setDuration(project.durationSec);
      setSpeakerSimilarity(project.speakerSimilarity);
      setOriginalVolume(project.originalVolume);
      setDubbedVolume(project.dubbedVolume);
      setSpeakers(project.speakers);
      setSpeakerVoiceMap(project.speakerVoiceMap);
      setSegments(project.segments);
      setVideoSfxCues(project.sfxCues ?? []);
      setSelectedSegmentId(project.segments[0]?.id ?? null);
      setAuditReport(project.auditReport ?? null);
      setBackgroundMusicTrack(project.backgroundMusicTrack ?? null);
      setVideoFileName(project.name);
      setVideoThumbnailDataUrl(project.thumbnailDataUrl ?? '');
      setActiveProjectId(project.id);
      setHasAnalyzedCurrentFile(project.segments.length > 0);

      const storedVideo = await loadProjectVideoFile(project.id);
      if (storedVideo) {
        const objectUrl = URL.createObjectURL(storedVideo);
        setVideoUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return objectUrl;
        });
        setStagedFile(storedVideo);
        try {
          const extracted = await extractAudioFromFile(storedVideo);
          if (extracted.durationSec > 0) setDuration(extracted.durationSec);
          setWaveformPeaks(extracted.waveformPeaks);
          setOriginalAudioBuffer(extracted.originalAudioBuffer);
          if (!extracted.hasAudioSignal) setVoiceDetectState('none');
        } catch {
          setWaveformPeaks(Array.from({ length: 160 }, () => 0.08));
          setOriginalAudioBuffer(null);
        }
        if (!project.thumbnailDataUrl || project.thumbnailRule !== 'first_frame_v1') {
          captureVideoCoverFromFile(storedVideo, objectUrl)
            .then(async (thumb) => {
              if (!thumb) return;
              setVideoThumbnailDataUrl(thumb);
              await saveStudioProject(
                { ...project, thumbnailDataUrl: thumb, thumbnailRule: 'first_frame_v1' },
                null,
              );
              const refreshed = await loadSavedProjects();
              setSavedProjects(refreshed);
            })
            .catch(() => {});
        }
      } else {
        setVideoUrl((prev) => {
          if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
          return null;
        });
        setStagedFile(null);
        setOriginalAudioBuffer(null);
        setWaveformPeaks(Array.from({ length: 160 }, () => 0.08));
        if (!goToExport) {
          setErrorMsg(
            'O vídeo original excedeu o cache local (450 MB), mas suas falas e áudios dublados estão salvos. Vá em Exportar para baixar o áudio ou reimporte o arquivo.',
          );
        }
      }

      navigateToView({ tab: goToExport ? 'export' : 'studio' });
    },
    [handleStopActiveTask, navigateToView],
  );

  const handleDeleteSavedProject = useCallback(
    async (projectId: string) => {
      await deleteStudioProject(projectId);
      setSavedProjects((prev) => prev.filter((p) => p.id !== projectId));
      if (activeProjectId === projectId) {
        setActiveProjectId(null);
      }
    },
    [activeProjectId],
  );

  return (
    <div
      className="h-dvh min-h-dvh flex overflow-hidden transition-colors"
      style={{
        backgroundColor: 'var(--studio-canvas, #FAFAFA)',
        color: 'var(--studio-ink, #18181B)',
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,audio/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleSelectMediaFile(file);
          e.target.value = '';
        }}
      />

      <StudioSidebar
        isOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        activeTab={activeTab}
        voiceMode={voiceInitialMode}
        effectsTool={effectsInitialTool}
        hasMedia={Boolean(videoUrl)}
        projectsCount={savedProjects.length}
        customization={effectiveCustomization}
        onUpdateCustomization={handleUpdateCustomization}
        onNavigateTab={(tab) => navigateToView({ tab })}
        onOpenVoiceMode={(mode, ttsSub) => {
          navigateToView({
            tab: 'voices',
            voiceMode: mode,
            voiceTtsSub: ttsSub ?? voiceInitialTtsSub,
          });
        }}
        onOpenEffectsTool={(tool) => {
          navigateToView({ tab: 'effects', effectsTool: tool });
        }}
      />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <TopBar
          activeTab={activeTab}
          sectionTitle={sectionTitle}
          canGoBack={navHistory.length > 0}
          onGoBack={handleGoBack}
          activeTaskLabel={activeTaskLabel}
          onStopActivity={handleStopActiveTask}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          onImportClick={() => fileInputRef.current?.click()}
          searchQuery={globalSearch}
          onSearchQueryChange={setGlobalSearch}
          onQuickJump={(tab) => navigateToView({ tab })}
        />

        <div className="flex-1 overflow-y-auto flex flex-col">
          {activeTab === 'home' && (
            <StudioLandingHub
              customization={effectiveCustomization}
              onUpdateCustomization={handleUpdateCustomization}
              voices={voices}
              onSelectVideoClick={() => fileInputRef.current?.click()}
              onRunDemoVideo={handleRunDemoVideo}
              isCreatingDemo={isCreatingDemo}
              onListenVoice={handleListenSpeakerVoice}
              loadingListenId={loadingSpeakerListenId}
              playingListenId={playingSpeakerListenId}
              onNavigateTab={(tab) => navigateToView({ tab })}
              onOpenVoiceMode={(mode, ttsSub) => {
                navigateToView({
                  tab: 'voices',
                  voiceMode: mode,
                  voiceTtsSub: ttsSub ?? voiceInitialTtsSub,
                });
              }}
              onOpenEffectsTool={(tool) => {
                navigateToView({ tab: 'effects', effectsTool: tool });
              }}
              onOpenVisualMode={(mode) => {
                navigateToView({ tab: 'visuals', visualMode: mode });
              }}
              onSubmitProducerPrompt={(prompt, files) => submitAssistantTurn(prompt, files)}
              onInsertClipIntoVideo={handleInsertClipIntoVideo}
              onLoadMediaIntoStudio={handleSelectMediaFile}
              hasVideo={Boolean(videoUrl)}
              projectsCount={savedProjects.length}
              errorMsg={errorMsg}
            />
          )}

          {activeTab === 'projects' && (
            <main className="flex-1 flex flex-col">
              <ProjectsView
                projects={savedProjects}
                activeProjectId={activeProjectId}
                hasActiveProjectInStudio={Boolean(videoUrl || segments.length > 0)}
                activeProjectName={videoFileName || 'Projeto em edição'}
                onSaveCurrentProject={async () => {
                  await persistProjectSnapshot();
                }}
                onOpenProject={handleOpenSavedProject}
                onDeleteProject={handleDeleteSavedProject}
                onImportProjectsBackup={async (importedProjects) => {
                  for (const proj of importedProjects) {
                    await saveStudioProject(proj, null);
                  }
                  const refreshed = await loadSavedProjects();
                  setSavedProjects(refreshed);
                }}
                onNewDubbingProject={() => {
                  handleCloseActiveVideo();
                  navigateToView({ tab: 'studio' });
                }}
                savedClips={generatedAudios}
                onDeleteClip={handleDeleteSavedClip}
                onInsertClipIntoVideo={handleInsertClipIntoVideo}
                hasVideoLoaded={Boolean(videoUrl)}
              />
            </main>
          )}

          {activeTab === 'music' && (
            <main className="flex-1">
              <MusicStudioView
                customization={effectiveCustomization}
                activeBgMusicId={backgroundMusicTrack?.id ?? null}
                onUseAsBackgroundMusic={(track) => {
                  setBackgroundMusicTrack(track);
                }}
              />
            </main>
          )}

          {activeTab === 'visuals' && (
            <main className="flex-1">
              <VisualAvatarView
                customization={effectiveCustomization}
                voices={voices}
                initialMode={visualInitialMode}
                onModeChange={(mode) => navigateToView({ tab: 'visuals', visualMode: mode })}
                externalRecipe={aiVisualRecipe}
              />
            </main>
          )}

          {activeTab === 'assistant' && (
            <main className="flex-1">
              <StudioAssistantPanel
                customization={effectiveCustomization}
                onUpdateCustomization={handleUpdateCustomization}
                generatedAudios={generatedAudios}
                onAddGeneratedAudios={handleAddGeneratedClips}
                turns={aiTurns}
                isSending={isSendingAiCommand}
                onSendMessage={submitAssistantTurn}
                onInsertClipIntoVideo={handleInsertClipIntoVideo}
                onLoadMediaIntoStudio={handleSelectMediaFile}
                voices={voices}
                hasVideo={Boolean(videoUrl)}
              />
            </main>
          )}

          {activeTab === 'voices' && (
            <main className="flex-1">
              <VoiceCloningView
                voices={voices}
                onAddVoice={(voice) => setVoices((prev) => [voice, ...prev])}
                onUpdateVoice={(updated) =>
                  setVoices((prev) => prev.map((v) => (v.id === updated.id ? updated : v)))
                }
                onDeleteVoice={(id) => {
                  setVoices((prev) => {
                    const remaining = prev.filter((v) => v.id !== id);
                    const fallbackId = remaining[0]?.id || 'auto';
                    setPreSelectedVoiceId((cur) => (cur === id ? fallbackId : cur));
                    setSpeakerVoiceMap((mapPrev) => {
                      const nextMap: Record<string, string> = {};
                      for (const [spId, vid] of Object.entries(mapPrev)) {
                        nextMap[spId] = vid === id ? fallbackId : vid;
                      }
                      speakerVoiceMapRef.current = nextMap;
                      return nextMap;
                    });
                    return remaining;
                  });
                }}
                generatedAudios={generatedAudios}
                onAddGeneratedAudio={(clip) => handleAddGeneratedClips([clip])}
                onInsertClipIntoVideo={handleInsertClipIntoVideo}
                hasVideo={Boolean(videoUrl)}
                initialMode={voiceInitialMode}
                initialTtsSubMode={voiceInitialTtsSub}
                onModeChange={(mode, ttsSub) => {
                  navigateToView({
                    tab: 'voices',
                    voiceMode: mode,
                    voiceTtsSub: ttsSub ?? voiceInitialTtsSub,
                  });
                }}
              />
            </main>
          )}

          {activeTab === 'effects' && (
            <main className="flex-1">
              <AudioEffectsView
                voices={voices}
                onAddVoice={(voice) => setVoices((prev) => [voice, ...prev])}
                initialTool={effectsInitialTool}
                onToolChange={(tool) => navigateToView({ tab: 'effects', effectsTool: tool })}
                stagedVideoFile={stagedFile}
                videoUrl={videoUrl}
                videoFileName={videoFileName}
                durationSec={duration}
                originalAudioBuffer={originalAudioBuffer}
                videoSfxCues={videoSfxCues}
                onUpdateVideoSfxCues={(cues) => {
                  setVideoSfxCues(cues);
                  if (stagedFile || videoFileName) {
                    persistProjectSnapshot({ sfxCues: cues }).catch(() => {});
                  }
                }}
                onStageVideoForSfx={handleStageVideoForSfx}
              />
            </main>
          )}

          {activeTab === 'export' && (
            <main className="flex-1">
              <ExportView
                videoUrl={videoUrl}
                stagedFile={stagedFile}
                transcodedMediaToken={transcodedMediaToken}
                videoFileName={videoFileName}
                durationSec={duration}
                segments={segments}
                voicesById={voicesById}
                speakerVoiceMap={speakerVoiceMap}
                originalAudioBuffer={originalAudioBuffer}
                originalVolume={originalVolume}
                dubbedVolume={dubbedVolume}
                onOriginalVolumeChange={setOriginalVolume}
                onDubbedVolumeChange={setDubbedVolume}
                hasEmbeddedSubtitles={hasEmbeddedSubtitles}
                backgroundMusicTrack={backgroundMusicTrack}
                onSelectBackgroundMusic={setBackgroundMusicTrack}
                sfxCues={videoSfxCues}
              />
            </main>
          )}

          {activeTab === 'studio' && (
            <main className="flex-1 flex flex-col">
              {!videoUrl ? (
                <DubbingLobbyView
                  customization={effectiveCustomization}
                  targetLanguage={targetLanguage}
                  onTargetLanguageChange={setTargetLanguage}
                  dubbingMode={dubbingMode}
                  onDubbingModeChange={(mode) => {
                    setDubbingMode(mode);
                    if (mode === 'silent' && preSelectedVoiceId === 'auto' && voices[0]) {
                      setPreSelectedVoiceId(voices[0].id);
                    }
                  }}
                  silentNarrationPrompt={silentNarrationPrompt}
                  onSilentNarrationPromptChange={setSilentNarrationPrompt}
                  preSelectedVoiceId={preSelectedVoiceId}
                  onPreSelectedVoiceIdChange={setPreSelectedVoiceId}
                  speakerSimilarity={speakerSimilarity}
                  onSpeakerSimilarityChange={setSpeakerSimilarity}
                  voices={voices}
                  voicesById={voicesById}
                  onSelectVideoClick={() => fileInputRef.current?.click()}
                  onDropFile={handleSelectMediaFile}
                  onRunDemoVideo={handleRunDemoVideo}
                  isCreatingDemo={isCreatingDemo}
                  onListenVoice={handleListenSpeakerVoice}
                  loadingListenId={loadingSpeakerListenId}
                  playingListenId={playingSpeakerListenId}
                  savedProjects={savedProjects}
                  onOpenProject={handleOpenSavedProject}
                  history={dubbingHistory}
                  onDeleteHistoryItem={(id) =>
                    setDubbingHistory((prev) => prev.filter((item) => item.id !== id))
                  }
                  errorMsg={errorMsg}
                />
              ) : (
                <div className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-4 sm:py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
                  {/* Left Column: Video Monitor + Transport + Pro Timeline */}
                  <div className="lg:col-span-7 min-w-0 space-y-4">
                    <div
                      className="relative border border-zinc-200 rounded-2xl overflow-hidden aspect-video flex items-center justify-center shadow-xs"
                      style={{ backgroundColor: 'var(--studio-gray, #18181B)' }}
                    >
                      <video
                        ref={videoRef}
                        src={videoUrl}
                        playsInline
                        onLoadedMetadata={(e) => {
                          const vidDur = e.currentTarget.duration;
                          if (Number.isFinite(vidDur) && vidDur > 0) {
                            setDuration(vidDur);
                          }
                        }}
                        onError={() => {
                          setIsPlaying(false);
                          if (stagedFile && !transcodedMediaToken && !isTranscodingPreviewRef.current) {
                            void transcodeStagedVideoFallback(stagedFile);
                          } else {
                            setErrorMsg(
                              'Seu navegador não conseguiu reproduzir o vídeo deste arquivo. Use MP4 (H.264) ou WebM, ou extraia apenas as falas no modo "Legenda na Tela / Sem Som".',
                            );
                          }
                        }}
                        onEnded={() => {
                          stopScheduledDubAudio();
                          setIsPlaying(false);
                        }}
                        onClick={handleTogglePlay}
                        className="w-full h-full object-contain cursor-pointer"
                      />

                      {showSubtitles && activeSubtitle?.translatedText && (
                        <div className="absolute bottom-5 left-6 right-6 flex justify-center pointer-events-none">
                          <span className="px-3.5 py-1.5 rounded-lg bg-zinc-900/90 text-white text-sm font-medium text-center max-w-[90%]">
                            {activeSubtitle.translatedText}
                          </span>
                        </div>
                      )}

                      {isAnalyzing && (
                        <div className="absolute inset-0 bg-zinc-900/92 backdrop-blur-sm flex flex-col items-center justify-center gap-3 p-6 text-center">
                          <Loader2 className="w-7 h-7 animate-spin text-zinc-200" />
                          <p className="font-display text-base font-semibold text-white">
                            {analyzeStage || 'Processando vídeo...'}
                          </p>
                          <p className="text-xs text-zinc-300 max-w-sm">
                            Detectando falas, clonando perfis vocais dos locutores e adaptando a
                            tradução.
                          </p>
                          <button
                            type="button"
                            onClick={handleStopActiveTask}
                            className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                          >
                            <Square className="w-3.5 h-3.5 fill-current" />
                            Parar Atividade
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Transport & Audio Mix Bar */}
                    <div className="bg-[#FAFAFA] border border-zinc-200 text-zinc-900 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={handleTogglePlay}
                          disabled={isAnalyzing}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {isPlaying ? (
                            <>
                              <Pause className="w-3.5 h-3.5 fill-current" />
                              Pausar
                            </>
                          ) : (
                            <>
                              <Play className="w-3.5 h-3.5 fill-current" />
                              Reproduzir
                            </>
                          )}
                        </button>

                        <span className="font-mono-tabular text-xs text-zinc-500">
                          {formatTimecode(currentTime)} / {formatTimecode(duration)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-5">
                        <label className="flex items-center gap-2 text-xs text-zinc-700 font-medium">
                          {originalVolume === 0 ? (
                            <VolumeX className="w-3.5 h-3.5 text-zinc-400" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5 text-zinc-700" />
                          )}
                          <span className="whitespace-nowrap">Original</span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={originalVolume}
                            onChange={(e) => setOriginalVolume(Number(e.target.value))}
                            className="w-20 accent-zinc-900 cursor-pointer"
                          />
                        </label>

                        <label className="flex items-center gap-2 text-xs text-zinc-700 font-medium">
                          <Mic className="w-3.5 h-3.5 text-zinc-700" />
                          <span className="whitespace-nowrap">Dublado</span>
                          <input
                            type="range"
                            min={0.2}
                            max={1.5}
                            step={0.05}
                            value={dubbedVolume}
                            onChange={(e) => setDubbedVolume(Number(e.target.value))}
                            className="w-20 accent-zinc-900 cursor-pointer"
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => setShowSubtitles((v) => !v)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                            showSubtitles
                              ? 'bg-zinc-900 border-zinc-900 text-white'
                              : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-100'
                          }`}
                        >
                          <Captions className="w-3.5 h-3.5" />
                          Legenda
                        </button>
                      </div>
                    </div>

                    <DubTimelinePro
                      duration={duration}
                      currentTime={currentTime}
                      waveformPeaks={waveformPeaks}
                      onsets={audioOnsets}
                      segments={segments}
                      voicesById={voicesById}
                      speakerVoiceMap={speakerVoiceMap}
                      selectedSegmentId={selectedSegmentId}
                      selectedIds={selectedSegmentIds}
                      onSeek={handleSeek}
                      onSelectSegment={(seg, multiToggle) => {
                        setSelectedSegmentId(seg.id);
                        if (multiToggle) {
                          setSelectedSegmentIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(seg.id)) next.delete(seg.id);
                            else next.add(seg.id);
                            return next;
                          });
                        }
                      }}
                      onUpdateSegmentTiming={handleUpdateSegmentTiming}
                    />
                  </div>

                  {/* Right Column: Start Trigger + Casting + Pro Editor */}
                  <div className="lg:col-span-5 min-w-0 space-y-4">
                    <div className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-3 mb-1">
                            <button
                              type="button"
                              onClick={() =>
                                navHistory.length > 0 ? handleGoBack() : handleCloseActiveVideo()
                              }
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 cursor-pointer"
                            >
                              <ArrowLeft className="w-3 h-3" />
                              Voltar
                            </button>
                            <button
                              type="button"
                              onClick={handleCloseActiveVideo}
                              className="text-[11px] font-medium text-zinc-400 hover:text-zinc-800 cursor-pointer"
                            >
                              Trocar vídeo
                            </button>
                          </div>
                          <h2 className="font-display text-base font-semibold text-zinc-900 truncate">
                            {videoFileName}
                          </h2>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 mt-0.5 font-mono-tabular">
                            <span>
                              Origem: {detectedSourceLang || (hasAnalyzedCurrentFile ? '...' : 'Aguardando início')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {readyCount}/{segments.length} dubladas
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                                voiceDetectState === 'detected'
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : voiceDetectState === 'none'
                                    ? 'bg-amber-50 border-amber-200 text-amber-700'
                                    : 'bg-zinc-50 border-zinc-200 text-zinc-600'
                              }`}
                            >
                              <Mic className="w-3 h-3" />
                              {voiceDetectState === 'detected'
                                ? 'Voz: Detectada'
                                : voiceDetectState === 'none'
                                  ? 'Voz: Sem fala'
                                  : 'Voz: Ao iniciar'}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                                subtitleDetectState === 'detected'
                                  ? 'bg-violet-50 border-violet-200 text-violet-700'
                                  : subtitleDetectState === 'none'
                                    ? 'bg-zinc-100 border-zinc-200 text-zinc-700'
                                    : 'bg-zinc-50 border-zinc-200 text-zinc-600'
                              }`}
                            >
                              <Captions className="w-3 h-3" />
                              {subtitleDetectState === 'detected'
                                ? 'Legenda: Detectada'
                                : subtitleDetectState === 'none'
                                  ? 'Legenda: Sem legenda'
                                  : 'Legenda: Ao iniciar'}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <select
                            aria-label="Idioma da dublagem"
                            value={targetLanguage}
                            disabled={isAnalyzing || isRetranslating || isBatchDubbing}
                            onChange={(e) => {
                              const lang = e.target.value as TargetLanguageCode;
                              if (hasAnalyzedCurrentFile && segments.length > 0) {
                                handleRetranslate(lang);
                              } else {
                                setTargetLanguage(lang);
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-xl bg-zinc-50 border border-zinc-200 text-xs font-medium text-zinc-900 focus:outline-none focus:border-zinc-900 cursor-pointer"
                          >
                            {SUPPORTED_LANGUAGES.map((l) => (
                              <option key={l.code} value={l.code}>
                                {l.label}
                              </option>
                            ))}
                          </select>

                          {!hasAnalyzedCurrentFile ? (
                            <button
                              type="button"
                              onClick={handleStartVideoAnalysis}
                              disabled={isAnalyzing || !stagedFile}
                              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                              Iniciar
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleDubAll(readyCount === segments.length && segments.length > 0)}
                              disabled={
                                isAnalyzing || isBatchDubbing || isRetranslating || segments.length === 0
                              }
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              {isBatchDubbing ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  Dublando...
                                </>
                              ) : readyCount === segments.length && segments.length > 0 ? (
                                <>
                                  <RefreshCw className="w-3.5 h-3.5" />
                                  Regerar Tudo
                                </>
                              ) : (
                                <>
                                  <Sparkles className="w-3.5 h-3.5" />
                                  Dublar Tudo
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Pro Tools Strip: Timing Strategy + Glossary + Paste + Search + Undo/Redo */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-200/80 text-xs">
                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label="Estratégia de sincronia"
                            value={timingStrategy}
                            disabled={isAnalyzing || isRetranslating}
                            onChange={(e) => {
                              const nextStrat = e.target.value as TimingFitStrategy;
                              setTimingStrategy(nextStrat);
                            }}
                            title="Define como a tradução se adapta à duração da cena"
                            className="px-2 py-1 rounded-lg bg-zinc-50 border border-zinc-200 text-[11px] font-medium text-zinc-800 cursor-pointer"
                          >
                            <option value="smart_fit">Ajuste Inteligente</option>
                            <option value="strict_slot">Tempo Estrito</option>
                            <option value="concise">Conciso / Curto</option>
                          </select>

                          <button
                            type="button"
                            onClick={() => setShowGlossaryModal(true)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-[11px] font-semibold cursor-pointer"
                          >
                            <BookOpen className="w-3 h-3" />
                            Glossário{glossary.length > 0 ? ` (${glossary.length})` : ''}
                          </button>

                          {hasAnalyzedCurrentFile && (
                            <button
                              type="button"
                              onClick={() => setShowPasteModal(true)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-[11px] font-semibold cursor-pointer"
                            >
                              <ClipboardPaste className="w-3 h-3" />
                              Colar Tradução
                            </button>
                          )}
                        </div>

                        {hasAnalyzedCurrentFile && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setShowFindBar((v) => !v)}
                              title="Buscar e substituir (Ctrl+F)"
                              className={`p-1.5 rounded-lg border text-zinc-700 cursor-pointer ${
                                showFindBar ? 'bg-violet-50 border-violet-300 text-violet-700' : 'bg-white border-zinc-200 hover:bg-zinc-100'
                              }`}
                            >
                              <Search className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={handleUndo}
                              disabled={!canUndo}
                              title="Desfazer (Ctrl+Z)"
                              className="p-1.5 rounded-lg bg-white border border-zinc-200 hover:bg-zinc-100 disabled:opacity-40 text-zinc-700 cursor-pointer"
                            >
                              <Undo2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={handleRedo}
                              disabled={!canRedo}
                              title="Refazer (Ctrl+Shift+Z)"
                              className="p-1.5 rounded-lg bg-white border border-zinc-200 hover:bg-zinc-100 disabled:opacity-40 text-zinc-700 cursor-pointer"
                            >
                              <Redo2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {!hasAnalyzedCurrentFile && !isAnalyzing && (
                        <div className="p-4 rounded-xl bg-[#FAFAFA] border border-zinc-200 space-y-4">
                          <div className="space-y-1.5">
                            <span className="block text-xs font-semibold text-zinc-900">
                              Tipo do vídeo
                            </span>
                            <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-200/70 rounded-xl">
                              <button
                                type="button"
                                onClick={() => setDubbingMode('speech')}
                                className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                  dubbingMode === 'speech'
                                    ? 'bg-white text-zinc-900 shadow-xs'
                                    : 'text-zinc-600 hover:text-zinc-900'
                                }`}
                              >
                                Vídeo com Fala
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDubbingMode('silent');
                                  if (preSelectedVoiceId === 'auto' && voices[0]) {
                                    setPreSelectedVoiceId(voices[0].id);
                                  }
                                }}
                                className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                  dubbingMode === 'silent'
                                    ? 'bg-white text-zinc-900 shadow-xs'
                                    : 'text-zinc-600 hover:text-zinc-900'
                                }`}
                              >
                                Legenda na Tela / Sem Som
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold text-zinc-900">
                                Escolha a voz antes de começar
                              </span>
                              <button
                                type="button"
                                onClick={() => navigateToView({ tab: 'voices', voiceMode: 'create' })}
                                className="text-[11px] font-semibold text-zinc-700 hover:text-zinc-900 cursor-pointer"
                              >
                                + Criar nova voz
                              </button>
                            </div>

                            <div className="flex items-center gap-2">
                              <select
                                value={preSelectedVoiceId}
                                onChange={(e) => setPreSelectedVoiceId(e.target.value)}
                                className="flex-1 px-3 py-2 rounded-xl bg-white border border-zinc-200 text-xs font-medium text-zinc-900 focus:outline-none focus:border-zinc-900 cursor-pointer"
                              >
                                {dubbingMode === 'speech' && (
                                  <option value="auto">
                                    Clonar automaticamente a voz do vídeo
                                  </option>
                                )}
                                {voices.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.name} ({v.baseVoice})
                                  </option>
                                ))}
                              </select>

                              {(() => {
                                const previewTarget =
                                  preSelectedVoiceId !== 'auto'
                                    ? voicesById[preSelectedVoiceId]
                                    : voices[0];
                                if (!previewTarget || preSelectedVoiceId === 'auto') return null;
                                const isBusy = loadingSpeakerListenId === 'pre_panel';
                                const isPlayingThis = playingSpeakerListenId === 'pre_panel';
                                return (
                                  <button
                                    type="button"
                                    aria-label={isPlayingThis ? 'Parar prévia de voz' : 'Escutar prévia de voz'}
                                    title={isPlayingThis ? 'Parar' : 'Escutar'}
                                    onClick={() => handleListenSpeakerVoice('pre_panel', previewTarget)}
                                    disabled={isBusy}
                                    className="w-9 h-9 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                                  >
                                    {isBusy ? (
                                      <Loader2 className="w-4 h-4 animate-spin text-zinc-300" />
                                    ) : isPlayingThis ? (
                                      <Square className="w-3.5 h-3.5 fill-current text-white" />
                                    ) : (
                                      <Play className="w-4 h-4 fill-current ml-0.5 text-white" />
                                    )}
                                  </button>
                                );
                              })()}
                            </div>
                          </div>

                          {dubbingMode === 'silent' && (
                            <div className="space-y-1.5">
                              <label
                                htmlFor="silent-topic"
                                className="block text-xs font-semibold text-zinc-900"
                              >
                                Direção ou assunto (opcional — se já houver legenda no vídeo, ela será dublada)
                              </label>
                              <textarea
                                id="silent-topic"
                                rows={2}
                                value={silentNarrationPrompt}
                                onChange={(e) => setSilentNarrationPrompt(e.target.value)}
                                placeholder="Deixe em branco para ler e dublar automaticamente as legendas da tela (ou narrar as cenas se não houver texto)."
                                className="w-full px-3 py-2 rounded-xl bg-white border border-zinc-200 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 resize-none"
                              />
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={handleStartVideoAnalysis}
                            disabled={!stagedFile}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-sm font-semibold transition-colors cursor-pointer"
                          >
                            <Play className="w-4 h-4 fill-current" />
                            {dubbingMode === 'silent'
                              ? 'Dublar Vídeo Sem Som Agora'
                              : 'Iniciar Análise e Dublagem'}
                          </button>
                        </div>
                      )}

                      {errorMsg && (
                        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{errorMsg}</span>
                        </div>
                      )}

                      {hasAnalyzedCurrentFile && (isAuditing || auditReport) && (
                        <div
                          className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2.5 ${
                            isAuditing
                              ? 'bg-sky-50 border-sky-200 text-sky-900'
                              : auditReport && auditReport.remainingWarnings > 0
                                ? 'bg-amber-50 border-amber-200 text-amber-900'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          }`}
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            {isAuditing ? (
                              <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin text-sky-700" />
                            ) : (
                              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                            )}
                            <div className="min-w-0">
                              <p className="font-semibold">
                                {isAuditing
                                  ? analyzeStage || 'Verificando erros automaticamente antes da entrega...'
                                  : 'Verificação Automática Concluída'}
                              </p>
                              {!isAuditing && auditReport && (
                                <p className="text-[11px] opacity-90 mt-0.5">{auditReport.summary}</p>
                              )}
                            </div>
                          </div>
                          {!isAuditing && segments.length > 0 && (
                            <button
                              type="button"
                              onClick={async () => {
                                const signal = beginAbortableTask();
                                try {
                                  const auditRes = await runPreDeliveryAuditAndRepair(segments, {
                                    signal,
                                  });
                                  await persistProjectSnapshot({
                                    segments: auditRes.segments,
                                    auditReport: auditRes.report,
                                  });
                                } catch (err) {
                                  if (isAbortError(err) || taskCancelledRef.current) {
                                    setErrorMsg('Atividade interrompida.');
                                  }
                                }
                              }}
                              disabled={isAnalyzing || isBatchDubbing}
                              className="px-2.5 py-1 rounded-lg bg-white border border-zinc-200 hover:border-zinc-300 text-zinc-800 text-[11px] font-semibold shrink-0 cursor-pointer disabled:opacity-50"
                            >
                              Reverificar
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Speaker Casting Board */}
                    {speakers.length > 0 && (
                      <CastingBoard
                        speakers={speakers}
                        voices={voices}
                        speakerVoiceMap={speakerVoiceMap}
                        onAssignSpeakerVoice={handleAssignSpeakerVoice}
                        onListenVoice={handleListenSpeakerVoice}
                        loadingListenId={loadingSpeakerListenId}
                        playingListenId={playingSpeakerListenId}
                        onOpenVoiceCloneTab={() => navigateToView({ tab: 'voices', voiceMode: 'clone' })}
                      />
                    )}

                    {/* Quality Checkpoint Banner */}
                    {hasAnalyzedCurrentFile && segments.length > 0 && !checkpointDismissed && (
                      <CheckpointBanner
                        warningCount={issueSegments.length}
                        readyCount={readyCount}
                        totalCount={segments.length}
                        isAuditing={isAuditing}
                        onJumpToNextIssue={() => {
                          const target = issueSegments[0];
                          if (!target) return;
                          setSelectedSegmentId(target.id);
                          void handleSeek(target.startTime);
                        }}
                        onAutoAudit={async () => {
                          const signal = beginAbortableTask();
                          try {
                            const auditRes = await runPreDeliveryAuditAndRepair(segments, { signal });
                            await persistProjectSnapshot({
                              segments: auditRes.segments,
                              auditReport: auditRes.report,
                            });
                          } catch (err) {
                            if (isAbortError(err) || taskCancelledRef.current) {
                              setErrorMsg('Atividade interrompida.');
                            }
                          }
                        }}
                        onDismiss={() => setCheckpointDismissed(true)}
                      />
                    )}

                    {/* Find & Replace Bar */}
                    {showFindBar && hasAnalyzedCurrentFile && (
                      <SegmentFindBar
                        query={findQuery}
                        replacement={findReplacement}
                        matchCount={findMatches.length}
                        matchIndex={findMatches.length > 0 ? findMatchIdx % findMatches.length : 0}
                        onQueryChange={(q) => {
                          setFindQuery(q);
                          setFindMatchIdx(0);
                        }}
                        onReplacementChange={setFindReplacement}
                        onPrev={() => jumpToMatch(findMatchIdx - 1)}
                        onNext={() => jumpToMatch(findMatchIdx + 1)}
                        onReplaceOne={handleReplaceOne}
                        onReplaceAll={handleReplaceAll}
                        onClose={() => setShowFindBar(false)}
                      />
                    )}

                    {/* Multi-Select Batch Action Toolbar */}
                    {selectedSegmentIds.size > 0 && (
                      <div className="rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-violet-900">
                          {selectedSegmentIds.size} fala(s) selecionada(s)
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDubAll(true, selectedSegmentIds)}
                            disabled={isBatchDubbing}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 text-white font-semibold hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                          >
                            <Sparkles className="w-3 h-3" />
                            Gerar Selecionadas
                          </button>
                          <button
                            type="button"
                            onClick={handleMergeSelected}
                            disabled={selectedSegmentIds.size < 2}
                            title="Ctrl+M"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-violet-300 text-violet-900 font-semibold hover:bg-violet-100 disabled:opacity-45 cursor-pointer"
                          >
                            <Combine className="w-3 h-3" />
                            Mesclar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSegments(Array.from(selectedSegmentIds))}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 font-semibold hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Excluir
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedSegmentIds(new Set())}
                            className="px-2 py-1 text-[11px] font-medium text-violet-700 hover:underline cursor-pointer"
                          >
                            Limpar
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Segments List + Manual Add Cue */}
                    {hasAnalyzedCurrentFile && (
                      <div className="bg-white border border-zinc-200 rounded-2xl overflow-hidden">
                        <div className="px-4 py-2.5 border-b border-zinc-200 flex items-center justify-between bg-[#FAFAFA]">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-zinc-900">
                              Falas da Dublagem ({segments.length})
                            </span>
                            {segments.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (selectedSegmentIds.size === segments.length) {
                                    setSelectedSegmentIds(new Set());
                                  } else {
                                    setSelectedSegmentIds(new Set(segments.map((s) => s.id)));
                                  }
                                }}
                                title="Selecionar todas"
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
                              >
                                <CheckSquare className="w-3 h-3" />
                                {selectedSegmentIds.size === segments.length ? 'Desmarcar' : 'Selecionar tudo'}
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const lastEnd =
                                segments.length > 0 ? segments[segments.length - 1].endTime : 0;
                              const start = Math.min(Math.max(0, duration - 1), lastEnd + 0.2);
                              const end = Math.min(Math.max(start + 1.5, duration || 10), start + 3.5);
                              const newSeg: DubSegment = {
                                id: `seg_${Date.now()}`,
                                speakerId: speakers[0]?.speakerId || 'narrador',
                                startTime: Number(start.toFixed(1)),
                                endTime: Number(end.toFixed(1)),
                                originalText: '[Nova fala manual]',
                                translatedText: 'Escreva aqui a nova fala para dublar neste trecho.',
                                emotionCue: 'natural and engaging',
                                status: 'idle',
                              };
                              commitSegmentsWithHistory((prev) => [...prev, newSeg]);
                              setSelectedSegmentId(newSeg.id);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-900 hover:text-zinc-600 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Adicionar Fala
                          </button>
                        </div>

                        <div className="divide-y divide-zinc-200 max-h-[470px] overflow-y-auto">
                          {isRetranslating ? (
                            <div className="p-8 text-center text-sm text-zinc-600 flex items-center justify-center gap-2">
                              <Loader2 className="w-4 h-4 animate-spin text-zinc-900" />
                              Adaptando tradução para o novo idioma...
                            </div>
                          ) : segments.length === 0 && !isAnalyzing ? (
                            <div className="p-8 text-center text-sm text-zinc-500">
                              Nenhum segmento encontrado. Clique em <strong>+ Adicionar Fala</strong>{' '}
                              para escrever sua narração.
                            </div>
                          ) : (
                            segments.map((seg, segIdx) => {
                              const speaker = speakers.find((s) => s.speakerId === seg.speakerId);
                              const isSelected = seg.id === selectedSegmentId;
                              const isChecked = selectedSegmentIds.has(seg.id);
                              const diag = computeSegmentFitDiagnostics(
                                seg,
                                voicesById[speakerVoiceMap[seg.speakerId]],
                                segments[segIdx + 1]?.startTime,
                              );

                              return (
                                <div
                                  key={seg.id}
                                  onClick={() => {
                                    setSelectedSegmentId(seg.id);
                                    void handleSeek(seg.startTime);
                                  }}
                                  className={`p-4 space-y-2.5 transition-colors cursor-pointer ${
                                    isSelected ? 'bg-zinc-100/80' : 'hover:bg-zinc-50'
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 font-mono-tabular">
                                      <input
                                        type="checkbox"
                                        aria-label={`Selecionar fala ${segIdx + 1}`}
                                        checked={isChecked}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={() => {
                                          setSelectedSegmentIds((prev) => {
                                            const next = new Set(prev);
                                            if (next.has(seg.id)) next.delete(seg.id);
                                            else next.add(seg.id);
                                            return next;
                                          });
                                        }}
                                        className="w-3.5 h-3.5 rounded accent-violet-600 cursor-pointer"
                                      />
                                      <span className="text-zinc-900 font-sans font-semibold truncate max-w-[140px]">
                                        {speaker?.speakerLabel || seg.speakerId}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span className="whitespace-nowrap">
                                        {formatTimecode(seg.startTime)} – {formatTimecode(seg.endTime)}
                                      </span>
                                      {seg.status === 'ready' && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span className="inline-flex items-center gap-1 text-emerald-600 font-sans font-medium whitespace-nowrap">
                                            <CheckCircle2 className="w-3 h-3" />
                                            Pronta
                                          </span>
                                        </>
                                      )}
                                      {(diag.severity === 'overflow' || diag.severity === 'tight') && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span
                                            className={`font-sans text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                              diag.severity === 'overflow'
                                                ? 'bg-amber-100 text-amber-800'
                                                : 'bg-sky-100 text-sky-800'
                                            }`}
                                          >
                                            {diag.severity === 'overflow'
                                              ? `${diag.estimatedSec.toFixed(1)}s / ${diag.slotSec.toFixed(1)}s`
                                              : `${Math.round(diag.neededTempo * 100)}%`}
                                          </span>
                                        </>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <button
                                        type="button"
                                        title="Dividir fala ao meio (Ctrl+D)"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleSplitSegment(seg.id);
                                        }}
                                        disabled={seg.endTime - seg.startTime < 0.5}
                                        className="p-1.5 rounded-lg bg-white border border-zinc-200 hover:bg-zinc-100 disabled:opacity-35 text-zinc-700 cursor-pointer"
                                      >
                                        <Scissors className="w-3 h-3" />
                                      </button>

                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          synthesizeSegment(seg);
                                        }}
                                        disabled={seg.status === 'generating'}
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                                      >
                                        {seg.status === 'generating' ? (
                                          <>
                                            <Loader2 className="w-3 h-3 animate-spin text-zinc-300" />
                                            Gerando
                                          </>
                                        ) : seg.status === 'ready' ? (
                                          <>
                                            <RefreshCw className="w-3 h-3 text-zinc-300" />
                                            Regerar
                                          </>
                                        ) : (
                                          <>
                                            <Volume2 className="w-3 h-3 text-zinc-300" />
                                            Gerar Fala
                                          </>
                                        )}
                                      </button>
                                    </div>
                                  </div>

                                  <p className="text-xs text-zinc-500 leading-relaxed">
                                    {seg.originalText}
                                  </p>

                                  <textarea
                                    rows={2}
                                    value={seg.translatedText}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setSegments((prev) =>
                                        prev.map((item) =>
                                          item.id === seg.id
                                            ? { ...item, translatedText: val, status: 'idle' }
                                            : item,
                                        ),
                                      );
                                    }}
                                    className="w-full px-3 py-2 rounded-xl bg-white border border-zinc-200 text-sm text-zinc-900 focus:outline-none focus:border-zinc-900 resize-none"
                                  />

                                  {/* Quick Acting Cues + Direction / Speed / Gain (visible on selected card) */}
                                  {isSelected && (
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      className="pt-1.5 space-y-2 border-t border-zinc-200/70"
                                    >
                                      <div className="flex flex-wrap items-center gap-1">
                                        {ACTING_CUES.map((cue) => (
                                          <button
                                            key={cue.tag}
                                            type="button"
                                            onClick={() => {
                                              commitSegmentsWithHistory((prev) =>
                                                prev.map((item) =>
                                                  item.id === seg.id
                                                    ? {
                                                        ...item,
                                                        translatedText: `${item.translatedText.trim()} ${cue.tag}`.trim(),
                                                        status: 'idle',
                                                        audioBase64: undefined,
                                                      }
                                                    : item,
                                                ),
                                              );
                                            }}
                                            className="px-2 py-0.5 rounded-md bg-white border border-zinc-200 hover:border-violet-300 text-[10px] font-semibold text-zinc-700 cursor-pointer"
                                          >
                                            + {cue.label}
                                          </button>
                                        ))}
                                      </div>

                                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                                        <input
                                          type="text"
                                          value={seg.direction ?? ''}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            setSegments((prev) =>
                                              prev.map((item) =>
                                                item.id === seg.id
                                                  ? { ...item, direction: val, status: 'idle' }
                                                  : item,
                                              ),
                                            );
                                          }}
                                          placeholder="Direção (ex: empolgado)"
                                          className="sm:col-span-1 px-2 py-1 rounded-lg bg-white border border-zinc-200 text-zinc-800 placeholder:text-zinc-400"
                                        />
                                        <label className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-white border border-zinc-200">
                                          <span className="text-zinc-500">Ganho</span>
                                          <input
                                            type="range"
                                            min={0.5}
                                            max={1.5}
                                            step={0.05}
                                            value={seg.gain ?? 1}
                                            onChange={(e) => {
                                              const val = Number(e.target.value);
                                              setSegments((prev) =>
                                                prev.map((item) =>
                                                  item.id === seg.id ? { ...item, gain: val } : item,
                                                ),
                                              );
                                            }}
                                            className="w-16 accent-zinc-900"
                                          />
                                          <span className="font-mono-tabular text-zinc-700">
                                            {(seg.gain ?? 1).toFixed(1)}x
                                          </span>
                                        </label>
                                        <label className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-white border border-zinc-200">
                                          <span className="text-zinc-500">Vel.</span>
                                          <input
                                            type="range"
                                            min={0.8}
                                            max={1.35}
                                            step={0.05}
                                            value={seg.speed ?? 1}
                                            onChange={(e) => {
                                              const val = Number(e.target.value);
                                              preparedCacheRef.current.clear();
                                              setSegments((prev) =>
                                                prev.map((item) =>
                                                  item.id === seg.id ? { ...item, speed: val } : item,
                                                ),
                                              );
                                            }}
                                            className="w-16 accent-zinc-900"
                                          />
                                          <span className="font-mono-tabular text-zinc-700">
                                            {(seg.speed ?? 1).toFixed(2)}x
                                          </span>
                                        </label>
                                      </div>
                                    </div>
                                  )}

                                  {seg.errorMessage && (
                                    <p className="text-xs text-red-600">{seg.errorMessage}</p>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </main>
          )}
        </div>

        {activeTab !== 'home' && activeTab !== 'assistant' && (
          <PersistentAiBar
            turns={aiTurns}
            isSending={isSendingAiCommand}
            onSendMessage={submitAssistantTurn}
            onOpenFullAssistant={() => navigateToView({ tab: 'assistant' })}
            generatedAudios={generatedAudios}
            onInsertClipIntoVideo={handleInsertClipIntoVideo}
            onLoadMediaIntoStudio={handleSelectMediaFile}
            hasVideo={Boolean(videoUrl)}
          />
        )}
      </div>

      {showPasteModal && (
        <PasteTranslationModal
          segments={segments}
          onApply={handleApplyPastedTranslation}
          onClose={() => setShowPasteModal(false)}
        />
      )}

      {showGlossaryModal && (
        <GlossaryModal
          glossary={glossary}
          onChangeGlossary={setGlossary}
          targetLanguage={targetLanguage}
          segments={segments}
          onClose={() => setShowGlossaryModal(false)}
        />
      )}
    </div>
  );
}
