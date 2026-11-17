import { factRecordRows, factInput, factId, factPlayerId, factReviewState, eliminationValues } from '#server/engine/rules/shared/fact-records.mjs';
// This projection is used only behind the authenticated, isolated test console.
// Game observations and website declarations deliberately keep their own sources.
const secret = /token|password|proof|cookie|secret|authorization|cipher/i;
const safe = value => {
  if (Array.isArray(value)) return value.map(safe);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !secret.test(key)).map(([key, child]) => [key, safe(child)]));
  return value;
};

export function websiteRecordsForDev(room, governance = []) {
  const records = Object.fromEntries(['identity', 'rounds', 'ranking', 'economy', 'skills', 'random', 'scoring', 'review', 'governance', 'provenance'].map(key => [key, []]));
  const add = (category, type, id, data, siteGameNumber, status) => records[category].push({
    id, type, source: 'website', roomId: room.id, siteGameNumber,
    ...(status ? { status } : {}), data: safe(data),
  });
  const currentNumber = room.meta?.gameNumber ?? 1;
  const snapshots = [...(room.games ?? []).map(round => ({ ...round, siteGameNumber: round.number, confirmed: true })),
    { ...room.current, siteGameNumber: currentNumber, confirmed: false }];
  for (const snapshot of snapshots) {
    const n = snapshot.siteGameNumber;
    const selected = { id: room.id, meta: { ...room.meta, gameNumber: n }, current: snapshot,
      observationInputs: snapshot.confirmed ? snapshot.observationInputs : room.observationInputs };
    // A committed current game also exists in history. Prefer its immutable copy.
    if (!snapshot.confirmed && (room.games ?? []).some(round => round.number === n && round.confirmedAt)) continue;
    const status = snapshot.confirmed ? 'confirmed' : 'current';
    add('rounds', 'site_game', `round:${n}`, { rulesVersion: snapshot.records.draft.rulesVersion ?? null,
      phase: snapshot.confirmed ? 'settled' : room.meta?.phase, confirmedAt: snapshot.confirmedAt ?? null }, n, status);
    for (const player of room.roster.players ?? []) add('identity', 'animal_assignment', `player:${n}:${player.id}`, {
      playerId: player.id, name: player.name, seat: player.seat, animalKey: snapshot.records.draft.picks?.[player.id] ?? null,
      bans: snapshot.records.draft.bans?.[player.id] ?? null,
      binding: !snapshot.confirmed ? Object.values(room.meta?.testMode?.live?.automation?.participants ?? {}).find(p => p.roomPlayerId === player.id) ?? null : null,
    }, n, status);
    add('ranking', 'site_rankings', `ranks:${n}`, { rankings: snapshot.rankings ?? [],
      eliminationRounds: eliminationValues(selected), confirmedAt: snapshot.confirmedAt ?? null }, n, status);
    for (const declaration of snapshot.records.declarations.uses) {
      const review = snapshot.records.decisions.declarationReviews?.find(row => row.id === declaration.id);
      const execution = (snapshot.records.receipts.declarationReceipts ?? []).find(row => row.id === declaration.id);
      const record = { declaration, review, execution };
      add('skills', 'animal_skill', declaration.id, record, n, review?.status);
      if (Object.keys(declaration.payload).some(key => /predict|guess|roll|random|dice|winnerId|lastId/i.test(key)))
        add('random', 'skill_declaration', declaration.id, record, n, review?.status);
      for (const reply of execution?.replies ?? [])
        add('review', 'skill_evidence', reply.id ?? `${declaration.id}:${records.review.length}`, reply, n, review?.status);
    }
    if (snapshot.god && (snapshot.records.draft.godAnimalKey != null || snapshot.god.boundPlayerId != null))
      add('random', 'god_choices', `god:${n}`, { animalKey: snapshot.records.draft.godAnimalKey,
        chosenAt: snapshot.records.draft.godChosenAt, ...snapshot.god }, n, status);
    for (const [field, type] of [['skillTrace', 'score_event'], ['skillResults', 'skill_score'], ['results', 'settled_score']])
      for (const [i, row] of (snapshot[field] ?? []).entries()) add('scoring', type, `${field}:${n}:${i}`, row, n, snapshot.confirmed ? 'confirmed' : 'preview');
    if (snapshot.records.decisions.scoreAdjustments && Object.keys(snapshot.records.decisions.scoreAdjustments).length)
      add('scoring', 'judge_adjustments', `adjustments:${n}`, snapshot.records.decisions.scoreAdjustments, n, status);
    if (snapshot.godResult) add('scoring', 'god_score', `god-score:${n}`, snapshot.godResult, n, status);
    for (const collection of ['combatEvents', 'combatClaims', 'battleClaims', 'achievementClaims', 'coverageClaims', 'damageClaims'])
      for (const row of factRecordRows(selected, collection))
        add('review', collection, factId(row), row, n, factReviewState(row) ?? status);
    for (const row of factRecordRows(selected, 'achievementClaims')) {
      const input = factInput(row);
      if (Number.isSafeInteger(input.coinCap)) add('economy', 'declared_coin_cap', factId(row), { ...input, id: factId(row), playerId: factPlayerId(row),
        origin: 'player_declaration', verified: factReviewState(row) === 'approved', automatic: false,
      }, n, factReviewState(row) ?? 'pending');
    }
    for (const [i, notice] of (snapshot.notices ?? []).entries()) add('provenance', 'notification', notice.id ?? `notice:${n}:${i}`, notice, n, notice.status);
  }
  add('scoring', 'tournament_totals', `totals:${room.id}`, { totals: room.totals ?? {}, baseScores: room.meta?.baseScores ?? [], winnerIds: room.winnerIds ?? [] }, currentNumber, room.meta?.phase === 'finished' ? 'confirmed' : 'current');
  for (const judge of room.roster?.judges ?? []) add('governance', 'room_judge', judge.id, {
    id: judge.id, name: judge.name, joinedAt: judge.joinedAt,
    qualification: null, note: '房间身份不证明有效裁判证或等级。',
  }, currentNumber, 'observed');
  for (const row of governance) add('governance', row.type, row.id, row, null, row.status);
  add('provenance', 'room_revision', `revision:${room.id}:${room.meta?.revision}`, {
    revision: room.meta?.revision, createdAt: room.meta?.createdAt, rulesVersion: room.current?.records.draft.rulesVersion ?? null,
    reviewedAt: room.meta?.testMode?.live?.reviewedAt ?? null, acceptedIncomplete: room.meta?.testMode?.live?.acceptedIncomplete ?? null,
  }, currentNumber, 'observed');
  return records;
}

// No author credential or voter identity is read. This isolated database may
// contain no discussions; that is not evidence that the online site has none.
export function localGovernanceForDev(db) {
  const exists = name => Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name));
  const records = [];
  if (exists('discussion_topics')) for (const row of db.prepare(`SELECT id,title,body,kind,status,revision,created_at,updated_at,edited_at,accepted_at,applied_at
    FROM discussion_topics ORDER BY updated_at DESC LIMIT 100`).all()) records.push({ ...row, type: 'proposal', effectiveRule: false });
  if (exists('discussion_comments')) for (const row of db.prepare(`SELECT id,topic_id,parent_id,body,revision,created_at,updated_at,edited_at,accepted_at
    FROM discussion_comments ORDER BY updated_at DESC LIMIT 100`).all()) records.push({ ...row, type: 'comment' });
  return records;
}
