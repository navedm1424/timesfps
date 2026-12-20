import type {Seconds} from "../types.ts";
import {clamp} from "../utils/math.ts";
import type {NativeEasing} from "./native-easing.ts";

/** `easing` leads to the next keyframe; without one, it's linear. The offset is WAAPI's: a fraction of the time its keyframes take, as their effect's easing plays it, and the value is CSS text. */
export interface NativeKeyframe {
    offset: number;
    value: string;
    easing?: NativeEasing;
}

/** Keyframes over a time that lasts `duration`. */
export interface EffectKeyframes {
    keyframes: readonly NativeKeyframe[];
    duration: Seconds;
}

/** A keyframe at a time from where the keyframes it's among start, before it's an offset of them. */
interface TimedKeyframe {
    time: Seconds;
    value: string;
    easing?: NativeEasing;
}

/**
 * The keyframes one after another, each number between them a hold of the value before it for that long, in seconds.
 * Where one's last keyframe and the next one's first meet with the same value, they're one keyframe, with the next one's easing.
 * Throws without keyframes, for a hold before any, and for a negative hold.
 */
export function merge(...keyframesAndHolds: readonly (EffectKeyframes | Seconds)[]): EffectKeyframes {
    const timedKeyframes: TimedKeyframe[] = [];
    let elapsed = 0;
    for (const keyframesOrHold of keyframesAndHolds) {
        if (typeof keyframesOrHold === 'number') {
            if (keyframesOrHold < 0)
                throw new Error(`Merging keyframes holds the value before a hold for as long as it lasts, but a hold lasted ${keyframesOrHold}s. Give holds that last 0s or longer.`);
            elapsed += keyframesOrHold;
            if (keyframesOrHold > 0) holdLastUntil(timedKeyframes, elapsed);
            continue;
        }

        const {keyframes, duration} = keyframesOrHold;
        const [first, ...rest] = keyframes.map(({offset, ...keyframe}): TimedKeyframe => ({time: elapsed + offset * duration, ...keyframe}));
        if (first) addJoined(timedKeyframes, first, keyframe => keyframe.time);
        timedKeyframes.push(...rest);
        elapsed += duration;
    }
    return {keyframes: offsetKeyframesOf(timedKeyframes, elapsed), duration: elapsed};
}

/** Adds `keyframe` after the keyframes, or, when it's where the last one is, `placeOf` says, with its value, passes its easing on to that one in its place. */
export function addJoined<Keyframe extends { value: string; easing?: NativeEasing }>(keyframes: Keyframe[], keyframe: Keyframe, placeOf: (keyframe: Keyframe) => number): void {
    const last = keyframes.at(-1);
    if (last && placeOf(last) === placeOf(keyframe) && last.value === keyframe.value) {
        if (keyframe.easing) last.easing = keyframe.easing;
    } else
        keyframes.push({...keyframe});
}

/** Holds the last of the keyframes until `time`. Throws without keyframes. */
function holdLastUntil(timedKeyframes: TimedKeyframe[], time: Seconds): void {
    const last = timedKeyframes.at(-1);
    if (!last)
        throw new Error("Merging keyframes holds the value before a hold, but a hold came before any keyframes. Start with keyframes.");
    timedKeyframes.push({time, value: last.value});
}

/** The keyframes at their offsets of `duration`. Throws without keyframes. */
function offsetKeyframesOf(timedKeyframes: readonly TimedKeyframe[], duration: Seconds): NativeKeyframe[] {
    const first = timedKeyframes[0];
    const last = timedKeyframes.at(-1);
    if (!first || !last)
        throw new Error("Merging keyframes gives the keyframes it's given, but none were given. Give it keyframes.");
    if (duration === 0) return [{offset: 0, value: first.value}, {offset: 1, value: last.value}];

    // Rounding may leave offsets a hair outside 0–1 or out of order, which WAAPI rejects.
    let previousOffset = 0;
    return timedKeyframes.map(({time, ...keyframe}): NativeKeyframe => {
        previousOffset = clamp(time / duration, previousOffset, 1);
        return {offset: previousOffset, ...keyframe};
    });
}
