// Spawn failure emits error+close without exit. Retrying only from close covers
// both creation failure and later exit, while scheduling once per child.
export function superviseFormalParser(child, { retry, onFailure, isStopped = () => false,
  schedule = setTimeout, cancel = clearTimeout, delayMs = 3000 }) {
  let stopped = false, reported = false, timer;
  const inactive = () => stopped || isStopped();
  const report = code => {
    if (inactive() || reported) return;
    reported = true; onFailure(code);
  };
  child.once('error', () => report('PARSER_START_FAILED'));
  child.once('exit', () => report('PARSER_EXITED'));
  child.once('close', () => {
    if (inactive()) return;
    report('PARSER_EXITED');
    timer = schedule(() => { timer = undefined; if (!inactive()) retry(); }, delayMs);
  });
  return {
    stop() {
      stopped = true;
      if (timer !== undefined) cancel(timer);
      timer = undefined;
    },
  };
}
