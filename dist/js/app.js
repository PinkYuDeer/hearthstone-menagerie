const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const roleGrid=document.getElementById('role-grid');
const roleAuthor=r=>window.ZOO_ANIMAL_HISTORY?.[r.id]?.author;
const roleOptimizer=r=>window.ZOO_ANIMAL_HISTORY?.[r.id]?.optimizer;
function roleCredit(person,label,kind,id){
  const confirmed=person?.status==='confirmed'&&person.name&&person.name!=='待确认';
  const text=escapeHTML(person?.name||'待确认'),description=escapeHTML(person?.description||`${label}尚待确认`);
  const name=window.ZooAnimalCredits?.render(person,id,kind)||(confirmed?`<a class="role-author" data-credit="${kind}" href="/p/${encodeURIComponent(person.name)}" title="${description}">${text} <span aria-hidden="true">↗</span></a>`:`<span class="role-author" data-credit="${kind}" title="${description}">${text}</span>`);
  return `<p class="role-credit"><span>${label}：</span>${name}</p>`;
}
const showRoleOptimizer=r=>{
  const author=roleAuthor(r),optimizer=roleOptimizer(r);
  return !optimizer?.sameAsAuthor&&optimizer?.status==='confirmed'&&optimizer.name&&optimizer.name!=='待确认'&&optimizer.name.trim().normalize('NFC')!==String(author?.name||'').trim().normalize('NFC');
};
const roleAuthorLine=(r,includeOptimizer=false)=>`<div class="role-credits${includeOptimizer?' role-back-credits':''}">${roleCredit(roleAuthor(r),'原创作者','author',r.id)}${includeOptimizer&&showRoleOptimizer(r)?roleCredit(roleOptimizer(r),'最终优化者','optimizer',r.id):''}</div>`;
const roleEffect=r=>r.effectGroups?r.effectGroups.map(part=>`<span class="effect-group">${escapeHTML(part)}</span>`).join(''):escapeHTML(r.effect);
const roleRules=r=>`<span class="skill-label">${escapeHTML(r.skill)}</span>${r.rules.split('\n').map(rule=>`<p>${escapeHTML(rule)}</p>`).join('')}${r.note?`<p class="rule-note">${escapeHTML(r.note)}</p>`:''}`;
// The role catalog supplies recent release badges and ordering; timings keep numeric flow order.
const roleBadge=r=>r.status?`<span class="role-badge ${r.status==='新角色'?'new':r.status==='已重做'?'reworked':r.status==='已调整'?'adjusted':''}">${escapeHTML(r.status)}</span>`:'';
roleGrid.innerHTML=window.ZOO_ROLES.map(r=>`<article class="role-card animal-platform" id="role-${r.id}" data-animal="${r.id}" tabindex="-1" aria-label="${escapeHTML(r.name)}角色卡"><div class="platform-turn"><div class="platform-front"><div class="role-meta"><span class="role-index">${String(r.id).padStart(2,'0')}</span>${roleBadge(r)}</div><h3 class="role-name"><a href="/animal.html?id=${r.id}">${escapeHTML(r.name)}</a></h3><p class="role-subtitle">${escapeHTML(r.title)}</p>${roleAuthorLine(r)}<p class="role-effect${r.effectGroups?' role-effect-grouped':''}">${roleEffect(r)}</p><p class="role-brief">${escapeHTML(r.brief)}</p><div class="role-bottom"><span class="role-when"><small>发动时机</small>${escapeHTML(r.when)}</span><button class="role-toggle" type="button" aria-expanded="false" aria-controls="role-back-${r.id}" aria-label="翻看${escapeHTML(r.name)}的完整技能">完整技能 <span aria-hidden="true">↻</span></button></div></div><div class="platform-back" id="role-back-${r.id}" aria-hidden="true" inert><div class="role-back-scroll" tabindex="0" role="region" aria-label="${escapeHTML(r.name)}完整技能" title="点击查看图鉴"><div class="role-back-heading"><span class="role-index">${String(r.id).padStart(2,'0')}</span><h3><a href="/animal.html?id=${r.id}">${escapeHTML(r.name)}</a></h3>${roleBadge(r)}</div><p class="role-back-timing"><span>发动时机</span>${escapeHTML(r.when)}</p>${roleAuthorLine(r,true)}<div class="role-rules">${roleRules(r)}</div></div></div></div></article>`).join('');
const timings=window.ZOO_TIMINGS||[{title:'开局前指定',ids:[3,4],note:'目标在对局开始前确定，效果在对局结束时结算。'},{title:'第 10 回合起',ids:[1],note:'第 10 回合准备阶段开始后，可向裁判申请。'},{title:'淘汰出局时',ids:[2],note:'位于前 3 名时不可发动。'}];
const timingList=document.getElementById('timing-list');
if(timingList)timingList.innerHTML=timings.map((t,i)=>`<article class="timing-row"><div class="timing-heading"><span class="timing-index">${String(i+1).padStart(2,'0')}</span><h3>${escapeHTML(t.title)}</h3></div><div><div class="timing-roles">${t.ids.map(id=>{const r=window.ZOO_ROLES.find(x=>x.id===id);return `<a class="timing-link" href="#role-${id}">${escapeHTML(r.name)} <span>${escapeHTML(r.skill)}</span></a>`;}).join('')}</div>${t.note?`<p class="timing-note">${escapeHTML(t.note)}</p>`:''}</div></article>`).join('');

