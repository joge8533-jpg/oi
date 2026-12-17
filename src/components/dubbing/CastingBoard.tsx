import React, { useState } from 'react';
import { ChevronDown, Loader2, Play, Plus, Square, UserRound } from 'lucide-react';
import type { DetectedSpeaker, VoiceCloneProfile } from '../../types';

interface CastingBoardProps {
  speakers: DetectedSpeaker[];
  voices: VoiceCloneProfile[];
  speakerVoiceMap: Record<string, string>;
  onAssignSpeakerVoice: (speakerId: string, voiceId: string) => void;
  onListenVoice: (listenKey: string, voice: VoiceCloneProfile | undefined, text?: string) => void;
  loadingListenId: string | null;
  playingListenId: string | null;
  onOpenVoiceCloneTab: () => void;
}

export const CastingBoard: React.FC<CastingBoardProps> = ({
  speakers,
  voices,
  speakerVoiceMap,
  onAssignSpeakerVoice,
  onListenVoice,
  loadingListenId,
  playingListenId,
  onOpenVoiceCloneTab,
}) => {
  const [open, setOpen] = useState(speakers.length > 1);

  if (speakers.length === 0) return null;

  return (
    <div
      className="border border-zinc-200 rounded-2xl overflow-hidden"
      style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-zinc-50 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5">
          <span className="w-6 h-6 rounded-lg bg-violet-100 text-violet-700 flex items-center justify-center">
            <UserRound className="w-3.5 h-3.5" />
          </span>
          <div>
            <span className="text-xs font-semibold text-[var(--studio-ink)]">
              Elenco de Locutores ({speakers.length})
            </span>
            <span className="block text-[11px] text-zinc-500">
              Escolha ou troque a voz clonada atribuída a cada pessoa detectada no vídeo
            </span>
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-zinc-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="px-4 pb-4 pt-1 border-t border-zinc-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {speakers.map((spk) => {
            const assignedId = speakerVoiceMap[spk.speakerId] || spk.assignedVoiceId;
            const voiceObj = voices.find((v) => v.id === assignedId);
            const listenKey = `cast_${spk.speakerId}`;
            const isLoading = loadingListenId === listenKey;
            const isPlaying = playingListenId === listenKey;

            return (
              <div
                key={spk.speakerId}
                className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--studio-ink)] truncate">
                      {spk.speakerLabel}
                    </p>
                    <p className="text-[11px] text-zinc-500 truncate">
                      {spk.detectedPitchHz} Hz · {spk.vocalSummary}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onListenVoice(listenKey, voiceObj)}
                    disabled={isLoading || !voiceObj}
                    title="Ouvir timbre atribuído"
                    className="w-7 h-7 rounded-full bg-zinc-900 text-white flex items-center justify-center shrink-0 hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    {isLoading ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : isPlaying ? (
                      <Square className="w-2.5 h-2.5 fill-current" />
                    ) : (
                      <Play className="w-3 h-3 fill-current ml-0.5" />
                    )}
                  </button>
                </div>

                <select
                  aria-label={`Voz para ${spk.speakerLabel}`}
                  value={assignedId}
                  onChange={(e) => onAssignSpeakerVoice(spk.speakerId, e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-zinc-200 text-xs font-medium text-zinc-900 focus:border-violet-500 cursor-pointer"
                >
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.estimatedPitchHz} Hz)
                    </option>
                  ))}
                </select>
              </div>
            );
          })}

          <button
            type="button"
            onClick={onOpenVoiceCloneTab}
            className="rounded-xl border border-dashed border-zinc-300 p-3 flex items-center justify-center gap-2 text-xs font-semibold text-zinc-600 hover:text-zinc-900 hover:border-zinc-500 transition-colors cursor-pointer min-h-[82px]"
          >
            <Plus className="w-4 h-4" />
            Clonar nova voz de amostra
          </button>
        </div>
      )}
    </div>
  );
};
