import {
    ClientType,
    type GlobalConfig,
    type Platform,
    argumentsParser,
    checkGameOverlayConfig,
    config,
    platformResolver,
    wLogger
} from '@tosu/common';
import { runOverlay } from '@tosu/ingame-overlay-updater';
import { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout } from 'node:timers/promises';
import { Process } from 'tsprocess';

import type { AbstractInstance } from '@/instances';

import { LazerInstance } from './lazerInstance';
import { OsuInstance } from './osuInstance';

export class InstanceManager {
    platformType: Platform;
    focusedClient: ClientType;
    gameFocused: boolean;

    osuInstances: {
        [key: number]: AbstractInstance;
    };

    isOverlayStarted: boolean = false;
    overlayProcess: ChildProcess | null = null;
    private stopping = false;
    private overlayStop?: Promise<void>;

    constructor(private readonly onExitRequested: () => void) {
        this.osuInstances = {};
    }

    /**
     * Gets a regular instance if osu running in normal mode, else gets tournament manager
     */
    public getInstance(clientType?: ClientType) {
        if (Object.keys(this.osuInstances).length === 0) return;

        for (const key in this.osuInstances) {
            const instance = this.osuInstances[key];
            const ClientFilter =
                typeof ClientType[clientType as any] !== 'undefined'
                    ? instance.client === clientType
                    : true;

            if (instance.isTourneyManager && ClientFilter) {
                return instance;
            }
        }

        if (typeof clientType === 'number') {
            const search = Object.values(this.osuInstances).find(
                (r) => r.client === clientType
            );
            return search;
        }
        return Object.values(this.osuInstances)[0];
    }

    private onProcessDestroy(pid: number) {
        // FOOL PROTECTION
        if (!(pid in this.osuInstances)) {
            return;
        }

        delete this.osuInstances[pid];
    }

    private async handleProcesses() {
        try {
            let osuProcesses = Process.findProcesses([
                'osu!.exe',
                'osulazer.exe'
            ]);

            let lazerOnLinux = false;

            if (osuProcesses.length > 0 && process.platform === 'linux') {
                /* Fix for osu tournament, like osu! -spectateclient 2, wtf btw? */
                osuProcesses.push(...Process.findProcesses(['osu!']));
            }

            if (osuProcesses.length === 0 && process.platform === 'linux') {
                osuProcesses = Process.findProcesses(['osu!']);

                lazerOnLinux = true;
            }

            for (const processId of osuProcesses || []) {
                if (processId in this.osuInstances) {
                    // dont deploy not needed instances
                    continue;
                }

                const isLazer =
                    (Process.isProcess64bit(processId) &&
                        process.platform !== 'linux') ||
                    lazerOnLinux;

                const cmdLine = Process.getProcessCommandLine(processId);

                const args = argumentsParser(cmdLine);
                if (args.tournament !== null && args.tournament !== undefined) {
                    // skip the lazer tournament client
                    continue;
                }

                if (args['debug-client-id']) {
                    // skip lazer debug clients
                    continue;
                }

                const processHandle = Process.openProcess(processId);
                const isProcessExist = Process.isProcessExist(processHandle);
                if (!isProcessExist) {
                    Process.closeHandle(processHandle);
                    continue;
                }

                const osuInstance = isLazer
                    ? new LazerInstance(processId)
                    : new OsuInstance(processId);

                if (!isNaN(parseFloat(args.spectateclient))) {
                    osuInstance.setTourneyIpcId(args.spectateclient);
                    osuInstance.setIsTourneySpectator(true);
                }

                if (args.devserver && args.devserver.length > 0) {
                    osuInstance.setCustomServerEndpoint(args.devserver);
                }

                osuInstance.emitter.on(
                    'onDestroy',
                    this.onProcessDestroy.bind(this)
                );

                this.osuInstances[processId] = osuInstance;
                if (!osuInstance.start()) {
                    this.onProcessDestroy(processId);
                    continue;
                }

                if (this.overlayProcess) {
                    this.overlayProcess.send({
                        cmd: 'add',
                        pid: processId
                    });
                }
            }
        } catch (exc) {
            wLogger.error('Process management failed:', (exc as any).message);
            wLogger.debug('Process management error details:', exc);
        }
    }

    async runWatcher() {
        while (!this.stopping) {
            await this.handleProcesses();
            await setTimeout(1000);
        }
    }

    async runDetemination() {
        while (!this.stopping) {
            if (!this.platformType) {
                const platform = platformResolver(process.platform);
                this.platformType = platform.type;
            }

            if (this.platformType !== 'windows') return;

            const focusedPID = Process.getFocusedProcess();
            const instance = Object.values(this.osuInstances).find(
                (r) => r.pid === focusedPID
            );
            this.focusedClient =
                instance?.client ??
                this.getInstance()?.client ??
                ClientType.stable;
            this.gameFocused = instance !== undefined;

            await setTimeout(100);
        }
    }

