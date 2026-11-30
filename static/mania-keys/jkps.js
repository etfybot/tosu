import { defaultTheme } from './keys.js';
import { trailStyle } from './trails.js';

const types = new Map(Object.entries({
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2'
}));

const jkpsCodes = new Map(Object.entries({
    lcontrol: 'ControlLeft', rcontrol: 'ControlRight', lshift: 'ShiftLeft', rshift: 'ShiftRight',
    lalt: 'AltLeft', ralt: 'AltRight', lsystem: 'MetaLeft', rsystem: 'MetaRight', menu: 'ContextMenu',
    lbracket: 'BracketLeft', rbracket: 'BracketRight', apostrophe: 'Quote', quote: 'Quote',
    tilde: 'Backquote', grave: 'Backquote', backslash: 'Backslash', equal: 'Equal',
    hyphen: 'Minus', dash: 'Minus', add: 'NumpadAdd', subtract: 'NumpadSubtract',
    multiply: 'NumpadMultiply', divide: 'NumpadDivide', return: 'Enter',
    left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown'
}));

function readSections(text) {
    const sections = new Map();
    let values = new Map();
    sections.set('', values);
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        if (/^\s*(?:[;#]|\/\/)/.test(line)) continue;
        const section = /^\s*\[([^\]]+)\]\s*$/.exec(line);
        if (section) {
            values = new Map();
            sections.set(section[1].trim().toLowerCase(), values);
            continue;
        }
        const entry = /^\s*([^:=]+?)\s*[:=] ?(.*)$/.exec(line);
        if (entry) values.set(entry[1].toLowerCase(), entry[2]);
    }
    return sections;
}

function entries(value, useSeparator) {
    if (!value || /^no$/i.test(value.trim())) return [];
    if (useSeparator) return value.split(/ \$SEPARATION\$ /);
    return value.split(',');
}

function matchesCode(name, code) {
    const lower = name.toLowerCase();
    return lower === code.toLowerCase()
        || lower === code.toLowerCase().replace(/^(?:key|digit)(?=.$)/, '')
        || lower === code.toLowerCase().replace(/^digit(?=.$)/, 'num')
        || jkpsCodes.get(lower) === code;
}

function parseColor(value) {
    if (/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value.trim())) {
        return value.trim().padEnd(9, 'f');
    }
    const parts = value.split(',').map(part => part.trim());
    if (![3, 4].includes(parts.length) || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) {
        return;
    }
    if (parts.length === 3) parts.push('255');
    return '#' + parts.map(part => Number(part).toString(16).padStart(2, '0')).join('');
}

function parseSize(value, minimum, maximum = Infinity) {
    const trimmed = value?.trim();
    if (!trimmed || !/^\d+(?:\.\d+)?$/.test(trimmed)) return;
    const size = Number(trimmed);
    if (Number.isFinite(size) && size >= minimum && size <= maximum) return size;
}

