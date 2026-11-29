import { defaultTheme } from './keys.js';

const defaults = defaultTheme([]);
const maxReleasedBars = 256;
const minBarHeight = 4;

function rgba(color) {
    if (!/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color)) {
        return;
    }
    const hex = color.length <= 5 ? color.replace(/[\da-f]/gi, '$&$&') : color;
    return hex.length === 7 ? `${hex}ff` : hex;
}

export function trailStyle(theme) {
    const trails = theme?.trails;
    const keyWidth = theme?.width ?? defaults.width;
    return {
        enabled: trails?.enabled ?? true,
        color:
            rgba(trails?.color) ??
            rgba(theme?.pressedColor) ??
            defaults.pressedColor,
        width: trails?.width ?? Math.min(160, Math.max(1, keyWidth)),
        speed: trails?.speed ?? 240,
        height: trails?.height ?? 80,
        opacity: trails?.opacity ?? 0.85
    };
}

export function createTrails(host) {
    let style;
    let lanes = [];
    let lastSequence = 0;
    const released = new Set();

    function remove(bar) {
        bar.animation.cancel();
        bar.element.remove();
        released.delete(bar);
    }

    function clearBars() {
        for (const bar of released) remove(bar);
        for (const lane of lanes) {
            if (lane.held) remove(lane.held);
            lane.held = undefined;
        }
    }

    function configure(theme, columns) {
        clearBars();
        for (const lane of lanes) lane.element.remove();
        lanes = [];
        style = trailStyle(theme);
        host.classList.toggle('mania-keys-with-trails', style.enabled);
        if (!style.enabled) return;

        host.style.setProperty('--mania-trail-height', `${style.height}px`);
        host.style.setProperty('--mania-trail-width', `${style.width}px`);
        host.style.setProperty('--mania-trail-color', style.color);
        host.style.setProperty('--mania-trail-opacity', style.opacity);
        lanes = columns.map(({ element: key }) => {
            const element = document.createElement('div');
            element.className = 'mania-trail-lane';
            element.setAttribute('aria-hidden', 'true');
            key.append(element);
            return { element, held: undefined };
        });
    }

    function press(lane, at, now) {
        if (lane.held) return;

        const element = document.createElement('div');
        element.className = 'mania-trail-bar';
        lane.element.append(element);
        const minimum = Math.min(minBarHeight, style.height);
        const animation = element.animate(
            { transform: [`scaleY(${minimum / style.height})`, 'scaleY(1)'] },
            {
                duration: ((style.height - minimum) * 1000) / style.speed,
                fill: 'both'
            }
        );
        animation.currentTime = Math.max(0, now - at);
        lane.held = { element, animation, at };
    }

    function release(lane, at, now) {
        const bar = lane.held;
        if (!bar) return;

        lane.held = undefined;
        const duration = (style.height * 1000) / style.speed;
        const age = Math.max(0, now - at);
        if (age >= duration) {
            remove(bar);
            return;
        }

        bar.animation.cancel();
        const height = minBarHeight + ((at - bar.at) * style.speed) / 1000;
        bar.element.style.height = `${Math.min(
            style.height,
            Math.max(minBarHeight, height)
        )}px`;
        bar.animation = bar.element.animate(
            { transform: ['translateY(0)', `translateY(-${style.height}px)`] },
            { duration, fill: 'both' }
        );
        bar.animation.currentTime = age;
        bar.animation.onfinish = () => remove(bar);
        // ponytail: cap visible history during bursts; the oldest release expires first.
        if (released.size === maxReleasedBars)
            remove(released.values().next().value);
        released.add(bar);
    }

    function update(events, now, keys) {
        if (!lanes.length || !Number.isFinite(now)) return;

        for (const { key, pressed, seq, at } of events) {
            if (seq <= lastSequence || !lanes[key] || !Number.isFinite(at))
                continue;
            lastSequence = seq;
            if (pressed) press(lanes[key], at, now);
            else release(lanes[key], at, now);
        }
        // Snapshots recover the current hold after connection or dropped transitions.
        for (const [key, lane] of lanes.entries()) {
            if (keys[key]?.pressed) press(lane, now, now);
            else release(lane, now, now);
        }
    }

    function clear() {
        clearBars();
        lastSequence = 0;
    }

    return { configure, update, clear };
}
