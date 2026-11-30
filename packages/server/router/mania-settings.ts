import {
    type ManiaSettings,
    defaultManiaSettings,
    getConfigPath,
    getManiaSettings,
    resetManiaCounts,
    setManiaSettings,
    wLogger
} from '@tosu/common';
import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';

import { sendJson } from '../utils/index';
import { isManiaRequestAllowed } from '../utils/mania-access';
import {
    maniaSettingsLimit,
    maniaSettingsLimitError,
    parseManiaReset,
    parseManiaSettings
} from '../utils/mania-settings';

const settingsPathname = '/api/mania-keys/settings';
const resetPathname = '/api/mania-keys/reset';

function loadSettings(file: string): ManiaSettings {
    try {
        if (statSync(file).size > maniaSettingsLimit) {
            throw new Error(maniaSettingsLimitError);
        }
        return parseManiaSettings(readFileSync(file));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            wLogger.warn(
                'Using default mania key settings:',
                (error as Error).message
            );
        }
        return defaultManiaSettings;
    }
}

async function saveSettings(file: string, settings: ManiaSettings) {
    const temporary = `${file}.${randomUUID()}.tmp`;
    const handle = await open(temporary, 'wx', 0o600);
    try {
        try {
            await handle.writeFile(JSON.stringify(settings), 'utf8');
            await handle.sync();
        } finally {
            await handle.close();
        }
        await rename(temporary, file);
    } catch (error) {
        await unlink(temporary).catch(() => {});
        throw error;
    }
}

async function readBody(
    req: IncomingMessage,
    res: ServerResponse
): Promise<Buffer> {
    if (Number(req.headers['content-length']) > maniaSettingsLimit) {
        res.setHeader('Connection', 'close');
        throw new Error(maniaSettingsLimitError);
    }

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > maniaSettingsLimit) {
            res.setHeader('Connection', 'close');
            throw new Error(maniaSettingsLimitError);
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
}

async function readPayload<T>(
    req: IncomingMessage,
    res: ServerResponse,
    parse: (bytes: Buffer) => T
): Promise<T | undefined> {
    try {
        return parse(await readBody(req, res));
    } catch (error) {
        if (!res.destroyed) {
            res.statusCode = 400;
            sendJson(res, { error: (error as Error).message });
        }
    }
}

async function resetCounts(req: IncomingMessage, res: ServerResponse) {
    const layout = await readPayload(req, res, parseManiaReset);
    if (layout === undefined) return;

    resetManiaCounts(layout);
    sendJson(res, { ok: true });
}

export function createManiaSettingsMiddleware() {
    const file = path.join(getConfigPath(), 'mania-keys.json');
    const restored = loadSettings(file);
    if (restored !== getManiaSettings()) setManiaSettings(restored);

    let writes = Promise.resolve();
    let settingsTag = JSON.stringify(randomUUID());

    async function putSettings(req: IncomingMessage, res: ServerResponse) {
        const settings = await readPayload(req, res, parseManiaSettings);
        if (settings === undefined) return;

        const write = writes.then(async () => {
            const expected = req.headers['if-match'];
            if (expected !== undefined && expected !== settingsTag) return;
            await saveSettings(file, settings);
            setManiaSettings(settings);
            settingsTag = JSON.stringify(randomUUID());
            return settingsTag;
        });
        writes = write.then(
            () => undefined,
            () => undefined
        );

        try {
            const savedTag = await write;
            if (!savedTag) {
                res.statusCode = 412;
                sendJson(res, {
                    error: 'Settings changed in another editor. Your edits are still here. Open a fresh copy to see the saved settings.'
                });
                return;
            }
            res.setHeader('ETag', savedTag);
            sendJson(res, settings);
        } catch (error) {
            wLogger.error(
                'Failed to save mania key settings:',
                (error as Error).message
            );
            res.statusCode = 500;
            sendJson(res, {
                error: 'Could not save mania key settings. Check that the tosu configuration directory is writable and try again.'
            });
        }
    }

    return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const pathname = req.url?.split('?', 1)[0];
        const isReset = pathname === resetPathname;
        if (!isReset && pathname !== settingsPathname) return next();

        res.setHeader('Cache-Control', 'no-store');
        if (
            !isManiaRequestAllowed(
                req,
                req.method === (isReset ? 'POST' : 'PUT')
            )
        ) {
            res.statusCode = 403;
            sendJson(res, {
                error: 'Access mania key settings from this server on localhost.'
            });
            return;
        }

        if (isReset) {
            if (req.method === 'POST') {
                void resetCounts(req, res);
            } else {
                res.statusCode = 405;
                res.setHeader('Allow', 'POST');
                sendJson(res, { error: 'Use POST to reset mania key counts.' });
            }
            return;
        }

        if (req.method === 'GET') {
            res.setHeader('ETag', settingsTag);
            sendJson(res, getManiaSettings());
        } else if (req.method === 'PUT') {
            void putSettings(req, res);
        } else {
            res.statusCode = 405;
            res.setHeader('Allow', 'GET, PUT');
            sendJson(res, {
                error: 'Use GET to read settings or PUT to save settings.'
            });
        }
    };
}
