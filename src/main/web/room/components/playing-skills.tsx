import { useCatalogAnimal } from './animal-card';
import '../styles/skill-center.css';
import type { PageDisplay, PageRegistration } from '../types';

const titles = { judge: '裁判确认台', player: '我的技能与截图协作', observer: '公开技能记录' };

export function PlayingSkills({ display, rows, jump }: {
  display: PageDisplay;
  rows: PageRegistration[];
  jump: (row: PageRegistration) => void;
}) {
  const { role, playerId } = display.viewingAs;
  const person = display.participants.find(item => item.id === playerId);
  const seat = display.playing?.seats.find(item => item.playerId === playerId);
  const animal = useCatalogAnimal(person?.animalKey ?? null);
  const ability = useCatalogAnimal(seat?.effectiveAnimalKey ?? person?.animalKey ?? null);
  const skills = rows.filter(row => ['declaration', 'execution'].includes(row.kind) || row.kind === 'review' && row.subject.useId);
  const completed = skills.filter(row => row.status === 'completed').length;
  const actions = skills.filter(row => row.command && (row.status === 'required' || row.status === 'available'));
  const required = actions.filter(row => row.status === 'required');
  const shortcuts = required.length ? required : actions;
  return <header class="playing-skills">
    <div class="playing-heading"><div><p class="room-phase-kicker">ANIMAL ABILITIES</p><h2>{titles[role]}</h2></div>
      {skills.length > 0 && <span class="playing-tag">{completed} / {skills.length} 项已完成</span>}
    </div>
    {role === 'judge' && <p class="phase-help">核对选手提交的目标与选择。需要场内配合时，向相关选手发出通知并核对回执。</p>}
    {role === 'player' && person && <div class="playing-personal-skill">
      <small>我的本局身份</small><h3>{animal?.name ?? person.name}{ability && ` · ${ability.skill}`}</h3>
      {ability && <p>{ability.brief}</p>}{seat?.skill && <strong>{seat.skill}</strong>}
    </div>}
    {shortcuts.length > 0 && <div class="playing-shortcuts" aria-label="技能登记快捷入口">
      {shortcuts.map(row => <button key={row.id} type="button" onClick={() => jump(row)}>{row.title}</button>)}
    </div>}
  </header>;
}
