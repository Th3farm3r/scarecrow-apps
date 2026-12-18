"""Lists the frames of a finished film where a covering panel appears, moves
or goes, and lays every frame around each moment on one sheet, to look
through before the film is sent: python3 film/panels.py <film.mp4> <folder>"""
import subprocess
import sys

import numpy as np

video, folder = sys.argv[1:3]
W, H = 480, 270
PANEL = np.array([0x3B, 0x40, 0x46])
raw = subprocess.run(
    ["ffmpeg", "-loglevel", "error", "-i", video, "-vf", f"scale={W}:{H}:flags=neighbor",
     "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    capture_output=True, check=True,
).stdout
frames = np.frombuffer(raw, np.uint8).reshape(-1, H, W, 3).astype(int)
moments, last = [], None
for n, frame in enumerate(frames):
    near = np.abs(frame - PANEL).sum(axis=2) < 12
    rows = np.where(near.sum(axis=1) > 40)[0]
    box = (int(rows.min()), int(rows.max())) if len(rows) else None
    if box != last:
        print(f"{n / 30:7.3f} s  frame {n:5d}  panel rows {box}")
        moments.append(n)
        last = box
for index, n in enumerate(moments):
    first, end = max(0, n - 4), min(len(frames) - 1, n + 10)
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", video, "-vf",
         f"select='between(n,{first},{end})',scale=480:-1,pad=iw+4:ih+4:2:2:white,tile=5x3",
         "-frames:v", "1", f"{folder}/moment-{index:02d}-frame-{first}.png"],
        check=True,
    )
