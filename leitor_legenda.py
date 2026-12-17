"""Read burned-in (on-screen) captions from a video, fully on-device.

Videos made by editors/generators often carry no usable audio and show the
narration as captions drawn on the picture, typically one word at a time.
Whole-frame OCR fails on them: the busy background, the outline around the
letters and the HUD labels / speech bubbles elsewhere on screen all leak into
the read. This module reads only the caption:

  1. Stream the caption band of the video through ffmpeg (``fps`` samples/s).
  2. Isolate the letters by colour (white / yellow with a dark outline) and
     find their tight bounding box. Frames with no such text are "no caption".
  3. Detect when the word changes (mask overlap), giving one *run* per word.
  4. OCR a few frames per run on a clean black-on-white crop and vote.
  5. Group the words into sentence-like cues with timings → segments / SRT.

OCR engines are optional and local: Tesseract (best accents for Portuguese,
needs the ``tesseract`` binary + language data) or RapidOCR
(``pip install rapidocr-onnxruntime``). Nothing is downloaded or sent anywhere.

    from services.onscreen_captions import read_captions, to_srt
    result = read_captions("video.mp4", language="por")
    open("video.srt", "w", encoding="utf-8").write(to_srt(result.segments))
"""
from __future__ import annotations

import io
import logging
import os
import re
import shutil
import subprocess
import threading
from dataclasses import dataclass, field
from typing import Callable, Optional

import numpy as np
from PIL import Image

logger = logging.getLogger("omnivoice.onscreen_captions")

# (text, confidence 0..1) from one clean crop; ``rgb`` is an HxWx3 uint8 array.
OcrFn = Callable[[np.ndarray], "tuple[str, float]"]

_OPEN_RADIUS = 2   # opening size: strokes thinner than ~2*this+1 px are not letters
_MIN_LETTER_H = 14  # px a letter blob must be tall (a lowercase x-height at 576x1024)
_SAME_WORD_IOU = 0.88  # letters overlap this much → same caption (e vs o are ~0.8)
_MERGE_GAP_S = 0.35  # same word read twice this close = one word shown once
_OCR_HEIGHT = 48  # px the caption crop is scaled to before OCR (measured best)
_OUTLINE_REACH = 6  # px a letter's fill may sit from its dark outline
_REF_WIDTH = 576  # frames wider than this are scaled down: same thresholds for any resolution, faster on weak PCs
DEFAULT_BAND = (0.60, 0.78)  # top/bottom of the caption zone, fraction of height
_SINGLE_LETTER_WORDS = frozenset("aeoàáâéêóôu0123456789")
_SENTENCE_END = re.compile(r"[.!?…]+[\"')\]]*$")


class CaptionReadCancelled(Exception):
    """Raised when the caller's cancel event is set mid-read."""


class NoOcrEngineError(RuntimeError):
    """No local OCR engine (Tesseract / RapidOCR) is available."""


@dataclass
class Word:
    start: float
    end: float
    text: str
    confidence: float


@dataclass
class CaptionResult:
    words: list = field(default_factory=list)
    segments: list = field(default_factory=list)
    engine: str = ""
    sample_fps: float = 0.0
    needs_review: list = field(default_factory=list)  # indexes into segments


# ── Letter isolation ─────────────────────────────────────────────────

def _dilate(m: np.ndarray, k: int) -> np.ndarray:
    """Square dilation by ``k`` px (separable: 2k shifts instead of (2k+1)^2)."""
    if k <= 0:
        return m
    h, w = m.shape
    pad = np.zeros((h, w + 2 * k), dtype=bool)
    pad[:, k:k + w] = m
    horiz = np.zeros_like(m)
    for dx in range(2 * k + 1):
        horiz |= pad[:, dx:dx + w]
    pad = np.zeros((h + 2 * k, w), dtype=bool)
    pad[k:k + h] = horiz
    out = np.zeros_like(m)
    for dy in range(2 * k + 1):
        out |= pad[dy:dy + h]
    return out


