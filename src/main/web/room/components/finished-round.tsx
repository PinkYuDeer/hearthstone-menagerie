import { AnimalCard } from './animal-card';
import { ScoreSheet } from './results';
import type { PageDisplay } from '../types';

type Game = PageDisplay['history'][number];
type Identity = NonNullable<Game['identities']>[number];

export function IdentityCard({ person, name }: { person: Identity; name: (id: string) => string }) {
  return <li data-participant-id={person.id}>
    <h4>{name(person.id)}</h4>
    <p>{person.kind === 'god' ? '上帝 · 共生' : '本局选手'}</p>
    {person.animalKey ? <div><strong>{person.kind === 'god' ? '借用动物' : '本局动物'}</strong>
      <AnimalCard animalKey={person.animalKey} /></div> : <p class="phase-help">未记录动物身份</p>}
    {person.formAnimalKey && <div><strong>确认形态</strong><AnimalCard animalKey={person.formAnimalKey} /></div>}
    {person.copiedAnimalKey && <div><strong>复制能力</strong><AnimalCard animalKey={person.copiedAnimalKey} /></div>}
    {person.kind === 'god' && <p>共生对象：{person.boundPlayerId ? name(person.boundPlayerId) : '未记录'}</p>}
  </li>;
}

export function FinishedRound({ game, currentNames }: { game: Game; currentNames: ReadonlyMap<string, string> }) {
  const identities = new Map((game.identities ?? []).map(person => [person.id, person]));
  function name(id: string) {
    const original = identities.get(id);
    const current = currentNames.get(id);
    const value = original?.name || (current ? `现名：${current}（当时姓名未记录）` : '姓名未记录');
    return original?.kind === 'god' ? `上帝 · ${value}` : value;
  }
  const god = (id: string) => Number(identities.get(id)?.kind === 'god');
  const ordered = [...game.scores].sort((a, b) => god(a.participantId) - god(b.participantId)
    || (a.placement ?? Infinity) - (b.placement ?? Infinity));
  return <>
    <h3>第 {game.gameNumber} 局 · 已归档</h3>
    {ordered.length ? <ScoreSheet archived rows={ordered} name={name} label={`第 ${game.gameNumber} 局冻结积分明细`} />
      : <p class="phase-help">本局未记录可展示的分数。</p>}
    <section class="finished-identities" aria-label="本局归档身份">
      <h3>本局归档身份</h3>
      {game.identities?.length ? <ul>{game.identities.map(person => <IdentityCard key={person.id} person={person} name={name} />)}</ul>
        : <p>本局未记录身份资料。</p>}
    </section>
    <section aria-label="本局参与裁判">
      <h3>本局参与裁判</h3>
      {game.referees?.length ? <ul>{game.referees.map((person, index) => <li key={index}>
        {person.name}{person.role === 'god' ? '（上帝）' : person.role === 'auxiliary' ? '（辅助裁判）' : '（身份未记录）'}
      </li>)}</ul> : <p>本局未记录参与裁判。</p>}
    </section>
  </>;
}
