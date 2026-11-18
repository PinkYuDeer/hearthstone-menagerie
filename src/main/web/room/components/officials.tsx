import type { PageDisplay } from '../types';
import { AnimalCard } from './animal-card';

export function Officials({ display, name }: { display: PageDisplay; name: (id: string) => string }) {
  const revealed = display.stage === 'settlement' || display.stage === 'finished';
  const god = display.symbiosis;
  const others = display.referees.filter(person => person.name !== god?.name);
  if (!god && !others.length) return null;
  return <section class="phase-panel" aria-label="上帝与裁判席">
    <h2>上帝与裁判席</h2>
    {god && <div class="phase-official">
      <h3>{god.name} <small>上帝 · 共生</small></h3>
      {display.playing?.symbiosisStatus && <p>{display.playing.symbiosisStatus}</p>}
      {god.animalKey && <AnimalCard animalKey={god.animalKey} />}
      {god.boundPlayerId && <p>共生对象：{name(god.boundPlayerId)}</p>}
      {!god.boundPlayerId && (revealed || display.viewingAs.role !== 'judge') && <p class="phase-help">
        {revealed ? '本局未确认共生对象。' : '共生对象与技能详情在结算前不公开。'}
      </p>}
    </div>}
    {others.length > 0 && <div class="phase-official"><h3>辅助裁判</h3>
      <ul>{others.map(person => <li key={person.id}>{person.name}</li>)}</ul></div>}
  </section>;
}
