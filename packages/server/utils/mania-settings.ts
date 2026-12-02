import {
    type ManiaLayout,
    type ManiaSettings,
    isManiaKeyCode
} from '@tosu/common';

export const maniaSettingsLimit = 16 * 1024 * 1024;
export const maniaSettingsLimitError =
    'Settings exceed the 16 MiB limit. Remove or shrink embedded resources.';

function requireObject(
    value: unknown,
    allowedFields: string[],
    location: string
): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error(`${location} must be an object`);
    }
    if (Object.keys(value).some((key) => !allowedFields.includes(key))) {
        throw new Error(`${location} only accepts ${allowedFields.join(', ')}`);
    }
    return value as Record<string, unknown>;
}

const imageFormats = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const fontFormats = ['font/ttf', 'font/otf', 'font/woff', 'font/woff2'];

function hasExpectedSignature(format: string, bytes: Buffer): boolean {
    switch (format) {
        case 'image/png':
            return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
        case 'image/jpeg':
            return bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
        case 'image/webp':
            return (
                bytes.toString('latin1', 0, 4) === 'RIFF' &&
                bytes.toString('latin1', 8, 12) === 'WEBP'
            );
        case 'image/gif':
            return /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6));
        case 'font/ttf':
        case 'font/otf':
            return (
                bytes.subarray(0, 4).toString('hex') === '00010000' ||
                ['OTTO', 'true'].includes(bytes.toString('latin1', 0, 4))
            );
        case 'font/woff':
            return bytes.toString('latin1', 0, 4) === 'wOFF';
        case 'font/woff2':
            return bytes.toString('latin1', 0, 4) === 'wOF2';
        default:
            return false;
    }
}

function requireDataUrl(value: unknown, formats: string[], location: string) {
    if (typeof value === 'string') {
        const format = formats.find((format) =>
            value.startsWith(`data:${format};base64,`)
        );
        if (format !== undefined) {
            const payload = value.slice(`data:${format};base64,`.length);
            const bytes = Buffer.from(payload, 'base64');
            if (
                hasExpectedSignature(format, bytes) &&
                bytes.toString('base64') === payload
            ) {
                return;
            }
        }
    }
    throw new Error(
        `${location} must contain a base64 data URL for ${formats.join(', ')}`
    );
}

const dimensions = ['width', 'height', 'gap', 'radius', 'fontSize'];
const colors = ['textColor', 'keyColor', 'pressedColor', 'backgroundColor'];
const textures = ['keyTexture', 'pressedTexture', 'backgroundTexture'];
const trailRanges = [
    ['opacity', 0, 1],
    ['width', 1, 160],
    ['speed', 30, 1500],
    ['height', 1, 700]
] as const;

function requireTrails(value: unknown, location: string) {
    const trails = requireObject(
        value,
        ['enabled', 'color', ...trailRanges.map(([field]) => field)],
        location
    );
    if (typeof trails.enabled !== 'boolean') {
        throw new Error(`${location}.enabled must be true or false`);
    }
    if (
        typeof trails.color !== 'string' ||
        trails.color.length !== 9 ||
        !/^#[\da-f]{8}$/i.test(trails.color)
    ) {
        throw new Error(`${location}.color must be a CSS hex color with alpha`);
    }
    for (const [field, min, max] of trailRanges) {
        const value = trails[field];
        if (
            typeof value !== 'number' ||
            !Number.isFinite(value) ||
            value < min ||
            value > max
        ) {
            throw new Error(
                `${location}.${field} must be between ${min} and ${max}`
            );
        }
    }
}

