import type { DubSegment, SegmentPart, VoiceCloneProfile } from '../types';

/**
 * Computes acoustic speech onset timestamps (in seconds) from an AudioBuffer
 * using short-time RMS spectral flux, so segment boundaries snap cleanly to
 * the exact start of utterances on the timeline without heavy CPU load.
 */
export function detectAudioOnsets(buffer: AudioBuffer | null, maxOnsets = 240): number[] {
  if (!buffer || buffer.length === 0 || buffer.numberOfChannels === 0) return [];
  const data = buffer.getChannelData(0);
  const sr = buffer.sampleRate || 44100;
  const hopSamples = Math.max(128, Math.floor(sr * 0.015)); // 15ms frames
  const totalFrames = Math.floor(data.length / hopSamples);
  if (totalFrames < 4) return [];

  const energies = new Float32Array(totalFrames);
  let maxEnergy = 0;
  for (let f = 0; f < totalFrames; f++) {
    const start = f * hopSamples;
    const end = Math.min(data.length, start + hopSamples);
    let sumSq = 0;
    for (let i = start; i < end; i += 2) {
      const s = data[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, (end - start) >> 1));
    energies[f] = rms;
    if (rms > maxEnergy) maxEnergy = rms;
  }

  if (maxEnergy < 0.012) return [];

  const onsets: number[] = [];
  const threshold = Math.max(0.015, maxEnergy * 0.085);
  let lastOnsetSec = -0.35;

  for (let f = 2; f < totalFrames; f++) {
    const prev = (energies[f - 2] + energies[f - 1]) * 0.5;
    const cur = energies[f];
    const flux = cur - prev;
    if (cur > threshold && flux > threshold * 0.55 && prev < cur * 0.65) {
      const sec = Number(((f * hopSamples) / sr).toFixed(2));
      if (sec - lastOnsetSec >= 0.28) {
        onsets.push(sec);
        lastOnsetSec = sec;
        if (onsets.length >= maxOnsets) break;
      }
    }
  }
  return onsets;
}

export function nearestAudioOnset(timeSec: number, onsets: number[], toleranceSec = 0.22): number | null {
  if (!onsets.length) return null;
  let best: number | null = null;
  let bestDist = toleranceSec;
  for (const onset of onsets) {
    const dist = Math.abs(onset - timeSec);
    if (dist <= bestDist) {
      bestDist = dist;
      best = onset;
    }
  }
  return best;
}

/**
 * Splits a segment around its midpoint (or custom split ratio), distributing both
 * original & translated words proportionally and preserving speaker parts metadata.
 */
export function splitSegmentAtMidpoint(
  segment: DubSegment,
  splitRatio = 0.5,
): [DubSegment, DubSegment] | null {
  const dur = segment.endTime - segment.startTime;
  if (dur < 0.45) return null;
  const clampedRatio = Math.max(0.25, Math.min(0.75, splitRatio));
  const midTime = Number((segment.startTime + dur * clampedRatio).toFixed(2));

  const splitWords = (text: string) => {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length <= 1) return [text.trim(), ''];
    const cut = Math.max(1, Math.min(words.length - 1, Math.round(words.length * clampedRatio)));
    return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
  };

  const [origA, origB] = splitWords(segment.originalText);
  const [transA, transB] = splitWords(segment.translatedText);

  const first: DubSegment = {
    ...segment,
    id: `${segment.id}_a_${Date.now().toString(36).slice(-4)}`,
    endTime: midTime,
    originalText: origA || segment.originalText,
    translatedText: transA || segment.translatedText,
    audioBase64: undefined,
    audioDurationSec: undefined,
    status: 'idle',
    parts: segment.parts?.filter((p) => p.startTime < midTime),
  };

  const second: DubSegment = {
    ...segment,
    id: `${segment.id}_b_${Date.now().toString(36).slice(-4)}`,
    startTime: midTime,
    originalText: origB || origA || segment.originalText,
    translatedText: transB || transA || segment.translatedText,
    audioBase64: undefined,
    audioDurationSec: undefined,
    status: 'idle',
    parts: segment.parts?.filter((p) => p.endTime > midTime),
  };

  return [first, second];
}

/**
 * Merges two or more consecutive segments into one combined cue while preserving
 * individual sub-parts attribution for later casting/reference.
 */
