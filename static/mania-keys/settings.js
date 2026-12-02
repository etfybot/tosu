import { defaultTheme, renderKeys, settingsURL, updateKey, updateKps } from './keys.js';
import { importJkps, readThemeAsset } from './jkps.js';
import { createTrails, trailStyle } from './trails.js';

const form = document.querySelector('#settings-form');
const editor = document.querySelector('#editor');
const enabled = document.querySelector('#enabled');
const layoutMode = document.querySelector('#layout-mode');
const layout = document.querySelector('#layout');
const bindings = document.querySelector('#bindings');
const config = document.querySelector('#config');
const assets = document.querySelector('#assets');
const importButton = document.querySelector('#import-theme');
const resetButton = document.querySelector('#reset-theme');
const resetCounts = document.querySelector('#reset-counts');
const saveButton = document.querySelector('#save');
const retryButton = document.querySelector('#retry');
const status = document.querySelector('#status');
const themeStatus = document.querySelector('#theme-status');
const preview = document.querySelector('#preview');
const previewContent = preview.parentElement;
const previewWindow = previewContent.parentElement;
const previewKps = document.querySelector('#preview-kps');
const trails = createTrails(preview);
const themeInputs = Array.from(form.querySelectorAll('.fields input, .visibility input, input[data-trail]'));
const assetInputs = Array.from(form.querySelectorAll('[data-asset]'));
const removeButtons = Array.from(form.querySelectorAll('[data-remove]'));

const codePattern = /^(?:Key[A-Z]|Digit\d|F(?:[1-9]|1[0-2])|Numpad\d)$/;
const otherCodes = new Set([
    'Escape', 'Minus', 'Equal', 'Backspace', 'Tab', 'BracketLeft', 'BracketRight', 'Enter',
    'ControlLeft', 'ControlRight', 'Semicolon', 'Quote', 'Backquote', 'ShiftLeft', 'ShiftRight',
    'Backslash', 'Comma', 'Period', 'Slash', 'NumpadMultiply', 'NumpadSubtract', 'NumpadAdd',
    'NumpadDecimal', 'NumpadEnter', 'NumpadDivide', 'AltLeft', 'AltRight', 'Space', 'CapsLock',
    'NumLock', 'ScrollLock', 'IntlBackslash', 'Home', 'ArrowUp', 'PageUp', 'ArrowLeft', 'ArrowRight',
    'End', 'ArrowDown', 'PageDown', 'Insert', 'Delete', 'MetaLeft', 'MetaRight', 'ContextMenu'
]);

let settings;
let editedLayout;
let capture;
let dirty = false;
let captureFeedback = false;
let previewColumns = [];
let previewCounts = [];
let previewKeys = [];
let presses = [];
let kpsTimer;
let previewSequence = 0;
const importMessages = new Map();

function message(target, text, isError = false) {
    target.textContent = text;
    target.classList.toggle('error', isError);
}

function profile() {
    return settings.profiles[Number(layout.value)];
}

function bindLabel(code) {
    const symbols = {
        Semicolon: ';', Quote: "'", Minus: '-', Equal: '=', Comma: ',', Period: '.',
        Slash: '/', Backslash: '\\', BracketLeft: '[', BracketRight: ']', Backquote: '`'
    };
    return symbols[code] ?? code.replace(/^(?:Key|Digit)(?=.$)/, '');
}

function setDirty(value) {
    dirty = value;
    saveButton.disabled = !dirty;
}

function changed() {
    setDirty(true);
    message(status, 'You have unsaved changes.');
}

function themeForEdit() {
    const selected = profile();
    selected.theme ??= defaultTheme(selected.codes);
    resetButton.disabled = false;
    return selected.theme;
}

function endCapture() {
    if (!capture) return;
    capture.button.setAttribute('aria-pressed', 'false');
    capture.button.textContent = bindLabel(profile().codes[capture.index]);
    capture = undefined;
    if (captureFeedback) message(status, dirty ? 'You have unsaved changes.' : '');
    captureFeedback = false;
}

