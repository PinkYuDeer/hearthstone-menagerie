import { useEffect, useRef, useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { copyText, isBattleTag } from '../state/battletag';
import '../styles/battletag-copy.css';

const interactive = 'button,a,input,select,textarea,label,form,summary,details,[contenteditable]';
type Pointer = { id: number; x: number; y: number; moved: boolean };
type Handlers = 'tabIndex' | 'title' | 'onPointerDown' | 'onPointerMove' | 'onPointerCancel' | 'onClick' | 'onKeyDown';
export type CopyCard = Pick<JSX.HTMLAttributes<HTMLLIElement>, Handlers> & { 'data-copy-battletag'?: '' };

/**
 * Clicking a seat card's blank area copies that player's Battle.net ID, as the old lobby, draw and pregame cards did. Drags,
 * text selections and clicks on the card's own controls are left alone. Returns the card's handlers, its hover hint and the
 * copy result.
 */
export function useBattleTagCopy(name: string | null | undefined) {
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const pointer = useRef<Pointer | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!name) return { card: {} as CopyCard, hint: null, status: null };
  const show = (text: string, failed = false) => {
    clearTimeout(timer.current);
    setMessage({ text, failed });
    timer.current = setTimeout(() => setMessage(null), 2400);
  };
  const copy = async () => {
    if (!isBattleTag(name)) return show('这位选手尚未填写完整战网 ID，请先补全。', true);
    const tag = name.trim();
    try {
      await copyText(tag);
      show(`已复制 ${tag}`);
    } catch {
      show(`无法写入剪贴板，选手战网 ID：${tag}`, true);
    }
  };
  const card: CopyCard = {
    tabIndex: 0,
    title: `点击卡片空白区域复制选手战网ID：${name}`,
    'data-copy-battletag': '',
    onPointerDown: event => { pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }; },
    onPointerMove: event => {
      const start = pointer.current;
      if (start && start.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6) start.moved = true;
    },
    onPointerCancel: () => { if (pointer.current) pointer.current.moved = true; },
    onClick: event => {
      const moved = pointer.current?.moved;
      pointer.current = null;
      const target = event.target as Element | null;
      if (moved || event.defaultPrevented || event.button !== 0 || target?.closest(interactive)) return;
      const selection = globalThis.getSelection?.();
      if (selection && !selection.isCollapsed && String(selection)) return;
      void copy();
    },
    onKeyDown: event => {
      if (event.target !== event.currentTarget || event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      void copy();
    },
  };
  const hint = <span class="battletag-hint" aria-hidden="true">点击卡片空白区域复制选手战网ID</span>;
  const status = message && <span class="battletag-status" role="status" data-failed={message.failed || undefined}>{message.text}</span>;
  return { card, hint, status };
}
