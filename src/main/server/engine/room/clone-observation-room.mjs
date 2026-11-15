/** Clone persistent command state without cloning or reconstructing its selected RAM observation boundary. */
export function cloneObservationRoom(room) {
  const { observationInputs, ...persistent } = room;
  const copy = structuredClone(persistent);
  if (Object.hasOwn(room, 'observationInputs')) Object.defineProperty(copy, 'observationInputs',
    { value: observationInputs, enumerable: false, writable: true, configurable: true });
  return copy;
}
