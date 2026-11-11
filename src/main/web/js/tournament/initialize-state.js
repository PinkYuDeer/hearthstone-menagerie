/* Tournament feature: initialize-state. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';
import { roomRoles } from './animal-identity.js';

export function initializeState(){
// @tournament-source {"order":0,"kind":"statement"}
/* Local tournament UI. Sessions exist only until this page closes or reloads. */
'use strict';
// @tournament-end

// @tournament-source {"order":1,"kind":"const","name":"app"}

viewState.app = document.getElementById('app');
// @tournament-end

// @tournament-source {"order":2,"kind":"const","name":"demoRenderer"}

viewState.demoRenderer = window.ZooDemoRenderer ? new window.ZooDemoRenderer(viewState.app) : null;
// @tournament-end

// @tournament-source {"order":3,"kind":"const","name":"roles"}

// The catalog highlights current changes first; gameplay lists keep catalog order, keyed by animalKey.
viewState.roles = roomRoles(window.ZOO_ROLES);
// @tournament-end

// @tournament-source {"order":4,"kind":"const","name":"identityButton"}

viewState.identityButton = document.getElementById('session-identity-label');
// @tournament-end

// @tournament-source {"order":5,"kind":"let","name":"session"}

viewState.session = null;
// @tournament-end

// @tournament-source {"order":6,"kind":"let","name":"room"}

viewState.room = null;
// @tournament-end

// @tournament-source {"order":7,"kind":"const","name":"selectionPresentationClock"}

viewState.selectionPresentationClock = globalThis.ZooHeroSelectionPreview?.createPresentationClock();
// @tournament-end

// @tournament-source {"order":8,"kind":"let","name":"selectionPreviewHandles"}

viewState.selectionPreviewHandles = [];
// @tournament-end

// @tournament-source {"order":9,"kind":"const","name":"selectionPreviewDisclosures"}

viewState.selectionPreviewDisclosures = new Map();
// @tournament-end

// @tournament-source {"order":10,"kind":"let","name":"selectionPreviewDisclosureScope"}

viewState.selectionPreviewDisclosureScope = '';
// @tournament-end

// @tournament-source {"order":11,"kind":"let","name":"selectionPreviewFocusKey"}

viewState.selectionPreviewFocusKey = null;
// @tournament-end

// @tournament-source {"order":17,"kind":"const","name":"demoClient"}

viewState.demoClient = window.ZooDemoClient ? new window.ZooDemoClient({ onRoom: next => viewActions.acceptRoom(next, true), onError: error => { viewActions.toast(error.message, true); viewActions.exitRoom(); } }) : { active: false };
// @tournament-end

// @tournament-source {"order":18,"kind":"let","name":"demoGuide"}

viewState.demoGuide = null;
// @tournament-end

// @tournament-source {"order":20,"kind":"let","name":"creatingDemo"}

viewState.creatingDemo = false;
// @tournament-end

// @tournament-source {"order":21,"kind":"let","name":"demoSkillActorId"}

viewState.demoSkillActorId = null;
// @tournament-end

// @tournament-source {"order":22,"kind":"let","name":"demoSkillPreview"}

viewState.demoSkillPreview = null;
// @tournament-end

// @tournament-source {"order":23,"kind":"let","name":"ownedPlayerId"}

viewState.ownedPlayerId = null;
// @tournament-end

// @tournament-source {"order":24,"kind":"let","name":"stream"}

viewState.stream = null;
// @tournament-end

// @tournament-source {"order":25,"kind":"const","name":"roomStreamIds"}

viewState.roomStreamIds = new Map();
// @tournament-end

// @tournament-source {"order":26,"kind":"let","name":"roomList"}

viewState.roomList = [];
// @tournament-end

// @tournament-source {"order":27,"kind":"let","name":"hallView"}

viewState.hallView = new URLSearchParams(location.search).get('view') === 'history' ? 'history' : 'active';
// @tournament-end

// @tournament-source {"order":28,"kind":"let","name":"historyPage"}

viewState.historyPage = 1;
// @tournament-end

// @tournament-source {"order":29,"kind":"const","name":"historyPageSize"}

viewState.historyPageSize = 40;
// @tournament-end

// @tournament-source {"order":30,"kind":"let","name":"serverInfo"}

viewState.serverInfo = {joinOrigin:'https://web.pinkyudeer.asia',urls:[],port:4173};
// @tournament-end

// @tournament-source {"order":31,"kind":"let","name":"refreshCoinWallet"}

viewState.refreshCoinWallet = null;
// @tournament-end

// @tournament-source {"order":32,"kind":"let","name":"refreshCoinWalletKey"}

viewState.refreshCoinWalletKey = '';
// @tournament-end

// @tournament-source {"order":33,"kind":"let","name":"refreshCoinWalletLoadedAt"}

viewState.refreshCoinWalletLoadedAt = 0;
// @tournament-end

// @tournament-source {"order":34,"kind":"let","name":"refreshCoinWalletPending"}

viewState.refreshCoinWalletPending = null;
// @tournament-end

