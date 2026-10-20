"""Export the installed client's hand lock meshes and source animation curves.

Uses the read-only targeted Unity exports in outputs/locked-hand-2026-10-20,
as do the other native effect exporters. No card names imply a locked state.
Run with py -3.12; bake-locked-hand.mjs produces the shared PNG/WebP overlay.
"""
from pathlib import Path
import importlib.util
import json
import math
import shutil
import struct
import sys
import warnings
import zlib

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'outputs/locked-hand-2026-10-20'
RESEARCH = ROOT / 'outputs/keyword-assets-research'
DEST = ROOT / 'dist/assets/battlegrounds/native-fx'
CLIENT = Path('C:/Program Files (x86)/Hearthstone/Data/Win')
sys.path.insert(0, str(RESEARCH / 'client-effects/python-deps'))
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler
UnityPy.config.FALLBACK_UNITY_VERSION = '6000.3.11f1'
warnings.simplefilter('ignore')
spec = importlib.util.spec_from_file_location('source_state', Path(__file__).with_name('update-source-state.py'))
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
prefab = json.loads((SOURCE / 'Card_Hand_LiterallyUnplayable.json').read_text())
objects = prefab['objects']
assets = {a['path_id']: a for a in json.loads((SOURCE / 'extracted-asset-index.json').read_text())[0]['assets']}
transforms = {str(o['tree']['m_GameObject']['m_PathID']): o['tree'] for o in objects.values() if o['type'] == 'Transform'}
def world(go):
    t = transforms[go]
    local = helpers.matrix({'rotation': t['m_LocalRotation'], 'position': t['m_LocalPosition'], 'scale': t['m_LocalScale']})
    parent = t['m_Father']['m_PathID']
    return helpers.multiply(world(str(objects[str(parent)]['tree']['m_GameObject']['m_PathID'])), local) if parent else local
def path(go):
    parent = transforms[go]['m_Father']['m_PathID']
    return (path(str(objects[str(parent)]['tree']['m_GameObject']['m_PathID'])) + '/' if parent else '') + objects[go]['name']
data = json.loads((DEST / 'native-keywords.json').read_text())
material_id = -4062729622731093047
m = json.loads((SOURCE / assets[material_id]['file']).read_text())
props = m['m_SavedProperties']
textures = {}
for name, value in props['m_TexEnvs']:
    pid = value['m_Texture']['m_PathID']
    if not pid:
        continue
    asset = assets[pid]
    filename = 'handlock-' + Path(asset['file']).name
    shutil.copy2(SOURCE / asset['file'], DEST / 'textures' / filename)
    textures[name] = {**value, 'file': 'textures/' + filename}
    data['texture_settings'][textures[name]['file']] = asset['texture_settings']
material = {'name': m['m_Name'], 'shader_id': str(m['m_Shader']['m_PathID']),
            'floats': dict(props['m_Floats']), 'colors': dict(props['m_Colors']), 'textures': textures}
asset = assets[-1291753471516177592]
bundle = UnityPy.load(str(CLIENT / asset['bundle']))
mesh = next(o for o in bundle.objects if o.path_id == asset['path_id'])
h = MeshHandler(mesh.parse_as_object())
h.process()
vertices = [list(v[:3]) for v in h.m_Vertices]
nodes = []
for obj in objects.values():
    if obj['type'] != 'MeshRenderer' or obj['tree']['m_Materials'][0]['m_PathID'] != material_id:
        continue
    go = str(obj['tree']['m_GameObject']['m_PathID'])
    matrix = world(go)
    nodes.append({'path': path(go), 'mesh_name': asset['name'], 'local_positions': vertices,
        'positions': [helpers.transform_point(matrix, v) for v in vertices],
        'normals': [list(v[:3]) for v in h.m_Normals], 'uv0': [list(v[:2]) for v in h.m_UV0],
        'uv1': [list(v[:2]) for v in h.m_UV0], 'colors': [[1, 1, 1, 1]] * len(vertices),
        'triangles': [list(f) for group in h.get_triangles() for f in group],
        'world_matrix': matrix, 'material': material})