def text_fill(rgb: np.ndarray, polarity: str = "light") -> np.ndarray:  # "light" | "vivid" | "dark"
    """Pixels that look like caption letters.

    ``light``: white / yellow / any vivid colour with a dark outline (or on a dark box).
    ``dark``: black-ish letters with a light outline (or on a light box).
    The fill of a thick letter sits several px from its outline, so a fill pixel
    only has to have the contrasting colour within ``_OUTLINE_REACH`` px.
    """
    px = rgb.astype(np.int16)
    r, g, b = px[..., 0], px[..., 1], px[..., 2]
    mx, mn = px.max(axis=2), px.min(axis=2)
    if polarity == "dark":
        light = (mn >= 215) & ((mx - mn) <= 40)
        return (mx <= 60) & _dilate(light, _OUTLINE_REACH)
    white = (mn >= 205) & ((mx - mn) <= 45)
    yellow = (r >= 205) & (g >= 150) & (b <= 120) & ((r - b) >= 90)
    vivid = (mx >= 190) & ((mx - mn) >= 90)  # red, green, cyan, orange, pink...
    dark = mx <= 70
    if polarity == "vivid":
        return (white | yellow | vivid) & _dilate(dark, _OUTLINE_REACH)
    return (white | yellow) & _dilate(dark, _OUTLINE_REACH)


def text_mask(rgb: np.ndarray, fill: "Optional[np.ndarray]" = None) -> np.ndarray:
    """``text_fill`` with hairlines removed (rails, edges, antialiasing halos).

    Letter strokes are thick, those are not, so a morphological opening keeps
    the letters and drops them.
    """
    fill = text_fill(rgb) if fill is None else fill
    return _dilate(~_dilate(~fill, _OPEN_RADIUS), _OPEN_RADIUS)


def _runs(flags: np.ndarray, max_gap: int) -> "list[tuple[int, int]]":
    idx = np.flatnonzero(flags)
    if idx.size == 0:
        return []
    out, start, prev = [], int(idx[0]), int(idx[0])
    for i in idx[1:]:
        i = int(i)
        if i - prev > max_gap + 1:
            out.append((start, prev))
            start = i
        prev = i
    out.append((start, prev))
    return out


def _components(mask: np.ndarray) -> list:
    """4-connected blobs as (y0, y1, x0, x1, ys, xs). Pure numpy/python: the mask is sparse."""
    h, w = mask.shape
    ys, xs = np.nonzero(mask)
    seen = np.zeros(mask.shape, dtype=bool)
    out = []
    for sy, sx in zip(ys.tolist(), xs.tolist()):
        if seen[sy, sx]:
            continue
        seen[sy, sx] = True
        stack, py, px = [(sy, sx)], [], []
        while stack:
            y, x = stack.pop()
            py.append(y)
            px.append(x)
            for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    stack.append((ny, nx))
        out.append((min(py), max(py), min(px), max(px), py, px))
    return out


def _cluster_x(comps, gap):
    clusters, cur, right = [], [], -10**9
    for c in sorted(comps, key=lambda c: c[2]):
        if cur and c[2] - right > gap:
            clusters.append(cur)
            cur = []
        cur.append(c)
        right = max(right, c[3])
    if cur:
        clusters.append(cur)
    return clusters


def _ink(comps) -> int:
    return sum(len(c[4]) for c in comps)


