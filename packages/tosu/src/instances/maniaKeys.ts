import {
    GameState,
    type ManiaInput,
    type ManiaLayout,
    type ManiaSettings,
    config,
    getManiaSettings,
    maniaKeyScanCode,
    publishManiaInput,
    subscribeManiaCountReset,
    subscribeManiaSnapshot
} from '@tosu/common';
import { Process } from 'tsprocess';

import { resolveManiaLayout } from './maniaLayout';
import type { OsuInstance } from './osuInstance';

// Stable has no dedicated paused flag in the memory reader. Allow repeated
// samples within an audio update, then stop capture if its clock stays still.
const pauseAfterMs = 80;
const restartRewindMs = 100;

let owner: ManiaKeys | undefined;
let nextSession = 0;

export class ManiaKeys {
    private clock?: { retries: number; time: number; ready: boolean };
    private advancedAt?: number;
    private capture?: {
        layout: ManiaLayout;
        codes: number[];
        settings: ManiaSettings;
    };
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
        if (!focused && owner !== this) {
            this.stop();
            return;
        }

        const play = this.game.memory.maniaPlayContext();
        if (!play) {
            this.stop();
            return;
        }

        const now = performance.now();
        const clock = this.clock;
        const ready = focused && !play.chatOpen;
        const restart =
            !clock ||
            clock.retries !== play.retries ||
            time < clock.time - restartRewindMs;
        // A tick observed outside live gameplay cannot arm capture on return.
        if (restart || !ready || !clock.ready) {
            this.advancedAt = undefined;
        } else if (time > clock.time) {
            this.advancedAt = now;
        }
        this.clock = { retries: play.retries, time, ready };

        const active =
            ready &&
            this.advancedAt !== undefined &&
            now - this.advancedAt < pauseAfterMs;
        if (!active) {
            if (owner === this) {
                this.sample(false);
                if (restart) this.session = ++nextSession;
            }
            return;
        }

        const layout = resolveManiaLayout(
            this.game,
            settings.layoutMode ?? 'auto',
            play
        );
        if (this.capture && layout !== this.capture.layout) this.release();
        if (!layout) return;

        if (owner !== this) {
            const codes = settings.profiles[layout].codes.map(
                (code) => maniaKeyScanCode(code) ?? 0
            );
            if (codes.includes(0)) return;

            owner?.release();
            this.capture = { layout, codes, settings };
            owner = this;
            const stopSettings = subscribeManiaSnapshot(() =>
                this.settingsChanged()
            );
            const stopReset = subscribeManiaCountReset((profile) => {
                if (profile === layout) this.sample(this.lastInput?.active ?? false);
            });
            this.unsubscribe = () => {
                stopSettings();
                stopReset();
            };
            this.session = ++nextSession;
        }

        this.sample(true);
    }

    stop(): void {
        this.clock = undefined;
        this.advancedAt = undefined;
        if (owner === this) this.release();
    }

    private sample(requested: boolean): void {
        if (!this.capture) return;
        const { codes, layout } = this.capture;
        const sample = Process.sampleManiaRawInput(
            this.game.pid,
            codes,
            this.session,
            requested,
            config.preciseDataPollRate * 3
        );
        const previous = this.lastInput;
        const active = sample?.active ?? false;
        const keys =
            sample?.keys ??
            codes.map((_, index) => ({
                pressed: false,
                count:
                    previous?.session === this.session
                        ? (previous.keys[index]?.count ?? 0)
                        : 0
            }));
        const now = performance.now();
        const events = (sample?.events ?? []).map(({ key, pressed, ageMs, visible }) => ({
            key,
            pressed,
            at: now - ageMs,
            visible
        }));
        const inputGeneration = sample?.generation ?? previous?.inputGeneration;
        if (
            events.length === 0 &&
            previous?.session === this.session &&
            previous.inputGeneration === inputGeneration &&
            previous.active === active &&
            previous.keys.every(
                (key, index) =>
                    key.pressed === keys[index].pressed &&
                    key.count === keys[index].count
            )
        ) {
            return;
        }

        this.lastInput = {
            active,
            keys,
            events,
            inputGeneration,
            layout,
            session: this.session
        };
        publishManiaInput(this.lastInput);
    }

    private settingsChanged(): void {
        const settings = getManiaSettings();
        if (!this.capture || this.capture.settings === settings) return;
        const { layout, settings: previous } = this.capture;
        if (
            !settings.enabled ||
            settings.layoutMode !== previous.layoutMode ||
            settings.profiles[layout].codes.some(
                (code, index) => code !== previous.profiles[layout].codes[index]
            )
        ) {
            this.release();
        } else {
            this.capture.settings = settings;
        }
    }

    private release(): void {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        owner = undefined;
        this.sample(false);
        this.capture = undefined;
        this.lastInput = undefined;
    }
}
