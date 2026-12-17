import 'dotenv/config';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createRequire } from 'module';
import http from 'http';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { Modality, type LiveServerMessage } from '@google/genai';

const require = createRequire(import.meta.url);
let FFMPEG_BIN = 'ffmpeg';
let FFPROBE_BIN = 'ffprobe';
try {
  const ff = require('@ffmpeg-installer/ffmpeg') as { path?: string };
  if (ff?.path && fs.existsSync(ff.path)) FFMPEG_BIN = ff.path;
} catch {
  // fallback to system ffmpeg
}
try {
  const fp = require('@ffprobe-installer/ffprobe') as { path?: string };
  if (fp?.path && fs.existsSync(fp.path)) FFPROBE_BIN = fp.path;
} catch {
  // fallback to system ffprobe
}

const CPU_COUNT = Math.max(1, os.cpus()?.length || 2);
const DEFAULT_FFMPEG_THREADS = Math.min(2, CPU_COUNT);
const IS_WEAK_CPU = CPU_COUNT <= 4;

const execFileAsync = promisify(execFile);
const TEMP_MEDIA_DIR = path.join(os.tmpdir(), 'voxframe_media');
fs.mkdirSync(TEMP_MEDIA_DIR, { recursive: true });

import {
  analyzeMediaLocal as analyzeMediaForDubbing,
  analyzeSilentVideoLocal as analyzeSilentVideoForDubbing,
  auditAndRepairDubSegmentsLocal as auditAndRepairDubSegments,
  createVoiceCloneLocal as createVoiceCloneProfile,
  designVoiceProfileLocal as designNewVoiceProfile,
  extractGlossaryTermsLocal as extractGlossaryTerms,
  generateAiSoundEffectLocal as generateAiSoundEffect,
  generateMusicRecipeLocal as generateMusicRecipe,
  generateSfxRecipeLocal as generateSfxRecipe,
  generateVisualArtRecipeLocal as generateVisualArtRecipe,
  isolateAndCleanVoiceLocal as isolateAndCleanVoice,
  planVideoSoundEffectsLocal as planVideoSoundEffects,
  refineVoiceProfileLocal as refineVoiceProfile,
  retranslateSegmentsLocal as retranslateSegments,
  runStudioAssistantLocal as runStudioAssistant,
  synthesizeDialogueLocal as synthesizeDialogueSpeech,
  synthesizeDubbedBatchLocal as synthesizeDubbedBatch,
  synthesizeDubbedSpeechLocal as synthesizeDubbedSpeech,
  transformVoiceChangerLocal as transformVoiceChanger,
} from './src/server/localEngine.ts';
import type {
  BaseVoiceName,
  GlossaryEntry,
  TargetLanguageCode,
  TimingFitStrategy,
  VoiceCloneProfile,
  VoiceCreationVibe,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '60mb' }));

const DADOS = process.env.VOX_DATA || '.';
const PY = path.join(DADOS, '.venv', process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python');

let cloneBusy = false;

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    configured: true,
    engine: 'local-open-engine',
    cpuCores: CPU_COUNT,
    recommendedLowCpuMode: IS_WEAK_CPU,
    ffmpegReady: Boolean(FFMPEG_BIN),
  });
});

app.get('/api/capabilities', (_req, res) => {
  const eachKey = process.env.EACHLABS_API_KEY;
  res.json({
    gemini: false,
    localEngine: true,
    liveApi: false,
    eachlabsSfx: Boolean(eachKey && eachKey !== 'MY_EACHLABS_API_KEY' && eachKey.trim().length > 8),
    omniVoice: temOmni(),
    pocketTts: fs.existsSync(path.join(DADOS, '.venv', 'voz-ok')),
    cpuCores: CPU_COUNT,
    recommendedLowCpuMode: IS_WEAK_CPU,
  });
});

// Pronunciation dictionary (pronuncia.json) CRUD
app.get('/api/glossary', async (_req, res) => {
  try {
    const filePath = path.resolve(__dirname, 'pronuncia.json');
    if (!fs.existsSync(filePath)) {
      res.json({ entries: {} });
      return;
    }
    const raw = await fs.promises.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as Record<string, string>;
    res.json({ entries: parsed });
  } catch {
    res.json({ entries: {} });
  }
});

