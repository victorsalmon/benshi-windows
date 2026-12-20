"""Offline Qwen3-ASR. Sample positions are block bounds, not word alignments."""
import json
import re
import sys
import wave
from pathlib import Path

import numpy as np
import sherpa_onnx

TOKEN_LIMIT = 512


def unreliable(words, tokens):
    # sherpa omits language and control tokens from result.tokens.
    if tokens >= TOKEN_LIMIT - 8:
        return 'near token limit'
    compact = re.sub(r'[\W_]+', '', words.casefold())
    if re.search(r'(.{1,32})\1{6,}', compact):
        return 'repeated fragment'
    return ''


def decode(audio):
    if len(audio) < 1600 or np.max(np.abs(audio)) <= 0.0001:
        return '', 0
    stream = recognizer.create_stream()
    stream.accept_waveform(16000, audio)
    recognizer.decode_stream(stream)
    words = re.sub(r'^(?:language [^<]+)?<asr_text>', '', stream.result.text.strip(),
                  flags=re.IGNORECASE).strip()
    return words, len(stream.result.tokens)


def valley(lo, hi):
    # Use a 120 ms energy window. Avoid splitting the very last syllable off.
    return min(range(lo, hi, 320),
               key=lambda i: float(np.mean(samples[i-960:i+960] ** 2)))


def hear(start, end, retry=True, depth=0):
    audio = samples[start:end]
    words, tokens = decode(audio)
    problem = unreliable(words, tokens)
    empty = retry and len(audio) >= 6*16000 and not words and np.max(np.abs(audio)) > 0.01
    if problem or empty:
        # Keep retries bounded even when a soundtrack causes persistent loops.
        if depth < 2 and len(audio) >= 2*16000:
            mid = valley(start + len(audio)//3, end - len(audio)//3)
            if problem:
                print(f'Qwen {problem} at {start//16}-{end//16} ms in chunk, splitting', file=sys.stderr)
            return hear(start, mid, False, depth+1) + hear(mid, end, False, depth+1)
        if problem:
            print(f'Qwen {problem} unresolved at {start//16}-{end//16} ms in chunk', file=sys.stderr)
            return [dict(start=start//16, end=end//16, text='', warning=problem)]
    return [dict(start=start//16, end=end//16, text=words)]


if __name__ == '__main__':
    root = Path(sys.argv[1])
    recognizer = sherpa_onnx.OfflineRecognizer.from_qwen3_asr(
        conv_frontend=str(root / 'conv_frontend.onnx'),
        encoder=str(root / 'encoder.int8.onnx'),
        decoder=str(root / 'decoder.int8.onnx'),
        tokenizer=str(root / 'tokenizer'), provider='cpu',
        num_threads=min(8, int(sys.argv[3])), max_total_len=1024, max_new_tokens=TOKEN_LIMIT)
    if sys.argv[2] == '-':
        import io
        with np.load(io.BytesIO(sys.stdin.buffer.read()), allow_pickle=False) as clips:
            result = []
            for key in clips.files:
                samples = clips[key]
                result.append(' '.join(r['text'] for r in hear(0, len(samples))))
        print(json.dumps(result))
        sys.exit(0)
    with wave.open(sys.argv[2], 'rb') as stream:
        assert (stream.getframerate(), stream.getnchannels(), stream.getsampwidth()) == (16000, 1, 2)
        samples = np.frombuffer(stream.readframes(stream.getnframes()), dtype='<i2').astype('float32') / 32768

    blocks = []
    start = 0
    while start < len(samples):
        end = len(samples)
        if end - start > 10*16000:
            end = valley(start + 6*16000, min(start + 9*16000, end - 2*16000))
        blocks.extend(hear(start, end))
        start = end
    print(json.dumps(blocks))
