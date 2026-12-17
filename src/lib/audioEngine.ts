import type {
  DubSegment,
  MusicRecipe,
  SfxRecipe,
  TargetLanguageCode,
  VideoSfxCue,
  VoiceCloneProfile,
} from '../types';

export interface ExtractedAudioResult {
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  measuredPitchHz: number;
  waveformPeaks: number[];
  originalAudioBuffer: AudioBuffer | null;
  hasAudioSignal: boolean;
  hasLikelyVoice: boolean;
}

/** Bounded LRU map setter so 2-core / low-RAM machines do not leak decoded AudioBuffers. */
export function setBoundedLruCache<K, V>(cache: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, value);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const normalized = clean.replace(/\s+/g, '');
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeWavFromMonoFloat32(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

export function encodeWavFromAudioBuffer(audioBuffer: AudioBuffer): ArrayBuffer {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const sampleRate = audioBuffer.sampleRate;
  const length = audioBuffer.length;
  const buffer = new ArrayBuffer(44 + length * numChannels * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + length * numChannels * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, length * numChannels * 2, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const clamped = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }

  return buffer;
}

function estimatePitchAutocorrelation(samples: Float32Array, sampleRate: number): number {
  const minFreq = 75;
  const maxFreq = 320;
  const minLag = Math.floor(sampleRate / maxFreq);
  const maxLag = Math.floor(sampleRate / minFreq);
  const frameSize = 1024;
  const step = Math.max(frameSize, Math.floor(samples.length / 12));
  const pitches: number[] = [];

  for (let start = 0; start + frameSize < samples.length; start += step) {
    let rms = 0;
    for (let i = 0; i < frameSize; i += 2) {
      const v = samples[start + i];
      rms += v * v;
    }
    rms = Math.sqrt(rms / (frameSize >> 1));
    if (rms < 0.018) continue;

    let bestLag = -1;
    let bestCorr = 0;
    for (let lag = minLag; lag <= maxLag; lag += 2) {
      let corr = 0;
      let normA = 0;
      let normB = 0;
      const limit = frameSize - lag;
      for (let i = 0; i < limit; i += 2) {
        const a = samples[start + i];
        const b = samples[start + i + lag];
        corr += a * b;
        normA += a * a;
        normB += b * b;
      }
      const denom = Math.sqrt(normA * normB);
      const normalized = denom > 0 ? corr / denom : 0;
      if (normalized > bestCorr) {
        bestCorr = normalized;
        bestLag = lag;
      }
    }

    if (bestLag > 0 && bestCorr > 0.55) {
      pitches.push(sampleRate / bestLag);
    }
  }

  if (pitches.length === 0) return 145;
  pitches.sort((a, b) => a - b);
  return Math.round(pitches[Math.floor(pitches.length / 2)]);
}

export function measurePitchHz(buffer: AudioBuffer): number {
  if (!buffer || buffer.length === 0 || buffer.numberOfChannels === 0) return 145;
  return estimatePitchAutocorrelation(buffer.getChannelData(0), buffer.sampleRate);
}

export function buildVoiceDspChain(
  ctx: BaseAudioContext,
  voice:
    | Partial<
        Pick<
          VoiceCloneProfile,
          | 'warmthDb'
          | 'clarityDb'
          | 'speakerBoost'
          | 'estimatedPitchHz'
          | 'stability'
          | 'similarity'
          | 'styleExaggeration'
        >
      >
    | undefined,
  source: AudioNode,
  destination: AudioNode,
): void {
  // Backend already masters warmth, clarity, compression, and 44.1kHz resampling.
  // Keep browser DSP ultra-transparent so natural speech harmonics stay clean and un-metallic.
  const lowShelf = ctx.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 175;
  lowShelf.gain.value = Math.max(-2, Math.min(2.5, ((voice?.warmthDb ?? 1.5) - 1.5) * 0.45 + 0.3));

  const clarity = ctx.createBiquadFilter();
  clarity.type = 'peaking';
  clarity.frequency.value = 3200;
  clarity.Q.value = 0.9;
  clarity.gain.value = Math.max(-1.5, Math.min(2.0, ((voice?.clarityDb ?? 1.5) - 1.5) * 0.4));

  const airShelf = ctx.createBiquadFilter();
  airShelf.type = 'highshelf';
  airShelf.frequency.value = 7400;
  airShelf.gain.value = voice?.speakerBoost !== false ? 0.5 : 0;

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 14;
  comp.ratio.value = 1.4;
  comp.attack.value = 0.015;
  comp.release.value = 0.18;

  const makeup = ctx.createGain();
  makeup.gain.value = 1.02;

  source.connect(lowShelf);
  lowShelf.connect(clarity);
  clarity.connect(airShelf);
  airShelf.connect(comp);
  comp.connect(makeup);
  makeup.connect(destination);
}

export function computeWaveformPeaks(buffer: AudioBuffer, bars = 160): number[] {
  const data = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(data.length / bars));
  const peaks: number[] = [];

  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(data.length, start + blockSize);
    let maxVal = 0;
    for (let j = start; j < end; j++) {
      const abs = Math.abs(data[j]);
      if (abs > maxVal) maxVal = abs;
    }
    peaks.push(Math.min(1, maxVal));
  }

  const maxPeak = Math.max(0.05, ...peaks);
  return peaks.map((p) => Number((p / maxPeak).toFixed(3)));
}

async function downsampleTo16kMono(
  buffer: AudioBuffer,
  startSec = 0,
  windowDurationSec = 240,
): Promise<Float32Array> {
  const targetRate = 16000;
  const available = Math.max(0.1, buffer.duration - startSec);
  const sliceSec = Math.min(available, windowDurationSec);
  const targetLength = Math.max(1, Math.floor(sliceSec * targetRate));
  const offline = new OfflineAudioContext(1, targetLength, targetRate);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start(0, startSec, sliceSec);
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0);
}

export async function extractAudioAnalysisChunks(
  buffer: AudioBuffer,
  chunkSec = 180,
): Promise<
  Array<{
    startSec: number;
    endSec: number;
    audioBase64: string;
    mimeType: string;
    measuredPitchHz: number;
  }>
> {
  const totalDur = Math.max(0.1, buffer.duration);
  const chunks: Array<{
    startSec: number;
    endSec: number;
    audioBase64: string;
    mimeType: string;
    measuredPitchHz: number;
  }> = [];

  for (let start = 0; start < totalDur - 0.15; start += chunkSec) {
    const end = Math.min(totalDur, start + chunkSec);
    const mono = await downsampleTo16kMono(buffer, start, end - start);
    const wav = encodeWavFromMonoFloat32(mono, 16000);
    chunks.push({
      startSec: Number(start.toFixed(2)),
      endSec: Number(end.toFixed(2)),
      audioBase64: arrayBufferToBase64(wav),
      mimeType: 'audio/wav',
      measuredPitchHz: estimatePitchAutocorrelation(mono, 16000),
    });
  }
  return chunks;
}

async function probeVideoDuration(file: File): Promise<number> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'metadata';
  video.src = url;
  try {
    return await new Promise<number>((resolve) => {
      const timer = window.setTimeout(() => resolve(0), 2500);
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        const d = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        resolve(d);
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        resolve(0);
      };
    });
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

function estimateLikelyVoicePresence(samples: Float32Array, sampleRate: number): boolean {
  const winSize = Math.floor(sampleRate * 0.03);
  if (samples.length < winSize) return false;
  const totalWindows = Math.min(80, Math.floor(samples.length / winSize));
  const step = Math.max(winSize, Math.floor((samples.length - winSize) / Math.max(1, totalWindows)));
  let activeWindows = 0;
  let voicedWindows = 0;

  for (let start = 0; start + winSize <= samples.length; start += step) {
    let sumSq = 0;
    let zeroCrossings = 0;
    let prev = samples[start];
    for (let i = 1; i < winSize; i++) {
      const s = samples[start + i];
      sumSq += s * s;
      if ((prev >= 0 && s < 0) || (prev < 0 && s >= 0)) zeroCrossings++;
      prev = s;
    }
    const rms = Math.sqrt(sumSq / winSize);
    if (rms < 0.012) continue;
    activeWindows++;
    const zcrRatio = zeroCrossings / winSize;
    if (zcrRatio >= 0.02 && zcrRatio <= 0.25) {
      voicedWindows++;
    }
  }

  return activeWindows >= 2 && voicedWindows >= 2;
}

