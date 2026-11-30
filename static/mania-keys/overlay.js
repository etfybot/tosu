import { renderKeys, settingsURL, updateKey, updateKps } from './keys.js';
import { createTrails } from './trails.js';

const frame = document.querySelector('#frame');
const container = document.querySelector('#keys');
const kps = document.querySelector('#kps');
const trails = createTrails(container);
const socketURL = new URL('/websocket/v2/mania-keys', location.href);
socketURL.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
const loopbackOrigin = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/;

const flashDuration = 85;
let socket;
let snapshot;
let receivedAt;
let settings;
let settingsRevision;
let requestedRevision;
let settingsRequest;
let settingsRetry;
let reconnectDelay = 500;
let columns = [];
let renderedProfile;
let flashTimer;
let lastCapture;
let parentOrigin;
let preview = false;

function fitFrame() {
    if (frame.hidden) return;
    const width = frame.offsetWidth;
    const height = frame.offsetHeight;
    frame.style.setProperty('--frame-scale', Math.min(
        1, innerWidth / width, innerHeight / height
    ));
    if (parentOrigin) {
        parent.postMessage(
            { type: 'mania-keys:size', width: Math.min(4096, width), height: Math.min(4096, height) },
            parentOrigin
        );
    }
}

new ResizeObserver(fitFrame).observe(frame);
window.addEventListener('resize', fitFrame);

if (parent !== window && new URL(location.href).searchParams.get('ingame') === 'true') {
    window.addEventListener('message', event => {
        if (event.source !== parent || (event.origin !== 'null' && !loopbackOrigin.test(event.origin))) return;
        if (event.data?.type !== 'mania-keys:state' || typeof event.data.editing !== 'boolean') return;
        // Electron loads the production editor from an opaque file:// origin.
        parentOrigin = event.origin === 'null' ? '*' : event.origin;
        document.body.classList.add('is-embedded');
        preview = event.data.editing;
        render(false);
        fitFrame();
    });
}

function render(allowFlash) {
    clearTimeout(flashTimer);
    const active = snapshot?.active && settings?.enabled;
    const previewLayout = typeof settings?.layoutMode === 'number'
        ? settings.layoutMode : snapshot?.layout ?? settings?.layout;
    const layout = active ? snapshot.layout : previewLayout;
    const profile = settings?.profiles[layout];
    if (!profile || (!active && !preview)) {
        if (!frame.hidden) trails.clear();
        lastCapture = undefined;
        frame.hidden = true;
        return;
    }

    const changed = profile !== renderedProfile;
    const capture = active ? snapshot.capture : undefined;
    const sameCapture = !changed && lastCapture === capture;
    if (lastCapture !== capture) trails.clear();
    lastCapture = capture;
    if (changed) {
        columns = renderKeys(container, profile);
        trails.configure(profile.theme, columns);
        renderedProfile = profile;
    }

    const now = performance.now();
    const keys = snapshot?.layout === layout ? snapshot.keys : [];
    let nextFlash = Infinity;
    for (const [index, column] of columns.entries()) {
        const { pressed, count } = keys[index] ?? { pressed: false, count: 0 };
        if (!sameCapture || !active || pressed) column.flashUntil = 0;
        if (active && !pressed && allowFlash &&
            snapshot.events.some(event => event.key === index && event.pressed)) {
            column.flashUntil = now + flashDuration;
        }
        const flashing = column.flashUntil > now;
        if (flashing) nextFlash = Math.min(nextFlash, column.flashUntil);
        updateKey(column, Boolean(active && (pressed || flashing)), count);
    }

    if (nextFlash !== Infinity) {
        flashTimer = setTimeout(() => render(false), Math.ceil(nextFlash - now));
    }
    updateKps(kps, profile.theme, active ? snapshot.kps : 0);
    frame.hidden = false;
    if (active) trails.update(snapshot.events, snapshot.now + now - receivedAt, keys);
}

async function refreshSettings() {
    if (settingsRequest || settingsRetry || settingsRevision === requestedRevision) return;

    const revision = requestedRevision;
    const signal = new AbortController();
    settingsRequest = signal;
    try {
        const response = await fetch(settingsURL, { cache: 'no-store', signal: signal.signal });
        if (!response.ok) throw new Error('Settings unavailable');

        const next = await response.json();
        if (requestedRevision === revision && !signal.signal.aborted) {
            settings = next;
            settingsRevision = revision;
            render(false);
        }
    } catch {
        if (!signal.signal.aborted) {
            settingsRetry = setTimeout(() => {
                settingsRetry = undefined;
                refreshSettings();
            }, 1000);
        }
    } finally {
        if (settingsRequest === signal) {
            settingsRequest = undefined;
            if (snapshot && settingsRevision !== requestedRevision) refreshSettings();
        }
    }
}

function connect() {
    const connection = new WebSocket(socketURL);
    socket = connection;
    connection.addEventListener('message', event => {
        if (socket !== connection) return;
        let data;
        try {
            data = JSON.parse(event.data);
        } catch {
            return;
        }
        if (![4, 7].includes(data?.layout) || data.keys?.length !== data.layout ||
            !Array.isArray(data.events) || !Number.isFinite(data.now)) return;
        reconnectDelay = 500;
        snapshot = data;
        receivedAt = performance.now();
        requestedRevision = snapshot.revision;
        refreshSettings();
        render(true);
    });
    connection.addEventListener('error', () => connection.close());
    connection.addEventListener('close', () => {
        snapshot = undefined;
        renderedProfile = undefined;
        settingsRevision = undefined;
        settingsRequest?.abort();
        settingsRequest = undefined;
        clearTimeout(settingsRetry);
        settingsRetry = undefined;
        render(false);
        setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(5000, reconnectDelay * 2);
    });
}

connect();
