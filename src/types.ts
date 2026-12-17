export type BaseVoiceName = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';

export type TargetLanguageCode =
  | 'pt-BR'
  | 'en-US'
  | 'es-ES'
  | 'fr-FR'
  | 'de-DE'
  | 'it-IT'
  | 'ja-JP'
  | 'ko-KR';

export interface LanguageOption {
  code: TargetLanguageCode;
  label: string;
  englishName: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'pt-BR', label: 'Português (Brasil)', englishName: 'Brazilian Portuguese' },
  { code: 'en-US', label: 'Inglês (EUA)', englishName: 'American English' },
  { code: 'es-ES', label: 'Espanhol', englishName: 'Spanish' },
  { code: 'fr-FR', label: 'Francês', englishName: 'French' },
  { code: 'de-DE', label: 'Alemão', englishName: 'German' },
  { code: 'it-IT', label: 'Italiano', englishName: 'Italian' },
  { code: 'ja-JP', label: 'Japonês', englishName: 'Japanese' },
  { code: 'ko-KR', label: 'Coreano', englishName: 'Korean' },
];

export type VoiceCreationVibe =
  | 'viral-dinamico'
  | 'natural-conversacional'
  | 'harmonico-cinematografico'
  | 'podcast-envolvente';

export type TimingFitStrategy = 'smart_fit' | 'strict_slot' | 'concise';

export interface GlossaryEntry {
  id: string;
  sourceTerm: string;
  targetTerm: string;
  pronunciationHint?: string;
  notes?: string;
  locked?: boolean;
}

export interface VoiceCloneProfile {
  id: string;
  name: string;
  source: 'video-auto' | 'custom-sample' | 'designed' | 'preset';
  baseVoice: BaseVoiceName;
  estimatedPitchHz: number;
  pitchAdjustmentSemitones: number;
  warmthDb: number;
  clarityDb: number;
  speakingRate: number;
  stability?: number;
  similarity?: number;
  styleExaggeration?: number;
  speakerBoost?: boolean;
  vocalSignature: string;
  stylePrompt: string;
  sampleDurationSec?: number;
  createdAt: string;
}

export interface DetectedSpeaker {
  speakerId: string;
  speakerLabel: string;
  assignedVoiceId: string;
  detectedPitchHz: number;
  vocalSummary: string;
}

export interface WordTiming {
  word: string;
  startTime: number;
  endTime: number;
}

export interface SegmentPart {
  speakerId?: string;
  startTime: number;
  endTime: number;
  text: string;
  translatedText?: string;
  wordTimings?: WordTiming[];
}

export interface DubSegment {
  id: string;
  speakerId: string;
  startTime: number;
  endTime: number;
  originalText: string;
  translatedText: string;
  emotionCue: string;
  direction?: string;
  gain?: number;
  speed?: number;
  wordTimings?: WordTiming[];
  parts?: SegmentPart[];
  audioBase64?: string;
  audioDurationSec?: number;
  status: 'idle' | 'generating' | 'ready' | 'error';
  errorMessage?: string;
  qcFlagged?: boolean;
  qcReason?: string;
}

export interface AnalyzeVideoResponse {
  detectedSourceLanguage: string;
  hasVoice?: boolean;
  hasEmbeddedSubtitles?: boolean;
  speakers: Array<{
    speakerId: string;
    speakerLabel: string;
    genderEstimate: string;
    estimatedPitchHz: number;
    baseVoice: BaseVoiceName;
    pitchAdjustmentSemitones: number;
    warmthDb: number;
    clarityDb: number;
    speakingRate: number;
    vocalSignature: string;
    stylePrompt: string;
  }>;
  segments: Array<{
    speakerId: string;
    startTime: number;
    endTime: number;
    originalText: string;
    translatedText: string;
    emotionCue: string;
    wordTimings?: WordTiming[];
  }>;
}

export interface AppCustomization {
  brandTitle: string;
  canvasBgHex: string;
  surfaceHex: string;
  graySurfaceHex: string;
  inkHex: string;
  accentBlueHex: string;
  accentPurpleHex: string;
  accentCyanHex: string;
  accentAmberHex: string;
  accentEmeraldHex: string;
  accentRoseHex: string;
  fontScale: number;
  compactMode: boolean;
}

export const DEFAULT_APP_CUSTOMIZATION: AppCustomization = {
  brandTitle: 'VoxFrame',
  canvasBgHex: '#FFFFFF',
  surfaceHex: '#FFFFFF',
  graySurfaceHex: '#18181B',
  inkHex: '#18181B',
  accentBlueHex: '#18181B',
  accentPurpleHex: '#6D28D9',
  accentCyanHex: '#0284C7',
  accentAmberHex: '#D97706',
  accentEmeraldHex: '#059669',
  accentRoseHex: '#E11D48',
  fontScale: 1,
  compactMode: false,
};

