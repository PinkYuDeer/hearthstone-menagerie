"""Encode the offline original chain shader samples; no rendered card is baked."""
from pathlib import Path
import hashlib
import json
import sys
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'outputs/keyword-assets-research/client-effects/python-deps'))
from PIL import Image
source = ROOT / 'outputs/locked-hand-2026-10-20'
dest = ROOT / 'dist/assets/battlegrounds'
bake = json.loads((source / 'bake.json').read_text())
assert bake['fps'] == 24 and bake['durationMs'] == 10000
assert bake['frames'] == bake['fps'] * bake['durationMs'] // 1000
frames = [Image.open(source / 'frames' / f'{i}.png').convert('RGBA') for i in range(bake['frames'])]
assert all(frame.size == (256, 388) for frame in frames)
assert all(frame.getbbox() for frame in frames)
hashes = [hashlib.sha256(frame.tobytes()).digest() for frame in frames]
assert all(a != b for a, b in zip(hashes, hashes[1:])), 'Adjacent source samples must advance UV scrolling'
frames[0].save(dest / 'client-hand-lock.png', optimize=True)
animated = [frame.resize((192, 291), Image.Resampling.LANCZOS) for frame in frames]
# Integer milliseconds must preserve the ten-second source cycle at 24fps.
durations = [round((i + 1) * 1000 / bake['fps']) - round(i * 1000 / bake['fps']) for i in range(len(frames))]
assert sum(durations) == bake['durationMs']
animated[0].save(dest / 'client-hand-lock.webp', save_all=True, append_images=animated[1:],
    duration=durations, loop=0, quality=70, alpha_quality=100, method=5)
with Image.open(dest / 'client-hand-lock.webp') as encoded:
    assert encoded.n_frames == len(frames)
    encoded_durations = []
    for i in range(encoded.n_frames):
        encoded.seek(i)
        encoded.load()
        encoded_durations.append(encoded.info['duration'])
    assert encoded_durations == durations
data = json.loads((dest / 'native-fx/native-keywords.json').read_text())
report = {**data['handlock_source'], 'canvas': [256, 388], 'native_canvas': [744, 1040],
    'origin': [390, 510], 'pixels_per_native_unit': 320, 'frames': len(frames), 'fps': bake['fps'], 'animated_canvas': [192, 291], 'duration_ms': bake['durationMs'],
    'source_sample_start': 1.2, 'projection': 'Original actor transforms and UVs, +Y orthographic hand camera',
    'files': [{'name': file.name, 'bytes': file.stat().st_size,
        'sha256': hashlib.sha256(file.read_bytes()).hexdigest()} for file in
        [dest / 'client-hand-lock.png', dest / 'client-hand-lock.webp']]}
(dest / 'hand-lock-registration.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf8')
print(json.dumps({'frames': len(frames), 'files': report['files']}))
