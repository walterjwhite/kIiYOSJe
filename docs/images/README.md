# Stills

Four frames cut from the demo recording attached to the
[v0.0.3 release](https://github.com/walterjwhite/kIiYOSJe/releases/tag/v0.0.3)
(the same `out/demo.mp4` as `v.0.0.2`, recorded 2026-11-30, git-ignored). The source clips are the
masked captures in `scripts/demo-video/frames/masked/`; the crop removes the
editor chrome, so nothing but the panel is in the picture.

| File              | Source clip     | Frame  | Crop `w:h:x:y`  |
| ----------------- | --------------- | ------ | --------------- |
| `queue.png`       | `02-queue.mp4`  | 18.0 s | 870:470:64:60   |
| `map-approve.png` | `05-reply.mp4`  | 7.0 s  | 1045:610:840:92 |
| `digest.png`      | `06-digest.mp4` | 12.0 s | 1400:410:64:60  |
| `model-trace.png` | `08-trace.mp4`  | 9.0 s  | 1400:620:64:60  |

```bash
ffmpeg -ss 7.0 -i scripts/demo-video/frames/masked/05-reply.mp4 \
  -frames:v 1 -vf "crop=1045:610:840:92" docs/images/map-approve.png
```

The clip names are the ones in the 2026-11-30 cut, not the current
`scripts/demo-video/lib/shots.json`; re-cut the stills if the video is
re-recorded against the current shot list.
