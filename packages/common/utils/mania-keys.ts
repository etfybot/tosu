import { EventEmitter } from 'node:events';

export { isManiaKeyCode, maniaKeyScanCode } from './mania-key-codes';

export type ManiaLayout = 4 | 7;

export interface ManiaTrailStyle {
    enabled: boolean;
    color: string;
    opacity: number;
    width: number;
    speed: number;
    height: number;
}

export interface ManiaTheme {
    labels: string[];
    width: number;
    height: number;
    gap: number;
    radius: number;
    fontSize: number;
    pressedScale?: number;
    textColor: string;
    keyColor: string;
    pressedColor: string;
    backgroundColor: string;
    font?: string;
    keyTexture?: string;
    pressedTexture?: string;
    backgroundTexture?: string;
    showCounts?: boolean;
    showKps?: boolean;
    trails?: ManiaTrailStyle;
}

export interface ManiaProfile {
    codes: string[];
    theme: ManiaTheme | null;
}

export interface ManiaSettings {
    enabled: boolean;
    layout: ManiaLayout;
    layoutMode?: 'auto' | ManiaLayout;
    profiles: Record<ManiaLayout, ManiaProfile>;
}

export interface ManiaInput {
    active: boolean;
    layout: ManiaLayout;
    session: number;
    inputGeneration?: number;
    keys: { pressed: boolean; count: number }[];
    events?: (ManiaTransition & { visible?: boolean })[];
}

interface ManiaTransition {
    key: number;
    pressed: boolean;
    at: number;
}

export interface ManiaSnapshot extends Omit<ManiaInput, 'events' | 'inputGeneration'> {
    revision: number;
    capture: number;
    kps: number;
    events: (ManiaTransition & { seq: number })[];
}

export const defaultManiaSettings: ManiaSettings = {
    enabled: false,
    layout: 4,
    layoutMode: 'auto',
    profiles: {
        4: { codes: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'], theme: null },
        7: {
            codes: ['KeyS', 'KeyD', 'KeyF', 'Space', 'KeyJ', 'KeyK', 'KeyL'],
            theme: null
        }
    }
};

let settings = defaultManiaSettings;
let revision = 0;
let input: ManiaInput = idleInput(4, 0);
let capture = 0;
let sequence = 0;
let history: ManiaSnapshot['events'] = [];
const maxHistory = 256;
const kpsWindowMs = 1000;
const hitTimes: Record<ManiaLayout, number[]> = { 4: [], 7: [] };
const kpsTimers: Partial<Record<ManiaLayout, NodeJS.Timeout>> = {};
const totals = { 4: Array<number>(4).fill(0), 7: Array<number>(7).fill(0) };
const nativeCounts: Partial<
    Record<ManiaLayout, { session: number; counts: number[] }>
> = {};
const events = new EventEmitter();

function idleInput(layout: ManiaLayout, session: number): ManiaInput {
    return {
        active: false,
        layout,
        session,
        keys: Array.from({ length: layout }, () => ({
            pressed: false,
            count: 0
        }))
    };
}

function updateInput(next: ManiaInput): void {
    if (
        next.active !== input.active ||
        next.layout !== input.layout ||
        next.session !== input.session ||
        next.inputGeneration !== input.inputGeneration
    ) {
        capture++;
        history = [];
    }
    input = next;
}

function recentHits(layout: ManiaLayout, now: number): number[] {
    return hitTimes[layout].filter((at) => at > now - kpsWindowMs);
}

function scheduleKpsExpiry(layout: ManiaLayout): void {
    clearTimeout(kpsTimers[layout]);
    const now = performance.now();
    const hits = recentHits(layout, now);
    hitTimes[layout] = hits;
    if (!hits.length) return;

    const delay = Math.ceil(Math.min(...hits) + kpsWindowMs - now);
    kpsTimers[layout] = setTimeout(() => {
        const previous = hitTimes[layout].length;
        scheduleKpsExpiry(layout);
        if (input.layout === layout && hitTimes[layout].length !== previous)
            events.emit('change');
    }, delay);
    kpsTimers[layout].unref();
}

export function getManiaSettings(): ManiaSettings {
    return settings;
}

export function setManiaSettings(next: ManiaSettings): void {
    const previous = settings;
    settings = next;
    revision++;
    const layout =
        typeof next.layoutMode === 'number' ? next.layoutMode : input.layout;
    if (
        !next.enabled ||
        layout !== input.layout ||
        previous.layoutMode !== next.layoutMode ||
        previous.profiles[layout].codes.join(',') !==
            next.profiles[layout].codes.join(',')
    ) {
        updateInput(idleInput(layout, input.session));
    }
    events.emit('change');
}

export function getManiaSnapshot(): ManiaSnapshot {
    const { active, layout, session, keys } = input;
    return {
        active,
        layout,
        session,
        revision,
        capture,
        kps: recentHits(layout, performance.now()).length,
        keys: keys.map(({ pressed }, key) => ({
            pressed: active && pressed,
            count: totals[layout][key]
        })),
        events: history
    };
}

export function resetManiaCounts(layout: ManiaLayout): void {
    events.emit('before-count-reset', layout);
    totals[layout].fill(0);
    events.emit('change');
}

export function publishManiaInput(next: ManiaInput): void {
    const inactiveLayout =
        typeof settings.layoutMode === 'number' && next.layout !== settings.layoutMode;
    if (next.active && (!settings.enabled || inactiveLayout)) return;
    if (!inactiveLayout) updateInput(next);

    const previous = nativeCounts[next.layout];
    const counts = previous?.session === next.session ? previous.counts : [];
    // The native cumulative counters include presses evicted from its event ring.
    for (const [key, { count }] of next.keys.entries()) {
        const last = counts[key] ?? 0;
        totals[next.layout][key] += Math.max(0, count - last);
        counts[key] = Math.max(last, count);
    }
    nativeCounts[next.layout] = { session: next.session, counts };

    if (next.events?.length) {
        for (const { pressed, at } of next.events) {
            if (pressed) hitTimes[next.layout].push(at);
        }
        scheduleKpsExpiry(next.layout);
    }
    if (next.active && next.events?.length) {
        const transitions = next.events
            .filter(({ visible }) => visible !== false)
            .map(({ key, pressed, at }) => ({ key, pressed, at, seq: ++sequence }));
        history = history.concat(transitions).slice(-maxHistory);
    }
    events.emit('change');
}

export function subscribeManiaSnapshot(listener: () => void): () => void {
    events.on('change', listener);
    return () => events.off('change', listener);
}

export function subscribeManiaCountReset(listener: (layout: ManiaLayout) => void): () => void {
    events.on('before-count-reset', listener);
    return () => events.off('before-count-reset', listener);
}