function renderBindings() {
    const selected = profile();
    const theme = selected.theme ?? defaultTheme(selected.codes);
    const rows = selected.codes.map((code, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'binding';
        button.textContent = bindLabel(code);
        button.title = code;
        button.setAttribute('aria-label', 'Assign column ' + (index + 1) + ', currently ' + code);
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', () => {
            const wasCapturing = capture?.button === button;
            endCapture();
            if (wasCapturing) return;
            capture = { button, index };
            button.setAttribute('aria-pressed', 'true');
            button.textContent = 'Press key';
            captureFeedback = true;
            message(status, 'Waiting for the key in column ' + (index + 1) + '.');
        });
        button.addEventListener('blur', () => {
            if (capture?.button === button) endCapture();
        });
        const label = document.createElement('input');
        label.maxLength = Math.max(20, theme.labels[index].length);
        label.value = theme.labels[index];
        label.setAttribute('aria-label', 'Label for column ' + (index + 1));
        label.addEventListener('input', () => {
            themeForEdit().labels[index] = label.value;
            changed();
            renderPreview();
        });
        const row = document.createElement('div');
        row.append(button, label);
        return row;
    });
    bindings.replaceChildren(...rows);
}

function renderPreview() {
    const selected = profile();
    clearPreviewInput();
    previewColumns = renderKeys(preview, selected);
    previewCounts = previewColumns.map(() => 0);
    previewKeys = previewColumns.map(() => ({ pressed: false }));
    trails.configure(selected.theme, previewColumns);
    updateKps(previewKps, selected.theme, 0);
    previewContent.hidden = false;
    fitPreview();
}

function fitPreview() {
    if (previewContent.hidden) return;
    previewContent.style.zoom = '1';
    const width = previewContent.offsetWidth;
    const height = previewContent.offsetHeight;
    if (width && height) {
        previewContent.style.zoom = Math.min(1, (previewWindow.clientWidth - 20) / width, 340 / height);
    }
}

new ResizeObserver(fitPreview).observe(previewWindow);

function renderAssets() {
    for (const input of assetInputs) input.value = '';
    for (const button of removeButtons) button.hidden = !profile().theme?.[button.dataset.remove];
}

function renderProfile() {
    const selected = profile();
    const theme = selected.theme ?? defaultTheme(selected.codes);
    const trail = trailStyle(theme);
    for (const input of themeInputs) {
        const values = input.hasAttribute('data-trail') ? trail : theme;
        const value = values[input.name] ?? (input.name === 'pressedScale' ? defaultTheme(selected.codes).pressedScale : undefined);
        if (input.type === 'checkbox') input.checked = value ?? true;
        else input.value = value;
        input.setCustomValidity('');
    }
    renderBindings();
    renderPreview();
    renderAssets();
    resetButton.disabled = selected.theme === null;
    resetCounts.textContent = 'Reset ' + layout.value + 'K counts';
    message(themeStatus, importMessages.get(layout.value) ?? '');
}

function updatePreviewKps() {
    clearTimeout(kpsTimer);
    const now = performance.now();
    presses = presses.filter(time => now - time < 1000);
    updateKps(previewKps, profile().theme, presses.length);
    if (presses.length) kpsTimer = setTimeout(updatePreviewKps, 1000 - (now - presses[0]));
}

function clearPreviewInput() {
    clearTimeout(kpsTimer);
    trails.clear();
    presses = [];
    previewKeys.forEach(key => { key.pressed = false; });
    previewColumns.forEach((column, index) => updateKey(column, false, previewCounts[index]));
    updateKps(previewKps, profile().theme, 0);
}

