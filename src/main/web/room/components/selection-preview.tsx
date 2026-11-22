import type { PageDisplay } from '../types';
import { HeroPortrait } from './seat-loadout';
import { useDarkGiftMotes } from '../state/dark-gift-motes';
import '../styles/selection-preview.css';

type Choice = NonNullable<PageDisplay['playing']>['choices'][number];
type Card = Choice['cards'][number];
const labels: Record<string, string> = {
  hero_selection: '英雄', trinket: '饰品', dark_gift_discover: '黑暗之赐', hero_power: '英雄技能', quest_reward: '任务奖励', quest: '任务',
};

function Offer({ card, hero, settled, index }: { card: Card; hero: boolean; settled: boolean; index: number }) {
  const motes = useDarkGiftMotes<HTMLLIElement>(card.darkGifts.length > 0);
  const art = card.imageId ? { backgroundImage: `url('https://art.hearthstonejson.com/v1/256x/${card.imageId}.jpg')` } : undefined;
  const detail = [card.power && `英雄技能：${card.power.name}\n${card.power.text}`, card.text,
    ...card.darkGifts.map(gift => `✦ ${gift.name}：${gift.text}`)].filter(Boolean).join('\n');
  return <li ref={motes} class="selection-preview-card" tabIndex={0} style={{ '--offer-index': String(index) }}
    data-selected={card.selected || undefined} data-passed={settled && !card.selected || undefined}
    aria-label={`${card.name}${card.selected ? ' · 已选择' : ''}`}>
    {hero ? <HeroPortrait card={card} />
      : <span class={`seat-loadout-art${card.imageId ? '' : ' is-empty'}`} style={art} aria-hidden="true" />}
    <strong>{card.name}</strong>
    {card.selected && <span class="selection-preview-picked">已选择</span>}
    {card.power && <small>{card.power.name}</small>}
    {card.darkGifts.length > 0 && <small class="selection-preview-gifts">{card.darkGifts.map(gift => `✦${gift.name}`).join(' ')}</small>}
    {detail && <p class="seat-loadout-tip">{detail}</p>}
  </li>;
}

/** The seat's newest choice face up, as the game offers it (the old hero-selection preview): an open offer first, else
 * the newest pick, which stays highlighted while the other offers dim. Only the seat's owner and the judges receive it. */
export function SelectionPreview({ choices }: { choices: Choice[] }) {
  const row = choices.filter(choice => choice.cards.length > 0)
    .sort((a, b) => b.gameRound - a.gameRound || Number(a.status === 'selected') - Number(b.status === 'selected'))[0];
  if (!row) return null;
  const label = labels[row.category] ?? '选择', settled = row.status === 'selected', hero = row.category === 'hero_selection';
  const when = row.gameRound > 0 ? `第 ${row.gameRound} 回合` : '开局';
  return <section class="selection-preview" data-category={row.category} data-settled={settled || undefined}
    aria-label={`${label}选择 · ${when}`}>
    <h4>{settled ? `已选择${label}` : `正在选择${label}`}<small> · {when}</small></h4>
    <ul class="selection-preview-grid" data-count={row.cards.length}>
      {row.cards.map((card, index) => <Offer key={`${row.category}:${card.cardId ?? card.name}:${index}`} card={card} hero={hero}
        settled={settled} index={index} />)}
    </ul>
  </section>;
}
