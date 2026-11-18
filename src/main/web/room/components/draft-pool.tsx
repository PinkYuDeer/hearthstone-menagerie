import { useCatalogAnimal } from './animal-card';
import { DraftAnimalCard } from './animal-choice';
import type { PhaseProps } from '../phase-props';
import type { PageDisplay, PageRegistration } from '../types';

type FieldValues = NonNullable<PageRegistration['values']>;
type Seat = PageDisplay['participants'][number];
type Send = (row: PageRegistration, answers?: FieldValues) => void;
export type AnimalNameMap = Readonly<Record<string, string>>;

export function DraftName({ value, labels }: { value: string; labels: AnimalNameMap }) {
  const reference = useCatalogAnimal(value);
  return <>{labels[value] ?? reference?.name ?? '图鉴资料加载中'}</>;
}

function availableKeys(values?: readonly unknown[]) {
  return new Set((values ?? []).filter((value): value is string => typeof value === 'string'));
}

export function DraftPool({ display, row, clear, labels, send, busy }: Pick<PhaseProps, 'display' | 'busy'> & {
  row?: PageRegistration;
  clear?: PageRegistration;
  labels: AnimalNameMap;
  send: Send;
}) {
  const stage = display.stage === 'ban';
  const pool = display.draft?.pool ?? [];
  const choice = typeof row?.values?.animalKey === 'string' ? row.values.animalKey : null;
  const bans = Array.isArray(row?.values?.roles) ? row.values.roles.filter((key): key is string => typeof key === 'string') : [];
  const keys = availableKeys(row?.form.properties?.animalKey?.enum);
  const banKeys = availableKeys(row?.form.properties?.roles?.items?.enum);
  const maxBans = row?.form.properties?.roles?.maxItems;
  const nullable = row?.form.properties?.animalKey?.enum?.includes(null) === true;
  const picks = new Map<string, Seat>();
  const banned = new Map<string, Seat>();
  for (const seat of display.participants) {
    if (seat.animalKey) picks.set(seat.animalKey, seat);
    for (const key of seat.bans) banned.set(key, seat);
  }
  const occupancy = (key: string) => banned.has(key) ? 2 : picks.has(key) ? 1 : 0;
  const ordered = [...pool].sort((a, b) => occupancy(a) - occupancy(b));
  return <section id="draft-pool" class="phase-panel draft-pool" aria-label="动物池">
    <h2>动物池</h2>
    <p class="phase-help">{stage
      ? '顺序选禁：鼠标左键禁用、右键选择；再点一次撤回。触屏或键盘可以直接使用选择与禁用按钮，Shift + Enter 可禁用。'
      : '可展开卡片查看技能。选中一张牌会立即提交；在准备就绪前后，改选都以最新房间记录为准。'}</p>
    {!row && <p class="phase-help">当前仅查看。下列动物能否由某位选手选择，以该选手的实际操作页为准。</p>}
    <ul class="draft-grid">{ordered.map(key => {
      const selected = choice === key;
      const ban = bans.includes(key);
      const pickOwner = picks.get(key);
      const banOwner = banned.get(key);
      const status = banOwner ? `${banOwner.name} · 禁用` : pickOwner ? `${pickOwner.name} · 已选` : undefined;
      const canSelect = row?.command && !busy && (selected ? stage ? nullable : !!clear?.command : keys.has(key));
      const canBan = row?.command && !busy && stage && (ban || banKeys.has(key) && maxBans !== undefined && bans.length < maxBans);
      const choose = () => {
        if (!row || !canSelect) return;
        if (stage) send(row, { animalKey: selected ? null : key, roles: bans.filter(value => value !== key) });
        else if (selected && clear) send(clear);
        else send(row, { animalKey: key });
      };
      const toggleBan = () => {
        if (!row || !canBan) return;
        send(row, { animalKey: selected ? null : choice, roles: ban ? bans.filter(value => value !== key) : [...bans, key] });
      };
      return <li key={key}>
        <DraftAnimalCard animalKey={key} label={labels[key]} mode={stage ? 'stage' : 'pick'} status={status}
          selected={selected} banned={ban || !!banOwner} onSelect={canSelect ? choose : undefined} onBan={canBan ? toggleBan : undefined} />
      </li>;
    })}</ul>
  </section>;
}