function previewKey(event) {
    if (event.code === 'Tab' || editor.disabled) return;
    const key = profile().codes.indexOf(event.code);
    if (key < 0) return;
    event.preventDefault();
    const pressed = event.type === 'keydown';
    if (previewKeys[key].pressed === pressed) return;
    const now = performance.now();
    previewKeys[key].pressed = pressed;
    if (pressed) {
        presses.push(now);
        previewCounts[key] += 1;
    }
    updateKey(previewColumns[key], pressed, previewCounts[key]);
    updatePreviewKps();
    trails.update([{ key, pressed, seq: ++previewSequence, at: now }], now, previewKeys);
}

previewWindow.addEventListener('keydown', previewKey);
previewWindow.addEventListener('keyup', previewKey);
previewWindow.addEventListener('blur', () => { if (settings) clearPreviewInput(); });
window.addEventListener('blur', () => { if (settings) clearPreviewInput(); });

let settingsTag;

async function request(url, method = 'GET', body) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (url === settingsURL && method === 'PUT' && settingsTag) {
        headers['If-Match'] = settingsTag;
    }
    const response = await fetch(url, {
        method,
        cache: 'no-store',
        headers,
        body
    });
    if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.error ?? 'Request failed (HTTP ' + response.status + ').');
    }
    const value = await response.json();
    if (url === settingsURL) settingsTag = response.headers.get('ETag');
    return value;
}

async function load() {
    retryButton.hidden = true;
    message(status, 'Loading settings…');
    try {
        settings = await request(settingsURL);
        layoutMode.value = String(settings.layoutMode ?? 'auto');
        enabled.checked = settings.enabled;
        layout.value = editedLayout = String(settings.layout);
        renderProfile();
        editor.disabled = false;
        message(status, '');
    } catch (error) {
        message(status, 'Could not load settings. ' + error.message, true);
        retryButton.hidden = false;
    }
}

enabled.addEventListener('change', () => {
    settings.enabled = enabled.checked;
    changed();
});

layoutMode.addEventListener('change', () => {
    settings.layoutMode = layoutMode.value === 'auto' ? 'auto' : Number(layoutMode.value);
    if (settings.layoutMode !== 'auto') settings.layout = settings.layoutMode;
    changed();
});

layout.addEventListener('change', () => {
    if (!form.checkValidity()) {
        layout.value = editedLayout;
        form.reportValidity();
        return;
    }
    endCapture();
    editedLayout = layout.value;
    renderProfile();
});

for (const input of themeInputs) {
    input.addEventListener('input', () => {
        const isTrail = input.hasAttribute('data-trail');
        let error = '';
        if (input.classList.contains('hex')) {
            const color = isTrail ? /^#[0-9a-f]{8}$/i : /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
            if (!color.test(input.value)) error = isTrail ? 'Use eight hex digits, including alpha.' : 'Use a CSS hex color.';
        }
        if (input.type === 'number' && input.min === '0' && ['width', 'height', 'fontSize'].includes(input.name) && input.valueAsNumber === 0) {
            error = 'Enter a positive size.';
        }
        input.setCustomValidity(error);
        if (!input.validity.valid) return;
        const theme = themeForEdit();
        if (isTrail) theme.trails ??= trailStyle(theme);
        const values = isTrail ? theme.trails : theme;
        values[input.name] = input.type === 'checkbox' ? input.checked :
            input.type === 'number' ? input.valueAsNumber : input.value;
        if (!isTrail && !theme.trails) {
            const defaults = trailStyle(theme);
            for (const field of themeInputs.filter(field => field.hasAttribute('data-trail') && ['color', 'width'].includes(field.name))) {
                if (field.validity.valid) field.value = defaults[field.name];
            }
        }
        changed();
        renderPreview();
    });
}

for (const input of assetInputs) {
    input.addEventListener('change', async () => {
        const file = input.files[0];
        if (!file) return;
        const property = input.dataset.asset;
        editor.disabled = true;
        try {
            const data = await readThemeAsset(file, property);
            themeForEdit()[property] = data;
            changed();
            renderAssets();
            renderPreview();
        } catch (error) {
            input.value = '';
            message(status, 'Could not load the file. ' + (error?.message ?? ''), true);
        } finally {
            editor.disabled = false;
        }
    });
}