export function mergeDubSegments(selected: DubSegment[]): DubSegment | null {
  if (selected.length < 2) return null;
  const sorted = [...selected].sort((a, b) => a.startTime - b.startTime);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  const parts: SegmentPart[] = [];
  for (const s of sorted) {
    if (s.parts && s.parts.length > 0) {
      parts.push(...s.parts);
    } else {
      parts.push({
        speakerId: s.speakerId,
        startTime: s.startTime,
        endTime: s.endTime,
        text: s.originalText,
        translatedText: s.translatedText,
        wordTimings: s.wordTimings,
      });
    }
  }

  return {
    id: first.id,
    speakerId: first.speakerId,
    startTime: first.startTime,
    endTime: Math.max(first.endTime, last.endTime),
    originalText: sorted.map((s) => s.originalText.trim()).filter(Boolean).join(' '),
    translatedText: sorted.map((s) => s.translatedText.trim()).filter(Boolean).join(' '),
    emotionCue: first.emotionCue,
    direction: sorted.map((s) => s.direction).filter(Boolean).join(' · ') || undefined,
    gain: first.gain,
    speed: first.speed,
    parts,
    status: 'idle',
  };
}

export class UndoRedoHistory<T> {
  private past: T[] = [];
  private future: T[] = [];
  private readonly maxItems: number;

  constructor(maxItems = 40) {
    this.maxItems = maxItems;
  }

  push(snapshot: T): void {
    this.past.push(snapshot);
    if (this.past.length > this.maxItems) {
      this.past.shift();
    }
    this.future = [];
  }

  undo(current: T): T | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(current);
    return prev;
  }

  redo(current: T): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(current);
    return next;
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }
}

export interface FitDiagnostic {
  slotSec: number;
  estimatedSec: number;
  neededTempo: number;
  severity: 'ok' | 'tight' | 'overflow' | 'empty' | 'error';
  message: string;
}

export function computeSegmentFitDiagnostics(
  seg: DubSegment,
  voice?: VoiceCloneProfile,
  nextSegStartTime?: number,
): FitDiagnostic {
  const slotSec = Math.max(0.25, seg.endTime - seg.startTime);
  const hardCeiling =
    typeof nextSegStartTime === 'number' && nextSegStartTime > seg.startTime
      ? Math.max(slotSec, nextSegStartTime - seg.startTime - 0.03)
      : slotSec + 0.35;

  if (seg.status === 'error') {
    return {
      slotSec,
      estimatedSec: 0,
      neededTempo: 1,
      severity: 'error',
      message: seg.errorMessage || 'Erro na síntese desta fala.',
    };
  }

  const text = seg.translatedText.trim();
  if (!text) {
    return {
      slotSec,
      estimatedSec: 0,
      neededTempo: 1,
      severity: 'empty',
      message: 'Texto traduzido vazio.',
    };
  }

  const rate = (voice?.speakingRate ?? 1) * (seg.speed ?? 1);
  const charsPerSec = 14.2 * Math.max(0.75, rate);
  const estimatedSec =
    seg.audioDurationSec && seg.audioDurationSec > 0
      ? seg.audioDurationSec
      : Math.max(0.4, text.length / charsPerSec);

  const neededTempo = estimatedSec / Math.max(0.3, hardCeiling);
  if (neededTempo > 1.35) {
    return {
      slotSec,
      estimatedSec,
      neededTempo,
      severity: 'overflow',
      message: `Fala longa (${estimatedSec.toFixed(1)}s para ${slotSec.toFixed(1)}s). Considere encurtar ou usar modo Conciso.`,
    };
  }
  if (neededTempo > 1.08) {
    return {
      slotSec,
      estimatedSec,
      neededTempo,
      severity: 'tight',
      message: `Ajuste automático de ritmo (${Math.round(neededTempo * 100)}%) aplicado.`,
    };
  }
  return {
    slotSec,
    estimatedSec,
    neededTempo: Math.max(1, neededTempo),
    severity: 'ok',
    message: 'Sincronia ideal no tempo da cena.',
  };
}

export function buildVttContent(segments: DubSegment[], useTranslated = true): string {
  const fmt = (sec: number) => {
    const totalMs = Math.max(0, Math.round(sec * 1000));
    const ms = totalMs % 1000;
    const totalSec = Math.floor(totalMs / 1000);
    const s = totalSec % 60;
    const m = Math.floor(totalSec / 60) % 60;
    const h = Math.floor(totalSec / 3600);
    const pad = (n: number, len = 2) => String(n).padStart(len, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms, 3)}`;
  };
  const valid = [...segments]
    .map((s) => ({
      text: (useTranslated ? s.translatedText || s.originalText : s.originalText).trim(),
      start: Math.max(0, s.startTime),
      end: Math.max(s.startTime + 0.1, s.endTime),
    }))
    .filter((s) => s.text.length > 0)
    .sort((a, b) => a.start - b.start);

  return (
    'WEBVTT\n\n' +
    valid.map((s, idx) => `${idx + 1}\n${fmt(s.start)} --> ${fmt(s.end)}\n${s.text}\n`).join('\n')
  );
}

export function buildAssContent(segments: DubSegment[], title = 'VoxFrame Dub'): string {
  const fmtAss = (sec: number) => {
    const totalCs = Math.max(0, Math.round(sec * 100));
    const cs = totalCs % 100;
    const totalSec = Math.floor(totalCs / 100);
    const s = totalSec % 60;
    const m = Math.floor(totalSec / 60) % 60;
    const h = Math.floor(totalSec / 3600);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
  };
  const header = `[Script Info]
Title: ${title}
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,54,&H00FFFFFF,&H000000FF,&H00101014,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,48,48,54,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const lines = [...segments]
    .sort((a, b) => a.startTime - b.startTime)
    .map((s) => {
      const txt = (s.translatedText || s.originalText || '').trim().replace(/\n/g, '\\N');
      if (!txt) return '';
      return `Dialogue: 0,${fmtAss(s.startTime)},${fmtAss(Math.max(s.startTime + 0.1, s.endTime))},Default,${s.speakerId},0,0,0,,${txt}`;
    })
    .filter(Boolean);
  return header + lines.join('\n') + '\n';
}

