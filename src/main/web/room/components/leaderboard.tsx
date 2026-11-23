import type { PageDisplay } from '../types';
import { useCatalogAnimal } from './animal-card';
import { IdentityName, useStarrySurface } from './identity-effect';
import '../styles/room-layout.css';

type Standing = PageDisplay['standings'][number];

function AnimalLabel({ game, animalKey, current }: { game: number; animalKey: string; current?: boolean }) {
  const animal = useCatalogAnimal(animalKey);
  if (!animal) return null;
  return <span class="room-standing-animal" data-current={current || undefined}>
    <small>第 {game} 局</small>{animal.name}
  </span>;
}

function Standing({ display, row, rank, tied, preview }: {
  display: PageDisplay; row: Standing; rank: number; tied: boolean; preview: boolean;
}) {
  const player = display.participants.find(person => person.id === row.id);
  const god = display.symbiosis?.id === row.id ? display.symbiosis : null;
  const person = god ?? player;
  const own = display.viewingAs.playerId === row.id || (!!god && display.viewingAs.role === 'judge');
  const starry = useStarrySurface([row.id], 'leaderboard');
  if (!person?.name) return null;
  const place = player?.number ? `序号 ${player.number}` : player?.seat ? `座位 ${player.seat}` : '已离场';
  const archived = display.history.map(game => ({
    game: game.gameNumber,
    identity: game.identities?.find(identity => identity.id === row.id)?.animalKey,
    total: game.scores.find(score => score.participantId === row.id)?.total,
  }));
  const totals = archived.map(game => game.total).filter((score): score is number => score != null);
  const pending = preview ? display.scores.find(score => score.participantId === row.id)?.total : null;
  if (pending != null) totals.push(pending);
  const current = display.gameNumber;
  return <li class={starry.className || undefined} data-own={own || undefined}>
    {starry.ornament}
    <span class="room-standing-rank" data-podium={rank <= 3 || undefined} aria-label={`${tied ? '并列' : ''}第 ${rank} 名`}>
      {String(rank).padStart(2, '0')}{tied && <small>并列</small>}
    </span>
    <div class="room-standing-person">
      <strong><IdentityName id={row.id} name={person.name} /></strong>
      <small>{god ? '角色：上帝' : place}</small>
      {totals.length > 0 && <small>最高 {Math.max(...totals)} · 末局 {totals.at(-1)}</small>}
      <div class="room-standing-animals">
        {archived.map(({ game, identity }) => identity && <AnimalLabel key={game} game={game} animalKey={identity} />)}
        {person.animalKey && current != null && !archived.some(row => row.game === current)
          && <AnimalLabel game={current} animalKey={person.animalKey} current />}
      </div>
    </div>
    <b class="room-standing-total">{row.total}</b>
  </li>;
}

export function Leaderboard({ display }: { display: PageDisplay }) {
  const preview = display.settlement?.previewStandings;
  const rows = (preview ?? display.standings).filter(row =>
    display.symbiosis?.id === row.id || display.participants.some(person => person.id === row.id && person.name));
  const scored = display.history.length > 0 || !!preview;
  return <aside id="room-scoreboard" class="phase-panel room-scoreboard" aria-label="赛事积分">
    <div class="room-scoreboard-title"><h2>积分榜</h2><span>{preview ? '含本局结算' : '累计积分'}</span></div>
    <p>已完成 {display.history.length} 局{preview && ` · 第 ${display.gameNumber} 局结算中`}
      {display.plannedGames != null && ` · BO${display.plannedGames}`}</p>
    <p class="room-standing-rule">同分先比单局最高，再从末局逐局向前比较</p>
    {rows.length > 0 ? <ol class="room-standings" aria-label="累计积分">{rows.map((row, index) =>
      <Standing key={row.id} display={display} row={row} rank={scored ? row.rank : index + 1}
        tied={scored && (rows[index - 1]?.rank === row.rank || rows[index + 1]?.rank === row.rank)} preview={!!preview} />
    )}</ol> : <p>选手入座后，积分榜会出现在这里。</p>}
    {display.symbiosis && <p class="room-standing-rule">上帝同步共生者的完整结算积分，一同参与总榜与最终评定。</p>}
  </aside>;
}