function requireProfile(value: unknown, layout: ManiaLayout) {
    const location = `profiles.${layout}`;
    const profile = requireObject(value, ['codes', 'theme'], location);
    const codes = profile.codes;
    if (
        !Array.isArray(codes) ||
        codes.length !== layout ||
        codes.some(
            (code) => typeof code !== 'string' || !isManiaKeyCode(code)
        ) ||
        new Set(codes).size !== layout
    ) {
        throw new Error(
            `${location}.codes must contain ${layout} different supported keyboard codes`
        );
    }
    if (profile.theme === null) return;

    const themeLocation = `${location}.theme`;
    const theme = requireObject(
        profile.theme,
        [
            'labels',
            ...dimensions,
            ...colors,
            'font',
            ...textures,
            'pressedScale',
            'showCounts',
            'showKps',
            'trails'
        ],
        themeLocation
    );
    const labels = theme.labels;
    if (
        !Array.isArray(labels) ||
        labels.length !== layout ||
        labels.some((label) => typeof label !== 'string')
    ) {
        throw new Error(
            `${themeLocation}.labels must contain ${layout} strings`
        );
    }
    for (const field of dimensions) {
        const value = theme[field];
        const allowZero = field === 'gap' || field === 'radius';
        if (
            typeof value !== 'number' ||
            !Number.isFinite(value) ||
            value < 0 ||
            (!allowZero && value === 0)
        ) {
            const range = allowZero ? 'nonnegative' : 'positive';
            throw new Error(
                `${themeLocation}.${field} must be a finite ${range} number`
            );
        }
    }
    const scale = theme.pressedScale;
    if (scale !== undefined && (typeof scale !== 'number' || !Number.isInteger(scale) || scale < 100 || scale > 125)) {
        throw new Error(themeLocation + '.pressedScale must be an integer from 100 to 125');
    }
    for (const field of colors) {
        const value = theme[field];
        if (
            typeof value !== 'string' ||
            value.trim() !== value ||
            !/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)
        ) {
            throw new Error(
                `${themeLocation}.${field} must be a CSS hex color`
            );
        }
    }
    if (theme.font !== undefined) {
        requireDataUrl(theme.font, fontFormats, `${themeLocation}.font`);
    }
    for (const field of textures) {
        if (theme[field] !== undefined) {
            requireDataUrl(
                theme[field],
                imageFormats,
                `${themeLocation}.${field}`
            );
        }
    }
    for (const field of ['showCounts', 'showKps']) {
        if (theme[field] !== undefined && typeof theme[field] !== 'boolean') {
            throw new Error(`${themeLocation}.${field} must be true or false`);
        }
    }
    if (theme.trails !== undefined) {
        requireTrails(theme.trails, `${themeLocation}.trails`);
    }
}

function parseJson(bytes: Buffer, location: string): unknown {
    if (bytes.length > maniaSettingsLimit) {
        throw new Error(maniaSettingsLimitError);
    }
    try {
        return JSON.parse(
            new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        );
    } catch {
        throw new Error(`${location} must be valid UTF-8 JSON`);
    }
}

function requireLayout(value: unknown): ManiaLayout {
    if (value !== 4 && value !== 7) {
        throw new Error('layout must be 4 or 7');
    }
    return value;
}

export function parseManiaSettings(bytes: Buffer): ManiaSettings {
    const settings = requireObject(
        parseJson(bytes, 'Settings'),
        ['enabled', 'layout', 'layoutMode', 'profiles'],
        'Settings'
    );
    if (typeof settings.enabled !== 'boolean') {
        throw new Error('enabled must be true or false');
    }
    requireLayout(settings.layout);
    const { layoutMode = 'auto' } = settings;
    if (layoutMode !== 'auto' && layoutMode !== 4 && layoutMode !== 7) {
        throw new Error('layoutMode must be auto, 4 or 7');
    }
    const profiles = requireObject(settings.profiles, ['4', '7'], 'profiles');
    requireProfile(profiles[4], 4);
    requireProfile(profiles[7], 7);
    return { ...settings, layoutMode } as unknown as ManiaSettings;
}

export function parseManiaReset(bytes: Buffer): ManiaLayout {
    const request = requireObject(
        parseJson(bytes, 'Reset request'),
        ['layout'],
        'Reset request'
    );
    return requireLayout(request.layout);
}
