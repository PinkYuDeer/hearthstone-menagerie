import { mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export async function prepareAccountStartup({ accounts, engine, enabled, getDeveloperInviteFile }) {
  if (enabled) {
    const bootstrap = accounts.bootstrapInvite() ?? accounts.pendingBootstrapInvite();
    if (bootstrap) {
      const developerInviteFile = getDeveloperInviteFile();
      await mkdir(dirname(developerInviteFile), { recursive: true });
      const bootstrapTemp = `${developerInviteFile}.${randomUUID()}.tmp`;
      try {
        await writeFile(bootstrapTemp, JSON.stringify({ ...bootstrap,
          notice: '仅供网站所有者首次兑换开发者身份，请勿公开或提交版本管理。' }, null, 2), { mode: 0o600 });
        await rename(bootstrapTemp, developerInviteFile);
      } catch (error) {
        await unlink(bootstrapTemp).catch(() => {});
        throw error;
      }
    }
    await accounts.migrateLegacySessions(Object.values(engine.sessionStates()));
  }
}