for (const button of removeButtons) {
    button.addEventListener('click', () => {
        delete profile().theme[button.dataset.remove];
        changed();
        renderAssets();
        renderPreview();
    });
}

document.addEventListener('keydown', event => {
    if (!capture || event.target !== capture.button || event.repeat) return;
    event.preventDefault();
    if (!codePattern.test(event.code) && !otherCodes.has(event.code)) {
        message(status, 'This key is unavailable. Press another key.', true);
        return;
    }
    const codes = profile().codes;
    if (codes.some((code, index) => code === event.code && index !== capture.index)) {
        message(status, 'This key is already assigned to another column.', true);
        return;
    }
    const { button, index } = capture;
    const bindingChanged = codes[index] !== event.code;
    codes[index] = event.code;
    endCapture();
    button.title = event.code;
    button.setAttribute('aria-label', 'Assign column ' + (index + 1) + ', currently ' + event.code);
    if (bindingChanged) {
        changed();
        if (!profile().theme) bindings.children[index].querySelector('input').value = defaultTheme(codes).labels[index];
        renderPreview();
    }
});

config.addEventListener('change', () => {
    importButton.disabled = !config.files.length;
});

importButton.addEventListener('click', async () => {
    const file = config.files[0];
    if (!file) return;
    const selected = profile();
    editor.disabled = true;
    message(themeStatus, 'Reading the theme…');
    try {
        const result = await importJkps(file, [...assets.files], selected.codes);
        const notes = [];
        if (result.hasDifferentLaneCount) {
            notes.push('The config has a different number of keys. Available labels were applied in order.');
        }
        if (result.missing.length) {
            notes.push('Missing or unreadable files — ' + result.missing.join(', ') + '.');
        }
        if (result.skipped.length) {
            notes.push('Skipped options — ' + result.skipped.join(', ') + '.');
        }
        for (const input of assetInputs) {
            const property = input.dataset.asset;
            if (selected.theme?.[property] && result.theme[property] === undefined &&
                !result.clearedAssets.includes(property)) {
                result.theme[property] = selected.theme[property];
            }
        }
        if (selected.theme?.pressedScale !== undefined) result.theme.pressedScale = selected.theme.pressedScale;
        importMessages.set(layout.value, ['Appearance imported.', ...notes].join(' '));
        selected.theme = result.theme;
        changed();
        renderProfile();
    } catch (error) {
        message(themeStatus, error.message, true);
    } finally {
        editor.disabled = false;
    }
});

resetButton.addEventListener('click', () => {
    profile().theme = null;
    importMessages.delete(layout.value);
    changed();
    renderProfile();
});

resetCounts.addEventListener('click', async () => {
    const selected = Number(layout.value);
    editor.disabled = true;
    message(status, 'Resetting counts…');
    try {
        await request('/api/mania-keys/reset', 'POST', JSON.stringify({ layout: selected }));
        renderPreview();
        message(status, selected + 'K counts reset.' + (dirty ? ' You have unsaved changes.' : ''));
    } catch (error) {
        message(status, 'Could not reset counts. ' + error.message, true);
    } finally {
        editor.disabled = false;
    }
});

form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!dirty || editor.disabled) return;
    editor.disabled = true;
    message(status, 'Saving settings…');
    try {
        const body = JSON.stringify(settings);
        if (new Blob([body]).size > 16 * 1024 * 1024) {
            throw new Error('The saved profiles exceed 16 MiB. Use smaller theme assets.');
        }
        settings = await request(settingsURL, 'PUT', body);
        setDirty(false);
        message(status, 'Settings saved.');
    } catch (error) {
        message(status, error.message, true);
    } finally {
        editor.disabled = false;
    }
});

retryButton.addEventListener('click', load);
load();
