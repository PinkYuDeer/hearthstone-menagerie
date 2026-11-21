export interface Change {
  kind: 'equal' | 'delete' | 'insert';
  text: string;
}

function words(value: unknown) {
  const text = String(value ?? '');
  if (typeof Intl.Segmenter !== 'function') return Array.from(text);
  return Array.from(new Intl.Segmenter('zh', { granularity: 'word' }).segment(text), item => item.segment);
}

/** Word-level longest common subsequence between two versions of a rule text. */
export function wordDiff(before: unknown, after: unknown): Change[] {
  const old = words(before);
  const next = words(after);
  const lengths = Array.from({ length: old.length + 1 }, () => new Uint32Array(next.length + 1));
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = next.length - 1; j >= 0; j--) {
      lengths[i][j] = old[i] === next[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const result: Change[] = [];
  const append = (kind: Change['kind'], text: string) => {
    const last = result.at(-1);
    if (last?.kind === kind) last.text += text;
    else result.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && old[i] === next[j]) {
      append('equal', old[i]);
      i++;
      j++;
    } else if (i < old.length && (j === next.length || lengths[i + 1][j] >= lengths[i][j + 1])) append('delete', old[i++]);
    else append('insert', next[j++]);
  }
  return result;
}
