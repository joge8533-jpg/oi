import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Film,
  FolderOpen,
  Languages,
  Loader2,
  Music,
  Play,
  Plus,
  Save,
  Search,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import {
  SUPPORTED_LANGUAGES,
  type GeneratedAudioClip,
  type SavedStudioProject,
  type TargetLanguageCode,
} from '../types';
import {
  buildVoiceDspChain,
  decodeBase64Wav,
  renderCalibratedVoiceWav,
  safeDownloadFilename,
} from '../lib/audioEngine';
import { parseProjectsBackup, serializeProjectsBackup } from '../lib/projectsStore';

interface ProjectsViewProps {
  projects: SavedStudioProject[];
  activeProjectId: string | null;
  hasActiveProjectInStudio: boolean;
  activeProjectName: string;
  onSaveCurrentProject: () => Promise<void>;
  onOpenProject: (project: SavedStudioProject, goToExport?: boolean) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onImportProjectsBackup?: (projects: SavedStudioProject[]) => Promise<void>;
  onNewDubbingProject: () => void;
  savedClips: GeneratedAudioClip[];
  onDeleteClip: (clipId: string) => Promise<void>;
  onInsertClipIntoVideo: (clip: GeneratedAudioClip) => void;
  hasVideoLoaded: boolean;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  activeProjectId,
  hasActiveProjectInStudio,
  activeProjectName,
  onSaveCurrentProject,
  onOpenProject,
  onDeleteProject,
  onImportProjectsBackup,
  onNewDubbingProject,
  savedClips,
  onDeleteClip,
  onInsertClipIntoVideo,
  hasVideoLoaded,
}) => {
  const [search, setSearch] = useState('');
  const [isSavingCurrent, setIsSavingCurrent] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [playingClipId, setPlayingClipId] = useState<string | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<string | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSrcRef = useRef<AudioBufferSourceNode | null>(null);

  useEffect(() => {
    return () => {
      try {
        activeSrcRef.current?.stop();
      } catch {
        // Ignore
      }
      audioCtxRef.current?.close().catch(() => {});
    };
  }, []);

  const downloadBackup = (targetList: SavedStudioProject[], filename: string) => {
    const json = serializeProjectsBackup(targetList);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBackupFeedback(`Backup salvo (${targetList.length} projeto(s)) para abrir em outro computador ou navegador.`);
  };

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => p.name.toLowerCase().includes(q));
  }, [projects, search]);

  const filteredClips = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return savedClips;
    return savedClips.filter(
      (c) => c.title.toLowerCase().includes(q) || c.script.toLowerCase().includes(q),
    );
  }, [savedClips, search]);

  const langLabel = (code: TargetLanguageCode) =>
    SUPPORTED_LANGUAGES.find((l) => l.code === code)?.label ?? code;

  const handleTogglePlayClip = async (clip: GeneratedAudioClip) => {
    if (playingClipId === clip.id) {
      try {
        activeSrcRef.current?.stop();
      } catch {
        // Ignore
      }
      setPlayingClipId(null);
      return;
    }
    try {
      activeSrcRef.current?.stop();
    } catch {
      // Ignore
    }
    setBackupFeedback(null);
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') await ctx.resume();

      const buf = await decodeBase64Wav(clip.audioBase64, ctx);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const rate = Number.isFinite(Number(clip.speakingRate)) ? Number(clip.speakingRate) : 1.0;
      const pitch = Number.isFinite(Number(clip.pitchAdjustmentSemitones))
        ? Number(clip.pitchAdjustmentSemitones)
        : 0;
      src.playbackRate.value = Math.max(0.75, Math.min(1.35, rate * Math.pow(2, pitch / 12)));
      buildVoiceDspChain(ctx, clip, src, ctx.destination);
      src.onended = () => setPlayingClipId((curr) => (curr === clip.id ? null : curr));
      activeSrcRef.current = src;
      setPlayingClipId(clip.id);
      src.start(0);
    } catch (err) {
      setBackupFeedback(err instanceof Error ? err.message : 'Falha ao reproduzir áudio.');
    }
  };

  const handleDownloadClip = async (clip: GeneratedAudioClip) => {
    setBackupFeedback(null);
    try {
      const wav = await renderCalibratedVoiceWav(clip.audioBase64, clip);
      const blob = new Blob([wav], { type: 'audio/wav' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeDownloadFilename(clip.title, '.wav', 'audio_salvo');
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setBackupFeedback(err instanceof Error ? err.message : 'Falha ao baixar áudio WAV.');
    }
  };

  return (
    <div className="flex-1 w-full max-w-[1160px] mx-auto px-4 sm:px-8 py-6 sm:py-7 space-y-6 sm:space-y-7">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold text-[var(--studio-ink)]">
            Meus Projetos
          </h1>
          <p className="text-xs text-zinc-500 mt-1">
            Todos os seus projetos de dublagem, falas geradas e áudios salvos ficam guardados aqui
            para continuar quando quiser.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          {onImportProjectsBackup && (
            <>
              <input
                ref={backupInputRef}
                type="file"
                accept=".voxproj,.json,application/json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    const parsed = parseProjectsBackup(await file.text());
                    await onImportProjectsBackup(parsed);
                    setBackupFeedback(`${parsed.length} projeto(s) restaurado(s) do backup.`);
                  } catch (err) {
                    setBackupFeedback(
                      err instanceof Error ? err.message : 'Erro ao importar arquivo de backup.',
                    );
                  }
                }}
              />
              <button
                type="button"
                onClick={() => backupInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer min-h-[38px]"
              >
                <Upload className="w-3.5 h-3.5" />
                Importar Backup
              </button>
            </>
          )}

          {projects.length > 0 && (
            <button
              type="button"
              onClick={() => downloadBackup(projects, 'voxframe_projetos.voxproj')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer min-h-[38px]"
            >
              <Download className="w-3.5 h-3.5" />
              Exportar Backup
            </button>
          )}

          {hasActiveProjectInStudio && (
            <button
              type="button"
              disabled={isSavingCurrent}
              onClick={async () => {
                setIsSavingCurrent(true);
                setBackupFeedback(null);
                try {
                  await onSaveCurrentProject();
                  setBackupFeedback(`Projeto "${activeProjectName || 'Sem título'}" salvo com sucesso!`);
                } catch (err) {
                  setBackupFeedback(
                    err instanceof Error ? err.message : 'Não foi possível salvar o projeto atual.',
                  );
                } finally {
                  setIsSavingCurrent(false);
                }
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-900 cursor-pointer disabled:opacity-50 max-w-full min-h-[38px]"
            >
              {isSavingCurrent ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Save className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              )}
              <span className="truncate max-w-[200px] sm:max-w-[280px]">
                Salvar Projeto Atual ({activeProjectName || 'Sem título'})
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onNewDubbingProject}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-white text-xs font-semibold cursor-pointer hover:opacity-90 whitespace-nowrap min-h-[38px]"
            style={{ backgroundColor: 'var(--studio-gray, #18181B)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            Novo Projeto de Dublagem
          </button>
        </div>
      </div>

      {backupFeedback && (
        <div className="px-4 py-2.5 rounded-xl bg-zinc-100 border border-zinc-200 text-xs text-zinc-800 flex items-center justify-between gap-2">
          <span>{backupFeedback}</span>
          <button
            type="button"
            onClick={() => setBackupFeedback(null)}
            className="text-zinc-500 hover:text-zinc-900 font-semibold cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Search Bar */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          aria-label="Buscar projeto ou áudio salvo"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar projeto ou áudio salvo..."
          className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-zinc-200 bg-white text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900"
        />
      </div>

      {/* Dubbing Projects Section */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-zinc-900 flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-zinc-700" />
            Projetos de Vídeo & Dublagem ({filteredProjects.length})
          </h2>
        </div>

        {filteredProjects.length === 0 ? (
          <div className="border border-dashed border-zinc-300 rounded-2xl bg-[#FAFAFA] p-10 text-center space-y-3">
            <Film className="w-7 h-7 text-zinc-400 mx-auto" />
            <div>
              <p className="text-sm font-semibold text-zinc-900">
                {projects.length === 0
                  ? 'Nenhum projeto salvo ainda'
                  : 'Nenhum projeto encontrado para essa busca'}
              </p>
              <p className="text-xs text-zinc-500 mt-1">
                Quando você analisar ou dublar um vídeo, o projeto é salvo automaticamente aqui.
              </p>
            </div>
            {projects.length === 0 && (
              <button
                type="button"
                onClick={onNewDubbingProject}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-900 text-white text-xs font-semibold cursor-pointer hover:bg-zinc-800"
              >
                <Plus className="w-3.5 h-3.5" />
                Criar Primeiro Projeto
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredProjects.map((project) => {
              const readyCount = project.segments.filter(
                (s) => s.status === 'ready' && Boolean(s.audioBase64),
              ).length;
              const isCurrent = activeProjectId === project.id;
              const isOpening = openingId === project.id;

              return (
                <div
                  key={project.id}
                  className={`min-w-0 border rounded-2xl overflow-hidden bg-white flex flex-col justify-between transition-colors ${
                    isCurrent ? 'border-zinc-900 ring-1 ring-zinc-900/10' : 'border-zinc-200'
                  }`}
                >
                  {/* Video Cover Thumbnail */}
                  <div className="relative aspect-video w-full bg-gradient-to-br from-zinc-900 via-zinc-800 to-zinc-700 overflow-hidden">
                    {project.thumbnailDataUrl ? (
                      <img
                        src={project.thumbnailDataUrl}
                        alt={`Capa do projeto ${project.name}`}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-zinc-300 p-4 text-center">
                        <Film className="w-7 h-7 text-zinc-400" />
                        <span className="text-xs font-medium text-zinc-300 truncate max-w-full">
                          {project.name}
                        </span>
                      </div>
                    )}
                    {isCurrent && (
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-zinc-900/85 text-white text-[10px] font-semibold">
                        Aberto agora
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteProject(project.id)}
                      aria-label={`Excluir projeto ${project.name}`}
                      title="Excluir projeto"
                      className="absolute top-2.5 right-2.5 p-1.5 rounded-lg bg-black/55 text-white/90 hover:text-white hover:bg-red-600 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-zinc-900 truncate">
                        {project.name}
                      </h3>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        Atualizado em {formatDate(project.updatedAt)} ·{' '}
                        {formatDuration(project.durationSec)}
                      </p>
                    </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] text-zinc-700 bg-[#FAFAFA] border border-zinc-200/80 rounded-xl p-2.5">
                    <div className="flex items-center gap-1.5 truncate">
                      <Languages className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      <span className="truncate">{langLabel(project.targetLanguage)}</span>
                    </div>
                    <div className="flex items-center gap-1.5 truncate">
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          readyCount > 0 ? 'text-emerald-600' : 'text-zinc-400'
                        }`}
                      />
                      <span>
                        {readyCount}/{project.segments.length} falas prontas
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 truncate">
                      <Music className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      <span className="truncate">
                        {project.backgroundMusicTrack
                          ? project.backgroundMusicTrack.title
                          : project.hasStoredVideoBlob
                            ? 'Vídeo salvo'
                            : 'Somente falas'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isOpening}
                      onClick={async () => {
                        setOpeningId(project.id);
                        try {
                          await onOpenProject(project, false);
                        } finally {
                          setOpeningId(null);
                        }
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {isOpening ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current" />
                      )}
                      Abrir no Estúdio
                    </button>

                    <button
                      type="button"
                      disabled={isOpening || readyCount === 0}
                      onClick={async () => {
                        setOpeningId(project.id);
                        try {
                          await onOpenProject(project, true);
                        } finally {
                          setOpeningId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-800 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Exportar
                    </button>
                  </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Saved Generated Audios / Voices / Clips Section */}
      <section className="space-y-3.5">
        <h2 className="font-display text-sm font-semibold text-zinc-900 flex items-center gap-2">
          <Volume2 className="w-4 h-4 text-zinc-700" />
          Falas & Áudios Gerados ({filteredClips.length})
        </h2>

        {filteredClips.length === 0 ? (
          <div className="border border-zinc-200 rounded-2xl bg-white px-5 py-6 text-xs text-zinc-500">
            Nenhum áudio isolado gerado ainda em Texto em Fala ou Produtor IA.
          </div>
        ) : (
          <div className="divide-y divide-zinc-200 border border-zinc-200 rounded-2xl bg-white overflow-hidden">
            {filteredClips.map((clip) => (
              <div
                key={clip.id}
                className="p-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-zinc-50/70"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-zinc-900 truncate">{clip.title}</p>
                  <p className="text-[11px] text-zinc-500 truncate mt-0.5">{clip.script}</p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleTogglePlayClip(clip)}
                    aria-label={playingClipId === clip.id ? `Parar ${clip.title}` : `Escutar ${clip.title}`}
                    title={playingClipId === clip.id ? 'Parar' : 'Escutar'}
                    className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                  >
                    {playingClipId === clip.id ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadClip(clip)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-[11px] font-semibold cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    WAV
                  </button>

                  {hasVideoLoaded && (
                    <button
                      type="button"
                      onClick={() => onInsertClipIntoVideo(clip)}
                      className="px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Inserir no Vídeo
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onDeleteClip(clip.id)}
                    aria-label={`Excluir áudio ${clip.title}`}
                    title="Excluir áudio"
                    className="p-2 rounded-lg text-zinc-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
