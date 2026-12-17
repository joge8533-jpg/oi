# Fica aberto para não recarregar o modelo a cada fala.
import json
import os
import subprocess
import sys

os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("MKL_NUM_THREADS", "2")

import scipy.io.wavfile
from pocket_tts import TTSModel

dados = os.environ.get("VOX_DATA", ".")
ref = next((os.path.join(dados, f) for f in ("voz.wav", "voz.mp3") if os.path.exists(os.path.join(dados, f))), None)


def preparar(quantizar):
    m = TTSModel.load_model(language="portuguese", quantize=True) if quantizar else TTSModel.load_model(language="portuguese")
    v = m.get_state_for_audio_prompt(ref or "rafael")
    m.generate_audio(v, "oi")  # teste: se o modo rápido não funcionar neste PC, cai no normal
    return m, v


try:
    modelo, voz = preparar(True)
    sys.stderr.write("voz: modo rapido (int8, 2 nucleos)\n")
except Exception as e:
    sys.stderr.write(f"voz: modo normal ({e})\n")
    modelo, voz = preparar(False)

for linha in sys.stdin:
    try:
        p = json.loads(linha)
        saida = p["out"]
        audio = modelo.generate_audio(voz, p["text"]).numpy()
        scipy.io.wavfile.write(saida, modelo.sample_rate, audio)
        alvo = p.get("alvo") or 0
        fator = min(len(audio) / modelo.sample_rate / alvo, 1.3) if alvo > 0 else 1
        af = "acompressor=threshold=-16dB:ratio=3,alimiter=limit=-1dB"
        if fator > 1.02:
            af = f"atempo={fator:.3f},{af}"
        subprocess.run(["ffmpeg", "-y", "-threads", "2", "-loglevel", "error", "-i", saida, "-af", af, saida + ".r.wav"], check=True)
        os.replace(saida + ".r.wav", saida)
        print("@@OK", flush=True)
    except Exception as e:
        print("@@ERRO " + str(e).replace("\n", " "), flush=True)