export function buildTxtTranscript(segments: DubSegment[], useTranslated = true): string {
  return [...segments]
    .sort((a, b) => a.startTime - b.startTime)
    .map((s, idx) => {
      const t = (useTranslated ? s.translatedText || s.originalText : s.originalText).trim();
      return t ? `[${idx + 1}] (${s.startTime.toFixed(1)}s - ${s.endTime.toFixed(1)}s) ${t}` : '';
    })
    .filter(Boolean)
    .join('\n');
}

export interface PasteMappingRow {
  segmentId: string;
  index: number;
  before: string;
  after: string;
  matched: boolean;
}

export function parsePastedTranslation(
  rawText: string,
  segments: DubSegment[],
): {
  mode: 'srt' | 'numbered' | 'lines';
  rows: PasteMappingRow[];
  matchedCount: number;
  unusedCount: number;
} {
  const clean = rawText.replace(/\r\n/g, '\n').trim();
  if (!clean) {
    return { mode: 'lines', rows: [], matchedCount: 0, unusedCount: 0 };
  }

  // Detect SRT or WebVTT timestamped blocks
  const hasTimestamps = /\d{1,2}:\d{2}[:.]\d{2}[,.]\d{2,3}\s*-->\s*\d{1,2}:\d{2}[:.]\d{2}/.test(
    clean,
  );
  if (hasTimestamps) {
    const cues: string[] = [];
    const blocks = clean.replace(/^WEBVTT[^\n]*\n*/i, '').split(/\n\s*\n+/);
    for (const block of blocks) {
      const blockLines = block
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const arrowIdx = blockLines.findIndex((l) => l.includes('-->'));
      if (arrowIdx >= 0) {
        const text = blockLines
          .slice(arrowIdx + 1)
          .join(' ')
          .replace(/<[^>]+>/g, '')
          .trim();
        if (text) cues.push(text);
      }
    }
    const rows: PasteMappingRow[] = segments.map((seg, i) => ({
      segmentId: seg.id,
      index: i,
      before: seg.translatedText || seg.originalText,
      after: cues[i] ?? '',
      matched: Boolean(cues[i]),
    }));
    return {
      mode: 'srt',
      rows,
      matchedCount: rows.filter((r) => r.matched).length,
      unusedCount: Math.max(0, cues.length - segments.length),
    };
  }

  // Detect numbered lines ("1. texto", "1) texto", "[1] texto")
  const rawLines = clean
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const numberedMatches = rawLines.filter((l) => /^(?:\[\d+\]|\d+[.)\]])\s*/.test(l));
  if (numberedMatches.length >= Math.max(2, Math.floor(rawLines.length * 0.6))) {
    const cleaned = rawLines.map((l) => l.replace(/^(?:\[\d+\]|\d+[.)\]])\s*/, '').trim());
    const rows: PasteMappingRow[] = segments.map((seg, i) => ({
      segmentId: seg.id,
      index: i,
      before: seg.translatedText || seg.originalText,
      after: cleaned[i] ?? '',
      matched: Boolean(cleaned[i]),
    }));
    return {
      mode: 'numbered',
      rows,
      matchedCount: rows.filter((r) => r.matched).length,
      unusedCount: Math.max(0, cleaned.length - segments.length),
    };
  }

  // Line-by-line mapping
  const rows: PasteMappingRow[] = segments.map((seg, i) => ({
    segmentId: seg.id,
    index: i,
    before: seg.translatedText || seg.originalText,
    after: rawLines[i] ?? '',
    matched: Boolean(rawLines[i]),
  }));
  return {
    mode: 'lines',
    rows,
    matchedCount: rows.filter((r) => r.matched).length,
    unusedCount: Math.max(0, rawLines.length - segments.length),
  };
}
