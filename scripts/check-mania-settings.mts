// Run with pnpm -C packages/tosu exec tsx ../../scripts/check-mania-settings.mts
import assert from 'node:assert/strict';

import { defaultManiaSettings } from '../packages/common/utils/mania-keys';
import {
    parseManiaReset,
    parseManiaSettings
} from '../packages/server/utils/mania-settings';

const { enabled, profiles } = structuredClone(defaultManiaSettings);
const legacy = { enabled, layout: 7, profiles };
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const theme = {
    labels: ['D', 'F', 'J', 'K'],
    width: 40,
    height: 40,
    gap: 0,
    radius: 0,
    fontSize: 20,
    textColor: '#fff',
    keyColor: '#000',
    pressedColor: '#aaa',
    backgroundColor: '#0000',
    keyTexture: 'data:image/png;base64,iVBORw0KGgo='
};
legacy.profiles[4].theme = theme;
assert.deepEqual(parseManiaSettings(json(legacy)), {
    ...legacy,
    layoutMode: 'auto'
});

const trails = {
    enabled: true,
    color: '#11223344',
    opacity: 0.5,
    width: 40,
    speed: 300,
    height: 200
};
const settings = { ...legacy, layoutMode: 7 };
settings.profiles[4].theme = {
    ...theme,
    showCounts: true,
    showKps: false,
    trails
};
assert.deepEqual(parseManiaSettings(json(settings)), settings);
trails.speed = 1501;
assert.throws(() => parseManiaSettings(json(settings)), /trails\.speed/);
assert.equal(parseManiaReset(json({ layout: 7 })), 7);
assert.throws(() => parseManiaReset(json({ layout: '7' })), /layout/);
