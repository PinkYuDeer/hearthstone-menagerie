/** Command-envelope fields shared by declaration-bound physical observations. */
export const objectFields = (title, properties, required = Object.keys(properties)) =>
  ({ type: 'object', title, properties, required, additionalProperties: false });
export const integerField = (title, minimum, maximum) => ({ type: 'integer', title, minimum, maximum });
export const playerChoice = (title, players) => ({ type: 'string', title, enum: players.map(row => row.id),
  optionLabels: Object.fromEntries(players.map(row => [row.id, row.name])) });
export const observationNote = { type: 'string', title: '核对说明', maxLength: 500 };
export const playerParticipants = ({ players }) => players.map(({ id }) => ({ kind: 'player', id }));

// Opposite upgrade constraints use the same real resource observation and coordinates.
const resourceLabels = { upgradeCost: '升级花费', availableCoins: '可用金币', boardMinionCount: '场上随从数',
  handMinionCount: '手牌随从数', coinSpellCount: '铸币法术数', bloodCoinSpellCount: '鲜血铸币数', corruptedCoinSpellCount: '腐化铸币数' };
export const resourceFields = /** @type {(keyof typeof resourceLabels)[]} */ (Object.keys(resourceLabels));
const resources = Object.fromEntries(Object.entries(resourceLabels).map(([key, label]) => [key, integerField(label, 0, 1000)]));
export const upgradeObservation = {
  participants: playerParticipants,
  basis({ effectiveRound: gameRound, participant }) {
    const key = { gameRound, playerId: participant.id };
    return [{ key, fixed: key, gameRound }];
  },
  form: () => objectFields('登记升本资源', { assessment: {
    ...objectFields('实际资源', { ...resources, atMaximumTier: { type: 'boolean', title: '已达最高本数' },
      tavernTier: integerField('当前本数', 1, 7), maximumTavernTier: integerField('最高本数', 1, 7) }, []),
    description: '填写全部七项资源；已满本时可改填已达最高本数及两个本数。仅按人工判定无法升本时，须明确勾选下项。' },
    acceptedCannotUpgrade: { type: 'boolean', title: '裁判已确认不能升本' }, note: observationNote }, ['assessment']),
};
