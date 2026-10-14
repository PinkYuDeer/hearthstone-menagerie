(() => {
  'use strict';
  const scene = document.getElementById('zoo-scene');
  if (!scene) return;
  const viewport = scene.querySelector('.scene-viewport');
  const navigation = document.querySelector('.topbar[data-scene-navigation]');
  const world = scene.querySelector('.scene-world');
  const clouds = scene.querySelector('.scene-clouds');
  const portal = scene.querySelector('.scene-portal');
  const left = scene.querySelector('.scene-curtain-left');
  const right = scene.querySelector('.scene-curtain-right');
  const forestUI = scene.querySelector('.forest-ui');
  const cloudUI = scene.querySelector('.cloud-ui');
  const slider = scene.querySelector('.sky-slider');
  const controls = scene.querySelector('.cloud-controls');
  const cue = scene.querySelector('.scene-scroll-cue');
  const note = scene.querySelector('.scene-note');
  const label = scene.querySelector('.scene-stage-label');
  const progressBars = scene.querySelectorAll('.scene-progress i');
  const previous = document.getElementById('sky-previous');
  const next = document.getElementById('sky-next');
  const count = document.getElementById('sky-current');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const narrow = matchMedia('(max-width: 760px)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const clamp = (v, mn = 0, mx = 1) => Math.max(mn, Math.min(mx, v));
  const lerp = (a,b,t) => a + (b-a)*t;
  const easeInOut = t => t < .5 ? 2*t*t : -1+(4-2*t)*t;
  const roles = [...(window.ZOO_ROLES || [])].sort((a, b) => a.id - b.id);
  const photos = new Map((window.ZOO_PHOTOS || []).map(photo => [photo.id, photo]));
  const creditList = document.getElementById('photo-credit-list');
  if (creditList) roles.forEach(role => {
    const photo = photos.get(role.id);
    if (!photo) return;
    const item = document.createElement('li');
    const source = document.createElement('a');
    source.href = photo.source;
    source.target = '_blank';
    source.rel = 'noopener';
    source.textContent = role.name;
    const author = document.createElement('span');
    author.textContent = photo.author;
    const license = document.createElement('a');
    license.className = 'photo-license';
    license.href = photo.licenseUrl;
    license.target = '_blank';
    license.rel = 'noopener';
    license.textContent = photo.license;
    item.append(source, author, license);
    creditList.append(item);
  });
  const cards = roles.map(role => {
    const card = document.createElement('article');
    card.className = 'sky-card';
    const detail = document.createElement('a');
    detail.className = 'sky-detail-link';
    detail.href = `/animal.html?id=${role.id}`;
    detail.setAttribute('aria-label', `${role.name}：${role.skill}，进入动物图鉴`);
    card.dataset.animal = String(role.id);
    card.setAttribute('aria-label', `${role.name}：${role.skill}，查看动物详情与历史`);
    const index = document.createElement('span');
    index.className = 'sky-card-index';
    index.textContent = String(role.id).padStart(2, '0');
    const photo = photos.get(role.id);
    const portrait = document.createElement(photo ? 'img' : 'span');
    portrait.className = photo ? 'sky-portrait' : 'sky-portrait sky-portrait-emoji';
    if (photo) {
      portrait.alt = '';
      portrait.src = photo.src;
      portrait.width = portrait.height = 112;
      portrait.decoding = 'async';
      if (photo.position) portrait.style.objectPosition = photo.position;
    } else {
      portrait.textContent = role.emoji || '✦';
      portrait.setAttribute('aria-hidden', 'true');
    }
    const turn = document.createElement('span');
    turn.className = 'sky-turn';
    turn.setAttribute('aria-hidden','true');
    const front = document.createElement('span');
    front.className = 'sky-face sky-front';
    front.append(portrait);
    const back = document.createElement('span');
    back.className = 'sky-face sky-back';
    const effect = document.createElement('b');
    effect.textContent = role.effect;
    const timing = document.createElement('span');
    timing.textContent = role.when;
    back.append(effect, timing);
    turn.append(front, back);
    const name = document.createElement('strong');
    name.textContent = role.name;
    const skill = document.createElement('small');
    skill.textContent = role.skill;
    const provenance = window.ZOO_ANIMAL_HISTORY?.[role.id]?.author;
    const designer = document.createElement('span');
    designer.className = 'sky-author';
    designer.textContent = `原创作者：${provenance?.name || '待确认'}`;
    designer.title = provenance?.description || '早期作者尚待确认';
    if (window.ZooAnimalCredits) designer.innerHTML = `原创作者：${window.ZooAnimalCredits.render(provenance, role.id, 'author')}`;
    detail.append(index, turn, name, skill);
    card.append(detail, designer);
    card.addEventListener('click', event => {
      if (!event.target.closest?.('a,.credit-feedback-button') && !window.getSelection()?.toString()) location.assign(detail.href);
    });
    slider.append(card);
    return card;
  });
  let scrollProgress = 0;
  let sceneTravel = 1;
  let viewportWidth = innerWidth;
  let viewportHeight = innerHeight;
  let arcCardWidth = 180, arcCardHeight = 232, arcBottom = 74;
  let rawX = 0, rawY = 0, smX = 0, smY = 0;
  let frame = 0;
  let inView = true;
  let entranceStarted = false;
  let entranceDone = false;
  let curtainsOpen = false;
  let manualIndex = null;
  let currentIndex = 0;
  let browseTimer = null;
  const timers = [];
  function requestRender() {
    if (!frame) frame = requestAnimationFrame(render);
  }
  function measure() {
    sceneTravel = Math.max(1, scene.offsetHeight - viewport.offsetHeight);
    viewportWidth = viewport.clientWidth;
    viewportHeight = viewport.clientHeight;
    arcCardWidth = cards[0]?.offsetWidth || 180;
    arcCardHeight = cards[0]?.offsetHeight || 232;
    arcBottom = parseFloat(getComputedStyle(slider).bottom) || 0;
    readScroll(false);
  }
  function readScroll(resetManual = true) {
    updateNavigation();
    if (!entranceStarted) { scrollProgress = 0; requestRender(); return; }
    scrollProgress = clamp((scrollY - scene.offsetTop) / sceneTravel);
    if (scrollProgress > .08 && !entranceDone) {
      curtainsOpen = entranceDone = true;
      left.style.transition = right.style.transition = 'none';
    }
    if (resetManual) {manualIndex = null;slider.classList.remove('is-browsing');clearTimeout(browseTimer);}
    document.body.classList.toggle('scene-ended', scene.getBoundingClientRect().bottom <= 74);
    requestRender();
  }
  function makeAvailable(element, available) {
    element.inert = !available;
    element.setAttribute('aria-hidden', String(!available));
  }
  function updateNavigation() {
    if (!navigation) return;
    // The last animal completes its centered pause before the sticky cloud scene
    // releases. Reveal navigation only once that whole scene starts moving up.
    const visible = entranceStarted && !document.documentElement.classList.contains('homepage-loading') && scene.getBoundingClientRect().bottom < viewport.offsetHeight - 1;
    navigation.dataset.sceneNavigation = visible ? 'shown' : 'hidden';
    makeAvailable(navigation, visible);
  }
  function positionArc(sp, opacity) {
    const mobile = narrow.matches;
    const radius = mobile ? 980 : 1600;
    const cardW = arcCardWidth;
    const cardH = arcCardHeight;
    const spacing = ((cardW + (mobile ? 18 : 22)) / radius) * 180 / Math.PI;
    const sliderBottom = arcBottom;
    const preferredCenter = viewportHeight < 580 ? viewportHeight * .63 : Math.max(viewportHeight * .56, (mobile ? 290 : 300) + cardH / 2);
    const godCard = scene.querySelector('.sky-god-card');
    const godSpace = godCard ? controls.offsetTop - 16 - godCard.offsetHeight - 24 - cardH / 2 : preferredCenter;
    const centerY = Math.min(preferredCenter, godSpace);
    const yOffset = viewportHeight - sliderBottom - centerY - cardH / 2;
    // The lion stays centered through the reveal; the last animal stays centered before leaving.
    const scrollIndex = lerp(0, roles.length-1, clamp((sp-.35)/.55));
    const active = manualIndex ?? scrollIndex;
    currentIndex = Math.round(active);
    cards.forEach((card,i) => {
      const deg = (i-active)*spacing;
      const radians = deg*Math.PI/180;
      const x = Math.sin(radians)*radius;
      const y = radius-Math.cos(radians)*radius;
      const available = opacity > .25 && Math.abs(x) < viewportWidth/2-cardW/3 && Math.abs(deg) < 60;
      card.style.left = `calc(50% + ${x.toFixed(2)}px - ${cardW/2}px)`;
      card.style.bottom = `${(yOffset-y).toFixed(2)}px`;
      card.style.transform = `rotate(${deg.toFixed(2)}deg)`;
      card.style.visibility = Math.abs(deg) > 82 ? 'hidden' : 'visible';
      card.style.pointerEvents = available ? 'auto' : 'none';
      card.tabIndex = -1;
      card.inert = !available;
      card.setAttribute('aria-hidden', String(!available));
    });
    count.textContent = `${String(currentIndex+1).padStart(2,'0')} / ${roles.length}`;
    previous.disabled = currentIndex <= 0;
    next.disabled = currentIndex >= roles.length-1;
  }
  function render() {
    frame = 0;
    const motionReduced = reduced.matches;
    if (motionReduced) {
      viewport.classList.remove('is-cloud');
      world.style.transform = 'none';
      world.style.setProperty('--cloud-blur','0px');
      clouds.style.filter = 'none';
      portal.style.transform = 'none';
      portal.style.opacity = '1';
      forestUI.style.opacity = '1';
      makeAvailable(forestUI,true);
      [cloudUI,slider,controls].forEach(el => {el.style.opacity = '0'; makeAvailable(el,false);});
      cue.href = '#draft';
      cue.setAttribute('aria-label','向下阅读规则');
      cue.inert = false;
      cue.style.opacity = note.style.opacity = '1';
      cue.querySelector('span').textContent = '向下阅读规则';
      return;
    }
    const sp = scrollProgress;
    cue.href = '#sky-collection';
    cue.setAttribute('aria-label','滚动进入云端角色');
    cue.querySelector('span').textContent = '滚动 · 进入云端';
    const entranceProgress = clamp(sp/.30);
    const ep = easeInOut(entranceProgress);
    smX = lerp(smX, rawX, .07);
    smY = lerp(smY, rawY, .07);
    const night = document.documentElement.dataset.theme === 'dark';
    world.style.transform = `translate(${-smX*6}px,${-smY*6}px) scale(${lerp(1,night ? 1.045 : 1.18,ep)})`;
    clouds.style.transform = `translate(${-smX*9}px,${-smY*9*.4}px) scale(${lerp(1,night ? 1.025 : 1.4,ep)})`;
    clouds.style.opacity = String(clamp(.75+(entranceProgress/.05)*.25,.75,1));
    portal.style.transform = `translate(${-smX*7}px,${-smY*7}px) scale(${lerp(1,7.5,ep)})`;
    portal.style.opacity = String(entranceProgress < .65 ? 1 : clamp(1-(entranceProgress-.65)/.20));
    const entranceL = curtainsOpen ? -62 : 0;
    const entranceR = curtainsOpen ? 62 : 0;
    left.style.transform = entranceDone ? `translateX(${entranceL-lerp(0,150,ep)-smX*14}%) translateY(${-smY*14*.3}px) scale(${lerp(1,1.3,ep)})` : `translateX(${entranceL}%)`;
    right.style.transform = entranceDone ? `translateX(${entranceR+lerp(0,150,ep)-smX*14}%) translateY(${-smY*14*.3}px) scale(${lerp(1,1.3,ep)})` : `translateX(${entranceR}%)`;
    const forestOpacity = clamp(1-entranceProgress/.22);
    const cloudOpacity = clamp((entranceProgress-.68)/.16);
    world.style.setProperty('--cloud-blur', `${(cloudOpacity*(narrow.matches ? 2.5 : 3.5)).toFixed(2)}px`);
    clouds.style.filter = 'none';
    viewport.classList.toggle('is-cloud',cloudOpacity>.1);
    forestUI.style.opacity = String(forestOpacity);
    cloudUI.style.opacity = String(cloudOpacity);
    slider.style.opacity = String(cloudOpacity);
    controls.style.opacity = String(cloudOpacity);
    cue.style.opacity = String(forestOpacity);
    note.style.opacity = String(1-cloudOpacity);
    makeAvailable(forestUI,forestOpacity > .25);
    makeAvailable(cloudUI,cloudOpacity > .25);
    makeAvailable(controls,cloudOpacity > .25);
    cue.inert = forestOpacity <= .25;
    makeAvailable(slider,cloudOpacity > .25);
    label.textContent = entranceProgress < .65 ? '密林' : '云端';
    progressBars[0].style.setProperty('--fill', String(clamp(entranceProgress/.85)));
    progressBars[1].style.setProperty('--fill', String(clamp((sp-.35)/.55)));
    positionArc(sp,cloudOpacity);
    if (inView && (Math.abs(rawX-smX) > .002 || Math.abs(rawY-smY) > .002)) requestRender();
  }
  function advance(direction) {
    slider.classList.add('is-browsing');
    clearTimeout(browseTimer);
    manualIndex = clamp(currentIndex+direction,0,roles.length-1);
    requestRender();
    browseTimer=setTimeout(()=>slider.classList.remove('is-browsing'),440);
  }
  previous.addEventListener('click',()=>advance(-1));
  next.addEventListener('click',()=>advance(1));
  controls.addEventListener('keydown',event=> {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault(); advance(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });
  cue.addEventListener('click',event=> {
    if (reduced.matches) return;
    event.preventDefault();
    scrollTo({top:scene.offsetTop+sceneTravel*.29,behavior:'smooth'});
  });
  addEventListener('scroll',()=>readScroll(),{passive:true});
  addEventListener('resize',measure,{passive:true});
  addEventListener('zoo:theme-change',requestRender);
  viewport.addEventListener('pointermove',event=> {
    if (!finePointer.matches || reduced.matches || !inView) return;
    const rect = viewport.getBoundingClientRect();
    rawX = (event.clientX/viewportWidth-.5)*2;
    rawY = ((event.clientY-rect.top)/rect.height-.5)*2;
    requestRender();
  });
  viewport.addEventListener('pointerleave',()=> {rawX=rawY=0;requestRender();});
  const observer = new IntersectionObserver(entries=> {
    inView = entries[0].isIntersecting;
    if (inView) requestRender();
  });
  observer.observe(viewport);
  reduced.addEventListener('change',measure);
  narrow.addEventListener('change',measure);
  function startEntrance() {
    if (entranceStarted) return;
    entranceStarted = true;
    if (reduced.matches) {
      curtainsOpen = entranceDone = true;
      left.style.transition = right.style.transition = 'none';
    } else {
      left.style.transition = right.style.transition = 'transform 1.8s cubic-bezier(.16,1,.3,1)';
      timers.push(setTimeout(()=> {curtainsOpen=true;requestRender();},100));
      timers.push(setTimeout(()=> {entranceDone=true;left.style.transition=right.style.transition='none';requestRender();},2200));
    }
    measure();
  }
  if (document.documentElement.classList.contains('homepage-loading')) {
    addEventListener('homepage:ready', startEntrance, {once:true});
  } else startEntrance();
  measure();
  addEventListener('pagehide',()=> {timers.forEach(clearTimeout);clearTimeout(browseTimer);observer.disconnect();if(frame)cancelAnimationFrame(frame);});
})();