app.put('/api/glossary', async (req, res) => {
  try {
    const { entries } = req.body as { entries?: Record<string, string> };
    const clean: Record<string, string> = {};
    if (entries && typeof entries === 'object') {
      for (const [k, v] of Object.entries(entries)) {
        const key = String(k || '').trim();
        const val = String(v || '').trim();
        if (key && val) clean[key] = val;
      }
    }
    await fs.promises.writeFile(
      path.resolve(__dirname, 'pronuncia.json'),
      JSON.stringify(clean, null, 2) + '\n',
      'utf8',
    );
    res.json({ ok: true, entries: clean });
  } catch (err) {
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/dubbing/extract-glossary', async (req, res) => {
  try {
    const { lines, targetLanguage } = req.body as {
      lines?: string[];
      targetLanguage?: TargetLanguageCode;
    };
    const entries = await extractGlossaryTerms({
      lines: Array.isArray(lines) ? lines : [],
      targetLanguage: targetLanguage || 'pt-BR',
    });
    res.json({ entries });
  } catch (err) {
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// Leitura de legenda desenhada no vídeo (Tesseract no PC, opcional).
app.post('/api/captions/read', async (req, res) => {
  const { videoBase64, bandTop, bandBottom } = req.body ?? {};
  if (!videoBase64) return res.status(400).json({ error: 'Envie o vídeo.' });
  if (cloneBusy) return res.status(429).json({ error: 'Já existe uma geração em andamento.' });
  cloneBusy = true;
  const fsp = await import('node:fs/promises');
  const { spawn } = await import('node:child_process');
  let dir = '';
  try {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'leg-'));
    const arq = path.join(dir, 'video');
    await fsp.writeFile(arq, Buffer.from(videoBase64, 'base64'));
    const tess = 'C:\\Program Files\\Tesseract-OCR\\tesseract.exe';
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (!env.VOICESTUDIO_TESSERACT && fs.existsSync(tess)) env.VOICESTUDIO_TESSERACT = tess;
    if (fs.existsSync(path.join(DADOS, 'tessdata'))) env.TESSDATA_PREFIX = path.join(DADOS, 'tessdata');
    const saida = await new Promise<string>((ok, fail) => {
      let buf = '';
      const p = spawn(
        PY,
        ['leitor_cli.py', arq, ...(bandTop == null || bandBottom == null ? ['auto'] : [String(bandTop), String(bandBottom)])],
        { env, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] },
      );
      p.stdout.on('data', (d) => (buf += d));
      p.on('error', fail);
      p.on('close', (c) => (c === 0 ? ok(buf) : fail(new Error(`leitor saiu com código ${c}`))));
    });
    const i = saida.indexOf('@@JSON');
    if (i < 0) throw new Error('sem resposta do leitor');
    res.json(JSON.parse(saida.slice(i + 6)));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Falha ao ler a legenda localmente.' });
  } finally {
    cloneBusy = false;
    if (dir) await fsp.rm(dir, { recursive: true, force: true });
  }
});

// Dublagem local 100% offline no PC
app.post('/api/local', async (req, res) => {
  const { mode, files = {}, text = '' } = req.body ?? {};
  if (!['dub', 'dialog'].includes(mode) || !files.ref1) return res.status(400).send('Faltam dados.');
  if (cloneBusy) return res.status(429).send('Já existe uma geração em andamento.');
  cloneBusy = true;
  const fsp = await import('node:fs/promises');
  const { spawn } = await import('node:child_process');
  let dir = '';
  try {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'local-'));
    for (const nome of ['video', 'ref1', 'ref2']) {
      if (files[nome]) await fsp.writeFile(path.join(dir, nome), Buffer.from(files[nome], 'base64'));
    }
    await fsp.writeFile(path.join(dir, 'texto.txt'), String(text), 'utf8');
    await new Promise<void>((ok, fail) => {
      const p = spawn(PY, ['local.py', mode, dir], { stdio: 'inherit' });
      p.on('error', fail);
      p.on('close', (c) => (c === 0 ? ok() : fail(new Error(`local.py saiu com código ${c}`))));
    });
    const saida = path.join(dir, mode === 'dub' ? 'saida.mp4' : 'saida.wav');
    res.type(mode === 'dub' ? 'video/mp4' : 'audio/wav').send(await fsp.readFile(saida));
  } catch (e) {
    console.error(e);
    res.status(500).send('Falhou ao processar no motor local.');
  } finally {
    cloneBusy = false;
    if (dir) await fsp.rm(dir, { recursive: true, force: true });
  }
});

app.post('/api/clone-local', async (req, res) => {
  const { audioBase64, text } = req.body ?? {};
  if (!audioBase64 || !String(text ?? '').trim()) return res.status(400).send('Envie o áudio e o texto.');
  if (cloneBusy) return res.status(429).send('Já existe uma geração em andamento.');
  cloneBusy = true;
  const fsp = await import('node:fs/promises');
  let dir = '';
  try {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'clone-'));
    const [raw, ref, txt, out] = ['in', 'ref.wav', 'texto.txt', 'saida.wav'].map((n) => path.join(dir, n));
    await fsp.writeFile(raw, Buffer.from(audioBase64, 'base64'));
    await fsp.writeFile(txt, String(text), 'utf8');
    await execFileAsync(
      FFMPEG_BIN,
      ['-y', '-threads', String(DEFAULT_FFMPEG_THREADS), '-i', raw, '-t', '20', '-ac', '1', '-ar', '24000', ref],
      { timeout: 10 * 60_000, maxBuffer: 16 * 1024 * 1024 },
    );
    await execFileAsync(PY, ['clonar.py', ref, txt, out], {
      timeout: 30 * 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    res.type('audio/wav').send(await fsp.readFile(out));
  } catch (e) {
    console.error(e);
    res.status(500).send('Falha na clonagem local.');
  } finally {
    cloneBusy = false;
    if (dir) await fsp.rm(dir, { recursive: true, force: true });
  }
});

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const statusCode =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: number }).status)
      : 0;

  if (statusCode === 413 || raw.toLowerCase().includes('entity too large')) {
    return {
      status: 413,
      message:
        'O vídeo ou áudio excedeu o limite de envio direto. Tente um trecho menor ou use o modo "Legendas / Sem Som".',
    };
  }
  if (raw.includes('UNAVAILABLE') || raw.includes('503') || raw.includes('ETIMEDOUT')) {
    return {
      status: 503,
      message: 'Serviço temporariamente ocupado. Tente novamente em alguns segundos.',
    };
  }
  return {
    status: 500,
    message: raw || 'Erro interno ao processar solicitação no motor local.',
  };
}

