import { buildPath } from '#server/paths.mjs';
import { startServerCLI } from '#server/server.mjs';
import { buildRoomWeb } from '#scripts/release/room-web.mjs';

const directory = buildPath('room-web');
let watcher;
try {
  watcher = await buildRoomWeb({ directory, watch: true });
  const server = await startServerCLI(process.argv.slice(2), { roomWebDevRoot: directory });
  server.once('close', () => watcher.dispose());
} catch (error) {
  await watcher?.dispose();
  console.error(error.message);
  process.exitCode = 1;
}
