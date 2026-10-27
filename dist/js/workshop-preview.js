/* A disposable page adapter reuses the real room renderers, with no account or
   tournament connection. Its sample people and scores stay in this iframe. */
import {ui,actions} from './tournament/runtime.js';
import {seatsMarkup,playerNameMarkup,vacantSeatRecord} from './tournament/seats.js';
import {leaderboardMarkup,profileNameMarkup} from './tournament/room-header.js';
import {finishedMarkup} from './tournament/settlement.js';

export const previewSlots = Object.freeze([
  {id:'seat',label:'入座背景',width:360},
  {id:'leaderboard-long',label:'积分榜长条',width:840},
  {id:'leaderboard-short',label:'积分榜短条',width:360},
  {id:'champion',label:'结算第一名大图',width:840},
]);
const knownSlot = id => previewSlots.some(slot => slot.id === id);
const escape = value => String(value ?? '').replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const pngPrefix = 'data:image/png;base64,';
function pngUrl(source) {
  if (!source.startsWith(pngPrefix)) return false;
  const encoded = source.slice(pngPrefix.length);
  if (!encoded.length || encoded.length > 2796204 || encoded.length % 4 || !/^[a-z\d+/]+={0,2}$/i.test(encoded)) return false;
  const bytes = encoded.length / 4 * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
  if (bytes > 2 * 1024 * 1024) return false;
  let raw;
  try { raw = atob(encoded); } catch { return false; }
  if (!raw.startsWith('\x89PNG\r\n\x1a\n')) return false;
  // Local drafts can reach the preview before the server validates them.
  // Ignore animated PNGs here too, and let the browser decode static pixels.
  for (let offset=8;offset+12<=raw.length;) {
    const size = (raw.charCodeAt(offset) * 0x1000000 + (raw.charCodeAt(offset+1)<<16) + (raw.charCodeAt(offset+2)<<8) + raw.charCodeAt(offset+3));
    const type = raw.slice(offset+4,offset+8);
    if (['acTL','fcTL','fdAT'].includes(type) || size > raw.length-offset-12) return false;
    offset += size+12;
  }
  return true;
}
export function normalizePreviewImages(images) {
  if (!Array.isArray(images) || images.length > 4) return new Map();
  const result = new Map();
  for (const item of images) {
    if (!item || !knownSlot(item.slot) || result.has(item.slot)) continue;
    const source = item.dataUrl || item.url;
    if (typeof source !== 'string') continue;
    if (/^\/api\/discussions\/images\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(source) || pngUrl(source)) result.set(item.slot,source);
  }
  return result;
}
export function acceptsPreviewMessage(event, parent, origin) {
  return event.source === parent && event.origin === origin && event.data?.type === 'zoo:workshop-preview';
}
function setupFixture() {
  const players=[{id:'preview-one',name:'预览园长#1000',seat:1,number:1,membership:'active'},
    {id:'preview-two',name:'同行园长#2000',seat:2,number:2,membership:'active'}];
  ui.session={name:players[0].name,role:'player'};
  ui.room={phase:'lobby',players,roundNumber:4,plannedRounds:5,rounds:[{},{},{}],winnerIds:[players[0].id],totals:{'preview-one':24,'preview-two':18},baseScores:[8,6,4,2,1,0,-1,-2],current:{bans:{},picks:{}}};
  ui.battleTagRules={isValid:()=>true};
  Object.assign(actions,{
    escapeHTML:escape,profileNameMarkup,playerNameMarkup,vacantSeatRecord,
    myPlayer:()=>players[0],isJudge:()=>false,isSeated:player=>player?.membership==='active',
    playerBattleTagCopyMarkup:()=>'',playerBattleTagHintMarkup:()=>'',competitivePeople:()=>[...players],
    competitionOrder:(a,b)=>ui.room.totals[b.id]-ui.room.totals[a.id],standingPreviewActive:()=>false,
    standingStats:id=>({total:ui.room.totals[id],highest:8,last:id===players[0].id?8:6}),
    competitionPlace:player=>players.findIndex(value=>value.id===player.id)+1,competitionTied:()=>false,
    animalHistoryMarkup:()=>'',godPanelAvailable:()=>false,playerName:id=>players.find(player=>player.id===id)?.name||'预览园长',
  });
}
export function previewMarkup(slot) {
  if (!knownSlot(slot)) return '';
  setupFixture();
  if (slot==='seat') return `<section class="panel seat-phase">${seatsMarkup()}</section>`;
  if (slot==='champion') return finishedMarkup();
  return leaderboardMarkup();
}

