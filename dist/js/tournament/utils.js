/* Tournament feature: utils. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":79,"kind":"declaration","name":"escapeHTML"}

export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// @tournament-end

// @tournament-source {"order":80,"kind":"declaration","name":"roleById"}

export const roleById = id => viewState.roles.find(r => r.id === Number(id));
// @tournament-end

// @tournament-source {"order":81,"kind":"declaration","name":"roomAnimalRoles"}

export const roomAnimalRoles = () => viewState.roles.filter(role=>!viewState.room?.settings?.allowedAnimalRoleIds || viewState.room.settings.allowedAnimalRoleIds.includes(role.id));
// @tournament-end

// @tournament-source {"order":82,"kind":"declaration","name":"playerById"}

export const playerById = id => viewState.room?.players.find(p => p.id === id);
// @tournament-end

// @tournament-source {"order":83,"kind":"declaration","name":"isGodId"}

export const isGodId = id => !!viewState.room?.god && id === viewState.room.god.id;
// @tournament-end

// @tournament-source {"order":84,"kind":"declaration","name":"playerName"}

export const playerName = id => viewActions.isGodId(id) ? viewState.room.god.name : globalThis.ZooFormalCompanion?.playerDisplayName(viewState.room,viewActions.playerById(id)) || viewActions.playerById(id)?.name || '未指定';
// @tournament-end

// @tournament-source {"order":85,"kind":"declaration","name":"isGodSkill"}

export const isGodSkill = request => request.actorType === 'god';
// @tournament-end

// @tournament-source {"order":86,"kind":"declaration","name":"competitivePeople"}

export const competitivePeople = () => [...viewState.room.players, ...(viewState.room.god ? [{...viewState.room.god,kind:'god'}] : [])];
// @tournament-end

// @tournament-source {"order":94,"kind":"declaration","name":"settlementRevealed"}

export const settlementRevealed = () => !!viewState.room&&['settlement','finished'].includes(viewState.room.phase);
// @tournament-end

// @tournament-source {"order":95,"kind":"declaration","name":"skillActorName"}

export const skillActorName = request => viewActions.isGodSkill(request) ? `${viewState.room.god?.name||viewState.room.judgeName} · 上帝（${request.playerId?'共生 '+viewActions.playerName(request.playerId):'等待共生绑定'}）` : viewActions.playerName(request.playerId);
// @tournament-end

// @tournament-source {"order":96,"kind":"declaration","name":"isSeated"}

export const isSeated = p => !!p && Number.isInteger(p.seat) && p.seat >= 1 && p.seat <= 8 && !['left','kicked'].includes(p.membership);
// @tournament-end

// @tournament-source {"order":97,"kind":"declaration","name":"myPlayer"}

export const myPlayer = () => viewState.demoSkillActorId ? viewActions.playerById(viewState.demoSkillActorId) : viewState.room?.demo && (viewState.room.demo.mode === 'player' || viewState.room.demo.observer) ? viewActions.playerById(viewState.room.demo.viewerPlayerId) : viewState.session?.role === 'player' ? viewState.room?.players.find(p => viewActions.isSeated(p) && (p.id === viewState.ownedPlayerId || (!viewState.ownedPlayerId && p.name === viewState.session.name))) : undefined;
// @tournament-end

// @tournament-source {"order":98,"kind":"declaration","name":"isJudge"}

export const isJudge = () => !viewState.demoSkillActorId && viewState.room?.demo?.mode !== 'player' && (!viewState.room?.demo?.observer || viewState.room.demo.observer.view === 'judge') && viewState.session?.role === 'judge' && !!viewState.room && (viewState.room.judges?.some(judge=>judge.name===viewState.session.name)||!viewState.room.judges&&viewState.room.judgeName===viewState.session.name);
// @tournament-end

// @tournament-source {"order":99,"kind":"declaration","name":"signed"}

// Deltas show at most two decimals, like the standings.
export const signed = n => { const value = Math.round((Number(n) || 0) * 100) / 100; return value > 0 ? `+${value}` : String(value || 0); };
// @tournament-end
