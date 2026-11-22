import { timingSafeEqual } from 'node:crypto';
import { RoomError } from '#server/engine/room/engine.mjs';
import { SponsorshipError } from '#server/community/sponsorships.mjs';
import { ManagementApplicationError } from '#server/accounts/management-applications.mjs';
import { AnimalFeedbackError } from '#server/community/animal-feedback.mjs';
import { sendContent } from '#server/http/http-content.mjs';
import { oracleAction } from '#server/http/oracle-http.mjs';

export function json(response, status, value) {
  sendContent(response.req, response, JSON.stringify(value), { status, type: 'application/json; charset=utf-8',
    cache: response.getHeader('Cache-Control') ?? 'no-store' });
}

export function sameSecret(actual, expected) {
  const left = Buffer.from(String(actual ?? '')), right = Buffer.from(String(expected ?? ''));
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function readBodyJson(request, maximum = 65536, { workshop = false } = {}) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maximum) {
      throw new RoomError(`请求内容超过 ${maximum < 1048576 ? `${maximum / 1024} KB` : `${maximum / 1048576} MB`}`, 413);
    }
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
  } catch {
    throw new RoomError('请求须为有效 JSON 对象');
  }
  if (workshop && length > 65536 && value.kind !== 'workshop') throw new RoomError('请求内容超过 64 KB', 413);
  return value;
}

export function bearer(request) {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '');
  return match?.[1];
}

export function createProtectedBodyJson({ oracleOptions, oracleGate, responseForRequest }) {
  return async function bodyJson(request, { workshop = false } = {}) {
    const payload = await readBodyJson(request, workshop ? 28 * 1024 * 1024 : 65536, { workshop });
    const action = oracleOptions.enabled && oracleAction(request, payload);
    if (action) await oracleGate.protect(request, responseForRequest(request), { action, payload });
    return payload;
  };
}

// Codes the pages act on: tutorial gates and the account rename / deletion flow.
const CODED_ERRORS = new Set(['JUDGE_TUTORIAL_REQUIRED', 'JUDGE_PLAYER_ROUNDS_REQUIRED', 'DEMO_MANAGEMENT_REQUIRED',
  'REGISTRATION_ACK_REQUIRED', 'ACCOUNT_IN_ACTIVE_ROOM', 'ACCOUNT_CHANGED', 'PASSWORD_MISMATCH', 'NAME_UNCHANGED', 'ACCOUNT_EXISTS',
  'DELETION_CONFIRMATION_REQUIRED']);

export function respondError(response, error) {
  const status = error.status ?? error.statusCode ?? (error instanceof RoomError ? 400 : 500);
  const oracleError = error.code?.startsWith('ORACLE_');
  if (!response.headersSent && oracleError && error.retryAfter) response.setHeader('Retry-After', String(error.retryAfter));
  if (!response.headersSent) {
    json(response, status, {
      error: status >= 500 && !oracleError && !(error instanceof SponsorshipError)
        && !(error instanceof ManagementApplicationError) && !(error instanceof AnimalFeedbackError)
        ? '服务器保存或处理赛事失败，请重试' : error.message,
      ...(oracleError ? {
        code: error.code,
        ...(error.oracle ? { oracle: error.oracle } : {}),
        ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
      } : error.code?.startsWith('BATTLETAG_') ? { code: error.code, requiresBattleTag: true }
        : CODED_ERRORS.has(error.code)
          || error instanceof SponsorshipError || error instanceof ManagementApplicationError || error instanceof AnimalFeedbackError
          ? { code: error.code } : {}),
    });
  } else response.end();
  if (status >= 500 && !oracleError) console.error(error);
}
