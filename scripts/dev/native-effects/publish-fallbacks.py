"""Encode matching static/animated fallbacks from the real WebGL render output."""
from pathlib import Path
import base64, hashlib, io, json, sys
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'companion'))
from repository_paths import repository_path

source = Path(sys.argv[1]) if len(sys.argv) > 1 else repository_path('buildRoot') / 'native-effects/fallback-frames.json'
data = json.loads(source.read_text(encoding='utf-8-sig'))
destination = repository_path('webRoot') / 'assets/battlegrounds'
report = {}
for name in dict.fromkeys(row['name'] for row in data['frames']):
    rows = [row for row in data['frames'] if row['name'] == name]
    frames = [Image.open(io.BytesIO(base64.b64decode(row['image']))).convert('RGBA') for row in rows]
    assert all(frame.size == (250, 275) for frame in frames)
    assert all(frame.getchannel('A').getextrema()[0] == 0 for frame in frames)
    assert len({frame.tobytes() for frame in frames}) > 1, name
    still = 11 if 'windfury' in name else 0
    frames[still].save(destination / (name + '.png'), optimize=True)
    target = destination / (name + '.webp')
    frames[0].save(target, save_all=True, append_images=frames[1:], duration=100, loop=0, quality=78, alpha_quality=100, method=4)
    decoded = Image.open(target)
    duration = 0
    for index in range(decoded.n_frames):
        decoded.seek(index)
        decoded.load()
        duration += decoded.info['duration']
    assert duration == len(frames) * 100, (name, duration)
    report[name] = dict(frames=decoded.n_frames, duration_ms=duration, still_time=still / 10,
                       sha256=hashlib.sha256(target.read_bytes()).hexdigest(), bytes=target.stat().st_size)
(source.parent / 'fallback-delivery.json').write_text(json.dumps(report, indent=2), encoding='utf8')
print(json.dumps(report, indent=2))