export async function extractAudioFromFile(file: File): Promise<ExtractedAudioResult> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const isVideoFile =
    file.type.startsWith('video/') ||
    /\.(mp4|mov|webm|mkv|m4v|avi|3gp|ogv)$/i.test(file.name);

  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    const mono16k = await downsampleTo16kMono(decoded);
    const measuredPitchHz = estimatePitchAutocorrelation(mono16k, 16000);
    const waveformPeaks = computeWaveformPeaks(decoded, 160);
    let maxAmp = 0;
    for (let i = 0; i < mono16k.length; i += 8) {
      const a = Math.abs(mono16k[i]);
      if (a > maxAmp) maxAmp = a;
    }
    const hasAudioSignal = maxAmp > 0.008;
    const hasLikelyVoice = hasAudioSignal && estimateLikelyVoicePresence(mono16k, 16000);
    const wavBuffer = encodeWavFromMonoFloat32(mono16k, 16000);
    return {
      audioBase64: arrayBufferToBase64(wavBuffer),
      mimeType: 'audio/wav',
      durationSec: decoded.duration,
      measuredPitchHz,
      waveformPeaks,
      originalAudioBuffer: decoded,
      hasAudioSignal,
      hasLikelyVoice,
    };
  } catch (err) {
    if (isVideoFile) {
      const probedDur = await probeVideoDuration(file);
      return {
        audioBase64: '',
        mimeType: file.type || 'video/mp4',
        durationSec: probedDur,
        measuredPitchHz: 145,
        waveformPeaks: Array.from({ length: 160 }, () => 0.04),
        originalAudioBuffer: null,
        hasAudioSignal: false,
        hasLikelyVoice: false,
      };
    }
    throw new Error(
      `Não foi possível extrair o áudio deste arquivo (${err instanceof Error ? err.message : 'formato incompatível'}).`,
    );
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function loadVideoForFrameCapture(videoUrl: string): Promise<{
  video: HTMLVideoElement;
  durationSec: number;
}> {
  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Tempo limite ao carregar quadros do vídeo.'));
      }
    }, 4500);
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const onReady = () => {
      if (video.readyState >= 2) finish();
    };
    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('canplay', onReady, { once: true });
    video.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        reject(new Error('Não foi possível ler os quadros do vídeo.'));
      }
    };
    video.load();
    if (video.readyState >= 2) finish();
  });

  if (!Number.isFinite(video.duration) || video.duration <= 0) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1200);
      video.addEventListener(
        'seeked',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      video.currentTime = 1e6;
    });
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 800);
      video.addEventListener(
        'seeked',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      video.currentTime = 0;
    });
  }

  const rawDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 10;
  return { video, durationSec: Math.max(1, rawDur) };
}

async function seekVideoFrame(video: HTMLVideoElement, targetSec: number): Promise<void> {
  if (Math.abs(video.currentTime - targetSec) >= 0.008) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1800);
      video.addEventListener(
        'seeked',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      video.currentTime = targetSec;
    });
  }
}

