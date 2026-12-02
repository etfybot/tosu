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
    let speed;
    let minimum;
    let travelTime;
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
        speed = style.speed / 1000;
        minimum = Math.min(minBarHeight, style.height);
        travelTime = style.height / speed;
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

    function press(lane, at, now, frameTime) {
        if (lane.held) return;

        const element = document.createElement('div');
        element.className = 'mania-trail-bar';
        lane.element.append(element);
        const startTime = frameTime - Math.max(0, now - at);
        const animation = element.animate(
            { transform: [`scaleY(${minimum / style.height})`, 'scaleY(1)'] },
            {
                duration: (style.height - minimum) / speed,
                fill: 'both'
            }
        );
        animation.startTime = startTime;
        lane.held = { element, animation, at, startTime };
    }

    function release(lane, at, frameTime) {
        const bar = lane.held;
        if (!bar) return;

        lane.held = undefined;
        const holdTime = Math.max(0, at - bar.at);
        // Keep the press clock so a later snapshot cannot shift the head on release.
        const releaseTime = bar.startTime + holdTime;
        if (frameTime - releaseTime >= travelTime) {
            remove(bar);
            return;
        }

        bar.animation.cancel();
        const scale = Math.min(style.height, minimum + holdTime * speed) / style.height;
        bar.animation = bar.element.animate(
            {
                transform: [
                    `translateY(0) scaleY(${scale})`,
                    `translateY(-${style.height}px) scaleY(${scale})`
                ]
            },
            { duration: travelTime, fill: 'both' }
        );
        bar.animation.startTime = releaseTime;
        bar.animation.onfinish = () => remove(bar);
        // ponytail: cap visible history during bursts; the oldest release expires first.
        if (released.size === maxReleasedBars)
            remove(released.values().next().value);
        released.add(bar);
    }

    function update(events, now, keys) {
        if (!lanes.length || !Number.isFinite(now)) return;

        const frameTime = document.timeline.currentTime;
        for (const { key, pressed, seq, at } of events) {
            if (seq <= lastSequence || !lanes[key] || !Number.isFinite(at))
                continue;
            lastSequence = seq;
            if (pressed) press(lanes[key], at, now, frameTime);
            else release(lanes[key], at, frameTime);
        }
        // Snapshots recover the current hold after connection or dropped transitions.
        for (const [key, lane] of lanes.entries()) {
            if (keys[key]?.pressed) press(lane, now, now, frameTime);
            else release(lane, now, frameTime);
        }
    }

    function clear() {
        clearBars();
        lastSequence = 0;
    }

    return { configure, update, clear };
}
