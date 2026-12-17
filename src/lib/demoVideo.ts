import { base64ToUint8Array } from './audioEngine';

/**
 * Generates a real playable 9-second English demo video (.webm) with synthesized speech
 * via our server TTS endpoint so the user can test dubbing + voice cloning in 1 click.
 */
export async function generateDemoPresentationVideo(): Promise<File> {
  const res = await fetch('/api/dubbing/synthesize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: 'Welcome to our studio showcase. Today we are demonstrating real-time voice cloning and natural video dubbing across languages.',
      targetLanguage: 'en-US',
      voiceProfile: {
        baseVoice: 'Charon',
        stylePrompt: 'Warm, confident male technology presenter with clear articulation.',
        speakingRate: 1.0,
      },
      emotionCue: 'confident and welcoming',
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Falha ao gerar áudio para o vídeo de demonstração.');
  }

  const { audioBase64 } = (await res.json()) as { audioBase64: string };
  const wavBytes = base64ToUint8Array(audioBase64);
  const wavArrayBuffer = new ArrayBuffer(wavBytes.byteLength);
  new Uint8Array(wavArrayBuffer).set(wavBytes);

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const audioBuffer = await ctx.decodeAudioData(wavArrayBuffer);

  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('Canvas 2D indisponível.');

  const dest = ctx.createMediaStreamDestination();
  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(dest);

  const canvasStream = canvas.captureStream(24);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
    ? 'video/webm;codecs=vp9,opus'
    : 'video/webm';

  const recorder = new MediaRecorder(combinedStream, { mimeType });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const durationMs = Math.ceil((audioBuffer.duration + 0.6) * 1000);
  const startTime = performance.now();
  let rafId = 0;

  const drawFrame = () => {
    const elapsed = (performance.now() - startTime) / 1000;
    const progress = Math.min(1, elapsed / (durationMs / 1000));

    const grad = g.createLinearGradient(0, 0, 960, 540);
    grad.addColorStop(0, '#3F4756');
    grad.addColorStop(1, '#2D3442');
    g.fillStyle = grad;
    g.fillRect(0, 0, 960, 540);

    g.strokeStyle = 'rgba(255,255,255,0.07)';
    g.lineWidth = 1;
    for (let x = 0; x < 960; x += 48) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, 540);
      g.stroke();
    }
    for (let y = 0; y < 540; y += 48) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(960, y);
      g.stroke();
    }

    const cx = 480;
    const cy = 235;
    const pulse = 1 + Math.sin(elapsed * 9) * 0.06 + Math.cos(elapsed * 15) * 0.04;

    g.strokeStyle = 'rgba(124, 58, 237, 0.55)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(cx, cy, 82 * pulse, 0, Math.PI * 2);
    g.stroke();

    g.fillStyle = '#333C4D';
    g.beginPath();
    g.arc(cx, cy, 64, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#3B82F6';
    g.lineWidth = 2.5;
    g.stroke();

    for (let i = -10; i <= 10; i++) {
      const amp = Math.abs(Math.sin(elapsed * 7 + i * 0.55)) * 28 + 6;
      g.fillStyle = i % 2 === 0 ? '#3B82F6' : '#8B5CF6';
      g.fillRect(cx + i * 5 - 1.5, cy - amp / 2, 3, amp);
    }

    g.fillStyle = '#FFFFFF';
    g.font = '600 28px sans-serif';
    g.textAlign = 'center';
    g.fillText('Keynote Demo — Original Audio (EN)', cx, 368);

    g.fillStyle = '#CBD5E1';
    g.font = '400 18px sans-serif';
    const caption =
      progress < 0.45
        ? '"Welcome to our studio showcase."'
        : '"Demonstrating real-time voice cloning and natural dubbing."';
    g.fillText(caption, cx, 408);

    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.fillRect(180, 462, 600, 4);
    g.fillStyle = '#7C3AED';
    g.fillRect(180, 462, 600 * progress, 4);

    rafId = requestAnimationFrame(drawFrame);
  };

  return await new Promise<File>((resolve, reject) => {
    recorder.onstop = async () => {
      cancelAnimationFrame(rafId);
      await ctx.close().catch(() => {});
      const blob = new Blob(chunks, { type: 'video/webm' });
      resolve(new File([blob], 'apresentacao_demo_en.webm', { type: 'video/webm' }));
    };
    recorder.onerror = () => {
      cancelAnimationFrame(rafId);
      reject(new Error('Erro ao gravar vídeo de demonstração.'));
    };

    recorder.start();
    source.start(0);
    drawFrame();

    setTimeout(() => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, durationMs);
  });
}