function initialize() {
  const regions=document.getElementById('workshop-preview-regions');
  if (!regions) return;
  let single=location.hash.slice(1), one=knownSlot(single);
  if (one) document.documentElement.dataset.workshopSingle=single;
  let slots=one?previewSlots.filter(slot=>slot.id===single):previewSlots;
  let images=new Map(),example=false,generation=0;
  function scale() {
    for (const viewport of regions.querySelectorAll('.workshop-preview-viewport')) {
      const scene=viewport.firstElementChild, width=Number(scene.dataset.width), height=scene.scrollHeight;
      const factor=Math.min(1,viewport.clientWidth/width,...(one?[viewport.clientHeight/height]:[]));
      scene.style.transform=`scale(${factor})`;
      scene.style.left=one?`${Math.max(0,(viewport.clientWidth-width*factor)/2)}px`:'0';
      scene.style.top=one?`${Math.max(0,(viewport.clientHeight-height*factor)/2)}px`:'0';
      if (!one) viewport.style.height=`${Math.ceil(height*factor)}px`;
    }
  }
  function render() {
    const version=++generation;
    regions.innerHTML=slots.map(slot=>`<section class="workshop-preview-region" data-workshop-region="${slot.id}"><header class="workshop-preview-label"><h2>${slot.label}</h2><p>${images.has(slot.id)?'使用投稿图片':example?'星空之神 · 正式页面效果':'未提供图片 · 默认外观'}</p></header><div class="workshop-preview-viewport"><div class="workshop-preview-scene" data-width="${slot.width}" style="width:${slot.width}px" inert>${previewMarkup(slot.id)}</div></div></section>`).join('');
    for (const region of regions.querySelectorAll('[data-workshop-region]')) {
      const id=region.dataset.workshopRegion;
      if (id==='seat') {
        region.querySelectorAll('.seat-card').forEach((card,index)=>{if(index)card.remove();});
      } else if (id.startsWith('leaderboard')) {
        region.querySelectorAll('.leaderboard>li').forEach((row,index)=>{if(index)row.remove();});
      }
      const target=region.querySelector(id==='seat'?'.seat-card':id==='champion'?'.champion-panel':'.leaderboard>li');
      const source=images.get(id);
      if (source) {
        target.classList.add('workshop-uploaded-surface');
        target.style.backgroundImage=`url("${source}")`;
        target.style.backgroundSize='cover';target.style.backgroundPosition='center';target.style.backgroundRepeat='no-repeat';
        const image=new Image();
        image.onerror=()=>{
          if (version!==generation) return;
          for (const property of ['background-image','background-size','background-position','background-repeat']) target.style.removeProperty(property);
          target.classList.remove('workshop-uploaded-surface');
          region.querySelector('.workshop-preview-label p').textContent='图片无法载入 · 默认外观';
          const warning=document.createElement('p');warning.className='workshop-preview-image-failed';warning.textContent='图片无法载入，暂显示默认外观。';region.append(warning);scale();
        };
        image.src=source;
      } else if (example && globalThis.ZooDimensionalIdentity) {
        const effect=globalThis.ZooDimensionalIdentity;
        target.classList.add('dimensional-identity');
        target.insertAdjacentHTML('afterbegin',effect.ornamentMarkup(id==='champion'?'champion':id==='seat'?'seat':'leaderboard'));
        target.querySelectorAll('.profile-name-link').forEach(link=>{link.innerHTML=effect.nameMarkup(link.textContent);});
        effect.updateOrbitCount(target,id==='champion'?'champion':id==='seat'?'seat':'leaderboard');
      }
    }
    for (const control of regions.querySelectorAll('button,input,select,textarea')) control.disabled=true;
    scale();
  }
  addEventListener('message',event=>{
    if (!acceptsPreviewMessage(event,parent,location.origin)) return;
    images=normalizePreviewImages(event.data.images);
    example=event.data.example===true;
    if (['light','dark'].includes(event.data.theme)) document.documentElement.dataset.theme=event.data.theme;
    render();
  });
  addEventListener('resize',scale);
  addEventListener('hashchange',()=>{
    single=location.hash.slice(1);one=knownSlot(single);
    if (one) document.documentElement.dataset.workshopSingle=single;
    else delete document.documentElement.dataset.workshopSingle;
    slots=one?previewSlots.filter(slot=>slot.id===single):previewSlots;
    render();
  });
  globalThis.ZooDimensionalIdentity?.applySettings(document.body,{palette:'violet',period:8,intensity:100});
  render();
  if (parent!==window) parent.postMessage({type:'zoo:workshop-preview-ready'},location.origin);
}
if (typeof document!=='undefined') initialize();