export async function extractVideoKeyframes(
  videoUrl: string,
  maxFrames = 64,
): Promise<{ durationSec: number; frames: Array<{ timeSec: number; jpegBase64: string }> }> {
  const { video, durationSec } = await loadVideoForFrameCapture(videoUrl);
  const frameCount = Math.max(10, Math.min(maxFrames, Math.ceil(durationSec * 4)));
  const vw = Math.max(1, video.videoWidth || 1280);
  const vh = Math.max(1, video.videoHeight || 720);
  const scale = Math.min(1, 720 / Math.max(vw, vh));
  const width = Math.max(320, Math.round(vw * scale));
  const height = Math.max(240, Math.round(vh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Canvas 2D indisponível para leitura dos quadros.');

  const frames: Array<{ timeSec: number; jpegBase64: string }> = [];
  for (let i = 0; i < frameCount; i++) {
    const t = Math.min(
      Math.max(0, durationSec - 0.03),
      (i / Math.max(1, frameCount - 1)) * Math.max(0.1, durationSec - 0.06),
    );
    await seekVideoFrame(video, t);
    g.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    const jpegBase64 = dataUrl.split(',')[1] || '';
    if (jpegBase64) {
      frames.push({ timeSec: Number(t.toFixed(2)), jpegBase64 });
    }
  }

  video.removeAttribute('src');
  video.load();
  return { durationSec, frames };
}

export interface StoryboardSheet {
  startSec: number;
  endSec: number;
  timestamps: number[];
  jpegBase64: string;
}

export async function extractVideoStoryboardSheets(
  videoUrl: string,
  maxFrames = 900,
  onProgress?: (captured: number, total: number) => void,
  signal?: AbortSignal,
  options?: { lowCpuMode?: boolean },
): Promise<{
  durationSec: number;
  frameCount: number;
  sheets: StoryboardSheet[];
}> {
  if (signal?.aborted) {
    throw new DOMException('Atividade cancelada pelo usuário.', 'AbortError');
  }
  const { video, durationSec } = await loadVideoForFrameCapture(videoUrl);
  const lowCpu = Boolean(options?.lowCpuMode);
  const effectiveMaxFrames = lowCpu ? Math.min(maxFrames, 160) : maxFrames;
  const targetFps = lowCpu
    ? durationSec <= 35
      ? 1.5
      : durationSec <= 105
        ? 1.1
        : 0.75
    : durationSec <= 35
      ? 3
      : durationSec <= 105
        ? 2.4
        : 1.6;
  const frameCount = Math.max(12, Math.min(effectiveMaxFrames, Math.ceil(durationSec * targetFps)));

  const vw = Math.max(1, video.videoWidth || 1280);
  const vh = Math.max(1, video.videoHeight || 720);
  const isPortrait = vh > vw;

  const cols = 3;
  const rows = 3;
  const perSheet = cols * rows;
  const headerH = lowCpu ? 28 : 34;
  const cellW = lowCpu ? (isPortrait ? 240 : 280) : isPortrait ? 340 : 420;
  const cellH = Math.max(lowCpu ? 160 : 220, Math.round((vh / vw) * cellW));

  const sheetCanvas = document.createElement('canvas');
  sheetCanvas.width = cols * cellW;
  sheetCanvas.height = rows * (cellH + headerH);
  const g = sheetCanvas.getContext('2d');
  if (!g) throw new Error('Canvas 2D indisponível para montar os painéis do vídeo.');

  const sheets: StoryboardSheet[] = [];

  try {
    for (let startIdx = 0; startIdx < frameCount; startIdx += perSheet) {
      if (signal?.aborted) {
        throw new DOMException('Atividade cancelada pelo usuário.', 'AbortError');
      }
      const countInSheet = Math.min(perSheet, frameCount - startIdx);
      g.fillStyle = '#09090B';
      g.fillRect(0, 0, sheetCanvas.width, sheetCanvas.height);

      const timestamps: number[] = [];
      for (let j = 0; j < countInSheet; j++) {
        if (signal?.aborted) {
          throw new DOMException('Atividade cancelada pelo usuário.', 'AbortError');
        }
        const globalIdx = startIdx + j;
        const t =
          globalIdx === 0
            ? 0
            : Math.min(
                Math.max(0, durationSec - 0.03),
                (globalIdx / Math.max(1, frameCount - 1)) * Math.max(0.1, durationSec - 0.04),
              );
        await seekVideoFrame(video, t);
        if (lowCpu) {
          await new Promise((r) => window.setTimeout(r, 0));
        }
        onProgress?.(globalIdx + 1, frameCount);

        const col = j % cols;
        const row = Math.floor(j / cols);
        const x = col * cellW;
        const y = row * (cellH + headerH);

        g.fillStyle = '#09090B';
        g.fillRect(x, y, cellW, headerH);
        g.strokeStyle = '#52525B';
        g.lineWidth = 2;
        g.strokeRect(x, y, cellW, cellH + headerH);

        g.fillStyle = '#FACC15';
        g.font = lowCpu ? 'bold 14px monospace' : 'bold 18px monospace';
        g.textBaseline = 'middle';
        g.fillText(`#${globalIdx + 1}  t=${t.toFixed(2)}s`, x + 8, y + headerH / 2);

        g.drawImage(video, x, y + headerH, cellW, cellH);
        timestamps.push(Number(t.toFixed(2)));
      }

      const dataUrl = sheetCanvas.toDataURL('image/jpeg', lowCpu ? 0.72 : 0.88);
      const jpegBase64 = dataUrl.split(',')[1] || '';
      if (jpegBase64 && timestamps.length > 0) {
        sheets.push({
          startSec: timestamps[0],
          endSec: timestamps[timestamps.length - 1],
          timestamps,
          jpegBase64,
        });
      }
    }
  } finally {
    video.removeAttribute('src');
    video.load();
  }
  return { durationSec, frameCount, sheets };
}

export function trimSilenceFromAudioBuffer(
  buffer: AudioBuffer,
  ctx: BaseAudioContext,
  rmsThreshold = 0.004,
): AudioBuffer {
  if (buffer.length === 0 || buffer.numberOfChannels === 0) {
    return buffer;
  }
  const ch0 = buffer.getChannelData(0);
  const len = buffer.length;
  const sr = buffer.sampleRate;
  const win = Math.max(64, Math.floor(sr * 0.01));

  const isWindowActive = (idx: number) => {
    const end = Math.min(len, idx + win);
    let sumSq = 0;
    for (let i = idx; i < end; i++) {
      sumSq += ch0[i] * ch0[i];
    }
    return Math.sqrt(sumSq / Math.max(1, end - idx)) >= rmsThreshold;
  };

  let start = 0;
  while (start + win < len && !isWindowActive(start)) {
    start += win;
  }
  let end = Math.max(0, len - win);
  while (end > start && !isWindowActive(end)) {
    end -= win;
  }
  end = Math.min(len - 1, end + win);

  const padStart = Math.floor(sr * 0.045);
  const padEnd = Math.floor(sr * 0.055);
  start = Math.max(0, start - padStart);
  end = Math.min(len - 1, end + padEnd);
  const trimmedLen = Math.max(1, end - start + 1);
  if (trimmedLen >= len * 0.97 || trimmedLen < Math.floor(sr * 0.08)) {
    return buffer;
  }

  const out = ctx.createBuffer(buffer.numberOfChannels, trimmedLen, sr);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    out.getChannelData(c).set(buffer.getChannelData(c).subarray(start, end + 1));
  }
  return out;
}

export async function decodeBase64Wav(
  base64: string,
  ctx: BaseAudioContext,
): Promise<AudioBuffer> {
  const bytes = base64ToUint8Array(base64);
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const decoded = await ctx.decodeAudioData(copy);
  return trimSilenceFromAudioBuffer(decoded, ctx);
}

function bufferHasAudibleSpeech(buffer: AudioBuffer): boolean {
  const data = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  if (buffer.duration < 0.16) return false;
  let peak = 0;
  let activeSamples = 0;
  for (let i = 0; i < data.length; i++) {
    const abs = Math.abs(data[i]);
    if (abs > peak) peak = abs;
    if (abs > 0.015) activeSamples++;
  }
  const activeSec = activeSamples / sr;
  return peak >= 0.035 && activeSec >= 0.04;
}

export async function splitBatchWavIntoSegments(
  batchBase64Wav: string,
  segments: Array<{ id: string; text: string }>,
): Promise<string[]> {
  if (segments.length <= 1) return [batchBase64Wav];

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();

  try {
    const bytes = base64ToUint8Array(batchBase64Wav);
    const copy = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(copy).set(bytes);
    const rawBuffer = await ctx.decodeAudioData(copy);
    const buffer = trimSilenceFromAudioBuffer(rawBuffer, ctx);

    const sr = buffer.sampleRate;
    const totalSamples = buffer.length;
    const ch0 = buffer.getChannelData(0);

    const hop = Math.max(1, Math.floor(sr * 0.015));
    const frameRms: number[] = [];
    let maxFrameRms = 0;
    for (let pos = 0; pos < totalSamples; pos += hop) {
      const end = Math.min(totalSamples, pos + hop);
      let sumSq = 0;
      for (let i = pos; i < end; i++) {
        sumSq += ch0[i] * ch0[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, end - pos));
      if (rms > maxFrameRms) maxFrameRms = rms;
      frameRms.push(rms);
    }

    const valleys: Array<{ sample: number; ratio: number; durationMs: number }> = [];
    const silenceThresh = Math.max(0.014, Math.min(0.028, maxFrameRms * 0.05));
    let runStart = -1;
    for (let f = 0; f <= frameRms.length; f++) {
      const isSilent = f < frameRms.length && frameRms[f] < silenceThresh;
      if (isSilent && runStart < 0) {
        runStart = f;
      } else if (!isSilent && runStart >= 0) {
        const runFrames = f - runStart;
        if (runFrames >= 5 && runStart > 3 && f < frameRms.length - 3) {
          const midFrame = Math.floor((runStart + f) / 2);
          const sample = midFrame * hop;
          valleys.push({
            sample,
            ratio: sample / Math.max(1, totalSamples),
            durationMs: runFrames * 15,
          });
        }
        runStart = -1;
      }
    }

    const numSplits = segments.length - 1;
    const weights = segments.map((s) => Math.max(5, s.text.trim().length + 6));
    const totalWeight = weights.reduce((acc, w) => acc + w, 0);
    const expectedRatios: number[] = [];
    let cumW = 0;
    for (let k = 0; k < numSplits; k++) {
      cumW += weights[k];
      expectedRatios.push(cumW / totalWeight);
    }

    const chosenSamples: number[] = [];
    const minSegGapSamples = Math.floor(sr * 0.16);

    if (valleys.length >= numSplits) {
      const M = valleys.length;
      const dp: number[][] = Array.from({ length: numSplits }, () => Array(M).fill(-Infinity));
      const parent: number[][] = Array.from({ length: numSplits }, () => Array(M).fill(-1));

      const valleyScore = (vIdx: number, k: number) => {
        const v = valleys[vIdx];
        const pauseReward = Math.min(2.8, v.durationMs / 170);
        const distPenalty = Math.abs(v.ratio - expectedRatios[k]) * 4.5;
        return pauseReward - distPenalty;
      };

      for (let j = 0; j < M; j++) {
        dp[0][j] = valleyScore(j, 0);
      }

      for (let k = 1; k < numSplits; k++) {
        for (let j = k; j < M; j++) {
          const sc = valleyScore(j, k);
          for (let prev = k - 1; prev < j; prev++) {
            if (valleys[j].sample - valleys[prev].sample < minSegGapSamples) continue;
            const cand = dp[k - 1][prev] + sc;
            if (cand > dp[k][j]) {
              dp[k][j] = cand;
              parent[k][j] = prev;
            }
          }
        }
      }

      let bestLast = -1;
      let bestTotal = -Infinity;
      for (let j = numSplits - 1; j < M; j++) {
        if (dp[numSplits - 1][j] > bestTotal) {
          bestTotal = dp[numSplits - 1][j];
          bestLast = j;
        }
      }

      if (bestLast >= 0) {
        const picked: number[] = [];
        let cur = bestLast;
        for (let k = numSplits - 1; k >= 0; k--) {
          picked.unshift(valleys[cur].sample);
          cur = parent[k][cur];
        }
        chosenSamples.push(...picked);
      }
    }

    if (chosenSamples.length !== numSplits) {
      return segments.map(() => '');
    }

    const splitSamples = [0, ...chosenSamples, totalSamples];
    const results: string[] = [];
    for (let k = 0; k < segments.length; k++) {
      const sStart = splitSamples[k];
      const sEnd = splitSamples[k + 1];
      const sliceLen = Math.max(1, sEnd - sStart);
      if (sliceLen < Math.floor(sr * 0.2)) {
        results.push('');
        continue;
      }

      const sub = ctx.createBuffer(buffer.numberOfChannels, sliceLen, sr);
      const fadeSamples = Math.min(Math.floor(sr * 0.01), Math.floor(sliceLen / 4));
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const dst = sub.getChannelData(c);
        dst.set(buffer.getChannelData(c).subarray(sStart, sStart + sliceLen));
        for (let f = 0; f < fadeSamples; f++) {
          const ramp = f / Math.max(1, fadeSamples);
          dst[f] *= ramp;
          dst[sliceLen - 1 - f] *= ramp;
        }
      }
      const trimmed = trimSilenceFromAudioBuffer(sub, ctx);
      if (!bufferHasAudibleSpeech(trimmed)) {
        results.push('');
      } else {
        results.push(arrayBufferToBase64(encodeWavFromAudioBuffer(trimmed)));
      }
    }
    return results;
  } finally {
    await ctx.close().catch(() => {});
  }
}

