import { useCallback, useEffect, useState } from 'preact/hooks';

export type Loaded<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'failed' };
export type Load<T> = Loaded<T> & { retry: () => void };

/** Run one request when mounted and again on retry; a late answer of an earlier attempt is ignored. */
export function useLoaded<T>(load: () => Promise<T>, active = true): Load<T> {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Loaded<T>>({ state: 'loading' });
  useEffect(() => {
    if (!active) return;
    let current = true;
    setResult({ state: 'loading' });
    load().then(value => {
      if (current) setResult({ state: 'ready', value });
    }, () => {
      if (current) setResult({ state: 'failed' });
    });
    return () => {
      current = false;
    };
  }, [attempt, active]);
  const retry = useCallback(() => setAttempt(value => value + 1), []);
  return { ...result, retry };
}
