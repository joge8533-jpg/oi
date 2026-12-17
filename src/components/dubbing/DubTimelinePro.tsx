import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Magnet,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DubSegment, VoiceCloneProfile } from '../../types';
import { computeSegmentFitDiagnostics, nearestAudioOnset } from '../../lib/dubbingUtils';

interface DubTimelineProProps {
  duration: number;
  currentTime: number;
  waveformPeaks: number[];
  onsets: number[];
  segments: DubSegment[];
  voicesById: Record<string, VoiceCloneProfile>;
  speakerVoiceMap: Record<string, string>;
  selectedSegmentId: string | null;
  selectedIds: Set<string>;
  onSeek: (time: number) => void;
  onSelectSegment: (segment: DubSegment, multiToggle?: boolean) => void;
  onUpdateSegmentTiming: (segmentId: string, nextStart: number, nextEnd: number) => void;
}

export function formatTimelineClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

type DragGesture = {
  segId: string;
  mode: 'start' | 'end' | 'move';
  startX: number;
  origStart: number;
  origEnd: number;
  minBound: number;
  maxBound: number;
};

export const DubTimelinePro: React.FC<DubTimelineProProps> = React.memo(({
  duration,
  currentTime,
  waveformPeaks,
  onsets,
  segments,
  voicesById,
  speakerVoiceMap,
  selectedSegmentId,
  selectedIds,
  onSeek,
  onSelectSegment,
  onUpdateSegmentTiming,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<1 | 2 | 4 | 8>(1);
  const [snapOnsets, setSnapOnsets] = useState(true);
  const [liveDrag, setLiveDrag] = useState<{ id: string; start: number; end: number } | null>(null);
  const gestureRef = useRef<DragGesture | null>(null);

  const safeDuration = Math.max(duration, 1);

  const orderedSegments = useMemo(() => {
    const base = [...segments].sort((a, b) => a.startTime - b.startTime);
    if (!liveDrag) return base;
    return base.map((s) =>
      s.id === liveDrag.id ? { ...s, startTime: liveDrag.start, endTime: liveDrag.end } : s,
    );
  }, [segments, liveDrag]);

  const handleTrackSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-seg-block]')) return;
    if (!trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(ratio * safeDuration);
  };

  const beginDrag = (
    e: React.PointerEvent<HTMLElement>,
    seg: DubSegment,
    idx: number,
    mode: 'start' | 'end' | 'move',
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const prevEnd = idx > 0 ? orderedSegments[idx - 1].endTime : 0;
    const nextStart =
      idx < orderedSegments.length - 1 ? orderedSegments[idx + 1].startTime : safeDuration;

    gestureRef.current = {
      segId: seg.id,
      mode,
      startX: e.clientX,
      origStart: seg.startTime,
      origEnd: seg.endTime,
      minBound: e.altKey ? 0 : prevEnd,
      maxBound: e.altKey ? safeDuration : nextStart,
    };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unavailable
    }
  };

  const moveDrag = (e: React.PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    const host = trackRef.current;
    if (!g || !host) return;
    const width = Math.max(100, host.clientWidth);
    const deltaSec = ((e.clientX - g.startX) / width) * safeDuration;
    const minLen = 0.3;

    let nextStart = g.origStart;
    let nextEnd = g.origEnd;

    if (g.mode === 'move') {
      const len = g.origEnd - g.origStart;
      nextStart = Math.max(g.minBound, Math.min(g.maxBound - len, g.origStart + deltaSec));
      if (snapOnsets && !e.altKey) {
        const snapped = nearestAudioOnset(nextStart, onsets, 0.16);
        if (snapped !== null && snapped >= g.minBound && snapped + len <= g.maxBound) {
          nextStart = snapped;
        }
      }
      nextEnd = nextStart + len;
    } else if (g.mode === 'start') {
      nextStart = Math.max(g.minBound, Math.min(g.origEnd - minLen, g.origStart + deltaSec));
      if (snapOnsets && !e.altKey) {
        const snapped = nearestAudioOnset(nextStart, onsets, 0.16);
        if (snapped !== null && snapped >= g.minBound && snapped <= g.origEnd - minLen) {
          nextStart = snapped;
        }
      }
    } else {
      nextEnd = Math.min(g.maxBound, Math.max(g.origStart + minLen, g.origEnd + deltaSec));
      if (snapOnsets && !e.altKey) {
        const snapped = nearestAudioOnset(nextEnd, onsets, 0.16);
        if (snapped !== null && snapped <= g.maxBound && snapped >= g.origStart + minLen) {
          nextEnd = snapped;
        }
      }
    }

    setLiveDrag({
      id: g.segId,
      start: Number(nextStart.toFixed(2)),
      end: Number(nextEnd.toFixed(2)),
    });
  };

  const endDrag = () => {
    const g = gestureRef.current;
    gestureRef.current = null;
    if (g && liveDrag && liveDrag.id === g.segId) {
      if (
        Math.abs(liveDrag.start - g.origStart) > 0.01 ||
        Math.abs(liveDrag.end - g.origEnd) > 0.01
      ) {
        onUpdateSegmentTiming(g.segId, liveDrag.start, liveDrag.end);
      }
    }
    setLiveDrag(null);
  };

  const playheadPercent = Math.max(0, Math.min(100, (currentTime / safeDuration) * 100));

  return (
    <div
      className="border border-zinc-200 rounded-2xl p-4 select-none transition-colors"
      style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-zinc-600">
        <div className="flex items-center gap-2.5">
          <span className="font-semibold text-[var(--studio-ink)]">Linha do Tempo Pro</span>
          <button
            type="button"
            onClick={() => setSnapOnsets((v) => !v)}
            title="Encostar automaticamente bordas no início das falas"
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
              snapOnsets
                ? 'bg-violet-50 border-violet-300 text-violet-700'
                : 'bg-zinc-50 border-zinc-200 text-zinc-500'
            }`}
          >
            <Magnet className="w-3 h-3" />
            Snap Fala
          </button>
          <span className="text-[11px] text-zinc-400 hidden sm:inline">
            Arraste as bordas laterais para ajustar entrada/saída
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
            <button
              type="button"
              aria-label="Diminuir zoom"
              disabled={zoom <= 1}
              onClick={() => setZoom((z) => (z === 8 ? 4 : z === 4 ? 2 : 1))}
              className="p-1 rounded text-zinc-600 hover:text-zinc-900 disabled:opacity-40 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            {([1, 2, 4, 8] as const).map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setZoom(z)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                  zoom === z ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {z}x
              </button>
            ))}
            <button
              type="button"
              aria-label="Aumentar zoom"
              disabled={zoom >= 8}
              onClick={() => setZoom((z) => (z === 1 ? 2 : z === 2 ? 4 : 8))}
              className="p-1 rounded text-zinc-600 hover:text-zinc-900 disabled:opacity-40 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Ajustar tudo"
              onClick={() => setZoom(1)}
              className="p-1 rounded text-zinc-600 hover:text-zinc-900 cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>

          <span className="font-mono-tabular text-[var(--studio-ink)]">
            {formatTimelineClock(currentTime)} / {formatTimelineClock(safeDuration)}
          </span>
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <div
          ref={trackRef}
          role="group"
          aria-label="Linha do tempo interativa"
          onClick={handleTrackSeek}
          className="relative cursor-pointer space-y-2 pt-1 pb-1"
          style={{ width: `${zoom * 100}%`, minWidth: '100%' }}
        >
          {/* Playhead needle */}
          <div
            className="absolute top-0 bottom-0 w-px bg-violet-600 z-20 pointer-events-none"
            style={{ left: `${playheadPercent}%` }}
          >
            <div className="w-2.5 h-2.5 -ml-[4.5px] -mt-1 rounded-full bg-violet-600" />
          </div>

          {/* Track 1: Original Audio Waveform + Detected Speech Onset Markers */}
          <div
            className="relative h-12 rounded-lg px-2 flex items-center gap-[2px] overflow-hidden"
            style={{ backgroundColor: 'var(--studio-gray, #18181B)' }}
          >
            <span className="sticky left-2 self-start mt-1 text-[10px] font-medium text-zinc-200 pointer-events-none z-10 bg-zinc-900/75 px-1.5 rounded">
              Original &amp; Ataques de Fala
            </span>
            {waveformPeaks.map((peak, idx) => (
              <div
                key={idx}
                className="flex-1 bg-sky-400/75 rounded-full min-w-[1px]"
                style={{ height: `${Math.max(12, peak * 82)}%` }}
              />
            ))}
            {onsets.map((onset, idx) => (
              <span
                key={`onset_${idx}`}
                title={`Ataque vocal em ${formatTimelineClock(onset)}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSeek(onset);
                }}
                className="absolute bottom-0 h-3 w-[2px] bg-amber-400/80 hover:bg-amber-300 z-10"
                style={{ left: `${Math.min(99.8, (onset / safeDuration) * 100)}%` }}
              />
            ))}
          </div>

          {/* Track 2: Resizable & Snappable Dubbing Segments */}
          <div
            className="relative h-14 rounded-lg overflow-hidden"
            style={{ backgroundColor: 'var(--studio-gray, #18181B)' }}
          >
            <span className="absolute left-2 top-1 text-[10px] font-medium text-zinc-200 pointer-events-none z-10">
              Dublagem Clonada (Arraste as bordas)
            </span>

            {orderedSegments.map((seg, idx) => {
              const leftPct = Math.max(0, Math.min(99.5, (seg.startTime / safeDuration) * 100));
              const rawWidthPct = Math.max(
                0.8,
                ((seg.endTime - seg.startTime) / safeDuration) * 100,
              );
              const widthPct = Math.min(100 - leftPct, rawWidthPct);

              const isSelected = seg.id === selectedSegmentId;
              const isMulti = selectedIds.has(seg.id);
              const isReady = seg.status === 'ready';
              const isGenerating = seg.status === 'generating';
              const isError = seg.status === 'error';
              const nextSeg = orderedSegments[idx + 1];
              const fit = computeSegmentFitDiagnostics(
                seg,
                voicesById[speakerVoiceMap[seg.speakerId]],
                nextSeg?.startTime,
              );

              return (
                <div
                  key={seg.id}
                  data-seg-block="1"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectSegment(seg, e.shiftKey || e.ctrlKey || e.metaKey);
                    onSeek(seg.startTime);
                  }}
                  onPointerDown={(e) => beginDrag(e, seg, idx, 'move')}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  title={`${formatTimelineClock(seg.startTime)} → ${formatTimelineClock(seg.endTime)} | ${seg.translatedText}`}
                  className={`group absolute top-5 bottom-1.5 rounded flex items-center overflow-hidden border transition-colors cursor-grab active:cursor-grabbing ${
                    isSelected
                      ? 'bg-violet-600 border-violet-200 text-white z-20 ring-1 ring-white/50'
                      : isMulti
                        ? 'bg-indigo-600 border-indigo-300 text-white z-10'
                        : isError
                          ? 'bg-rose-600 border-rose-400 text-white'
                          : isReady
                            ? 'bg-sky-600 border-sky-400 text-white hover:bg-sky-500'
                            : isGenerating
                              ? 'bg-violet-600/50 border-violet-300 text-violet-100'
                              : 'bg-zinc-600 border-zinc-500 text-white hover:bg-zinc-500'
                  }`}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                >
                  {/* Left trim edge handle */}
                  <span
                    onPointerDown={(e) => beginDrag(e, seg, idx, 'start')}
                    title="Arrastar início do trecho"
                    className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-white/25 hover:bg-amber-300 transition-colors"
                  />

                  <div className="px-2 flex items-center gap-1 min-w-0 w-full pointer-events-none">
                    {(fit.severity === 'overflow' || fit.severity === 'empty') && (
                      <AlertTriangle className="w-3 h-3 text-amber-300 shrink-0" />
                    )}
                    <span className="text-[10px] leading-tight truncate font-medium">
                      {idx + 1}. {seg.translatedText || 'Vazio'}
                    </span>
                  </div>

                  {/* Right trim edge handle */}
                  <span
                    onPointerDown={(e) => beginDrag(e, seg, idx, 'end')}
                    title="Arrastar fim do trecho"
                    className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-white/25 hover:bg-amber-300 transition-colors"
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
});
