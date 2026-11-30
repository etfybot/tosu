// Run with node scripts/check-mania-jkps.mjs.
import assert from 'node:assert/strict';

import { importJkps } from '../static/mania-keys/jkps.js';

const config = new Blob([`
[Button graphics]
Texture size: 40,40
Texture filepath: missing.png
[Key press visualization]
Enabled: False
Speed: 65
Fade out distance: 320
Color: 16,32,48,128
Bonus width scale (%): 125
Movement rotation: 45
`]);
const imported = await importJkps(config, [], ['KeyD', 'KeyF', 'KeyJ', 'KeyK']);

assert.deepEqual(imported.theme.trails, {
    enabled: false,
    color: '#10203080',
    opacity: 1,
    width: 50,
    speed: 390,
    height: 320
});
assert.deepEqual(imported.missing, ['missing.png']);
assert.deepEqual(imported.clearedAssets, []);
assert(imported.skipped.includes('key press visualization / movement rotation'));

const cleared = await importJkps(new Blob([`
[Button graphics]
Texture filepath: No
[Buttons text]
Font filepath: Default
`]), [], ['KeyD', 'KeyF', 'KeyJ', 'KeyK']);
assert.deepEqual(cleared.clearedAssets, ['font', 'keyTexture']);
assert.deepEqual(cleared.missing, []);
