import { render } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Seat } from '../../room/phases/lobby';
import { Champion } from '../../room/phases/finished';
import { StandingRow } from '../../room/components/results';
import { IdentityEffects } from '../../room/components/identity-effect';
import type { PageDisplay } from '../../room/types';
import { acceptsPreviewMessage, normalizePreviewImages, slots, type Slot } from './images';
import '../../css/workshop-preview.css';

const participant = {
  id: 'preview',
  name: '预览园长#1000',
  seat: 1,
  number: 1,
  connected: true,
  animalKey: null,
  bans: [],
  placement: 1,
  total: 24
};
const seat = { seat: 1, playerId: participant.id, testBot: false };
const standing = { id: participant.id, rank: 1, total: participant.total };
const display: PageDisplay = {
  participants: [participant],
  symbiosis: null,
  standings: [standing],
  scores: [],
  referees: [],
  roomId: 'preview',
  title: '皮肤预览',
  stage: 'finished',
  gameNumber: 1,
  plannedGames: 1,
  revision: 1,
  viewingAs: { role: 'player', playerId: participant.id },
  history: [{ gameNumber: 1, scores: [] }],
  resultConflicts: [],
  finished: { winnerIds: [participant.id], highestById: { [participant.id]: 24 } }
};
const name = () => participant.name;

function Scene({ slot, source, example }: { slot: Slot; source?: string; example: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const rendered =
    example && !source ? { ...display, participants: [{ ...participant, identityEffect: 'starry' as const }] } : display;
  const image = source && !failed ? `url("${source}")` : undefined;
  useLayoutEffect(() => {
    const host = viewport.current!,
      content = scene.current!;
    function scale() {
      const single = !!document.documentElement.dataset.workshopSingle;
      const height = Math.max(1, content.offsetHeight);
      const factor = Math.min(1, host.clientWidth / slot.width, single ? host.clientHeight / height : 1);
      content.style.transform = `scale(${factor})`;
      content.style.left = `${Math.max(0, (host.clientWidth - slot.width * factor) / 2)}px`;
      if (!single) host.style.height = `${Math.ceil(height * factor)}px`;
    }
    scale();
    const observer = new window.ResizeObserver(scale);
    observer.observe(host);
    observer.observe(content);
    return () => observer.disconnect();
  }, [slot]);
  return (
    <section class="workshop-preview-region" data-workshop-region={slot.id}>
      <header class="workshop-preview-label">
        <h2>{slot.label}</h2>
        <p>
          {failed
            ? '图片无法载入 · 默认外观'
            : source
              ? '使用投稿图片'
              : example
                ? '星空之神 · 正式页面效果'
                : '未提供图片 · 默认外观'}
        </p>
      </header>
      {source && <img hidden alt="" src={source} onError={() => setFailed(true)} />}
      <div ref={viewport} class="workshop-preview-viewport">
        <div ref={scene} inert class="workshop-preview-scene phase-page" style={{ width: slot.width, '--workshop-image': image }}>
          <IdentityEffects display={rendered} profiles={false}>
            {slot.id === 'seat' ? (
              <ol class="lobby-page lobby-seat-grid">
                <Seat display={rendered} seat={seat} rows={[]} busy submit={async () => {}} upload={async () => []} />
              </ol>
            ) : slot.id === 'champion' ? (
              <div class="finished-page">
                <Champion display={rendered} name={name} />
              </div>
            ) : (
              <ol class="phase-totals">
                <StandingRow person={standing} name={name} />
              </ol>
            )}
          </IdentityEffects>
        </div>
      </div>
    </section>
  );
}

const root = document.getElementById('workshop-preview-app')!;
let images = new Map<string, string>();
let example = false;
function refresh() {
  const single = slots.find((slot) => slot.id === location.hash.slice(1));
  if (single) document.documentElement.dataset.workshopSingle = single.id;
  else delete document.documentElement.dataset.workshopSingle;
  render(
    <>
      <header class="workshop-preview-heading">
        <h1>皮肤创意预览</h1>
      </header>
      <div id="workshop-preview-regions">
        {(single ? [single] : slots).map((slot) => (
          <Scene key={slot.id + (images.get(slot.id) ?? '')} slot={slot} source={images.get(slot.id)} example={example} />
        ))}
      </div>
    </>,
    root
  );
}
window.addEventListener('message', (event) => {
  if (!acceptsPreviewMessage(event, window.parent, location.origin)) return;
  images = normalizePreviewImages(event.data.images);
  example = event.data.example === true;
  if (['light', 'dark'].includes(event.data.theme)) document.documentElement.dataset.theme = event.data.theme;
  refresh();
});
window.addEventListener('hashchange', refresh);
refresh();
if (window.parent !== window) window.parent.postMessage({ type: 'zoo:workshop-preview-ready' }, location.origin);
