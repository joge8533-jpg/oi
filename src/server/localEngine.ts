import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { createRequire } from 'module';
import { promisify } from 'util';
import { pipeline, env as transformersEnv, Tensor } from '@huggingface/transformers';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { createWorker } from 'tesseract.js';
import wavefilePkg from 'wavefile';
import type {
  AnalyzeVideoResponse,
  AssistantResponsePayload,
  BaseVoiceName,
  GlossaryEntry,
  MusicRecipe,
  SfxRecipe,
  TargetLanguageCode,
  TimingFitStrategy,
  VisualArtRecipe,
  VoiceCloneProfile,
  VoiceCreationVibe,
} from '../types.ts';
import { SUPPORTED_LANGUAGES } from '../types.ts';

const { WaveFile } = wavefilePkg as unknown as {
  WaveFile: new (data?: Uint8Array | Buffer) => {
    toBitDepth: (bitDepth: string) => void;
    getSamples: (interleaved?: boolean, OutputObject?: typeof Float32Array) => Float32Array;
  };
};

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

let FFMPEG_BIN = 'ffmpeg';
try {
  const ff = require('@ffmpeg-installer/ffmpeg') as { path?: string };
  if (ff?.path && fs.existsSync(ff.path)) FFMPEG_BIN = ff.path;
} catch {
  // system ffmpeg fallback
}

const CPU_COUNT = Math.max(1, os.cpus()?.length || 2);
const FFMPEG_THREADS = String(Math.min(2, CPU_COUNT));
const DADOS = process.env.VOX_DATA || '.';
const PY_BIN = path.join(
  DADOS,
  '.venv',
  process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python',
);
const TMP_DIR = path.join(os.tmpdir(), 'voxframe_local_engine');
fs.mkdirSync(TMP_DIR, { recursive: true });

// Strictly cap ONNX / WASM worker threads for smooth execution on 2-core PCs
try {
  if (transformersEnv.backends?.onnx?.wasm) {
    transformersEnv.backends.onnx.wasm.numThreads = 2;
  }
} catch {
  // ignore
}

type WhisperTranscriber = {
  (
    audio: Float32Array,
    options?: Record<string, unknown>,
  ): Promise<{
    text?: string;
    chunks?: Array<{ timestamp?: [number | null, number | null]; text?: string }>;
  }>;
  processor: (audio: Float32Array) => Promise<{ input_features: unknown }>;
  model: {
    forward: (inputs: Record<string, unknown>) => Promise<{ logits: { data: Float32Array; dims: number[] } }>;
  };
  tokenizer: {
    convert_tokens_to_ids?: (tokens: string[]) => number[];
    encode?: (text: string, options?: { add_special_tokens?: boolean }) => number[];
    model?: {
      tokens_to_ids?: Map<string, number>;
    };
  };
};

let whisperSingletonPromise: Promise<WhisperTranscriber> | null = null;
let serializedInferenceQueue: Promise<unknown> = Promise.resolve();

function enqueueCpuWork<T>(fn: () => Promise<T>): Promise<T> {
  const next = serializedInferenceQueue.then(fn, fn);
  serializedInferenceQueue = next.catch(() => undefined);
  return next;
}

async function getWhisperTranscriber(): Promise<WhisperTranscriber> {
  if (!whisperSingletonPromise) {
    whisperSingletonPromise = (async () => {
      const modelId = process.env.VOX_WHISPER_MODEL || 'Xenova/whisper-base';
      const inst = (await pipeline('automatic-speech-recognition', modelId, {
        dtype: 'q8',
        device: 'cpu',
      })) as unknown as WhisperTranscriber;
      return inst;
    })().catch((err) => {
      whisperSingletonPromise = null;
      throw err;
    });
  }
  return whisperSingletonPromise;
}

const WHISPER_LANG_CODE_NAMES: Record<string, string> = {
  en: 'english',
  pt: 'portuguese',
  es: 'spanish',
  fr: 'french',
  de: 'german',
  it: 'italian',
  ja: 'japanese',
  ko: 'korean',
  zh: 'chinese',
  ru: 'russian',
  ar: 'arabic',
  hi: 'hindi',
  nl: 'dutch',
  pl: 'polish',
  tr: 'turkish',
};

const WHISPER_LANG_LABEL_PT: Record<string, string> = {
  english: 'Inglês',
  portuguese: 'Português',
  spanish: 'Espanhol',
  french: 'Francês',
  german: 'Alemão',
  italian: 'Italiano',
  japanese: 'Japonês',
  korean: 'Coreano',
  chinese: 'Chinês',
  russian: 'Russo',
  arabic: 'Árabe',
  hindi: 'Hindi',
  dutch: 'Holandês',
  polish: 'Polonês',
  turkish: 'Turco',
};

function resolveWhisperTokenId(tokenizer: WhisperTranscriber['tokenizer'], token: string): number | undefined {
  try {
    if (typeof tokenizer.convert_tokens_to_ids === 'function') {
      const [id] = tokenizer.convert_tokens_to_ids([token]);
      if (typeof id === 'number' && Number.isFinite(id) && id >= 0) return id;
    }
    const fromMap = tokenizer.model?.tokens_to_ids?.get(token);
    if (typeof fromMap === 'number') return fromMap;
    if (typeof tokenizer.encode === 'function') {
      const [id] = tokenizer.encode(token, { add_special_tokens: false });
      if (typeof id === 'number' && Number.isFinite(id) && id >= 0) return id;
    }
  } catch {
    // ignore
  }
  return undefined;
}

async function detectWhisperLanguage(
  transcriber: WhisperTranscriber,
  samples: Float32Array,
): Promise<{ whisperLanguage: string; isoCode: string; ptLabel: string }> {
  try {
    const startId = resolveWhisperTokenId(transcriber.tokenizer, '<|startoftranscript|>') ?? 50258;
    const snippet = samples.subarray(0, Math.min(samples.length, 16000 * 24));
    const { input_features } = await transcriber.processor(snippet);
    const decoderInputIds = new Tensor('int64', BigInt64Array.from([BigInt(startId)]), [1, 1]);
    const out = await transcriber.model.forward({
      input_features,
      decoder_input_ids: decoderInputIds,
    });
    const logits = out?.logits?.data;
    const vocabSize = out?.logits?.dims?.[2] ?? 0;
    if (!logits || vocabSize <= 0) {
      return { whisperLanguage: 'english', isoCode: 'en', ptLabel: 'Inglês' };
    }

    let bestCode = 'en';
    let bestScore = -Infinity;
    for (const code of Object.keys(WHISPER_LANG_CODE_NAMES)) {
      const tokenId = resolveWhisperTokenId(transcriber.tokenizer, `<|${code}|>`);
      if (tokenId !== undefined && tokenId >= 0 && tokenId < vocabSize) {
        const score = logits[tokenId];
        if (score > bestScore) {
          bestScore = score;
          bestCode = code;
        }
      }
    }
    const whisperLanguage = WHISPER_LANG_CODE_NAMES[bestCode] || 'english';
    return {
      whisperLanguage,
      isoCode: bestCode,
      ptLabel: WHISPER_LANG_LABEL_PT[whisperLanguage] || 'Desconhecido',
    };
  } catch {
    return { whisperLanguage: 'english', isoCode: 'en', ptLabel: 'Inglês' };
  }
}

const VALID_BASE_VOICES: BaseVoiceName[] = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'];

const VOICE_BASE_META: Record<
  BaseVoiceName,
  { gender: 'male' | 'female' | 'neutral'; typicalPitchHz: number }
> = {
  Charon: { gender: 'male', typicalPitchHz: 112 },
  Fenrir: { gender: 'male', typicalPitchHz: 134 },
  Puck: { gender: 'neutral', typicalPitchHz: 158 },
  Kore: { gender: 'female', typicalPitchHz: 204 },
  Zephyr: { gender: 'female', typicalPitchHz: 226 },
};

function normalizeBaseVoice(voice?: string): BaseVoiceName {
  if (voice && VALID_BASE_VOICES.includes(voice as BaseVoiceName)) {
    return voice as BaseVoiceName;
  }
  return 'Kore';
}

function chooseBaseVoiceFromPitch(pitchHz: number): BaseVoiceName {
  if (pitchHz <= 122) return 'Charon';
  if (pitchHz <= 156) return 'Fenrir';
  if (pitchHz <= 184) return 'Puck';
  if (pitchHz <= 214) return 'Kore';
  return 'Zephyr';
}

function sanitizeStylePromptForVoice(rawPrompt: string | undefined, baseVoice: BaseVoiceName): string {
  const meta = VOICE_BASE_META[baseVoice];
  let cleaned = (
    rawPrompt ||
    'Vibrant, expressive natural dubbing voice with warm resonance and clear human phrasing.'
  ).trim();
  if (meta.gender === 'male') {
    cleaned = cleaned.replace(/\b(female|woman|feminine|feminina|mulher)\b/gi, 'masculine');
  } else if (meta.gender === 'female') {
    cleaned = cleaned.replace(/\b(male|man|masculine|masculino|homem|baritone)\b/gi, 'feminine');
  }
  return cleaned;
}

function estimatePitchHz(samples: Float32Array, sampleRate = 16000): number | undefined {
  if (samples.length < sampleRate * 0.15) return undefined;
  const frameLen = 1024;
  const hop = 512;
  const minLag = Math.floor(sampleRate / 320); // max ~320 Hz
  const maxLag = Math.floor(sampleRate / 68); // min ~68 Hz
  const pitches: number[] = [];

  for (let start = 0; start + frameLen < samples.length; start += hop) {
    let energy = 0;
    for (let i = 0; i < frameLen; i++) {
      const v = samples[start + i];
      energy += v * v;
    }
    const rms = Math.sqrt(energy / frameLen);
    if (rms < 0.015) continue;

    let bestLag = -1;
    let bestCorr = 0.38;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let num = 0;
      let d1 = 0;
      let d2 = 0;
      const n = frameLen - lag;
      for (let i = 0; i < n; i++) {
        const a = samples[start + i];
        const b = samples[start + i + lag];
        num += a * b;
        d1 += a * a;
        d2 += b * b;
      }
      const denom = Math.sqrt(d1 * d2);
      if (denom > 1e-8) {
        const corr = num / denom;
        if (corr > bestCorr) {
          bestCorr = corr;
          bestLag = lag;
        }
      }
    }
    if (bestLag > 0) {
      pitches.push(sampleRate / bestLag);
    }
  }

  if (pitches.length === 0) return undefined;
  pitches.sort((a, b) => a - b);
  return Math.round(pitches[Math.floor(pitches.length * 0.5)]);
}