function basename(value) {
    return value.trim().replace(/^["']|["']$/g, '').split(/[\\/]/).pop();
}

export function parseJkps(text, codes) {
    const sections = readSections(text);
    const used = new Set();
    const skipped = [];
    function read(names, ...fields) {
        for (const name of [...names, '']) {
            const values = sections.get(name);
            const field = fields.find(field => values?.has(field));
            if (field === undefined) continue;
            used.add(name + '/' + field);
            return values.get(field);
        }
        return '';
    }

    function optional(name, value, parsed) {
        if (value !== '' && parsed === undefined) skipped.push(name + ' (invalid value)');
        return parsed;
    }

    function flag(name, value) {
        const lower = value.trim().toLowerCase();
        return optional(name, value, lower === 'true' ? true : lower === 'false' ? false : undefined);
    }
    const buttonText = ['buttons text', 'button text'];
    const graphics = ['button graphics'];
    const light = ['light animation', 'animation graphics'];
    const window = ['main window', 'background'];

    const realInput = read(['real keys', 'keyboard keys', 'keys'], 'real keys', 'keyboard keys', 'keys');
    const visualInput = read(['visual keys'], 'visual keys');
    const usingSeparator = realInput.includes(' $SEPARATION$ ') || visualInput.includes(' $SEPARATION$ ');
    const real = entries(realInput, usingSeparator).map(key => key.trim());
    const visual = entries(visualInput, usingSeparator);
    const theme = defaultTheme(codes);
    // JKPS stores display labels alongside the real keys. Match by code when
    // the configured binding set agrees with that order map, otherwise use lane order.
    const positions = codes.map(code => real.findIndex(key => matchesCode(key, code)));
    const exactMatch = real.length === codes.length && positions.every(index => index >= 0)
        && new Set(positions).size === codes.length;
    const showLabels = flag('show key labels', read(buttonText, 'show key labels', 'show visual keys'));
    if (real.length && !exactMatch) skipped.push('real keys (bindings kept)');
    theme.labels = theme.labels.map((fallback, lane) => {
        if (showLabels === false) return '';
        const label = visual[exactMatch ? positions[lane] : lane];
        return label === undefined || label === '' ? fallback : label.slice(0, 20);
    });

    const textureSize = read(graphics, 'texture size', 'button texture size');
    const [width, height] = textureSize.split(',').map(value => parseSize(value, 1));
    if (optional('texture size', textureSize, width && height) !== undefined) {
        theme.width = width;
        theme.height = height;
    }
    const gap = read(graphics, 'distance between buttons', 'distance', 'button distance');
    theme.gap = optional('button distance', gap, parseSize(gap, 0)) ?? theme.gap;
    const fontSize = read(buttonText, 'character size', 'buttons text character size');
    theme.fontSize = optional('character size', fontSize, parseSize(fontSize, 1)) ?? theme.fontSize;
    for (const [property, section, ...fields] of [
        ['textColor', buttonText, 'text color', 'buttons text color'],
        ['keyColor', graphics, 'texture color', 'button texture color'],
        ['pressedColor', light, 'color', 'animation color'],
        ['backgroundColor', window, 'background color']
    ]) {
        const value = read(section, ...fields);
        theme[property] = optional(fields[0], value, parseColor(value)) ?? theme[property];
    }

    const statistics = ['statistics text'];
    const statsEnabled = flag('statistics enabled', read(statistics, 'enabled'));
    const showKps = flag('show kps', read(statistics, 'show kps'));
    const showCounts = flag('show key counters', read(buttonText, 'show key counters'));
    if (statsEnabled === false) theme.showKps = false;
    else if (showKps !== undefined) theme.showKps = showKps;
    if (showCounts !== undefined) theme.showCounts = showCounts;

    const visualization = ['key press visualization'];
    if (sections.has(visualization[0])) {
        const trails = trailStyle(theme);
        const enabled = flag('key press visualization enabled', read(visualization, 'enabled'));
        const speed = read(visualization, 'speed');
        const distance = read(visualization, 'fade out distance');
        const color = read(visualization, 'color');
        const scale = read(visualization, 'bonus width scale (%)', 'bonus width scale');
        const width = parseSize(scale, 0) * theme.width / 100;
        trails.enabled = enabled ?? trails.enabled;
        // JKPS 0.3 moves by Speed / 10 on each of 60 updates per second.
        const speedPerSecond = parseSize(speed, 5, 250) * 6;
        trails.speed = optional('trail speed', speed, Number.isFinite(speedPerSecond) ? speedPerSecond : undefined) ?? trails.speed;
        trails.height = optional('fade out distance', distance, parseSize(distance, 1, 700)) ?? trails.height;
        const importedColor = optional('trail color', color, parseColor(color));
        if (importedColor) {
            trails.color = importedColor;
            trails.opacity = 1;
        }
        trails.width = optional('bonus width scale', scale, width >= 1 && width <= 160 ? width : undefined) ?? trails.width;
        theme.trails = trails;
    }

    const paths = {
        font: read(buttonText, 'font filepath', 'buttons text font'),
        keyTexture: read(graphics, 'texture filepath', 'button texture'),
        pressedTexture: read(light, 'texture filepath', 'animation texture'),
        backgroundTexture: read(window, 'background texture filepath', 'background texture')
    };
    const isProfile = Boolean(realInput || visualInput || textureSize || paths.font || paths.keyTexture
        || paths.pressedTexture || paths.backgroundTexture || sections.has('button graphics')
        || sections.has(visualization[0]));
    if (!isProfile) throw new Error('Choose a JKPS.cfg that contains key or appearance settings.');

    const assetNames = [];
    const clearedAssets = [];
    for (const [property, path] of Object.entries(paths)) {
        const name = basename(path);
        if (/^(?:default|no|none)$/i.test(name)) clearedAssets.push(property);
        else if (name) assetNames.push([property, name]);
    }
    for (const [section, values] of sections) {
        if (section.endsWith('advanced settings')) {
            if ([...values].some(([field, value]) => field.startsWith('enable ') && /^true$/i.test(value.trim()))) {
                skipped.push(section);
            }
            continue;
        }
        const fields = [...values.keys()].filter(field => !used.has(section + '/' + field));
        if (!fields.length) continue;
        if (fields.length === values.size && section) skipped.push(section);
        else skipped.push(...fields.map(field => section ? section + ' / ' + field : field));
    }
    return { theme, assetNames, clearedAssets, skipped, hasDifferentLaneCount: real.length > 0 && real.length !== codes.length };
}

function readDataURL(file, type) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(new Blob([file], { type }));
    });
}

export async function readThemeAsset(file, property) {
    const type = types.get(file?.name.split('.').pop().toLowerCase());
    const expected = property === 'font' ? 'font/' : 'image/';
    if (!file?.size || !type?.startsWith(expected)) throw new Error('Choose a supported ' + expected.slice(0, -1) + ' file.');
    if (file.size >= 12 * 1024 * 1024) throw new Error('Choose a theme file under 12 MiB.');
    const data = await readDataURL(file, type);
    if (property === 'font') {
        await new FontFace('ManiaImport', 'url("' + data + '")').load();
    } else {
        const image = new Image();
        image.src = data;
        await image.decode();
    }
    return data;
}

export async function importJkps(config, files, codes) {
    if (config.size > 1024 * 1024) throw new Error('Choose a JKPS.cfg under 1 MiB.');
    const imported = parseJkps(await config.text(), codes);
    const missing = new Set();
    let totalBytes = 0;
    for (const [property, name] of imported.assetNames) {
        const file = files.find(asset => asset.name.toLowerCase() === name.toLowerCase());
        totalBytes += file?.size ?? 0;
        if (totalBytes >= 12 * 1024 * 1024) throw new Error('Choose smaller theme assets.');
        try {
            imported.theme[property] = await readThemeAsset(file, property);
        } catch {
            missing.add(name);
        }
    }
    return { ...imported, missing: [...missing] };
}
