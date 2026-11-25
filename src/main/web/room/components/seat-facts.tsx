import type { RefObject } from 'preact';
import type { PageDisplay } from '../types';
import { SeatLoadout } from './seat-loadout';
import { SelectionPreview } from './selection-preview';
import { BattleRecord } from './battle-record';
import { ObservedChoices, SeatObservation } from './playing-observations';
import { IdentityName } from './identity-effect';
import '../styles/seat-facts.css';

type Person = PageDisplay['participants'][number];
type NameFor = (id: string) => string;

function placementText(person: Person, eliminated: boolean) {
  if (person.placement === 1) return '第 1 名 · 胜者';
  if (person.placement !== null) return `第 ${person.placement} 名 · 已出局`;
  return eliminated ? '伴侣显示已出局' : '仍在场上';
}

/** One player's facts in a single horizontal row: who, hero loadout, collected values, then the battle and choice records. */
function FactRow({ person, display, name }: { person: Person; display: PageDisplay; name: NameFor }) {
  const live = display.playing!;
  const seat = live.seats.find(item => item.playerId === person.id);
  const choices = live.choices.filter(item => item.playerId === person.id);
  const own = display.viewingAs.playerId === person.id;
  const out = person.placement !== null && person.placement !== 1 || person.placement === null && seat?.eliminated === true;
  return <li class="seat-fact" data-participant-id={person.id} data-own={own || undefined}
    data-state={person.placement === 1 ? 'winner' : out ? 'out' : 'alive'}>
    <div class="seat-fact-who">
      <span class="seat-fact-number">{person.number === null ? '—' : String(person.number).padStart(2, '0')}</span>
      <div>
        <strong><IdentityName id={person.id} name={person.name} />{own && <small class="seat-fact-own">我</small>}
          {seat && seat.companionConnected !== null && <i class="seat-fact-companion" data-online={seat.companionConnected || undefined}
            title={seat.companionConnected ? '伴侣已连接' : '伴侣未连接'} aria-label={seat.companionConnected ? '伴侣已连接' : '伴侣未连接'} />}
        </strong>
        <span class="seat-fact-state">{placementText(person, seat?.eliminated === true)}
          {out && seat?.eliminationRound ? ` · 第 ${seat.eliminationRound} 回合` : ''}</span>
        {seat && seat.partners.length > 0 && <span class="seat-fact-partners">关联：{seat.partners.map(name).join('、')}</span>}
      </div>
    </div>
    <div class="seat-fact-loadout">{seat ? <SeatLoadout seat={seat} /> : <span class="seat-fact-empty">尚无采集</span>}</div>
    <SeatObservation seat={seat} />
    <div class="seat-fact-records">
      <BattleRecord live={live} playerId={person.id} name={name} />
      <ObservedChoices choices={choices} />
    </div>
    <SelectionPreview choices={choices} />
  </li>;
}

/** The facts board: every player the room tracks gets one row, in the lineup's order. */
export function SeatFacts({ display, people, name, list }: {
  display: PageDisplay; people: Person[]; name: NameFor; list: RefObject<HTMLOListElement>;
}) {
  if (!display.playing) return null;
  return <section class="playing-panel seat-facts" aria-label="对局事实" id="playing-facts">
    <div class="playing-heading"><h2>对局事实</h2><span class="playing-tag">伴侣采集 · 每位选手一行</span></div>
    <ol class="seat-facts-list" ref={list}>{people.map(person => <FactRow key={person.id} person={person} display={display}
      name={name} />)}</ol>
  </section>;
}