export const NIGHT_APP_CUSTOMIZATION: AppCustomization = {
  brandTitle: 'VoxFrame',
  canvasBgHex: '#363840',
  surfaceHex: '#42444E',
  graySurfaceHex: '#5A5C6A',
  inkHex: '#F5F5F7',
  accentBlueHex: '#5A5C6A',
  accentPurpleHex: '#7C3AED',
  accentCyanHex: '#0EA5E9',
  accentAmberHex: '#F59E0B',
  accentEmeraldHex: '#10B981',
  accentRoseHex: '#F43F5E',
  fontScale: 1,
  compactMode: false,
};

export type PaletteColorKey =
  | 'graySurfaceHex'
  | 'canvasBgHex'
  | 'surfaceHex'
  | 'inkHex'
  | 'accentBlueHex'
  | 'accentPurpleHex'
  | 'accentCyanHex'
  | 'accentAmberHex'
  | 'accentEmeraldHex'
  | 'accentRoseHex';

export const PALETTE_COLOR_SLOTS: Array<{ key: PaletteColorKey; label: string }> = [
  { key: 'graySurfaceHex', label: 'Cinza' },
  { key: 'canvasBgHex', label: 'Fundo' },
  { key: 'surfaceHex', label: 'Cartões' },
  { key: 'inkHex', label: 'Texto' },
  { key: 'accentBlueHex', label: 'Principal' },
  { key: 'accentPurpleHex', label: 'Roxo IA' },
  { key: 'accentCyanHex', label: 'Ciano' },
  { key: 'accentAmberHex', label: 'Âmbar' },
  { key: 'accentEmeraldHex', label: 'Esmeralda' },
  { key: 'accentRoseHex', label: 'Coral' },
];

export const EXPANDED_PALETTE_SWATCHES: string[] = [
  '#F8FAFC',
  '#FFFFFF',
  '#E2E8F0',
  '#94A3B8',
  '#64748B',
  '#475569',
  '#3F4756',
  '#272E3B',
  '#2563EB',
  '#3B82F6',
  '#0284C7',
  '#0EA5E9',
  '#06B6D4',
  '#0D9488',
  '#10B981',
  '#059669',
  '#4F46E5',
  '#7C3AED',
  '#8B5CF6',
  '#C026D3',
  '#DB2777',
  '#F43F5E',
  '#F97316',
  '#F59E0B',
];

export interface GeneratedAudioClip {
  id: string;
  title: string;
  script: string;
  language: TargetLanguageCode;
  voiceId: string;
  voiceName: string;
  baseVoice: BaseVoiceName;
  pitchAdjustmentSemitones: number;
  warmthDb: number;
  clarityDb: number;
  speakingRate: number;
  stability?: number;
  similarity?: number;
  styleExaggeration?: number;
  speakerBoost?: boolean;
  audioBase64: string;
  emotionCue: string;
  createdAt: string;
  dubbedFromClipId?: string;
}

export interface SfxLayerSpec {
  kind: 'oscillator' | 'noise';
  waveform?: 'sine' | 'triangle' | 'sawtooth' | 'square';
  noiseColor?: 'white' | 'pink' | 'brown';
  startSec: number;
  durationSec: number;
  freqStartHz: number;
  freqEndHz: number;
  filterType?: 'lowpass' | 'bandpass' | 'highpass';
  filterFreqStartHz?: number;
  filterFreqEndHz?: number;
  filterQ?: number;
  gainPeak: number;
  attackSec: number;
  releaseSec: number;
  lfoRateHz?: number;
  lfoDepthHz?: number;
}

export interface SfxRecipe {
  title: string;
  totalDurationSec: number;
  reverbMix: number;
  layers: SfxLayerSpec[];
}

export interface DubbingHistoryItem {
  id: string;
  name: string;
  targetLanguage: TargetLanguageCode;
  durationSec: number;
  format: string;
  mode: 'speech' | 'silent';
  speakerSimilarity: number;
  status: 'Concluída' | 'Rascunho';
  speakerCount: number;
  createdAt: string;
}

export interface MusicRecipe {
  title: string;
  genre: string;
  bpm: number;
  totalDurationSec: number;
  chordNotes: number[][];
  bassPattern: number[];
  leadPattern: number[];
  kickSteps: number[];
  snareSteps: number[];
  hatSteps: number[];
  reverbMix: number;
  styleSummary: string;
}

