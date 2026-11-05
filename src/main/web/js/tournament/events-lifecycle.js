/* Tournament feature: events-lifecycle. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":468,"kind":"event","name":"register30"}
export function register30(){

document.addEventListener('input',event=>{if(event.target.id==='display-name')event.target.setCustomValidity('');if(['gameRound','effectiveRound'].includes(event.target.name))viewActions.syncSkillTargetChoices(event.target.closest('form'));});
}
// @tournament-end

// @tournament-source {"order":470,"kind":"event","name":"register31"}
export function register31(){

document.addEventListener('input',viewActions.syncBirdFields);
}
// @tournament-end

// @tournament-source {"order":471,"kind":"event","name":"register32"}
export function register32(){

document.addEventListener('change',viewActions.syncBirdFields);
}
// @tournament-end

// @tournament-source {"order":472,"kind":"event","name":"register33"}
export function register33(){

document.addEventListener('input',viewActions.rememberFormDraft);
}
// @tournament-end

// @tournament-source {"order":473,"kind":"event","name":"register34"}
export function register34(){

document.addEventListener('contextmenu',event=>{const button=event.target.closest?.('button[data-draft="stage"]');if(!button)return;event.preventDefault();const mouse=event.pointerType?event.pointerType==='mouse':!matchMedia('(hover: none), (pointer: coarse)').matches;if(!button.disabled&&mouse)viewActions.updateStageDraft(button);});
}
// @tournament-end

// @tournament-source {"order":474,"kind":"event","name":"register35"}
export function register35(){

document.addEventListener('keydown',event=>{const button=event.target.closest?.('button[data-draft="stage"]');if(!button||!event.shiftKey||!['Enter',' '].includes(event.key))return;event.preventDefault();if(!button.disabled)viewActions.updateStageDraft(button,true);});
}
// @tournament-end

// @tournament-source {"order":475,"kind":"event","name":"register36"}
export function register36(){

document.addEventListener('change',viewActions.rememberFormDraft);
}
// @tournament-end

// @tournament-source {"order":476,"kind":"event","name":"register37"}
export function register37(){

document.addEventListener('pointerdown',()=>viewState.collaborationSound.unlock(),{capture:true});
}
// @tournament-end

// @tournament-source {"order":477,"kind":"event","name":"register38"}
export function register38(){

document.addEventListener('keydown',event=>{if(!event.repeat)viewState.collaborationSound.unlock();},{capture:true});
}
// @tournament-end

// @tournament-source {"order":478,"kind":"event","name":"register39"}
export function register39(){

window.addEventListener('pagehide',()=>viewState.collaborationSound.update(false));
}
// @tournament-end

// @tournament-source {"order":479,"kind":"event","name":"register40"}
export function register40(){

window.addEventListener('pageshow',event=>{if(event.persisted){viewActions.syncCollaborationAlert();if(viewState.room)viewActions.connectRoomEvents(viewState.room.id);}});
}
// @tournament-end

// @tournament-source {"order":480,"kind":"event","name":"register41"}
export function register41(){

window.addEventListener('online',()=>{if(!viewState.room)return;if(!viewState.stream||viewState.stream.readyState===EventSource.CLOSED)viewActions.connectRoomEvents(viewState.room.id);else void viewState.stream.recoverMembership?.();});
}
// @tournament-end