function measureWindowRms(samples: Float32Array, startSec: number, endSec: number, sampleRate = 16000): number {
  const sIdx = Math.max(0, Math.floor(startSec * sampleRate));
  const eIdx = Math.min(samples.length, Math.ceil(endSec * sampleRate));
  if (eIdx <= sIdx) return 0;
  let sum = 0;
  for (let i = sIdx; i < eIdx; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / (eIdx - sIdx));
}

function computeSpectralTone(samples: Float32Array): { warmthDb: number; clarityDb: number } {
  if (samples.length < 2048) return { warmthDb: 2, clarityDb: 2 };
  // Simple zero-crossing ratio estimates high-frequency brightness vs chest warmth
  let crossings = 0;
  let energy = 0;
  const maxN = Math.min(samples.length, 16000 * 12);
  for (let i = 1; i < maxN; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if ((a >= 0 && b < 0) || (a < 0 && b >= 0)) crossings++;
    energy += b * b;
  }
  const rms = Math.sqrt(energy / Math.max(1, maxN));
  if (rms < 0.005) return { warmthDb: 2, clarityDb: 2 };
  const zcrPerSec = (crossings / maxN) * 16000;
  const clarityDb = zcrPerSec < 1300 ? 3 : zcrPerSec > 2600 ? 1 : 2;
  const warmthDb = zcrPerSec > 2200 ? 3 : zcrPerSec < 1100 ? 1.5 : 2.5;
  return { warmthDb, clarityDb };
}

async function decodeMediaBase64ToWav16k(
  mediaBase64: string,
  mimeType: string,
): Promise<{ wavPath: string; samples: Float32Array; durationSec: number }> {
  const id = crypto.randomUUID();
  const ext = mimeType.includes('webm')
    ? '.webm'
    : mimeType.includes('mp3') || mimeType.includes('mpeg')
      ? '.mp3'
      : mimeType.includes('ogg')
        ? '.ogg'
        : mimeType.includes('wav')
          ? '.wav'
          : '.mp4';
  const rawPath = path.join(TMP_DIR, `in_${id}${ext}`);
  const wavPath = path.join(TMP_DIR, `pcm_${id}.wav`);
  try {
    await fs.promises.writeFile(rawPath, Buffer.from(mediaBase64, 'base64'));
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-threads',
        FFMPEG_THREADS,
        '-loglevel',
        'error',
        '-i',
        rawPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'pcm_s16le',
        wavPath,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    const wavBuf = await fs.promises.readFile(wavPath);
    const wav = new WaveFile(wavBuf);
    wav.toBitDepth('32f');
    const samples = wav.getSamples(false, Float32Array);
    return {
      wavPath,
      samples,
      durationSec: samples.length / 16000,
    };
  } finally {
    fs.promises.unlink(rawPath).catch(() => {});
  }
}

async function tryFasterWhisperPython(wavPath: string): Promise<{
  language: string;
  segments: Array<{ start: number; end: number; text: string }>;
} | null> {
  if (!fs.existsSync(PY_BIN)) return null;
  const pyCode = [
    'import json, os, sys',
    'os.environ.setdefault("OMP_NUM_THREADS", "2")',
    'os.environ.setdefault("MKL_NUM_THREADS", "2")',
    'from faster_whisper import WhisperModel',
    'm = WhisperModel("base", device="cpu", compute_type="int8", cpu_threads=2)',
    'segs, info = m.transcribe(sys.argv[1], vad_filter=True)',
    'out = {"language": info.language or "en", "segments": [{"start": round(float(s.start), 2), "end": round(float(s.end), 2), "text": s.text.strip()} for s in segs if s.text.strip()]}',
    'print("@@FW" + json.dumps(out, ensure_ascii=False))',
  ].join('\n');
  try {
    const out = await new Promise<string>((resolve, reject) => {
      let stdout = '';
      const p = spawn(PY_BIN, ['-c', pyCode, wavPath], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const timer = setTimeout(() => {
        p.kill();
        reject(new Error('timeout'));
      }, 90_000);
      p.stdout.on('data', (d) => (stdout += d.toString()));
      p.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      p.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(stdout);
        else reject(new Error(`exit ${code}`));
      });
    });
    const idx = out.indexOf('@@FW');
    if (idx < 0) return null;
    return JSON.parse(out.slice(idx + 4)) as {
      language: string;
      segments: Array<{ start: number; end: number; text: string }>;
    };
  } catch {
    return null;
  }
}

async function tryArgosTranslatePython(
  texts: string[],
  sourceIso: string,
  targetIso: string,
): Promise<string[] | null> {
  if (!fs.existsSync(PY_BIN) || texts.length === 0) return null;
  const fromCode = sourceIso.split('-')[0].toLowerCase();
  const toCode = targetIso.split('-')[0].toLowerCase();
  if (fromCode === toCode) return texts;
  const pyCode = [
    'import json, sys',
    'import argostranslate.translate as tr',
    'payload = json.loads(sys.stdin.read())',
    'src, dst, lines = payload["src"], payload["dst"], payload["lines"]',
    'installed = tr.get_installed_languages()',
    'def translate_line(txt):',
    '    return tr.translate(txt, src, dst)',
    'out = [translate_line(t) for t in lines]',
    'print("@@ARGOS" + json.dumps(out, ensure_ascii=False))',
  ].join('\n');

  try {
    const out = await new Promise<string>((resolve, reject) => {
      let stdout = '';
      const p = spawn(PY_BIN, ['-c', pyCode], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const timer = setTimeout(() => {
        p.kill();
        reject(new Error('timeout'));
      }, 25_000);
      p.stdout.on('data', (d) => (stdout += d.toString()));
      p.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      p.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(stdout);
        else reject(new Error(`exit ${code}`));
      });
      p.stdin.end(JSON.stringify({ src: fromCode, dst: toCode, lines: texts }));
    });
    const idx = out.indexOf('@@ARGOS');
    if (idx < 0) return null;
    const parsed = JSON.parse(out.slice(idx + 7)) as string[];
    return Array.isArray(parsed) && parsed.length === texts.length ? parsed : null;
  } catch {
    return null;
  }
}

function getIsoTargetCode(targetLanguage: TargetLanguageCode): string {
  const short = targetLanguage.split('-')[0].toLowerCase();
  if (targetLanguage === 'pt-BR') return 'pt';
  return short || 'pt';
}

function protectGlossaryTokens(
  text: string,
  glossary?: GlossaryEntry[],
): { masked: string; restore: (translated: string) => string } {
  const replacements: Array<{ placeholder: string; value: string }> = [];
  let masked = text;
  // Also preserve acting cue tags like <laugh>, <sigh>
  masked = masked.replace(/<\/?(?:laugh|chuckle|sigh|gasp|breath|sob)[^>]*>/gi, (m) => {
    const token = `__CUE${replacements.length}__`;
    replacements.push({ placeholder: token, value: m });
    return token;
  });

  if (Array.isArray(glossary)) {
    for (const g of glossary) {
      const src = g.sourceTerm?.trim();
      const dst = g.targetTerm?.trim();
      if (!src || !dst) continue;
      const escaped = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu');
      if (regex.test(masked)) {
        const token = `__TERM${replacements.length}__`;
        replacements.push({ placeholder: token, value: dst });
        masked = masked.replace(regex, token);
      }
    }
  }

  return {
    masked,
    restore: (translated: string) => {
      let out = translated;
      for (const r of replacements) {
        out = out.replace(new RegExp(r.placeholder, 'gi'), r.value);
      }
      return out.replace(/\s+/g, ' ').trim();
    },
  };
}

function tightenForTimingStrategy(text: string, slotDurationSec: number, strategy?: TimingFitStrategy): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (!trimmed || strategy === 'smart_fit' || !strategy) return trimmed;
  const maxWordsPerSec = strategy === 'concise' ? 2.1 : 2.35;
  const maxWords = Math.max(2, Math.floor(Math.max(0.8, slotDurationSec) * maxWordsPerSec));
  const words = trimmed.split(/\s+/);
  if (words.length <= maxWords) return trimmed;

  // Trim redundant polite filler words in Portuguese/English while preserving meaning
  const compact = trimmed
    .replace(/\b(então|basicamente|na verdade|tipo assim|ou seja|simplesmente|praticamente)\b,?\s*/gi, '')
    .replace(/\b(basically|actually|honestly|just|literally|you know)\b,?\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return compact || trimmed;
}

const translationCache = new Map<string, string>();

async function translateTextOpen(
  text: string,
  sourceIso: string,
  targetLanguage: TargetLanguageCode,
  glossary?: GlossaryEntry[],
): Promise<string> {
  const clean = text.trim();
  if (!clean) return '';
  const targetIso = getIsoTargetCode(targetLanguage);
  const normalizedSrc = sourceIso ? sourceIso.split('-')[0].toLowerCase() : 'auto';
  if (normalizedSrc !== 'auto' && normalizedSrc === targetIso) {
    return applyGlossaryReplacementsOnly(clean, glossary);
  }

  const { masked, restore } = protectGlossaryTokens(clean, glossary);
  const cacheKey = `${normalizedSrc}|${targetIso}|${masked}`;
  const cached = translationCache.get(cacheKey);
  if (cached) return restore(cached);

  // Try Argos Translate local Python if available
  const argos = await tryArgosTranslatePython([masked], normalizedSrc === 'auto' ? 'en' : normalizedSrc, targetIso);
  if (argos?.[0]) {
    translationCache.set(cacheKey, argos[0]);
    return restore(argos[0]);
  }

  // Fast keyless public neural translate fallback
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      normalizedSrc || 'auto',
    )}&tl=${encodeURIComponent(targetIso)}&dt=t&q=${encodeURIComponent(masked)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const json = (await res.json()) as [Array<[string, string]>, ...unknown[]];
      const combined = Array.isArray(json?.[0])
        ? json[0].map((part) => (Array.isArray(part) ? part[0] || '' : '')).join('')
        : '';
      if (combined.trim()) {
        translationCache.set(cacheKey, combined.trim());
        return restore(combined.trim());
      }
    }
  } catch {
    // offline fallback below
  }

  return restore(masked);
}

