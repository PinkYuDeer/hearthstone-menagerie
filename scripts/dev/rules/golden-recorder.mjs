import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';

export const TRANSITION_ACTIONS = Object.freeze(['start_game', 'finish_game', 'settle_match',
  'prepare_settlement', 'confirm_settlement', 'finish_match', 'add_overtime']);

let transitionReplay;
const gateCategories = new WeakMap();
export function registerTransitionReplay(replay) { transitionReplay = replay; }
export function replayTransition(engine, input) {
  if (!transitionReplay) throw new Error('Transition replay requires ZOO_RULES_GOLDEN_REPLAY=1 before loading the engine');
  return transitionReplay(engine, input);
}

/** Stable object keys, while preserving array order and all JSON values. */
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])]));
  return value;
}

export const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

/** Observe the actual rejecting boundary without changing its error or HTTP shape. */
export function observeGate(category, operation) {
  return function (...args) {
    try { return operation.apply(this, args); }
    catch (error) {
      if (error && typeof error === 'object' && !gateCategories.has(error)) gateCategories.set(error, category);
      throw error;
    }
  };
}

/** Temporary migration categories; wording is intentionally excluded from comparison. */
export function gateCategory(error) {
  if (error && typeof error === 'object' && gateCategories.has(error)) return gateCategories.get(error);
  if (error?.category || error?.code) return error.category ?? error.code;
  if ([401, 403].includes(error?.status ?? error?.statusCode)) return 'permission';
  const message = String(error?.message ?? '');
  const categories = [
    ['permission', /权限|登录|无权|只有本房间裁判/],
    ['revision', /版本|已更新|刷新|revision/i],
    ['phase', /阶段|当前状态|当前不能|尚未开始/],
    ['rankings', /名次|排名|出局顺序/],
    ['eliminationTiming', /淘汰回合/],
    ['godBinding', /共生|上帝/],
    ['viperTarget', /蝮蛇|命中目标/],
    ['lionBoard', /狮子|榜单/],
    ['armor', /护甲/],
    ['execution', /执行|协作|回执|知晓|通知|截图/],
    ['evidence', /证据|复核|核对|事实|登记|战斗/],
    ['review', /待审|批准|审批|申请|等待裁判/],
    ['postgame', /局后|未发动/],
  ];
  return categories.find(([, pattern]) => pattern.test(message))?.[0] ?? `error:${error?.name ?? 'Error'}`;
}

/** No directory means the original function itself: no extra calls or cloning. */
export function wrapGolden(kind, operation, {
  directory = process.env.ZOO_RULES_GOLDEN_DIR,
  input = args => args[0], output = result => result,
  include = () => true, metadata = () => ({}), invoke,
  reportError = error => process.stderr.write(`Golden recorder failed: ${error.code ?? error.name}\n`),
} = {}) {
  if (!directory) return operation;
  const destination = resolve(directory);
  return function (...args) {
    if (!include.call(this, args)) return operation.apply(this, args);
    let snapshot, meta;
    try { snapshot = structuredClone(input.call(this, args)); meta = metadata.call(this, snapshot); }
    catch (error) { reportError(error); return operation.apply(this, args); }
    const save = outcome => {
      try {
        const record = { format: 'zoo-rules-golden-v1', kind, input: snapshot,
          metadata: meta, ...outcome };
        record.inputDigest = digest({ kind, input: snapshot });
        const name = `${kind}-${record.inputDigest}-${digest(outcome).slice(0, 16)}.json`;
        mkdirSync(destination, { recursive: true });
        writeFileSync(join(destination, name), `${JSON.stringify(record)}\n`, { flag: 'w' });
      } catch (error) { reportError(error); }
    };
    let result;
    try { result = invoke ? invoke.call(this, operation, args, snapshot, meta) : operation.apply(this, args); }
    catch (error) {
      save({ error: { name: error.name, status: error.status ?? null,
        category: gateCategory(error), message: error.message } });
      throw error;
    }
    try { save({ output: structuredClone(output.call(this, result, args)) }); }
    catch (error) { reportError(error); }
    return result;
  };
}
