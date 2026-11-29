import { renderKeys, settingsURL, updateKey } from './keys.js';

const container = document.querySelector('#keys');
const socketURL = new URL('/websocket/v2/mania-keys', location.href);
socketURL.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';

const flashDuration = 85;
let socket;
let snapshot;
let settings;
let settingsRevision;
let requestedRevision;
let settingsRequest;
let settingsRetry;
let reconnectDelay = 500;
let columns = [];
let renderedProfile;
let flashTimer;
let lastSession;
let lastLayout;

function render(allowFlash) {
    if (!snapshot || !settings?.enabled || settings.layout !== snapshot.layout) {
        container.hidden = true;
        return;
    }

    const profile = settings.profiles[snapshot.layout];
    const changed = profile !== renderedProfile;
    if (changed) {
        columns = renderKeys(container, profile);
        renderedProfile = profile;
    }

    const sameSession = !changed && lastSession === snapshot.session && lastLayout === snapshot.layout;
    lastSession = snapshot.session;
    lastLayout = snapshot.layout;
    const now = performance.now();
    let nextFlash = Infinity;
    for (const [index, column] of columns.entries()) {
        const { pressed, count } = snapshot.keys[index];
        if (!sameSession || !snapshot.active || pressed) {
            column.flashUntil = 0;
        } else if (allowFlash && count > column.value) {
            column.flashUntil = now + flashDuration;
        }
        const flashing = column.flashUntil > now;
        if (flashing) nextFlash = Math.min(nextFlash, column.flashUntil);
        updateKey(column, snapshot.active && (pressed || flashing), count);
    }

    clearTimeout(flashTimer);
    if (nextFlash !== Infinity) {
        flashTimer = setTimeout(() => render(false), Math.ceil(nextFlash - now));
    }
    container.hidden = false;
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
        if (![4, 7].includes(data?.layout) || data.keys?.length !== data.layout) return;
        reconnectDelay = 500;
        snapshot = data;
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
        clearTimeout(flashTimer);
        for (const column of columns) updateKey(column, false, column.value);
        container.hidden = true;
        setTimeout(connect, reconnectDelay);
        reconnectDelay = Math.min(5000, reconnectDelay * 2);
    });
}

connect();
