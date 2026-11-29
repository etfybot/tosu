import { defaultTheme } from './keys.js';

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

function readValue(sections, names, fields) {
    for (const name of [...names, '']) {
        const values = sections.get(name);
        for (const field of fields) {
            if (values?.has(field)) return values.get(field);
        }
    }
    return '';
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

function parseColor(value, fallback) {
    if (/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value.trim())) return value.trim();
    const parts = value.split(',').map(part => part.trim());
    if (![3, 4].includes(parts.length) || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) {
        return fallback;
    }
    if (parts.length === 3) parts.push('255');
    return '#' + parts.map(part => Number(part).toString(16).padStart(2, '0')).join('');
}

function parseSize(value, fallback, minimum) {
    const trimmed = value?.trim();
    if (!trimmed || !/^\d+(?:\.\d+)?$/.test(trimmed)) return fallback;
    const size = Number(trimmed);
    return Number.isFinite(size) && size >= minimum ? size : fallback;
}

function basename(value) {
    return value.trim().replace(/^["']|["']$/g, '').split(/[\\/]/).pop();
}

export function parseJkps(text, codes) {
    const sections = readSections(text);
    const read = (names, ...fields) => readValue(sections, names, fields);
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
    const showLabels = read(buttonText, 'show key labels', 'show visual keys');
    theme.labels = theme.labels.map((fallback, lane) => {
        if (/^false$/i.test(showLabels.trim())) return '';
        const label = visual[exactMatch ? positions[lane] : lane];
        return label === undefined || label === '' ? fallback : label.slice(0, 20);
    });

    const [width, height] = read(graphics, 'texture size', 'button texture size').split(',');
    theme.width = parseSize(width, theme.width, 1);
    theme.height = parseSize(height, theme.height, 1);
    theme.gap = parseSize(read(graphics, 'distance between buttons', 'distance', 'button distance'), theme.gap, 0);
    theme.fontSize = parseSize(read(buttonText, 'character size', 'buttons text character size'), theme.fontSize, 1);
    theme.textColor = parseColor(read(buttonText, 'text color', 'buttons text color'), theme.textColor);
    theme.keyColor = parseColor(read(graphics, 'texture color', 'button texture color'), theme.keyColor);
    theme.pressedColor = parseColor(read(light, 'color', 'animation color'), theme.pressedColor);
    theme.backgroundColor = parseColor(read(window, 'background color'), theme.backgroundColor);

    const paths = {
        font: read(buttonText, 'font filepath', 'buttons text font'),
        keyTexture: read(graphics, 'texture filepath', 'button texture'),
        pressedTexture: read(light, 'texture filepath', 'animation texture'),
        backgroundTexture: read(window, 'background texture filepath', 'background texture')
    };
    const isProfile = Boolean(realInput || visualInput || width || paths.font || paths.keyTexture
        || paths.pressedTexture || paths.backgroundTexture || sections.has('button graphics'));
    if (!isProfile) throw new Error('Choose a JKPS.cfg that contains key or appearance settings.');

    const assetNames = Object.entries(paths)
        .map(([property, path]) => [property, basename(path)])
        .filter(([, name]) => name && !/^(?:default|no|none)$/i.test(name));
    return { theme, assetNames, hasDifferentLaneCount: real.length > 0 && real.length !== codes.length };
}

function readDataURL(file, type) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(reader.result);
        reader.readAsDataURL(new Blob([file], { type }));
    });
}

export async function importJkps(config, files, codes) {
    if (config.size > 1024 * 1024) throw new Error('Choose a JKPS.cfg under 1 MiB.');
    const imported = parseJkps(await config.text(), codes);
    const missing = new Set();
    const loaded = new Map();
    let totalBytes = 0;
    for (const [property, name] of imported.assetNames) {
        const file = files.find(asset => asset.name.toLowerCase() === name.toLowerCase());
        const type = types.get(name.split('.').pop().toLowerCase());
        const expectedType = property === 'font' ? 'font/' : 'image/';
        if (!file?.size || !type?.startsWith(expectedType)) {
            missing.add(name);
            continue;
        }

        // Data URL base64 expands the selected files to fit the server's 16 MiB settings body.
        totalBytes += file.size;
        if (totalBytes >= 12 * 1024 * 1024) throw new Error('Choose smaller theme assets.');
        try {
            let data = loaded.get(file);
            if (!data) {
                data = await readDataURL(file, type);
                if (property === 'font') {
                    const font = new FontFace('ManiaImport', 'url("' + data + '")');
                    await font.load();
                } else {
                    const image = new Image();
                    image.src = data;
                    await image.decode();
                }
                loaded.set(file, data);
            }
            imported.theme[property] = data;
        } catch {
            missing.add(name);
        }
    }
    return { ...imported, missing: [...missing] };
}
