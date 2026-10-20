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
frames = [Image.open(source / 'frames' / f'{i}.png').convert('RGBA') for i in range(100)]
assert all(frame.size == (256, 388) for frame in frames)
assert all(frame.getbbox() for frame in frames)
assert frames[0].tobytes() != frames[30].tobytes(), 'Source UV scrolling must be visible'
frames[0].save(dest / 'client-hand-lock.png', optimize=True)
animated = [frames[round(i * 1.25)].resize((192, 291), Image.Resampling.LANCZOS) for i in range(80)]
animated[0].save(dest / 'client-hand-lock.webp', save_all=True, append_images=animated[1:],
    duration=125, loop=0, quality=70, alpha_quality=100, method=5)
data = json.loads((dest / 'native-fx/native-keywords.json').read_text())
report = {**data['handlock_source'], 'canvas': [256, 388], 'native_canvas': [744, 1040],
    'origin': [390, 510], 'pixels_per_native_unit': 320, 'frames': 80, 'animated_canvas': [192, 291], 'duration_ms': 10000,
    'source_sample_start': 1.2, 'projection': 'Original actor transforms and UVs, +Y orthographic hand camera',
    'files': [{'name': file.name, 'bytes': file.stat().st_size,
        'sha256': hashlib.sha256(file.read_bytes()).hexdigest()} for file in
        [dest / 'client-hand-lock.png', dest / 'client-hand-lock.webp']]}
(dest / 'hand-lock-registration.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf8')
print(json.dumps({'frames': len(frames), 'files': report['files']}))
