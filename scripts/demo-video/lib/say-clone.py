#!/usr/bin/env python3
"""
Speak text in a cloned voice, for pass2-audio.mjs's "command" engine.

    echo "Hello." | OUT=hello.wav SAMPLE=models/my-voice.wav python3 say-clone.py

Reads the text on stdin, writes a WAV to $OUT, and copies the voice in $SAMPLE:
a clean recording of the speaker, 10 to 30 seconds, one voice, no music.

Uses Chatterbox by Resemble AI (MIT), run locally. Nothing is uploaded. The first
run downloads the model weights (a few GB) from Hugging Face. A GPU is much faster;
on a CPU a three-minute script takes a while.

    python3 -m venv ~/.venvs/chatterbox
    ~/.venvs/chatterbox/bin/pip install chatterbox-tts

Then in shots.json:

    "voice": {
      "engine": "command",
      "command": "~/.venvs/chatterbox/bin/python scripts/demo-video/lib/say-clone.py",
      "sample": "models/my-voice.wav"
    }

Only clone a voice whose owner has agreed to it. The video should say the
narration is synthesised (see README, Voice).
"""

import os
import sys


def main() -> int:
    out = os.environ.get("OUT")
    sample = os.environ.get("SAMPLE")
    if not out:
        print("say-clone: set OUT to the WAV file to write", file=sys.stderr)
        return 2
    if not sample or not os.path.isfile(sample):
        print("say-clone: set SAMPLE to a recording of the voice to copy", file=sys.stderr)
        return 2
    text = sys.stdin.read().strip()
    if not text:
        print("say-clone: no text on stdin", file=sys.stderr)
        return 2

    try:
        import torch
        import torchaudio
        from chatterbox.tts import ChatterboxTTS
    except ImportError as err:
        print(f"say-clone: {err}. Install with: pip install chatterbox-tts", file=sys.stderr)
        return 1

    if torch.cuda.is_available():
        device = "cuda"
    elif getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        device = "mps"
    else:
        device = "cpu"

    model = ChatterboxTTS.from_pretrained(device=device)
    # exaggeration 0.5 and cfg_weight 0.5 are the model's defaults: a calm, even read.
    exaggeration = float(os.environ.get("CLONE_EXAGGERATION", "0.5"))
    cfg_weight = float(os.environ.get("CLONE_CFG", "0.5"))
    wav = model.generate(
        text, audio_prompt_path=sample, exaggeration=exaggeration, cfg_weight=cfg_weight
    )
    torchaudio.save(out, wav, model.sr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
