import { useCatalogAnimal } from './animal-card';
import { IdentityName } from './identity-effect';
import type { PageDisplay } from '../types';

export type ArchiveGame = PageDisplay['history'][number];
export type ArchivePerson = NonNullable<ArchiveGame['identities']>[number];

export function archivedName(game: ArchiveGame, id: string, currentNames: ReadonlyMap<string, string>) {
  const saved = game.identities?.find(person => person.id === id)?.name;
  return saved || (currentNames.has(id) ? `现名：${currentNames.get(id)}（当时姓名未记录）` : '姓名未记录');
}

export function RoundAnimal({ person, boundName }: { person?: ArchivePerson; boundName?: string }) {
  const animal = useCatalogAnimal(person?.animalKey ?? null);
  const form = useCatalogAnimal(person?.formAnimalKey ?? null);
  const copy = useCatalogAnimal(person?.copiedAnimalKey ?? null);
  if (!person?.animalKey) return <span class="no-skill">无动物记录</span>;
  const god = person.kind === 'god';
  const labels = [animal?.name, form?.name, copy?.name].filter(Boolean);
  const label = labels.length ? labels.join(' → ') : '图鉴资料加载中';
  return <><span class={`round-animal${god ? ' is-god' : ''}${copy ? ' is-parrot' : ''}`} title={animal?.skill}>
    {god ? '上帝 · ' : ''}{label}
  </span>{boundName && <small class="god-history-binding">共生 {boundName}</small>}</>;
}

export function RoundReferees({ game }: { game: ArchiveGame }) {
  const names = new Map(game.referees?.map(person => [person.name, person.role]));
  const god = game.identities?.find(person => person.kind === 'god');
  if (god?.name) names.set(god.name, 'god');
  return <p class="field-help round-referees" data-round-referees={game.gameNumber}>
    <strong>第 {game.gameNumber} 局参与裁判</strong> · {names.size ? [...names].map(([name, role], i) =>
      <span key={name}>{i > 0 && '、'}<IdentityName id={name === god?.name ? god.id : name} name={name} />
        （{role === 'god' ? '上帝' : role === 'auxiliary' ? '辅助裁判' : '身份未记录'}）</span>) : '未记录'}
  </p>;
}
