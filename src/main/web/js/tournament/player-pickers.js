/* Tournament feature: player-pickers. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":318,"kind":"declaration","name":"playerPickerValues"}

export function playerPickerValues(select,includeGroupSelections=false){
  if(select.matches(':disabled'))return [];
  const ids=new Set((viewState.room?.players||[]).filter(player=>player.name).map(player=>player.id));
  const group=includeGroupSelections?select.closest('.target-group,[data-skunk-slots]'):null;
  const occupied=new Set([...(group?.querySelectorAll('select')||[])].filter(field=>field!==select).map(field=>field.value));
  return [...select.options].filter(option=>ids.has(option.value)&&(!option.disabled||occupied.has(option.value))&&!option.closest('optgroup')?.disabled).map(option=>option.value);
}
// @tournament-end

// @tournament-source {"order":319,"kind":"declaration","name":"playerPickerLabel"}

export function playerPickerLabel(select){
  if(select.getAttribute('aria-label'))return select.getAttribute('aria-label');
  const label=select.labels?.[0]?.cloneNode(true);
  label?.querySelectorAll('select,input,button').forEach(element=>element.remove());
  return label?.textContent.trim()||'玩家';
}
// @tournament-end

// @tournament-source {"order":320,"kind":"declaration","name":"makePlayerRandomButton"}

export function makePlayerRandomButton(label,action='random-player'){
  const button=document.createElement('button');button.type='button';button.className='button outline small player-random-button';button.dataset.action=action;
  button.innerHTML=viewState.playerRandomIcon+'<span>随机</span>';button.setAttribute('aria-label',label);button.title=label;return button;
}
// @tournament-end

// @tournament-source {"order":321,"kind":"declaration","name":"enhancePlayerPickers"}

export function enhancePlayerPickers(root){
  if(!viewState.room||!root)return;
  for(const select of root.querySelectorAll('select')){
    if(select.hasAttribute('data-no-player-random'))continue;
    if(!select.matches('[data-player-picker]')&&!select.querySelector('[data-player-option]')&&!viewActions.playerPickerValues(select,true).length)continue;
    let control=select.closest('.player-select-control');
    if(!control){
      const label=viewActions.playerPickerLabel(select);if(!select.hasAttribute('aria-label'))select.setAttribute('aria-label',label);
      control=document.createElement('div');control.className='player-select-control';select.before(control);control.append(select,viewActions.makePlayerRandomButton('随机选择'+label));
    }
    control.querySelector('.player-random-button').disabled=!viewActions.playerPickerValues(select).length;
  }
  for(const group of root.querySelectorAll('.target-group')){
    if(!group.querySelector('[data-action="random-target-group"]')){
      const button=viewActions.makePlayerRandomButton('一键随机全部目标','random-target-group');button.querySelector('span').textContent='随机全部';button.classList.add('player-random-batch');group.prepend(button);
    }
    group.querySelector('[data-action="random-target-group"]').disabled=[...group.querySelectorAll('[data-target-group]')].some(select=>!viewActions.playerPickerValues(select,true).length);
  }
  for(const group of root.querySelectorAll('[data-skunk-slots]')){
    const fields=[...group.querySelectorAll('select')];if(fields.length<2)continue;
    const action=group.matches('[data-skunk-slots]')?'random-skunk-targets':'random-predictions';
    if(!group.querySelector(`[data-action="${action}"]`)){
      const button=viewActions.makePlayerRandomButton(action==='random-predictions'?'一键随机八个竞猜名次':'一键随机所有反甲作用人',action);
      button.querySelector('span').textContent=action==='random-predictions'?'随机八个名次':'随机填满';button.classList.add('player-random-batch');group.prepend(button);
    }
    group.querySelector(`[data-action="${action}"]`).disabled=fields.some(select=>!viewActions.playerPickerValues(select,true).length);
  }
  for(const group of root.querySelectorAll('.player-predictions')){
    const fields=[...group.querySelectorAll('[data-prediction-rank]')];
    const size=fields.some(field=>field.type==='radio')?new Set(fields.map(field=>field.name)).size:fields.length;
    if(!group.querySelector('[data-action="random-predictions"]')){
      const button=viewActions.makePlayerRandomButton('一键随机八名选手的唯一竞猜名次','random-predictions');
      button.querySelector('span').textContent='一键随机';button.classList.add('player-random-batch');const toolbar=group.querySelector('.prediction-toolbar');if(toolbar)toolbar.append(button);else group.prepend(button);
    }
    group.querySelector('[data-action="random-predictions"]').disabled=size!==8||fields.every(field=>field.matches(':disabled'));
    viewActions.syncPredictions(group);
  }
  for(const group of root.querySelectorAll('.judge-evidence')){
    const fields=[...group.querySelectorAll('input[type="checkbox"][name="simultaneousPlayerIds"],input[type="checkbox"][name="evidenceForIds"]')];
    if(!fields.length||group.querySelector('.player-random-choices'))continue;
    const toolbar=document.createElement('div');toolbar.className='player-random-choices';
    const count=document.createElement('select');count.dataset.playerRandomCount='';count.setAttribute('aria-label','随机选择玩家人数');
    count.innerHTML=fields.map((_,i)=>`<option value="${i+1}">${i+1} 人</option>`).join('');count.value=String(Math.max(1,fields.filter(field=>field.checked).length));
    const button=viewActions.makePlayerRandomButton('随机选择名单中的玩家','random-player-checkboxes');
    toolbar.append(count,button);group.querySelector('legend')?.after(toolbar);button.disabled=fields.every(field=>field.matches(':disabled'));
  }
}
// @tournament-end

// @tournament-source {"order":322,"kind":"declaration","name":"randomPlayerFeedback"}

export function randomPlayerFeedback(select){
  select.dispatchEvent(new Event('change',{bubbles:true}));
  if(viewState.room?.demo?.mode==='player')viewState.demoGuide?.playerTargetChosen(select);
  if(select.isConnected&&!matchMedia('(prefers-reduced-motion: reduce)').matches)select.animate([{boxShadow:'0 0 0 3px #a9b5e65c'},{boxShadow:'0 0 0 0px #a9b5e600'}],{duration:480,easing:'ease-out'});
}
// @tournament-end

// @tournament-source {"order":323,"kind":"declaration","name":"randomizePlayerControl"}

export function randomizePlayerControl(button){
  if(viewState.busy)return;
  if(button.dataset.action==='random-prediction'){
    const row=button.closest('.prediction-row'),fields=[...row.querySelectorAll('[data-prediction-rank]')],value=window.ZooPlayerRandom.pick(fields.filter(field=>!field.matches(':disabled')).map(field=>field.value));
    if(!value)return;
    fields.forEach(field=>field.checked=field.value===value);viewActions.syncPredictions(row.closest('.player-predictions'));viewActions.randomPlayerFeedback(fields.find(field=>field.checked));return;
  }
  if(['random-target-group','random-skunk-targets','random-predictions'].includes(button.dataset.action)){
    const group=button.closest('.target-group,[data-skunk-slots],.player-predictions');
    if(button.dataset.action==='random-predictions'){
      const fields=[...group.querySelectorAll('[data-prediction-rank]')],radio=fields.some(field=>field.type==='radio'),names=[...new Set(fields.map(field=>field.name))],values=window.ZooPlayerRandom.distinct(Array.from({length:radio?names.length:fields.length},()=>['1','2','3','4','5','6','7','8']));
      if(!values)return;
      fields.forEach((field,index)=>{if(radio)field.checked=field.value===values[names.indexOf(field.name)];else field.value=values[index];});viewActions.syncPredictions(group);viewActions.randomPlayerFeedback(radio?fields.filter(field=>field.checked).at(-1):fields.at(-1));return;
    }
    const fields=[...group.querySelectorAll('select')],values=window.ZooPlayerRandom.distinct(fields.map(select=>viewActions.playerPickerValues(select,true)));
    if(!values){viewActions.toast('当前可选玩家不足，无法填满',true);return;}
    fields.forEach((field,i)=>field.value=values[i]);
    if(button.dataset.action==='random-target-group')viewActions.syncTargetGroups(fields[0].form);
    if(button.dataset.action==='random-skunk-targets')viewActions.syncSkunkForm(fields[0].form);
    // Notify once, after every field is filled, so a judge's revision stays atomic.
    viewActions.randomPlayerFeedback(fields.at(-1));viewActions.enhancePlayerPickers(button.closest('form'));return;
  }
  if(button.dataset.action==='random-player-checkboxes'){
    const group=button.closest('.judge-evidence'),fields=[...group.querySelectorAll('input[type="checkbox"][name="simultaneousPlayerIds"],input[type="checkbox"][name="evidenceForIds"]')].filter(field=>!field.matches(':disabled'));
    const count=Number(group.querySelector('[data-player-random-count]').value),values=window.ZooPlayerRandom.distinct(Array.from({length:count},()=>fields.map(field=>field.value)));
    if(!values){viewActions.toast('当前可选玩家不足',true);return;}
    for(const field of fields)field.checked=values.includes(field.value);fields[0].dispatchEvent(new Event('change',{bubbles:true}));return;
  }
  const select=button.closest('.player-select-control')?.querySelector('select'),value=select&&window.ZooPlayerRandom.pick(viewActions.playerPickerValues(select));
  if(!value){viewActions.toast('当前没有可选玩家',true);return;}
  select.value=value;viewActions.randomPlayerFeedback(select);
  if(select.isConnected)viewActions.enhancePlayerPickers(select.closest('form')||select.closest('.panel')||viewState.app);
}
// @tournament-end
