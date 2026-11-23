import { useEffect, useRef, useState } from 'preact/hooks';
import { hallPath } from '../hall/routes';

interface InviteProps {
  roomId: string;
  joinCode: string | null;
  compact?: boolean;
}

// Build a new URL, not a copy of the current URL: neither a viewer query nor a session fragment belongs in an invitation.
function linkToRoom(reference: string) {
  const link = new URL(hallPath, window.location.origin);
  link.searchParams.set('room', reference);
  return link.href;
}

export function SeatInvitation({ roomId, joinCode, compact = false }: InviteProps) {
  const [status, setStatus] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const url = linkToRoom(joinCode || roomId);
  const manual = status.startsWith('请手动复制');
  useEffect(() => {
    if (manual && compact) field.current?.focus();
  }, [manual, compact]);
  async function copy() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setStatus('邀请链接已复制。');
        return;
      }
    } catch {
      // Embedded/HTTP browsers can reject the clipboard API despite exposing it. Fall back to the visible field.
    }
    field.current?.focus();
    field.current?.select();
    try {
      if (document.execCommand?.('copy')) {
        setStatus('邀请链接已复制。');
        return;
      }
    } catch {
      // Keep the URL selected for copying manually.
    }
    setStatus(compact ? '请手动复制邀请链接。' : '已选中邀请链接，请使用复制或长按复制。');
  }
  if (compact) return <div class="room-invitation">
    <button class="room-button" type="button" onClick={() => { void copy(); }}>复制加入链接</button>
    <a href={url}>{url.replace(/^https?:\/\//, '')}</a>
    {status && <p role="status">{status}</p>}
    {manual && <input ref={field} readOnly aria-label="同站邀请链接" value={url}
      onFocus={event => event.currentTarget.select()} />}
  </div>;
  return <section class="phase-panel lobby-invite" aria-label="房间邀请">
    <h2>房间邀请</h2>
    {joinCode ? <>
      <p>房间短码：<strong class="lobby-code">{joinCode}</strong></p>
      <details><summary>完整房间编号</summary><p>{roomId}</p></details>
    </> : <p>房间编号：<strong>{roomId}</strong></p>}
    <p class="phase-help">将链接或房间号发给其他人。对方使用自己的账户和参赛身份进入。</p>
    <div class="lobby-invite-line">
      <input ref={field} type="url" readOnly aria-label="同站邀请链接" value={url} onFocus={e => e.currentTarget.select()} />
      <button type="button" onClick={() => { void copy(); }}>复制邀请链接</button>
    </div>
    <p role="status">{status}</p>
  </section>;
}