def isolate_caption(mask: np.ndarray, fill: "Optional[np.ndarray]" = None):
    """Keep only the letters of the dominant caption (one line, a phrase or a 2-3 line block).

    Returns ``(clean_mask, (y0, y1, x0, x1, n_lines))`` or ``None``. Words of the
    same line stay together when their gap is about a word space (scaled by the
    letter height, not the screen width); lines stacked right above/below with
    similar letter height are added. Small blobs (dots, accents) are kept only
    inside the caption's box.
    """
    h, w = mask.shape
    if int(mask.sum()) < 30 or mask.mean() > 0.30:  # nothing, or far too much to be text
        return None
    comps = _components(mask)
    letters = [c for c in comps if (c[1] - c[0] + 1) >= _MIN_LETTER_H and len(c[4]) >= 40]
    if not letters:
        return None
    letters.sort(key=lambda c: c[0])
    lines: list = []
    for c in letters:
        for line in lines:
            lo, hi = line["y0"], line["y1"]
            overlap = min(hi, c[1]) - max(lo, c[0]) + 1
            if overlap >= 0.5 * min(hi - lo + 1, c[1] - c[0] + 1):
                line["comps"].append(c)
                line["y0"], line["y1"] = min(lo, c[0]), max(hi, c[1])
                break
        else:
            lines.append({"y0": c[0], "y1": c[1], "comps": [c]})

    def gap_for(ln):
        hs = sorted(c[1] - c[0] + 1 for c in ln["comps"])
        return max(24, int(2.6 * hs[len(hs) // 2]))

    def best_cluster(ln):
        return max(_cluster_x(ln["comps"], gap_for(ln)), key=_ink)

    lines.sort(key=lambda ln: ln["y0"])
    best_i = max(range(len(lines)), key=lambda i: _ink(lines[i]["comps"]))
    keep = list(best_cluster(lines[best_i]))
    H = lines[best_i]["y1"] - lines[best_i]["y0"] + 1
    box = [min(c[0] for c in keep), max(c[1] for c in keep), min(c[2] for c in keep), max(c[3] for c in keep)]
    n_lines = 1
    for step in (-1, 1):  # extend upward, then downward, through adjacent similar lines
        i = best_i + step
        while 0 <= i < len(lines):
            ln = lines[i]
            hl = ln["y1"] - ln["y0"] + 1
            near = (box[0] - ln["y1"]) if step < 0 else (ln["y0"] - box[1])
            if not (0.6 * H <= hl <= 1.6 * H and -0.2 * H <= near <= 1.2 * H) or _ink(ln["comps"]) < 0.25 * _ink(keep):
                break
            cl = [cl for cl in _cluster_x(ln["comps"], gap_for(ln)) if min(c[3] for c in cl) >= box[2] and max(c[2] for c in cl) <= box[3] or any(c[2] <= box[3] and c[3] >= box[2] for c in cl)]
            if not cl:
                break
            add = max(cl, key=_ink)
            keep += add
            box = [min(box[0], min(c[0] for c in add)), max(box[1], max(c[1] for c in add)),
                   min(box[2], min(c[2] for c in add)), max(box[3], max(c[3] for c in add))]
            n_lines += 1
            i += step
            if n_lines >= 3:
                break
    y0, y1, x0, x1 = box
    pad_y, pad_x = int(0.3 * H), 14
    members = list(keep)
    for c in comps:  # dots, commas, accents, hyphens inside the caption's box
        if c in members:
            continue
        cy, cx = (c[0] + c[1]) / 2, (c[2] + c[3]) / 2
        if y0 - pad_y <= cy <= y1 + pad_y and x0 - pad_x <= cx <= x1 + pad_x and len(c[4]) >= 8:
            members.append(c)
    clean = np.zeros_like(mask)
    for c in members:
        clean[c[4], c[5]] = True
    y0, y1 = min(c[0] for c in members), max(c[1] for c in members)
    x0, x1 = min(c[2] for c in members), max(c[3] for c in members)
    if fill is not None:
        # Opening also erased full stops, commas and colons. Take compact little
        # blobs back from the raw fill, but only inside the caption's own box.
        boxm = np.zeros_like(fill)
        boxm[max(0, y0 - pad_y):y1 + pad_y + 1, max(0, x0 - pad_x):x1 + pad_x + 1] = True
        for c in _components(fill & boxm & ~clean):
            ch, cw, area = c[1] - c[0] + 1, c[3] - c[2] + 1, len(c[4])
            low_enough = (c[0] + c[1]) / 2 >= y0 + 0.35 * (y1 - y0 + 1) or n_lines > 1
            if 16 <= area <= 220 and ch <= 22 and cw <= 22 and low_enough and area / float(ch * cw) >= 0.6:
                clean[c[4], c[5]] = True
        y0, y1 = max(0, y0 - 1), min(h - 1, max(y1, int(np.nonzero(clean.any(axis=1))[0].max())))
    height, width = y1 - y0 + 1, x1 - x0 + 1
    if height > 0.9 * h or width < 6 or not 0.06 <= clean.sum() / float(height * width) <= 0.92:
        return None
    return clean, (y0, y1, x0, x1, n_lines)


def clean_crop(rgb: np.ndarray, mask: np.ndarray, bbox) -> np.ndarray:
    """Black letters on a white page, ~``_OCR_HEIGHT`` px per text line — what OCR reads best."""
    y0, y1, x0, x1 = bbox[:4]
    lines = bbox[4] if len(bbox) > 4 else 1
    page = np.where(mask[y0:y1 + 1, x0:x1 + 1], 0, 255).astype(np.uint8)
    img = Image.fromarray(page, mode="L")
    target = _OCR_HEIGHT * lines
    scale = target / float(img.height)
    img = img.resize((max(1, int(img.width * scale)), target), Image.LANCZOS)
    pad = 20
    canvas = Image.new("L", (img.width + 2 * pad, img.height + 2 * pad), 255)
    canvas.paste(img, (pad, pad))
    return np.asarray(canvas.convert("RGB"))


# ── OCR engines (all optional, all local) ────────────────────────────

def _find_tesseract() -> "Optional[str]":
    return os.environ.get("VOICESTUDIO_TESSERACT") or shutil.which("tesseract")


def _tesseract_ocr(binary: str, lang: str) -> OcrFn:
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)

    def run(rgb: np.ndarray) -> "tuple[str, float]":
        buf = io.BytesIO()
        Image.fromarray(rgb).save(buf, format="PNG")
        p = subprocess.run(
            [binary, "stdin", "stdout", "-l", lang, "--psm", ("6" if rgb.shape[0] > _OCR_HEIGHT + 70 else "7"), "--oem", "1", "-c", "tessedit_create_tsv=1"],
            input=buf.getvalue(), capture_output=True, timeout=30, creationflags=flags,
        )
        words, confs = [], []
        for line in p.stdout.decode("utf-8", "replace").splitlines()[1:]:
            cols = line.split("\t")
            if len(cols) >= 12 and cols[0] == "5" and cols[11].strip():
                words.append(cols[11].strip())
                try:
                    confs.append(max(0.0, float(cols[10])) / 100.0)
                except ValueError:
                    pass
        return " ".join(words), (sum(confs) / len(confs) if confs else 0.0)

    return run


def _rapid_ocr() -> "Optional[OcrFn]":
    try:
        from rapidocr_onnxruntime import RapidOCR
    except Exception:  # noqa: BLE001 — optional dependency
        return None
    engine = RapidOCR()

    def run(rgb: np.ndarray) -> "tuple[str, float]":
        result, _ = engine(rgb)
        if not result:
            return "", 0.0
        return (" ".join(r[1] for r in result),
                sum(float(r[2]) for r in result) / len(result))

    return run


def _tesseract_has_lang(binary: str, lang: str) -> bool:
    try:
        out = subprocess.run([binary, "--list-langs"], capture_output=True, timeout=15).stdout
        return lang in out.decode("utf-8", "replace").split()
    except Exception:  # noqa: BLE001
        return False


def resolve_engine(engine: str, language: str) -> "tuple[str, OcrFn]":
    """Pick an OCR engine. ``auto`` prefers Tesseract (accents), then RapidOCR."""
    want = (engine or "auto").lower()
    binary = _find_tesseract()
    if want in ("auto", "tesseract") and binary and _tesseract_has_lang(binary, language):
        return "tesseract", _tesseract_ocr(binary, language)
    if want in ("auto", "rapidocr"):
        fn = _rapid_ocr()
        if fn is not None:
            return "rapidocr", fn
    raise NoOcrEngineError(
        "No local OCR engine found. Install Tesseract with the "
        f"'{language}' language data, or run: pip install rapidocr-onnxruntime"
    )


# ── Text clean-up ────────────────────────────────────────────────────

def normalize_text(raw: str) -> str:
    t = re.sub(r"[^\w\s'’\-.,!?:;…%$&/\"]", "", raw or "", flags=re.UNICODE)
    t = re.sub(r"[_|]", "", t)
    t = re.sub(r"\s+", " ", t).strip(" -.,;:'’\"")  # edge junk, but see below
    return t


def _keep_trailing_punct(raw: str, cleaned: str) -> str:
    """Normalising strips edge punctuation; give sentence-final marks back."""
    m = re.search(r"([.!?…,:;]+)\s*$", (raw or "").strip())
    return cleaned + m.group(1) if (m and cleaned) else cleaned


def _is_noise(text: str) -> bool:
    if not re.search(r"\w", text):
        return True
    letters = re.sub(r"[\W_]", "", text)
    return len(letters) == 1 and letters.lower() not in _SINGLE_LETTER_WORDS


# ── The reader ───────────────────────────────────────────────────────

def _probe_size(video_path: str, ffprobe: str) -> "tuple[int, int]":
    out = subprocess.run(
        [ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=width,height", "-of", "csv=p=0:s=x", video_path],
        capture_output=True, timeout=60,
    ).stdout.decode().strip()
    w, h = out.split("x")[:2]
    return int(w), int(h)


def _probe_duration(video_path: str) -> float:
    try:
        _, ffprobe = _tools()
        out = subprocess.run(
            [ffprobe, "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", video_path], capture_output=True, timeout=60,
        ).stdout.decode().strip()
        return float(out)
    except Exception:  # noqa: BLE001 — progress only
        return 0.0


def _tools() -> "tuple[str, str]":
    try:
        from services.ffmpeg_utils import find_ffmpeg, find_ffprobe
        return find_ffmpeg(), find_ffprobe()
    except Exception:  # noqa: BLE001 — standalone use (tests, CLI)
        ff, fp = shutil.which("ffmpeg"), shutil.which("ffprobe")
        if not ff or not fp:
            raise RuntimeError("ffmpeg/ffprobe not found")
        return ff, fp


def _scaled_size(width: int, band_h: int) -> "tuple[int, int]":
    out_w = min(_REF_WIDTH, width)
    return out_w, max(16, int(round(band_h * out_w / float(width))))


def _iter_band_frames(video_path, band, sample_fps, cancel, start=0.0, duration=None):
    ffmpeg, ffprobe = _tools()
    width, height = _probe_size(video_path, ffprobe)
    top = int(height * band[0])
    band_h = max(16, int(height * band[1]) - top)
    out_w, out_h = _scaled_size(width, band_h)
    seek = ["-ss", str(start)] if start else []
    span = ["-t", str(duration)] if duration else []
    cmd = [ffmpeg, "-v", "error", "-protocol_whitelist", "file,pipe", *seek, "-i", video_path, *span,
           "-an", "-vf", f"fps={sample_fps},crop={width}:{band_h}:0:{top},scale={out_w}:{out_h}",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    size = out_w * out_h * 3
    try:
        while True:
            if cancel is not None and cancel.is_set():
                raise CaptionReadCancelled()
            buf = proc.stdout.read(size)
            if len(buf) < size:
                return
            yield np.frombuffer(buf, np.uint8).reshape(out_h, out_w, 3)
    finally:
        proc.kill()
        proc.wait()


def detect_style_and_band(video_path: str, start: float = 0.0, duration: "Optional[float]" = None, samples: int = 24):
    """Pick the caption style ("light" white/yellow, "vivid" any colour, "dark" black letters)
    and the screen rows where it keeps showing up. Returns ``(style, (top, bottom))``."""
    try:
        ffmpeg, ffprobe = _tools()
        width, height = _probe_size(video_path, ffprobe)
        total = duration or max(0.0, _probe_duration(video_path) - start)
        if total <= 0:
            return "light", DEFAULT_BAND
        out_w, out_h = _scaled_size(width, height)
        cmd = [ffmpeg, "-v", "error", "-protocol_whitelist", "file,pipe", "-ss", str(start), "-i", video_path,
               "-t", str(total), "-an", "-vf", f"fps={samples / total:.5f},scale={out_w}:{out_h}",
               "-frames:v", str(samples), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
        data = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=300,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
        size = out_w * out_h * 3
        frames = [np.frombuffer(data[i:i + size], np.uint8).reshape(out_h, out_w, 3)
                  for i in range(0, len(data) - size + 1, size)]
        if len(frames) < 4:
            return "light", DEFAULT_BAND
        result = {}
        for style in ("light", "dark", "vivid"):
            score = np.zeros(out_h)
            for rgb in frames:
                score += text_mask(rgb, text_fill(rgb, style)).sum(axis=1) >= 6
            score /= len(frames)
            best, best_sum = None, 0.0
            for lo, hi in _runs(score >= 0.25, max(2, int(0.08 * out_h))):
                sm = float(score[lo:hi + 1].sum())
                if (hi - lo + 1) >= _MIN_LETTER_H and sm > best_sum:
                    best, best_sum = (lo, hi), sm
            result[style] = (best_sum, best)
        style = "light"
        base = result["light"][0]
        for cand in ("dark", "vivid"):  # a fancier style must clearly beat the plain one
            if result[cand][0] > 1.3 * max(base, 1.0) and result[cand][0] > result[style][0]:
                style = cand
        best = result[style][1]
        if best is None:
            return style, DEFAULT_BAND
        lo, hi = best
        pad = max(6, int(0.25 * (hi - lo + 1)))
        top, bot = max(0.0, (lo - pad) / out_h), min(1.0, (hi + pad) / out_h)
        if bot - top > 0.40:  # too tall for one caption zone: keep its centre
            mid = (top + bot) / 2
            top, bot = max(0.0, mid - 0.2), min(1.0, mid + 0.2)
        return style, (round(top, 3), round(bot, 3))
    except Exception:  # noqa: BLE001 — detection is a convenience; fall back to the default zone
        logger.exception("style/band detection failed")
        return "light", DEFAULT_BAND


def detect_band(video_path: str, start: float = 0.0, duration: "Optional[float]" = None, samples: int = 24):
    return detect_style_and_band(video_path, start, duration, samples)[1]


def _same_word(a: np.ndarray, b: np.ndarray) -> bool:
    union = int((a | b).sum())
    return union > 0 and int((a & b).sum()) / union >= _SAME_WORD_IOU


def _vote(samples: "list[tuple[str, float]]") -> "tuple[str, float]":
    score: dict = {}
    for text, conf in samples:
        if text:
            key = text.lower()
            best = score.setdefault(key, [0.0, 0, text])
            best[0] += conf
            best[1] += 1
    if not score:
        return "", 0.0
    total, count, text = max(score.values(), key=lambda v: (v[1], v[0]))
    return text, (total / count) * (count / max(1, len(samples)))


def group_words(words: "list[Word]", *, max_gap: float = 0.8, max_words: int = 14) -> list:
    """Words → sentence-like cues: split on end punctuation, long gaps or length."""
    segments, cur = [], []

    def flush():
        if not cur:
            return
        segments.append({
            "start": round(cur[0].start, 3),
            "end": round(cur[-1].end, 3),
            "text": " ".join(w.text for w in cur),
            "confidence": round(sum(w.confidence for w in cur) / len(cur), 3),
            "words": [{"start": round(w.start, 3), "end": round(w.end, 3),
                       "text": w.text, "confidence": round(w.confidence, 3)} for w in cur],
        })
        cur.clear()

    for w in words:
        if cur and w.start - cur[-1].end > max_gap:
            flush()
        cur.append(w)
        if _SENTENCE_END.search(w.text) or len(cur) >= max_words:
            flush()
    flush()
    return segments


def read_captions(
    video_path: str,
    *,
    band: "Optional[tuple[float, float]]" = None,
    sample_fps: float = 15.0,
    engine: str = "auto",
    language: str = "por",
    ocr: Optional[OcrFn] = None,
    min_confidence: float = 0.35,
    progress: "Optional[Callable[[float], None]]" = None,
    cancel: "Optional[threading.Event]" = None,
    start: float = 0.0,
    duration: "Optional[float]" = None,
) -> CaptionResult:
    """Read one-word-at-a-time (or phrase) captions burned into ``video_path``."""
    style, auto_band = detect_style_and_band(video_path, start, duration)
    if band is None:
        band = auto_band
    if not 0.0 <= band[0] < band[1] <= 1.0:
        raise ValueError("band must satisfy 0 <= top < bottom <= 1")
    engine_name = "custom"
    if ocr is None:
        engine_name, ocr = resolve_engine(engine, language)

    words: list = []

    def finalize(run) -> None:
        """OCR a few frames of a finished run, vote, and keep the word."""
        first, last, frames = run
        single = last - first + 1 < 2  # one sampled frame: a transition... or a very short word
        n = len(frames)
        spots = (n // 6, n // 3, n // 2, (2 * n) // 3, -1) if n >= 5 else (n // 4, n // 2, -1)
        picks = {frames[i][0] for i in spots}
        samples = []
        for fidx, rgb, clean, bbox in frames:
            if fidx in picks:
                raw, conf = ocr(clean_crop(rgb, clean, bbox))
                samples.append((_keep_trailing_punct(raw, normalize_text(raw)), conf))
        text, conf = _vote(samples)
        if single and (conf < 0.8 or len(re.sub(r"[\W_]", "", text)) < 2):
            return
        if text and not _is_noise(text) and conf >= min_confidence:
            words.append(Word(start + first / sample_fps, start + (last + 1) / sample_fps, text, conf))

    # One pass: group consecutive frames showing the same letters into a run,
    # and read each run the moment it ends (memory stays small).
    run = None
    prev_mask = None
    total = max(1.0, (duration or max(0.0, _probe_duration(video_path) - start)) * sample_fps)
    for idx, rgb in enumerate(_iter_band_frames(video_path, band, sample_fps, cancel, start, duration)):
        fill = text_fill(rgb, style)
        found = isolate_caption(text_mask(rgb, fill), fill)
        if found is None:
            if run is not None:
                finalize(run)
                run = None
            prev_mask = None
        else:
            clean, bbox = found
            if run is not None and prev_mask is not None and _same_word(prev_mask, clean):
                run[1] = idx
                run[2].append((idx, rgb, clean, bbox))
                if len(run[2]) > 12:  # bound memory on long-held captions
                    run[2] = run[2][::2]
            else:
                if run is not None:
                    finalize(run)
                run = [idx, idx, [(idx, rgb, clean, bbox)]]
            prev_mask = clean
        if progress is not None and idx % 15 == 0:
            progress(min(0.99, idx / total))
    if run is not None:
        finalize(run)

    # Merge neighbouring runs that read the same (an animated word split in two),
    # and let each word hold until the next one starts when the gap is tiny.
    merged: list = []
    for w in words:
        if merged and merged[-1].text.lower() == w.text.lower() and w.start - merged[-1].end <= _MERGE_GAP_S:
            merged[-1].end = w.end
            merged[-1].confidence = max(merged[-1].confidence, w.confidence)
        else:
            merged.append(w)
    for a, b in zip(merged, merged[1:]):
        if 0 < b.start - a.end <= 0.25:
            a.end = b.start

    # Tesseract reads a lone round letter as a capital ("O") — fix it mid-sentence.
    for prev, cur in zip(merged, merged[1:]):
        letters = re.sub(r"[\W_]", "", cur.text)
        if len(letters) == 1 and letters.isupper() and not _SENTENCE_END.search(prev.text):
            cur.text = cur.text.lower()

    segments = group_words(merged)
    if progress is not None:
        progress(1.0)
    return CaptionResult(
        words=merged, segments=segments, engine=engine_name, sample_fps=sample_fps,
        needs_review=[i for i, s in enumerate(segments) if s["confidence"] < 0.7],
    )


def _ts(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def to_srt(segments: list) -> str:
    return "\n".join(
        f"{i}\n{_ts(s['start'])} --> {_ts(s['end'])}\n{s['text']}\n"
        for i, s in enumerate(segments, 1)
    )


if __name__ == "__main__":  # python -m services.onscreen_captions video.mp4 [out.srt]
    import sys
    res = read_captions(sys.argv[1], progress=lambda p: print(f"\r{p:4.0%}", end="", file=sys.stderr))
    print(file=sys.stderr)
    out = to_srt(res.segments)
    if len(sys.argv) > 2:
        with open(sys.argv[2], "w", encoding="utf-8") as fh:
            fh.write(out)
    print(out)
