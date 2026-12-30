"""Transcribes episodes that have no transcript yet, newest first, on this machine.

usage: transcribe.py --minutes 100 --max 5
Stops starting new episodes once the time is up. Each transcript is saved as soon
as it is done, so an interrupted run loses at most one episode.
"""
import argparse, json, os, shutil, subprocess, sys, tempfile, time, urllib.request

ap = argparse.ArgumentParser()
ap.add_argument("--minutes", type=float, default=100)
ap.add_argument("--max", type=int, default=999)
ap.add_argument("--model", default=os.environ.get("WHISPER_MODEL", "small.en"))
args = ap.parse_args()

OUT = "data/transcripts"
os.makedirs(OUT, exist_ok=True)
todo = [e for e in json.load(open(".cache/audio.json")) if not os.path.exists(f"{OUT}/{e['id']}.json")]
print(f"{len(todo)} episodes need a transcript")
if not todo:
    sys.exit(0)

# Exact versions known to work together. Newer releases of "av" broke audio
# reading once, so these only change on purpose.
PINNED = ["faster-whisper==1.2.1", "av==16.1.0", "ctranslate2==4.9.5", "onnxruntime==1.32.0", "numpy==2.6.0", "tokenizers==0.23.3"]
if os.environ.get("GITHUB_ACTIONS"):
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", *PINNED], check=True)

from faster_whisper import WhisperModel
model = WhisperModel(args.model, device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4)
started, done, failed, slowest = time.time(), 0, 0, 0.0

for ep in todo[: args.max]:
    left = args.minutes * 60 - (time.time() - started)
    if left < slowest * 1.2 or left <= 0:
        print("Time is up; the rest wait for the next run")
        break
    t0 = time.time()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            mp3 = os.path.join(tmp, "audio.mp3")
            req = urllib.request.Request(ep["audio"], headers={"User-Agent": "BackpackingAndBlisters-Transcriber/1.0 (bot)"})
            with urllib.request.urlopen(req, timeout=120) as r, open(mp3, "wb") as f:
                shutil.copyfileobj(r, f)
            segments, info = model.transcribe(
                mp3, language="en", vad_filter=True, beam_size=1, condition_on_previous_text=False,
                initial_prompt=f"Backpacking & Blisters podcast with hosts Carl, Jesse and Derek. {ep['title']}")
            rows = [[round(s.start, 1), round(s.end, 1), s.text.strip()] for s in segments if s.text.strip()]
        if sum(len(r[2].split()) for r in rows) < 50:
            raise ValueError("almost no speech found")
        path = f"{OUT}/{ep['id']}.json"
        with open(path + ".tmp", "w") as f:
            json.dump({"title": ep["title"], "model": args.model, "segments": rows}, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(path + ".tmp", path)
        done += 1
        slowest = max(slowest, time.time() - t0)
        print(f"{ep['title']}: {info.duration / 60:.0f} min of audio in {(time.time() - t0) / 60:.1f} min", flush=True)
    except Exception as e:
        failed += 1
        print(f"::warning::Skipped {ep['title']}: {e}", flush=True)
        if failed >= 5 and not done:
            sys.exit("Five episodes in a row failed, stopping")
print(f"Finished {done}, failed {failed}, {len(todo) - done} still to do")
