export interface DiffPart {
  kind: 'equal' | 'delete' | 'insert';
  text: string;
}

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;
const words = (value: unknown) => segmenter
  ? Array.from(segmenter.segment(String(value ?? '')), item => item.segment) : Array.from(String(value ?? ''));

/** Word-level longest common subsequence: a rule revision shows what was removed and added. */
export function diffWords(before: unknown, after: unknown): DiffPart[] {
  const oldWords = words(before);
  const newWords = words(after);
  const lengths = Array.from({ length: oldWords.length + 1 }, () => new Uint32Array(newWords.length + 1));
  for (let i = oldWords.length - 1; i >= 0; i--) {
    for (let j = newWords.length - 1; j >= 0; j--) {
      lengths[i][j] = oldWords[i] === newWords[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const result: DiffPart[] = [];
  const append = (kind: DiffPart['kind'], text: string) => {
    const last = result.at(-1);
    if (last?.kind === kind) last.text += text;
    else result.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < oldWords.length || j < newWords.length) {
    if (i < oldWords.length && j < newWords.length && oldWords[i] === newWords[j]) {
      append('equal', oldWords[i++]);
      j++;
    } else if (i < oldWords.length && (j === newWords.length || lengths[i + 1][j] >= lengths[i][j + 1])) append('delete', oldWords[i++]);
    else append('insert', newWords[j++]);
  }
  return result;
}