// @tournament-source {"order":35,"kind":"let","name":"animalRefreshSubmitting"}

viewState.animalRefreshSubmitting = false;
// @tournament-end

// @tournament-source {"order":36,"kind":"let","name":"selectedRoomId"}

viewState.selectedRoomId = new URLSearchParams(location.search).get('r') || new URLSearchParams(location.search).get('room') || '';
// @tournament-end

// @tournament-source {"order":37,"kind":"let","name":"editingPlayerId"}

viewState.editingPlayerId = null;
// @tournament-end

// @tournament-source {"order":38,"kind":"let","name":"nameEditor"}

viewState.nameEditor = null;
// @tournament-end

// @tournament-source {"order":39,"kind":"let","name":"roomNameEditor"}

viewState.roomNameEditor = false;
// @tournament-end

// @tournament-source {"order":40,"kind":"let","name":"needsOwnershipRecovery"}

viewState.needsOwnershipRecovery = false;
// @tournament-end

// @tournament-source {"order":41,"kind":"let","name":"banSelection"}

viewState.banSelection = new Set();
// @tournament-end

// @tournament-source {"order":42,"kind":"let","name":"selectionKey"}

viewState.selectionKey = '';
// @tournament-end

// @tournament-source {"order":43,"kind":"let","name":"busy"}

viewState.busy = false;
// @tournament-end

// @tournament-source {"order":44,"kind":"let","name":"actionQueue"}

viewState.actionQueue = Promise.resolve();
// @tournament-end

// @tournament-source {"order":45,"kind":"let","name":"lastPhase"}

viewState.lastPhase = '';
// @tournament-end

// @tournament-source {"order":46,"kind":"let","name":"membershipExpanded"}

viewState.membershipExpanded = false;
// @tournament-end

// @tournament-source {"order":47,"kind":"let","name":"achievementRegistrationExpanded"}

viewState.achievementRegistrationExpanded = false;
// @tournament-end

// @tournament-source {"order":48,"kind":"let","name":"seenSkills"}

viewState.seenSkills = new Map();
// @tournament-end

// @tournament-source {"order":49,"kind":"const","name":"seenKoiRolls"}

viewState.seenKoiRolls = new Set();
// @tournament-end

// @tournament-source {"order":50,"kind":"let","name":"completedSkillsExpanded"}

viewState.completedSkillsExpanded = true;
// @tournament-end

// @tournament-source {"order":51,"kind":"let","name":"completedSkillsContext"}

viewState.completedSkillsContext = '';
// @tournament-end

// @tournament-source {"order":52,"kind":"const","name":"quietCollaborationReminders"}

viewState.quietCollaborationReminders = new Set();
// @tournament-end

// @tournament-source {"order":53,"kind":"statement"}

try { for(const key of JSON.parse(sessionStorage.getItem('zoo_quiet_collaboration_reminders')||'[]'))viewState.quietCollaborationReminders.add(key); } catch {}
// @tournament-end

// @tournament-source {"order":54,"kind":"const","name":"quietJudgeWorkReminders"}

viewState.quietJudgeWorkReminders = new Set();
// @tournament-end

// @tournament-source {"order":55,"kind":"statement"}

try { for(const key of JSON.parse(sessionStorage.getItem('zoo_quiet_judge_work_reminders')||'[]'))if(typeof key==='string')viewState.quietJudgeWorkReminders.add(key); } catch {}
// @tournament-end

// @tournament-source {"order":56,"kind":"const","name":"collaborationSound"}

viewState.collaborationSound = window.createZooReminderAudio({onState:viewActions.refreshCollaborationSoundControls});
// @tournament-end

// @tournament-source {"order":57,"kind":"let","name":"replyPreviewUrls"}

viewState.replyPreviewUrls = [];
// @tournament-end

// @tournament-source {"order":58,"kind":"let","name":"replySubmission"}

viewState.replySubmission = null;
// @tournament-end

// @tournament-source {"order":59,"kind":"let","name":"formDraftContext"}

viewState.formDraftContext = '';
// @tournament-end

// @tournament-source {"order":60,"kind":"const","name":"skunkRoundCounts"}

viewState.skunkRoundCounts = new Map();
// @tournament-end

// @tournament-source {"order":61,"kind":"const","name":"formDrafts"}

viewState.formDrafts = new Map();
// @tournament-end

// @tournament-source {"order":62,"kind":"const","name":"godAliveDrafts"}

viewState.godAliveDrafts = new Map();
// @tournament-end

// @tournament-source {"order":63,"kind":"let","name":"renderedScene"}

viewState.renderedScene = '';
// @tournament-end

// @tournament-source {"order":64,"kind":"let","name":"auditRoundNumber"}

viewState.auditRoundNumber = null;
// @tournament-end

// @tournament-source {"order":65,"kind":"let","name":"settlementAdjustmentEditorKey"}

viewState.settlementAdjustmentEditorKey = '';
// @tournament-end

// @tournament-source {"order":66,"kind":"let","name":"eliminationRecording"}

viewState.eliminationRecording = null;
// @tournament-end

// @tournament-source {"order":67,"kind":"let","name":"eliminationPointer"}

