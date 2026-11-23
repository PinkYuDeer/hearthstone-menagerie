import './styles/base.css';
import '../css/animal-cards.css';
import { render } from 'preact';
import { tabRoomToken } from './identity';
import { hallUrl } from './hall/routes';
import { RoomApp } from './room-app';
import { createRoomClient } from './state/room';
import { isMode, isRoomId } from './demo/api';
import { createDemoClient } from './demo/client';
import { DemoApp } from './demo/demo-app';
import './styles/room.css';
import './styles/arena-world.css';
import './styles/arena-entry.css';
import { startArenaEntry } from './shell/arena-entry';
import { startArenaWorld } from './shell/arena-world';

const mount = document.getElementById('room-app');
if (!mount) throw new Error('房间页面缺少挂载位置');
const search = new URLSearchParams(location.search);
const roomReference = search.has('demo') ? '' : (search.get('room') ?? search.get('r') ?? '').trim();
const identityUrl = hallUrl(roomReference, true);
const identityLink = document.getElementById('remembered-identity-label');
if (identityLink instanceof HTMLAnchorElement) identityLink.href = identityUrl;
Object.assign(window, { ZooChooseIdentity: () => location.assign(identityUrl) });
startArenaEntry();
startArenaWorld();

function visit(connect: () => Promise<void>, close: () => void) {
  const open = () => {
    void connect().catch(() => undefined);
  };
  open();
  window.addEventListener('pagehide', close);
  window.addEventListener('pageshow', event => {
    if (event.persisted) open();
  });
}

if (search.has('demo')) {
  const client = createDemoClient();
  render(<DemoApp client={client} />, mount);
  visit(async () => {
    const demo = new URLSearchParams(location.search).get('demo') ?? '';
    if (isRoomId(demo)) await client.resume(demo);
    else if (isMode(demo)) await client.start(demo);
    else if (!demo) await client.start(null);
    else client.error.value = '没有这个演示模式或房间。';
  }, client.close);
} else {
  const client = createRoomClient();
  const chooseIdentity = search.get('identity') === 'choose';
  render(<RoomApp client={client} reference={roomReference} chooseIdentity={chooseIdentity} />, mount);
  if (roomReference && !chooseIdentity) visit(async () => {
    await client.open(roomReference, tabRoomToken());
  }, client.close);
}
