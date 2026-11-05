(function(){
"use strict";
const nativeScriptURL=document.currentScript?.src||location.href;
/* Source-derived WebGL2 renderer. See project/docs/product/collector-native-effects.md for evidence.
 * No timers, RAF, DOM queries or per-card contexts. Caller owns scheduling.
 */
const sharedAssets = new Map();
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
function hermite(keys, t) {
  if (!keys?.length) return 0;
  if (t <= keys[0].time) return keys[0].value;
  if (t >= keys.at(-1).time) return keys.at(-1).value;
  const i = keys.findIndex((k, i) => i + 1 < keys.length && t >= k.time && t <= keys[i + 1].time);
  const a = keys[i], b = keys[i + 1], dt = b.time - a.time, u = (t - a.time) / dt;
  if (!Number.isFinite(a.outSlope) || !Number.isFinite(b.inSlope)) return a.value;
  return (2*u**3-3*u*u+1)*a.value + (u**3-2*u*u+u)*dt*a.outSlope + (-2*u**3+3*u*u)*b.value + (u**3-u*u)*dt*b.inSlope;
}
function streamedValue(clip, index, time) {
  const t = clip.settled ? clip.duration : clip.loop===false ? clamp(time,0,clip.duration) : ((time % clip.duration) + clip.duration) % clip.duration;
  if(index>=clip.streamed_curve_count){
    const d=clip.dense,di=index-clip.streamed_curve_count;
    if(di>=d.m_CurveCount)return clip.constant.data[di-d.m_CurveCount]??0;
    const f=clamp((t-d.m_BeginTime)*d.m_SampleRate,0,d.m_FrameCount-1),a=Math.floor(f),b=Math.min(a+1,d.m_FrameCount-1);
    return d.m_SampleArray[a*d.m_CurveCount+di]*(1-(f-a))+d.m_SampleArray[b*d.m_CurveCount+di]*(f-a);
  }
  let last;
  for (const frame of clip.frames) {
    if (typeof frame.time !== 'number' || frame.time > t) continue;
    const key = frame.keys.find(k => k.index === index);
    if (key) last = {time: frame.time, coefficients: key.coefficients};
  }
  if (!last) return 0;
  // Unity's sentinel frame provides values, never a polynomial interval.
  const dt = last.time < -1e30 ? 0 : t - last.time, [a,b,c,d] = last.coefficients;
  return ((a*dt+b)*dt+c)*dt+d;
}
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value); for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
async function loadAssets(base) {
    const url = new URL('native-keywords.json?v=20261020-handlock1', base).href;
  if (!sharedAssets.has(url)) sharedAssets.set(url, (async () => {
    const response = await fetch(url); if (!response.ok) throw new Error(`Native keyword assets: ${response.status}`);
    const data = deepFreeze(await response.json()), images = new Map();
    const programsResponse=await fetch(new URL('commonfx-programs.json?v=20261020-handlock1',base));if(!programsResponse.ok)throw new Error('Native CommonFX programs unavailable');const commonPrograms=deepFreeze(await programsResponse.json());
    const paths = new Set(Object.values(data).filter(Array.isArray).flat().flatMap(n => Object.values(n.material?.textures || {}).map(t => t.file)));
    await Promise.all([...paths].map(async path => {
      const r = await fetch(new URL(path, base)); if (!r.ok) throw new Error(`Native texture: ${path} ${r.status}`);
      images.set(path, await createImageBitmap(await r.blob(), {premultiplyAlpha:'none', colorSpaceConversion:'none',imageOrientation:'flipY'}));
    }));
    return {data, images,commonPrograms};
  })().catch(error => {sharedAssets.delete(url); throw error;}));
  return sharedAssets.get(url);
}
const vertex = `#version 300 es
precision highp float;precision highp int;
in vec3 aPosition; in vec3 aLocal; in vec3 aNormal; in vec2 aUV; in vec2 aUV1; in vec4 aColor;
uniform vec3 uCameraLocal; uniform vec4 uST; uniform vec4 uColor; uniform vec4 uP[8];
uniform vec3 uLighting; uniform float uTime; uniform int uKind;
uniform vec3 uEuler; uniform vec4 uTransform[4];
uniform vec4 uRegistration;
out vec4 vUV; out vec4 vUV2; out vec4 vColor; out float vFresnel;
vec3 rotateEuler(vec3 p){
  vec3 c=cos(radians(uEuler)),s=sin(radians(uEuler));
  p=vec3(c.z*p.x-s.z*p.y,s.z*p.x+c.z*p.y,p.z);
  p=vec3(p.x,c.x*p.y-s.x*p.z,s.x*p.y+c.x*p.z);
  return vec3(c.y*p.x+s.y*p.z,p.y,-s.y*p.x+c.y*p.z);
}
void main(){
  vec3 local=aLocal,normal=aNormal,position=aPosition;
  if(uKind>=9){local=rotateEuler(aLocal);normal=rotateEuler(aNormal);vec4 p=vec4(local,1.);position=vec3(dot(uTransform[0],p),dot(uTransform[1],p),dot(uTransform[2],p));}
  vec2 screen=vec2(position.x*360.0+420.0,-position.z*360.0+505.0);
  screen=screen*uRegistration.xy+uRegistration.zw;
  gl_Position=vec4(screen.x/500.0-1.0,1.0-screen.y/550.0,0.0,1.0);
  float slowTime=uTime/20.0;
  vUV=vec4(aUV*uST.xy+uST.zw,0.,0.); vUV2=vec4(0.); vColor=aColor*uColor;vFresnel=0.;
  if(uKind==0){
    vec2 uv=aUV*uST.xy+uST.zw;
    vUV.xy=aUV1*uST.xy+uST.zw+slowTime*uP[0].xy;
    vUV.zw=uv*uP[1].xy+slowTime*uP[0].zw+uP[4].xx;
    vUV2.xy=uv*uP[1].z+slowTime*uP[2].xy+uP[2].zw;
    vUV2.zw=(uv+uP[3].xy)*uP[3].zw+slowTime*uP[4].yz+uP[4].xx;
    vColor*=uP[5].x*vec4(mix(vec3(1.),uLighting,uP[5].y),1.);
  } else if(uKind==2||uKind>=9){
    float ndv=clamp(dot(normal,normalize(uCameraLocal-local)),0.,1.);
    if(uKind==10)ndv=1.-ndv;
    float f=clamp((ndv-(1.0-uP[0].z))/uP[0].z,0.,1.);
    vFresnel=f*f*(3.-2.*f)*.5;
    vUV.xy=(aUV+uP[0].xy)*uST.xy+uST.zw;
    vColor*=uP[0].w*vec4(mix(vec3(1.),uLighting,uP[1].x),1.);
  } else if(uKind==3){
    vec2 q=(aUV-(uP[0].xy+vec2(.5)))*uP[0].zw;
    float angle=slowTime*uP[1].x, s=sin(angle), c=cos(angle);
    vUV.xy=aUV; vUV.zw=vec2(dot(q,vec2(c,s)),dot(q,vec2(-s,c)))+vec2(.5);
    vColor=aColor*(2.*uP[1].y*uColor.a*uP[1].z)*vec4(mix(vec3(1.),uLighting,uP[1].w),1.);
  } else if(uKind==4){
    vColor=aColor*uColor*uP[0].x*vec4(mix(vec3(1.),uLighting,uP[0].z),1.);
  } else if(uKind==8){
    vColor*=2.;
  } else if(uKind==7){
    vUV.zw=aUV*uP[0].zw+slowTime*uP[0].xy;
    vColor=aColor*(2.*uP[1].x*uColor.a*uP[1].y)*vec4(mix(vec3(1.),uLighting,uP[1].z),1.);
  }
}`;
const fragment = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D uMain; uniform sampler2D uSecond; uniform vec4 uColor; uniform vec4 uP[8]; uniform int uKind;
uniform sampler2D uCoverage; uniform vec3 uViewport;
in vec4 vUV; in vec4 vUV2; in vec4 vColor; in float vFresnel; out vec4 frag;
void main(){
  if(uKind==0){
    float alpha=texture(uSecond,vUV2.zw).b*uP[5].w*texture(uSecond,vUV.xy).g*texture(uSecond,vUV.zw).r*uP[5].z;
    // The source effect sits on an opaque board. Restrict its non-emissive
    // cloud to card coverage when exporting to a transparent web canvas.
    if(uViewport.z>0.)alpha*=texture(uCoverage,gl_FragCoord.xy/uViewport.xy).a;
    frag=vec4(texture(uMain,vUV2.xy).rgb,alpha)*vColor;
    // Unity's LDR target clamps source alpha before source-over blending.
    // Our HDR intermediate must do it explicitly: alpha > 1 inverts dst.
    frag.a=clamp(frag.a,0.,1.);
  }else if(uKind==1){
    frag=vec4(1.)+uColor.a*(texture(uMain,vUV.xy)-vec4(1.));
  }else if(uKind==2||uKind>=9){
    vec3 rgb=texture(uMain,vUV.xy).rgb*vColor.rgb;
    float alpha=vFresnel*uP[2].w;
    rgb*=(uKind==10?alpha:vFresnel)*uP[2].rgb*uP[1].y;
    frag=vec4(rgb,alpha)*alpha;
  }else if(uKind==3){
    vec4 mainColor=texture(uMain,vUV.xy),fx=texture(uSecond,vUV.zw);
    // Match the source UNORM blend target before our floating-point composite.
    // Negative alpha otherwise makes ONE_MINUS_SRC_ALPHA amplify the underlay.
    frag=clamp(fx*vec4(mainColor.rgb*uColor.rgb,mainColor.a*(uColor.a-mainColor.a))*vColor,0.,1.);
  }else if(uKind==4){
    float luminance=dot(texture(uMain,vUV.xy).rgb,vec3(.3,.59,.11));
    frag=vec4(vColor.rgb*2.,clamp(luminance*uP[0].y,0.,1.)*vColor.a);
  }else if(uKind==7){
    vec4 c=texture(uMain,vUV.xy);frag=clamp(texture(uSecond,vUV.zw)*vec4(c.rgb*uColor.rgb,c.a*(uColor.a-c.a))*vColor,0.,1.);
  }else{frag=texture(uMain,vUV.xy)*vColor;}
}`;
const bgVertex = `#version 300 es
precision highp float;in vec2 aPosition;out vec2 uv;void main(){gl_Position=vec4(aPosition,0.,1.);uv=(aPosition+1.)*.5;}`;
const bgFragment = `#version 300 es
precision highp float;uniform sampler2D uMain;in vec2 uv;out vec4 frag;void main(){frag=texture(uMain,uv);frag.rgb*=frag.a;}`;
const resolveFragment = `#version 300 es
precision highp float;uniform sampler2D uMain;in vec2 uv;out vec4 frag;void main(){frag=clamp(texture(uMain,uv),0.,1.);frag.a=max(frag.a,max(frag.r,max(frag.g,frag.b)));}`;
function compile(gl, type, source) {
  const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);
  if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){const error=gl.getShaderInfoLog(shader);gl.deleteShader(shader);throw new Error(error);}
  return shader;
}
function program(gl, vs, fs) {
  let a,b,p;try{
    a=compile(gl,gl.VERTEX_SHADER,vs);b=compile(gl,gl.FRAGMENT_SHADER,fs);p=gl.createProgram();
    gl.attachShader(p,a);gl.attachShader(p,b);gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(p));
    return p;
  }catch(error){if(p)gl.deleteProgram(p);throw error;}
  finally{if(a)gl.deleteShader(a);if(b)gl.deleteShader(b);}
}
function rgba(c){return ['r','g','b','a'].map(k=>c?.[k]??1);}
function particleOrigin(data,radiusRandom,angleRandom){
  const shape=data.modules.ShapeModule,center=data.emitter_center,r=shape.radius.value*Math.sqrt(radiusRandom),theta=angleRandom*Math.PI*2;
  return [center[0]+r*shape.m_Scale.x*Math.cos(theta),center[1],center[2]-r*shape.m_Scale.y*Math.sin(theta)];
}
function st(t){return [t?.m_Scale.x??1,t?.m_Scale.y??1,t?.m_Offset.x??0,t?.m_Offset.y??0];}
function localCamera(n,c){return n.world_inverse.slice(0,3).map(row=>row[0]*c[0]+row[1]*c[1]+row[2]*c[2]+row[3]);}
function random(seed,index,channel){let x=(Math.imul(index+1,0x9e3779b1)^Math.imul(channel+1,0x85ebca6b)^(seed*0xffffffff))>>>0;x^=x>>>16;x=Math.imul(x,0x7feb352d);x^=x>>>15;x=Math.imul(x,0x846ca68b);return ((x^(x>>>16))>>>0)/4294967296;}
function minMax(c,t,r){if(c.minMaxState===3)return c.minScalar+(c.scalar-c.minScalar)*r;if(c.minMaxState===1)return c.scalar*hermite(c.maxCurve.m_Curve,t);if(c.minMaxState===2)return c.scalar*(hermite(c.minCurve.m_Curve,t)*(1-r)+hermite(c.maxCurve.m_Curve,t)*r);return c.scalar;}
function integral(keys,t){if(!keys?.length||t<=0)return 0;let result=0,at=0;for(let i=0;i<keys.length;i++){const a=keys[i],b=keys[i+1];if(at<a.time){const end=Math.min(t,a.time);result+=(end-at)*a.value;at=end;}if(t<=at)return result;if(!b){result+=(t-at)*a.value;return result;}const end=Math.min(t,b.time),dt=b.time-a.time,u=(end-a.time)/dt,A=2*a.value-2*b.value+dt*(a.outSlope+b.inSlope),B=-3*a.value+3*b.value-dt*(2*a.outSlope+b.inSlope),C=dt*a.outSlope;result+=dt*(A*u**4/4+B*u**3/3+C*u*u/2+a.value*u);at=end;if(t<=at)return result;}return result;}
function minMaxIntegral(c,t,r){if(c.minMaxState===1)return c.scalar*integral(c.maxCurve.m_Curve,t);if(c.minMaxState===2)return c.scalar*(integral(c.minCurve.m_Curve,t)*(1-r)+integral(c.maxCurve.m_Curve,t)*r);return minMax(c,t,r)*t;}
function gradient(g,t){const sample=(count,time,value)=>{const keys=Array.from({length:count},(_,i)=>({t:g[time+i]/65535,v:value(g['key'+i])})).sort((a,b)=>a.t-b.t);if(t<=keys[0].t)return keys[0].v;for(let i=1;i<keys.length;i++)if(t<=keys[i].t){const a=keys[i-1],b=keys[i],u=(t-a.t)/(b.t-a.t);return a.v.map((v,j)=>v+(b.v[j]-v)*u);}return keys.at(-1).v;};return [...sample(g.m_NumColorKeys,'ctime',c=>[c.r,c.g,c.b]),...sample(g.m_NumAlphaKeys,'atime',c=>[c.a])];}
// Source particle modules for the timewarped minion idle prefab. The seeded
// stream is deterministic on the web; it does not claim Unity random parity.
function rotateParticle(p, angles) {
  const c=angles.map(Math.cos),s=angles.map(Math.sin);
  p=[c[2]*p[0]-s[2]*p[1],s[2]*p[0]+c[2]*p[1],p[2]];
  p=[p[0],c[0]*p[1]-s[0]*p[2],s[0]*p[1]+c[0]*p[2]];
  return [c[1]*p[0]+s[1]*p[2],p[1],-s[1]*p[0]+c[1]*p[2]];
}
function particleColor(g,t,r) {
  if(g.minMaxState===0)return rgba(g.maxColor);
  if(g.minMaxState===1)return gradient(g.maxGradient,t);
  const a=g.minMaxState===2?gradient(g.minGradient,t):rgba(g.minColor),b=g.minMaxState===2?gradient(g.maxGradient,t):rgba(g.maxColor);
  return a.map((v,i)=>v+(b[i]-v)*r);
}
function timewarpParticles(node,time,seed) {
  const ps=node.particle,i=ps.InitialModule,e=ps.EmissionModule,maxAge=Math.max(i.startLifetime.scalar,i.startLifetime.minScalar),births=[];
  const rate=e.rateOverTime.scalar;
  if(rate>0)for(let id=Math.max(0,Math.ceil((time-maxAge)*rate));id<=Math.floor(time*rate);id++)births.push([id,id/rate]);
  for(let cycle=Math.max(0,Math.floor((time-maxAge)/ps.lengthInSec));cycle<=Math.floor(time/ps.lengthInSec);cycle++)for(const [j,b] of (e.m_Bursts||[]).entries()){
    if(cycle&&!ps.looping)continue;
    const count=Math.round(minMax(b.countCurve,0,random(seed,cycle,j)));
    for(let k=0;k<count;k++)births.push([cycle*100+j*10+k,cycle*ps.lengthInSec+b.time]);
  }
  return births.flatMap(([id,birth])=>{
    const r=c=>random(seed,id,c),age=time-birth,life=minMax(i.startLifetime,0,r(0));if(age<0||age>=life)return [];
    const u=age/life,shape=ps.ShapeModule,position=[0,0,0];
    if(shape.enabled&&shape.type===10){const radius=shape.radius.value*Math.sqrt(1-r(1)*(1-(1-shape.radiusThickness)**2)),angle=r(2)*Math.PI*2;position[0]=radius*Math.cos(angle)*shape.m_Scale.x;position[2]=radius*Math.sin(angle)*shape.m_Scale.y;}
    const velocity=ps.VelocityModule;
    if(velocity.enabled){const distance=Math.hypot(position[0],position[2]),radial=life*minMaxIntegral(velocity.radial,u,r(3));if(distance){position[0]+=position[0]/distance*radial;position[2]+=position[2]/distance*radial;}for(let axis=0;axis<3;axis++)position[axis]+=life*minMaxIntegral(velocity['xyz'[axis]],u,r(4+axis));}
    const sizeFactor=ps.SizeModule.enabled?minMax(ps.SizeModule.curve,u,r(7)):1;
    const size=[i.startSize,i.size3D?i.startSizeY:i.startSize,i.size3D?i.startSizeZ:i.startSize].map((v,j)=>minMax(v,0,r(8+j))*sizeFactor);
    let angles=[i.rotation3D?minMax(i.startRotationX,0,r(11)):0,i.rotation3D?minMax(i.startRotationY,0,r(12)):0,minMax(i.startRotation,0,r(13))];
    if(ps.RotationModule.enabled){const rot=ps.RotationModule;angles=angles.map((v,j)=>v+life*minMaxIntegral(rot.separateAxes?[rot.x,rot.y,rot.curve][j]:j===2?rot.curve:{minMaxState:0,scalar:0},u,r(14+j)));}
    const color=particleColor(i.startColor,0,r(17)),over=ps.ColorModule.enabled?particleColor(ps.ColorModule.gradient,u,r(18)):[1,1,1,1];
    for(let j=0;j<4;j++)color[j]*=over[j];
    const uv=ps.UVModule,tiles=uv.enabled?[uv.tilesX,uv.tilesY]:[1,1],tileCount=tiles[0]*tiles[1];
    const tile=uv.enabled?Math.floor((minMax(uv.startFrame,0,r(19))+minMax(uv.frameOverTime,(u*(uv.cycles||1))%1,r(20)))*tileCount)%tileCount:0;
    return [{position,size,angles,color,tile,tiles}];
  });
}
class NativeKeywordRenderer {
  static supportedEffects=Object.freeze(['stealth','windfury','megaWindfury','reborn','divineShield','empoweredShield','darkGift','timewarp']);
  static registration=Object.freeze({width:1000,height:1100,origin:[420,505],pixelsPerUnit:360,frameBounds:[153,136,700,858]});
  static async create(canvas,{assetBase=new URL('./',nativeScriptURL),cameraPosition=[0,10,0],lighting=[1,1,1]}={}){
    const base=new URL(assetBase,globalThis.location?.href??nativeScriptURL);
    return new NativeKeywordRenderer(canvas,await loadAssets(base),{cameraPosition,lighting});
  }
  constructor(canvas,assets,{cameraPosition,lighting}){
    this.canvas=canvas;this.assets=assets;this.cameraPosition=cameraPosition;this.lighting=lighting;this.effects={};this.paused=false;this.lastTime=0;this.supportedEffects=assets.data.Timewarp?.length===5?NativeKeywordRenderer.supportedEffects:NativeKeywordRenderer.supportedEffects.filter(key=>key!=='timewarp');
    this.gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,preserveDrawingBuffer:true,antialias:true});
    if(!this.gl)throw new Error('WebGL2 unavailable');
    const gl=this.gl;this.resources={buffers:[],textures:[],vaos:[],programs:[],framebuffers:[]};
    try{
    this.program=program(gl,vertex,fragment);this.resources.programs.push(this.program);this.bgProgram=program(gl,bgVertex,bgFragment);this.resources.programs.push(this.bgProgram);
    this.uniforms=Object.fromEntries(['uCameraLocal','uST','uColor','uP[0]','uLighting','uTime','uKind','uMain','uSecond','uEuler','uTransform[0]','uCoverage','uViewport','uRegistration'].map(k=>[k,gl.getUniformLocation(this.program,k)]));
    this.textures=new Map();
    for(const [key,img] of assets.images){
      const texture=gl.createTexture();this.resources.textures.push(texture);gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      const settings=assets.data.texture_settings?.[key],wrap=axis=>settings?.[axis]===1?gl.CLAMP_TO_EDGE:gl.REPEAT;
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,wrap('m_WrapU'));gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,wrap('m_WrapV'));this.textures.set(key,texture);
      if(key===assets.data.Windfury[0].material.textures._MainTex.file){
        // The user chose the previous faster repeat presentation for mega.
        // A separate texture keeps its wrap state out of ordinary Windfury.
        this.fastWindTexture=gl.createTexture();this.resources.textures.push(this.fastWindTexture);gl.bindTexture(gl.TEXTURE_2D,this.fastWindTexture);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
      }
    }
    // Native texture bitmaps were explicitly flipped at decode time.
    this.draws={};for(const name of ['Stealth','Windfury','Reborn'])this.draws[name]=assets.data[name].map((node,i)=>this.makeDraw(node,name==='Stealth'?(i===0?0:1):name==='Windfury'?2:i===0?3:i===1?4:node.material.name.endsWith('_Interior')?10:9));
    this.draws.Shield=assets.data.Shield.map((node,i)=>this.makeDraw(node,i>=6?8:i%3===0?5:i%3===1?6:7));
    this.commonPrograms=new Map();for(const n of [...assets.data.Shield.slice(6),...(assets.data.DarkGift??[]),...(assets.data.Timewarp??[]),...(assets.data.HandLock??[])]){
      const descriptor=assets.commonPrograms[n.material.name];if(!descriptor)continue;
      const p=program(gl,descriptor.stages.vertex.glsl,descriptor.stages.fragment.glsl);this.resources.programs.push(p);this.commonPrograms.set(n.material.name,{p,descriptor});
    }
    this.handLockDraws=(assets.data.HandLock??[]).map(node=>this.makeDraw(node,8));
    if(assets.data.DarkGift?.length)this.setupParticles();
    this.timewarpDraws=(assets.data.Timewarp??[]).map(node=>{const entry=this.commonPrograms.get(node.material.name),p=entry?.p??this.program,draw=this.makeDraw(node,8,p);if(entry)draw.commonDraw=draw;draw.p=p;draw.buffers={};gl.bindVertexArray(draw.vao);for(const [name,size] of [['aLocal',3],['aPosition',3],['aUV',2],['aColor',4]]){const location=gl.getAttribLocation(p,name);if(location<0)continue;const b=gl.createBuffer();this.resources.buffers.push(b);draw.buffers[name]={b,data:new Float32Array(node.local_positions.length*size)};gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,node.local_positions.length*size*4,gl.DYNAMIC_DRAW);gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,size,gl.FLOAT,false,0,0);}gl.bindVertexArray(null);return draw;});
    this.surfaceTextures={};this.surfaceVersions={};
    for(const name of ['background','frameOverlay','rebornOverlay']){
      const texture=gl.createTexture();this.resources.textures.push(texture);this.surfaceTextures[name]=texture;
      gl.bindTexture(gl.TEXTURE_2D,texture);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    }
    this.backgroundTexture=this.surfaceTextures.background;
    this.bgVAO=gl.createVertexArray();this.resources.vaos.push(this.bgVAO);gl.bindVertexArray(this.bgVAO);this.buffer(this.bgProgram,'aPosition',[[-1,-1],[1,-1],[-1,1],[-1,1],[1,-1],[1,1]],2);gl.bindVertexArray(null);
    // RGBA16F blending is part of EXT_color_buffer_float. EXT_float_blend
    // is required only for 32-bit floating targets, which this renderer avoids.
    this.floatComposite=!!gl.getExtension('EXT_color_buffer_float');
    this.resolveProgram=program(gl,bgVertex,resolveFragment);this.resources.programs.push(this.resolveProgram);this.resolveVAO=gl.createVertexArray();this.resources.vaos.push(this.resolveVAO);gl.bindVertexArray(this.resolveVAO);this.buffer(this.resolveProgram,'aPosition',[[-1,-1],[1,-1],[-1,1],[-1,1],[1,-1],[1,1]],2);gl.bindVertexArray(null);this.floatTexture=gl.createTexture();this.resources.textures.push(this.floatTexture);this.floatFramebuffer=gl.createFramebuffer();this.resources.framebuffers.push(this.floatFramebuffer);this.resizeComposite();
    }catch(error){this.destroy();throw error;}
  }
  buffer(p,name,values,size){const gl=this.gl,location=gl.getAttribLocation(p,name);if(location<0)return;const b=gl.createBuffer();this.resources.buffers.push(b);gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(values.flatMap(v=>v.slice(0,size))),gl.STATIC_DRAW);gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,size,gl.FLOAT,false,0,0);}
  makeDraw(node,kind,p=this.program){const gl=this.gl,vao=gl.createVertexArray();this.resources.vaos.push(vao);gl.bindVertexArray(vao);for(const [name,key,size] of [['aPosition','positions',3],['aLocal','local_positions',3],['aNormal','normals',3],['aUV','uv0',2],['aUV1','uv1',2],['aColor','colors',4]])this.buffer(p,name,node[key],size);const b=gl.createBuffer();this.resources.buffers.push(b);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,b);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(node.triangles.flat()),gl.STATIC_DRAW);gl.bindVertexArray(null);return {node,kind,vao,count:node.triangles.length*3};}
  setEffects(effects){this.effects={...effects};return this;}
  setPaused(paused){this.paused=Boolean(paused);return this;}
  resizeComposite(){const gl=this.gl;gl.bindTexture(gl.TEXTURE_2D,this.floatTexture);const allocate=()=>gl.texImage2D(gl.TEXTURE_2D,0,this.floatComposite?gl.RGBA16F:gl.RGBA8,this.canvas.width,this.canvas.height,0,gl.RGBA,this.floatComposite?gl.HALF_FLOAT:gl.UNSIGNED_BYTE,null);allocate();gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.bindFramebuffer(gl.FRAMEBUFFER,this.floatFramebuffer);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.floatTexture,0);if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){this.floatComposite=false;allocate();if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw new Error('Native composite framebuffer incomplete');}this.compositeSize=[this.canvas.width,this.canvas.height];gl.bindFramebuffer(gl.FRAMEBUFFER,null);}
  drawSurface(name,image,version=0){
    const gl=this.gl,previous=this.surfaceVersions[name];
    gl.disable(gl.CULL_FACE);gl.useProgram(this.bgProgram);gl.bindVertexArray(this.bgVAO);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.surfaceTextures[name]);
    if(previous?.image!==image||previous.version!==version){
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      this.surfaceVersions[name]={image,version};
    }
    gl.blendFuncSeparate(gl.ONE,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(gl.getUniformLocation(this.bgProgram,'uMain'),0);gl.drawArrays(gl.TRIANGLES,0,6);
  }
  render(timeSeconds,{effects=this.effects,background,frameOverlay,rebornOverlay,backgroundVersion=0,clearColor=[0,0,0,0],seed=0,windTimeSeconds,timewarpTimeSeconds}={}){
    this.hasBackground=!!background;
    this.fastWind=!!effects.megaWindfury;
    // The frame and effect meshes already share the same actor coordinates.
    // Fitting their alpha bounds a second time stretched the dome over the rim.
    this.stealthTransform=this.assets.data.stealth_state_transforms?.[effects.golden?'gold':'normal']??[1,1,0,0];
    if(this.destroyed)throw new Error('Renderer was destroyed');if(!Number.isFinite(timeSeconds))throw new TypeError('timeSeconds must be finite');
    const gl=this.gl;if(gl.isContextLost())throw new Error('Native keyword WebGL context lost');const time=this.paused?this.lastTime:timeSeconds;if(!this.paused)this.lastTime=time;
    if(this.canvas.width!==this.compositeSize[0]||this.canvas.height!==this.compositeSize[1])this.resizeComposite();gl.bindFramebuffer(gl.FRAMEBUFFER,this.floatFramebuffer);
    gl.viewport(0,0,this.canvas.width,this.canvas.height);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.clearColor(...clearColor);gl.clear(gl.COLOR_BUFFER_BIT);
    if(background)this.drawSurface('background',background,backgroundVersion);
    gl.useProgram(this.program);gl.enable(gl.BLEND);gl.uniform1i(this.uniforms.uMain,0);gl.uniform1i(this.uniforms.uSecond,1);gl.uniform1f(this.uniforms.uTime,time);gl.uniform3fv(this.uniforms.uLighting,this.lighting);
    // The portrait receives Stealth. The frame must stay visible above it.
    if(effects.stealth){this.draw(this.draws.Stealth[1],time,seed);this.draw(this.draws.Stealth[0],time,seed);}
    if(frameOverlay)this.drawSurface('frameOverlay',frameOverlay,backgroundVersion);
    if(effects.timewarp)this.drawTimewarp(Number.isFinite(timewarpTimeSeconds)?timewarpTimeSeconds:time,seed);
    if(effects.handLock)for(const draw of this.handLockDraws)this.drawCommon(draw,time,'lock-birth');
    // Match the frame bake's +Y view: underlay is farther away than EdgeGlow.
    if(effects.reborn){this.draw(this.draws.Reborn[1],time,seed);this.draw(this.draws.Reborn[0],time,seed);for(const fragment of this.draws.Reborn.slice(2))this.draw(fragment,time,seed);}
    // Only the premium frame's foreground leaves sit in front of the dome.
    if(rebornOverlay)this.drawSurface('rebornOverlay',rebornOverlay,backgroundVersion);
    if(this.supportedEffects.includes('darkGift')&&(effects.darkGift||effects.darkGifts?.length))this.drawParticles(time,seed);
    if(effects.shieldState&&this.supportedEffects.includes('empoweredShield')){for(const i of [6,4,3,5]){const d=this.draws.Shield[i];i===6?this.drawCommon(d,time,'full'):this.draw(d,time,seed,'full');}if(effects.shieldState!=='full')for(const i of [7,8])this.drawCommon(this.draws.Shield[i],time,effects.shieldState);}
    else if(effects.divineShield&&!effects.shieldState)for(const i of [1,0,2])this.draw(this.draws.Shield[i],time,seed);
    const windTime=Number.isFinite(windTimeSeconds)?windTimeSeconds:time;
    if(effects.windfury||effects.megaWindfury)for(const [i,d] of this.draws.Windfury.entries())if(this.fastWind||i===0||windTime>=.2)this.draw(d,windTime-(this.fastWind||i===0?0:.2),seed);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.useProgram(this.resolveProgram);gl.bindVertexArray(this.resolveVAO);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.floatTexture);gl.uniform1i(gl.getUniformLocation(this.resolveProgram,'uMain'),0);gl.drawArrays(gl.TRIANGLES,0,6);
    gl.bindVertexArray(null);return this.canvas;
  }
  setupParticles(){
    this.particleDraw=this.makeDraw(this.assets.data.DarkGift[0],8,this.commonPrograms.get(this.assets.data.DarkGift[0].material.name).p);this.particleDraw.commonDraw=this.particleDraw;
    const gl=this.gl,p=this.commonPrograms.get(this.assets.data.DarkGift[0].material.name).p;this.particleBuffers={};gl.bindVertexArray(this.particleDraw.vao);
    for(const [name,size] of [['aLocal',3],['aPosition',3],['aUV',2],['aColor',4]]){const location=gl.getAttribLocation(p,name);if(location<0)continue;const b=gl.createBuffer();this.resources.buffers.push(b);this.particleBuffers[name]={b,size,data:new Float32Array(size*4)};gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,size*4*4,gl.DYNAMIC_DRAW);gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,size,gl.FLOAT,false,0,0);}gl.bindVertexArray(null);
  }
  drawParticles(time,seed){
    if(!this.particleDraw)return;const data=this.assets.data.darkgift_particle,ps=data.modules,initial=ps.InitialModule,rate=ps.EmissionModule.rateOverTime.scalar,maxAge=initial.startLifetime.scalar,gl=this.gl;
    const last=Math.floor(time*rate);for(let id=Math.floor((time-maxAge)*rate);id<=last;id++){
      const age=time-id/rate,r=c=>random(seed,id,c),life=minMax(initial.startLifetime,0,r(0));if(age<0||age>=life)continue;const u=age/life,s=minMax(initial.startSize,0,r(1))*minMax(ps.SizeModule.curve,u,r(2));
      const pos=particleOrigin(data,r(3),r(4));
      const center=data.emitter_center??[0,0,0],dx=pos[0]-center[0],dz=pos[2]-center[2],radial=life*minMaxIntegral(ps.VelocityModule.radial,u,r(6)),distance=Math.hypot(dx,dz),dir=distance?[dx/distance,dz/distance]:[0,1];pos[0]+=radial*dir[0];pos[2]+=radial*dir[1]-life*minMaxIntegral(ps.VelocityModule.y,u,r(7));
      const angle=minMax(initial.startRotation,0,r(8))*(r(9)<initial.randomizeRotationDirection?-1:1)+age*minMax(ps.RotationModule.curve,u,r(10)),cs=Math.cos(angle),sn=Math.sin(angle),tile=Math.floor(minMax(ps.UVModule.frameOverTime,u,r(11))*ps.UVModule.tilesX*ps.UVModule.tilesY),tx=tile%ps.UVModule.tilesX,ty=Math.floor(tile/ps.UVModule.tilesX);
      const color=gradient(ps.ColorModule.gradient.maxGradient,u),start=initial.startColor,colRand=r(12);for(let j=0;j<4;j++)color[j]*=start.minColor['rgba'[j]]*(1-colRand)+start.maxColor['rgba'[j]]*colRand;
      for(let i=0;i<4;i++){const qx=(i%2-.5)*s,qz=(Math.floor(i/2)-.5)*s,world=[pos[0]+qx*cs-qz*sn,pos[1],pos[2]+qx*sn+qz*cs];for(const k of ['aLocal','aPosition'])this.particleBuffers[k]?.data.set(world,i*3);this.particleBuffers.aUV?.data.set([(tx+i%2)/ps.UVModule.tilesX,(ty+Math.floor(i/2))/ps.UVModule.tilesY],i*2);this.particleBuffers.aColor?.data.set(color,i*4);}
      gl.bindVertexArray(this.particleDraw.vao);for(const {b,data:array} of Object.values(this.particleBuffers)){gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferSubData(gl.ARRAY_BUFFER,0,array);}this.drawCommon(this.particleDraw,time);
    }
  }
  drawTimewarp(time,seed){
    const gl=this.gl;
    for(const [index,draw] of (this.timewarpDraws??[]).entries()){
      const n=draw.node,m=n.emitter_matrix;
      for(const particle of timewarpParticles(n,time,seed+index/13)){
        const {position,size,angles,color,tile,tiles}=particle;
        for(let i=0;i<n.local_positions.length;i++){
          let local=rotateParticle(n.local_positions[i].map((v,j)=>v*size[j]),angles);
          // View-aligned star billboards live in the board's XZ plane. Local
          // billboards and the 640-triangle sand mesh retain native transforms.
          if(n.render_alignment===0)local=[local[0],0,local[1]];
          const world=m.slice(0,3).map(row=>row[0]*(local[0]+position[0])+row[1]*(local[1]+position[1])+row[2]*(local[2]+position[2])+row[3]);
          for(const key of ['aLocal','aPosition'])draw.buffers[key]?.data.set(world,i*3);
          draw.buffers.aUV?.data.set([(tile%tiles[0]+n.uv0[i][0])/tiles[0],(Math.floor(tile/tiles[0])+n.uv0[i][1])/tiles[1]],i*2);
          draw.buffers.aColor?.data.set(color.map((v,j)=>v*n.colors[i][j]),i*4);
        }
        gl.bindVertexArray(draw.vao);for(const {b,data} of Object.values(draw.buffers)){gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferSubData(gl.ARRAY_BUFFER,0,data);}
        if(draw.commonDraw)this.drawCommon(draw,time);else this.draw(draw,time,seed);
      }
    }
  }
  values(node,time,state){
    const m=node.material,values={...Object.fromEntries(Object.entries(m.floats).map(([k,v])=>[k,[v]])),...Object.fromEntries(Object.entries(m.colors).map(([k,v])=>[k,rgba(v)])),...Object.fromEntries(Object.entries(m.textures).map(([k,v])=>[k+'_ST',st(v)]))};
    if(!state)Object.assign(values,this.assets.data.shield_fsm_settled?.[node.path.split('/').at(-1)]);
    const clip=this.assets.data.handlock_clips?.[state]??this.assets.data.shield_clips?.[state];if(clip)for(const b of clip.bindings){if(!b.resolved_property||!b.resolved_path||!node.path.endsWith('/'+b.resolved_path))continue;const v=streamedValue(clip,b.channel_start,time);if(b.resolved_property==='m_Enabled'){if(v<.5)return null;}else{if(!values[b.resolved_property])values[b.resolved_property]=[0,0,0,0];values[b.resolved_property][b.component??0]=v;}}
    return values;
  }
  draw(draw,time,seed,state){
    const gl=this.gl,{node:n,kind}=draw,m=n.material,V=this.values(n,time,state);if(!V)return;const f=Object.fromEntries(Object.entries(V).map(([k,v])=>[k,v[0]])),C=Object.fromEntries(Object.entries(V).map(([k,v])=>[k,Object.fromEntries('rgba'.split('').map((c,i)=>[c,v[i]]))])),P=new Float32Array(32),put=(i,v)=>P.set(v,i*4),T=V._MainTex_ST??[1,1,0,0],color=rgba(C._Color);let tint=color;
    if(kind===0){put(0,[f._ScrollGMaskX,f._ScrollGMaskY,f._ScrollModX,f._ScrollModY]);put(1,[f._ScaleModX,f._ScaleModY,f._ScaleMainX,0]);put(2,[f._ScrollMainX,f._ScrollMainY,f._UVOffsetMainU,f._UVOffsetMainV]);put(3,[f._UVOffsetModMaskU,f._UVOffsetModMaskV,f._ScaleMaskX,f._ScaleMaskY]);put(4,[seed,f._ScrollMaskX,f._ScrollMaskY,0]);put(5,[f._Intensity,f._LightingBlend,f._ModIntensity,f._MaskModIntensity]);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);}
    if(kind===1)gl.blendFuncSeparate(gl.DST_COLOR,gl.ZERO,gl.ZERO,gl.ONE);
    if(kind===2){const idx=this.draws.Windfury.indexOf(draw),clip=this.assets.data.wind_clips[idx],t=((time%clip.duration)+clip.duration)%clip.duration;const value=k=>hermite(clip.curves[k],t);T[1]=value('_MainTex.scale.y');for(let i=0;i<3;i++)color[i]=value('_Color.'+'rgb'[i]);put(0,[value('_UScroll'),f._VScroll,f._FresnelWidth,f._Intensity]);put(1,[f._LightingBlend,f._FresnelIntensity,0,0]);put(2,[...rgba(C._FresnelColor).slice(0,3),f._FresnelAlpha]);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE,gl.ZERO,gl.ONE);}
    if(kind===3){put(0,[f._RotPivotX,f._RotPivotY,f._ScaleX,f._ScaleY]);const clip=this.assets.data.reborn_clip,b=clip.bindings.find(b=>b.resolved_path==='Shatter/mesh_EdgeGlow'&&b.resolved_property==='_Intensity');put(1,[f._RotSpeed,streamedValue(clip,b.channel_start,time),f._FxIntensity,f._LightingBlend]);gl.blendFuncSeparate(gl.ONE,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);}
    if(kind===4){tint=rgba(C._TintColor);const clip=this.assets.data.reborn_clip,b=clip.bindings.find(b=>b.resolved_path==='Shatter/mesh_EdgeGlow_Underlay'&&b.resolved_property==='_AlphaIntensity');put(0,[f._Intensity,streamedValue(clip,b.channel_start,time),f._LightingBlend,0]);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);}
    if(kind>=9){
      const clip=this.assets.data.reborn_clip,bindings=clip.bindings.filter(b=>b.resolved_path&&n.path.endsWith('/'+b.resolved_path));
      const value=(key,fallback)=>{const b=bindings.find(b=>b.resolved_property===key);return b?streamedValue(clip,b.channel_start,time):fallback;};
      const rotation=bindings.find(b=>b.resolved_property==='localEulerAnglesRaw');
      gl.useProgram(this.program);gl.uniform3fv(this.uniforms.uEuler,rotation?[0,1,2].map(i=>streamedValue(clip,rotation.channel_start+i,time)):[0,0,0]);
      this.vec4Array(this.program,'uTransform[0]',new Float32Array(n.world_matrix.flat()));
      put(0,[f._UScroll,f._VScroll,value('_FresnelWidth',f._FresnelWidth),value('_Intensity',f._Intensity)]);
      put(1,[f._LightingBlend,f._FresnelIntensity,0,0]);put(2,[...rgba(C._FresnelColor).slice(0,3),f._FresnelAlpha]);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE,gl.ZERO,gl.ONE);
    }
    if(kind===8)gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE,gl.ZERO,gl.ONE);
    if(kind===5)gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    if(kind===6){tint=rgba(C._TintColor);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE,gl.ZERO,gl.ONE);}
    if(kind===7){put(0,[f._ScrollX,f._ScrollY,f._ScaleX,f._ScaleY]);put(1,[f._Intensity,f._FxIntensity,f._LightingBlend,0]);gl.blendFuncSeparate(gl.ONE,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);}
    gl.useProgram(this.program);gl.uniform1i(this.uniforms.uMain,0);gl.uniform1i(this.uniforms.uSecond,1);gl.uniform1f(this.uniforms.uTime,time);gl.uniform3fv(this.uniforms.uLighting,this.lighting);
    gl.uniform1i(this.uniforms.uKind,kind);this.vec4Array(this.program,'uP[0]',P);gl.uniform4fv(this.uniforms.uST,T);gl.uniform4fv(this.uniforms.uColor,tint);gl.uniform3fv(this.uniforms.uCameraLocal,localCamera(n,this.cameraPosition));
    // Only apply the Stealth prefab's actual regular-state transform. Reborn
    // has no premium/normal sizing branch and retains the original mesh size.
    gl.uniform4fv(this.uniforms.uRegistration,kind<2?this.stealthTransform:[1,1,0,0]);
    // Native Stealth and both Fresnel shaders use Cull Back. Unity meshes
    // viewed from +Y project clockwise here; drawing their backs produces
    // the fixed upper-left wind wedge and doubles the Reborn shard lighting.
    if(kind<=2||kind>=9){gl.enable(gl.CULL_FACE);gl.frontFace(gl.CW);gl.cullFace(gl.BACK);}else gl.disable(gl.CULL_FACE);
    if(kind===0){gl.activeTexture(gl.TEXTURE0+2);gl.bindTexture(gl.TEXTURE_2D,this.backgroundTexture);gl.uniform1i(this.uniforms.uCoverage,2);gl.uniform3fv(this.uniforms.uViewport,[this.canvas.width,this.canvas.height,this.hasBackground?1:0]);}
    for(const [unit,key] of [[0,'_MainTex'],[1,kind===0?'_MaskTex':'_FxTex']]){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,kind===2&&unit===0&&this.fastWind?this.fastWindTexture:this.textures.get(m.textures[key]?.file)??this.textures.values().next().value);}
    gl.bindVertexArray(draw.vao);gl.drawElements(gl.TRIANGLES,draw.count,gl.UNSIGNED_SHORT,0);
  }
  drawCommon(draw,time,state){
    const gl=this.gl,n=draw.node,entry=this.commonPrograms.get(n.material.name);if(!entry)return;
    gl.disable(gl.CULL_FACE);
    if(!draw.commonDraw)draw.commonDraw=this.makeDraw(n,8,entry.p);
    const {p,descriptor}=entry,m=n.material,nodeValues=this.values(n,time,state);if(!nodeValues)return;const values={...descriptor.defaults,...nodeValues};
    const global=new Float32Array(83*4);global.set([time/20,time,time*2,time*3],15*4);
    const world=new Float32Array(30*4);for(let c=0;c<4;c++)for(let r=0;r<4;r++)world[c*4+r]=n.world_matrix[r][c];
    const mat=(stage)=>{const result=new Float32Array(32*4);for(const [key,b] of Object.entries(descriptor.stages[stage].bindings)){const v=values[key]??[0,0,0,0];result.set(v.slice(0,b.dim),b.offset/4);}return result;};
    gl.useProgram(p);this.vec4Array(p,'cb0[0]',global);this.vec4Array(p,'cb1[0]',world);this.vec4Array(p,'cb2[0]',mat('vertex'));
    // The pixel material buffer shares the cb1 GLSL name with vertex world.
    // Programs use stage-prefixed buffers generated by build_commonfx.py.
    this.vec4Array(p,'pixelCb1[0]',mat('fragment'));
    for(const [unit,key] of [[0,'_MainTex'],[1,'_SecondTex'],[2,'_LookupTex']]){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D,this.textures.get(m.textures[key]?.file)??this.textures.values().next().value);gl.uniform1i(gl.getUniformLocation(p,'t'+unit),unit);}
    const blend={0:gl.ZERO,1:gl.ONE,2:gl.DST_COLOR,3:gl.SRC_COLOR,4:gl.ONE_MINUS_DST_COLOR,5:gl.SRC_ALPHA,6:gl.ONE_MINUS_SRC_COLOR,7:gl.DST_ALPHA,8:gl.ONE_MINUS_DST_ALPHA,9:gl.SRC_ALPHA_SATURATE,10:gl.ONE_MINUS_SRC_ALPHA},factor=s=>blend[s.name&&s.name!=='<noninit>'?values[s.name]?.[0]:s.val],src=factor(descriptor.blend.srcBlend),dst=factor(descriptor.blend.destBlend);gl.blendFuncSeparate(src,dst,dst===gl.ONE?gl.ZERO:gl.ONE,dst===gl.ONE?gl.ONE:gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(draw.commonDraw.vao);gl.drawElements(gl.TRIANGLES,draw.count,gl.UNSIGNED_SHORT,0);
  }
  vec4Array(p,name,data){const gl=this.gl;this.arraySizes??=new Map();if(!this.arraySizes.has(p)){const sizes=new Map();for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++){const a=gl.getActiveUniform(p,i);sizes.set(a.name,a.size);}this.arraySizes.set(p,sizes);}const size=this.arraySizes.get(p).get(name);if(size)gl.uniform4fv(gl.getUniformLocation(p,name),data.subarray(0,size*4));}
  destroy(){if(this.destroyed)return;const gl=this.gl;for(const b of this.resources.buffers)gl.deleteBuffer(b);for(const t of this.resources.textures)gl.deleteTexture(t);for(const v of this.resources.vaos)gl.deleteVertexArray(v);for(const p of this.resources.programs)gl.deleteProgram(p);for(const f of this.resources.framebuffers)gl.deleteFramebuffer(f);this.destroyed=true;}
}

globalThis.NativeKeywordRenderer=NativeKeywordRenderer;
})();