export function timeStretchAudioBuffer(
  buffer: AudioBuffer,
  tempoFactor: number,
  ctx: BaseAudioContext,
): AudioBuffer {
  const safeTempo = Math.max(0.82, Math.min(1.42, tempoFactor));
  if (Math.abs(safeTempo - 1.0) <= 0.03 || buffer.duration < 0.25) {
    return buffer;
  }

  const sr = buffer.sampleRate;
  const winSize = Math.max(256, Math.round(sr * 0.044) & ~1);
  const hopSyn = winSize >> 1;
  const searchRadius = Math.max(32, Math.round(sr * 0.012));
  const outLength = Math.max(winSize, Math.round(buffer.length / safeTempo));

  if (buffer.length < winSize + hopSyn) {
    return buffer;
  }

  const hann = new Float32Array(winSize);
  for (let i = 0; i < winSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / winSize));
  }

  const out = ctx.createBuffer(buffer.numberOfChannels, outLength, sr);
  const ch0In = buffer.getChannelData(0);

  const framePositions: number[] = [0];
  let prevNaturalNext = hopSyn;
  const totalSteps = Math.max(1, Math.floor((outLength - winSize) / hopSyn));

  for (let step = 1; step <= totalSteps; step++) {
    const targetSynPos = step * hopSyn;
    const nominalIn = Math.min(
      buffer.length - winSize,
      Math.max(0, Math.round(targetSynPos * safeTempo)),
    );
    const searchMin = Math.max(0, nominalIn - searchRadius);
    const searchMax = Math.min(buffer.length - winSize, nominalIn + searchRadius);

    let bestPos = nominalIn;
    if (prevNaturalNext + hopSyn <= buffer.length && searchMax > searchMin) {
      let bestScore = -Infinity;
      for (let cand = searchMin; cand <= searchMax; cand += 6) {
        let dot = 0;
        let energyA = 0;
        let energyB = 0;
        for (let k = 0; k < hopSyn; k += 8) {
          const a = ch0In[prevNaturalNext + k];
          const b = ch0In[cand + k];
          dot += a * b;
          energyA += a * a;
          energyB += b * b;
        }
        const denom = Math.sqrt(energyA * energyB) + 1e-9;
        const normCorr = dot / denom;
        if (normCorr > bestScore) {
          bestScore = normCorr;
          bestPos = cand;
        }
      }
      const refMin = Math.max(searchMin, bestPos - 4);
      const refMax = Math.min(searchMax, bestPos + 4);
      for (let cand = refMin; cand <= refMax; cand += 2) {
        let dot = 0;
        let energyA = 0;
        let energyB = 0;
        for (let k = 0; k < hopSyn; k += 4) {
          const a = ch0In[prevNaturalNext + k];
          const b = ch0In[cand + k];
          dot += a * b;
          energyA += a * a;
          energyB += b * b;
        }
        const denom = Math.sqrt(energyA * energyB) + 1e-9;
        const normCorr = dot / denom;
        if (normCorr > bestScore) {
          bestScore = normCorr;
          bestPos = cand;
        }
      }
    }

    framePositions.push(bestPos);
    prevNaturalNext = Math.min(buffer.length - hopSyn, bestPos + hopSyn);
  }

  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let step = 0; step < framePositions.length; step++) {
      const inStart = framePositions[step];
      const outStart = step * hopSyn;
      const limit = Math.min(winSize, src.length - inStart, dst.length - outStart);
      for (let i = 0; i < limit; i++) {
        const w = step === 0 && i < hopSyn ? 1.0 : hann[i];
        dst[outStart + i] += src[inStart + i] * w;
      }
    }

    const edge = Math.min(Math.floor(sr * 0.004), Math.floor(outLength / 8));
    for (let i = 0; i < edge; i++) {
      const ramp = i / Math.max(1, edge);
      dst[i] *= ramp;
      dst[outLength - 1 - i] *= ramp;
    }
  }

  return out;
}

export function getSegmentPlaybackRate(
  segment: DubSegment,
  _voice: VoiceCloneProfile | undefined,
): number {
  return Math.max(0.85, Math.min(1.2, segment.speed ?? 1.0));
}

export function prepareSegmentPlayback(
  segment: DubSegment,
  _voice: VoiceCloneProfile | undefined,
  decodedBuffer: AudioBuffer,
  ctx: BaseAudioContext,
  nextSegmentStartTime?: number,
): {
  buffer: AudioBuffer;
  playbackRate: number;
  rawEffectiveDuration: number;
  maxWindow: number;
} {
  // Backend already applied voice speakingRate, pitchAdjustmentSemitones (formant-preserved), and targetDurationSec.
  // Avoid double pitch-warping or redundant browser WSOLA grain unless segment.speed or hard slot overflow requires it.
  const playbackRate = 1.0;
  const hardCeiling =
    typeof nextSegmentStartTime === 'number' && nextSegmentStartTime > segment.startTime
      ? nextSegmentStartTime - segment.startTime - 0.03
      : segment.endTime - segment.startTime + 0.45;
  const slotDuration = Math.max(
    0.38,
    Math.min(segment.endTime - segment.startTime + 0.45, hardCeiling),
  );

  let tempoRate = segment.speed ?? 1.0;
  const projectedWithSegSpeed = decodedBuffer.duration / Math.max(0.75, tempoRate);
  if (projectedWithSegSpeed > slotDuration * 1.06) {
    const neededTempo = decodedBuffer.duration / Math.max(0.32, slotDuration * 0.98);
    tempoRate = Math.min(1.22, Math.max(tempoRate, neededTempo));
  }
  tempoRate = Math.max(0.88, Math.min(1.22, tempoRate));

  const stretchedBuffer =
    Math.abs(tempoRate - 1.0) <= 0.04 ? decodedBuffer : timeStretchAudioBuffer(decodedBuffer, tempoRate, ctx);
  const rawEffectiveDuration = stretchedBuffer.duration;
  const maxWindow =
    typeof nextSegmentStartTime === 'number' && nextSegmentStartTime > segment.startTime
      ? Math.max(0.28, nextSegmentStartTime - segment.startTime - 0.025)
      : rawEffectiveDuration + 0.1;

  return {
    buffer: stretchedBuffer,
    playbackRate,
    rawEffectiveDuration,
    maxWindow,
  };
}

export async function decodeAudioBufferRaw(
  base64: string,
  ctx: BaseAudioContext,
): Promise<AudioBuffer> {
  const bytes = base64ToUint8Array(base64);
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return await ctx.decodeAudioData(copy);
}

