#!/usr/bin/env python3
"""
Deadlock-free per-chapter ffmpeg compositor for App Review videos.
Composites live Gaussian blur + gradient scrim + fading chapter text plates,
concatenates chapters losslessly with +faststart, and optionally renders a QA grid.
"""
import argparse
import json
import math
import subprocess
import tempfile
from pathlib import Path

PRESETS = {
    "compact": {"overlayH": 196, "blurSigma": 18},
    "standard": {"overlayH": 290, "blurSigma": 21},
    "large": {"overlayH": 390, "blurSigma": 24},
    "xlarge": {"overlayH": 460, "blurSigma": 28},
}


def run(cmd):
    subprocess.run(cmd, check=True)


def probe_duration(path: Path) -> float:
    out = subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", str(path),
    ]).decode().strip()
    return float(out)


def main():
    parser = argparse.ArgumentParser(description="Compose App Review video with fixed top frosted gradient header.")
    parser.add_argument("--plan", required=True, help="Path to plan.json")
    parser.add_argument("--plates", required=True, help="Directory with scrim.png, blur_mask.png, ch_XX.png")
    parser.add_argument("--out", required=True, help="Output MP4 path")
    parser.add_argument("--preset", choices=list(PRESETS.keys()), help="Override preset from plan.json")
    parser.add_argument("--overlay-h", type=int, help="Override top frosted overlay height in px")
    parser.add_argument("--blur-sigma", type=float, help="Override Gaussian blur sigma")
    parser.add_argument("--qa-grid", help="Optional output path for QA representative-frame contact grid")
    args = parser.parse_args()

    plan = json.loads(Path(args.plan).read_text(encoding="utf-8"))
    plates = Path(args.plates)
    out_video = Path(args.out)
    out_video.parent.mkdir(parents=True, exist_ok=True)

    preset_name = args.preset or plan.get("preset", "large")
    preset = PRESETS[preset_name]

    W = int(plan.get("width", 720))
    H = int(plan.get("height", 1564))
    FPS = int(plan.get("fps", 30))
    CRF = str(plan.get("crf", 26))
    MAXRATE = str(plan.get("maxrate", "1200k"))
    BUFSIZE = str(plan.get("bufsize", "2400k"))
    FADE_IN = float(plan.get("fadeIn", 0.25))
    FADE_OUT = float(plan.get("fadeOut", 0.25))

    scale = W / 720.0
    OVERLAY_H = args.overlay_h or int(plan.get("overlayH", round(preset["overlayH"] * scale)))
    BLUR_SIGMA = args.blur_sigma or float(plan.get("blurSigma", preset["blurSigma"] * scale))

    chapters = plan.get("chapters", [])
    if not chapters:
        raise SystemExit("plan.json must contain a non-empty 'chapters' array.")

    with tempfile.TemporaryDirectory(prefix="review_video_") as tmp:
        work = Path(tmp)
        final_chs = []
        qa_frames = []
        total_t = 0.0

        for ch in chapters:
            ch_id = str(ch["id"])
            clips = ch.get("clips", [])
            if not clips:
                raise SystemExit(f"Chapter {ch_id} has no clips.")

            seg_paths = []
            for j, clip in enumerate(clips, 1):
                src = Path(clip["src"])
                start = float(clip["start"])
                end = float(clip["end"])
                dur = round(end - start, 3)
                if dur <= 0:
                    raise SystemExit(f"Chapter {ch_id} clip {j}: end must be greater than start.")
                seg = work / f"ch{ch_id}_seg{j:02d}.mp4"
                vf = f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},fps={FPS},setsar=1"
                run([
                    "ffmpeg", "-y", "-v", "error",
                    "-ss", f"{start:.3f}", "-t", f"{dur:.3f}", "-i", str(src),
                    "-vf", vf,
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
                    "-pix_fmt", "yuv420p", "-an", "-r", str(FPS),
                    "-movflags", "+faststart", str(seg),
                ])
                seg_paths.append(seg)

            if len(seg_paths) == 1:
                ch_raw = seg_paths[0]
            else:
                clist = work / f"ch{ch_id}_list.txt"
                clist.write_text("\n".join(f"file '{p}'" for p in seg_paths) + "\n", encoding="utf-8")
                ch_raw = work / f"ch{ch_id}_raw.mp4"
                run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(clist), "-c", "copy", str(ch_raw)])

            ch_dur = probe_duration(ch_raw)
            ch_out = work / f"ch{ch_id}_final.mp4"
            fade_out_st = max(0.0, ch_dur - FADE_OUT)

            fc = (
                f"[0:v]split=2[base][fortop];"
                f"[fortop]crop={W}:{OVERLAY_H}:0:0,gblur=sigma={BLUR_SIGMA:.1f}:steps=3,format=rgba[topblur];"
                f"[1:v]format=gray,scale={W}:{OVERLAY_H}[bmask];"
                f"[topblur][bmask]alphamerge[topblur_m];"
                f"[base][topblur_m]overlay=0:0[vb];"
                f"[2:v]format=rgba,scale={W}:{OVERLAY_H}[scrim];"
                f"[vb][scrim]overlay=0:0[vs];"
                f"[3:v]format=rgba,loop=loop=-1:size=1:start=0,setpts=N/({FPS}*TB),trim=duration={ch_dur:.3f},"
                f"fade=t=in:st=0:d={FADE_IN:.2f}:alpha=1,"
                f"fade=t=out:st={fade_out_st:.3f}:d={FADE_OUT:.2f}:alpha=1[plate];"
                f"[vs][plate]overlay=0:0:shortest=1[out]"
            )
            run([
                "ffmpeg", "-y", "-v", "error",
                "-i", str(ch_raw),
                "-i", str(plates / "blur_mask.png"),
                "-i", str(plates / "scrim.png"),
                "-i", str(plates / f"ch_{ch_id}.png"),
                "-filter_complex", fc,
                "-map", "[out]",
                "-t", f"{ch_dur:.3f}",
                "-c:v", "libx264", "-profile:v", "high", "-level", "4.0",
                "-preset", "medium", "-crf", CRF,
                "-maxrate", MAXRATE, "-bufsize", BUFSIZE,
                "-pix_fmt", "yuv420p", "-r", str(FPS),
                "-movflags", "+faststart", "-an",
                str(ch_out),
            ])
            out_dur = probe_duration(ch_out)
            print(f"Chapter {ch_id}: {total_t:6.2f}s -> {total_t + out_dur:6.2f}s ({out_dur:.2f}s)")
            total_t += out_dur
            final_chs.append(ch_out)

            if args.qa_grid:
                qa_t = min(max(0.5, out_dur * 0.5), max(0.0, out_dur - 0.1))
                frame = work / f"qa_ch{ch_id}.png"
                run(["ffmpeg", "-y", "-v", "error", "-ss", f"{qa_t:.2f}", "-i", str(ch_out), "-frames:v", "1", str(frame)])
                qa_frames.append(frame)

        final_list = work / "final_concat.txt"
        final_list.write_text("\n".join(f"file '{p}'" for p in final_chs) + "\n", encoding="utf-8")
        run([
            "ffmpeg", "-y", "-v", "error",
            "-f", "concat", "-safe", "0", "-i", str(final_list),
            "-c", "copy", "-movflags", "+faststart",
            str(out_video),
        ])

        if args.qa_grid and qa_frames:
            n = len(qa_frames)
            cols = min(4, n)
            rows = math.ceil(n / cols)
            inputs = []
            for f in qa_frames:
                inputs += ["-i", str(f)]
            layout = []
            for idx in range(n):
                r, c = divmod(idx, cols)
                x = "0" if c == 0 else "+".join(f"w{k}" for k in range(c))
                y = "0" if r == 0 else "+".join(f"h{k * cols}" for k in range(r))
                layout.append(f"{x}_{y}")
            qa_path = Path(args.qa_grid)
            qa_path.parent.mkdir(parents=True, exist_ok=True)
            run([
                "ffmpeg", "-y", "-v", "error", *inputs,
                "-filter_complex", f"xstack=inputs={n}:layout={'|'.join(layout)}:fill=black,scale=1440:-2",
                "-frames:v", "1", str(qa_path),
            ])
            print(f"QA Grid: {qa_path}")

    size_mb = out_video.stat().st_size / (1024 * 1024)
    print(f"DONE: {out_video} ({size_mb:.2f} MB, {probe_duration(out_video):.2f}s, {W}x{H}@{FPS}fps, overlayH={OVERLAY_H}px)")


if __name__ == "__main__":
    main()
