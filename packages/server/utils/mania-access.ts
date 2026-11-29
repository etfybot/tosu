import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';

const authorityPattern =
    /^(?:localhost|127(?:\.\d{1,3}){3}|\[[\da-f:.]+\])(?::\d{1,5})?$/i;

function isLoopback(address: string): boolean {
    switch (isIP(address)) {
        case 4:
            return address.startsWith('127.');
        case 6: {
            const { hostname } = new URL(`http://[${address}]`);
            return (
                hostname === '[::1]' ||
                /^\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\]$/.test(hostname)
            );
        }
        default:
            return false;
    }
}

export function isManiaRequestAllowed(
    req: IncomingMessage,
    requireOrigin: boolean
): boolean {
    const host = req.headers.host;
    if (!host || !authorityPattern.test(host)) return false;
    try {
        if (!isLoopback(req.socket.remoteAddress ?? '')) return false;
        const target = new URL(`http://${host}`);
        const hostname = target.hostname.replace(/^\[|\]$/g, '');
        if (hostname !== 'localhost' && !isLoopback(hostname)) return false;
        if (!requireOrigin) return true;

        const origin = req.headers.origin;
        return (
            origin !== undefined &&
            origin.startsWith('http://') &&
            authorityPattern.test(origin.slice('http://'.length)) &&
            new URL(origin).origin === target.origin
        );
    } catch {
        return false;
    }
}
