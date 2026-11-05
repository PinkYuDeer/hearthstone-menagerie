import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const execute = promisify(execFile);
// Only these fixed descriptions may cross the startup/logging boundary. Command
// errors can contain stderr, connection strings or arguments with credentials.
const messages = Object.freeze({
  DOCKER_CLI_MISSING: '未找到 Docker 命令；请安装 Docker Desktop，并重新打开终端后重试。',
  DOCKER_DAEMON_UNAVAILABLE: 'Docker 引擎未就绪；请启动 Docker Desktop，等待 Linux 引擎就绪后重试。',
  DOCKER_WRONG_ENGINE: 'Docker 当前使用非 Linux 引擎；请在 Docker Desktop 切换到 Linux 容器后重试。',
  DOCKER_CHECK_TIMEOUT: 'Docker 依赖检查超时；请确认 Docker Desktop 的 Linux 引擎已就绪后重试。',
  DOCKER_RESPONSE_INVALID: '无法确认 Docker 的 Linux 引擎状态；请检查 Docker Desktop 与当前 Docker 上下文。',
  DATABASE_COMMAND_FAILED: '独立正式内测数据库容器操作失败；请检查 Docker 引擎、镜像和独立数据库状态。',
  DATABASE_NOT_READY: '独立正式内测数据库尚未就绪；请检查数据库容器健康状态。',
  DATABASE_CONTAINER_UNVERIFIED: '无法验证现有正式内测数据库容器；未修改容器。',
  DATABASE_CONTAINER_MISMATCH: '现有容器不是预期的独立正式内测数据库；未修改容器。',
  PARSER_CHECK_FAILED: '解析器契约检查失败；请确认 .NET 10 运行时与正式内测解析器构建完整。',
  PARSER_CONTRACT_MISMATCH: '解析器语义接续契约不匹配；请重新构建正式内测解析器。',
  PARSER_START_FAILED: '正式内测解析器启动失败；请检查 .NET 10 运行时与解析器构建。',
  PARSER_EXITED: '正式内测解析器启动后退出；请检查解析器构建和独立数据库状态。',
  ORACLE_START_FAILED: '正式内测神谕依赖未就绪；请检查独立神谕配置、Docker Compose 与容器健康状态。',
  PORT_IN_USE: '正式内测目标端口已被占用；请检查受核验的内测服务状态。',
  FILE_MISSING: '正式内测启动文件缺失；请检查解析器构建和本地配置。',
  PERMISSION_DENIED: '正式内测启动所需的文件或端口不可访问；请检查本地权限。',
  READINESS_TIMEOUT: '正式内测 HTTP 服务或解析器未在启动等待时限内就绪；请检查依赖健康状态。',
  STARTUP_FAILED: '正式内测启动未完成；请检查独立依赖和本地配置，错误日志未展示命令原始输出。',
});
const knownMessages = new Map([
  ['独立正式内测数据库尚未就绪', 'DATABASE_NOT_READY'],
  ['无法验证现有正式内测数据库容器', 'DATABASE_CONTAINER_UNVERIFIED'],
  ['现有容器不是预期的独立正式内测数据库；未修改容器', 'DATABASE_CONTAINER_MISMATCH'],
  ['解析器语义接续契约不匹配', 'PARSER_CONTRACT_MISMATCH'],
]);

export function startupError(code) {
  const safeCode = Object.hasOwn(messages, code) ? code : 'STARTUP_FAILED';
  return Object.assign(new Error(messages[safeCode]), { code: safeCode });
}

export function startupFailureSummary(error) {
  const aliases = { EADDRINUSE: 'PORT_IN_USE', ENOENT: 'FILE_MISSING', EACCES: 'PERMISSION_DENIED', EPERM: 'PERMISSION_DENIED' };
  const code = Object.hasOwn(messages, error?.code) ? error.code
    : (Object.hasOwn(aliases, error?.code) ? aliases[error.code] : knownMessages.get(error?.message)) ?? 'STARTUP_FAILED';
  return code + ' ' + messages[code];
}

export async function assertDockerDependency({ run = execute, timeoutMs = 8000 } = {}) {
  let result;
  try {
    // info is read-only, verifies the server rather than merely the CLI version,
    // and does not expose environment, context endpoints or daemon diagnostics.
    result = await run('docker', ['info', '--format', '{{.OSType}}'], {
      windowsHide: true, timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 16 * 1024,
    });
  } catch (error) {
    if (error.code === 'ENOENT') throw startupError('DOCKER_CLI_MISSING');
    if (error.killed || error.code === 'ETIMEDOUT') throw startupError('DOCKER_CHECK_TIMEOUT');
    throw startupError('DOCKER_DAEMON_UNAVAILABLE');
  }
  const engine = result.stdout.trim().toLowerCase();
  if (engine === 'windows') throw startupError('DOCKER_WRONG_ENGINE');
  if (engine !== 'linux') throw startupError('DOCKER_RESPONSE_INVALID');
  return { engine: 'linux' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === '--describe-failure' && process.argv.length === 4) {
      console.log(startupFailureSummary({ code: process.argv[3] }));
    } else if (process.argv.length === 2) {
      await assertDockerDependency();
      console.log('FORMAL_BETA_DEPENDENCIES_READY linux');
    } else throw startupError('STARTUP_FAILED');
  } catch (error) {
    console.error('FORMAL_BETA_START_FAILED ' + startupFailureSummary(error));
    process.exitCode = 1;
  }
}
