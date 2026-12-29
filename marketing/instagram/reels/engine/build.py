#!/usr/bin/env python3
"""Builds a TierUp story Reel: python3 build.py <story dir> [--stills]

<story dir>/story.json has the narration (phrases per scene, [caption, spoken]) and the scenes. Writes, in that dir:
voiceover.wav, story.js, <slug>.mp4, cover.png and script.md. Needs Kokoro (KOKORO_DIR, with speak.mjs) and an ffmpeg
with libx264 (FFMPEG)."""
import hashlib, json, os, re, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SCRATCH = "/private/tmp/claude-501/-Users-mojdehraznahan-Documents-Repos-TierUp/8750d556-a8fa-4bbb-ae4b-7e94197ad0fe/scratchpad"
KOKORO = os.environ.get("KOKORO_DIR", f"{SCRATCH}/kokoro")
FF = os.environ.get("FFMPEG", f"{SCRATCH}/ffmpeg/node_modules/ffmpeg-static/ffmpeg")
PHRASE_GAP, LINE_GAP, LEAD, TAIL = 0.18, 0.32, 0.3, 2.2

def run(*a, **k): return subprocess.run(list(a), check=True, **k)
def dur(path):
    out = subprocess.run([FF, "-hide_banner", "-i", path], capture_output=True, text=True).stderr
    h, m, s = re.search(r"Duration: (\d+):(\d+):([\d.]+)", out).groups()
    return int(h) * 3600 + int(m) * 60 + float(s)
