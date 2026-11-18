const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function BeijingTime({ at }: { at: string }) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const title = date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) + '（北京时间）';
  return <time dateTime={at} title={title}>{time.format(date)}</time>;
}
