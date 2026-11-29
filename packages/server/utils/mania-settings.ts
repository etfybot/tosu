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
        ['labels', ...dimensions, ...colors, 'font', ...textures],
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
}

export function parseManiaSettings(bytes: Buffer): ManiaSettings {
    if (bytes.length > maniaSettingsLimit) {
        throw new Error(maniaSettingsLimitError);
    }
    let document: unknown;
    try {
        document = JSON.parse(
            new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        );
    } catch {
        throw new Error('Settings must be valid UTF-8 JSON');
    }
    const settings = requireObject(
        document,
        ['enabled', 'layout', 'profiles'],
        'Settings'
    );
    if (typeof settings.enabled !== 'boolean') {
        throw new Error('enabled must be true or false');
    }
    if (settings.layout !== 4 && settings.layout !== 7) {
        throw new Error('layout must be 4 or 7');
    }
    const profiles = requireObject(settings.profiles, ['4', '7'], 'profiles');
    requireProfile(profiles[4], 4);
    requireProfile(profiles[7], 7);
    return settings as unknown as ManiaSettings;
}
