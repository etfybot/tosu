// Run with pnpm -C packages/tosu exec tsx --test ../server/utils/mania-socket.test.ts
import {
    type ManiaInput,
    type ManiaSnapshot,
    defaultManiaSettings,
    getManiaSnapshot,
    publishManiaInput,
    resetManiaCounts,
    setManiaSettings,
    subscribeManiaCountReset,
    subscribeManiaSnapshot
} from '@tosu/common';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { WebSocket } from 'ws';

import { createManiaSocket } from './mania-socket';

function sample({
    layout = 4,
    session = 1,
    count,
    active = true,
    inputGeneration,
    events = []
}: Partial<ManiaInput> & { count: number }): void {
    publishManiaInput({
        layout,
        session,
        inputGeneration,
        active,
        keys: Array.from({ length: layout }, (_, key) => ({
            pressed: false,
            count: key === 0 ? count : 0
        })),
        events
    });
}

test('layout totals survive capture boundaries and KPS expires at each event age', (t) => {
    let now = 2000;
    t.mock.method(performance, 'now', () => now);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    setManiaSettings({ ...defaultManiaSettings, enabled: true });

    sample({
        count: 5,
        events: [1000, 1001, 1900].map((at) => ({ key: 0, pressed: true, at }))
    });
    assert.equal(getManiaSnapshot().keys[0].count, 5);
    assert.equal(getManiaSnapshot().kps, 2);

    const changes: number[] = [];
    const unsubscribe = subscribeManiaSnapshot(() =>
        changes.push(getManiaSnapshot().kps)
    );
    t.after(unsubscribe);
    now = 2001;
    t.mock.timers.tick(1);
    now = 2900;
    t.mock.timers.tick(899);
    assert.deepEqual(changes, [1, 0]);

    sample({
        active: false,
        count: 6,
        events: [{ key: 0, pressed: true, at: now }]
    });
    assert.deepEqual(getManiaSnapshot().events, []);
    assert.equal(getManiaSnapshot().kps, 1);
    sample({ count: 6 });
    assert.equal(getManiaSnapshot().keys[0].count, 6);
    sample({ layout: 7, session: 2, count: 4 });
    assert.equal(getManiaSnapshot().keys[0].count, 4);
    assert.equal(getManiaSnapshot().kps, 0);
    sample({ session: 3, count: 2 });
    setManiaSettings({ ...defaultManiaSettings, enabled: true });
    assert.equal(getManiaSnapshot().keys[0].count, 8);

    const stopReset = subscribeManiaCountReset((layout) => {
        assert.equal(layout, 4);
        sample({ session: 3, count: 3 });
    });
    resetManiaCounts(4);
    stopReset();
    sample({ session: 3, count: 4 });
    assert.equal(getManiaSnapshot().keys[0].count, 1);
    assert.equal(getManiaSnapshot().kps, 1);
    sample({ layout: 7, session: 4, count: 1 });
    assert.equal(getManiaSnapshot().keys[0].count, 5);
    now = 3900;
    t.mock.timers.tick(1000);
});

function nextFrame(
    client: WebSocket
): Promise<ManiaSnapshot & { now: number }> {
    return once(client, 'message').then(([data]) =>
        JSON.parse(data.toString())
    );
}

test(
    'socket retains coalesced transitions, skips old history on join and marks capture resets',
    { timeout: 3000 },
    async (t) => {
        const server = createManiaSocket();
        const http = createServer();
        t.after(() => {
            for (const client of server.clients) client.terminate();
            server.close();
            http.close();
        });
        http.on('upgrade', (request, socket, head) => {
            server.handleUpgrade(request, socket, head, (client) =>
                server.emit('connection', client, request)
            );
        });
        http.listen(0, '127.0.0.1');
        await once(http, 'listening');
        const address = http.address();
        assert(address && typeof address !== 'string');
        const url = `ws://127.0.0.1:${address.port}`;
        const client = new WebSocket(url);
        const initial = await nextFrame(client);
        assert.deepEqual(initial.events, []);

        const at = performance.now();
        const tap = nextFrame(client);
        sample({
            session: 5,
            count: 1,
            events: [{ key: 0, pressed: true, at }]
        });
        sample({
            session: 5,
            count: 1,
            events: [{ key: 0, pressed: false, at: at + 1 }]
        });
        const frame = await tap;
        assert.deepEqual(
            frame.events.map(({ pressed }) => pressed),
            [true, false]
        );
        assert.equal(frame.events[1].seq, frame.events[0].seq + 1);
        assert(frame.now >= frame.events[1].at);

        const lateClient = new WebSocket(url);
        assert.deepEqual((await nextFrame(lateClient)).events, []);
        const update = Promise.all([nextFrame(client), nextFrame(lateClient)]);
        sample({
            session: 5,
            count: 2,
            events: [{ key: 0, pressed: true, at: performance.now() }]
        });
        for (const next of await update)
            assert.deepEqual(
                next.events.map(({ seq }) => seq),
                [frame.events[1].seq + 1]
            );

        const restarted = nextFrame(client);
        sample({ session: 5, active: false, count: 2 });
        sample({ session: 5, count: 2 });
        const restored = await restarted;
        assert.equal(restored.active, true);
        assert.equal(restored.capture, frame.capture + 2);
        assert.deepEqual(restored.events, []);

        const rapidToggle = nextFrame(client);
        sample({
            session: 5,
            count: 3,
            inputGeneration: 1,
            events: [{ key: 0, pressed: true, at: performance.now(), visible: false }]
        });
        const toggled = await rapidToggle;
        assert.equal(toggled.active, true);
        assert.equal(toggled.capture, restored.capture + 1);
        assert.equal(toggled.keys[0].count, restored.keys[0].count + 1);
        assert.deepEqual(toggled.events, []);
    }
);