export function pcmFloat32ToBase64(floatData: Float32Array): string {
  const pcm16 = new Int16Array(floatData.length);
  for (let i = 0; i < floatData.length; i++) {
    const s = Math.max(-1, Math.min(1, floatData[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function decodePcm24kToAudioBuffer(
  base64Pcm: string,
  ctx: AudioContext,
): AudioBuffer {
  const bytes = base64ToUint8Array(base64Pcm);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const audioBuf = ctx.createBuffer(1, Math.max(1, sampleCount), 24000);
  const channel = audioBuf.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    const val = view.getInt16(i * 2, true);
    channel[i] = val / 32768;
  }
  return audioBuf;
}

export async function renderDubbedAudioMix(params: {
  durationSec: number;
  segments: DubSegment[];
  voicesById: Record<string, VoiceCloneProfile>;
  speakerVoiceMap: Record<string, string>;
  originalAudioBuffer: AudioBuffer | null;
  originalVolume: number;
  dubbedVolume: number;
  includeOriginal: boolean;
  isSfxBackgroundOnly?: boolean;
  backgroundMusicBuffer?: AudioBuffer | null;
  backgroundMusicDb?: number;
  sfxCues?: VideoSfxCue[];
  studioMastering?: boolean;
  tailPaddingSec?: number;
}): Promise<AudioBuffer> {
  const sampleRate = 44100;
  const tailPad = params.studioMastering ? Math.max(0, params.tailPaddingSec ?? 0) : 0;
  const maxSegmentEnd = params.segments.reduce(
    (maxEnd, s) => Math.max(maxEnd, Number.isFinite(s.endTime) ? s.endTime : 0),
    0,
  );
  const contentDuration = Math.max(
    1,
    Number.isFinite(params.durationSec) ? params.durationSec : 0,
    maxSegmentEnd,
  );
  const totalDuration = Math.max(1, contentDuration + tailPad);
  const totalSamples = Math.max(sampleRate, Math.ceil(totalDuration * sampleRate));
  const offline = new OfflineAudioContext(2, totalSamples, sampleRate);

  const masterGain = offline.createGain();
  if (params.studioMastering) {
    const fadeIn = Math.min(0.5, totalDuration * 0.12);
    const fadeOut = Math.min(2.0, totalDuration * 0.25);
    masterGain.gain.setValueAtTime(0.0001, 0);
    masterGain.gain.linearRampToValueAtTime(1.0, fadeIn);
    if (totalDuration > fadeIn + fadeOut + 0.2) {
      masterGain.gain.setValueAtTime(1.0, totalDuration - fadeOut);
      masterGain.gain.linearRampToValueAtTime(0.0001, totalDuration);
    }
  } else {
    masterGain.gain.setValueAtTime(1.0, 0);
  }

  const speechComp = offline.createDynamicsCompressor();
  speechComp.threshold.value = -14;
  speechComp.knee.value = 14;
  speechComp.ratio.value = 3;
  speechComp.attack.value = 0.004;
  speechComp.release.value = 0.16;

  if (params.studioMastering) {
    speechComp.connect(masterGain);
    masterGain.connect(offline.destination);
  } else {
    masterGain.connect(offline.destination);
  }

  const speechDestination = params.studioMastering ? speechComp : masterGain;

  const activeIntervals: Array<{ start: number; end: number }> = [];
  const readySegs = params.segments
    .filter((s) => Boolean(s.audioBase64))
    .sort((a, b) => a.startTime - b.startTime);

  for (let i = 0; i < readySegs.length; i++) {
    const seg = readySegs[i];
    const nextStart = readySegs[i + 1]?.startTime;
    if (!seg.audioBase64) continue;
    try {
      const segBuffer = await decodeBase64Wav(seg.audioBase64, offline);
      const voiceId = params.speakerVoiceMap[seg.speakerId];
      const voice = params.voicesById[voiceId];
      const prepared = prepareSegmentPlayback(seg, voice, segBuffer, offline, nextStart);
      const rawEffectiveDur = prepared.rawEffectiveDuration;
      const maxWindow = prepared.maxWindow;
      const effectiveDur = Math.min(rawEffectiveDur, maxWindow);
      const startAt = Math.max(0, Math.min(totalDuration - 0.05, Number(seg.startTime) || 0));
      const segGainLevel = Math.max(0.1, Math.min(1.8, params.dubbedVolume * (seg.gain ?? 1.0)));

      activeIntervals.push({ start: startAt, end: Math.min(totalDuration, startAt + effectiveDur) });

      const source = offline.createBufferSource();
      source.buffer = prepared.buffer;
      source.playbackRate.value = prepared.playbackRate;

      const gain = offline.createGain();
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.linearRampToValueAtTime(segGainLevel, startAt + 0.004);
      if (rawEffectiveDur > maxWindow) {
        const rampOutAt = Math.max(startAt + 0.015, startAt + maxWindow);
        gain.gain.setValueAtTime(segGainLevel, Math.max(startAt + 0.008, rampOutAt - 0.025));
        gain.gain.linearRampToValueAtTime(0.0001, rampOutAt);
      }

      buildVoiceDspChain(offline, voice, source, gain);
      gain.connect(speechDestination);

      source.start(startAt);
      if (rawEffectiveDur > maxWindow) {
        source.stop(Math.max(startAt + 0.02, startAt + maxWindow + 0.01));
      }
    } catch {
      // Skip corrupted segment silently
    }
  }

  const mergedDuckIntervals: Array<{ start: number; end: number }> = [];
  for (const iv of activeIntervals.sort((a, b) => a.start - b.start)) {
    const prev = mergedDuckIntervals[mergedDuckIntervals.length - 1];
    if (prev && iv.start - prev.end < 0.5) {
      prev.end = Math.max(prev.end, iv.end);
    } else {
      mergedDuckIntervals.push({ start: iv.start, end: iv.end });
    }
  }

  if (params.includeOriginal && params.originalAudioBuffer && params.originalVolume > 0.005) {
    const origSource = offline.createBufferSource();
    origSource.buffer = params.originalAudioBuffer;
    const origGain = offline.createGain();
    origGain.gain.setValueAtTime(params.originalVolume, 0);

    const duckRatio = params.isSfxBackgroundOnly ? 0.55 : 0.12;
    const duckedVol = Math.min(params.originalVolume, params.originalVolume * duckRatio);
    for (const interval of mergedDuckIntervals) {
      const s = Math.max(0, Math.min(contentDuration - 0.08, interval.start));
      const e = Math.max(s + 0.05, Math.min(contentDuration, interval.end));
      const holdAt = Math.max(s + 0.04, e - 0.04);
      origGain.gain.setValueAtTime(params.originalVolume, Math.max(0, s - 0.08));
      origGain.gain.linearRampToValueAtTime(duckedVol, s + 0.06);
      origGain.gain.setValueAtTime(duckedVol, holdAt);
      origGain.gain.linearRampToValueAtTime(params.originalVolume, Math.min(totalDuration, e + 0.16));
    }

    origSource.connect(origGain);
    origGain.connect(masterGain);
    origSource.start(0);
  }

  if (params.backgroundMusicBuffer) {
    const bgSource = offline.createBufferSource();
    bgSource.buffer = params.backgroundMusicBuffer;
    bgSource.loop = true;

    const bgDb = params.backgroundMusicDb ?? -18;
    const bgLinear = Math.max(0.01, Math.min(0.85, Math.pow(10, bgDb / 20)));
    const bgGain = offline.createGain();

    const musicFadeIn = Math.min(3.0, totalDuration * 0.22);
    const musicFadeOut = Math.min(5.0, totalDuration * 0.35);
    bgGain.gain.setValueAtTime(0.0001, 0);
    bgGain.gain.linearRampToValueAtTime(bgLinear, musicFadeIn);
    if (totalDuration > musicFadeIn + musicFadeOut + 0.2) {
      bgGain.gain.setValueAtTime(bgLinear, totalDuration - musicFadeOut);
      bgGain.gain.linearRampToValueAtTime(0.0001, totalDuration);
    }

    bgSource.connect(bgGain);
    bgGain.connect(masterGain);
    bgSource.start(0);
    bgSource.stop(totalDuration);
  }

  if (params.sfxCues && params.sfxCues.length > 0) {
    for (const cue of params.sfxCues) {
      if (!cue.base64Audio) continue;
      try {
        const sfxBuf = await decodeAudioBufferRaw(cue.base64Audio, offline);
        const startAt = Math.max(0, Math.min(totalDuration - 0.05, Number(cue.startTime) || 0));
        const sfxSrc = offline.createBufferSource();
        sfxSrc.buffer = sfxBuf;
        const sfxGain = offline.createGain();
        sfxGain.gain.value = Math.max(0.05, Math.min(1.5, Number(cue.volume) || 0.9));
        sfxSrc.connect(sfxGain);
        sfxGain.connect(masterGain);
        sfxSrc.start(startAt);
      } catch {
        // Ignore invalid SFX cue
      }
    }
  }

  return await offline.startRendering();
}

export async function renderCalibratedVoiceWav(
  base64Wav: string,
  voice: Partial<VoiceCloneProfile> &
    Pick<
      VoiceCloneProfile,
      'pitchAdjustmentSemitones' | 'warmthDb' | 'clarityDb' | 'speakingRate' | 'speakerBoost'
    >,
): Promise<ArrayBuffer> {
  const bytes = base64ToUint8Array(base64Wav);
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const tempCtx = new AudioCtx();
  const decoded = await tempCtx.decodeAudioData(copy);
  await tempCtx.close().catch(() => {});

  const outLength = Math.max(1024, Math.ceil((decoded.duration + 0.04) * 44100));
  const offline = new OfflineAudioContext(1, outLength, 44100);

  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.playbackRate.value = 1.0;

  buildVoiceDspChain(offline, voice, src, offline.destination);
  src.start(0);

  const rendered = await offline.startRendering();
  return encodeWavFromAudioBuffer(rendered);
}

export async function playVoicePreview(params: {
  voice: Partial<VoiceCloneProfile> &
    Pick<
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
    >;
  text?: string;
  targetLanguage?: TargetLanguageCode;
  modelSpeed?: 'studio' | 'flash';
  onEnded?: () => void;
}): Promise<{ stop: () => void; audioBase64: string }> {
  const sampleText =
    params.text?.trim() ||
    'Olá! Assim soa esta voz na prática, com entonação natural, harmônica e presença de estúdio.';

  const res = await fetch('/api/dubbing/synthesize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: sampleText,
      targetLanguage: params.targetLanguage || 'pt-BR',
      voiceProfile: {
        baseVoice: params.voice.baseVoice,
        stylePrompt: params.voice.stylePrompt,
        speakingRate: params.voice.speakingRate,
        pitchAdjustmentSemitones: params.voice.pitchAdjustmentSemitones,
        warmthDb: params.voice.warmthDb,
        clarityDb: params.voice.clarityDb,
        stability: params.voice.stability,
        similarity: params.voice.similarity,
        styleExaggeration: params.voice.styleExaggeration,
        speakerBoost: params.voice.speakerBoost,
      },
      emotionCue: 'natural, harmonic and captivating vocal flow',
      modelSpeed: params.modelSpeed,
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Erro ao reproduzir prévia da voz.');
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const audioBuffer = await decodeBase64Wav(data.audioBase64, ctx);

  const src = ctx.createBufferSource();
  src.buffer = audioBuffer;
  src.playbackRate.value = 1.0;

  buildVoiceDspChain(ctx, params.voice, src, ctx.destination);

  let stopped = false;
  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    ctx.close().catch(() => {});
    params.onEnded?.();
  };

  src.onended = cleanup;
  src.start(0);

  return {
    audioBase64: data.audioBase64 as string,
    stop: () => {
      try {
        src.stop();
      } catch {
        // Ignore if already stopped
      }
      cleanup();
    },
  };
}

export async function isolateVocalBandpassWav(file: File): Promise<ArrayBuffer> {
  const arrayBuf = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const tempCtx = new AudioCtx();
  const decoded = await tempCtx.decodeAudioData(arrayBuf.slice(0));
  await tempCtx.close().catch(() => {});

  const length = Math.max(22050, Math.ceil(decoded.duration * 44100));
  const offline = new OfflineAudioContext(1, length, 44100);

  const src = offline.createBufferSource();
  src.buffer = decoded;

  const highpass = offline.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 95;
  highpass.Q.value = 0.9;

  const lowpass = offline.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 7200;
  lowpass.Q.value = 0.7;

  const presence = offline.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 2600;
  presence.Q.value = 1.0;
  presence.gain.value = 4.5;

  const comp = offline.createDynamicsCompressor();
  comp.threshold.value = -24;
  comp.knee.value = 18;
  comp.ratio.value = 4;
  comp.attack.value = 0.005;
  comp.release.value = 0.15;

  src.connect(highpass);
  highpass.connect(lowpass);
  lowpass.connect(presence);
  presence.connect(comp);
  comp.connect(offline.destination);
  src.start(0);

  const rendered = await offline.startRendering();
  return encodeWavFromAudioBuffer(rendered);
}

export async function renderSfxWav(
  recipe: SfxRecipe,
): Promise<{ wavArray: ArrayBuffer; base64Wav: string }> {
  const sampleRate = 44100;
  const duration = Math.max(0.8, Math.min(10, recipe.totalDurationSec));
  const tail = recipe.reverbMix > 0.05 ? 0.6 : 0.1;
  const totalSamples = Math.ceil((duration + tail) * sampleRate);
  const offline = new OfflineAudioContext(1, totalSamples, sampleRate);

  const master = offline.createGain();
  master.gain.value = 0.85;

  const comp = offline.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.ratio.value = 6;
  master.connect(comp);
  comp.connect(offline.destination);

  if (recipe.reverbMix > 0.05) {
    const delay = offline.createDelay(0.5);
    delay.delayTime.value = 0.075;
    const feedback = offline.createGain();
    feedback.gain.value = Math.min(0.45, recipe.reverbMix * 0.55);
    const wetGain = offline.createGain();
    wetGain.gain.value = Math.min(0.45, recipe.reverbMix * 0.6);
    master.connect(delay);
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(wetGain);
    wetGain.connect(comp);
  }

  for (const layer of recipe.layers) {
    const start = Math.max(0, layer.startSec);
    const dur = Math.max(0.08, layer.durationSec);
    const end = start + dur;

    const filter = offline.createBiquadFilter();
    filter.type = layer.filterType || 'lowpass';
    filter.Q.value = layer.filterQ || 1.2;
    const fStart = Math.max(30, layer.filterFreqStartHz || 1800);
    const fEnd = Math.max(30, layer.filterFreqEndHz || 1200);
    filter.frequency.setValueAtTime(fStart, start);
    filter.frequency.exponentialRampToValueAtTime(fEnd, end);

    const env = offline.createGain();
    const atkEnd = Math.min(end - 0.01, start + Math.max(0.005, layer.attackSec));
    const relStart = Math.min(end - 0.005, Math.max(atkEnd, end - Math.max(0.02, layer.releaseSec)));
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(Math.max(0.04, layer.gainPeak), atkEnd);
    env.gain.setValueAtTime(Math.max(0.04, layer.gainPeak), relStart);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    filter.connect(env);
    env.connect(master);

    if (layer.kind === 'noise') {
      const noiseLen = Math.ceil(dur * sampleRate);
      const noiseBuf = offline.createBuffer(1, noiseLen, sampleRate);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let lastBrown = 0;
      for (let i = 0; i < noiseLen; i++) {
        const white = Math.random() * 2 - 1;
        if (layer.noiseColor === 'brown') {
          lastBrown = (lastBrown + 0.02 * white) / 1.02;
          data[i] = Math.max(-1, Math.min(1, lastBrown * 3.5));
        } else if (layer.noiseColor === 'pink') {
          b0 = 0.99765 * b0 + white * 0.099046;
          b1 = 0.963 * b1 + white * 0.2965164;
          b2 = 0.57 * b2 + white * 1.0526913;
          data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.1848) * 0.16));
        } else {
          data[i] = white * 0.7;
        }
      }
      const noiseSrc = offline.createBufferSource();
      noiseSrc.buffer = noiseBuf;
      noiseSrc.connect(filter);
      noiseSrc.start(start);
      noiseSrc.stop(end);
    } else {
      const osc = offline.createOscillator();
      osc.type = layer.waveform || 'sine';
      osc.frequency.setValueAtTime(Math.max(25, layer.freqStartHz), start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(25, layer.freqEndHz), end);

      if (layer.lfoRateHz && layer.lfoDepthHz) {
        const lfo = offline.createOscillator();
        const lfoGain = offline.createGain();
        lfo.frequency.value = layer.lfoRateHz;
        lfoGain.gain.value = layer.lfoDepthHz;
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);
        lfo.start(start);
        lfo.stop(end);
      }

      osc.connect(filter);
      osc.start(start);
      osc.stop(end);
    }
  }

  const rendered = await offline.startRendering();
  const wavArray = encodeWavFromAudioBuffer(rendered);
  const bytes = new Uint8Array(wavArray);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { wavArray, base64Wav: btoa(binary) };
}

