import { OsuMods } from '@/utils/osuMods.types';

import type { OsuInstance } from './osuInstance';

export function resolveManiaLayout(
    game: OsuInstance,
    mode: 'auto' | 4 | 7,
    play?: ReturnType<OsuInstance['memory']['maniaPlayContext']>
): 4 | 7 | undefined {
    if (mode !== 'auto') return mode;

    const map = game.get('beatmapPP')?.maniaLayoutMap;
    if (!map || (map.columns !== 4 && map.columns !== 7)) return undefined;

    const activePlay =
        play === undefined ? game.memory.maniaPlayContext() : play;
    if (!activePlay) return undefined;

    const { mods } = activePlay;
    const keyMods = mods & OsuMods.keyMod;
    // The legacy stable bit named Key10 in tosu activates a second playfield.
    if (mods < 0 || mods & OsuMods.Key10 || keyMods & (keyMods - 1)) {
        return undefined;
    }

    // Gameplay metadata may infer ScoreV2 from multiplayer's scoring rule.
    if (((map.mods ^ mods) & ~OsuMods.ScoreV2) !== 0) return undefined;
    if (game.memory.maniaBeatmapChecksum() !== map.checksum) return undefined;

    return map.columns;
}
