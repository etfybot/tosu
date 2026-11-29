import {
    type ManiaSnapshot,
    getManiaSnapshot,
    subscribeManiaSnapshot
} from '@tosu/common';
import { WebSocket, WebSocketServer } from 'ws';

export function createManiaSocket() {
    const server = new WebSocketServer({ noServer: true, maxPayload: 1024 });
    const clientState = new WeakMap<
        WebSocket,
        { after: number; lastSent?: string }
    >();
    let timer: NodeJS.Timeout | undefined;

    function sendSnapshot(client: WebSocket, snapshot: ManiaSnapshot) {
        const state = clientState.get(client);
        if (client.readyState !== WebSocket.OPEN || !state) return;
        const { events: history, ...current } = snapshot;
        const events = history.filter(({ seq }) => seq > state.after);
        const payload = JSON.stringify(current);
        if (!events.length && state.lastSent === payload) return;
        if (client.bufferedAmount > 0) {
            // Reconnection supplies the latest snapshot without queueing stale frames.
            client.terminate();
            return;
        }
        state.lastSent = payload;
        state.after = events.at(-1)?.seq ?? state.after;
        client.send(
            JSON.stringify({ ...current, events, now: performance.now() }),
            (error) => {
                if (error) client.terminate();
            }
        );
    }

    server.on('connection', (client: WebSocket) => {
        client.on('error', () => client.terminate());
        const snapshot = getManiaSnapshot();
        clientState.set(client, { after: snapshot.events.at(-1)?.seq ?? 0 });
        sendSnapshot(client, snapshot);
    });

    const unsubscribe = subscribeManiaSnapshot(() => {
        if (timer !== undefined || server.clients.size === 0) return;
        timer = setTimeout(
            () => {
                timer = undefined;
                if (server.clients.size === 0) return;
                const snapshot = getManiaSnapshot();
                for (const client of server.clients)
                    sendSnapshot(client, snapshot);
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
