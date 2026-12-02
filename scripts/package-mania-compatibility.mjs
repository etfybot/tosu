import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const [version, officialExe, releaseDir, output] = process.argv.slice(2);
if (process.platform !== 'win32' || !/^\d+\.\d+\.\d+$/.test(version) || !officialExe || !releaseDir || !output) {
    throw new Error('Usage: node scripts/package-mania-compatibility.mjs <version> <official-exe> <release-dir> <output>');
}
const hash = async file => {
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(file)) digest.update(chunk);
    return digest.digest('hex');
};
if ((await readFile(path.join(releaseDir, 'game-overlay/version'), 'utf8')).trim() !== version) {
    throw new Error('The game overlay version does not match the official release.');
}
await mkdir(output);
const pending = path.resolve(output, 'package.zip');
const tar = spawnSync('tar.exe', ['-a', '-cf', pending, '-C', releaseDir, 'tosu.exe', 'game-overlay', 'static/mania-keys'], { stdio: 'inherit' });
if (tar.error) throw tar.error;
if (tar.status !== 0) throw new Error('Failed to package Mania Keys.');
const [stock, patchedSha256, packageSha256] = await Promise.all([hash(officialExe), hash(path.join(releaseDir, 'tosu.exe')), hash(pending)]);
const asset = 'mania-keys-' + version + '-' + packageSha256.slice(0, 16) + '.zip';
await rename(pending, path.join(output, asset));
for (const targetSha256 of new Set([stock, patchedSha256])) {
    const manifest = { version, platform: 'win-x64', targetSha256, patchedSha256, asset, packageSha256 };
    await writeFile(path.join(output, 'tosu-' + targetSha256 + '.json'), JSON.stringify(manifest, null, 2) + '\n');
}
