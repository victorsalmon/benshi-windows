"""Local CPU-only vocal isolation and window-local two-speaker recovery."""
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

RATE = 16000


def windows(n):
    # Leave context at both ends of each 3.5 second interval.
    for i in range(0, n, 56000):
        yield max(0, i - 12000), min(n, i + 68000)


def isolate(root, audio, cores):
    import sherpa_onnx as s
    stems = s.OfflineSourceSeparationSpleeterModelConfig(
        str(root / 'vocals.onnx'), str(root / 'accompaniment.onnx'))
    engine = s.OfflineSourceSeparation(s.OfflineSourceSeparationConfig(
        s.OfflineSourceSeparationModelConfig(spleeter=stems, num_threads=cores)))
    with wave.open(audio, 'rb') as w:
        if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (44100, 2, 2):
            raise ValueError('Expected 44.1 kHz stereo PCM')
        n = w.getnframes()
        samples = np.zeros(n, np.float32)
        for start in range(0, n, 20 * 44100):
            lo, end = max(0, start - 44100), min(n, start + 20 * 44100)
            w.setpos(lo)
            pcm = w.readframes(min(n, end + 44100) - lo)
            x = np.frombuffer(pcm, '<i2').reshape(-1, 2).T.copy().astype('float32') / 32768
            # Pad short tails to keep a full analysis window.
            pad = max(4096, 88200 - x.shape[1])
            x = np.pad(x, ((0, 0), (0, pad)))
            result = engine.process(44100, x)
            vocal = np.asarray(result.stems[0].data).mean(axis=0)
            samples[start:end] = vocal[start-lo:end-lo]
    out = subprocess.run(['media/bin/ffmpeg.exe', '-v', 'error', '-f', 'f32le',
                          '-ar', '44100', '-ac', '1', '-i', 'pipe:0', '-ar', '16000',
                          '-f', 'f32le', 'pipe:1'], input=samples.tobytes(),
                         stdout=subprocess.PIPE, check=True)
    return np.frombuffer(out.stdout, dtype='<f4')


def rms(x):
    return float(np.sqrt(np.mean(x * x)))


def split_voices(root, cores, samples):
    import onnxruntime as ort
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = cores
    opts.inter_op_num_threads = 1
    engine = ort.InferenceSession(str(root / 'mossformer2_ss_16k.onnx'), opts,
                                  providers=['CPUExecutionProvider'])
    for lo, hi in windows(len(samples)):
        x = samples[lo:hi]
        level = rms(x)
        if level < .001 or len(x) < 8000:
            continue
        # Model requires 2048*k+8 samples. Never time subtitles against padding.
        size = ((len(x) - 8 + 2047) // 2048) * 2048 + 8
        mix = np.pad(x, (0, size-len(x)))[None]
        pair = engine.run(None, {'mix': mix})[0][0, :, :len(x)]
        yield lo, hi, 'vocal', x
        if min(map(rms, pair)) > level * .075:
            for j, voice in enumerate(pair):
                yield lo, hi, 'voice' + str(j+1), voice


if __name__ == '__main__':
    root, audio, threads = Path(sys.argv[1]), sys.argv[2], int(sys.argv[3])
    if sys.argv[4] == 'vocals':
        sys.stdout.buffer.write(isolate(root, audio, threads).tobytes())
    else:
        # Load native speech and separation engines in distinct processes to
        # avoid mixing their versions of onnxruntime.dll on Windows.
        samples = np.frombuffer(subprocess.check_output(
            [sys.executable, '-I', '-B', __file__, *sys.argv[1:4], 'vocals']), '<f4')
        rows = []
        for lo, hi, source, data in split_voices(root, threads, samples):
            clip = data / max(.01, float(np.max(np.abs(data)))) * .85
            rows.append([lo, hi, source, clip])
        import io
        payload = io.BytesIO()
        np.savez(payload, **{str(i): row[3] for i, row in enumerate(rows)})
        result = subprocess.check_output([sys.executable, '-I', '-B', 'second-ear.py',
                                          str(root / 'qwen-asr'), '-', str(threads)],
                                         input=payload.getvalue())
        texts = json.loads(result)
        print(json.dumps([dict(start=lo//16, end=hi//16, source=src, text=text)
                          for (lo, hi, src, _), text in zip(rows, texts, strict=True) if text]))