export interface VisualArtRecipe {
  title: string;
  mode: 'image' | 'avatar';
  aspectRatio: '16:9' | '1:1' | '9:16';
  bgGradientStart: string;
  bgGradientEnd: string;
  accentPrimary: string;
  accentSecondary: string;
  moodLabel: string;
  svgLayers: string;
  avatarColors?: {
    skinHex: string;
    hairHex: string;
    outfitHex: string;
    glowHex: string;
  };
}

export interface AssistantCueDraft {
  id?: string;
  speakerId?: string;
  startTime: number;
  endTime: number;
  originalText: string;
  translatedText: string;
  emotionCue: string;
}

export interface AssistantAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'video' | 'audio' | 'image' | 'text';
  base64Data?: string;
  textContent?: string;
}

export interface AssistantChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments?: Array<{
    name: string;
    mimeType: string;
    kind: AssistantAttachment['kind'];
    sizeBytes: number;
  }>;
  executedLabels?: string[];
}

export interface VideoSfxCue {
  id: string;
  title: string;
  prompt: string;
  reason?: string;
  startTime: number;
  durationSec: number;
  volume: number;
  base64Audio?: string;
  mimeType?: string;
  engine?: 'eachlabs' | 'gemini-dsp';
  status?: 'idle' | 'ready' | 'error';
}

export interface AssistantResponsePayload {
  reply: string;
  executedLabels: string[];
  uiUpdates?: Partial<AppCustomization> & { resetTheme?: boolean };
  studioUpdates?: {
    navigateTab?:
      | 'home'
      | 'projects'
      | 'studio'
      | 'voices'
      | 'effects'
      | 'music'
      | 'visuals'
      | 'assistant'
      | 'export';
    voiceMode?: 'tts' | 'create' | 'clone';
    voiceTtsSub?: 'single' | 'dialogue';
    effectsTool?: 'changer' | 'isolator' | 'sfx' | 'live';
    visualMode?: 'image' | 'avatar';
    targetLanguage?: TargetLanguageCode;
    dubbingMode?: 'speech' | 'silent';
    originalVolume?: number;
    dubbedVolume?: number;
    showSubtitles?: boolean;
    assignVoiceIdToAll?: string;
    triggerDubAll?: boolean;
    triggerRetranslate?: boolean;
    openAttachedMediaInStudio?: boolean;
    autoStartAnalyzeAndDub?: boolean;
  };
  createdVoices?: VoiceCloneProfile[];
  refinedVoices?: VoiceCloneProfile[];
  generatedAudios?: GeneratedAudioClip[];
  generatedSfx?: Array<{
    id: string;
    title: string;
    prompt: string;
    durationSec: number;
    engine: 'eachlabs' | 'gemini-dsp';
    audioBase64?: string;
    mimeType?: string;
    recipe?: SfxRecipe;
    applyToVideoAtSec?: number;
  }>;
  generatedMusic?: MusicRecipe;
  generatedVisual?: VisualArtRecipe;
  cueOperations?: Array<{
    mode: 'replace' | 'append' | 'update';
    cues: AssistantCueDraft[];
    insertAudioClipsIntoTimeline?: boolean;
  }>;
}

export interface BackgroundMusicTrack {
  id: string;
  title: string;
  base64Audio: string;
  mimeType: string;
  durationSec: number;
}

export interface DubbingAuditReport {
  checkedCount: number;
  passedCount: number;
  repairedTimingsCount: number;
  repairedTextsCount: number;
  resynthesizedAudioCount: number;
  normalizedVolumeCount: number;
  remainingWarnings: number;
  summary: string;
  completedAt: string;
}

export type WorkspaceTab =
  | 'home'
  | 'projects'
  | 'studio'
  | 'voices'
  | 'effects'
  | 'music'
  | 'visuals'
  | 'assistant'
  | 'export';

export interface SavedStudioProject {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  targetLanguage: TargetLanguageCode;
  dubbingMode: 'speech' | 'silent';
  timingStrategy?: TimingFitStrategy;
  detectedSourceLang: string;
  hasVoiceDetected?: boolean;
  hasEmbeddedSubtitles: boolean;
  durationSec: number;
  speakerSimilarity: number;
  originalVolume: number;
  dubbedVolume: number;
  speakers: DetectedSpeaker[];
  speakerVoiceMap: Record<string, string>;
  segments: DubSegment[];
  glossary?: GlossaryEntry[];
  sfxCues?: VideoSfxCue[];
  thumbnailDataUrl?: string;
  thumbnailRule?: 'first_frame_v1';
  auditReport?: DubbingAuditReport | null;
  backgroundMusicTrack?: BackgroundMusicTrack | null;
  hasStoredVideoBlob?: boolean;
}
