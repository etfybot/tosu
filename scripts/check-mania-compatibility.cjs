'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { findPackage, sha256 } = require('../packages/tosu/installer/release.cjs');

const repo = 'example/tosu-mania';
const stockHash = '1'.repeat(64);
const bytes = Buffer.from('fake ZIP fixture');
const packageSha256 = sha256(bytes);
const manifest = {
    version: '4.27.0',
    platform: 'win-x64',
    targetSha256: stockHash,
    patchedSha256: '2'.repeat(64),
    packageSha256,
    asset: 'mania-keys-4.27.0-' + packageSha256.slice(0, 16) + '.zip'
};
const response = (value = manifest, zip = bytes) => async url =>
    String(url).endsWith('.json') ? Response.json(value) : new Response(zip);

test('loads the asset for the exact target hash', async () => {
    const urls = [];
    const result = await findPackage(repo, stockHash, async url => {
        urls.push(String(url));
        return response()(url);
    });
    assert.equal(result.version, '4.27.0');
    assert.equal(result.patchedHash, manifest.patchedSha256);
    assert.deepEqual(result.bytes, bytes);
    assert.match(urls[0], new RegExp('/tosu-' + stockHash + '\\.json$'));
    assert.ok(urls[1].endsWith('/' + manifest.asset));
});

test('rejects a manifest belonging to another binary or architecture', async () => {
    await assert.rejects(findPackage(repo, '3'.repeat(64), response()), /manifest/);
    await assert.rejects(findPackage(repo, stockHash, response({ ...manifest, platform: 'linux-x64' })), /manifest/);
});

test('fails closed on a tampered ZIP or untrusted redirect', async () => {
    await assert.rejects(findPackage(repo, stockHash, response(manifest, 'wrong bytes')), /SHA-256/);
    await assert.rejects(findPackage(repo, stockHash, async () => new Response(null, {
        status: 302,
        headers: { Location: 'http://github.com/download' }
    })), /Untrusted/);
});

test('unknown executable has no fallback package', async () => {
    let count = 0;
    assert.equal(await findPackage(repo, '5'.repeat(64), async () => {
        count++;
        return new Response(null, { status: 404 });
    }), null);
    assert.equal(count, 1);
});