function applyGlossaryReplacementsOnly(text: string, glossary?: GlossaryEntry[]): string {
  let out = text;
  if (!Array.isArray(glossary)) return out;
  for (const g of glossary) {
    const src = g.sourceTerm?.trim();
    const dst = g.targetTerm?.trim();
    if (!src || !dst || src.toLowerCase() === dst.toLowerCase()) continue;
    const escaped = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu'), () => dst);
  }
  return out;
}

function inferEmotionCueFromText(text: string): string {
  const lower = text.toLowerCase();
  if (text.includes('!')) {
    if (/(wow|incrível|uai|nossa|caramba|olha|cuidado|parabéns|consegui|yes|let's go)/i.test(lower)) {
      return 'excited and energetic';
    }
    return 'empathetic and urgent';
  }
  if (text.includes('?')) return 'curious and expressive';
  if (/(haha|hehe|risos|<laugh>|<chuckle>)/i.test(lower)) return 'warm amused smile';
  if (/(triste|pena|sozinho|vazia|perdi|sad|sorry|<sigh>)/i.test(lower)) return 'reflective warm sincerity';
  return 'natural conversational energy';
}

function groupWhisperChunksIntoSegments(
  chunks: Array<{ timestamp?: [number | null, number | null]; text?: string }>,
  totalDurationSec: number,
  samples: Float32Array,
): Array<{ startTime: number; endTime: number; text: string; pitchHz?: number }> {
  const cleaned = chunks
    .map((c, idx) => {
      const text = (c.text || '').trim();
      const s = Math.max(0, Number(c.timestamp?.[0] ?? 0));
      const nextStart = chunks[idx + 1]?.timestamp?.[0];
      const rawEnd = c.timestamp?.[1];
      const e = Math.max(
        s + 0.35,
        Number(rawEnd ?? (typeof nextStart === 'number' ? nextStart : Math.min(totalDurationSec, s + 2.4))),
      );
      return { startTime: s, endTime: Math.min(totalDurationSec || e + 1, e), text };
    })
    .filter((c) => c.text.length > 0);

  if (cleaned.length === 0) return [];

  const merged: Array<{ startTime: number; endTime: number; text: string; pitchHz?: number }> = [];
  for (const ch of cleaned) {
    const prev = merged[merged.length - 1];
    const gap = prev ? ch.startTime - prev.endTime : Infinity;
    const prevEndsSentence = prev ? /[.!?…]$/.test(prev.text) : true;
    const combinedDuration = prev ? ch.endTime - prev.startTime : 0;
    const combinedWords = prev ? `${prev.text} ${ch.text}`.split(/\s+/).length : 999;

    if (prev && !prevEndsSentence && gap <= 0.45 && combinedDuration <= 5.2 && combinedWords <= 18) {
      prev.endTime = Number(Math.max(prev.endTime, ch.endTime).toFixed(2));
      prev.text = `${prev.text} ${ch.text}`.replace(/\s+/g, ' ').trim();
    } else if (prev && gap <= 0.14 && combinedDuration <= 3.8 && combinedWords <= 12) {
      prev.endTime = Number(Math.max(prev.endTime, ch.endTime).toFixed(2));
      prev.text = `${prev.text} ${ch.text}`.replace(/\s+/g, ' ').trim();
    } else {
      merged.push({
        startTime: Number(ch.startTime.toFixed(2)),
        endTime: Number(ch.endTime.toFixed(2)),
        text: ch.text,
      });
    }
  }

  for (const seg of merged) {
    const sIdx = Math.max(0, Math.floor(seg.startTime * 16000));
    const eIdx = Math.min(samples.length, Math.ceil(seg.endTime * 16000));
    if (eIdx - sIdx > 2400) {
      seg.pitchHz = estimatePitchHz(samples.subarray(sIdx, eIdx), 16000);
    }
  }

  return merged;
}

type OcrWorker = Awaited<ReturnType<typeof createWorker>>;
let ocrWorkerPromise: Promise<OcrWorker> | null = null;

async function getOcrWorker(): Promise<OcrWorker> {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      try {
        return await createWorker(['eng', 'por'], 1, {
          cachePath: '.',
          logger: () => {},
        });
      } catch {
        return await createWorker('eng', 1, {
          cachePath: '.',
          logger: () => {},
        });
      }
    })().catch((err) => {
      ocrWorkerPromise = null;
      throw err;
    });
  }
  return ocrWorkerPromise;
}

function decodeImageBase64Safe(raw: string): Buffer | null {
  const cleaned = (raw || '').replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
  if (!cleaned) return null;
  try {
    const buf = Buffer.from(cleaned, 'base64');
    return buf.length >= 64 ? buf : null;
  } catch {
    return null;
  }
}

async function detectEmbeddedSubtitlesWithOcr(previewSheetBase64?: string): Promise<boolean> {
  const imgBuf = decodeImageBase64Safe(previewSheetBase64 || '');
  if (!imgBuf) return false;
  try {
    return await enqueueCpuWork(async () => {
      const worker = await getOcrWorker();
      const { data } = await worker.recognize(imgBuf);
      const lines = (data.text || '')
        .split(/\r?\n/)
        .map((l) => l.replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, '').trim())
        .filter((l) => l.length >= 6 && /[a-zA-ZÀ-ÿ]{3,}/.test(l));
      return lines.length >= 2;
    });
  } catch {
    return false;
  }
}

export async function analyzeMediaLocal(params: {
  audioBase64: string;
  mimeType: string;
  targetLanguage: TargetLanguageCode;
  measuredPitchHz?: number;
  speakerSimilarity?: number;
  previewSheetBase64?: string;
  glossary?: GlossaryEntry[];
  timingStrategy?: TimingFitStrategy;
}): Promise<AnalyzeVideoResponse> {
  const simPct = Math.max(50, Math.min(100, Number(params.speakerSimilarity ?? 85)));
  const { wavPath, samples, durationSec } = await decodeMediaBase64ToWav16k(
    params.audioBase64,
    params.mimeType,
  );

  try {
    const rmsAll = measureWindowRms(samples, 0, durationSec);
    if (rmsAll < 0.0025 || durationSec < 0.25) {
      const hasSubs = await detectEmbeddedSubtitlesWithOcr(params.previewSheetBase64);
      return {
        detectedSourceLanguage: 'Sem fala detectada',
        hasVoice: false,
        hasEmbeddedSubtitles: hasSubs,
        speakers: [],
        segments: [],
      };
    }

    const result = await enqueueCpuWork(async () => {
      // 1. Prefer faster-whisper if installed in local PC .venv
      const pyFw = await tryFasterWhisperPython(wavPath);
      if (pyFw && pyFw.segments.length > 0) {
        const mappedChunks = pyFw.segments.map((s) => ({
          timestamp: [s.start, s.end] as [number, number],
          text: s.text,
        }));
        const iso = pyFw.language.split('-')[0].toLowerCase();
        const langName = WHISPER_LANG_CODE_NAMES[iso] || 'english';
        return {
          isoCode: iso,
          ptLabel: WHISPER_LANG_LABEL_PT[langName] || 'Desconhecido',
          chunks: mappedChunks,
        };
      }

      // 2. Built-in CPU quantized Whisper ONNX (2 threads max)
      const transcriber = await getWhisperTranscriber();
      const detected = await detectWhisperLanguage(transcriber, samples);
      const out = await transcriber(samples, {
        language: detected.whisperLanguage,
        task: 'transcribe',
        return_timestamps: true,
        chunk_length_s: 24,
        stride_length_s: 4,
      });

      const chunks =
        Array.isArray(out.chunks) && out.chunks.length > 0
          ? out.chunks
          : out.text?.trim()
            ? [{ timestamp: [0, Math.max(1.2, durationSec)] as [number | null, number | null], text: out.text.trim() }]
            : [];

      return {
        isoCode: detected.isoCode,
        ptLabel: detected.ptLabel,
        chunks,
      };
    });

    const grouped = groupWhisperChunksIntoSegments(result.chunks, durationSec, samples);
    const hasEmbeddedSubtitles = await detectEmbeddedSubtitlesWithOcr(params.previewSheetBase64);

    if (grouped.length === 0) {
      return {
        detectedSourceLanguage: 'Sem fala detectada',
        hasVoice: false,
        hasEmbeddedSubtitles,
        speakers: [],
        segments: [],
      };
    }

    // Acoustic speaker profiling (1 primary speaker + automatic secondary speaker if distinct pitch cluster >= 38 Hz separation)
    const measuredPitches = grouped
      .map((g) => g.pitchHz)
      .filter((p): p is number => typeof p === 'number' && p > 65);
    const globalMedianPitch =
      params.measuredPitchHz && params.measuredPitchHz > 65
        ? Math.round(params.measuredPitchHz)
        : measuredPitches.length > 0
          ? Math.round(
              [...measuredPitches].sort((a, b) => a - b)[Math.floor(measuredPitches.length * 0.5)],
            )
          : 155;

    const tone = computeSpectralTone(samples);
    const highCluster = measuredPitches.filter((p) => p - globalMedianPitch >= 38);
    const lowCluster = measuredPitches.filter((p) => globalMedianPitch - p >= 38);
    const useTwoSpeakers =
      grouped.length >= 4 &&
      ((highCluster.length >= 2 && measuredPitches.length - highCluster.length >= 2) ||
        (lowCluster.length >= 2 && measuredPitches.length - lowCluster.length >= 2));

    const secondaryPitch = useTwoSpeakers
      ? highCluster.length >= 2
        ? Math.round(highCluster.reduce((a, b) => a + b, 0) / highCluster.length)
        : Math.round(lowCluster.reduce((a, b) => a + b, 0) / lowCluster.length)
      : globalMedianPitch;

    const primaryBase = chooseBaseVoiceFromPitch(globalMedianPitch);
    const secondaryBase = chooseBaseVoiceFromPitch(secondaryPitch);
    const simScale = Math.max(0.35, Math.min(1, simPct / 100));

    const makeSpeakerProfile = (id: string, label: string, pitchHz: number, base: BaseVoiceName) => {
      // Keep pitchAdjustmentSemitones = 0 so the matched neural voice stays 100% natural without phase-vocoder artifacts
      return {
        speakerId: id,
        speakerLabel: label,
        genderEstimate: VOICE_BASE_META[base].gender,
        estimatedPitchHz: pitchHz,
        baseVoice: base,
        pitchAdjustmentSemitones: 0,
        warmthDb: Math.min(2.5, tone.warmthDb),
        clarityDb: Math.min(2.0, tone.clarityDb),
        speakingRate: 1.0,
        vocalSignature:
          VOICE_BASE_META[base].gender === 'male'
            ? `Timbre masculino natural (~${pitchHz} Hz) com presença vocal equilibrada.`
            : VOICE_BASE_META[base].gender === 'female'
              ? `Timbre feminino expressivo (~${pitchHz} Hz) com articulação clara e natural.`
              : `Timbre neutro dinâmico (~${pitchHz} Hz) com boa dicção para narração.`,
        stylePrompt: sanitizeStylePromptForVoice(
          'Vibrant natural dubbing voice with clear studio diction and authentic human phrasing.',
          base,
        ),
      };
    };

    const speakers = [makeSpeakerProfile('speaker_1', 'Locutor 1', globalMedianPitch, primaryBase)];
    if (useTwoSpeakers && secondaryBase !== primaryBase) {
      speakers.push(makeSpeakerProfile('speaker_2', 'Locutor 2', secondaryPitch, secondaryBase));
    }

    // Translate all segments respecting glossary & timing budget
    const segments: AnalyzeVideoResponse['segments'] = [];
    for (const seg of grouped) {
      const slotDur = Math.max(0.4, seg.endTime - seg.startTime);
      const rawTranslated = await translateTextOpen(
        seg.text,
        result.isoCode,
        params.targetLanguage,
        params.glossary,
      );
      const translatedText = tightenForTimingStrategy(
        rawTranslated || seg.text,
        slotDur,
        params.timingStrategy,
      );
      const isSecondary =
        speakers.length > 1 &&
        typeof seg.pitchHz === 'number' &&
        Math.abs(seg.pitchHz - secondaryPitch) + 12 < Math.abs(seg.pitchHz - globalMedianPitch);

      segments.push({
        speakerId: isSecondary ? 'speaker_2' : 'speaker_1',
        startTime: seg.startTime,
        endTime: seg.endTime,
        originalText: seg.text,
        translatedText,
        emotionCue: inferEmotionCueFromText(seg.text),
      });
    }

    return {
      detectedSourceLanguage: result.ptLabel,
      hasVoice: true,
      hasEmbeddedSubtitles,
      speakers,
      segments,
    };
  } finally {
    fs.promises.unlink(wavPath).catch(() => {});
  }
}

