/** Canonical references for records already qualified by their read boundary. */
export const diceReferences = lock => [{ kind: 'lock.dice',
  identity: { useId: lock.useId, id: lock.id ?? null }, key: { useId: lock.useId },
  source: lock.authority ?? lock.source ?? 'recorded', visibility: 'public' }];

export function resolutionReferences(row) {
  if (row.provenance?.recordId == null) return [];
  const panda = row.kind === 'pandaRuling';
  return [{ kind: panda ? 'panda.ruling' : 'viper.target',
    source: row.authority ?? 'recorded', visibility: 'judge',
    identity: { recordId: row.provenance.recordId },
    key: panda ? { instanceId: row.instanceId } : { useId: row.useId, hitIndex: row.hitIndex } }];
}
