/**
 * Room page harness (stage 09 task 1). The room is never written by hand: tests build
 * it with the server fixtures' real commands (stage 08b saves), and the page receives
 * exactly what `getRoom(roomId, token)` projects for one viewer. The page modules are
 * the production ones, composed as `startTournament()` composes them; the DOM is the
 * stand-in in ./dom.mjs.
 *
 * The network boundary is `actions.act(type, payload)`: the harness records each
 * call, forwards it to the room engine as that viewer (so a payload the server
 * rejects fails the test) and hands the page the new projection.
 */
import { readAnimalCatalogSeed } from '#server/engine/animal-catalog.mjs';
import { webPath } from '#server/paths.mjs';
import { roomRoles } from '#web/js/tournament/animal-identity.js';
import { declarationForms } from '#server/engine/rules/adapters/declaration-forms.mjs';
import { ui, actions } from '#web/js/tournament/runtime.js';
import { composeTournament } from '#web/js/tournament/composition.js';
import { register2 } from '#web/js/tournament/events-submit.js';
import { register5 } from '#web/js/tournament/events-click.js';
import { registerRuleFacts } from '#web/js/tournament/rule-facts.js';
import { registerSettlementFacts } from '#web/js/tournament/settlement-facts.js';
import { registerManualEvidence } from '#web/js/tournament/manual-evidence.js';
import { registerEarlyGameEnd } from '#web/js/tournament/combat-registration.js';
import { installDom } from '#test/web/support/dom.mjs';

const roles = roomRoles((await readAnimalCatalogSeed(webPath('js', 'roles.js'))).roles);
// One stand-in document per test process: the page modules register their document
// listeners once (module-level guards), exactly as on a loaded page.
const dom = installDom();
export const document = dom.document;
composeTournament();
register2();
register5();
registerRuleFacts();
registerSettlementFacts();
registerManualEvidence();
registerEarlyGameEnd();

/** Viewer of a server fixture scenario `s`: 'judge', 'observer', a seat index, or a session made with engine.createSession. */
export function viewer(s, who) {
  if (who && typeof who === 'object') return { kind: who.role, token: who.token, session: { role: who.role, name: who.name } };
  if (who === 'judge') return { kind: 'judge', token: s.judge.token, session: { role: 'judge', name: s.judge.name } };
  if (who === 'observer') return { kind: 'observer', token: null, session: { role: 'player', name: 'Observer#1001' } };
  const actor = s.players[who];
  return { kind: 'player', token: actor.token, actor, session: { role: 'player', name: actor.name } };
}

/**
 * Opens the page on `s` for `who`. Returns the recorded `calls`, the document, and
 * helpers to read the live projection and submit forms.
 */
export function openPage(s, who) {
  const seat = viewer(s, who), calls = [];
  const project = () => s.engine.getRoom(s.room.id, seat.token);
  const owned = seat.kind === 'player' ? project().players.find(player => player.name === seat.session.name)?.id : null;
  Object.assign(ui, { app: document.getElementById('app'), roles, session: seat.session, ownedPlayerId: owned,
    // What /api/info serves (server.mjs).
    serverInfo: { declarationForms: declarationForms(), urls: [] },
    room: project(), busy: false, formDrafts: new Map(), demoClient: { active: false }, demoModes: {},
    lionBoardExpanded: new Set(), settlementFactDisclosures: new Set(), manualEvidenceDisclosures: new Set(),
    skunkRoundCounts: new Map(), demoSkillActorId: null, replySubmission: null, playerRandomIcon: '' });
  document.getElementById('app').innerHTML = '';
  document.getElementById('skill-dialog').close();
  document.getElementById('skill-dialog').innerHTML = '';
  // Network boundary. Everything the page does after a successful action (toast,
  // redraw) is outside these tests; the page is redrawn explicitly where needed.
  let failures = 0;
  actions.act = async (type, payload = {}) => {
    calls.push([type, structuredClone(payload)]);
    // A lost or uncertain request: the page sees a failed action, the room is unchanged.
    if (failures > 0) { failures--; return false; }
    s.engine.action(s.room.id, seat.token, { ...payload, type, revision: project().revision });
    ui.room = project();
    return true;
  };
  actions.toast = () => {};
  actions.render = () => {};
  return {
    calls, ui,
    /** The next `count` actions fail without reaching the room. */
    failNext(count = 1) { failures = count; },
    refresh() { ui.room = project(); return ui.room; },
    /** Puts `markup` into #app and returns the root. */
    mount(markup) { const app = document.getElementById('app'); app.innerHTML = markup; return app; },
    dialog: () => document.getElementById('skill-dialog'),
    form: selector => document.querySelector(selector) ?? (() => { throw new Error(`No form ${selector}`); })(),
    /** Submits like a browser: constraint validation first (unless novalidate), then the submit event. */
    async submit(form) { if (!form.hasAttribute("novalidate") && !form.reportValidity()) return null; return document.dispatch("submit", form); },
  };
}

/** Sets form controls by name: text/number/select/textarea values; booleans check boxes and radios by value. */
export function fill(form, values) {
  for (const [name, value] of Object.entries(values)) {
    const controls = form.querySelectorAll(`[name="${name}"]`);
    if (!controls.length) throw new Error(`No field ${name} in #${form.id}`);
    for (const control of controls) {
      if (control.type === 'radio') control.checked = control.value === String(value);
      else if (control.type === 'checkbox') control.checked = !!value;
      else if (control.localName === 'select' && control.hasAttribute('multiple'))
        for (const option of control.options) option.selected = [value].flat().map(String).includes(option.value);
      else control.value = String(value);
    }
  }
  return form;
}
