import {
    Overlay,
    type SurfaceInfo,
    type TracingMetadata,
    defaultDllDir
} from '@asdf-overlay/core';
import type { OverlaySurface } from '@asdf-overlay/electron';
import { ElectronOverlayInput } from '@asdf-overlay/electron/input';
import { ElectronOverlaySurface } from '@asdf-overlay/electron/surface';
import { BrowserWindow } from 'electron';
import EventEmitter from 'node:events';

import { Keybind } from './keybind';
import { preloadPath } from './page';

export type OverlayEventEmitter = EventEmitter<{
    destroyed: [];
}>;

type SurfaceFrame = [surface: OverlaySurface, width: number, height: number];

export class OverlayProcess {
    readonly event: OverlayEventEmitter = new EventEmitter();
    keybind = new Keybind([]);

    private surfaceInterop?: ElectronOverlaySurface;
    private readonly replacementSurfaces = new Map<bigint, SurfaceFrame>();
    private surfaceSuspended = false;
    private inputs: ElectronOverlayInput[] = [];

    private constructor(
        private surface: OverlaySurface,
        readonly window: BrowserWindow,
        width: number,
        height: number
    ) {
        const { overlay } = surface;

        overlay.event.on('tracing_event', (metadata, message) =>
            this.onOverlayLog(metadata, message)
        );

        overlay.event.once('disconnected', () => this.onDisconnected());

        overlay.event.on('surface_added', (id, width, height, info) => {
            if (id === this.surface.id || info.ty.windowId == null) return;
            const frame: SurfaceFrame = [{ id, overlay, info }, width, height];
            this.replacementSurfaces.set(id, frame);
            if (!this.surfaceInterop && width > 0 && height > 0) {
                this.useSurface(...frame);
            }
        });

        overlay.event.on('surface_resized', (id, width, height) => {
            const replacement = this.replacementSurfaces.get(id);
            if (replacement) {
                replacement[1] = width;
                replacement[2] = height;
                if (!this.surfaceInterop && width > 0 && height > 0) {
                    this.useSurface(...replacement);
                    return;
                }
            }
            if (id !== this.surface.id) return;

            if (width <= 0 || height <= 0) {
                this.surfaceSuspended = true;
                return;
            }
            if (!this.surfaceInterop) {
                this.useSurface(this.surface, width, height);
                return;
            }
            this.window.setSize(width, height, false);
            if (this.surfaceSuspended) {
                this.surfaceSuspended = false;
                this.window.webContents.invalidate();
            }
        });

        let configurationEnabled = false;
        overlay.event.on('input_blocking_ended', () => {
            this.closeConfiguration();
            this.resetInputs();
            configurationEnabled = false;
        });

        overlay.event.on('window_keyboard_input', (id, input) => {
            if (
                input.type === 'Key' &&
                this.keybind.update(input.key, input.state)
            ) {
                configurationEnabled = !configurationEnabled;

                overlay.blockInput(configurationEnabled);
                if (configurationEnabled) {
                    this.inputs.push(
                        ElectronOverlayInput.connect(
                            { id, overlay },
                            window.webContents
                        )
                    );

                    const mainWindowId = this.surface.info.ty.windowId;
                    // If the main window is not the same as the window that triggered the keybind, connect to it as well
                    if (mainWindowId && mainWindowId !== id) {
                        this.inputs.push(
                            ElectronOverlayInput.connect(
                                { id: mainWindowId, overlay },
                                window.webContents
                            )
                        );
                    }

                    this.openConfiguration();
                }
            }
        });

        this.useSurface(surface, width, height);

        overlay.event.on('surface_destroyed', (id) => {
            this.replacementSurfaces.delete(id);
            if (id !== this.surface.id) return;

            console.log('main surface destroyed id:', id);
            this.disconnectSurface();
            const available = [...this.replacementSurfaces.values()].filter(
                ([, width, height]) => width > 0 && height > 0
            );
            const replacement =
                available.find(([other]) => other.info.ty.windowId === this.surface.info.ty.windowId) ??
                available[0];
            if (replacement) this.useSurface(...replacement);
        });
    }

    private useSurface(surface: OverlaySurface, width: number, height: number) {
        this.disconnectSurface();
        this.surface = surface;
        this.replacementSurfaces.delete(surface.id);
        this.surfaceSuspended = width <= 0 || height <= 0;
        if (this.surfaceSuspended) return;

        this.window.setSize(width, height, false);
        this.surfaceInterop = ElectronOverlaySurface.connect(
            surface,
            this.window.webContents
        );
        this.surfaceInterop.events.on('error', (error: unknown) =>
            this.onSurfaceError(error)
        );
    }

    private disconnectSurface() {
        const connection = this.surfaceInterop;
        this.surfaceInterop = undefined;
        // The game may already have destroyed the surface before the clear arrives.
        void connection?.disconnect().catch((error: unknown) =>
            console.debug('could not clear previous overlay surface:', error)
        );
    }

    private resetInputs() {
        for (const input of this.inputs) {
            input.disconnect();
        }
        this.inputs = [];
    }

    private onOverlayLog(metadata: TracingMetadata, message?: string): void {
        const formatted = `${metadata.modulePath ?? '<unknown>'}:${metadata.line ?? '<unknown>'} ${message}`;

        if (metadata.level === 'Error') {
            console.error(formatted);
            return;
        }
        console.log(formatted);
    }

    private onDisconnected() {
        this.disconnectSurface();
        this.window.destroy();
        this.event.emit('destroyed');
    }

    private onSurfaceError(error: unknown) {
        console.error(error);
    }

    private openConfiguration() {
        this.window.webContents.send('inputCaptureStart');
        this.window.focusOnWebView();
    }

    private closeConfiguration() {
        this.window.webContents.send('inputCaptureEnd');
        this.window.blurWebView();
    }

    destroy() {
        this.resetInputs();
        this.disconnectSurface();
        this.surface.overlay.detach();
    }

    static async initialize(pid: number): Promise<OverlayProcess> {
        const overlay = await Overlay.attach(
            defaultDllDir().replaceAll('app.asar', 'app.asar.unpacked'),
            pid,
            5000
        );

        overlay.event.on('window_added', (id) => {
            // Listen for keyboard events
            overlay.listenInput(id, false, true);
        });

        const [surface, width, height] = await getMainWindowSurface(overlay);
        console.debug(
            'surface found id:',
            surface.id,
            'info:',
            surface.info,
            'for pid:',
            pid
        );

        const window = new BrowserWindow({
            webPreferences: {
                offscreen: {
                    useSharedTexture: true,
                    // NOTE: Disable unsupported hdr texture format.
                    // Remove when hdr support is added.
                    sharedTexturePixelFormat: 'argb'
                },
                transparent: true,
                backgroundThrottling: false,
                preload: preloadPath
            },
            show: false
        });
        return new OverlayProcess(surface, window, width, height);
    }
}

/**
 * Find first found surface bound to a window.
 */
function getMainWindowSurface(
    overlay: Overlay
): Promise<SurfaceFrame> {
    return new Promise<[OverlaySurface, number, number]>((resolve) => {
        const handler = (
            id: bigint,
            width: number,
            height: number,
            info: SurfaceInfo
        ) => {
            if (info.ty.windowId == null) {
                return;
            }

            resolve([{ id, overlay, info }, width, height]);
            overlay.event.off('surface_added', handler);
        };

        overlay.event.on('surface_added', handler);
    });
}
