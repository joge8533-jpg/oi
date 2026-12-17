# Lê a legenda desenhada no vídeo e imprime JSON. Uso: python leitor_cli.py video.mp4 [topo] [base]
import json, sys
from leitor_legenda import read_captions, to_srt

video = sys.argv[1]
auto = len(sys.argv) < 4 or sys.argv[2] == "auto"
band = None if auto else (float(sys.argv[2]), float(sys.argv[3]))  # None = achar a altura sozinho
r = read_captions(video, band=band, language="por")
print("@@JSON" + json.dumps({"segments": r.segments, "needsReview": r.needs_review, "engine": r.engine, "band": band, "srt": to_srt(r.segments)}, ensure_ascii=False))
