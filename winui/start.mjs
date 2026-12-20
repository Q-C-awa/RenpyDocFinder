import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = join(root, 'winui', 'publish', 'win-x64');
function run(command, args, cwd = root) {
  const child = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}

const args = process.argv.slice(2);
if (process.platform !== 'win32') {
  const { default: electron } = await import('electron');
  run(electron, ['.', ...args]);
} else {
  const exe = join(out, 'RenpyDocFinder.exe');
  if (!existsSync(exe) || !existsSync(join(out, 'MainWindow.xbf')) || !existsSync(join(out, 'data/meta.js'))) {
    if (!existsSync(join(root, 'data/meta.js'))) run(process.execPath, ['build/build.mjs']);
    const sdk = existsSync('D:/dotnet/dotnet.exe') ? 'D:/dotnet/dotnet.exe' : 'dotnet';
    run(sdk, ['publish', 'winui/RenpyDocFinder/RenpyDocFinder.csproj', '-c', 'Release', '-r', 'win-x64', '-o', out]);
  }
  run(exe, args, out);
}
