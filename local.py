import gc
import os
import subprocess
import sys

os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("MKL_NUM_THREADS", "2")

import numpy as np
import scipy.io.wavfile

modo, pasta = sys.argv[1:3]
p = lambda n: os.path.join(pasta, n)
ff = lambda *a: subprocess.run(["ffmpeg", "-y", "-threads", "2", "-loglevel", "error", *a], check=True)


def transcrever():
    from faster_whisper import WhisperModel
    ff("-i", p("video"), "-vn", "-ac", "1", "-ar", "16000", p("orig.wav"))
    m = WhisperModel("base", device="cpu", compute_type="int8", cpu_threads=2)
    segs, info = m.transcribe(p("orig.wav"), vad_filter=True)
    return [(s.start, s.end, s.text.strip()) for s in segs], info.language


def traduzir(falas, origem):
    if origem == "pt":
        return falas  # troca de voz: mesmo texto
    import argostranslate.package as pacotes
    import argostranslate.translate as tradutor

    def instalar(de, para):
        if any(x.from_code == de and x.to_code == para for x in pacotes.get_installed_packages()):
            return True
        pacotes.update_package_index()
        for x in pacotes.get_available_packages():
            if x.from_code == de and x.to_code == para:
                pacotes.install_from_path(x.download())
                return True
        return False

    destino = "pb" if instalar("en", "pb") else "pt"
    if destino == "pt" and not instalar("en", "pt"):
        sys.exit("Sem pacote de tradução para português.")
    if origem != "en" and not instalar(origem, "en"):
        sys.exit(f"Sem pacote de tradução para o idioma {origem}.")

    def t(texto):
        if origem != "en":
            texto = tradutor.translate(texto, origem, "en")
        return tradutor.translate(texto, "en", destino)

    return [(a, b, t(x)) for a, b, x in falas]


def carregar_voz():
    from pocket_tts import TTSModel
    try:
        modelo = TTSModel.load_model(language="portuguese", quantize=True)
    except Exception:
        modelo = TTSModel.load_model(language="portuguese")
    vozes = {}
    for n in ("ref1", "ref2"):
        if os.path.exists(p(n)):
            ff("-i", p(n), "-t", "20", "-ac", "1", "-ar", "24000", p(n + ".wav"))
            vozes[n] = modelo.get_state_for_audio_prompt(p(n + ".wav"))
    return modelo, vozes


if modo == "dub":
    falas, idioma = transcrever()
    if not falas:
        sys.exit("Nenhuma fala encontrada.")
    gc.collect()
    falas = traduzir(falas, idioma)
    gc.collect()
    modelo, vozes = carregar_voz()
    sr = modelo.sample_rate
    trilha, cursor = [], 0
    for i, (ini, fim, texto) in enumerate(falas):
        print(f"Fala {i + 1}/{len(falas)}: {texto}", flush=True)
        audio = modelo.generate_audio(vozes["ref1"], texto).numpy()
        vaga = max((falas[i + 1][0] if i + 1 < len(falas) else fim + 1) - ini, 0.5)
        fator = min(len(audio) / sr / vaga, 1.4)
        if fator > 1.02:
            scipy.io.wavfile.write(p("a.wav"), sr, audio)
            ff("-i", p("a.wav"), "-af", f"atempo={fator:.3f}", "-c:a", "pcm_f32le", p("b.wav"))
            audio = scipy.io.wavfile.read(p("b.wav"))[1]
        pausa = max(int(ini * sr) - cursor, 0)
        trilha += [np.zeros(pausa, np.float32), audio.astype(np.float32)]
        cursor += pausa + len(audio)
    scipy.io.wavfile.write(p("voz.wav"), sr, np.concatenate(trilha))
    # Mixagem com ducking automático no fundo original quando presente (cai para trilha direta se vídeo for mudo)
    try:
        ff(
            "-i", p("video"),
            "-i", p("voz.wav"),
            "-filter_complex",
            "[0:a]volume=0.22[bg];[1:a]acompressor=threshold=-16dB:ratio=3,alimiter=limit=-1dB[vox];[bg][vox]sidechaincompress=threshold=0.025:ratio=6:attack=30:release=260[duck];[duck][vox]amix=inputs=2:duration=longest:dropout_transition=2[aout]",
            "-map", "0:v:0",
            "-map", "[aout]",
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-c:a", "aac",
            "-b:a", "192k",
            p("saida.mp4"),
        )
    except Exception:
        ff(
            "-i", p("video"),
            "-i", p("voz.wav"),
            "-map", "0:v:0",
            "-map", "1:a:0",
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-c:a", "aac",
            "-b:a", "192k",
            p("saida.mp4"),
        )
else:
    modelo, vozes = carregar_voz()
    partes = []
    for linha in open(p("texto.txt"), encoding="utf-8"):
        quem, sep, fala = linha.partition(":")
        if not sep or not fala.strip():
            continue
        voz = vozes.get("ref" + quem.strip()) or vozes["ref1"]
        partes += [modelo.generate_audio(voz, fala.strip()).numpy(), np.zeros(modelo.sample_rate // 3, np.float32)]
    if not partes:
        sys.exit("Escreva as falas como 1: texto e 2: texto.")
    scipy.io.wavfile.write(p("saida.wav"), modelo.sample_rate, np.concatenate(partes).astype(np.float32))
