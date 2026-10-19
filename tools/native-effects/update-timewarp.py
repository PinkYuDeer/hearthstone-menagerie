"""Export the installed timewarped minion idle prefab into the shared renderer.
Reads only installed assets and the targeted research export. Does not run the game.
"""
from pathlib import Path
import json,sys,shutil,warnings,importlib.util
ROOT=Path(__file__).resolve().parents[2]; O=ROOT/'outputs/timewarp-2026-10-19'; E=ROOT/'outputs/keyword-assets-research'; DEST=ROOT/'dist/assets/battlegrounds/native-fx'; BASE=Path(r'C:/Program Files (x86)/Hearthstone/Data/Win')
sys.path.insert(0,str(E/'client-effects/python-deps'))
import UnityPy
spec=importlib.util.spec_from_file_location("source_state",ROOT/"tools/native-effects/update-source-state.py");helpers=importlib.util.module_from_spec(spec);spec.loader.exec_module(helpers)
from UnityPy.helpers.MeshHelper import MeshHandler
UnityPy.config.FALLBACK_UNITY_VERSION='6000.3.11f1';warnings.simplefilter('ignore')
prefab=json.loads((O/'BaconFX_TimewarpTavern_Minion_Idle.json').read_text());objs=prefab['objects'];assets={a['path_id']:a for a in json.loads((O/'extracted-asset-index.json').read_text())[0]['assets']}
transforms={str(t['tree']['m_GameObject']['m_PathID']):t['tree'] for t in objs.values() if t['type']=='Transform'}
def world(go):
 t=transforms[go];m=helpers.matrix({'rotation':t['m_LocalRotation'],'position':t['m_LocalPosition'],'scale':t['m_LocalScale']});father=t['m_Father']['m_PathID'];return helpers.multiply(world(str(objs[str(father)]['tree']['m_GameObject']['m_PathID'])),m) if father else m
def path(go):
 t=transforms[go];f=t['m_Father']['m_PathID'];return (path(str(objs[str(f)]['tree']['m_GameObject']['m_PathID']))+'/' if f else '')+objs[go]['name']
cache={};data=json.loads((DEST/'native-keywords.json').read_text());nodes=[]
for obj in objs.values():
 if obj['type']!='ParticleSystemRenderer' or not obj['tree']['m_Enabled']:continue
 r=obj['tree'];go=str(r['m_GameObject']['m_PathID']);p=path(go)
 if '/Erosion_Burst/' in p:continue # removal-only burst; snapshots remove the complete effect
 ps=next(o['tree'] for o in objs.values() if o['type']=='ParticleSystem' and o['tree']['m_GameObject']==r['m_GameObject']);m=json.loads((O/assets[r['m_Materials'][0]['m_PathID']]['file']).read_text());props=m['m_SavedProperties'];tex={}
 for key,t in props['m_TexEnvs']:
  pid=t['m_Texture']['m_PathID']
  if not pid:continue
  a=assets[pid];fn='timewarp-'+Path(a['file']).name;shutil.copy2(O/a['file'],DEST/'textures'/fn);tex[key]={**t,'file':'textures/'+fn};data['texture_settings'][tex[key]['file']]=a['texture_settings']
 w=world(go);verts=[[-.5,-.5,0],[.5,-.5,0],[-.5,.5,0],[.5,.5,0]];uv=[[0,0],[1,0],[0,1],[1,1]];tri=[[0,1,2],[2,1,3]];normal=[[0,0,1]]*4;colors=[[1,1,1,1]]*4
 if r['m_RenderMode']==4:
  a=assets[r['m_Mesh']['m_PathID']];b=a['bundle'];cache.setdefault(b,UnityPy.load(str(BASE/b)));o=next(o for o in cache[b].objects if o.path_id==a['path_id']);h=MeshHandler(o.parse_as_object());h.process();verts=[list(v[:3]) for v in h.m_Vertices];uv=[list(v[:2]) for v in h.m_UV0];normal=[list(v[:3]) for v in h.m_Normals];tri=[list(f) for g in h.get_triangles() for f in g];colors=[list(v[:4]) for v in h.m_Colors] if h.m_Colors else [[1,1,1,1]]*len(verts)
  if max(max(v) for v in colors)>1:colors=[[c/255 for c in v] for v in colors]
  mesh=a['name']
 else:mesh='Unity particle billboard'
 nodes.append({'path':p,'mesh_name':mesh,'local_positions':verts,'positions':verts,'normals':normal,'uv0':uv,'uv1':uv,'colors':colors,'triangles':tri,'world_matrix':helpers.IDENTITY,'world_inverse':helpers.IDENTITY,'emitter_matrix':w,'material':{'name':m['m_Name'],'shader_id':str(m['m_Shader']['m_PathID']),'floats':dict(props['m_Floats']),'colors':dict(props['m_Colors']),'textures':tex},'particle':{k:ps[k] for k in ['lengthInSec','looping','scalingMode','moveWithTransform','InitialModule','EmissionModule','ShapeModule','SizeModule','ColorModule','RotationModule','UVModule','VelocityModule','NoiseModule']},'render_mode':r['m_RenderMode'],'render_alignment':r['m_RenderAlignment'],'sort_order':r['m_SortingOrder']})
nodes.sort(key=lambda n:n['sort_order']);assert len(nodes)==5
data['Timewarp']=nodes;data['timewarp_source']={'tag':'BACON_TIMEWARPED','tag_id':4503,'spell_type':306,'prefab':prefab['asset_reference'],'bundle':prefab['bundle'],'sha256':prefab['sha256'],'limitations':['Source particle curves, materials and geometry; deterministic particle random stream differs from Unity.','Unity NoiseModule turbulence and removal-only Erosion_Burst are not replayed.','Orthographic browser camera uses the shared card registration.']}
(DEST/'native-keywords.json').write_text(json.dumps(data,separators=(',',':')),encoding='utf8')
# The same mechanical DXBC translator used for existing CommonFX materials.
source=(E/'shader-audit-2026-10-19/build_commonfx.py').read_text();start=source.index('materials=list');ns={'__file__':str(E/'shader-audit-2026-10-19/build_commonfx.py')};exec(source[:start],ns)
materials=[O/a['file'] for a in assets.values() if a['type']=='Material'];ns['materials']=materials
body=source[start:];body=body[body.index('out={}'):];body=body[:body.index("(P/'runtime/commonfx-programs.json')")];exec(body,ns)
programs=json.loads((DEST/'commonfx-programs.json').read_text());programs.update(ns['out']);(DEST/'commonfx-programs.json').write_text(json.dumps(programs,separators=(',',':')),encoding='utf8')
print(json.dumps({'emitters':[(n['path'].split('/')[-1],n['mesh_name'],len(n['triangles'])) for n in nodes],'textures':sorted({t['file'] for n in nodes for t in n['material']['textures'].values()}),'programs':list(ns['out'])}))
