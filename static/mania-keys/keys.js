export const settingsURL = '/api/mania-keys/settings';

const colorPattern = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const imagePattern = /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/]+={0,2}$/i;
const fontPattern = /^data:font\/(?:ttf|otf|woff|woff2);base64,[a-z0-9+/]+={0,2}$/i;

export function defaultTheme(codes) {
    return {
        labels: codes.map(code => code.replace(/^(?:Key|Digit)(?=.$)/, '')),
        width: 64,
        height: 60,
        gap: 6,
        radius: 9,
        fontSize: 19,
        pressedScale: 110,
        textColor: '#ffffffff',
        keyColor: '#29374def',
        pressedColor: '#2563caff',
        backgroundColor: '#00000000'
    };
}

let fontSource;
let themeFont;

function applyFont(container, source) {
    if (source !== fontSource) {
        if (themeFont) document.fonts.delete(themeFont);
        themeFont = undefined;
        fontSource = source;
        if (source && fontPattern.test(source)) {
            themeFont = new FontFace('ManiaProfile', `url("${source}")`);
            document.fonts.add(themeFont);
        }
    }
    container.style.fontFamily = themeFont ? 'ManiaProfile, system-ui, sans-serif' : '';
}

export function renderKeys(container, profile) {
    const defaults = defaultTheme(profile.codes);
    const theme = profile.theme ?? defaults;
    container.classList.toggle('mania-keys-no-count', theme.showCounts === false);
    const sizeProperties = {
        '--key-width': 'width', '--key-height': 'height',
        '--keys-gap': 'gap', '--key-radius': 'radius', '--key-font-size': 'fontSize'
    };
    for (const [property, name] of Object.entries(sizeProperties)) {
        const value = Number.isFinite(theme[name]) ? theme[name] : defaults[name];
        container.style.setProperty(property, `${value}px`);
    }
    const scale = (theme.pressedScale ?? defaults.pressedScale) / 100;
    container.style.setProperty('--key-pressed-scale', scale);
    container.style.setProperty('--key-press-pad-x', (theme.width ?? defaults.width) * (scale - 1) / 2 + 'px');
    container.style.setProperty('--key-press-pad-y', (theme.height ?? defaults.height) * (scale - 1) / 2 + 'px');
    const colorProperties = {
        '--keys-text': 'textColor', '--key-color': 'keyColor',
        '--key-pressed': 'pressedColor', '--keys-background': 'backgroundColor'
    };
    for (const [property, name] of Object.entries(colorProperties)) {
        container.style.setProperty(property, colorPattern.test(theme[name]) ? theme[name] : defaults[name]);
    }
    const imageProperties = {
        '--key-texture': 'keyTexture', '--key-pressed-texture': 'pressedTexture',
        '--keys-background-texture': 'backgroundTexture'
    };
    for (const [property, name] of Object.entries(imageProperties)) {
        const value = theme[name];
        container.style.setProperty(property, imagePattern.test(value) ? `url("${value}")` : 'none');
    }
    applyFont(container, theme.font);
    const columns = defaults.labels.map((fallback, index) => {
        const element = document.createElement('div');
        const cap = document.createElement('div');
        const label = document.createElement('span');
        const count = document.createElement('span');
        element.className = 'mania-key';
        cap.className = 'mania-key-cap';
        label.className = 'mania-key-label';
        count.className = 'mania-key-count';
        label.textContent = theme.labels?.[index] ?? fallback;
        count.textContent = '0';
        cap.append(label, count);
        element.append(cap);
        return { element, count, value: 0 };
    });
    container.replaceChildren(...columns.map(column => column.element));
    return columns;
}

export function updateKps(element, theme, value) {
    const text = `KPS ${value}`;
    if (element.textContent !== text) element.textContent = text;
    element.hidden = theme?.showKps === false;
    element.style.color = colorPattern.test(theme?.textColor) ? theme.textColor : '';
}

export function updateKey(column, pressed, count) {
    if (pressed !== column.pressed) {
        column.pressed = pressed;
        column.element.classList.toggle('is-pressed', pressed);
    }
    if (count !== column.value) {
        column.value = count;
        column.count.textContent = String(count);
    }
}
