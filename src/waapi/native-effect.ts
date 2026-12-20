import type {Easing} from "../easing.ts";
import type {Seconds} from "../types.ts";
import type {NativeKeyframe} from "./keyframes.ts";
import type {NativeEasing} from "./native-easing.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";

/** One WAAPI effect on one property. */
export interface NativeEffect {
    /** After the outermost definition starts. */
    delay: Seconds;
    duration: Seconds;
    iterations: number;
    direction: PlaybackDirection;
    fill: FillMode;
    easing: NativeEasing;
    keyframes: readonly NativeKeyframe[];
    /** Its track entry's, which an animation on its own doesn't have. */
    name: string | undefined;
}

/** The keyframes of an iteration through the scale by the easing, from point `windowStart` to `windowEnd` of it, at offsets of that window. */
export type KeyframesGenerator = (scale: NativeEffectScale, easing: Easing, windowStart: number, windowEnd: number) => readonly NativeKeyframe[];
