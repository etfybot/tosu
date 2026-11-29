import { renderKeys, settingsURL, updateKey } from './keys.js';
import { importJkps } from './jkps.js';

const form = document.querySelector('#settings-form');
const editor = document.querySelector('#editor');
const enabled = document.querySelector('#enabled');
const layout = document.querySelector('#layout');
const bindings = document.querySelector('#bindings');
const config = document.querySelector('#config');
const assets = document.querySelector('#assets');
const importButton = document.querySelector('#import-theme');
const resetButton = document.querySelector('#reset-theme');
const saveButton = document.querySelector('#save');
const retryButton = document.querySelector('#retry');
const status = document.querySelector('#status');
const themeStatus = document.querySelector('#theme-status');
const preview = document.querySelector('#preview');
const previewWindow = preview.parentElement;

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
let capture;
let dirty = false;
let captureFeedback = false;
const importMessages = new Map();

function message(target, text, isError = false) {
    target.textContent = text;
    target.classList.toggle('error', isError);
}

function profile() {
    return settings.profiles[settings.layout];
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

function endCapture() {
    if (!capture) return;
    capture.button.setAttribute('aria-pressed', 'false');
    capture.button.textContent = bindLabel(profile().codes[capture.index]);
    capture = undefined;
    if (captureFeedback) message(status, dirty ? 'You have unsaved changes.' : '');
    captureFeedback = false;
}

function renderBindings() {
    const buttons = profile().codes.map((code, index) => {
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
        return button;
    });
    bindings.replaceChildren(...buttons);
}

function renderPreview() {
    const columns = renderKeys(preview, profile());
    columns.forEach((column, index) => updateKey(column, index === 1, 12 + index * 3));
    preview.hidden = false;
    fitPreview();
}

function fitPreview() {
    if (!preview.hidden && preview.offsetWidth) {
        preview.style.zoom = Math.min(1, (previewWindow.clientWidth - 20) / preview.offsetWidth);
    }
}

new ResizeObserver(fitPreview).observe(previewWindow);

function renderProfile() {
    renderBindings();
    renderPreview();
    resetButton.disabled = profile().theme === null;
    message(themeStatus, importMessages.get(settings.layout) ?? '');
}

async function load() {
    retryButton.hidden = true;
    message(status, 'Loading settings…');
    try {
        const response = await fetch(settingsURL, { cache: 'no-store' });
        if (!response.ok) throw new Error();
        settings = await response.json();
        enabled.checked = settings.enabled;
        layout.value = String(settings.layout);
        renderProfile();
        editor.disabled = false;
        message(status, '');
    } catch {
        message(status, 'Could not load settings. Open this page on the computer running tosu.', true);
        retryButton.hidden = false;
    }
}

enabled.addEventListener('change', () => {
    settings.enabled = enabled.checked;
    setDirty(true);
    message(status, 'You have unsaved changes.');
});

layout.addEventListener('change', () => {
    endCapture();
    settings.layout = Number(layout.value);
    setDirty(true);
    renderProfile();
    message(status, 'You have unsaved changes.');
});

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
    const changed = codes[index] !== event.code;
    codes[index] = event.code;
    endCapture();
    button.title = event.code;
    button.setAttribute('aria-label', 'Assign column ' + (index + 1) + ', currently ' + event.code);
    if (changed) {
        setDirty(true);
        renderPreview();
        message(status, 'You have unsaved changes.');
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
            notes.push('Using defaults for missing or unreadable files: ' + result.missing.join(', ') + '.');
        }
        const feedback = notes.length ? notes.join(' ') : 'Appearance imported.';
        importMessages.set(settings.layout, feedback);
        selected.theme = result.theme;
        setDirty(true);
        renderProfile();
        message(status, 'You have unsaved changes.');
    } catch (error) {
        message(themeStatus, error.message, true);
    } finally {
        editor.disabled = false;
    }
});

resetButton.addEventListener('click', () => {
    profile().theme = null;
    importMessages.delete(settings.layout);
    setDirty(true);
    renderProfile();
    message(status, 'You have unsaved changes.');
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
        const response = await fetch(settingsURL, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body
        });
        if (!response.ok) {
            throw new Error('Could not save settings (HTTP ' + response.status + ').');
        }
        settings = await response.json();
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