viewState.eliminationPointer = null;
// @tournament-end

// @tournament-source {"order":68,"kind":"const","name":"arenaPinnedFlips"}

viewState.arenaPinnedFlips = new Set();
// @tournament-end

// @tournament-source {"order":69,"kind":"const","name":"arenaHoveredFlips"}

viewState.arenaHoveredFlips = new Set();
// @tournament-end

// @tournament-source {"order":70,"kind":"const","name":"DRAW_DURATION"}

viewState.DRAW_DURATION = 5000;
// @tournament-end

// @tournament-source {"order":71,"kind":"const","name":"DRAW_REVEAL_FIRST_GAP"}

viewState.DRAW_REVEAL_FIRST_GAP = 400;
// @tournament-end

// @tournament-source {"order":72,"kind":"const","name":"DRAW_REVEAL_LAST_GAP"}

viewState.DRAW_REVEAL_LAST_GAP = 150;
// @tournament-end

// @tournament-source {"order":73,"kind":"const","name":"ANIMAL_REFRESH_DURATION"}

viewState.ANIMAL_REFRESH_DURATION = 2800;
// @tournament-end

// @tournament-source {"order":74,"kind":"const","name":"drawFallbackStarts"}

viewState.drawFallbackStarts = new Map();
// @tournament-end

// @tournament-source {"order":75,"kind":"const","name":"automaticDrawAttempts"}

viewState.automaticDrawAttempts = new Set();
// @tournament-end

// @tournament-source {"order":76,"kind":"let","name":"drawPresentationTimer"}

viewState.drawPresentationTimer = null;
// @tournament-end

// @tournament-source {"order":77,"kind":"let","name":"drawPlanKey"}

viewState.drawPlanKey = '';
// @tournament-end

// @tournament-source {"order":78,"kind":"let","name":"drawPlan"}

viewState.drawPlan = null;
// @tournament-end

// @tournament-source {"order":100,"kind":"const","name":"stages"}

viewState.stages = ['lobby','draw','ban','pick','playing','settlement','finished'];
// @tournament-end

// @tournament-source {"order":101,"kind":"const","name":"phaseLabels"}

viewState.phaseLabels = {lobby:'入座',draw:'抽签',ban:'禁用',pick:'选角',playing:'对局',pregame:'赛前准备',postgame:'局后技能',settlement:'结算',finished:'完赛'};
// @tournament-end

// @tournament-source {"order":102,"kind":"const","name":"cookieName"}

viewState.cookieName = 'zoo_display_name';
// @tournament-end

// @tournament-source {"order":103,"kind":"const","name":"roleCookieName"}

viewState.roleCookieName = 'zoo_display_role';
// @tournament-end

// @tournament-source {"order":104,"kind":"const","name":"identityStorageKey"}

viewState.identityStorageKey = 'zoo_tab_identity';
// @tournament-end

// @tournament-source {"order":105,"kind":"let","name":"sessionRestorePending"}

viewState.sessionRestorePending = false;
// @tournament-end

// @tournament-source {"order":106,"kind":"let","name":"identityGeneration"}

viewState.identityGeneration = 0;
// @tournament-end

// @tournament-source {"order":107,"kind":"let","name":"identityNotice"}

viewState.identityNotice = '';
// @tournament-end

// @tournament-source {"order":131,"kind":"const","name":"battleTagRules"}

viewState.battleTagRules=globalThis.ZooBattleTag||{pattern:'[^#\\s](?:[^#]*[^#\\s])?#[0-9]+',error:'请输入完整战网 ID，例如 小鹿#5210（# 后须为数字，最多 24 个字符）。',isValid(value){const name=String(value??'').trim();return !!name&&[...name].length<=24&&!/[\p{Cc}\p{Cf}]/u.test(name)&&/^[^#\s](?:[^#]*[^#\s])?#[0-9]+$/u.test(name);}};
// @tournament-end

// @tournament-source {"order":210,"kind":"const","name":"demoModes"}

viewState.demoModes={judge:{name:'裁判教程',description:'确认技能、推进赛程，体验从开局到积分结算的裁判流程。',symbol:'✓'},player:{name:'选手教程',description:'选择动物、发动技能，亲手体验一场比赛的选手流程。',symbol:'↗'},test:{name:'测试视角',description:'随时切换裁判或选手视角，按步骤或页面前后查看，并手动调整随机动物。',symbol:'⌘'},auto:{name:'自动演示',description:'以辅助裁判视角观察完整比赛，每局动物随机产生，随时暂停查看。',symbol:'▷'}};
// @tournament-end

// @tournament-source {"order":317,"kind":"const","name":"playerRandomIcon"}

viewState.playerRandomIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h2c5 0 7 12 12 12h2M17 15l3 3-3 3M4 18h2c2 0 3.5-2 5-5M14 8c1-1 2-2 4-2h2M17 3l3 3-3 3"/></svg>';
// @tournament-end

// @tournament-source {"order":345,"kind":"let","name":"battleTagCopyPointer"}

viewState.battleTagCopyPointer=null;
// @tournament-end

}
