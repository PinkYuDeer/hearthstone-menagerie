/** Registration work is private; public room standings are a separate view. */
export function registrationOwnedBy(item, viewer) {
  if (viewer.isJudge === true) return true;
  if (!viewer.playerId) return false;
  if (item.playerId) return item.playerId === viewer.playerId;
  return item.visibility !== 'owner_and_judge' && item.playerIds?.includes(viewer.playerId) === true;
}
export function visibleRegistrationRequirement(item, viewer, delegated = false) {
  if (viewer.isJudge === true) return structuredClone(item);
  if (!viewer.playerId) return null;
  if (item.shared) {
    if (!item.missingPlayerIds?.includes(viewer.playerId)) return null;
    return {...structuredClone(item),missingPlayerIds:[viewer.playerId],manualPlayerIds:[viewer.playerId],
      registrationForms:(item.registrationForms??[]).map(f=>({...structuredClone(f),fields:f.fields.map(field=>
        (field.name??field.key)==='playerId'?{...field,const:viewer.playerId}:field)}))};
  }
  return registrationOwnedBy(item,viewer) || delegated ? structuredClone(item) : null;
}
export function visibleRegistrationRecord(record, viewer) {
  if (!record) return null;
  if (viewer.isJudge === true) return structuredClone(record);
  if (record?.type === 'final_placements_complete') {
    const placements = record.payload?.placements?.filter(p=>p.playerId===viewer.playerId)??[];
    return placements.length ? {...structuredClone(record),playerId:viewer.playerId,payload:{placements}} : null;
  }
  return registrationOwnedBy(record,viewer)?structuredClone(record):null;
}