app.post('/api/dubbing/analyze', async (req, res) => {
  try {
    const {
      audioBase64,
      mimeType,
      targetLanguage,
      measuredPitchHz,
      speakerSimilarity,
      previewSheetBase64,
      glossary,
      timingStrategy,
    } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      targetLanguage?: TargetLanguageCode;
      measuredPitchHz?: number;
      speakerSimilarity?: number;
      previewSheetBase64?: string;
      glossary?: GlossaryEntry[];
      timingStrategy?: TimingFitStrategy;
    };

    if (!audioBase64 || !mimeType) {
      res.status(400).json({ error: 'Arquivo de áudio/vídeo ausente para análise.' });
      return;
    }

    const result = await analyzeMediaForDubbing({
      audioBase64,
      mimeType,
      targetLanguage: targetLanguage || 'pt-BR',
      measuredPitchHz,
      speakerSimilarity,
      previewSheetBase64,
      glossary,
      timingStrategy,
    });
    res.json(result);
  } catch (err) {
    console.error('Analyze error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/dubbing/analyze-silent', async (req, res) => {
  try {
    const {
      videoBase64,
      videoMimeType,
      frames,
      sheets,
      durationSec,
      targetLanguage,
      narrationPrompt,
      glossary,
    } = req.body as {
      videoBase64?: string;
      videoMimeType?: string;
      frames?: Array<{ timeSec: number; jpegBase64: string }>;
      sheets?: Array<{
        startSec: number;
        endSec: number;
        timestamps: number[];
        jpegBase64: string;
      }>;
      durationSec?: number;
      targetLanguage?: TargetLanguageCode;
      narrationPrompt?: string;
      glossary?: GlossaryEntry[];
    };

    if (!videoBase64 && !frames?.length && !sheets?.length) {
      res.status(400).json({ error: 'Nenhum vídeo ou quadro foi enviado para análise.' });
      return;
    }

    const result = await analyzeSilentVideoForDubbing({
      videoBase64,
      videoMimeType,
      frames,
      sheets,
      durationSec: Number(durationSec) || 10,
      targetLanguage: targetLanguage || 'pt-BR',
      narrationPrompt,
      glossary,
    });
    res.json(result);
  } catch (err) {
    console.error('Analyze silent video error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/voices/clone', async (req, res) => {
  try {
    const { audioBase64, mimeType, voiceName, measuredPitchHz, durationSec } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      voiceName?: string;
      measuredPitchHz?: number;
      durationSec?: number;
    };

    if (!audioBase64 || !mimeType) {
      res.status(400).json({ error: 'Amostra de voz ausente para clonagem.' });
      return;
    }

    const profile = await createVoiceCloneProfile({
      audioBase64,
      mimeType,
      voiceName: voiceName || 'Minha Voz Clonada',
      measuredPitchHz,
      durationSec,
    });
    res.json(profile);
  } catch (err) {
    console.error('Voice clone error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/voices/design', async (req, res) => {
  try {
    const { voiceName, genderRegister, vibe, description, preferredBaseVoice } = req.body as {
      voiceName?: string;
      genderRegister?: 'feminino' | 'masculino' | 'neutro';
      vibe?: VoiceCreationVibe;
      description?: string;
      preferredBaseVoice?: BaseVoiceName | 'auto';
    };

    const profile = await designNewVoiceProfile({
      voiceName: voiceName || 'Nova Voz Studio',
      genderRegister: genderRegister || 'neutro',
      vibe: vibe || 'viral-dinamico',
      description: description || '',
      preferredBaseVoice: preferredBaseVoice || 'auto',
    });
    res.json(profile);
  } catch (err) {
    console.error('Voice design error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/voices/refine', async (req, res) => {
  try {
    const { currentProfile, issueDescription } = req.body as {
      currentProfile?: VoiceCloneProfile;
      issueDescription?: string;
    };

    if (!currentProfile || !issueDescription?.trim()) {
      res.status(400).json({ error: 'Descreva o que precisa ser corrigido na voz.' });
      return;
    }

    const updated = await refineVoiceProfile({
      currentProfile,
      issueDescription: issueDescription.trim(),
    });
    res.json(updated);
  } catch (err) {
    console.error('Voice refine error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/dubbing/retranslate', async (req, res) => {
  try {
    const { segments, targetLanguage, glossary, timingStrategy } = req.body as {
      segments?: Array<{
        id: string;
        originalText: string;
        startTime: number;
        endTime: number;
        emotionCue: string;
      }>;
      targetLanguage?: TargetLanguageCode;
      glossary?: GlossaryEntry[];
      timingStrategy?: TimingFitStrategy;
    };

    if (!segments?.length) {
      res.status(400).json({ error: 'Nenhum segmento informado para retradução.' });
      return;
    }

    const translated = await retranslateSegments({
      segments,
      targetLanguage: targetLanguage || 'pt-BR',
      glossary,
      timingStrategy,
    });
    res.json({ segments: translated });
  } catch (err) {
    console.error('Retranslate error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/dubbing/audit-repair', async (req, res) => {
  try {
    const { segments, targetLanguage, durationSec, hasEmbeddedSubtitles, glossary, timingStrategy } = req.body as {
      segments?: Array<{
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
      targetLanguage?: TargetLanguageCode;
      durationSec?: number;
      hasEmbeddedSubtitles?: boolean;
      glossary?: GlossaryEntry[];
      timingStrategy?: TimingFitStrategy;
    };

    if (!segments?.length) {
      res.json({ repairs: [], timingRepairsCount: 0, textRepairsCount: 0 });
      return;
    }

    const result = await auditAndRepairDubSegments({
      segments,
      targetLanguage: targetLanguage || 'pt-BR',
      durationSec: Number(durationSec) || 10,
      hasEmbeddedSubtitles,
      glossary,
      timingStrategy,
    });
    res.json(result);
  } catch (err) {
    console.error('Audit-repair error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// Local CPU TTS worker (used when VOZ_MODO=local or quota fallback if installed)
let worker: any = null;
let fila: Promise<unknown> = Promise.resolve();

function aplicarPronunciaLocal(texto: string): string {
  try {
    const dic: Record<string, string> = JSON.parse(fs.readFileSync('pronuncia.json', 'utf8').replace(/^\uFEFF/, ''));
    for (const [de, para] of Object.entries(dic)) {
      const alvo = de.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      texto = texto.replace(new RegExp(`(?<![\\p{L}\\p{N}])${alvo}(?![\\p{L}\\p{N}])`, 'giu'), () => para);
    }
  } catch {}
  return texto;
}

async function falarLocal(text: string, alvo?: number): Promise<string> {
  const { spawn } = await import('node:child_process');
  const fsp = await import('node:fs/promises');
  if (!worker) {
    const proc = spawn(PY, ['voz_worker.py'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
    proc.on('exit', () => {
      if (worker === proc) worker = null;
    });
    proc.on('error', () => {
      if (worker === proc) worker = null;
    });
    proc.stdin?.on('error', () => {});
    worker = proc;
  }
  const atual = worker;
  const out = path.join(os.tmpdir(), `fala-${Date.now()}.wav`);
  await new Promise<void>((ok, fail) => {
    let buf = '';
    const fim = (erro?: string) => {
      atual.stdout.off('data', ler);
      atual.off('exit', morreu);
      atual.off('error', morreu);
      erro ? fail(new Error(erro)) : ok();
    };
    const morreu = () => fim('A voz local encerrou.');
    const ler = (d: Buffer) => {
      buf += d.toString();
      const r = buf.match(/@@(OK|ERRO[^\r\n]*)\r?\n/);
      if (r) fim(r[1] === 'OK' ? undefined : r[1]);
    };
    atual.stdout.on('data', ler);
    atual.on('exit', morreu);
    atual.on('error', morreu);
    atual.stdin.write(JSON.stringify({ text, out, alvo }) + '\n');
  });
  const audio = await fsp.readFile(out);
  await fsp.rm(out, { force: true });
  return audio.toString('base64');
}

async function falarOmni(text: string, alvo?: number): Promise<string> {
  const { spawn } = await import('node:child_process');
  const fsp = await import('node:fs/promises');
  const pasta = path.join(DADOS, 'omni');
  const passos = process.env.OMNI_PASSOS || '8';
  const chave = crypto
    .createHash('sha1')
    .update(`${text}|${passos}|${fs.existsSync(path.join(DADOS, 'voz.wav'))}|${alvo ?? ''}`)
    .digest('hex');
  const cacheArq = path.join(DADOS, 'omni', 'cache', `${chave}.wav`);
  if (fs.existsSync(cacheArq)) return (await fsp.readFile(cacheArq)).toString('base64');
  const out = path.join(os.tmpdir(), `omni-${Date.now()}.wav`);
  const argv = [
    '--model',
    path.join(pasta, 'omnivoice-base-Q4_K_M.gguf'),
    '--codec',
    path.join(pasta, 'omnivoice-tokenizer-Q4_K_M.gguf'),
    '-o',
    out,
    '--lang',
    'pt',
    '--steps',
    passos,
  ];
  const ref = path.join(DADOS, 'voz.wav');
  if (fs.existsSync(ref)) argv.push('--ref-wav', ref);
  await new Promise<void>((ok, fail) => {
    const p = spawn(path.join(pasta, 'omnivoice-tts-windows-x86_64.exe'), argv, {
      cwd: pasta,
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    const t = setTimeout(() => {
      p.kill();
      fail(new Error('OmniVoice demorou demais.'));
    }, 10 * 60_000);
    p.on('error', fail);
    p.on('close', (c) => {
      clearTimeout(t);
      c === 0 ? ok() : fail(new Error(`OmniVoice saiu com código ${c}`));
    });
    p.stdin.on('error', () => {});
    p.stdin.end(text);
  });
  if (alvo && alvo > 0) {
    const { stdout } = await execFileAsync(FFPROBE_BIN, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      out,
    ]);
    const dur = parseFloat(stdout) || 0;
    const fator = Math.min(dur / alvo, 1.3);
    if (fator > 1.02) {
      await execFileAsync(FFMPEG_BIN, [
        '-y',
        '-threads',
        String(DEFAULT_FFMPEG_THREADS),
        '-loglevel',
        'error',
        '-i',
        out,
        '-af',
        `atempo=${fator.toFixed(3)}`,
        out + '.r.wav',
      ]);
      await fsp.rename(out + '.r.wav', out);
    }
  }
  const audio = await fsp.readFile(out);
  await fsp.mkdir(path.dirname(cacheArq), { recursive: true });
  await fsp.writeFile(cacheArq, audio);
  await fsp.rm(out, { force: true });
  return audio.toString('base64');
}

const temOmni = () => fs.existsSync(path.join(DADOS, 'omni', 'ok'));
const falarMelhor = (t: string, alvo?: number) => (temOmni() ? falarOmni(t, alvo) : falarLocal(t, alvo));

app.post('/api/dubbing/synthesize', async (req, res, next) => {
  const fsp = await import('node:fs/promises');
  const { text, targetDurationSec, targetLanguage } = req.body ?? {};
  if (!String(text ?? '').trim()) return res.status(400).json({ error: 'Texto vazio para geração de fala.' });
  if (targetLanguage && !String(targetLanguage).startsWith('pt')) return next();
  const instalada = temOmni() || Boolean(await fsp.stat(path.join(DADOS, '.venv', 'voz-ok')).catch(() => null));
  if (!instalada) return next();

  const tarefa = fila.then(() => falarMelhor(aplicarPronunciaLocal(String(text).trim()), targetDurationSec));
  fila = tarefa.catch(() => {});
  try {
    res.json({ audioBase64: await tarefa, mimeType: 'audio/wav' });
  } catch (e) {
    console.warn('Voz local fallback para síntese neural:', e);
    return next();
  }
});

app.post('/api/dubbing/synthesize', async (req, res) => {
  try {
    const { text, targetLanguage, voiceProfile, emotionCue, direction, targetDurationSec, modelSpeed, glossary } =
      req.body as {
        text?: string;
        targetLanguage?: TargetLanguageCode;
        voiceProfile?: Pick<
          VoiceCloneProfile,
          | 'baseVoice'
          | 'stylePrompt'
          | 'speakingRate'
          | 'stability'
          | 'similarity'
          | 'styleExaggeration'
          | 'speakerBoost'
        > & { pitchAdjustmentSemitones?: number; warmthDb?: number; clarityDb?: number };
        emotionCue?: string;
        direction?: string;
        targetDurationSec?: number;
        modelSpeed?: 'studio' | 'flash';
        glossary?: GlossaryEntry[];
      };

    if (!text?.trim()) {
      res.status(400).json({ error: 'Texto vazio para geração de fala.' });
      return;
    }
    if (text.trim().length > 5500) {
      res.status(400).json({ error: 'O texto excede o limite de 5.500 caracteres por síntese.' });
      return;
    }

    const audio = await synthesizeDubbedSpeech({
      text: text.trim(),
      targetLanguage: targetLanguage || 'pt-BR',
      voiceProfile: voiceProfile || {
        baseVoice: 'Kore',
        stylePrompt:
          'Vibrant, lively, expressive human voice with warm resonance and engaging melodic cadence.',
        speakingRate: 1.0,
        stability: 50,
        similarity: 82,
        styleExaggeration: 35,
        speakerBoost: true,
      },
      emotionCue,
      direction,
      targetDurationSec,
      modelSpeed,
      glossary,
    });
    res.json(audio);
  } catch (err) {
    console.error('Synthesize error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/dubbing/synthesize-batch', async (req, res) => {
  try {
    const { items, targetLanguage, voiceProfile, modelSpeed, glossary } = req.body as {
      items?: Array<{ id: string; text: string; emotionCue?: string; targetDurationSec?: number }>;
      targetLanguage?: TargetLanguageCode;
      voiceProfile?: Pick<
        VoiceCloneProfile,
        | 'baseVoice'
        | 'stylePrompt'
        | 'speakingRate'
        | 'stability'
        | 'similarity'
        | 'styleExaggeration'
        | 'speakerBoost'
      > & { pitchAdjustmentSemitones?: number; warmthDb?: number; clarityDb?: number };
      modelSpeed?: 'studio' | 'flash';
      glossary?: GlossaryEntry[];
    };

    if (!items?.length) {
      res.status(400).json({ error: 'Lista de falas vazia para geração em lote.' });
      return;
    }

    const audio = await synthesizeDubbedBatch({
      items,
      targetLanguage: targetLanguage || 'pt-BR',
      voiceProfile: voiceProfile || {
        baseVoice: 'Kore',
        stylePrompt:
          'Vibrant, lively, expressive human voice with warm resonance and engaging melodic cadence.',
        speakingRate: 1.0,
        stability: 50,
        similarity: 82,
        styleExaggeration: 35,
        speakerBoost: true,
      },
      modelSpeed,
      glossary,
    });
    res.json(audio);
  } catch (err) {
    console.error('Synthesize batch error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/audio/dialogue', async (req, res) => {
  try {
    const { lines, targetLanguage, voiceA, voiceB } = req.body as {
      lines?: Array<{ speaker: 'A' | 'B'; text: string }>;
      targetLanguage?: TargetLanguageCode;
      voiceA?: VoiceCloneProfile;
      voiceB?: VoiceCloneProfile;
    };

    if (!lines?.length || !voiceA || !voiceB) {
      res.status(400).json({ error: 'Informe as falas e as duas vozes do diálogo.' });
      return;
    }

    const result = await synthesizeDialogueSpeech({
      lines,
      targetLanguage: targetLanguage || 'pt-BR',
      voiceA,
      voiceB,
    });
    res.json(result);
  } catch (err) {
    console.error('Dialogue error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/audio/voice-changer', async (req, res) => {
  try {
    const { audioBase64, mimeType, targetVoice, targetLanguage, preserveEmotion } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      targetVoice?: VoiceCloneProfile;
      targetLanguage?: TargetLanguageCode;
      preserveEmotion?: boolean;
    };

    if (!audioBase64 || !mimeType || !targetVoice) {
      res.status(400).json({ error: 'Envie uma gravação de áudio e selecione a voz de destino.' });
      return;
    }

    const result = await transformVoiceChanger({
      audioBase64,
      mimeType,
      targetVoice,
      targetLanguage: targetLanguage || 'pt-BR',
      preserveEmotion: preserveEmotion !== false,
    });
    res.json(result);
  } catch (err) {
    console.error('Voice changer error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/audio/isolate', async (req, res) => {
  try {
    const { audioBase64, mimeType, measuredPitchHz } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      measuredPitchHz?: number;
    };

    if (!audioBase64 || !mimeType) {
      res.status(400).json({ error: 'Envie um áudio ou vídeo para isolar a voz.' });
      return;
    }

    const result = await isolateAndCleanVoice({
      audioBase64,
      mimeType,
      measuredPitchHz,
    });
    res.json(result);
  } catch (err) {
    console.error('Isolate voice error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/audio/sfx-recipe', async (req, res) => {
  try {
    const { prompt, durationSec } = req.body as {
      prompt?: string;
      durationSec?: number;
    };

    if (!prompt?.trim()) {
      res.status(400).json({ error: 'Descreva o efeito sonoro desejado.' });
      return;
    }

    const recipe = await generateSfxRecipe({
      prompt: prompt.trim(),
      durationSec,
    });
    res.json(recipe);
  } catch (err) {
    console.error('SFX recipe error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/audio/sfx-ai', async (req, res) => {
  try {
    const { prompt, durationSec, preferRealistic } = req.body as {
      prompt?: string;
      durationSec?: number;
      preferRealistic?: boolean;
    };

    if (!prompt?.trim()) {
      res.status(400).json({ error: 'Descreva o efeito sonoro desejado.' });
      return;
    }

    const result = await generateAiSoundEffect({
      prompt: prompt.trim(),
      durationSec,
      preferRealistic,
    });
    res.json(result);
  } catch (err) {
    console.error('AI SFX error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/audio/sfx-video-plan', async (req, res) => {
  try {
    const { sheets, durationSec, userPrompt } = req.body as {
      sheets?: Array<{ startSec: number; endSec: number; timestamps: number[]; jpegBase64: string }>;
      durationSec?: number;
      userPrompt?: string;
    };

    const result = await planVideoSoundEffects({
      sheets: Array.isArray(sheets) ? sheets : [],
      durationSec: Number(durationSec) || 10,
      userPrompt: typeof userPrompt === 'string' ? userPrompt : '',
    });
    res.json(result);
  } catch (err) {
    console.error('SFX video plan error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/audio/music-recipe', async (req, res) => {
  try {
    const { prompt, durationSec } = req.body as {
      prompt?: string;
      durationSec?: number;
    };

    if (!prompt?.trim()) {
      res.status(400).json({ error: 'Descreva o estilo de música ou trilha desejada.' });
      return;
    }

    const recipe = await generateMusicRecipe({
      prompt: prompt.trim(),
      durationSec,
    });
    res.json(recipe);
  } catch (err) {
    console.error('Music recipe error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/visuals/compose', async (req, res) => {
  try {
    const { prompt, mode, aspectRatio } = req.body as {
      prompt?: string;
      mode?: 'image' | 'avatar';
      aspectRatio?: '16:9' | '1:1' | '9:16';
    };

    if (!prompt?.trim()) {
      res.status(400).json({ error: 'Descreva a imagem ou avatar que deseja criar.' });
      return;
    }

    const recipe = await generateVisualArtRecipe({
      prompt: prompt.trim(),
      mode: mode === 'avatar' ? 'avatar' : 'image',
      aspectRatio: aspectRatio === '16:9' || aspectRatio === '9:16' ? aspectRatio : '1:1',
    });
    res.json(recipe);
  } catch (err) {
    console.error('Visuals compose error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/assistant/chat', async (req, res) => {
  try {
    const { message, history, attachments, appContext } = req.body as {
      message?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      attachments?: Array<{
        name: string;
        mimeType: string;
        kind: 'video' | 'audio' | 'image' | 'text';
        base64Data?: string;
        textContent?: string;
      }>;
      appContext?: {
        activeTab: string;
        targetLanguage: TargetLanguageCode;
        dubbingMode: 'speech' | 'silent';
        hasVideo: boolean;
        videoDurationSec: number;
        videoFileName?: string;
        customization: Record<string, unknown>;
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
    };

    const safeMessage = message?.trim() || '';
    const validAttachments = Array.isArray(attachments) ? attachments : [];
    if (!safeMessage && validAttachments.length === 0) {
      res.status(400).json({ error: 'Escreva um pedido ou importe um arquivo para o assistente.' });
      return;
    }

    const result = await runStudioAssistant({
      message:
        safeMessage ||
        'Analise o(s) arquivo(s) importado(s), explique o conteúdo e sugira ou execute a melhor ação (dublagem, roteiro, áudio ou clonagem).',
      history: history ?? [],
      attachments: validAttachments,
      appContext: appContext ?? {
        activeTab: 'assistant',
        targetLanguage: 'pt-BR',
        dubbingMode: 'speech',
        hasVideo: false,
        videoDurationSec: 0,
        customization: {},
        voices: [],
        segments: [],
      },
    });
    res.json(result);
  } catch (err) {
    console.error('Assistant error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

const tempTokenFiles = new Map<string, { filePath: string; mimeType: string; ext: string; createdAt: number }>();

function cleanupExpiredTempMedia() {
  const cutoff = Date.now() - 45 * 60 * 1000;
  for (const [token, info] of tempTokenFiles.entries()) {
    if (info.createdAt < cutoff) {
      tempTokenFiles.delete(token);
      fs.promises.unlink(info.filePath).catch(() => {});
    }
  }
  fs.promises
    .readdir(TEMP_MEDIA_DIR)
    .then((entries) => {
      for (const name of entries) {
        const full = path.join(TEMP_MEDIA_DIR, name);
        fs.promises
          .stat(full)
          .then((st) => {
            if (st.mtimeMs < cutoff) {
              fs.promises.unlink(full).catch(() => {});
            }
          })
          .catch(() => {});
      }
    })
    .catch(() => {});
}

cleanupExpiredTempMedia();
setInterval(cleanupExpiredTempMedia, 10 * 60 * 1000).unref();

function sanitizeFileExt(rawExt: string | undefined, fallback = '.mp4'): string {
  const cleaned = (rawExt || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
  if (!cleaned) return fallback;
  return cleaned.startsWith('.') ? cleaned : `.${cleaned}`;
}

function getSafeMediaEntry(token: string | undefined) {
  if (!token || !/^[a-f0-9-]{8,64}$/i.test(token)) return null;
  return tempTokenFiles.get(token) ?? null;
}

async function probeMediaCodecs(filePath: string): Promise<{
  videoCodec: string;
  audioCodec: string;
  hasVideo: boolean;
  hasAudio: boolean;
  durationSec: number;
}> {
  try {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,codec_name:format=duration',
        '-of',
        'json',
        filePath,
      ],
      { maxBuffer: 4 * 1024 * 1024 },
    );
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{ codec_type?: string; codec_name?: string }>;
      format?: { duration?: string };
    };
    const streams = parsed.streams || [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    return {
      videoCodec: (videoStream?.codec_name || '').toLowerCase(),
      audioCodec: (audioStream?.codec_name || '').toLowerCase(),
      hasVideo: Boolean(videoStream),
      hasAudio: Boolean(audioStream),
      durationSec: Number(parsed.format?.duration) || 0,
    };
  } catch {
    return { videoCodec: '', audioCodec: '', hasVideo: true, hasAudio: false, durationSec: 0 };
  }
}

app.post(
  '/api/media/upload-temp',
  express.raw({ type: ['application/octet-stream', 'video/*', 'audio/*'], limit: '500mb' }),
  async (req, res) => {
    try {
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        res.status(400).json({ error: 'Corpo binário vazio ao enviar mídia.' });
        return;
      }
      const rawHeaderName = String(req.headers['x-file-name'] || 'media.mp4');
      let headerName = rawHeaderName;
      try {
        headerName = decodeURIComponent(rawHeaderName);
      } catch {
        headerName = rawHeaderName;
      }
      const headerMime = String(req.headers['x-file-mime'] || 'video/mp4');
      const rawExt = path.extname(headerName) || (headerMime.includes('webm') ? '.webm' : '.mp4');
      const ext = sanitizeFileExt(rawExt, '.mp4');
      const mediaToken = crypto.randomUUID();
      const filePath = path.join(TEMP_MEDIA_DIR, `upload_${mediaToken}${ext}`);
      await fs.promises.writeFile(filePath, buf);
      tempTokenFiles.set(mediaToken, {
        filePath,
        mimeType: headerMime,
        ext,
        createdAt: Date.now(),
      });
      res.json({ mediaToken, sizeBytes: buf.length, ext });
    } catch (err) {
      console.error('Upload temp media error:', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  },
);

app.get('/api/media/temp/:token', async (req, res) => {
  const entry = getSafeMediaEntry(req.params.token);
  if (!entry || !fs.existsSync(entry.filePath)) {
    res.status(404).json({ error: 'Mídia temporária não encontrada ou expirada.' });
    return;
  }

  try {
    const stat = await fs.promises.stat(entry.filePath);
    const total = stat.size;
    const range = req.headers.range;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', entry.mimeType || 'video/mp4');

    if (range) {
      if (total <= 0) {
        res.status(416);
        res.setHeader('Content-Range', 'bytes */0');
        res.end();
        return;
      }
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      if (!match || (!match[1] && !match[2])) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${total}`);
        res.end();
        return;
      }
      let start: number;
      let end: number;
      if (!match[1] && match[2]) {
        const suffixLen = Number(match[2]);
        if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
          res.status(416);
          res.setHeader('Content-Range', `bytes */${total}`);
          res.end();
          return;
        }
        start = Math.max(0, total - suffixLen);
        end = total - 1;
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${total}`);
        res.end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(entry.filePath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(total));
    fs.createReadStream(entry.filePath).pipe(res);
  } catch (err) {
    console.error('Stream temp media error:', err);
    res.status(500).json({ error: 'Erro ao transmitir mídia temporária.' });
  }
});

app.post('/api/media/transcode-preview', async (req, res) => {
  try {
    const { mediaToken, extractAudio, lowCpuMode } = req.body as {
      mediaToken?: string;
      extractAudio?: boolean;
      lowCpuMode?: boolean;
    };
    const entry = getSafeMediaEntry(mediaToken);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Arquivo temporário expirado ou não encontrado.' });
      return;
    }

    const probe = await probeMediaCodecs(entry.filePath);
    const outToken = crypto.randomUUID();
    const outMp4Path = path.join(TEMP_MEDIA_DIR, `preview_${outToken}.mp4`);

    const canCopyVideo =
      probe.videoCodec === 'h264' && (entry.ext === '.mp4' || entry.ext === '.mov');
    const canCopyAudio = probe.hasAudio && probe.audioCodec === 'aac';
    const useFastPreset = Boolean(lowCpuMode || IS_WEAK_CPU);

    const args = [
      '-y',
      '-threads',
      String(DEFAULT_FFMPEG_THREADS),
      '-i',
      entry.filePath,
      '-map',
      '0:v:0',
      ...(probe.hasAudio ? ['-map', '0:a:0'] : []),
      ...(canCopyVideo
        ? ['-c:v', 'copy']
        : ['-c:v', 'libx264', '-preset', useFastPreset ? 'ultrafast' : 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p']),
      ...(probe.hasAudio
        ? canCopyAudio
          ? ['-c:a', 'copy']
          : ['-c:a', 'aac', '-b:a', '160k']
        : []),
      '-movflags',
      '+faststart',
      outMp4Path,
    ];

    await execFileAsync(FFMPEG_BIN, args, { maxBuffer: 16 * 1024 * 1024 });

    tempTokenFiles.set(outToken, {
      filePath: outMp4Path,
      mimeType: 'video/mp4',
      ext: '.mp4',
      createdAt: Date.now(),
    });

    let audioBase64: string | undefined;
    if (extractAudio && probe.hasAudio) {
      const wavPath = path.join(TEMP_MEDIA_DIR, `audio_${outToken}.wav`);
      try {
        await execFileAsync(
          FFMPEG_BIN,
          [
            '-y',
            '-threads',
            String(DEFAULT_FFMPEG_THREADS),
            '-i',
            entry.filePath,
            '-vn',
            '-ac',
            '1',
            '-ar',
            '16000',
            '-f',
            'wav',
            wavPath,
          ],
          { maxBuffer: 16 * 1024 * 1024 },
        );
        const wavBuf = await fs.promises.readFile(wavPath);
        audioBase64 = wavBuf.toString('base64');
      } finally {
        fs.promises.unlink(wavPath).catch(() => {});
      }
    }

    let thumbnailDataUrl: string | undefined;
    const coverPath = path.join(TEMP_MEDIA_DIR, `cover_${outToken}.jpg`);
    try {
      await execFileAsync(
        FFMPEG_BIN,
        [
          '-y',
          '-threads',
          String(DEFAULT_FFMPEG_THREADS),
          '-i',
          outMp4Path,
          '-frames:v',
          '1',
          '-vf',
          "scale='min(560,iw)':-2",
          '-q:v',
          '3',
          coverPath,
        ],
        { maxBuffer: 4 * 1024 * 1024 },
      );
      const jpgBuf = await fs.promises.readFile(coverPath);
      if (jpgBuf.length > 200) {
        thumbnailDataUrl = `data:image/jpeg;base64,${jpgBuf.toString('base64')}`;
      }
    } catch {
      // Optional cover
    } finally {
      fs.promises.unlink(coverPath).catch(() => {});
    }

    res.json({
      previewToken: outToken,
      previewUrl: `/api/media/temp/${outToken}`,
      durationSec: probe.durationSec,
      hasAudio: probe.hasAudio,
      audioBase64,
      thumbnailDataUrl,
    });
  } catch (err) {
    console.error('Transcode preview error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post(
  '/api/media/extract-cover',
  express.raw({ type: ['application/octet-stream', 'video/*'], limit: '500mb' }),
  async (req, res) => {
    const tempToDelete: string[] = [];
    try {
      let inputPath = '';
      if (Buffer.isBuffer(req.body) && req.body.length > 0) {
        const rawHeaderName = String(req.headers['x-file-name'] || 'media.mp4');
        let headerName = rawHeaderName;
        try {
          headerName = decodeURIComponent(rawHeaderName);
        } catch {
          headerName = rawHeaderName;
        }
        const ext = sanitizeFileExt(path.extname(headerName), '.mp4');
        inputPath = path.join(TEMP_MEDIA_DIR, `cov_in_${crypto.randomUUID()}${ext}`);
        tempToDelete.push(inputPath);
        await fs.promises.writeFile(inputPath, req.body);
      } else {
        const token =
          typeof req.body === 'object' && req.body !== null && 'mediaToken' in req.body
            ? String((req.body as { mediaToken?: string }).mediaToken || '')
            : '';
        const entry = getSafeMediaEntry(token);
        if (!entry || !fs.existsSync(entry.filePath)) {
          res.status(400).json({ error: 'Envie o arquivo de vídeo ou token válido para gerar a capa.' });
          return;
        }
        inputPath = entry.filePath;
      }

      const outJpg = path.join(TEMP_MEDIA_DIR, `cov_out_${crypto.randomUUID()}.jpg`);
      tempToDelete.push(outJpg);

      let jpgBase64 = '';
      try {
        await execFileAsync(
          FFMPEG_BIN,
          [
            '-y',
            '-threads',
            String(DEFAULT_FFMPEG_THREADS),
            '-i',
            inputPath,
            '-frames:v',
            '1',
            '-vf',
            "scale='min(560,iw)':-2",
            '-q:v',
            '3',
            outJpg,
          ],
          { maxBuffer: 4 * 1024 * 1024 },
        );
        const jpgBuf = await fs.promises.readFile(outJpg);
        if (jpgBuf.length > 200) {
          jpgBase64 = jpgBuf.toString('base64');
        }
      } catch {
        try {
          await execFileAsync(
            FFMPEG_BIN,
            [
              '-y',
              '-threads',
              String(DEFAULT_FFMPEG_THREADS),
              '-ss',
              '0.04',
              '-i',
              inputPath,
              '-frames:v',
              '1',
              '-vf',
              "scale='min(560,iw)':-2",
              '-q:v',
              '3',
              outJpg,
            ],
            { maxBuffer: 4 * 1024 * 1024 },
          );
          const jpgBuf = await fs.promises.readFile(outJpg);
          if (jpgBuf.length > 200) {
            jpgBase64 = jpgBuf.toString('base64');
          }
        } catch {
          // Handled below
        }
      }

      if (!jpgBase64) {
        res.status(422).json({ error: 'Não foi possível extrair quadro de capa deste vídeo.' });
        return;
      }
      res.json({ thumbnailDataUrl: `data:image/jpeg;base64,${jpgBase64}` });
    } catch (err) {
      console.error('Extract cover error:', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    } finally {
      for (const f of tempToDelete) {
        fs.promises.unlink(f).catch(() => {});
      }
    }
  },
);

async function handleExportRender(req: express.Request, res: express.Response, defaultFormat: 'mp4' | 'mp3' = 'mp4') {
  const createdTempFiles: string[] = [];
  try {
    const {
      mediaToken,
      audioWavBase64,
      audioBase64,
      srtContent,
      burnSubtitles,
      format = defaultFormat,
      lowCpuMode,
    } = req.body as {
      mediaToken?: string;
      audioWavBase64?: string;
      audioBase64?: string;
      srtContent?: string;
      burnSubtitles?: boolean;
      format?: 'mp4' | 'mp3';
      lowCpuMode?: boolean;
    };

    const resolvedWavBase64 = audioWavBase64 || audioBase64;
    if (!resolvedWavBase64) {
      res.status(400).json({ error: 'Faixa de áudio mixada ausente para exportação.' });
      return;
    }

    const wavBuf = Buffer.from(resolvedWavBase64, 'base64');
    if (wavBuf.length < 44) {
      res.status(400).json({ error: 'Faixa de áudio inválida ou vazia.' });
      return;
    }

    const jobId = crypto.randomUUID();
    const audioPath = path.join(TEMP_MEDIA_DIR, `mix_${jobId}.wav`);
    createdTempFiles.push(audioPath);
    await fs.promises.writeFile(audioPath, wavBuf);

    if (format === 'mp3') {
      const outMp3 = path.join(TEMP_MEDIA_DIR, `export_${jobId}.mp3`);
      createdTempFiles.push(outMp3);
      await execFileAsync(
        FFMPEG_BIN,
        [
          '-y',
          '-threads',
          String(DEFAULT_FFMPEG_THREADS),
          '-i',
          audioPath,
          '-c:a',
          'libmp3lame',
          '-b:a',
          '192k',
          outMp3,
        ],
        { maxBuffer: 32 * 1024 * 1024 },
      );

      const stat = await fs.promises.stat(outMp3);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', 'attachment; filename="voxframe_dublagem.mp3"');
      const stream = fs.createReadStream(outMp3);
      const cleanup = () => createdTempFiles.forEach((f) => fs.promises.unlink(f).catch(() => {}));
      stream.on('close', cleanup);
      stream.on('error', cleanup);
      stream.pipe(res);
      return;
    }

    const entry = getSafeMediaEntry(mediaToken);
    if (!entry || !fs.existsSync(entry.filePath)) {
      res.status(404).json({ error: 'Vídeo base temporário não encontrado. Reimporte ou recarregue o vídeo.' });
      return;
    }

    const outPath = path.join(TEMP_MEDIA_DIR, `export_${jobId}.mp4`);
    createdTempFiles.push(outPath);

    const probe = await probeMediaCodecs(entry.filePath);
    const shouldBurn = Boolean(burnSubtitles && srtContent && srtContent.trim().length > 0);
    const preset = lowCpuMode || IS_WEAK_CPU ? 'ultrafast' : 'veryfast';
    const ffArgs: string[] = [
      '-y',
      '-threads',
      String(DEFAULT_FFMPEG_THREADS),
      '-i',
      entry.filePath,
      '-i',
      audioPath,
    ];

    if (shouldBurn) {
      const srtPath = path.join(TEMP_MEDIA_DIR, `subs_${jobId}.srt`);
      createdTempFiles.push(srtPath);
      await fs.promises.writeFile(srtPath, srtContent!, 'utf8');
      const escapedSrt = srtPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
      ffArgs.push(
        '-vf',
        `subtitles='${escapedSrt}':force_style='FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H90000000,BorderStyle=3,Outline=1,MarginV=28'`,
        '-c:v',
        'libx264',
        '-preset',
        preset,
        '-crf',
        lowCpuMode ? '22' : '20',
        '-pix_fmt',
        'yuv420p',
      );
    } else if (probe.videoCodec === 'h264' && (entry.ext === '.mp4' || entry.ext === '.mov')) {
      ffArgs.push('-c:v', 'copy');
    } else {
      ffArgs.push('-c:v', 'libx264', '-preset', preset, '-crf', '21', '-pix_fmt', 'yuv420p');
    }

    ffArgs.push(
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest',
      '-movflags',
      '+faststart',
      outPath,
    );

    await execFileAsync(FFMPEG_BIN, ffArgs, { maxBuffer: 32 * 1024 * 1024 });

    const outStat = await fs.promises.stat(outPath);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', String(outStat.size));
    res.setHeader('Content-Disposition', 'attachment; filename="voxframe_dublado.mp4"');

    const stream = fs.createReadStream(outPath);
    const cleanup = () => createdTempFiles.forEach((f) => fs.promises.unlink(f).catch(() => {}));
    stream.on('close', cleanup);
    stream.on('error', cleanup);
    stream.pipe(res);
  } catch (err) {
    createdTempFiles.forEach((f) => fs.promises.unlink(f).catch(() => {}));
    console.error('Export error:', err);
    const formatted = formatApiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
}

app.post('/api/export/mp4', (req, res) => handleExportRender(req, res, 'mp4'));
app.post('/api/export/render', (req, res) => handleExportRender(req, res, 'mp4'));

function toLiveTranslateLangCode(code: string | null): string {
  const map: Record<string, string> = {
    'pt-BR': 'pt',
    'en-US': 'en',
    'es-ES': 'es',
    'fr-FR': 'fr',
    'de-DE': 'de',
    'it-IT': 'it',
    'ja-JP': 'ja',
    'ko-KR': 'ko',
  };
  if (code && map[code]) return map[code];
  if (code && /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(code)) return code.split('-')[0];
  return 'pt';
}

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath =
      [path.resolve(__dirname, 'dist'), path.resolve(__dirname, '..', 'dist')].find((p) => fs.existsSync(p)) ??
      path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const liveWss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (reqUrl.pathname === '/ws/live') {
        if (process.env.VOX_MODO === 'local') {
          socket.destroy();
          return;
        }
        liveWss.handleUpgrade(request, socket, head, (ws) => {
          liveWss.emit('connection', ws, request);
        });
      } else {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
      }
    } catch {
      socket.destroy();
    }
  });

  liveWss.on('connection', (clientWs) => {
    clientWs.send(
      JSON.stringify({
        error:
          'O modo ao vivo em tempo real está desativado porque este estúdio opera exclusivamente com os motores locais/abertos (sem Gemini). Use a gravação direta no Isolador ou Modificador de Voz.',
      }),
    );
    clientWs.close();
  });

  httpServer.listen(PORT, process.env.VOX_HOST || '0.0.0.0', () => {
    console.log(`Vox Studio server running on http://0.0.0.0:${PORT} (threads=${DEFAULT_FFMPEG_THREADS})`);
  });
}

startServer();
