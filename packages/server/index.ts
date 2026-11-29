import { type GlobalConfig, config, wLogger } from '@tosu/common';
import type { InstanceManager } from 'tosu/instances/manager';

import buildAssetsApi from './router/assets';
import buildBaseApi from './router/index';
import { createManiaSettingsMiddleware } from './router/mania-settings';
import buildSCApi from './router/scApi';
import buildSocket from './router/socket';
import buildV1Api from './router/v1';
import buildV2Api from './router/v2';
import { handleSocketCommands } from './utils/commands';
import { HttpServer } from './utils/http';
import { isRequestAllowed } from './utils/index';
import { Websocket } from './utils/socket';

export class Server {
    instanceManager: InstanceManager;
    app = new HttpServer();

    private sockets: ReturnType<typeof buildSocket> = [];
    private restarting = Promise.resolve();
    private closing?: Promise<void>;

    WS_V1: Websocket;
    WS_SC: Websocket;
    WS_V2: Websocket;
    WS_V2_PRECISE: Websocket;
    WS_COMMANDS: Websocket;

    constructor({ instanceManager }: { instanceManager: InstanceManager }) {
        this.instanceManager = instanceManager;

        this.middlewares();
    }

    async start() {
        this.WS_V1 = new Websocket({
            instanceManager: this.instanceManager,
            pollRateFieldName: 'pollRate',
            stateFunctionName: 'getState',
            onMessageCallback: handleSocketCommands
        });
        this.WS_SC = new Websocket({
            instanceManager: this.instanceManager,
            pollRateFieldName: 'pollRate',
            stateFunctionName: 'getStateSC',
            onMessageCallback: handleSocketCommands
        });

        this.WS_V2 = new Websocket({
            instanceManager: this.instanceManager,
            pollRateFieldName: 'pollRate',
            stateFunctionName: 'getStateV2',
            onMessageCallback: handleSocketCommands
        });
        this.WS_V2_PRECISE = new Websocket({
            instanceManager: this.instanceManager,
            pollRateFieldName: 'preciseDataPollRate',
            stateFunctionName: 'getPreciseData',
            onMessageCallback: handleSocketCommands
        });
        this.WS_COMMANDS = new Websocket({
            instanceManager: this.instanceManager,
            pollRateFieldName: '',
            stateFunctionName: '',
            onMessageCallback: handleSocketCommands
        });

        buildAssetsApi(this);
        buildV1Api(this.app);
        buildSCApi(this.app);

        buildV2Api(this.app);

        this.sockets = buildSocket({
            app: this.app,

            WS_V1: this.WS_V1,
            WS_SC: this.WS_SC,
            WS_V2: this.WS_V2,
            WS_V2_PRECISE: this.WS_V2_PRECISE,
            WS_COMMANDS: this.WS_COMMANDS
        });

        buildBaseApi(this);

        await this.app.listen(config.serverPort, config.serverIP);
    }

    restart() {
        const { serverPort, serverIP } = config;
        const restart = this.restarting.then(async () => {
            if (this.closing) return;
            this.app.server.close();
            await this.app.listen(serverPort, serverIP);
        });
        this.restarting = restart.catch(() => {});
        return restart;
    }

    close() {
        return (this.closing ??= this.restarting.then(async () => {
            const closingHttp = this.app.close();
            const closingSockets = this.sockets.map(
                (server) =>
                    new Promise<void>((resolve) => {
                        server.close(() => resolve());
                        for (const client of server.clients) client.terminate();
                    })
            );
            await Promise.all([closingHttp, ...closingSockets]);
        }));
    }

    async handleConfigUpdate(oldConfig: GlobalConfig) {
        try {
            const ipChanged = oldConfig.serverIP !== config.serverIP;
            const portChanged = oldConfig.serverPort !== config.serverPort;

            if (ipChanged || portChanged) {
                await this.restart();
            }
        } catch (exc) {
            wLogger.error(
                'Failed to handle server config update:',
                (exc as any).message
            );
            wLogger.debug('Server config update error details:', exc);
        }
    }

    middlewares() {
        const instanceManager = this.instanceManager;

        // Handle this route before the shared CORS headers and body reader.
        this.app.use(createManiaSettingsMiddleware());

        this.app.use((_, res, next) => {
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader(
                'Access-Control-Allow-Headers',
                'Origin, X-Requested-With, Content-Type, Accept'
            );
            res.setHeader(
                'Access-Control-Allow-Methods',
                'POST, GET, PUT, DELETE, OPTIONS'
            );
            res.setHeader('Access-Control-Allow-Private-Network', 'true');
            next();
        });

        this.app.use((req, res, next) => {
            const allowed = isRequestAllowed(req);
            if (allowed) {
                return next();
            }

            wLogger.warn(`Blocked unauthorized request to %${req.url}%`, {
                origin: req.headers.origin,
                referer: req.headers.referer
            });

            res.statusCode = 403;
            res.end('Not Found');
        });

        this.app.use((req, _, next) => {
            req.instanceManager = instanceManager;
            next();
        });
    }
}

export * from './utils/http';
export * from './utils/socket';
export * from './utils/index';
