'use strict';
const { spawnSync } = require('node:child_process');
const { findPackage, sha256: digest } = require('./release.cjs');
const { repository } = require('./release-repo.json');
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline/promises');
const AdmZip = require('../../../common/node_modules/adm-zip');

const version = '4.26.3';
// Published upstream ZIP and the last locally distributed Mania Keys 4.26.3.
const supportedHashes = [
    'bdca224c71af7949fd5a4aa4780973a0c5540f2eab5b1ccbd922840328d8587b',
    '650bd95a9bb9052f838838e1133c5e7ea7bcaa500ec0ba7a6e203edd77abec02'
];
const components = ['tosu.exe', 'game-overlay', 'static/mania-keys'];
const root = path.dirname(process.execPath);
const target = (base, name) => path.join(base, ...name.split('/'));

function exists(file) {
    try {
        const info = fs.lstatSync(file);
        if (info.isSymbolicLink()) throw new Error('Links are unsupported: ' + file);
        return info;
    } catch (error) {
        if (error.code === 'ENOENT') return undefined;
        throw error;
    }
}

function ensureClosed() {
    const processes = spawnSync('tasklist.exe', ['/FO', 'CSV', '/NH'], {
        encoding: 'utf8', windowsHide: true, timeout: 5000
    });
    if (processes.status === 0 && /^"tosu(?:-ingame-overlay)?\.exe",/im.test(processes.stdout)) {
        throw new Error('Close tosu and its in-game overlay before installing.');
    }
}

function tosuHash() {
    const file = target(root, 'tosu.exe');
    if (!exists(file)?.isFile()) throw new Error('Put ManiaKeys-Setup.exe next to tosu.exe.');
    return digest(fs.readFileSync(file));
}

function checkTosu(expectedHash) {
    if (tosuHash() !== expectedHash) throw new Error('tosu.exe changed during installation. Run the installer again.');
    const envPath = target(root, 'tosu.env');
    if (exists(envPath)) {
        const dotenv = require('../../../common/node_modules/dotenv');
        const staticPath = dotenv.parse(fs.readFileSync(envPath)).STATIC_FOLDER_PATH;
        if (staticPath && path.resolve(root, staticPath).toLowerCase() !== target(root, 'static').toLowerCase()) {
            throw new Error('This installer requires the default static folder. STATIC_FOLDER_PATH is customized.');
        }
    }
    exists(target(root, 'static'));
    for (const component of components) exists(target(root, component));
}

async function install() {
    if (!('pkg' in process) || process.platform !== 'win32' || process.arch !== 'x64') {
        throw new Error('Run the packaged Windows x64 installer.');
    }
    const initialHash = tosuHash();
    const embedded = new AdmZip(fs.readFileSync(path.join(__dirname, 'payload.zip')));
    const embeddedHash = digest(embedded.getEntry('tosu.exe').getData());
    let archive = embedded;
    let packageVersion = version;
    let patchedHash = embeddedHash;
    if (initialHash !== embeddedHash && !supportedHashes.includes(initialHash)) {
        const argument = process.argv.indexOf('--release-repo');
        const releaseRepo = argument === -1 ? repository : process.argv[argument + 1];
        if (!releaseRepo) throw new Error('This tosu.exe has no embedded compatible package. No release repository is configured (--release-repo OWNER/REPO).');
        const remote = await findPackage(releaseRepo, initialHash);
        if (!remote) throw new Error('No compatible Mania Keys package for this tosu.exe. Your installation was left unchanged.');
        archive = new AdmZip(remote.bytes);
        packageVersion = remote.version;
        patchedHash = remote.patchedHash;
    }
    const entries = archive.getEntries().filter(entry => !entry.isDirectory);
    const names = new Set();
    for (const { entryName: name } of entries) {
        if (names.has(name.toLowerCase()) || /[\\\\:]/.test(name) ||
            name.split('/').some(part => !part || /[. ]$/.test(part) || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part)) ||
            !(name === 'tosu.exe' || components.slice(1).some(component => name.startsWith(component + '/')))) {
            throw new Error('Invalid bundled filename: ' + name);
        }
        names.add(name.toLowerCase());
    }
    for (const required of ['tosu.exe', 'game-overlay/tosu-ingame-overlay.exe', 'game-overlay/version', 'static/mania-keys/index.html']) {
        if (!names.has(required)) throw new Error('Incomplete installer: ' + required);
    }

    if (digest(archive.getEntry('tosu.exe').getData()) !== patchedHash ||
        archive.getEntry('game-overlay/version').getData().toString('utf8').trim() !== packageVersion) {
        throw new Error('Incorrect executable or overlay version in the compatibility package.');
    }
    checkTosu(initialHash);
    const lockPath = target(root, '.mania-keys-install.lock');
    const lock = fs.openSync(lockPath, 'wx');
    try {
        const work = fs.mkdtempSync(target(root, '.mania-keys-install-'));
        const next = target(work, 'next');
        const backup = target(work, 'backup');
        let changed = false;
        const installed = [];
        try {
            for (const entry of entries) {
                const output = target(next, entry.entryName);
                const content = entry.getData();
                fs.mkdirSync(path.dirname(output), { recursive: true });
                fs.writeFileSync(output, content, { flag: 'wx' });
                const current = target(root, entry.entryName);
                if (!changed && (!exists(current)?.isFile() || digest(fs.readFileSync(current)) !== digest(content))) changed = true;
            }
            if (!changed) { console.log('Mania Keys is already installed.'); return; }
            ensureClosed();
            checkTosu(initialHash);
            const originalComponents = components.filter(component => exists(target(root, component)));
            fs.mkdirSync(backup);
            fs.writeFileSync(target(backup, 'original-components.json'), JSON.stringify(originalComponents, null, 2));
            for (const component of components) {
                const current = target(root, component);
                const original = target(backup, component);
                const record = { current, original, staged: target(next, component), saved: false, applied: false };
                installed.push(record);
                if (originalComponents.includes(component)) {
                    fs.mkdirSync(path.dirname(original), { recursive: true });
                    fs.renameSync(current, original);
                    record.saved = true;
                }
                fs.mkdirSync(path.dirname(current), { recursive: true });
                fs.renameSync(target(next, component), current);
                record.applied = true;
            }
            console.log('Mania Keys installed. Start tosu.exe.');
            console.log('Original files: ' + backup);
        } catch (error) {
            const failures = [];
            for (const { current, original, staged, saved, applied } of installed.reverse()) {
                try {
                    if (applied) fs.renameSync(current, staged);
                    if (saved) fs.renameSync(original, current);
                } catch (rollbackError) { failures.push(rollbackError.message); }
            }
            if (failures.length) console.error('Restore your files from ' + backup + '\n' + failures.join('\n'));
            else fs.rmSync(backup, { recursive: true, force: true });
            throw error;
        } finally {
            fs.rmSync(next, { recursive: true, force: true });
            if (!exists(backup)) fs.rmdirSync(work);
        }
    } finally {
        fs.closeSync(lock);
        fs.unlinkSync(lockPath);
    }
}

async function main() {
    try { await install(); } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
    if (process.stdin.isTTY && !process.argv.includes('--no-pause')) {
        const input = createInterface({ input: process.stdin, output: process.stdout });
        try { await input.question('Press Enter to close.'); } finally { input.close(); }
    }
}

void main();
