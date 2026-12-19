"""Offline Qwen3-ASR. Sample positions are block bounds, not word alignments."""
import json
import re
import sys
import wave
from pathlib import Path

import numpy as np
import sherpa_onnx

root = Path(sys.argv[1])
recognizer = sherpa_onnx.OfflineRecognizer.from_qwen3_asr(
    conv_frontend=str(root / 'conv_frontend.onnx'),
    encoder=str(root / 'encoder.int8.onnx'),
    decoder=str(root / 'decoder.int8.onnx'),
    tokenizer=str(root / 'tokenizer'), provider='cpu',
    num_threads=min(8, int(sys.argv[3])), max_total_len=1024, max_new_tokens=256)
with wave.open(sys.argv[2], 'rb') as stream:
    assert (stream.getframerate(), stream.getnchannels(), stream.getsampwidth()) == (16000, 1, 2)
    samples = np.frombuffer(stream.readframes(stream.getnframes()), dtype='<i2').astype('float32') / 32768
def decode(audio):
    if len(audio) < 1600 or np.max(np.abs(audio)) <= 0.0001:
        return ''
    stream = recognizer.create_stream()
    stream.accept_waveform(16000, audio)
    recognizer.decode_stream(stream)
    return re.sub(r'^(?:language [^<]+)?<asr_text>', '', stream.result.text.strip(),
                  flags=re.IGNORECASE).strip()


def valley(lo, hi):
    # Use a 120 ms energy window. Avoid splitting the very last syllable off.
    return min(range(lo, hi, 320),
               key=lambda i: float(np.mean(samples[i-960:i+960] ** 2)))


def hear(start, end, retry=True):
    audio = samples[start:end]
    words = decode(audio)
    if retry and len(audio) >= 6*16000 and not words and np.max(np.abs(audio)) > 0.01:
        mid = valley(start + len(audio)//3, end - len(audio)//3)
        return hear(start, mid, False) + hear(mid, end, False)
    return [dict(start=start//16, end=end//16, text=words)]


blocks = []
start = 0
while start < len(samples):
    end = len(samples)
    if end - start > 10*16000:
        end = valley(start + 6*16000, min(start + 9*16000, end - 2*16000))
    blocks.extend(hear(start, end))
    start = end
print(json.dumps(blocks))
