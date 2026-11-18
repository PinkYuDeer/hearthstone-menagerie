import { render } from 'preact';
import { tabRoomToken } from './identity';
import { RoomApp } from './room-app';
import { createRoomClient } from './state/room';
import './styles/room.css';

const mount = document.getElementById('room-app');
if (!mount) throw new Error('房间页面缺少挂载位置');
const client = createRoomClient();
const search = new URLSearchParams(location.search);
const reference = (search.get('room') ?? search.get('r') ?? '').trim();
const chooseIdentity = search.get('identity') === 'choose';
const connect = () => {
  if (reference && !chooseIdentity) void client.open(reference, tabRoomToken()).catch(() => undefined);
};
render(<RoomApp client={client} reference={reference} chooseIdentity={chooseIdentity} />, mount);
connect();
window.addEventListener('pagehide', () => client.close());
window.addEventListener('pageshow', event => {
  if (event.persisted) connect();
});
