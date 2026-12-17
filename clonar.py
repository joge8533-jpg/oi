import os
import sys

os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("MKL_NUM_THREADS", "2")

import scipy.io.wavfile
from pocket_tts import TTSModel

ref, texto, saida = sys.argv[1:4]
modelo = TTSModel.load_model(language="portuguese", quantize=True)
voz = modelo.get_state_for_audio_prompt(ref)
audio = modelo.generate_audio(voz, open(texto, encoding="utf-8").read())
scipy.io.wavfile.write(saida, modelo.sample_rate, audio.numpy())
