import React, { useMemo, useRef, useState } from 'react';
import type { DubSegment } from '../types';

interface TimelineTrackProps {
  duration: number;
  currentTime: number;
  waveformPeaks: number[];
  segments: DubSegment[];
  selectedSegmentId: string | null;
  onSeek: (time: number) => void;
  onSelectSegment: (segment: DubSegment) => void;
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export const TimelineTrack: React.FC<TimelineTrackProps> = React.memo(({
  duration,
  currentTime,
  waveformPeaks,
  segments,
  selectedSegmentId,
  onSeek,
  onSelectSegment,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<1 | 2 | 4>(1);
  const safeDuration = Math.max(duration, 1);

  const orderedSegments = useMemo(
    () => [...segments].sort((a, b) => a.startTime - b.startTime),
    [segments],
  );

  const handlePointerSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * safeDuration);
  };

  const playheadPercent = Math.max(0, Math.min(100, (currentTime / safeDuration) * 100));

  return (
    <div
      className="border border-zinc-200 rounded-2xl p-4 select-none transition-colors"
      style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs text-zinc-600">
        <span className="font-medium text-[var(--studio-ink)]">Linha do Tempo Sincronizada</span>
        <div className="flex items-center gap-3">
          <div className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
            {([1, 2, 4] as const).map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setZoom(z)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                  zoom === z
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {z}x
              </button>
            ))}
          </div>
          <span className="font-mono-tabular text-[var(--studio-ink)]">
            {formatTimecode(currentTime)} / {formatTimecode(safeDuration)}
          </span>
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <div
          ref={trackRef}
          role="group"
          aria-label="Linha do tempo sincronizada"
          onClick={handlePointerSeek}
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

          {/* Track 1: Original Audio Waveform */}
          <div
            className="relative h-11 rounded-lg px-2 flex items-center gap-[2px] overflow-hidden"
            style={{ backgroundColor: 'var(--studio-gray, #18181B)' }}
          >
            <span className="sticky left-2 self-start mt-1 text-[10px] font-medium text-zinc-200 pointer-events-none z-10 bg-zinc-900/75 px-1.5 rounded">
              Original
            </span>
            {waveformPeaks.map((peak, idx) => (
              <div
                key={idx}
                className="flex-1 bg-sky-400/80 rounded-full min-w-[1px]"
                style={{ height: `${Math.max(12, peak * 82)}%` }}
              />
            ))}
          </div>

          {/* Track 2: Dubbed Voice Clones */}
          <div
            className="relative h-12 rounded-lg overflow-hidden"
            style={{ backgroundColor: 'var(--studio-gray, #18181B)' }}
          >
            <span className="absolute left-2 top-1 text-[10px] font-medium text-zinc-200 pointer-events-none z-10">
              Dublagem Clonada
            </span>
            {orderedSegments.map((seg, idx) => {
              const leftPct = Math.max(0, Math.min(99.5, (seg.startTime / safeDuration) * 100));
              const rawWidthPct = Math.max(0.9, ((seg.endTime - seg.startTime) / safeDuration) * 100);
              const nextSeg = orderedSegments[idx + 1];
              const maxAllowedWidth = nextSeg
                ? Math.max(0.5, (nextSeg.startTime / safeDuration) * 100 - leftPct - 0.12)
                : 100 - leftPct;
              const widthPct = Math.max(0.5, Math.min(rawWidthPct, maxAllowedWidth));

              const isSelected = seg.id === selectedSegmentId;
              const isReady = seg.status === 'ready';
              const isGenerating = seg.status === 'generating';
              const isError = seg.status === 'error';

              return (
                <button
                  key={seg.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectSegment(seg);
                    onSeek(seg.startTime);
                  }}
                  aria-label={`Trecho em ${formatTimecode(seg.startTime)}: ${seg.translatedText}`}
                  title={`${formatTimecode(seg.startTime)} — ${seg.translatedText}`}
                  className={`absolute top-4 bottom-1.5 rounded px-1.5 text-left overflow-hidden transition-colors cursor-pointer border ${
                    isSelected
                      ? 'bg-violet-600 border-violet-300 text-white z-10'
                      : isError
                        ? 'bg-rose-600 border-rose-400 text-white hover:bg-rose-500'
                        : isReady
                          ? 'bg-sky-600 border-sky-400 text-white hover:bg-sky-500'
                          : isGenerating
                            ? 'bg-violet-600/50 border-violet-300 text-violet-100'
                            : 'bg-zinc-600 border-zinc-500 text-white hover:bg-zinc-500'
                  }`}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                >
                  <span className="block text-[10px] leading-tight truncate font-medium">
                    {seg.translatedText}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
});
