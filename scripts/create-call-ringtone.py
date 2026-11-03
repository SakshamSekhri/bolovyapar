"""Generate BoloVyapar's original Android call notification sound."""

import math
import struct
import wave
from pathlib import Path


sample_rate = 16000
duration_seconds = 12
output = Path(__file__).resolve().parents[1] / "mobile" / "assets" / "call_ring.wav"
output.parent.mkdir(parents=True, exist_ok=True)

with wave.open(str(output), "wb") as audio:
    audio.setnchannels(1)
    audio.setsampwidth(2)
    audio.setframerate(sample_rate)
    for sample_index in range(sample_rate * duration_seconds):
        time = sample_index / sample_rate
        pulse = time % 3.0
        if pulse >= 2.0:
            level = 0.0
        else:
            edge = min(pulse, 2.0 - pulse, 0.025) / 0.025
            level = 0.8 * edge * (
                math.sin(2 * math.pi * 440 * time)
                + 0.45 * math.sin(2 * math.pi * 554 * time)
            ) / 1.45
        audio.writeframesraw(struct.pack("<h", round(level * 32767)))

print(output)
