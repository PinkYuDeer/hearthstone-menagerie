#!/usr/bin/env node
import * as layout from '#server/paths.mjs';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createManagementLoginFile } from "#server/accounts/management-login.mjs";

const args = process.argv.slice(2);
try {
  if (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1] || args[1].startsWith('--'))) throw new Error('用法：node scripts/management-login.mjs [--out <私密文件>]');
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const path = resolve(args[1] ?? layout.dataPath("private-management-login.json"));
  await mkdir(dirname(path), { recursive: true });
  const result = await createManagementLoginFile(path);
  process.stdout.write(`${result.created ? '已生成' : '沿用已有'}通用管理密码。密码仅保存在：${result.path}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : '通用管理密码生成失败'}\n`);
  process.exitCode = 1;
}
