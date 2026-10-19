"""Encode the offline shared-runtime GLES samples as matching fallback assets."""
from pathlib import Path
import hashlib,json,sys
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'outputs/keyword-assets-research/client-effects/python-deps'))
from PIL import Image
source=ROOT/'outputs/timewarp-2026-10-19';dest=ROOT/'dist/assets/battlegrounds'
rows=json.loads((source/'trace.json').read_text(encoding='utf8'))['frames']
frames=[Image.open(source/(r['name']+'-'+str(r['time'])+'.png')).resize((250,275),Image.Resampling.LANCZOS) for r in rows if r['name']=='timewarp' and r['time']>=3]
assert len(frames)==60
Image.open(source/'timewarp-1.1.png').resize((250,275),Image.Resampling.LANCZOS).save(dest/'client-timewarp.png',optimize=True)
frames[0].save(dest/'client-timewarp.webp',save_all=True,append_images=frames[1:],duration=100,loop=0,quality=78,alpha_quality=100,method=4)
report={'samples':'shared native-keyword-renderer.js, ANGLE GLES3 replay, 3.0–8.9 sec; static sample 1.1 sec','frames':60,'duration_ms':6000,'files':[{ 'name':f.name,'bytes':f.stat().st_size,'sha256':hashlib.sha256(f.read_bytes()).hexdigest()} for f in [dest/'client-timewarp.png',dest/'client-timewarp.webp']]}
(source/'fallback-delivery.json').write_text(json.dumps(report,indent=2),encoding='utf8');print(json.dumps(report))
