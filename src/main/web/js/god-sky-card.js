(() => {
  'use strict';
  const scene = document.getElementById('zoo-scene');
  const viewport = scene?.querySelector('.scene-viewport');
  const slider = document.getElementById('sky-collection');
  const clouds = scene?.querySelector('.scene-clouds');
  if (!scene || !viewport || !slider || !window.ZOO_GOD) return;
  const position = document.createElement('div');
  position.className = 'sky-god-position';
  position.setAttribute('aria-hidden', 'true');
  position.inert = true;
  const aura = document.createElement('div');
  aura.className = 'sky-god-aura';
  aura.setAttribute('aria-hidden', 'true');
  const card = document.createElement('a');
  card.className = 'sky-god-card';
  card.href = '#god-role';
  card.setAttribute('aria-label', '上帝：共生，查看裁判专属角色规则');
  card.innerHTML = '<span class="sky-card-index sky-god-index">GOD</span><span class="sky-turn sky-god-turn" aria-hidden="true"><span class="sky-face sky-front sky-god-face"><img class="sky-portrait" src="assets/icons/god-question.svg" width="144" height="144" alt="圣光环中的金色问号，代表上帝可以借用的动物能力" decoding="async"></span><span class="sky-face sky-back sky-god-face sky-god-back"><b>借用技能<br>共享积分</b><span>裁判专属 · 共生</span></span></span><strong>上帝</strong><small>共生</small>';
  position.append(card);
  viewport.append(aura, position);
  let frame = 0;
  const update = () => {
    frame = 0;
    const opacity = Number(slider.style.opacity) || 0;
    const available = opacity > .25 && !slider.inert;
    position.style.opacity = String(opacity);
    aura.style.opacity = available ? String(opacity) : '0';
    position.setAttribute('aria-hidden', String(!available));
    position.inert = !available;
    card.tabIndex = available ? 0 : -1;
    if (!available) { clouds?.classList.remove('has-god-window'); return; }
    const viewportBox = viewport.getBoundingClientRect();
    const middle = viewportBox.left + viewportBox.width / 2;
    let central = null;
    let distance = Infinity;
    for (const animal of slider.querySelectorAll('.sky-card')) {
      if (animal.style.visibility === 'hidden') continue;
      const box = animal.getBoundingClientRect();
      const offset = Math.abs(box.left + box.width / 2 - middle);
      if (offset < distance) { distance = offset; central = box; }
    }
    if (!central) return;
    const controls = scene.querySelector('.cloud-controls').getBoundingClientRect();
    const space = Math.min(viewportBox.bottom - 16, controls.top - 16);
    const top = Math.min(central.bottom + 24, space - card.offsetHeight);
    // Keep a visible gap below the arc and clear the animal browsing controls.
    position.style.setProperty('--sky-god-top', `${top - viewportBox.top}px`);
    const cardBox = card.getBoundingClientRect();
    aura.style.setProperty('--god-aura-top', `${cardBox.top + cardBox.height * .52 - viewportBox.top}px`);
    aura.style.setProperty('--god-aura-width', `${cardBox.width * 1.8}px`);
    aura.style.setProperty('--god-aura-height', `${cardBox.height * 1.65}px`);
    if (clouds) {
      const cloudBox = clouds.getBoundingClientRect();
      const lightCenter = cardBox.top + cardBox.height * .88;
      clouds.style.setProperty('--god-cloud-light-x', `${(cardBox.left + cardBox.width / 2 - cloudBox.left) / cloudBox.width * 100}%`);
      clouds.style.setProperty('--god-cloud-light-y', `${(lightCenter - cloudBox.top) / cloudBox.height * 100}%`);
      // Double the broad cloud light's reach while retaining the subdued halo.
      clouds.style.setProperty('--god-cloud-light-width', `${cardBox.width * 1.8 * 3 / cloudBox.width * 100}%`);
      clouds.style.setProperty('--god-cloud-light-height', `${cardBox.height * 1.65 * 3 / cloudBox.height * 100}%`);
      const iconBox = card.querySelector('.sky-god-turn').getBoundingClientRect();
      const questionX = iconBox.left + iconBox.width / 2;
      // The SVG's question mark and halo are centered at (128, 124) in 256px.
      const questionY = iconBox.top + iconBox.height / 2 - (iconBox.height - 10) / 64;
      const cloudScale = cloudBox.width / clouds.offsetWidth;
      const captionBox = card.querySelector('small').getBoundingClientRect();
      // Bound the complete fade near the lettering, rather than extending a hole.
      const circleRadius = captionBox.bottom + 16 - questionY;
      // A pixel radius stays circular despite the cloud layer's wide aspect ratio.
      clouds.style.setProperty('--god-window-x', `${(questionX - cloudBox.left) / cloudBox.width * 100}%`);
      clouds.style.setProperty('--god-window-y', `${(questionY - cloudBox.top) / cloudBox.height * 100}%`);
      clouds.style.setProperty('--god-window-radius', `${circleRadius / cloudScale}px`);
      const titleBox = card.querySelector('strong').getBoundingClientRect();
      const xPercent = x => `${(x - cloudBox.left) / cloudBox.width * 100}%`;
      const yPercent = y => `${(y - cloudBox.top) / cloudBox.height * 100}%`;
      const sideFeather = cardBox.width * .18;
      clouds.style.setProperty('--god-side-left-outer', xPercent(cardBox.left - sideFeather));
      clouds.style.setProperty('--god-side-left-edge', xPercent(cardBox.left));
      clouds.style.setProperty('--god-side-left-inner', xPercent(cardBox.left + sideFeather * .6));
      clouds.style.setProperty('--god-side-right-inner', xPercent(cardBox.right - sideFeather * .6));
      clouds.style.setProperty('--god-side-right-edge', xPercent(cardBox.right));
      clouds.style.setProperty('--god-side-right-outer', xPercent(cardBox.right + sideFeather));
      clouds.style.setProperty('--god-side-top', yPercent(cardBox.top - sideFeather));
      clouds.style.setProperty('--god-side-top-solid', yPercent(cardBox.top + sideFeather));
      clouds.style.setProperty('--god-side-bottom-solid', yPercent(questionY));
      clouds.style.setProperty('--god-side-bottom', yPercent(titleBox.top - 8));
      clouds.classList.add('has-god-window');
    }
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const observer = new MutationObserver(schedule);
  observer.observe(slider, { attributes: true, attributeFilter: ['style', 'aria-hidden', 'class'] });
  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', schedule, { passive: true });
  addEventListener('homepage:ready', schedule);
  scene.querySelector('.cloud-controls').addEventListener('click', schedule);
  schedule();
  addEventListener('pagehide', () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame); });
})();