assert len(nodes) == 3
paths = {}
for node in nodes:
    pieces = node['path'].split('/')
    for i in range(len(pieces)):
        suffix = '/'.join(pieces[i:])
        paths[zlib.crc32(suffix.encode()) & 0xffffffff] = suffix
properties = {zlib.crc32(b'm_Enabled') & 0xffffffff: ('m_Enabled', None)}
for name in material['floats']:
    properties[(zlib.crc32(name.encode()) & 0x0fffffff) | 0x80000000] = (name, None)
for name in material['colors']:
    for i in range(4):
        properties[(zlib.crc32(name.encode()) & 0x0fffffff) | ((4 + i) << 28)] = (name, i)
for name in textures:
    for i in range(4):
        properties[(zlib.crc32((name + '_ST').encode()) & 0x0fffffff) | (i << 28)] = (name + '_ST', i)
clips = {}
for key, stem in [('lock-birth', 'Start'), ('lock-death', 'Death')]:
    c = json.loads(next((SOURCE / 'extracted/Card_Hand_LiterallyUnplayable').glob('Card_Hand_LiterallyUnplayable_Chain_' + stem + '_Anim__*.json')).read_text())
    raw = c['m_MuscleClip']['m_Clip']['data']
    stream = raw['m_StreamedClip']
    packed = struct.pack('<' + 'I' * len(stream['data']), *stream['data'])
    cursor = 0
    frames = []
    while cursor < len(packed):
        time, count = struct.unpack_from('<fi', packed, cursor)
        cursor += 8
        keys = []
        for _ in range(count):
            index, *coefficients = struct.unpack_from('<i4f', packed, cursor)
            cursor += 20
            keys.append({'index': index, 'coefficients': coefficients})
        frames.append({'time': time if math.isfinite(time) else str(time), 'keys': keys})
    bindings = []
    channel = 0
    for binding in c['m_ClipBindingConstant']['genericBindings']:
        name, component = properties.get(binding['attribute'], (None, None))
        assert name and paths.get(binding['path']), binding
        bindings.append({**binding, 'channel_start': channel, 'channel_count': 1,
            'resolved_path': paths[binding['path']], 'resolved_property': name, 'component': component})
        channel += 1
    clips[key] = {'name': c['m_Name'], 'duration': c['m_MuscleClip']['m_StopTime'], 'loop': False,
        'frames': frames, 'bindings': bindings, 'dense': raw['m_DenseClip'],
        'constant': raw['m_ConstantClip'], 'streamed_curve_count': stream['curveCount']}
data['HandLock'] = nodes
data['handlock_clips'] = clips
data['handlock_source'] = {'tag': 'UNPLAYABLE_VISUALS', 'tag_id': 2798, 'wire_bit': 65536,
    'spell_type': 229, 'prefab': prefab['asset_reference'], 'bundle': prefab['bundle'], 'sha256': prefab['sha256'],
    'limitations': ['Three original chain meshes, UVs, material shader and source Birth/Death curves.',
        'Snapshots use the settled Birth state and looping source UV scrolling; source birth/death transitions and motes are not replayed.',
        'Orthographic hand projection is registered to the full card image; game camera perspective is not reproduced.']}
(DEST / 'native-keywords.json').write_text(json.dumps(data, separators=(',', ':')), encoding='utf8')
source = (RESEARCH / 'shader-audit-2026-10-19/build_commonfx.py').read_text()
start = source.index('materials=list')
namespace = {'__file__': str(RESEARCH / 'shader-audit-2026-10-19/build_commonfx.py')}
exec(source[:start], namespace)
namespace['materials'] = [SOURCE / assets[material_id]['file']]
body = source[start:]
body = body[body.index('out={}'):body.index("(P/'runtime/commonfx-programs.json')")]
exec(body, namespace)
programs = json.loads((DEST / 'commonfx-programs.json').read_text())
assert m['m_Name'] in namespace['out']
programs.update(namespace['out'])
(DEST / 'commonfx-programs.json').write_text(json.dumps(programs, separators=(',', ':')), encoding='utf8')
print(json.dumps({'nodes': len(nodes), 'clips': {k: v['duration'] for k, v in clips.items()}, 'textures': len(textures)}))