function animalInteractionMarkup(role){
  const id=escapeHTML(role.id),name=escapeHTML(role.name);
  const rules=Array.isArray(role.interactions)?role.interactions:[];
  return `<details class="animal-interaction-item" id="animal-interaction-${id}"><summary><span class="interaction-identity"><span class="interaction-index">${role.id==='god'?'GOD':String(role.id).padStart(2,'0')}</span><strong>${name}</strong><span class="interaction-skill">${escapeHTML(role.skill)}</span></span><span class="interaction-toggle" aria-hidden="true">+</span></summary><div class="interaction-body"><ul>${rules.map(rule=>`<li>${escapeHTML(rule)}</li>`).join('')}</ul><div class="interaction-links"><a href="${role.id==='god'?'#god-role':`#role-${id}`}">查看${name}技能 ↗</a>${Number(role.id)===12?'<a href="#reflection-rules">臭鼬反弹 · 逐动物规则表 ↗</a>':''}</div></div></details>`;
}
const animalInteractionList=document.getElementById('animal-interaction-list');
if(animalInteractionList)animalInteractionList.innerHTML=[...window.ZOO_ROLES].sort((a,b)=>a.id-b.id).concat(window.ZOO_GOD||[]).map(animalInteractionMarkup).join('');

const hoverAvailable=matchMedia('(hover: hover) and (pointer: fine)');
function updateRoleFace(card){
  const flipped=!card.classList.contains('is-revealing')&&(card.classList.contains('is-pinned')||card.classList.contains('is-hovered'));
  card.classList.toggle('is-flipped',flipped);
  const front=card.querySelector('.platform-front');const back=card.querySelector('.platform-back');
  front.inert=flipped;back.inert=!flipped;
  front.setAttribute('aria-hidden',String(flipped));back.setAttribute('aria-hidden',String(!flipped));
  card.querySelectorAll('.role-toggle').forEach(button=>button.setAttribute('aria-expanded',String(flipped)));
}
function showRoleBack(card,focusLink=false){
  card.classList.add('is-pinned');
  updateRoleFace(card);
  if(focusLink)card.querySelector('.platform-back .role-back-scroll').focus({preventScroll:true});
}
roleGrid.querySelectorAll('.role-card').forEach(card=>{
  card.addEventListener('pointerenter',event=>{
    if(!hoverAvailable.matches||event.pointerType==='touch'||roleGrid.classList.contains('is-navigating'))return;
    const target=document.elementFromPoint?.(event.clientX,event.clientY);
    if(target?.closest?.('.role-credits'))return;
    card.classList.add('is-hovered');updateRoleFace(card);
  });
  card.addEventListener('pointerleave',()=>{card.classList.remove('is-hovered');updateRoleFace(card);});
  card.addEventListener('pointercancel',()=>{card.classList.remove('is-hovered');updateRoleFace(card);});
  card.addEventListener('click',event=>{
    if(window.getSelection()?.toString()||event.target.closest?.('a,.credit-feedback-button'))return;
    if(event.target.closest?.('.role-toggle')&&!card.classList.contains('is-flipped'))showRoleBack(card,event.detail===0);
    else location.assign(`/animal.html?id=${card.dataset.animal}`);
  });
  card.addEventListener('keydown',event=>{
    if(event.key==='Escape'){
      event.preventDefault();card.classList.remove('is-pinned','is-hovered');updateRoleFace(card);
      card.querySelector('.platform-front .role-toggle').focus({preventScroll:true});
    }else if((event.target===card||event.target===card.querySelector('.role-back-scroll'))&&(event.key==='Enter'||event.key===' ')){
      event.preventDefault();location.assign(`/animal.html?id=${card.dataset.animal}`);
    }
  });
});
const guideMotion=matchMedia('(prefers-reduced-motion: reduce)');
const timingPreview=document.createElement('aside');
timingPreview.id='timing-role-preview';
timingPreview.className='timing-role-preview';
timingPreview.setAttribute('aria-hidden','true');
timingPreview.inert=true;
document.body.append(timingPreview);
function hideTimingPreview(){timingPreview.classList.remove('is-visible');}
function showTimingPreview(link){
  const card=document.querySelector(link.getAttribute('href'));if(!card)return;
  const preview=document.createElement('article');
  preview.className='role-card animal-platform';
  preview.dataset.animal=card.dataset.animal;
  const turn=document.createElement('div');turn.className='platform-turn';
  const front=card.querySelector('.platform-front').cloneNode(true);
  front.removeAttribute('inert');front.removeAttribute('aria-hidden');
  const button=front.querySelector('.role-toggle');
  const hint=document.createElement('span');hint.className='role-preview-hint';hint.textContent='点击前往完整技能 ↘';button.replaceWith(hint);
  turn.append(front);preview.append(turn);timingPreview.replaceChildren(preview);
  const rect=link.getBoundingClientRect();
  const width=timingPreview.offsetWidth,height=timingPreview.offsetHeight;
  let left=rect.right+16;
  if(left+width>innerWidth-12)left=rect.left-width-16;
  left=Math.max(12,Math.min(left,innerWidth-width-12));
  const top=Math.max(82,Math.min(rect.top-35,innerHeight-height-12));
  timingPreview.style.left=`${left}px`;timingPreview.style.top=`${top}px`;
  timingPreview.classList.add('is-visible');
}
document.querySelectorAll('.timing-link').forEach(link=>{
  link.addEventListener('pointerenter',event=>{if(hoverAvailable.matches&&event.pointerType!=='touch')showTimingPreview(link);});
  link.addEventListener('pointerleave',hideTimingPreview);
  link.addEventListener('focus',()=>showTimingPreview(link));
  link.addEventListener('blur',hideTimingPreview);
});
let revealFrame=0,revealSequence=0,pendingCard=null;
function cancelReveal(){
  revealSequence++;cancelAnimationFrame(revealFrame);revealFrame=0;
  if(pendingCard){pendingCard.classList.remove('is-revealing');updateRoleFace(pendingCard);pendingCard=null;}
  roleGrid.classList.remove('is-navigating');
}
function revealRole(hash){
  if(!/^#role-\d+$/.test(hash))return;
  const card=document.getElementById(hash.slice(1));if(!card)return;
  cancelReveal();hideTimingPreview();
  const sequence=revealSequence;
  pendingCard=card;roleGrid.classList.add('is-navigating');
  card.classList.remove('is-pinned','is-hovered','flash');card.classList.add('is-revealing');updateRoleFace(card);
  const rect=card.getBoundingClientRect();
  const offset=Math.max(84,(innerHeight-rect.height)/2);
  const target=Math.max(0,Math.min(scrollY+rect.top-offset,document.documentElement.scrollHeight-innerHeight));
  scrollTo({top:target,behavior:guideMotion.matches?'instant':'smooth'});
  let stableFrames=0,lastY=scrollY;
  const start=performance.now();
  function arrived(){
    if(sequence!==revealSequence)return;
    card.classList.remove('is-revealing');
    // Paint the front at its destination before starting the flip.
    revealFrame=requestAnimationFrame(()=>{
      revealFrame=requestAnimationFrame(()=>{
        if(sequence!==revealSequence)return;
        card.classList.add('is-pinned','flash');updateRoleFace(card);
        roleGrid.classList.remove('is-navigating');pendingCard=null;revealFrame=0;
        card.focus({preventScroll:true});
      });
    });
  }
  function checkPosition(){
    if(sequence!==revealSequence)return;
    const near=Math.abs(scrollY-target)<2;
    stableFrames=near&&Math.abs(scrollY-lastY)<.5?stableFrames+1:0;
    lastY=scrollY;
    if(stableFrames>=3){arrived();return;}
    if(performance.now()-start>4500){cancelReveal();return;}
    revealFrame=requestAnimationFrame(checkPosition);
  }
  revealFrame=requestAnimationFrame(checkPosition);
}
document.addEventListener('click',event=>{
  const link=event.target.closest('a[href^="#role-"]');
  if(!link||event.defaultPrevented||event.button>0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  const hash=link.getAttribute('href');
  if(location.hash!==hash)history.pushState(null,'',hash);
  revealRole(hash);
});
addEventListener('scroll',hideTimingPreview,{passive:true});
addEventListener('resize',()=>{hideTimingPreview();cancelReveal();},{passive:true});
addEventListener('wheel',cancelReveal,{passive:true});
function scrollRoleBack(event){
  if(event.ctrlKey||!event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
  // 3D hit testing can report the turn wrapper instead of the transformed
  // back face when the pointer is over its heading. Resolve the card first
  // so the heading receives the same scrolling behavior as the text body.
  const card=event.target.closest?.('.role-card.is-flipped')||event.composedPath?.().find(node=>node?.matches?.('.role-card.is-flipped'));
  const back=card?.querySelector('.platform-back');
  if(!card||!back||back.inert)return;
  const area=back.querySelector('.role-back-scroll');
  if(!area||area.scrollHeight<=area.clientHeight+1)return;
  // The heading and footer sit outside the scroll container. Route their
  // wheel input to the same text area so the page does not jump underneath
  // a flipped card when the pointer is over the animal name.
  const unit=event.deltaMode===1?parseFloat(getComputedStyle(area).lineHeight)||16:event.deltaMode===2?area.clientHeight:1;
  const next=Math.max(0,Math.min(area.scrollHeight-area.clientHeight,area.scrollTop+event.deltaY*unit));
  event.preventDefault();
  area.scrollTop=next;
}
document.addEventListener('wheel',scrollRoleBack,{capture:true,passive:false});
addEventListener('touchstart',cancelReveal,{passive:true});
document.addEventListener('pointerdown',()=>{if(pendingCard)cancelReveal();});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'){hideTimingPreview();cancelReveal();}
  else if(['PageUp','PageDown','Home','End','ArrowUp','ArrowDown',' '].includes(event.key)&&pendingCard)cancelReveal();
});
window.ZOO_GUIDE={revealRole:id=>revealRole(`#role-${id}`)};
function openGuideReference(hash){
  if(!/^#(?:reflection-rules|animal-interactions|animal-interaction-(?:\d+|god))$/.test(hash))return false;
  const reference=document.getElementById(hash.slice(1));
  if(!reference)return false;
  const parent=hash.startsWith('#animal-interaction-')?document.getElementById('animal-interactions'):null;
  if(hash.startsWith('#animal-interaction-')&&!parent)return false;
  if(parent)parent.open=true;
  cancelReveal();hideTimingPreview();reference.open=true;
  reference.scrollIntoView({behavior:guideMotion.matches?'instant':'smooth',block:'start'});
  return true;
}
function revealGuideHash(hash){if(!openGuideReference(hash))revealRole(hash);}
document.addEventListener('click',event=>{
  const link=event.target.closest('a[href^="#animal-interaction"], a[href="#reflection-rules"]');
  if(!link||event.defaultPrevented||event.button>0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  const hash=link.getAttribute('href');
  if(!openGuideReference(hash))return;
  event.preventDefault();if(location.hash!==hash)history.pushState(null,'',hash);
});
window.addEventListener('hashchange',()=>{if(!document.documentElement.classList.contains('homepage-loading'))revealGuideHash(location.hash);});
if(document.documentElement.classList.contains('homepage-loading')){
  window.addEventListener('homepage:ready',()=>{if(location.hash)revealGuideHash(location.hash);},{once:true});
}else if(location.hash)revealGuideHash(location.hash);
