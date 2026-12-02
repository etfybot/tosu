import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, copyFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const [release, output, repository = process.env.MANIA_KEYS_RELEASE_REPO || ''] = process.argv.slice(2);
if (process.platform !== 'win32' || !release || !output) {
    throw new Error('Usage on Windows: node scripts/build-mania-installer.mjs <release-folder> <output-exe>');
}

const installerDir = path.resolve(import.meta.dirname, '../packages/tosu/installer');
const require = createRequire(new URL('../packages/tosu/package.json', import.meta.url));
const pkg = require.resolve('@yao-pkg/pkg/lib-es5/bin.js');
const build = mkdtempSync(path.join(installerDir, '.build-'));

function run(executable, args) {
    const result = spawnSync(executable, args, { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(executable + ' exited with ' + result.status);
}

try {
    const payload = path.join(build, 'payload.zip');
    copyFileSync(path.join(installerDir, 'install.cjs'), path.join(build, 'install.cjs'));
    copyFileSync(path.join(installerDir, 'release.cjs'), path.join(build, 'release.cjs'));
    writeFileSync(path.join(build, 'release-repo.json'), JSON.stringify({ repository }));
    copyFileSync(path.join(installerDir, 'pkg.json'), path.join(build, 'pkg.json'));
    run('tar.exe', ['-a', '-cf', payload, '-C', path.resolve(release), 'tosu.exe', 'game-overlay', 'static/mania-keys']);
    run(process.execPath, [pkg, '--target', 'node24-win-x64', '--output', path.resolve(output),
        '--config', path.join(build, 'pkg.json'), path.join(build, 'install.cjs')]);
} finally {
    rmSync(build, { recursive: true, force: true });
}
