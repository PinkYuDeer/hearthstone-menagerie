import type { PageCommand, PageDisplay, PageForm, PageRegistration, PublicRoomPage } from '../types';
import type { Viewer } from './preview-data';

type Person = PageDisplay['participants'][number];
const seatNumbers = Array.from({ length: 8 }, (_, i) => i + 1);
const nameForm: PageForm = { type: 'object', required: ['name'], properties: {
  name: { type: 'string', title: '选手名称', minLength: 1, maxLength: 24 } } };

function action(type: string, title: string, subject: PageRegistration['subject'], payload: PageCommand['payload'],
  form: PageForm = { type: 'object' }, confirmation?: string): PageRegistration {
  return { id: `roster:${type}:${subject.playerId ?? subject.seat}`, kind: 'declaration', status: 'available', title, blocking: null,
    subject, form, confirmation, command: { type, payload } };
}

const titleForm: PageForm = { type: 'object', required: ['title'], properties: {
  title: { type: 'string', title: '房间名称', minLength: 1, maxLength: 40 } } };
const voidForm: PageForm = { type: 'object', required: ['voidMatchConfirmed'], properties: {
  voidMatchConfirmed: { type: 'boolean', enum: [true], title: '我确认作废此次对局' } } };

/** The judge's 房间操作, as the room offers them: rename, fill the empty seats with test bots, dissolve. */
function roomOperations(people: Person[], title: string): PageRegistration[] {
  const free = seatNumbers.length - people.length;
  const rows: PageRegistration[] = [{ ...action('rename_room', '更改房间名称', {}, {}, titleForm), values: { title } }];
  if (free) rows.push(action('start_beta_test', '用测试人机补齐空位', {}, {}, undefined, `将由测试人机补齐剩余 ${free} 席，确认开始？`));
  rows.push(action('dissolve_room', '解散房间', {}, {}, voidForm, `确定解散「${title}」？不能继续当前赛事。`));
  return rows.map(row => ({ ...row, id: `roster:${row.command?.type}` }));
}

function availableSeats(people: Person[], visitor: Person, viewer: Viewer) {
  const rows: PageRegistration[] = [];
  const seated = people.some(p => p.id === visitor.id);
  for (const p of people) {
    if (viewer !== 'judge' && (viewer !== 'player' || p.id !== visitor.id)) continue;
    const player = { playerId: p.id };
    const choices = seatNumbers.filter(seat => seat !== p.seat);
    const form: PageForm = { type: 'object', required: ['seat'], properties: { seat: { type: 'integer', title: '目标座位',
      enum: choices, optionLabels: Object.fromEntries(choices.map(seat => [seat, `${seat} 号位`])) } } };
    rows.push(action('move_seat', `移动 ${p.name} 的座位`, player, player, form, `请核对 ${p.name} 的目标座位，如已有人将交换座位。`));
    if (viewer === 'judge') rows.push(action('kick', `移出 ${p.name}`, player, player, undefined, `确定从本场赛事移出 ${p.name}？`));
    else rows.push(action('leave', '本人离席', player, player));
  }
  for (const seat of seatNumbers.filter(n => !people.some(p => p.seat === n))) {
    if (viewer === 'judge') rows.push(action('set_seat', `代 ${seat} 号位登记选手`, { seat }, { seat, expectedPlayerId: null }, nameForm));
    if (viewer === 'player' && !seated) rows.push(action('join', `加入 ${seat} 号位`, { seat }, { seat }));
  }
  return rows;
}

/** The judge's desk in the demo lobby: the draw opens once every seat is taken, and its button then blinks. */
function deskControl(seated: number): PublicRoomPage['control'] {
  const open = seatNumbers.length - seated;
  return open > 0 ? { next: 'draw', command: null, blockers: [`还有 ${open} 个空位待入座`] }
    : { next: 'draw', command: { type: 'draw', payload: {} }, blockers: [] };
}

/** The preview owns only fictional lobby occupants. A change of perspective reads the same in-memory seating chart. */
export function previewLobby(seed: PublicRoomPage) {
  const visitor = seed.display.participants[0];
  let people = seed.display.participants;
  let title = seed.display.title;
  let serial = 0;
  function read(viewer: Viewer): PublicRoomPage {
    const playerId = viewer === 'player' && people.some(p => p.id === visitor.id) ? visitor.id : null;
    return { ...seed, display: { ...seed.display, title, participants: people, viewingAs: {
      role: viewer === 'player' && !playerId ? 'observer' : viewer, playerId }, lobby: { joinCode: null,
      seats: seatNumbers.map(seat => ({ seat, playerId: people.find(p => p.seat === seat)?.id ?? null, testBot: false })) } },
      registrations: [...availableSeats(people, visitor, viewer), ...viewer === 'judge' ? roomOperations(people, title) : []],
      control: viewer === 'judge' ? deskControl(people.length) : seed.control };
  }
  function apply(viewer: Viewer, { type, payload }: PageCommand) {
    if (viewer === 'judge' && type === 'rename_room') {
      const next = typeof payload.title === 'string' ? payload.title.trim() : '';
      if (!next) throw new Error('请输入房间名称');
      title = next;
      return read(viewer);
    }
    if (viewer === 'judge' && type === 'start_beta_test') {
      for (const seat of seatNumbers.filter(n => !people.some(p => p.seat === n))) {
        people = [...people, { ...visitor, id: `preview-bot-${++serial}`, name: `人机${serial}`, seat }];
      }
      return read(viewer);
    }
    if (viewer === 'judge' && type === 'dissolve_room') throw new Error('演示房间不能解散');
    if (viewer === 'judge' && type === 'draw') throw new Error('演示页不推进阶段，请在上方切换到“抽签揭晓”查看');
    const allowed = availableSeats(people, visitor, viewer).find(row => row.command?.type === type
      && Object.entries(row.command.payload).every(([field, value]) => payload[field] === value));
    if (!allowed) throw new Error('席位已变化，请重新选择操作');
    const target = people.find(p => p.id === payload.playerId);
    if (type === 'leave' || type === 'kick') people = people.filter(p => p !== target);
    else {
      const seat = payload.seat;
      if (typeof seat !== 'number' || !seatNumbers.includes(seat)) throw new Error('请选择有效座位');
      if (target && type === 'move_seat') {
        people = people.map(p => p === target ? { ...p, seat } : p.seat === seat ? { ...p, seat: target.seat } : p);
      } else if (type === 'join') people = [...people, { ...visitor, seat }];
      else if (type === 'set_seat') {
        const name = typeof payload.name === 'string' ? payload.name.trim() : '';
        if (!name || name.length > 24) throw new Error('请输入 1 至 24 字的选手名称');
        if (people.some(p => p.name === name)) throw new Error('选手名字不能重复');
        people = [...people, { ...visitor, id: `preview-entrant-${++serial}`, name, seat, connected: false }];
      }
    }
    return read(viewer);
  }
  return { read, apply };
}
