'use strict';
const { createHash } = require('node:crypto');

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const hashPattern = /^[a-f0-9]{64}$/;
const repoPattern = /^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/;
const assetHosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);

async function fetchAsset(url, limit, fetcher) {
    for (let attempt = 0; attempt < 4; attempt++) {
        const response = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(240000) });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get('location');
            if (!location) throw new Error('Invalid release asset redirect.');
            url = new URL(location, url);
            await response.body?.cancel();
            if (url.protocol !== 'https:' || !assetHosts.has(url.hostname) || url.username || url.password || url.port) {
                throw new Error('Untrusted release asset redirect.');
            }
            continue;
        }
        if (response.status === 404) { await response.body?.cancel(); return null; }
        if (!response.ok || !response.body) throw new Error('GitHub release request failed (HTTP ' + response.status + ').');
        let length = 0;
        const chunks = [];
        for await (const chunk of response.body) {
            length += chunk.length;
            if (length > limit) throw new Error('Release asset exceeds the download limit.');
            chunks.push(chunk);
        }
        return Buffer.concat(chunks, length);
    }
    throw new Error('Too many release asset redirects.');
}

async function findPackage(repository, targetHash, fetcher = fetch) {
    if (!repoPattern.test(repository) || !hashPattern.test(targetHash)) throw new Error('Invalid release repository or executable hash.');
    const release = 'https://github.com/' + repository + '/releases/download/mania-keys-compat/';
    const raw = await fetchAsset(release + 'tosu-' + targetHash + '.json', 8192, fetcher);
    if (!raw) return null;
    const manifest = JSON.parse(raw.toString('utf8'));
    if (!manifest || manifest.targetSha256 !== targetHash || manifest.platform !== 'win-x64' ||
        typeof manifest.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(manifest.version) ||
        !hashPattern.test(manifest.patchedSha256) || !hashPattern.test(manifest.packageSha256) ||
        manifest.asset !== 'mania-keys-' + manifest.version + '-' + manifest.packageSha256.slice(0, 16) + '.zip') {
        throw new Error('Invalid compatibility manifest.');
    }
    console.log('Downloading Mania Keys for tosu ' + manifest.version + '...');
    const bytes = await fetchAsset(release + manifest.asset, 512 * 1024 * 1024, fetcher);
    if (!bytes || sha256(bytes) !== manifest.packageSha256) throw new Error('Compatibility package SHA-256 mismatch.');
    return { bytes, version: manifest.version, patchedHash: manifest.patchedSha256 };
}

module.exports = { findPackage, sha256 };
