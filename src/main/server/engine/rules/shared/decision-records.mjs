/** Direct access to J leaves; manual fact inputs live in records.facts. */
export const decisionRecords = room => room.current?.records?.decisions ?? null;
