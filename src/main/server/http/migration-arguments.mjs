// Migration tools already default to preview. Accept an explicit, unambiguous
// --dry-run alias without allowing a caller to accidentally combine it with apply.
export function migrationArguments(argv) {
  if (argv.includes('--dry-run') && argv.includes('--apply')) {
    throw new Error('--dry-run 与 --apply 不能同时使用');
  }
  return argv.filter(value => value !== '--dry-run');
}
