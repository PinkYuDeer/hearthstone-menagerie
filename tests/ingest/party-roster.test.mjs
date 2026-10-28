import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseRoomParty, partySignature, projectRoomParty, sanitizePartyRoster } from '../../lib/ingest-party-roster.mjs';
import { createIngestCompanionPresence } from '../../lib/ingest-companion-state.mjs';

const member = (slot, status, extra = {}) => ({ slot, status, readied: false, self: false,
  accountHi: '144115211015832391', accountLo: String(1000 + slot), name: `成员${slot}`, battleTag: null, duosRating: null, ...extra });
const roster = (...members) => ({ schema: 1, observedAt: 'ignored', source: 'hearthmirror_party', members });
const room = () => ({ id: 'room-1', phase: 'lobby', players: [
  { id: 'p1', seat: 1, name: '房主#1001', accountId: 'a1', membership: 'active' },
  { id: 'p2', seat: 2, name: '好友甲#2001', accountId: 'a2', membership: 'active' },
  { id: 'p3', seat: 3, name: '重名#3001', accountId: 'a3', membership: 'active' },
  { id: 'p4', seat: 4, name: '重名#3002', accountId: 'a4', membership: 'active' }] });

test('sanitizes a companion roster and rejects malformed reports as a whole', () => {
  const clean = sanitizePartyRoster(roster(member(1, 'joined', { battleTag: ' 好友甲#2001 ', name: '' }),
    member(0, 'leader', { self: true, duosRating: 99999, accountLo: 'x' })), 5);
  assert.deepEqual(clean.members.map(item => [item.slot, item.status, item.name, item.battleTag, item.duosRating, item.accountLo]),
    [[0, 'leader', '成员0', null, null, null], [1, 'joined', '好友甲', '好友甲#2001', null, '1001']]);
  assert.equal(clean.receivedAt, 5);
  assert.equal(sanitizePartyRoster(roster(member(0, 'leader'), member(0, 'joined')), 1), null, 'duplicate slot');
  assert.equal(sanitizePartyRoster(roster(member(0, 'vacant')), 1), null, 'unknown status');
  assert.equal(sanitizePartyRoster(roster(member(9, 'joined')), 1), null, 'slot range');
  assert.equal(sanitizePartyRoster(roster(member(0, 'joined', { self: true }), member(1, 'joined', { self: true })), 1), null);
  assert.equal(sanitizePartyRoster({ ...roster(member(0, 'leader')), schema: 2 }, 1), null);
  assert.equal(sanitizePartyRoster(roster(), 1), null);
  assert.equal(sanitizePartyRoster(roster(...Array.from({ length: 9 }, (_, i) => member(i % 8, 'joined'))), 1), null);
  assert.equal(sanitizePartyRoster(null, 1), null);
  assert.equal(sanitizePartyRoster(roster(member(0, 'joined', { battleTag: 'bad tag#12' })), 1).members[0].battleTag, null);
});

test('the leader\'s own report wins; otherwise the newest report is shown', () => {
  const report = (playerId, receivedAt, status) => ({ playerId, party: sanitizePartyRoster(roster(member(0, status, { self: true })), receivedAt) });
  assert.equal(chooseRoomParty([report('p2', 9, 'joined'), report('p1', 1, 'leader')]).playerId, 'p1');
  assert.equal(chooseRoomParty([report('p2', 3, 'joined'), report('p3', 7, 'joined')]).playerId, 'p3');
  assert.equal(chooseRoomParty([]), null);
  assert.equal(partySignature(report('p1', 1, 'leader').party), partySignature(report('p1', 2, 'leader').party));
});

test('projection names members without inventing suffixes, matches seats, and hides ratings and accounts from players', () => {
  const party = sanitizePartyRoster(roster(member(0, 'leader', { self: true, name: '房主', battleTag: '房主#1001' }),
    member(1, 'joined', { name: '好友甲', duosRating: 6100 }),
    member(2, 'joined', { name: '路人乙', duosRating: 6200 }),
    member(3, 'joining', { name: '重名', duosRating: 8400 })), Date.parse('2026-10-27T18:00:00Z'));
  const report = { playerId: 'p1', party };
  const judge = projectRoomParty(report, room(), { isJudge: true, playerId: null });
  assert.deepEqual(judge.members.map(item => [item.status, item.name, item.fullTag, item.playerId, item.duosRating]), [
    ['leader', '房主#1001', true, 'p1', null], ['joined', '好友甲', false, 'p2', 6100],
    ['joined', '路人乙', false, null, 6200], ['joining', '重名', false, null, 8400]]);
  assert.equal(judge.reporterPlayerId, 'p1'); assert.equal(judge.observedAt, '2026-10-27T18:00:00.000Z');
  const player = projectRoomParty(report, room(), { isJudge: false, playerId: 'p2' });
  assert.ok(player.members.every(item => !Object.hasOwn(item, 'duosRating')));
  assert.equal(JSON.stringify([judge, player]).includes('144115211015832391'), false);
  assert.equal(JSON.stringify([judge, player]).includes('accountLo'), false);
  assert.equal(projectRoomParty(report, room(), { isJudge: false, playerId: null }), null, 'spectators see nothing');
  assert.equal(projectRoomParty(null, room(), { isJudge: true }), null);
});

