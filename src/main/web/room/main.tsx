import './styles/base.css';
import '../css/animal-cards.css';
import '../css/god-service-compass.css';
import { render } from 'preact';
import { tabRoomToken } from './identity';
import { hallUrl } from './hall/routes';
import { RoomApp } from './room-app';
import { createRoomClient } from './state/room';
import { isMode, isRoomId } from './demo/api';
import { createDemoClient } from './demo/client';
import { DemoApp } from './demo/demo-app';
import { RoomPreview } from './demo/preview-app';
import { TutorialChooser } from './hall/tutorial-chooser';
import './styles/room.css';
import './styles/arena-world.css';
import './styles/arena-entry.css';
import { startArenaEntry } from './shell/arena-entry';
import { startArenaWorld } from './shell/arena-world';
import { installArenaNavigation } from './shell/arena-navigation';
import * as identityForm from './identity-dialog';

const mount = document.getElementById('room-app');
if (!mount) throw new Error('房间页面缺少挂载位置');
Object.assign(window, { ZooIdentityForm: identityForm });
startArenaEntry();
startArenaWorld();

let closeVisit: (() => void) | undefined;
function openPage() {
  if (document.querySelector('.arena-hall')) void identityForm.prepareIdentityForm().catch(() => undefined);
  document.querySelector<HTMLDialogElement>('.arena-identity-dialog[open]')?.close();
  closeVisit?.();
  const search = new URLSearchParams(location.search);
  const chooseIdentity = search.get('identity') === 'choose';
  if (chooseIdentity) {
    const url = new URL(location.href);
    url.searchParams.delete('identity');
    history.replaceState(history.state, '', url);
  }
  const roomReference = (search.get('room') ?? search.get('r') ?? '').trim();
  const identityLink = document.getElementById('remembered-identity-label');
  if (identityLink instanceof HTMLAnchorElement) identityLink.href = hallUrl(roomReference, true);
  if (search.get('demo') === 'preview') {
    closeVisit = undefined;
    render(<RoomPreview key={location.search} />, mount!);
    return;
  }
  if (search.get('demo') === 'choose') {
    closeVisit = undefined;
    render(<TutorialChooser key={location.search} />, mount!);
    return;
  }
  if (search.has('demo')) {
    const client = createDemoClient();
    closeVisit = client.close;
    render(<DemoApp key={location.search} client={client} />, mount!);
    const demo = search.get('demo') ?? '';
    if (isRoomId(demo)) void client.resume(demo).catch(() => undefined);
    else if (isMode(demo)) void client.start(demo).catch(() => undefined);
    else if (!demo) void client.start(null).catch(() => undefined);
    else client.error.value = '没有这个演示模式或房间。';
    return;
  }
  const client = createRoomClient();
  closeVisit = client.close;
  render(<RoomApp key={location.search} client={client} reference={roomReference} />, mount!);
  if (roomReference) {
    void client.open(roomReference, tabRoomToken()).then(() => identityForm.prepareIdentityForm()).catch(() => undefined);
  }
  if (chooseIdentity) window.dispatchEvent(new Event('zoo:choose-identity'));
}

installArenaNavigation(openPage);
window.addEventListener('zoo:identity-saved', () => {
  const params = new URLSearchParams(location.search);
  if (!params.has('demo') && (params.has('room') || params.has('r'))) openPage();
});
window.addEventListener('pagehide', () => closeVisit?.());
window.addEventListener('pageshow', event => {
  if (event.persisted) openPage();
});
openPage();
