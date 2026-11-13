/** Explicit animal choices for opt-in isolated developer fixtures.
 * Production modules never import this module; these values are not business registries. */
const replayFirst = Object.freeze(['deer', 'weasel', 'mouse', 'cat', 'rabbit', 'fox', 'spider', 'mandarin-duck']);
export const replayGodAnimal = 'bear';
export const refreshPreviewGodAnimal = 'koi';
export const orderedReplayAnimals = keys => [
  ...replayFirst, ...keys.filter(key => !replayFirst.includes(key)),
];
