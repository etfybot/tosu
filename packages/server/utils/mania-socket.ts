import { getManiaSnapshot, subscribeManiaSnapshot } from '@tosu/common';
import { WebSocket, WebSocketServer } from 'ws';

export function createManiaSocket() {
    const server = new WebSocketServer({ noServer: true, maxPayload: 1024 });
    const lastSent = new WeakMap<WebSocket, string>();
    let timer: NodeJS.Timeout | undefined;

    function sendSnapshot(client: WebSocket, payload: string) {
        if (
            client.readyState !== WebSocket.OPEN ||
            lastSent.get(client) === payload
        )
            return;
        if (client.bufferedAmount > 0) {
            // Reconnection supplies the latest snapshot without queueing stale frames.
            client.terminate();
            return;
        }
        lastSent.set(client, payload);
        client.send(payload, (error) => {
            if (error) client.terminate();
        });
    }

    server.on('connection', (client: WebSocket) => {
        client.on('error', () => client.terminate());
        sendSnapshot(client, JSON.stringify(getManiaSnapshot()));
    });

    const unsubscribe = subscribeManiaSnapshot(() => {
        if (timer !== undefined || server.clients.size === 0) return;
        timer = setTimeout(
            () => {
                timer = undefined;
                if (server.clients.size === 0) return;
                const payload = JSON.stringify(getManiaSnapshot());
                for (const client of server.clients)
                    sendSnapshot(client, payload);
            },
            Math.ceil(1000 / 60)
        );
        timer.unref();
    });
    server.once('close', () => {
        unsubscribe();
        clearTimeout(timer);
    });

    return server;
}
