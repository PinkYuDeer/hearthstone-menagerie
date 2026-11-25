import type { PageDisplay } from '../types';
import { AnimalCard } from './animal-card';
import '../styles/officials.css';

type Level = NonNullable<PageDisplay['referees'][number]['judgeLevel']>;
/** The 上帝 service tiers and their achievement rarity; a judge without one is newly seated. */
const levels: Record<Level, [title: string, rarity: string]> = {
  apprentice: ['见习上帝', 'rare'], junior: ['初级上帝', 'uncommon'], senior: ['资深上帝', 'epic'], master: ['宗师上帝', 'legendary'],
};
const scales = <svg viewBox="0 0 24 24"><path d="M12 3v17M7 21h10M4 7h16M4 7l-3 7h6L4 7Zm16 0-3 7h6l-3-7Z" /></svg>;
const compass = <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5" />
  <path d="m12 3.5 2.2 6.3 6.3 2.2-6.3 2.2-2.2 6.3-2.2-6.3L3.5 12l6.3-2.2Z" /><circle cx="12" cy="12" r="1.4" /></svg>;

function LevelChip({ level }: { level?: Level }) {
  const [title, rarity] = level ? levels[level] : ['新晋裁判', 'common'];
  return <span class="official-level" data-rarity={rarity}>{title}</span>;
}

/** Every referee is a card with the 上帝 service tier they have earned; this match's God leads in its own wider card. */
export function Officials({ display, name }: { display: PageDisplay; name: (id: string) => string }) {
  const god = display.symbiosis;
  const others = display.referees.filter(person => person.name !== god?.name);
  if (!god && !others.length) return null;
  const status = display.playing?.symbiosisStatus;
  return <section class="phase-panel officials" aria-label="裁判席">
    <h2>裁判席</h2>
    <ul class="official-list">
      {god && <li class="official-card official-god">
        <span class="official-mark" aria-hidden="true">{compass}</span>
        <div class="official-identity">
          <p class="official-role">本局上帝</p>
          <h3>{god.name}</h3>
          <LevelChip level={god.judgeLevel} />
        </div>
        {(status || god.animalKey || god.boundPlayerId) && <div class="official-detail">
          {status && <p class="official-status">{status}</p>}
          {god.animalKey && <AnimalCard animalKey={god.animalKey} />}
          {god.boundPlayerId && <p>共生对象：{name(god.boundPlayerId)}</p>}
        </div>}
      </li>}
      {others.map(person => <li key={person.id} class="official-card">
        <span class="official-mark" aria-hidden="true">{scales}</span>
        <div class="official-identity">
          <p class="official-role">{god ? '辅助裁判' : '裁判'}</p>
          <h3>{person.name}</h3>
          <LevelChip level={person.judgeLevel} />
        </div>
      </li>)}
    </ul>
  </section>;
}