    async startOverlay() {
        // ignore if it already started
        if (this.stopping || this.overlayProcess || this.isOverlayStarted) {
            return;
        }
        this.isOverlayStarted = true;

        try {
            await checkGameOverlayConfig();

            const child = await runOverlay();
            if (
                child instanceof Error &&
                (child as NodeJS.ErrnoException)?.code === 'EPERM'
            ) {
                wLogger.warn(
                    'Unable to update overlay: File locked. Please close running osu! clients.'
                );
                await this.checkInstances();

                this.isOverlayStarted = false;
                this.startOverlay();
                return;
            } else if (child instanceof Error) {
                wLogger.error(
                    'Failed to start overlay process:',
                    (child as any).message
                );
                wLogger.debug('Overlay process startup error details:', child);

                return;
            }

            child.on('error', (err) => {
                if (!child.pid) {
                    this.isOverlayStarted = false;
                    this.overlayProcess = null;
                }

                wLogger.warn('Overlay process runtime error:', err);
            });

            child.on('exit', (code, signal) => {
                this.isOverlayStarted = false;
                this.overlayProcess = null;

                if (code !== 0 && signal !== 'SIGTERM') {
                    wLogger.error(
                        `Overlay process exited abnormally with code %${code}% ${signal ? `(%${signal}%)` : ''}`
                    );
                    return;
                }

                wLogger.warn('Overlay process has exited');
            });

            child.on('message', (message) => {
                if (
                    this.overlayProcess === child &&
                    message &&
                    typeof message === 'object' &&
                    'cmd' in message &&
                    message.cmd === 'exit'
                ) {
                    this.onExitRequested();
                }
            });

            this.overlayProcess = child;
            this.updateOverlayConfig();
            for (const pid in this.osuInstances) {
                child.send({
                    cmd: 'add',
                    pid: Number(pid)
                });
            }
        } catch (exc) {
            wLogger.error('Overlay startup failed:', (exc as any).message);
            wLogger.debug('Overlay startup error details:', exc);
        }
    }

    async handleConfigUpdate(oldConfig: GlobalConfig) {
        if (this.stopping) return;

        try {
            const oldEnableOverlay = oldConfig.enableIngameOverlay;
            const newEnableOverlay = config.enableIngameOverlay;

            if (!oldEnableOverlay && !newEnableOverlay) {
                return;
            }

            if (oldEnableOverlay && !newEnableOverlay) {
                if (this.isOverlayStarted) {
                    await this.stopOverlay();
                }
                return;
            }

            if (!oldEnableOverlay && newEnableOverlay) {
                this.updateOverlayConfig();
                await this.startOverlay();
                return;
            }

            const keybindChanged =
                oldConfig.ingameOverlayKeybind !== config.ingameOverlayKeybind;
            const maxFpsChanged =
                oldConfig.ingameOverlayMaxFps !== config.ingameOverlayMaxFps;

            if (oldEnableOverlay && newEnableOverlay) {
                if (keybindChanged || maxFpsChanged) this.updateOverlayConfig();

                if (maxFpsChanged && this.isOverlayStarted) {
                    await this.stopOverlay();
                    await this.startOverlay();
                }
            }
        } catch (exc) {
            wLogger.error(
                'Failed to update overlay configuration:',
                (exc as any).message
            );
            wLogger.debug('Overlay config update error details:', exc);
        }
    }

    async checkInstances() {
        return new Promise((resolve) => {
            const intervalId = setInterval(() => {
                if (Object.keys(this.osuInstances).length > 0) return;

                clearInterval(intervalId);
                resolve(true);
            }, 1000);
        });
    }

    updateOverlayConfig() {
        const proc = this.overlayProcess;
        if (!proc) return;

        proc.send({
            cmd: 'keybind',
            keybind: config.ingameOverlayKeybind
        });
        proc.send({
            cmd: 'maxFps',
            maxFps: config.ingameOverlayMaxFps
        });
    }

    stop() {
        this.stopping = true;
        return this.stopOverlay();
    }

    private async stopOverlay() {
        if (this.overlayStop) return this.overlayStop;
        const child = this.overlayProcess;
        if (!child?.pid || child.exitCode !== null || child.signalCode !== null)
            return;

        wLogger.warn('Stopping in-game overlay process...');
        this.overlayStop = once(child, 'exit')
            .then(() => {})
            .finally(() => (this.overlayStop = undefined));
        child.kill();
        await this.overlayStop;
    }
}
