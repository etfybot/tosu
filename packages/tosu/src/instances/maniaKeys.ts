import {
    GameState,
    type ManiaInput,
    type ManiaSettings,
    config,
    getManiaSettings,
    maniaKeyScanCode,
    publishManiaInput,
    subscribeManiaSnapshot
} from '@tosu/common';
import { Process, type ManiaRawInputSnapshot } from 'tsprocess';

import type { OsuInstance } from './osuInstance';

// Stable has no dedicated paused flag in the memory reader. Allow repeated
// samples within an audio update, then stop capture if its clock stays still.
const pauseAfterMs = 80;
const restartRewindMs = 100;

let owner: ManiaKeys | undefined;
let nextSession = 0;

export class ManiaKeys {
    private clock?: { retries: number; time: number };
    private advancedAt?: number;
    private settings?: ManiaSettings;
    private codes: number[] = [];
    private lastInput?: ManiaInput;
    private session = 0;
    private unsubscribe?: () => void;

    constructor(private readonly game: OsuInstance) {}

    update(status: number, time: number, valid: boolean): void {
        if (process.platform !== 'win32') return;

        const settings = getManiaSettings();
        if (
            !settings.enabled ||
            !valid ||
            status !== GameState.play ||
            this.game.isTourneyManager ||
            this.game.isTourneySpectator
        ) {
            this.stop();
            return;
        }

        const focused = Process.getFocusedProcess() === this.game.pid;
        if (!focused && owner !== this) return;

        const play = this.game.memory.maniaPlayContext();
        if (!play) {
            this.stop();
            return;
        }

        const now = performance.now();
        const clock = this.clock;
        const restart =
            !clock ||
            clock.retries !== play.retries ||
            time < clock.time - restartRewindMs;
        if (restart) {
            this.advancedAt = undefined;
        } else if (time > clock.time) {
            this.advancedAt = now;
        }
        this.clock = { retries: play.retries, time };

        const active =
            focused &&
            !play.chatOpen &&
            this.advancedAt !== undefined &&
            now - this.advancedAt < pauseAfterMs;
        if (owner !== this) {
            if (!active) return;
            owner?.release(true);
            this.codes = settings.profiles[settings.layout].codes.map(
                (code) => maniaKeyScanCode(code) ?? 0
            );
            if (this.codes.includes(0)) return;
            this.settings = settings;
            owner = this;
            this.unsubscribe = subscribeManiaSnapshot(() => this.settingsChanged());
            this.session = ++nextSession;
        } else if (restart) {
            this.session = ++nextSession;
        }

        this.publish(this.sample(active));
    }

    stop(): void {
        this.clock = undefined;
        this.advancedAt = undefined;
        if (owner === this) this.release(true);
    }

    private sample(active: boolean): ManiaRawInputSnapshot | null {
        return Process.sampleManiaRawInput(
            this.game.pid,
            this.codes,
            this.session,
            active,
            config.preciseDataPollRate * 3
        );
    }

    private publish(sample: ManiaRawInputSnapshot | null): void {
        if (!sample || !this.settings) return;
        const previous = this.lastInput;
        if (
            previous?.session === this.session &&
            previous.active === sample.active &&
            previous.keys.every(
                (key, index) =>
                    key.pressed === sample.keys[index].pressed &&
                    key.count === sample.keys[index].count
            )
        ) {
            return;
        }

        this.lastInput = {
            ...sample,
            layout: this.settings.layout,
            session: this.session
        };
        publishManiaInput(this.lastInput);
    }

    private settingsChanged(): void {
        const settings = getManiaSettings();
        const previous = this.settings;
        if (!previous || previous === settings) return;

        const layout = settings.layout;
        if (
            !settings.enabled ||
            layout !== previous.layout ||
            settings.profiles[layout].codes.some(
                (code, index) => code !== previous.profiles[layout].codes[index]
            )
        ) {
            this.release(false);
        } else {
            this.settings = settings;
        }
    }

    private release(publish: boolean): void {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        owner = undefined;
        const sample = this.sample(false);
        if (publish) this.publish(sample);
        this.settings = undefined;
        this.lastInput = undefined;
    }
}
