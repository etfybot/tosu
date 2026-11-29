import { EventEmitter } from 'node:events';

export { isManiaKeyCode, maniaKeyScanCode } from './mania-key-codes';

export type ManiaLayout = 4 | 7;

export interface ManiaTheme {
    labels: string[];
    width: number;
    height: number;
    gap: number;
    radius: number;
    fontSize: number;
    textColor: string;
    keyColor: string;
    pressedColor: string;
    backgroundColor: string;
    font?: string;
    keyTexture?: string;
    pressedTexture?: string;
    backgroundTexture?: string;
}

export interface ManiaProfile {
    codes: string[];
    theme: ManiaTheme | null;
}

export interface ManiaSettings {
    enabled: boolean;
    layout: ManiaLayout;
    profiles: Record<ManiaLayout, ManiaProfile>;
}

export interface ManiaInput {
    active: boolean;
    layout: ManiaLayout;
    session: number;
    keys: { pressed: boolean; count: number }[];
}

export interface ManiaSnapshot extends ManiaInput {
    revision: number;
}

export const defaultManiaSettings: ManiaSettings = {
    enabled: false,
    layout: 4,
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
const events = new EventEmitter();

function idleInput(layout: ManiaLayout, session: number): ManiaInput {
    return {
        active: false,
        layout,
        session,
        keys: Array.from({ length: layout }, () => ({ pressed: false, count: 0 }))
    };
}

export function getManiaSettings(): ManiaSettings {
    return settings;
}

export function setManiaSettings(next: ManiaSettings): void {
    const previous = settings;
    settings = next;
    revision++;
    if (
        !next.enabled ||
        previous.layout !== next.layout ||
        previous.profiles[next.layout].codes.join(',') !== next.profiles[next.layout].codes.join(',')
    ) {
        input = idleInput(next.layout, input.session);
    }
    events.emit('change');
}

export function getManiaSnapshot(): ManiaSnapshot {
    return { ...input, revision };
}

export function publishManiaInput(next: ManiaInput): void {
    if (next.layout !== settings.layout || (next.active && !settings.enabled)) return;
    input = next;
    events.emit('change');
}

export function subscribeManiaSnapshot(listener: () => void): () => void {
    events.on('change', listener);
    return () => events.off('change', listener);
}