def silence(path, secs):
    run(FF, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", f"{secs:.3f}", "-c:a", "pcm_s16le", path)

def main():
    story_dir = os.path.abspath(sys.argv[1]); stills = "--stills" in sys.argv
    story = json.load(open(f"{story_dir}/story.json"))
    slug = os.path.basename(story_dir)
    work = f"{SCRATCH}/reels/{slug}"; cache = f"{SCRATCH}/reels/tts-cache"
    os.makedirs(work, exist_ok=True); os.makedirs(cache, exist_ok=True)
    voice, speed = story.get("voice", "af_heart"), story.get("speed", 1.1)

    # 1) Voice every phrase (cached by voice, speed and text, so a wording change re-voices only that line).
    key = lambda spoken: hashlib.sha1(f"{voice}|{speed}|{spoken}".encode()).hexdigest()[:16]
    jobs = []
    for sc in story["scenes"]:
        for cap, spoken in sc["phrases"]:
            out = f"{cache}/{key(spoken)}.wav"
            if not os.path.exists(out): jobs.append({"out": out, "text": spoken, "voice": voice, "speed": speed})
    if jobs:
        json.dump(jobs, open(f"{work}/jobs.json", "w"))
        run("node", "speak.mjs", f"{work}/jobs.json", cwd=KOKORO, stdout=subprocess.DEVNULL)

    # 2) Trim each phrase's silence and lay them out with set pauses; captions get exact times.
    t, parts, n = LEAD, [], 0
    silence(f"{work}/lead.wav", LEAD); parts.append(f"{work}/lead.wav")
    scenes = []
    for si, sc in enumerate(story["scenes"]):
        s = {k: v for k, v in sc.items() if k != "phrases"}
        s["start"], s["phrases"] = round(t, 3), []
        for pi, (cap, spoken) in enumerate(sc["phrases"]):
            n += 1
            clip = f"{work}/p{n:02d}.wav"
            run(FF, "-hide_banner", "-loglevel", "error", "-y", "-i", f"{cache}/{key(spoken)}.wav", "-af",
                "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse",
                "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", clip)
            d = dur(clip)
            s["phrases"].append({"text": cap, "start": round(t, 3), "end": round(t + d, 3)})
            parts.append(clip); t += d
            last = si == len(story["scenes"]) - 1 and pi == len(sc["phrases"]) - 1
            gap = TAIL if last else LINE_GAP if pi == len(sc["phrases"]) - 1 else PHRASE_GAP
            gap = sc.get("gaps", {}).get(str(pi + 1), gap)
            g = f"{work}/gap{n:02d}.wav"; silence(g, gap); parts.append(g); t += gap
        scenes.append(s)
    for i, s in enumerate(scenes):
        s["end"] = scenes[i + 1]["start"] if i + 1 < len(scenes) else round(t, 3)
    total = round(t, 3)
    open(f"{work}/list.txt", "w").write("".join(f"file '{p}'\n" for p in parts))
    run(FF, "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", f"{work}/list.txt", "-c:a", "pcm_s16le", f"{work}/raw.wav")
    # 3) Warmth, presence and gentle compression, then gain + limiter to about -14 LUFS (Instagram).
    run(FF, "-hide_banner", "-loglevel", "error", "-y", "-i", f"{work}/raw.wav", "-af",
        "highpass=f=80,equalizer=f=180:t=q:w=1:g=1.5,equalizer=f=3500:t=q:w=1:g=2,acompressor=threshold=-24dB:ratio=3:attack=5:release=80:makeup=2",
        "-ar", "48000", "-ac", "1", "-c:a", "pcm_f32le", f"{work}/shaped.wav")
    meas = subprocess.run([FF, "-hide_banner", "-i", f"{work}/shaped.wav", "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True).stderr
    gain = round(-14 - float(re.findall(r"I:\s+(-?[\d.]+) LUFS", meas)[-1]), 2)
    run(FF, "-hide_banner", "-loglevel", "error", "-y", "-i", f"{work}/shaped.wav", "-af",
        f"volume={gain}dB,alimiter=limit=0.84:attack=3:release=50:level=disabled", "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", f"{story_dir}/voiceover.wav")

    out = {"title": story["title"], "total": total, "cover": story.get("cover"), "scenes": scenes}
    open(f"{story_dir}/story.js", "w").write("window.STORY = " + json.dumps(out) + ";\n")
    write_script(story_dir, story, scenes, total)
    print(f"{slug}: {total} s, voice {voice} @ {speed}")

    # 4) Frames → MP4 (or a few stills to check).
    frames = f"{work}/frames"; shutil.rmtree(frames, ignore_errors=True); os.makedirs(frames)
    if stills:
        times = ",".join(str(round(s["end"] - 0.3, 2)) for s in scenes)
        run("node", f"{HERE}/render.cjs", story_dir, frames, times)
        imgs = [f"{frames}/still-{i + 1}.png" for i in range(len(scenes))]
        cols = 3 if len(imgs) <= 9 else 4
        while len(imgs) % cols: imgs.append(imgs[-1])
        args = sum([["-i", p] for p in imgs], [])
        rows = len(imgs) // cols
        f = "".join(f"[{r * cols + c}]" for r in range(rows) for c in range(cols))
        hs = ";".join(f"{''.join(f'[{r * cols + c}]' for c in range(cols))}hstack={cols}[r{r}]" for r in range(rows))
        vs = f"{hs};{''.join(f'[r{r}]' for r in range(rows))}vstack={rows},scale=1500:-1"
        run(FF, "-hide_banner", "-loglevel", "error", "-y", *args, "-filter_complex", vs, f"{work}/sheet.png")
        print("sheet", f"{work}/sheet.png")
        return
    run("node", f"{HERE}/render.cjs", story_dir, frames, stdout=subprocess.DEVNULL)
    mp4 = f"{story_dir}/{slug}.mp4"
    run(FF, "-hide_banner", "-loglevel", "error", "-y", "-framerate", "30", "-i", f"{frames}/%05d.png", "-i", f"{story_dir}/voiceover.wav",
        "-c:v", "libx264", "-profile:v", "high", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-r", "30",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-shortest", "-movflags", "+faststart", mp4)
    shutil.rmtree(frames, ignore_errors=True)
    print("wrote", mp4)

def write_script(story_dir, story, scenes, total):
    rows = "\n".join(f"| {i + 1} | {' '.join(p['text'] for p in s['phrases'])} | {s.get('shot', '')} |" for i, s in enumerate(scenes))
    open(f"{story_dir}/script.md", "w").write(
f"""# {story['title']}

**Day {story.get('day', '')}** · about {round(total)} seconds · vertical 1080×1920 · voiceover with captions burned in.
**Narrator:** {story.get('narrator', '')}
**Situation:** {story.get('situation', '')}
**Voice:** Kokoro `{story.get('voice', 'af_heart')}` at {story.get('speed', 1.1)}× (open source, Apache 2.0), leveled to -14 LUFS.

Everyone in it is a made-up demo name.

| # | Voiceover | On screen |
|---|---|---|
{rows}

## Caption

{story.get('caption', '')}

**Music:** pick a trending sound in Instagram and keep it low under the voice.
""")

if __name__ == "__main__":
    main()