export async function analyzeSilentVideoLocal(params: {
  videoBase64?: string;
  videoMimeType?: string;
  frames?: Array<{ timeSec: number; jpegBase64: string }>;
  sheets?: Array<{
    startSec: number;
    endSec: number;
    timestamps: number[];
    jpegBase64: string;
  }>;
  durationSec: number;
  targetLanguage: TargetLanguageCode;
  narrationPrompt?: string;
  glossary?: GlossaryEntry[];
}): Promise<AnalyzeVideoResponse> {
  const safeDuration = Math.max(1.5, Number(params.durationSec) || 10);
  const extractedLines: Array<{ startTime: number; endTime: number; text: string }> = [];

  // OCR across frames or storyboard sheets using warm Tesseract.js singleton (no Gemini!)
  if (params.frames?.length || params.sheets?.length) {
    try {
      await enqueueCpuWork(async () => {
        const worker = await getOcrWorker();
        if (params.frames?.length) {
          for (let i = 0; i < params.frames.length; i++) {
            const f = params.frames[i];
            const imgBuf = decodeImageBase64Safe(f.jpegBase64);
            if (!imgBuf) continue;
            try {
              const { data } = await worker.recognize(imgBuf);
              const cleaned = (data.text || '')
                .replace(/\s+/g, ' ')
                .replace(/[^a-zA-ZÀ-ÿ0-9\s.,!?'"-]/g, '')
                .trim();
              if (cleaned.length >= 4 && /[a-zA-ZÀ-ÿ]{3,}/.test(cleaned)) {
                const nextTime = params.frames[i + 1]?.timeSec ?? safeDuration;
                extractedLines.push({
                  startTime: Number(f.timeSec.toFixed(2)),
                  endTime: Number(Math.max(f.timeSec + 1.1, Math.min(safeDuration, nextTime)).toFixed(2)),
                  text: cleaned,
                });
              }
            } catch (frameErr) {
              console.warn('OCR frame skip:', frameErr);
            }
          }
        } else if (params.sheets?.length) {
          for (const sheet of params.sheets) {
            const imgBuf = decodeImageBase64Safe(sheet.jpegBase64);
            if (!imgBuf) continue;
            try {
              const { data } = await worker.recognize(imgBuf);
              const isReadableLine = (rawLine: string, conf?: number): string | null => {
                if (typeof conf === 'number' && conf > 0 && conf < 46) return null;
                const cleaned = rawLine
                  .replace(/^\s*#\d+\s*t=\d+\.\d+s/i, '')
                  .replace(/[|~^_`\\]/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim();
                if (cleaned.length < 4) return null;
                // Require at least two real words (>= 2 letters with vowels) or one clear >= 4-letter word
                const words = cleaned.match(/[\p{L}]{2,}/gu) || [];
                const wordsWithVowel = words.filter((w) => /[aeiouáéíóúàâêôãõü]/i.test(w));
                if (wordsWithVowel.length === 0) return null;
                if (wordsWithVowel.length === 1 && wordsWithVowel[0].length < 4) return null;
                const weirdChars = (cleaned.match(/[^a-zA-ZÀ-ÿ0-9\s.,!?'"():;-]/g) || []).length;
                if (weirdChars > 2) return null;
                return cleaned;
              };

              const rawLines = Array.isArray((data as { lines?: Array<{ text?: string; confidence?: number }> }).lines)
                ? ((data as { lines?: Array<{ text?: string; confidence?: number }> }).lines ?? []).map((l) =>
                    isReadableLine(l.text || '', l.confidence),
                  )
                : (data.text || '').split(/\r?\n/).map((l) => isReadableLine(l, data.confidence));

              const rows = rawLines.filter((r): r is string => Boolean(r));
              if (rows.length > 0) {
                const span = Math.max(1.2, sheet.endSec - sheet.startSec);
                const perRow = span / rows.length;
                rows.forEach((row, rIdx) => {
                  const st = sheet.startSec + rIdx * perRow;
                  const en = Math.min(safeDuration, st + Math.max(1.1, perRow));
                  extractedLines.push({
                    startTime: Number(st.toFixed(2)),
                    endTime: Number(en.toFixed(2)),
                    text: row,
                  });
                });
              }
            } catch (sheetErr) {
              console.warn('OCR sheet skip:', sheetErr);
            }
          }
        }
      });
    } catch (ocrErr) {
      console.warn('Silent video OCR warning:', ocrErr);
      ocrWorkerPromise = null;
    }
  }

  // Deduplicate identical consecutive OCR captions
  const deduped: Array<{ startTime: number; endTime: number; text: string }> = [];
  for (const item of extractedLines) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.text.toLowerCase() === item.text.toLowerCase()) {
      prev.endTime = Number(Math.max(prev.endTime, item.endTime).toFixed(2));
    } else {
      deduped.push({ ...item });
    }
  }

  const speakers: AnalyzeVideoResponse['speakers'] = [
    {
      speakerId: 'speaker_1',
      speakerLabel: 'Locutor 1',
      genderEstimate: 'male',
      estimatedPitchHz: 132,
      baseVoice: 'Fenrir',
      pitchAdjustmentSemitones: 0,
      warmthDb: 2.5,
      clarityDb: 2.5,
      speakingRate: 1.0,
      vocalSignature: 'Narrador expressivo com presença clara para legendas e roteiro.',
      stylePrompt: 'Engaging natural Brazilian Portuguese storyteller voice.',
    },
  ];

  if (deduped.length > 0) {
    const segments: AnalyzeVideoResponse['segments'] = [];
    for (const row of deduped) {
      const translated = await translateTextOpen(row.text, 'auto', params.targetLanguage, params.glossary);
      segments.push({
        speakerId: 'speaker_1',
        startTime: row.startTime,
        endTime: row.endTime,
        originalText: row.text,
        translatedText: translated || row.text,
        emotionCue: inferEmotionCueFromText(row.text),
      });
    }
    return {
      detectedSourceLanguage: 'Legendas em Tela (OCR)',
      hasVoice: true,
      hasEmbeddedSubtitles: true,
      speakers,
      segments,
    };
  }

  // If user typed custom narration prompt for a silent video
  const brief = params.narrationPrompt?.trim();
  if (brief) {
    const sentences = brief
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const step = safeDuration / Math.max(1, sentences.length);
    const segments: AnalyzeVideoResponse['segments'] = [];
    for (let i = 0; i < sentences.length; i++) {
      const st = Number((i * step).toFixed(2));
      const en = Number(Math.min(safeDuration, (i + 1) * step - 0.1).toFixed(2));
      const translated = await translateTextOpen(sentences[i], 'auto', params.targetLanguage, params.glossary);
      segments.push({
        speakerId: 'speaker_1',
        startTime: st,
        endTime: Math.max(st + 0.8, en),
        originalText: sentences[i],
        translatedText: translated || sentences[i],
        emotionCue: 'natural storytelling',
      });
    }
    return {
      detectedSourceLanguage: 'Roteiro Visual',
      hasVoice: true,
      hasEmbeddedSubtitles: false,
      speakers,
      segments,
    };
  }

  return {
    detectedSourceLanguage: 'Sem fala ou legenda detectada',
    hasVoice: false,
    hasEmbeddedSubtitles: false,
    speakers: [],
    segments: [],
  };
}

export async function createVoiceCloneLocal(params: {
  audioBase64: string;
  mimeType: string;
  voiceName: string;
  measuredPitchHz?: number;
  durationSec?: number;
}): Promise<VoiceCloneProfile> {
  const { wavPath, samples } = await decodeMediaBase64ToWav16k(params.audioBase64, params.mimeType);
  try {
    const pitch =
      params.measuredPitchHz && params.measuredPitchHz > 65
        ? Math.round(params.measuredPitchHz)
        : estimatePitchHz(samples, 16000) || 155;
    const tone = computeSpectralTone(samples);
    const baseVoice = chooseBaseVoiceFromPitch(pitch);

    return {
      id: `clone_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: params.voiceName.trim() || 'Voz Clonada Local',
      source: 'custom-sample',
      baseVoice,
      estimatedPitchHz: pitch,
      pitchAdjustmentSemitones: 0,
      warmthDb: Math.min(2.5, tone.warmthDb),
      clarityDb: Math.min(2.0, tone.clarityDb),
      speakingRate: 1.0,
      stability: 55,
      similarity: 88,
      styleExaggeration: 30,
      speakerBoost: true,
      vocalSignature: `Clonagem acústica local (${pitch} Hz, calor +${Math.min(2.5, tone.warmthDb)}dB, brilho +${Math.min(2.0, tone.clarityDb)}dB).`,
      stylePrompt: sanitizeStylePromptForVoice(
        'Natural acoustic voice clone with authentic chest resonance and crisp studio articulation.',
        baseVoice,
      ),
      sampleDurationSec: params.durationSec,
      createdAt: new Date().toISOString(),
    };
  } finally {
    fs.promises.unlink(wavPath).catch(() => {});
  }
}

export async function designVoiceProfileLocal(params: {
  voiceName: string;
  genderRegister: 'feminino' | 'masculino' | 'neutro';
  vibe: VoiceCreationVibe;
  description: string;
  preferredBaseVoice?: BaseVoiceName | 'auto';
}): Promise<VoiceCloneProfile> {
  const baseVoice: BaseVoiceName =
    params.preferredBaseVoice && params.preferredBaseVoice !== 'auto'
      ? normalizeBaseVoice(params.preferredBaseVoice)
      : params.genderRegister === 'masculino'
        ? params.vibe === 'harmonico-cinematografico'
          ? 'Charon'
          : 'Fenrir'
        : params.genderRegister === 'feminino'
          ? params.vibe === 'natural-conversacional'
            ? 'Zephyr'
            : 'Kore'
          : 'Puck';

  const desc = (params.description || '').toLowerCase();
  let semitones = 0;
  if (/(grave|profunda|pesada|deep|baixo)/.test(desc)) semitones -= 1.4;
  if (/(aguda|jovem|leve|fina|alta)/.test(desc)) semitones += 1.4;

  const vibeRate =
    params.vibe === 'viral-dinamico'
      ? 1.06
      : params.vibe === 'harmonico-cinematografico'
        ? 0.96
        : 1.0;

  return {
    id: `designed_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: params.voiceName.trim() || 'Voz Studio Local',
    source: 'designed',
    baseVoice,
    estimatedPitchHz: Math.round(VOICE_BASE_META[baseVoice].typicalPitchHz * Math.pow(2, semitones / 12)),
    pitchAdjustmentSemitones: Number(semitones.toFixed(2)),
    warmthDb: params.vibe === 'harmonico-cinematografico' ? 3.5 : 2,
    clarityDb: params.vibe === 'viral-dinamico' ? 3 : 2,
    speakingRate: vibeRate,
    stability: params.vibe === 'viral-dinamico' ? 45 : 58,
    similarity: 84,
    styleExaggeration: params.vibe === 'viral-dinamico' ? 42 : 28,
    speakerBoost: true,
    vocalSignature: params.description.trim()
      ? `${params.description.trim().slice(0, 72)}`
      : `Voz ${params.genderRegister} configurada no perfil ${params.vibe}.`,
    stylePrompt: sanitizeStylePromptForVoice(
      params.description || 'Expressive, warm, high-clarity storytelling voice.',
      baseVoice,
    ),
    createdAt: new Date().toISOString(),
  };
}

export async function refineVoiceProfileLocal(params: {
  currentProfile: VoiceCloneProfile;
  issueDescription: string;
}): Promise<VoiceCloneProfile> {
  const issue = params.issueDescription.toLowerCase();
  const next = { ...params.currentProfile };

  if (/(grave|masculin|homem|grosso|mais baixo|pesado)/.test(issue)) {
    next.pitchAdjustmentSemitones = Math.max(-4, Number((next.pitchAdjustmentSemitones - 1.2).toFixed(2)));
    next.warmthDb = Math.min(6, next.warmthDb + 1.5);
    if (/(homem|masculin|troca)/.test(issue)) {
      next.baseVoice = next.pitchAdjustmentSemitones < -1 ? 'Charon' : 'Fenrir';
    }
  }
  if (/(agud|feminin|mulher|fino|suave|mais alto|leve)/.test(issue)) {
    next.pitchAdjustmentSemitones = Math.min(4, Number((next.pitchAdjustmentSemitones + 1.2).toFixed(2)));
    if (/(mulher|feminin|troca)/.test(issue)) {
      next.baseVoice = next.pitchAdjustmentSemitones > 1 ? 'Zephyr' : 'Kore';
    }
  }
  if (/(lento|devagar|calmo|pausado)/.test(issue)) {
    next.speakingRate = Math.max(0.85, Number((next.speakingRate - 0.08).toFixed(2)));
  }
  if (/(rápido|rapido|dinâmico|dinamico|ágil|veloz)/.test(issue)) {
    next.speakingRate = Math.min(1.2, Number((next.speakingRate + 0.08).toFixed(2)));
  }
  if (/(claro|nítido|nitido|abafado|brilho)/.test(issue)) {
    next.clarityDb = Math.min(6, next.clarityDb + 1.5);
  }

  next.estimatedPitchHz = Math.round(
    VOICE_BASE_META[next.baseVoice].typicalPitchHz * Math.pow(2, next.pitchAdjustmentSemitones / 12),
  );
  next.vocalSignature = `Ajustada localmente: ${params.issueDescription.slice(0, 64)}`;
  return next;
}

function resolveNeuralVoiceName(
  targetLanguage: TargetLanguageCode,
  baseVoice: BaseVoiceName,
  _stylePrompt?: string,
): { edgeVoice: string; pitchOffsetHz: number } {
  // Always keep pitchOffsetHz = 0 so Edge neural voices run in pure un-warped vocal mode
  if (targetLanguage === 'pt-BR') {
    switch (baseVoice) {
      case 'Charon':
      case 'Fenrir':
      case 'Puck':
        return { edgeVoice: 'pt-BR-AntonioNeural', pitchOffsetHz: 0 };
      case 'Kore':
        return { edgeVoice: 'pt-BR-ThalitaMultilingualNeural', pitchOffsetHz: 0 };
      case 'Zephyr':
        return { edgeVoice: 'pt-BR-FranciscaNeural', pitchOffsetHz: 0 };
    }
  }

  const mapByLang: Record<string, Record<BaseVoiceName, string>> = {
    'en-US': {
      Charon: 'en-US-BrianNeural',
      Fenrir: 'en-US-AndrewNeural',
      Puck: 'en-US-EricNeural',
      Kore: 'en-US-AriaNeural',
      Zephyr: 'en-US-AvaNeural',
    },
    'es-ES': {
      Charon: 'es-MX-JorgeNeural',
      Fenrir: 'es-ES-AlvaroNeural',
      Puck: 'es-MX-JorgeNeural',
      Kore: 'es-ES-ElviraNeural',
      Zephyr: 'es-MX-DaliaNeural',
    },
    'fr-FR': {
      Charon: 'fr-FR-YvesNeural',
      Fenrir: 'fr-FR-YvesNeural',
      Puck: 'fr-FR-YvesNeural',
      Kore: 'fr-FR-YvetteNeural',
      Zephyr: 'fr-FR-YvetteNeural',
    },
    'de-DE': {
      Charon: 'de-DE-ChristophNeural',
      Fenrir: 'de-DE-ChristophNeural',
      Puck: 'de-DE-ChristophNeural',
      Kore: 'de-DE-TanjaNeural',
      Zephyr: 'de-DE-TanjaNeural',
    },
    'it-IT': {
      Charon: 'it-IT-DiegoNeural',
      Fenrir: 'it-IT-DiegoNeural',
      Puck: 'it-IT-DiegoNeural',
      Kore: 'it-IT-IsabellaNeural',
      Zephyr: 'it-IT-IsabellaNeural',
    },
    'ja-JP': {
      Charon: 'ja-JP-KeitaNeural',
      Fenrir: 'ja-JP-KeitaNeural',
      Puck: 'ja-JP-KeitaNeural',
      Kore: 'ja-JP-NanamiNeural',
      Zephyr: 'ja-JP-NanamiNeural',
    },
    'ko-KR': {
      Charon: 'ko-KR-InJoonNeural',
      Fenrir: 'ko-KR-HyunsuMultilingualNeural',
      Puck: 'ko-KR-HyunsuMultilingualNeural',
      Kore: 'ko-KR-SunHiNeural',
      Zephyr: 'ko-KR-SunHiNeural',
    },
  };

  const langVoices = mapByLang[targetLanguage] || mapByLang['en-US'];
  return {
    edgeVoice: langVoices[baseVoice] || 'pt-BR-AntonioNeural',
    pitchOffsetHz: 0,
  };
}

function applyPronunciaLocal(texto: string, glossary?: GlossaryEntry[]): string {
  let out = texto;
  try {
    const dic: Record<string, string> = JSON.parse(
      fs.readFileSync('pronuncia.json', 'utf8').replace(/^\uFEFF/, ''),
    );
    for (const [de, para] of Object.entries(dic)) {
      if (!de || !para) continue;
      const alvo = de.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${alvo}(?![\\p{L}\\p{N}])`, 'giu'), () => para);
    }
  } catch {
    // optional global dictionary
  }
  if (Array.isArray(glossary)) {
    for (const g of glossary) {
      const rep = (g.pronunciationHint || g.targetTerm || '').trim();
      const src = (g.targetTerm || g.sourceTerm || '').trim();
      if (!src || !rep || src.toLowerCase() === rep.toLowerCase()) continue;
      const esc = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu'), () => rep);
    }
  }
  return out;
}

function cleanActingCuesForSpeech(rawText: string): {
  spokenText: string;
  rateBoost: number;
  pitchBoostHz: number;
} {
  let text = rawText;
  let rateBoost = 0;
  let pitchBoostHz = 0;

  if (/<(?:laugh|risada|riso)\s*\/?>/i.test(text)) {
    text = text.replace(/<(?:laugh|risada|riso)\s*\/?>/gi, ' haha... ');
    pitchBoostHz += 8;
  }
  if (/<(?:chuckle)\s*\/?>/i.test(text)) {
    text = text.replace(/<(?:chuckle)\s*\/?>/gi, ' heh... ');
    pitchBoostHz += 4;
  }
  if (/<(?:sigh|suspiro)\s*\/?>/i.test(text)) {
    text = text.replace(/<(?:sigh|suspiro)\s*\/?>/gi, ' ... ');
    rateBoost -= 0.06;
    pitchBoostHz -= 6;
  }
  if (/<(?:gasp|arfar)\s*\/?>/i.test(text)) {
    text = text.replace(/<(?:gasp|arfar)\s*\/?>/gi, ' ah! ');
    rateBoost += 0.05;
    pitchBoostHz += 10;
  }
  if (/<(?:breath|respiro)\s*\/?>/i.test(text)) {
    text = text.replace(/<(?:breath|respiro)\s*\/?>/gi, ' ... ');
  }
  text = text
    .replace(/<break[^>]*>/gi, ' ... ')
    .replace(/<\/?[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    spokenText: text || rawText.trim(),
    rateBoost,
    pitchBoostHz,
  };
}

const ttsLocalCache = new Map<string, { audioBase64: string; mimeType: string }>();

function cacheTtsResult(key: string, val: { audioBase64: string; mimeType: string }) {
  if (ttsLocalCache.size >= 160) {
    const oldest = ttsLocalCache.keys().next().value;
    if (oldest) ttsLocalCache.delete(oldest);
  }
  ttsLocalCache.set(key, val);
}

async function requestEdgeNeuralBuffer(
  edgeVoice: string,
  spokenText: string,
  rateRatio: number,
): Promise<Buffer> {
  const safeRate = Math.max(0.82, Math.min(1.26, rateRatio));
  const ratePct = Math.round((safeRate - 1.0) * 100);
  const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;

  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(edgeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(spokenText, {
      pitch: '+0Hz',
      rate: rateStr,
    });
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  } finally {
    try {
      tts.close();
    } catch {
      // ignore
    }
  }
}

async function probeDurationSec(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      filePath,
    ]);
    return parseFloat(stdout) || 0;
  } catch {
    return 0;
  }
}

async function synthesizeWithEdgeAndMaster(params: {
  text: string;
  targetLanguage: TargetLanguageCode;
  voiceProfile: Pick<
    VoiceCloneProfile,
    'baseVoice' | 'stylePrompt' | 'speakingRate' | 'stability' | 'similarity' | 'styleExaggeration' | 'speakerBoost'
  > & { pitchAdjustmentSemitones?: number; warmthDb?: number; clarityDb?: number };
  emotionCue?: string;
  direction?: string;
  targetDurationSec?: number;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const baseVoice = normalizeBaseVoice(params.voiceProfile.baseVoice);
  const { edgeVoice } = resolveNeuralVoiceName(
    params.targetLanguage,
    baseVoice,
    `${params.voiceProfile.stylePrompt} ${params.direction || ''}`,
  );
  const { spokenText, rateBoost } = cleanActingCuesForSpeech(params.text);

  const baseRate = Math.max(0.84, Math.min(1.2, Number(params.voiceProfile.speakingRate || 1.0) + rateBoost));
  const semitones = Number(params.voiceProfile.pitchAdjustmentSemitones || 0);
  const cacheKey = `${edgeVoice}|r${baseRate.toFixed(2)}|p${semitones.toFixed(2)}|w${params.voiceProfile.warmthDb ?? 1.5}|c${params.voiceProfile.clarityDb ?? 1.5}|t${params.targetDurationSec ?? 0}|${spokenText}`;
  const cached = ttsLocalCache.get(cacheKey);
  if (cached) return cached;

  const jobId = crypto.randomUUID();
  const mp3Path = path.join(TMP_DIR, `tts_${jobId}.mp3`);
  const wavPath = path.join(TMP_DIR, `tts_${jobId}.wav`);

  try {
    let mp3Buffer = await requestEdgeNeuralBuffer(edgeVoice, spokenText, baseRate);
    if (mp3Buffer.length < 128) {
      throw new Error('Áudio neural vazio.');
    }
    await fs.promises.writeFile(mp3Path, mp3Buffer);

    let tempoRatio = 1.0;
    if (params.targetDurationSec && params.targetDurationSec > 0.45) {
      let rawDur = await probeDurationSec(mp3Path);
      if (rawDur > 0.25) {
        const needed = rawDur / params.targetDurationSec;
        // Prefer Edge native neural cadence adjustment over post-hoc time stretching
        if (needed > 1.06 && baseRate < 1.2) {
          const neuralTargetRate = Math.min(1.24, baseRate * Math.min(1.22, needed * 0.98));
          if (neuralTargetRate - baseRate >= 0.04) {
            const retriedBuf = await requestEdgeNeuralBuffer(edgeVoice, spokenText, neuralTargetRate);
            if (retriedBuf.length >= 128) {
              mp3Buffer = retriedBuf;
              await fs.promises.writeFile(mp3Path, mp3Buffer);
              rawDur = await probeDurationSec(mp3Path);
            }
          }
        }
        const remainingNeed = rawDur > 0.25 ? rawDur / params.targetDurationSec : 1.0;
        if (remainingNeed > 1.04) {
          tempoRatio = Math.min(1.12, remainingNeed);
        } else if (remainingNeed < 0.72) {
          tempoRatio = Math.max(0.93, remainingNeed);
        }
      }
    }

    const filters: string[] = ['highpass=f=75'];

    // Only invoke Rubberband if user explicitly moved pitch >= 0.6 semitones, and ALWAYS preserve formants
    if (Math.abs(semitones) >= 0.6) {
      const pitchScale = Math.pow(2, Math.max(-3, Math.min(3, semitones)) / 12);
      filters.push(
        `rubberband=pitch=${pitchScale.toFixed(4)}:formant=preserved:pitchq=quality:smoothing=on:transients=smooth:window=long`,
      );
    }
    if (Math.abs(tempoRatio - 1.0) >= 0.03) {
      filters.push(`atempo=${tempoRatio.toFixed(3)}`);
    }

    const rawWarmth = Number(params.voiceProfile.warmthDb ?? 1.5);
    const rawClarity = Number(params.voiceProfile.clarityDb ?? 1.5);
    const baritoneLift = baseVoice === 'Charon' ? 1.1 : 0;
    const warmthGain = Math.max(-2.0, Math.min(2.8, rawWarmth * 0.55 + baritoneLift));
    const airGain = Math.max(-1.5, Math.min(2.0, rawClarity * 0.45));

    if (Math.abs(warmthGain) >= 0.35) {
      filters.push(`equalizer=f=165:t=q:w=1.1:g=${warmthGain.toFixed(1)}`);
    }
    // Gently soften the 2.5 kHz metallic/nasal band typical of MP3 TTS
    filters.push('equalizer=f=2550:t=q:w=1.3:g=-0.9');
    if (Math.abs(airGain) >= 0.35) {
      filters.push(`equalizer=f=6000:t=q:w=1.0:g=${airGain.toFixed(1)}`);
    }

    filters.push('acompressor=threshold=-19dB:ratio=1.8:attack=20:release=180:makeup=1.2');
    filters.push('alimiter=limit=-1.2dB');
    filters.push('aresample=44100:resampler=soxr');

    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-threads',
        FFMPEG_THREADS,
        '-loglevel',
        'error',
        '-i',
        mp3Path,
        '-af',
        filters.join(','),
        '-ac',
        '1',
        '-ar',
        '44100',
        '-c:a',
        'pcm_s16le',
        wavPath,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );

    const wavBytes = await fs.promises.readFile(wavPath);
    const result = {
      audioBase64: wavBytes.toString('base64'),
      mimeType: 'audio/wav',
    };
    cacheTtsResult(cacheKey, result);
    return result;
  } finally {
    fs.promises.unlink(mp3Path).catch(() => {});
    fs.promises.unlink(wavPath).catch(() => {});
  }
}

export async function synthesizeDubbedSpeechLocal(params: {
  text: string;
  targetLanguage: TargetLanguageCode;
  voiceProfile: Pick<
    VoiceCloneProfile,
    'baseVoice' | 'stylePrompt' | 'speakingRate' | 'stability' | 'similarity' | 'styleExaggeration' | 'speakerBoost'
  > & { pitchAdjustmentSemitones?: number; warmthDb?: number; clarityDb?: number };
  emotionCue?: string;
  direction?: string;
  targetDurationSec?: number;
  modelSpeed?: 'studio' | 'flash';
  glossary?: GlossaryEntry[];
}): Promise<{ audioBase64: string; mimeType: string }> {
  const withGlossary = applyPronunciaLocal(params.text, params.glossary);
  return synthesizeWithEdgeAndMaster({
    ...params,
    text: withGlossary,
  });
}

export async function synthesizeDubbedBatchLocal(params: {
  items: Array<{ id: string; text: string; emotionCue?: string; targetDurationSec?: number }>;
  targetLanguage: TargetLanguageCode;
  voiceProfile: Pick<
    VoiceCloneProfile,
    'baseVoice' | 'stylePrompt' | 'speakingRate' | 'stability' | 'similarity' | 'styleExaggeration' | 'speakerBoost'
  > & { pitchAdjustmentSemitones?: number; warmthDb?: number; clarityDb?: number };
  modelSpeed?: 'studio' | 'flash';
  glossary?: GlossaryEntry[];
}): Promise<{ audioBase64: string; mimeType: string }> {
  const combined = params.items
    .map((it) => applyPronunciaLocal(it.text.trim(), params.glossary))
    .filter(Boolean)
    .map((t) => (/[.!?…]$/.test(t) ? t : `${t}.`))
    .join(' ... ');
  const totalSec = params.items.reduce(
    (sum, it) => sum + Math.max(0.5, Number(it.targetDurationSec) || 2.0),
    0,
  );
  return synthesizeWithEdgeAndMaster({
    text: combined,
    targetLanguage: params.targetLanguage,
    voiceProfile: params.voiceProfile,
    targetDurationSec: totalSec,
  });
}

export async function synthesizeDialogueLocal(params: {
  lines: Array<{ speaker: 'A' | 'B'; text: string }>;
  targetLanguage: TargetLanguageCode;
  voiceA: VoiceCloneProfile;
  voiceB: VoiceCloneProfile;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const validLines = params.lines.filter((l) => l.text.trim());
  if (validLines.length === 0) {
    throw new Error('Adicione pelo menos uma fala no diálogo.');
  }

  const jobId = crypto.randomUUID();
  const partFiles: string[] = [];
  const listPath = path.join(TMP_DIR, `dlg_list_${jobId}.txt`);
  const outWav = path.join(TMP_DIR, `dlg_out_${jobId}.wav`);

  try {
    for (let i = 0; i < validLines.length; i++) {
      const line = validLines[i];
      const profile = line.speaker === 'A' ? params.voiceA : params.voiceB;
      const rendered = await synthesizeDubbedSpeechLocal({
        text: line.text.trim(),
        targetLanguage: params.targetLanguage,
        voiceProfile: profile,
      });
      const segPath = path.join(TMP_DIR, `dlg_part_${jobId}_${i}.wav`);
      partFiles.push(segPath);
      await fs.promises.writeFile(segPath, Buffer.from(rendered.audioBase64, 'base64'));
    }

    const concatTxt = partFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n');
    await fs.promises.writeFile(listPath, concatTxt, 'utf8');

    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-threads',
        FFMPEG_THREADS,
        '-loglevel',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listPath,
        '-ac',
        '1',
        '-ar',
        '44100',
        '-c:a',
        'pcm_s16le',
        outWav,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );

    const outBuf = await fs.promises.readFile(outWav);
    return { audioBase64: outBuf.toString('base64'), mimeType: 'audio/wav' };
  } finally {
    partFiles.forEach((f) => fs.promises.unlink(f).catch(() => {}));
    fs.promises.unlink(listPath).catch(() => {});
    fs.promises.unlink(outWav).catch(() => {});
  }
}

export async function transformVoiceChangerLocal(params: {
  audioBase64: string;
  mimeType: string;
  targetVoice: VoiceCloneProfile;
  targetLanguage: TargetLanguageCode;
  preserveEmotion?: boolean;
}): Promise<{ transcript: string; detectedEmotion: string; audioBase64: string; mimeType: string }> {
  const analyzed = await analyzeMediaLocal({
    audioBase64: params.audioBase64,
    mimeType: params.mimeType,
    targetLanguage: params.targetLanguage,
  });
  const transcript =
    analyzed.segments.map((s) => s.translatedText || s.originalText).join(' ').trim() ||
    'Fala transformada com sucesso.';
  const synthesized = await synthesizeDubbedSpeechLocal({
    text: transcript,
    targetLanguage: params.targetLanguage,
    voiceProfile: params.targetVoice,
  });
  return {
    transcript,
    detectedEmotion: analyzed.segments[0]?.emotionCue || 'expressive studio',
    audioBase64: synthesized.audioBase64,
    mimeType: synthesized.mimeType,
  };
}

export async function isolateAndCleanVoiceLocal(params: {
  audioBase64: string;
  mimeType: string;
  measuredPitchHz?: number;
}): Promise<{ transcript: string; cleanNote: string; audioBase64: string; mimeType: string }> {
  const { wavPath } = await decodeMediaBase64ToWav16k(params.audioBase64, params.mimeType);
  const outWav = path.join(TMP_DIR, `iso_${crypto.randomUUID()}.wav`);
  try {
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-threads',
        FFMPEG_THREADS,
        '-loglevel',
        'error',
        '-i',
        wavPath,
        '-af',
        'highpass=f=85,lowpass=f=7600,afftdn=nf=-24,acompressor=threshold=-18dB:ratio=3,alimiter=limit=-1dB',
        '-ac',
        '1',
        '-ar',
        '24000',
        '-c:a',
        'pcm_s16le',
        outWav,
      ],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    const buf = await fs.promises.readFile(outWav);
    return {
      transcript: 'Voz limpa localmente com redução espectral de ruído e filtro passa-banda.',
      cleanNote: 'Limpeza acústica aplicada via FFmpeg DSP (highpass 85Hz, afftdn, compressor e limiter).',
      audioBase64: buf.toString('base64'),
      mimeType: 'audio/wav',
    };
  } finally {
    fs.promises.unlink(wavPath).catch(() => {});
    fs.promises.unlink(outWav).catch(() => {});
  }
}

export async function retranslateSegmentsLocal(params: {
  segments: Array<{
    id: string;
    originalText: string;
    startTime: number;
    endTime: number;
    emotionCue: string;
  }>;
  targetLanguage: TargetLanguageCode;
  glossary?: GlossaryEntry[];
  timingStrategy?: TimingFitStrategy;
}): Promise<Array<{ id: string; translatedText: string }>> {
  const results: Array<{ id: string; translatedText: string }> = [];
  for (const seg of params.segments) {
    const slotDur = Math.max(0.4, seg.endTime - seg.startTime);
    const translated = await translateTextOpen(
      seg.originalText,
      'auto',
      params.targetLanguage,
      params.glossary,
    );
    results.push({
      id: seg.id,
      translatedText: tightenForTimingStrategy(translated || seg.originalText, slotDur, params.timingStrategy),
    });
  }
  return results;
}

export async function auditAndRepairDubSegmentsLocal(params: {
  segments: Array<{
    id: string;
    startTime: number;
    endTime: number;
    slotDurationSec: number;
    originalText: string;
    translatedText: string;
    emotionCue: string;
    measuredAudioSec?: number;
    audioSilentOrBroken?: boolean;
  }>;
  targetLanguage: TargetLanguageCode;
  durationSec?: number;
  hasEmbeddedSubtitles?: boolean;
  glossary?: GlossaryEntry[];
  timingStrategy?: TimingFitStrategy;
}): Promise<{
  repairs: Array<{
    id: string;
    translatedText: string;
    emotionCue?: string;
    reason: string;
    needsResynth: boolean;
  }>;
  timingRepairsCount: number;
  textRepairsCount: number;
}> {
  const repairs: Array<{
    id: string;
    translatedText: string;
    emotionCue?: string;
    reason: string;
    needsResynth: boolean;
  }> = [];
  let timingRepairsCount = 0;
  let textRepairsCount = 0;

  for (const seg of params.segments) {
    const slotDur = Math.max(0.5, seg.slotDurationSec || seg.endTime - seg.startTime);
    const isEmpty = !seg.translatedText?.trim();
    const isTooLong =
      typeof seg.measuredAudioSec === 'number' && seg.measuredAudioSec > slotDur * 1.18;

    if (isEmpty && seg.originalText?.trim()) {
      const translated = await translateTextOpen(
        seg.originalText,
        'auto',
        params.targetLanguage,
        params.glossary,
      );
      repairs.push({
        id: seg.id,
        translatedText: tightenForTimingStrategy(translated, slotDur, params.timingStrategy || 'strict_slot'),
        reason: 'Texto ausente retraduzido localmente.',
        needsResynth: true,
      });
      textRepairsCount++;
    } else if (isTooLong || seg.audioSilentOrBroken) {
      const tightened = tightenForTimingStrategy(
        applyGlossaryReplacementsOnly(seg.translatedText, params.glossary),
        slotDur,
        'concise',
      );
      repairs.push({
        id: seg.id,
        translatedText: tightened,
        reason: seg.audioSilentOrBroken
          ? 'Regenerando áudio silencioso ou corrompido.'
          : 'Ajuste conciso para encaixe perfeito no tempo do vídeo.',
        needsResynth: true,
      });
      timingRepairsCount++;
    }
  }

  return { repairs, timingRepairsCount, textRepairsCount };
}

export function extractGlossaryTermsLocal(params: {
  lines: string[];
  targetLanguage?: TargetLanguageCode;
}): GlossaryEntry[] {
  const counts = new Map<string, number>();
  for (const line of params.lines) {
    const words = line.match(/\b[A-ZÀ-Ú][a-zA-ZÀ-ÿ0-9]{2,}\b/g) || [];
    for (const w of words) {
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([term], idx) => ({
      id: `gloss_${Date.now()}_${idx}`,
      sourceTerm: term,
      targetTerm: term,
      pronunciationHint: '',
      locked: true,
    }));
}

export function generateSfxRecipeLocal(params: { prompt: string; durationSec?: number }): SfxRecipe {
  const p = params.prompt.toLowerCase();
  const dur = Math.max(0.4, Math.min(8, Number(params.durationSec) || 2.0));
  const isImpact = /(explos|impact|trovao|trovão|boom|batida|tiro)/.test(p);
  const isWhoosh = /(whoosh|transi|swoosh|vento)/.test(p);
  const isUi = /(ui|click|alerta|moeda|level|ding|notifica)/.test(p);

  return {
    title: params.prompt.slice(0, 48),
    totalDurationSec: dur,
    reverbMix: isImpact ? 0.35 : 0.18,
    layers: isImpact
      ? [
          {
            kind: 'oscillator',
            waveform: 'sine',
            startSec: 0,
            durationSec: Math.min(dur, 0.9),
            freqStartHz: 140,
            freqEndHz: 32,
            gainPeak: 0.78,
            attackSec: 0.01,
            releaseSec: 0.45,
          },
          {
            kind: 'noise',
            noiseColor: 'brown',
            startSec: 0,
            durationSec: dur,
            freqStartHz: 2200,
            freqEndHz: 160,
            filterType: 'lowpass',
            filterFreqStartHz: 2400,
            filterFreqEndHz: 220,
            gainPeak: 0.48,
            attackSec: 0.01,
            releaseSec: Math.max(0.3, dur - 0.1),
          },
        ]
      : isWhoosh
        ? [
            {
              kind: 'noise',
              noiseColor: 'pink',
              startSec: 0,
              durationSec: dur,
              freqStartHz: 280,
              freqEndHz: 2400,
              filterType: 'bandpass',
              filterFreqStartHz: 300,
              filterFreqEndHz: 2600,
              filterQ: 1.8,
              gainPeak: 0.55,
              attackSec: dur * 0.25,
              releaseSec: dur * 0.45,
            },
          ]
        : isUi
          ? [
              {
                kind: 'oscillator',
                waveform: 'triangle',
                startSec: 0,
                durationSec: Math.min(dur, 0.45),
                freqStartHz: 780,
                freqEndHz: 1180,
                gainPeak: 0.45,
                attackSec: 0.008,
                releaseSec: 0.22,
              },
            ]
          : [
              {
                kind: 'noise',
                noiseColor: 'pink',
                startSec: 0,
                durationSec: dur,
                freqStartHz: 520,
                freqEndHz: 380,
                filterType: 'lowpass',
                filterFreqStartHz: 1800,
                filterFreqEndHz: 900,
                gainPeak: 0.36,
                attackSec: 0.05,
                releaseSec: Math.max(0.25, dur * 0.4),
              },
            ],
  };
}

export function generateAiSoundEffectLocal(params: {
  prompt: string;
  durationSec?: number;
  preferRealistic?: boolean;
}) {
  return {
    engine: 'gemini-dsp' as const,
    recipe: generateSfxRecipeLocal(params),
    note: 'Efeito sintetizado localmente pelo motor acústico DSP (sem chave externa).',
  };
}

export function planVideoSoundEffectsLocal(params: {
  sheets?: Array<{ startSec: number; endSec: number; timestamps: number[]; jpegBase64: string }>;
  durationSec: number;
  userPrompt?: string;
}) {
  const dur = Math.max(2, params.durationSec || 10);
  const cues: Array<{ startTime: number; durationSec: number; title: string; prompt: string; reason: string }> = [
    {
      startTime: 0.4,
      durationSec: 1.4,
      title: 'Transição Inicial',
      prompt: params.userPrompt?.trim() || 'Transição suave cinematográfica inicial',
      reason: 'Abertura com impacto sutil de entrada.',
    },
  ];
  if (dur > 6) {
    cues.push({
      startTime: Number((dur * 0.45).toFixed(1)),
      durationSec: 1.6,
      title: 'Destaque Central',
      prompt: 'Impacto sutil de destaque na cena',
      reason: 'Marcação rítmica no ponto médio do vídeo.',
    });
  }
  return { cues };
}

export function generateMusicRecipeLocal(params: { prompt: string; durationSec?: number }): MusicRecipe {
  const p = params.prompt.toLowerCase();
  const isUpbeat = /(animad|alegre|epico|épico|ação|acao|eletron|trap|pop|energ)/.test(p);
  return {
    title: params.prompt.slice(0, 48) || 'Trilha Studio Local',
    genre: isUpbeat ? 'Eletrônica / Pop Dinâmico' : 'Cinematográfica / Ambiente',
    bpm: isUpbeat ? 118 : 84,
    totalDurationSec: Math.max(6, Math.min(30, Number(params.durationSec) || 12)),
    chordNotes: [
      [261.63, 329.63, 392.0],
      [196.0, 246.94, 293.66],
      [220.0, 261.63, 329.63],
      [174.61, 220.0, 261.63],
    ],
    bassPattern: [130.81, 98.0, 110.0, 87.31],
    leadPattern: [523.25, 587.33, 659.25, 523.25, 392.0, 440.0, 493.88, 523.25],
    kickSteps: [0, 4, 8, 12],
    snareSteps: [4, 12],
    hatSteps: isUpbeat ? [0, 2, 4, 6, 8, 10, 12, 14] : [0, 4, 8, 12],
    reverbMix: 0.28,
    styleSummary: isUpbeat ? 'Ritmo energético e dinâmico' : 'Trilha emocional e envolvente',
  };
}

export function generateVisualArtRecipeLocal(params: {
  prompt: string;
  mode: 'image' | 'avatar';
  aspectRatio: '16:9' | '1:1' | '9:16';
}): VisualArtRecipe {
  const dark = /(noite|espaco|espaço|cyber|dark|neon|fogo)/.test(params.prompt.toLowerCase());
  const bgGradientStart = dark ? '#0f172a' : '#18181b';
  const bgGradientEnd = dark ? '#1e1b4b' : '#27272a';
  const accentPrimary = dark ? '#6366f1' : '#f59e0b';
  const accentSecondary = dark ? '#22d3ee' : '#fb7185';

  return {
    title: params.prompt.slice(0, 42) || (params.mode === 'avatar' ? 'Avatar Studio' : 'Arte Visual'),
    mode: params.mode,
    aspectRatio: params.aspectRatio,
    bgGradientStart,
    bgGradientEnd,
    accentPrimary,
    accentSecondary,
    moodLabel: dark ? 'Neon Cinematográfico' : 'Editorial Studio',
    svgLayers: `<circle cx="50%" cy="46%" r="28%" fill="${accentPrimary}" opacity="0.22"/><circle cx="50%" cy="46%" r="16%" stroke="${accentSecondary}" stroke-width="3" fill="none" opacity="0.7"/>`,
    avatarColors:
      params.mode === 'avatar'
        ? {
            skinHex: '#f1c27d',
            hairHex: '#1e1b18',
            outfitHex: accentPrimary,
            glowHex: accentSecondary,
          }
        : undefined,
  };
}

export async function runStudioAssistantLocal(params: {
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  attachments?: Array<{
    name: string;
    mimeType: string;
    kind: 'video' | 'audio' | 'image' | 'text';
    base64Data?: string;
    textContent?: string;
  }>;
  appContext: {
    activeTab: string;
    targetLanguage: TargetLanguageCode;
    dubbingMode: 'speech' | 'silent';
    hasVideo: boolean;
    videoDurationSec: number;
    videoFileName?: string;
    customization?: Record<string, unknown>;
    voices: VoiceCloneProfile[];
    segments: Array<{
      id: string;
      startTime: number;
      endTime: number;
      originalText: string;
      translatedText: string;
      status: string;
    }>;
  };
}): Promise<AssistantResponsePayload> {
  const msg = params.message.toLowerCase();
  const studioUpdates: NonNullable<AssistantResponsePayload['studioUpdates']> = {};
  const executedLabels: string[] = [];
  const replies: string[] = [];

  const matchedLang = SUPPORTED_LANGUAGES.find(
    (l) => msg.includes(l.label.toLowerCase()) || msg.includes(l.code.toLowerCase()),
  );
  if (matchedLang && /(traduz|mud|idioma|para |em )/.test(msg)) {
    studioUpdates.targetLanguage = matchedLang.code;
    executedLabels.push(`Idioma: ${matchedLang.label}`);
    if (params.appContext.segments.length > 0) {
      studioUpdates.triggerRetranslate = true;
      executedLabels.push('Retraduzir falas');
    }
    replies.push(`Idioma de destino ajustado para ${matchedLang.label}.`);
  }

  if (/(dublar|gerar todas|gerar audio|gerar áudio|sintetizar)/.test(msg)) {
    studioUpdates.triggerDubAll = true;
    executedLabels.push('Gerar dublagem neural');
    replies.push('Iniciando síntese neural local para todas as falas da timeline.');
  }

  if (/(analisar|legenda|transcrever|iniciar dublagem)/.test(msg)) {
    studioUpdates.autoStartAnalyzeAndDub = true;
    executedLabels.push('Analisar com Whisper');
    replies.push('Iniciando análise local com Whisper e separação de falas.');
  }

  if (/(export|baixar|mp4|render)/.test(msg)) {
    studioUpdates.navigateTab = 'export';
    executedLabels.push('Abrir Exportação');
    replies.push('Abrindo a aba de exportação rápida.');
  }

  if (/(clonar|voz|vozes)/.test(msg)) {
    studioUpdates.navigateTab = 'voices';
    studioUpdates.voiceMode = 'clone';
    executedLabels.push('Abrir Clonagem de Voz');
    replies.push('Abrindo a oficina de clonagem e elenco de vozes.');
  }

  if (replies.length === 0) {
    replies.push(
      'O motor local sem Gemini está ativo (Whisper + Tradução + Vozes Neurais + FFmpeg). Você pode importar seu vídeo na aba Dublagem ou pedir aqui para mudar idioma, analisar ou gerar todas as falas.',
    );
  }

  return {
    reply: replies.join(' '),
    executedLabels,
    studioUpdates: Object.keys(studioUpdates).length > 0 ? studioUpdates : undefined,
  };
}