const quebrarLinhas = (texto: string, max = 42) =>
  texto.split(/\s+/).reduce<string[]>((linhas, p) => {
    const atual = linhas[linhas.length - 1];
    if (atual && atual.length + p.length < max) linhas[linhas.length - 1] = `${atual} ${p}`;
    else linhas.push(p);
    return linhas;
  }, []).join('\n');

export function buildSrtContent(segments: DubSegment[], useTranslated = true): string {
  const formatTime = (sec: number) => {
    const totalMs = Math.max(0, Math.round(sec * 1000));
    const ms = totalMs % 1000;
    const totalSec = Math.floor(totalMs / 1000);
    const s = totalSec % 60;
    const m = Math.floor(totalSec / 60) % 60;
    const h = Math.floor(totalSec / 3600);
    const pad = (n: number, len = 2) => String(n).padStart(len, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
  };

  const valid = [...segments]
    .map((seg) => {
      const text = (useTranslated ? seg.translatedText || seg.originalText : seg.originalText || seg.translatedText || '').trim();
      const startTime = Math.max(0, Number(seg.startTime) || 0);
      const rawEnd = Number(seg.endTime);
      const endTime = Number.isFinite(rawEnd) && rawEnd > startTime + 0.05 ? rawEnd : startTime + 0.5;
      return { text, startTime, endTime };
    })
    .filter((seg) => seg.text.length > 0)
    .sort((a, b) => a.startTime - b.startTime);

  return valid
    .map((seg, i) => `${i + 1}\n${formatTime(seg.startTime)} --> ${formatTime(seg.endTime)}\n${quebrarLinhas(seg.text)}\n`)
    .join('\n');
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export async function renderMusicWav(
  recipe: MusicRecipe,
): Promise<{ wavArray: ArrayBuffer; base64Wav: string }> {
  const sampleRate = 44100;
  const durationSec = Math.max(8, Math.min(30, recipe.totalDurationSec || 16));
  const length = Math.ceil(durationSec * sampleRate);
  const offline = new OfflineAudioContext(1, length, sampleRate);

  const comp = offline.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 18;
  comp.ratio.value = 4;
  comp.connect(offline.destination);

  const master = offline.createGain();
  master.gain.value = 0.72;
  master.connect(comp);

  const delay = offline.createDelay(1.0);
  delay.delayTime.value = Math.min(0.45, 60 / Math.max(60, recipe.bpm) / 2);
  const fb = offline.createGain();
  fb.gain.value = 0.3;
  const wet = offline.createGain();
  wet.gain.value = Math.max(0.08, Math.min(0.55, recipe.reverbMix));
  delay.connect(fb);
  fb.connect(delay);
  delay.connect(wet);
  wet.connect(comp);

  const noiseBuf = offline.createBuffer(1, sampleRate, sampleRate);
  const nData = noiseBuf.getChannelData(0);
  for (let i = 0; i < nData.length; i++) nData[i] = Math.random() * 2 - 1;

  const stepSec = 60 / Math.max(68, recipe.bpm) / 4;
  const totalSteps = Math.floor(durationSec / stepSec);

  for (let step = 0; step < totalSteps; step++) {
    const t = step * stepSec;
    const stepInBar = step % 16;
    const barIdx = Math.floor(step / 16);

    if (stepInBar === 0 && recipe.chordNotes.length > 0) {
      const chord = recipe.chordNotes[barIdx % recipe.chordNotes.length];
      const chordDur = Math.min(durationSec - t, stepSec * 16);
      if (chordDur > 0.1) {
        for (const midi of chord) {
          const osc = offline.createOscillator();
          osc.type = 'triangle';
          osc.frequency.value = midiToHz(midi);

          const lp = offline.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 1400;

          const g = offline.createGain();
          const atkTime = Math.min(t + 0.08, t + chordDur * 0.35);
          const sustainEnd = Math.min(t + chordDur - 0.015, Math.max(atkTime + 0.005, t + chordDur - 0.18));
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.09, atkTime);
          g.gain.setValueAtTime(0.075, sustainEnd);
          g.gain.exponentialRampToValueAtTime(0.0001, t + chordDur);

          osc.connect(lp);
          lp.connect(g);
          g.connect(master);
          g.connect(delay);
          osc.start(t);
          osc.stop(t + chordDur);
        }
      }
    }

    const bassMidi = recipe.bassPattern[stepInBar];
    if (bassMidi && bassMidi > 20) {
      const dur = Math.min(durationSec - t, stepSec * 1.8);
      if (dur > 0.03) {
        const osc = offline.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = midiToHz(bassMidi);

        const lp = offline.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(520, t);
        lp.frequency.exponentialRampToValueAtTime(160, t + dur);

        const g = offline.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.24, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

        osc.connect(lp);
        lp.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + dur);
      }
    }

    const leadMidi = recipe.leadPattern[stepInBar];
    if (leadMidi && leadMidi > 30) {
      const dur = Math.min(durationSec - t, stepSec * 1.6);
      if (dur > 0.03) {
        const osc = offline.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = midiToHz(leadMidi);

        const g = offline.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.16, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

        osc.connect(g);
        g.connect(master);
        g.connect(delay);
        osc.start(t);
        osc.stop(t + dur);
      }
    }

    if (recipe.kickSteps[stepInBar]) {
      const dur = Math.min(durationSec - t, 0.22);
      if (dur > 0.04) {
        const osc = offline.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(135, t);
        osc.frequency.exponentialRampToValueAtTime(42, t + 0.09);

        const g = offline.createGain();
        g.gain.setValueAtTime(0.55, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

        osc.connect(g);
        g.connect(master);
        osc.start(t);
        osc.stop(t + dur);
      }
    }

    if (recipe.snareSteps[stepInBar]) {
      const dur = Math.min(durationSec - t, 0.16);
      if (dur > 0.03) {
        const src = offline.createBufferSource();
        src.buffer = noiseBuf;
        const bp = offline.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1800;
        bp.Q.value = 0.8;
        const g = offline.createGain();
        g.gain.setValueAtTime(0.28, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(bp);
        bp.connect(g);
        g.connect(master);
        src.start(t);
        src.stop(t + dur);
      }
    }

    if (recipe.hatSteps[stepInBar]) {
      const dur = Math.min(durationSec - t, 0.06);
      if (dur > 0.02) {
        const src = offline.createBufferSource();
        src.buffer = noiseBuf;
        const hp = offline.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 6500;
        const g = offline.createGain();
        g.gain.setValueAtTime(0.11, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(hp);
        hp.connect(g);
        g.connect(master);
        src.start(t);
        src.stop(t + dur);
      }
    }
  }

  const rendered = await offline.startRendering();
  const wavArray = encodeWavFromAudioBuffer(rendered);
  const bytes = new Uint8Array(wavArray);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { wavArray, base64Wav: btoa(binary) };
}

export async function inspectAndNormalizeSegmentAudio(
  audioBase64: string,
  ctx: BaseAudioContext,
): Promise<{
  ok: boolean;
  durationSec: number;
  peak: number;
  measuredPitchHz: number;
  needsResynthesis: boolean;
  normalizedBase64?: string;
  wasNormalized: boolean;
}> {
  try {
    const buf = await decodeBase64Wav(audioBase64, ctx);
    if (!bufferHasAudibleSpeech(buf)) {
      return {
        ok: false,
        durationSec: buf.duration,
        peak: 0,
        measuredPitchHz: 145,
        needsResynthesis: true,
        wasNormalized: false,
      };
    }

    const measuredPitchHz = measurePitchHz(buf);

    let peak = 0;
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const data = buf.getChannelData(c);
      for (let i = 0; i < data.length; i++) {
        const a = Math.abs(data[i]);
        if (a > peak) peak = a;
      }
    }

    let normalizedBase64: string | undefined;
    let wasNormalized = false;

    if ((peak > 0.01 && peak < 0.52) || peak > 0.96) {
      const targetPeak = 0.86;
      const gain = Math.min(3.5, targetPeak / peak);
      const normBuf = ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const src = buf.getChannelData(c);
        const dst = normBuf.getChannelData(c);
        for (let i = 0; i < src.length; i++) {
          dst[i] = Math.max(-0.98, Math.min(0.98, src[i] * gain));
        }
      }
      normalizedBase64 = arrayBufferToBase64(encodeWavFromAudioBuffer(normBuf));
      wasNormalized = true;
    }

    return {
      ok: true,
      durationSec: buf.duration,
      peak,
      measuredPitchHz,
      needsResynthesis: false,
      normalizedBase64,
      wasNormalized,
    };
  } catch {
    return {
      ok: false,
      durationSec: 0,
      peak: 0,
      measuredPitchHz: 145,
      needsResynthesis: true,
      wasNormalized: false,
    };
  }
}

export function safeDownloadFilename(
  rawName: string | undefined,
  ext: string,
  fallback = 'voxframe_arquivo',
): string {
  const cleanExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  const base = (rawName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return `${base || fallback}${cleanExt}`;
}

export function resampleMonoFloatToInt16Base64(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = 16000,
): string {
  const srcRate = Math.max(8000, inputSampleRate || targetSampleRate);
  let resampled: Float32Array;
  if (Math.abs(srcRate - targetSampleRate) < 10) {
    resampled = input;
  } else {
    const ratio = srcRate / targetSampleRate;
    const outLen = Math.max(1, Math.floor(input.length / ratio));
    resampled = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const srcIdx = i * ratio;
      const idx0 = Math.floor(srcIdx);
      const idx1 = Math.min(input.length - 1, idx0 + 1);
      const frac = srcIdx - idx0;
      resampled[i] = input[idx0] * (1 - frac) + input[idx1] * frac;
    }
  }
  const pcm = new Int16Array(resampled.length);
  for (let i = 0; i < resampled.length; i++) {
    const s = Math.max(-1, Math.min(1, resampled[i]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export async function extractQuickVisualProbeSheet(
  videoUrl: string,
  maxFrames = 6,
): Promise<string> {
  let loaded: { video: HTMLVideoElement; durationSec: number };
  try {
    loaded = await loadVideoForFrameCapture(videoUrl);
  } catch {
    return '';
  }
  const { video, durationSec } = loaded;
  try {
    if (!video.videoWidth || !video.videoHeight) return '';
    const cols = 3;
    const rows = 2;
    const count = Math.min(cols * rows, Math.max(2, maxFrames));
    const cellW = 320;
    const cellH = Math.max(180, Math.round((video.videoHeight / video.videoWidth) * cellW));
    const canvas = document.createElement('canvas');
    canvas.width = cols * cellW;
    canvas.height = rows * cellH;
    const g = canvas.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#09090B';
    g.fillRect(0, 0, canvas.width, canvas.height);

    for (let i = 0; i < count; i++) {
      const t = Math.min(
        Math.max(0, durationSec - 0.1),
        ((i + 0.35) / count) * Math.max(0.2, durationSec),
      );
      await seekVideoFrame(video, t);
      await new Promise((r) => window.setTimeout(r, 35));
      const x = (i % cols) * cellW;
      const y = Math.floor(i / cols) * cellH;
      g.drawImage(video, x, y, cellW, cellH);
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    return dataUrl.split(',')[1] || '';
  } catch {
    return '';
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

export async function captureVideoCoverDataUrl(videoUrl: string): Promise<string> {
  let loaded: { video: HTMLVideoElement; durationSec: number };
  try {
    loaded = await loadVideoForFrameCapture(videoUrl);
  } catch {
    return '';
  }
  const { video, durationSec } = loaded;
  try {
    const vw = video.videoWidth || 0;
    const vh = video.videoHeight || 0;
    if (vw <= 0 || vh <= 0) return '';

    const scale = Math.min(1, 560 / Math.max(vw, vh));
    const width = Math.max(240, Math.round(vw * scale));
    const height = Math.max(135, Math.round(vh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    if (!g) return '';

    const firstFrameTimes = [0, Math.min(0.02, Math.max(0, durationSec - 0.05))];

    for (const t of firstFrameTimes) {
      if (Math.abs(video.currentTime - t) >= 0.008) {
        await seekVideoFrame(video, t);
      }
      await new Promise((r) => window.setTimeout(r, 25));
      g.drawImage(video, 0, 0, width, height);
      try {
        const img = g.getImageData(0, 0, width, height).data;
        let lumaSum = 0;
        let varSum = 0;
        let alphaSum = 0;
        let count = 0;
        const step = 16 * 4;
        for (let i = 0; i < img.length; i += step) {
          const luma = 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
          lumaSum += luma;
          alphaSum += img[i + 3];
          count++;
        }
        const mean = lumaSum / Math.max(1, count);
        const meanAlpha = alphaSum / Math.max(1, count);
        for (let i = 0; i < img.length; i += step) {
          const luma = 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
          varSum += Math.abs(luma - mean);
        }
        const contrast = varSum / Math.max(1, count);
        const isUnpaintedBlank = meanAlpha < 10 || (contrast < 0.6 && mean < 4);
        if (!isUnpaintedBlank) {
          return canvas.toDataURL('image/jpeg', 0.82);
        }
      } catch {
        return canvas.toDataURL('image/jpeg', 0.82);
      }
    }

    return '';
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

export async function captureVideoCoverFromFile(
  file: File,
  existingVideoUrl?: string,
): Promise<string> {
  const isVideo =
    file.type.startsWith('video/') ||
    /\.(mp4|mov|webm|mkv|m4v|avi|3gp|ogv)$/i.test(file.name);
  if (!isVideo) return '';

  const tempUrl = existingVideoUrl || URL.createObjectURL(file);
  try {
    const browserThumb = await captureVideoCoverDataUrl(tempUrl).catch(() => '');
    if (browserThumb) return browserThumb;
  } finally {
    if (!existingVideoUrl) URL.revokeObjectURL(tempUrl);
  }

  try {
    const res = await fetch('/api/media/extract-cover', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
        'x-file-mime': file.type || 'video/mp4',
      },
      body: file,
    });
    if (!res.ok) return '';
    const data = (await res.json().catch(() => ({}))) as { thumbnailDataUrl?: string };
    return data.thumbnailDataUrl || '';
  } catch {
    return '';
  }
}

export async function renderVideoSfxMixAudio(params: {
  originalAudioBuffer: AudioBuffer | null;
  sfxCues: VideoSfxCue[];
  durationSec: number;
  originalVolume: number;
}): Promise<AudioBuffer> {
  const sampleRate = 44100;
  const maxCueEnd = params.sfxCues.reduce(
    (m, c) => Math.max(m, (Number(c.startTime) || 0) + (Number(c.durationSec) || 1.5)),
    0,
  );
  const totalDuration = Math.max(
    1,
    Number.isFinite(params.durationSec) ? params.durationSec : 0,
    maxCueEnd,
  );
  const totalSamples = Math.max(sampleRate, Math.ceil(totalDuration * sampleRate));
  const offline = new OfflineAudioContext(2, totalSamples, sampleRate);

  const comp = offline.createDynamicsCompressor();
  comp.threshold.value = -8;
  comp.knee.value = 12;
  comp.ratio.value = 4;
  comp.connect(offline.destination);

  if (params.originalAudioBuffer && params.originalVolume > 0.005) {
    const origSrc = offline.createBufferSource();
    origSrc.buffer = params.originalAudioBuffer;
    const origGain = offline.createGain();
    origGain.gain.value = Math.max(0, Math.min(1.5, params.originalVolume));
    origSrc.connect(origGain);
    origGain.connect(comp);
    origSrc.start(0);
  }

  for (const cue of params.sfxCues) {
    if (!cue.base64Audio) continue;
    try {
      const buf = await decodeAudioBufferRaw(cue.base64Audio, offline);
      const startAt = Math.max(0, Math.min(totalDuration - 0.05, Number(cue.startTime) || 0));
      const src = offline.createBufferSource();
      src.buffer = buf;
      const g = offline.createGain();
      g.gain.value = Math.max(0.05, Math.min(1.5, Number(cue.volume) || 0.9));
      src.connect(g);
      g.connect(comp);
      src.start(startAt);
    } catch {
      // Ignore malformed cue
    }
  }

  return await offline.startRendering();
}
