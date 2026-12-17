import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Image as ImageIcon,
  Loader2,
  Play,
  Sparkles,
  Square,
  UserCheck,
  Volume2,
} from 'lucide-react';
import {
  SUPPORTED_LANGUAGES,
  type AppCustomization,
  type TargetLanguageCode,
  type VisualArtRecipe,
  type VoiceCloneProfile,
} from '../types';
import { buildVoiceDspChain, decodeBase64Wav, safeDownloadFilename } from '../lib/audioEngine';

interface VisualAvatarViewProps {
  customization: AppCustomization;
  voices: VoiceCloneProfile[];
  initialMode?: 'image' | 'avatar';
  onModeChange?: (mode: 'image' | 'avatar') => void;
  externalRecipe?: VisualArtRecipe | null;
}

function isHexDark(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
}

function buildSafeSvgDataUrl(recipe: VisualArtRecipe): string {
  const [vw, vh] =
    recipe.aspectRatio === '16:9'
      ? [960, 540]
      : recipe.aspectRatio === '9:16'
        ? [540, 960]
        : [720, 720];

  const sanitizeAttrColor = (val: string | undefined, fallback: string) => {
    const cleaned = (val || '').replace(/["'<>\\]/g, '').trim();
    return /^[#a-zA-Z0-9(),.% -]{2,32}$/.test(cleaned) ? cleaned : fallback;
  };

  const bgStart = sanitizeAttrColor(recipe.bgGradientStart, '#0F172A');
  const bgEnd = sanitizeAttrColor(recipe.bgGradientEnd, '#1E1B4B');
  const accent = sanitizeAttrColor(recipe.accentPrimary, '#6D28D9');

  const sanitizeLayers = (raw: string) =>
    raw
      .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
      .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, '')
      .replace(/\son\w+="[^"]*"/gi, '')
      .replace(/\son\w+='[^']*'/gi, '')
      .replace(/javascript:/gi, '');

  const cleanLayers = sanitizeLayers(recipe.svgLayers || '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${vw}" height="${vh}">
  <defs>
    <linearGradient id="studioBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${bgStart}" />
      <stop offset="100%" stop-color="${bgEnd}" />
    </linearGradient>
    <radialGradient id="studioGlow" cx="50%" cy="40%" r="60%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.35" />
      <stop offset="100%" stop-color="${bgEnd}" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="${vw}" height="${vh}" fill="url(#studioBg)" />
  <rect width="${vw}" height="${vh}" fill="url(#studioGlow)" />
  <g transform="scale(${(vw / 800).toFixed(3)}, ${(vh / (recipe.aspectRatio === '16:9' ? 450 : recipe.aspectRatio === '9:16' ? 800 : 800)).toFixed(3)})">
    ${cleanLayers}
  </g>
</svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const VisualAvatarView: React.FC<VisualAvatarViewProps> = ({
  customization,
  voices,
  initialMode = 'image',
  onModeChange,
  externalRecipe,
}) => {
  const darkSurface = isHexDark(customization.surfaceHex);
  const cardBorderClass = darkSurface ? 'border-zinc-600/50' : 'border-zinc-200/80';
  const subtleBgClass = darkSurface
    ? 'bg-zinc-800/60 border-zinc-600/50'
    : 'bg-zinc-50 border-zinc-200';
  const mutedTextClass = darkSurface ? 'text-zinc-300' : 'text-zinc-500';

  const [mode, setMode] = useState<'image' | 'avatar'>(initialMode);
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const [prompt, setPrompt] = useState(
    'Estúdio de gravação moderno com iluminação azul e violeta e ondas sonoras minimalistas',
  );
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '1:1' | '9:16'>('16:9');
  const [isComposing, setIsComposing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [recipe, setRecipe] = useState<VisualArtRecipe | null>(externalRecipe ?? null);

  useEffect(() => {
    if (externalRecipe) {
      setRecipe(externalRecipe);
      setMode(externalRecipe.mode);
    }
  }, [externalRecipe]);

  // Talking Avatar speech controls
  const [avatarVoiceId, setAvatarVoiceId] = useState<string>(voices[0]?.id ?? '');
  useEffect(() => {
    const validIds = new Set(voices.map((v) => v.id));
    if (voices[0] && (!avatarVoiceId || !validIds.has(avatarVoiceId))) {
      setAvatarVoiceId(voices[0].id);
    }
  }, [voices, avatarVoiceId]);
  const [avatarLang, setAvatarLang] = useState<TargetLanguageCode>('pt-BR');
  const [avatarScript, setAvatarScript] = useState(
    'Olá! Eu sou seu avatar apresentador do estúdio. Posso falar qualquer roteiro com a voz que você escolher.',
  );
  const [isSpeakingAvatar, setIsSpeakingAvatar] = useState(false);
  const [isGeneratingSpeech, setIsGeneratingSpeech] = useState(false);
  const [mouthOpen, setMouthOpen] = useState(0);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      try {
        activeSrcRef.current?.stop();
      } catch {
        // Ignore
      }
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      audioCtxRef.current?.close().catch(() => {});
    };
  }, []);

  const svgDataUrl = useMemo(() => (recipe ? buildSafeSvgDataUrl(recipe) : null), [recipe]);

  const handleCompose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || isComposing) return;
    setErrorMsg(null);
    setIsComposing(true);
    try {
      const res = await fetch('/api/visuals/compose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.trim(), mode, aspectRatio }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao gerar arte visual.');
      setRecipe(data as VisualArtRecipe);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao compor arte.');
    } finally {
      setIsComposing(false);
    }
  };

  const handleDownloadPng = async () => {
    if (!svgDataUrl || !recipe) return;
    setErrorMsg(null);
    try {
      const img = new Image();
      img.src = svgDataUrl;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Falha ao renderizar PNG a partir da arte SVG.'));
      });

      const w = recipe.aspectRatio === '16:9' ? 1280 : recipe.aspectRatio === '9:16' ? 720 : 1024;
      const h = recipe.aspectRatio === '16:9' ? 720 : recipe.aspectRatio === '9:16' ? 1280 : 1024;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Contexto Canvas 2D indisponível.');
      ctx.drawImage(img, 0, 0, w, h);

      canvas.toBlob((blob) => {
        if (!blob) {
          setErrorMsg('Não foi possível gerar o arquivo PNG.');
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = safeDownloadFilename(recipe.title, '.png', 'arte_voxframe');
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, 'image/png');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha ao exportar imagem PNG.');
    }
  };

  const stopAvatarSpeech = () => {
    try {
      activeSrcRef.current?.stop();
    } catch {
      // Ignore
    }
    activeSrcRef.current = null;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    setIsSpeakingAvatar(false);
    setMouthOpen(0);
  };

  const handleSpeakAvatar = async () => {
    if (isSpeakingAvatar) {
      stopAvatarSpeech();
      return;
    }
    if (!avatarScript.trim() || isGeneratingSpeech) return;
    setErrorMsg(null);
    setIsGeneratingSpeech(true);

    try {
      const voice = voices.find((v) => v.id === avatarVoiceId) ?? voices[0];
      const res = await fetch('/api/dubbing/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: avatarScript.trim(),
          targetLanguage: avatarLang,
          voiceProfile: voice
            ? {
                baseVoice: voice.baseVoice,
                stylePrompt: voice.stylePrompt,
                speakingRate: voice.speakingRate,
                stability: voice.stability,
                similarity: voice.similarity,
                styleExaggeration: voice.styleExaggeration,
                speakerBoost: voice.speakerBoost,
              }
            : undefined,
          emotionCue: 'natural, expressive presenter cadence',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao gerar voz do avatar.');

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') await ctx.resume();

      const buf = await decodeBase64Wav(data.audioBase64, ctx);
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      if (voice) {
        const rate = Number.isFinite(Number(voice.speakingRate)) ? Number(voice.speakingRate) : 1.0;
        const pitch = Number.isFinite(Number(voice.pitchAdjustmentSemitones))
          ? Number(voice.pitchAdjustmentSemitones)
          : 0;
        src.playbackRate.value = Math.max(0.75, Math.min(1.35, rate * Math.pow(2, pitch / 12)));
        buildVoiceDspChain(ctx, voice, src, analyser);
      } else {
        src.connect(analyser);
      }
      analyser.connect(ctx.destination);

      setIsSpeakingAvatar(true);
      const tick = () => {
        analyser.getByteTimeDomainData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const v = (dataArray[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / dataArray.length);
        setMouthOpen(Math.min(1, rms * 5.2));
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);

      src.onended = () => {
        stopAvatarSpeech();
      };
      activeSrcRef.current = src;
      src.start(0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao animar avatar.');
    } finally {
      setIsGeneratingSpeech(false);
    }
  };

  const avatarPalette = recipe?.avatarColors ?? {
    skinHex: '#F3C6A5',
    hairHex: '#334155',
    outfitHex: customization.accentBlueHex || '#2563EB',
    glowHex: customization.accentPurpleHex || '#7C3AED',
  };

  return (
    <div className="max-w-[1180px] mx-auto px-4 sm:px-8 py-7 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--studio-ink)]">
            Imagem & Avatar Falante
          </h1>
          <p className={`text-xs mt-0.5 ${mutedTextClass}`}>
            Gere capas e fundos vetoriais em alta resolução ou anime um avatar apresentador sincronizado com sua voz
          </p>
        </div>

        <div className={`inline-flex p-1 rounded-xl border ${subtleBgClass}`}>
          <button
            type="button"
            onClick={() => {
              setMode('image');
              onModeChange?.('image');
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              mode === 'image' ? 'text-white' : mutedTextClass
            }`}
            style={
              mode === 'image' ? { backgroundColor: 'var(--studio-blue, #2563EB)' } : undefined
            }
          >
            <ImageIcon className="w-3.5 h-3.5" />
            Imagem & Capa
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('avatar');
              onModeChange?.('avatar');
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              mode === 'avatar' ? 'text-white' : mutedTextClass
            }`}
            style={
              mode === 'avatar' ? { backgroundColor: 'var(--studio-purple, #7C3AED)' } : undefined
            }
          >
            <UserCheck className="w-3.5 h-3.5" />
            Avatar Falante
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Controls */}
        <div className="lg:col-span-5 min-w-0 space-y-5">
          <form
            onSubmit={handleCompose}
            className={`border rounded-2xl p-5 space-y-4 ${cardBorderClass}`}
            style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
          >
            <h2 className="font-display text-sm font-semibold text-[var(--studio-ink)]">
              {mode === 'avatar' ? 'Estilo e Cenário do Avatar' : 'Composição Visual'}
            </h2>

            <label className="block space-y-1.5">
              <span className={`text-xs font-medium ${mutedTextClass}`}>
                Descreva a arte ou visual desejado
              </span>
              <textarea
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ex: Capa futurista para podcast com luzes neon suaves em azul e roxo..."
                className={`w-full px-3 py-2 rounded-xl border text-xs text-[var(--studio-ink)] resize-none ${subtleBgClass}`}
              />
            </label>

            <div className="flex items-center justify-between gap-3">
              <span className={`text-xs font-medium ${mutedTextClass}`}>Formato</span>
              <div className="flex items-center gap-1.5">
                {(['16:9', '1:1', '9:16'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspectRatio(ratio)}
                    className={`px-2.5 py-1 rounded-md border text-xs font-mono-tabular font-semibold cursor-pointer ${
                      aspectRatio === ratio
                        ? 'text-white border-transparent'
                        : `${subtleBgClass} text-[var(--studio-ink)]`
                    }`}
                    style={
                      aspectRatio === ratio
                        ? { backgroundColor: 'var(--studio-gray, #3F4756)' }
                        : undefined
                    }
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={!prompt.trim() || isComposing}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-white text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: 'var(--studio-blue, #2563EB)' }}
            >
              {isComposing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Compondo Visual...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  {mode === 'avatar' ? 'Personalizar Avatar & Fundo' : 'Gerar Imagem'}
                </>
              )}
            </button>
          </form>

          {mode === 'avatar' && (
            <div
              className={`border rounded-2xl p-5 space-y-4 ${cardBorderClass}`}
              style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
            >
              <div className="flex items-center gap-2">
                <Volume2 className="w-4 h-4" style={{ color: 'var(--studio-purple, #7C3AED)' }} />
                <h2 className="font-display text-sm font-semibold text-[var(--studio-ink)]">
                  Fala Sincronizada do Avatar
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1 block">
                  <span className={`text-[11px] font-medium ${mutedTextClass}`}>Voz</span>
                  <select
                    value={avatarVoiceId}
                    onChange={(e) => setAvatarVoiceId(e.target.value)}
                    className={`w-full px-2.5 py-1.5 rounded-lg border text-xs text-[var(--studio-ink)] truncate cursor-pointer ${subtleBgClass}`}
                  >
                    {voices.map((v) => (
                      <option key={v.id} value={v.id} className="text-zinc-900">
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className={`text-[11px] font-medium ${mutedTextClass}`}>Idioma</span>
                  <select
                    value={avatarLang}
                    onChange={(e) => setAvatarLang(e.target.value as TargetLanguageCode)}
                    className={`w-full px-2.5 py-1.5 rounded-lg border text-xs text-[var(--studio-ink)] cursor-pointer ${subtleBgClass}`}
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code} className="text-zinc-900">
                        {l.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <textarea
                rows={3}
                aria-label="Texto que o avatar vai falar"
                value={avatarScript}
                onChange={(e) => setAvatarScript(e.target.value)}
                placeholder="Digite o que o avatar vai falar..."
                className={`w-full px-3 py-2 rounded-xl border text-xs text-[var(--studio-ink)] resize-none ${subtleBgClass}`}
              />

              <button
                type="button"
                onClick={handleSpeakAvatar}
                disabled={!avatarScript.trim() || isGeneratingSpeech}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-white text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: 'var(--studio-purple, #7C3AED)' }}
              >
                {isGeneratingSpeech ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Sintetizando fala...
                  </>
                ) : isSpeakingAvatar ? (
                  <>
                    <Square className="w-4 h-4 fill-current" />
                    Parar Apresentação
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    Fazer Avatar Falar
                  </>
                )}
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Right Stage Preview */}
        <section
          className={`lg:col-span-7 min-w-0 border rounded-2xl p-5 space-y-4 ${cardBorderClass}`}
          style={{ backgroundColor: 'var(--studio-surface, #FFFFFF)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-[var(--studio-ink)]">
                {recipe ? recipe.title : mode === 'avatar' ? 'Palco do Avatar' : 'Prévia da Imagem'}
              </h2>
              {recipe && (
                <p className={`text-xs ${mutedTextClass}`}>
                  {recipe.moodLabel} · {recipe.aspectRatio}
                </p>
              )}
            </div>

            {svgDataUrl && (
              <button
                type="button"
                onClick={handleDownloadPng}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-white text-xs font-semibold cursor-pointer"
                style={{ backgroundColor: 'var(--studio-gray, #3F4756)' }}
              >
                <Download className="w-3.5 h-3.5" />
                Baixar PNG
              </button>
            )}
          </div>

          <div
            className="relative rounded-xl overflow-hidden flex items-center justify-center min-h-[340px]"
            style={{
              background: recipe
                ? `linear-gradient(135deg, ${recipe.bgGradientStart}, ${recipe.bgGradientEnd})`
                : `linear-gradient(135deg, var(--studio-gray, #3F4756), #2D3545)`,
            }}
          >
            {svgDataUrl && (
              <img
                src={svgDataUrl}
                alt={recipe?.title || 'Arte gerada no estúdio'}
                className={`w-full max-h-[460px] object-contain ${
                  mode === 'avatar' ? 'opacity-85' : ''
                }`}
              />
            )}

            {mode === 'avatar' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                {/* Interactive Lip-Synced Portrait SVG */}
                <svg
                  viewBox="0 0 240 260"
                  className="w-52 h-56 drop-shadow-lg"
                  aria-label="Avatar Apresentador"
                >
                  <circle
                    cx="120"
                    cy="125"
                    r={96 + mouthOpen * 12}
                    fill="none"
                    stroke={avatarPalette.glowHex}
                    strokeWidth="3"
                    strokeOpacity={0.35 + mouthOpen * 0.5}
                  />
                  {/* Shoulders / Outfit */}
                  <path
                    d="M44 250 C44 198, 196 198, 196 250 Z"
                    fill={avatarPalette.outfitHex}
                  />
                  {/* Neck */}
                  <rect x="103" y="166" width="34" height="36" rx="12" fill={avatarPalette.skinHex} />
                  {/* Back Hair */}
                  <circle cx="120" cy="108" r="56" fill={avatarPalette.hairHex} />
                  {/* Face */}
                  <ellipse cx="120" cy="116" rx="46" ry="54" fill={avatarPalette.skinHex} />
                  {/* Hair Top */}
                  <path
                    d="M72 104 C74 58, 166 58, 168 104 C150 84, 92 84, 72 104 Z"
                    fill={avatarPalette.hairHex}
                  />
                  {/* Eyes */}
                  <circle cx="101" cy="110" r="5" fill="#1E293B" />
                  <circle cx="139" cy="110" r="5" fill="#1E293B" />
                  <circle cx="102.5" cy="108.5" r="1.5" fill="#FFFFFF" />
                  <circle cx="140.5" cy="108.5" r="1.5" fill="#FFFFFF" />
                  {/* Eyebrows */}
                  <path
                    d={`M90 ${97 - mouthOpen * 3} Q101 ${93 - mouthOpen * 3} 111 ${97 - mouthOpen * 3}`}
                    stroke={avatarPalette.hairHex}
                    strokeWidth="3"
                    fill="none"
                    strokeLinecap="round"
                  />
                  <path
                    d={`M129 ${97 - mouthOpen * 3} Q139 ${93 - mouthOpen * 3} 150 ${97 - mouthOpen * 3}`}
                    stroke={avatarPalette.hairHex}
                    strokeWidth="3"
                    fill="none"
                    strokeLinecap="round"
                  />
                  {/* Nose */}
                  <path
                    d="M120 113 L117 128 L124 130"
                    stroke="#C88D6B"
                    strokeWidth="2.5"
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {/* Live Animated Mouth */}
                  <ellipse
                    cx="120"
                    cy="144"
                    rx={12 + mouthOpen * 4}
                    ry={3 + mouthOpen * 11}
                    fill="#3F1D2B"
                  />
                  {mouthOpen > 0.2 && (
                    <rect
                      x="111"
                      y="140"
                      width="18"
                      height="3"
                      rx="1.5"
                      fill="#FFFFFF"
                      opacity="0.85"
                    />
                  )}
                </svg>
              </div>
            )}

            {!svgDataUrl && mode === 'image' && (
              <div className="text-center p-8 space-y-2 text-zinc-200">
                <ImageIcon className="w-9 h-9 mx-auto text-zinc-300" />
                <p className="font-display text-sm font-semibold">
                  Descreva uma arte ao lado para visualizar
                </p>
                <p className="text-xs text-zinc-300/80 max-w-sm">
                  Crie capas, miniaturas ou cenários limpos em alta definição prontos para baixar em PNG.
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
