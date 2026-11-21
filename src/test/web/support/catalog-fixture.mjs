/** A small catalog in the shape of the published build product (assets/animal-catalog.json). Invented animals, no engine. */
const mechanism = (policy, value, label, text) => ({ id: `interaction-mechanism-${policy}-${value}`, policy, value, label, text });
const tag = row => ({ policy: row.policy, value: row.value, label: row.label, mechanismId: row.id });
export const mechanisms = [
  mechanism('copy', 'allowed', '可复制', '甲虫「复制」可以复制本能力。'),
  mechanism('immunity', 'perRecipient', '逐人免疫', '按每名实际作用人分别判断。'),
];

const role = (id, name, skill, extra = {}) => ({ id, key: `fixture-${id}`, name, emoji: '✦', title: `${name}的称号`, skill,
  effect: `${name}的效果`, brief: `${name}的核心介绍`, when: '赛前申报', rules: `${name}的完整规则`, note: '', interactions: [],
  interactionTags: { reflector: false }, interactionDisplay: { policies: [], texts: [] }, ...extra });

export const roles = [
  role(31, '甲虫', '复制', { status: '新角色', interactionDisplay: { policies: mechanisms.map(tag), texts: ['甲虫可以复制飞鸟的能力。'] } }),
  role(2, '飞鸟', '俯冲', { status: '已调整', effectGroups: ['先飞', '后落'], rules: '可以借用甲虫「复制」。', note: '执行时联系裁判。',
    interactionDisplay: { policies: [tag(mechanisms[1])], texts: ['受上帝共生时仍生效。'] } }),
  role(1, '走兽', '奔袭', { interactionTags: { reflector: true } }),
];
export const god = { id: 'god', name: '上帝', title: '裁判专属角色', skill: '共生', effect: '共享积分', brief: '借用一项能力。', when: '赛前',
  rules: '上帝的规则', note: '', position: '', interactions: ['上帝可以借用飞鸟。'] };
export const photos = [{ id: 2, src: 'assets/animal-photos/bird.webp', source: 'https://example.org/bird', author: '摄影者',
  license: 'CC BY 4.0', licenseUrl: 'https://example.org/license', position: '50% 30%' }];
export const catalog = { roles, photos, globals: { ZOO_VERSION: '1107', ZOO_RELEASES: ['1013', '1107'], ZOO_GOD: god,
  ZOO_INTERACTION_MECHANISMS: mechanisms,
  ZOO_TIMINGS: [{ title: '赛前申报', ids: [31, 2], note: '进入游戏前提交。' }, { title: '自动生效', ids: [1] }] } };

const confirmed = name => ({ name, names: [name], status: 'confirmed' });
export const histories = {
  2: { author: confirmed('作者甲#1'), optimizer: { ...confirmed('优化乙#2、优化丙#3'), names: ['优化乙#2', '优化丙#3'] }, history: [
    { version: '1107', date: '2026-11-07', summary: '调整俯冲', before: '旧的俯冲', after: '新的俯冲', certainty: 'confirmed', kind: 'changed',
      revisionId: 'rev-2', revisionAuthor: { ...confirmed('修订丁#4'), label: '采纳记录作者' },
      sources: [{ label: '议题', url: '/discussions?topic=t1' }, { label: '外站', url: 'https://outside.example/discussions?topic=t2' }],
      diffs: [{ label: '完整规则', field: 'rules', before: '甲', after: '乙' }] },
    { version: '1013', date: '2026-10-13', summary: 'v26.10.13 版', after: '起点文字', certainty: 'confirmed', kind: 'changed' },
  ] },
  31: { author: { name: '待确认', status: 'pending' }, optimizer: { name: '待确认', status: 'pending' }, history: [] },
  1: { author: confirmed('作者甲#1'), optimizer: { ...confirmed('作者甲#1'), sameAsAuthor: true }, history: [] },
};

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A fetch that answers from a table of path → body (or function), and records every request. */
export function fakeFetch(routes) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const path = String(url);
    if (!Object.hasOwn(routes, path)) throw new Error(`unexpected request ${path}`);
    const answer = typeof routes[path] === 'function' ? await routes[path](init) : routes[path];
    return answer instanceof Response ? answer : json(answer);
  };
  return { fetcher, calls };
}

/** Let fetches, effects and Preact renders settle. */
export async function settle(dom, rounds = 6) {
  for (let index = 0; index < rounds; index++) await dom.act(() => new Promise(resolve => setTimeout(resolve, 0)));
}