test('presence keeps a roster across omitted reports, clears it on an explicit null, and drops it when offline', () => {
  let time = 1000;
  const current = room(), rooms = { [current.id]: current }, account = { id: 'a1', name: '房主#1001' };
  const presence = createIngestCompanionPresence({ rooms: () => rooms, now: () => time, ttlMs: 20 });
  const resolution = { webState: { state: 'in_room', roomId: current.id, playerId: 'p1' } };
  const party = roster(member(0, 'leader', { self: true, name: '房主' }), member(1, 'joined', { name: '路人乙' }));
  assert.deepEqual(presence.record({ deviceId: 'd1', account, resolution, party }), [current.id]);
  presence.acknowledge(current.id, presence.version(current.id));
  assert.equal(presence.party(current.id).party.members.length, 2);
  assert.deepEqual(presence.record({ deviceId: 'd1', account, resolution, party }), [], 'same roster is not a new edge');
  assert.deepEqual(presence.record({ deviceId: 'd1', account, resolution }), [], 'frame resolutions keep the roster');
  assert.equal(presence.party(current.id).party.members.length, 2);
  const joined = roster(...party.members, member(2, 'joining', { name: '路人丙' }));
  assert.deepEqual(presence.record({ deviceId: 'd1', account, resolution, party: joined }), [current.id]);
  presence.acknowledge(current.id, presence.version(current.id));
  assert.deepEqual(presence.record({ deviceId: 'd1', account, resolution, party: null }), [current.id]);
  assert.equal(presence.party(current.id), null);
  presence.acknowledge(current.id, presence.version(current.id));
  presence.record({ deviceId: 'd1', account, resolution, party });
  presence.acknowledge(current.id, presence.version(current.id));
  time += 20; assert.deepEqual(presence.expire(), [current.id]);
  assert.equal(presence.party(current.id), null);
  const stranger = { id: 'someone-else', name: '房主#1001' };
  presence.record({ deviceId: 'd2', account: stranger, resolution, party });
  assert.equal(presence.party(current.id), null, 'a device that does not own the seat cannot report');
});

test('presence echoes the received revision so companions send only on change, and resets it when a resend is needed', () => {
  let time = 1000;
  const current = room(), rooms = { [current.id]: current }, account = { id: 'a1', name: '房主#1001' };
  const presence = createIngestCompanionPresence({ rooms: () => rooms, now: () => time, ttlMs: 20 });
  const resolution = { webState: { state: 'in_room', roomId: current.id, playerId: 'p1' } };
  const party = { ...roster(member(0, 'leader', { self: true, name: '房主' })), revision: 'rev-a' };
  assert.equal(presence.partyRevision('d1'), null);
  presence.record({ deviceId: 'd1', account, resolution, party });
  assert.equal(presence.partyRevision('d1'), 'rev-a');
  assert.equal(presence.party(current.id).party.revision, 'rev-a');
  time += 10; presence.record({ deviceId: 'd1', account, resolution });
  assert.equal(presence.partyRevision('d1'), 'rev-a', 'an omitted report keeps roster and echo');
  assert.equal(presence.party(current.id).party.members.length, 1);
  // A rejected report clears the roster but echoes its revision, so it is not resent in a loop.
  presence.record({ deviceId: 'd1', account, resolution, party: { ...roster(member(0, 'vacant')), revision: 'rev-bad' } });
  assert.equal(presence.party(current.id), null); assert.equal(presence.partyRevision('d1'), 'rev-bad');
  presence.record({ deviceId: 'd1', account, resolution, party: null });
  assert.equal(presence.partyRevision('d1'), null);
  presence.record({ deviceId: 'd1', account, resolution, party: { ...party, revision: 'rev-c' } });
  // Moving to another seat drops the roster and the echo so the companion re-reports.
  presence.record({ deviceId: 'd1', account: { id: 'a2', name: '好友甲#2001' },
    resolution: { webState: { state: 'in_room', roomId: current.id, playerId: 'p2' } } });
  assert.equal(presence.partyRevision('d1'), null); assert.equal(presence.party(current.id), null);
  // Outside any room the echo still stops repeats; going offline clears everything.
  presence.record({ deviceId: 'd2', account, resolution: { webState: { state: 'paired_idle' } }, party: { ...party, revision: 'rev-idle' } });
  assert.equal(presence.partyRevision('d2'), 'rev-idle');
  presence.record({ deviceId: 'd1', account, resolution, party: { ...party, revision: 'rev-d' } });
  time += 20; presence.expire();
  assert.equal(presence.partyRevision('d1'), null); assert.equal(presence.partyRevision('d2'), null);
  presence.record({ deviceId: 'd1', account, resolution });
  assert.equal(presence.party(current.id), null, 'a reconnecting device must re-report its roster');
});
