import type {Seconds} from "../types.ts";
import {keyframesOf, keyframesWithEffectEasingOf, NativeKeyframesBuilder, type NativeKeyframe} from "./keyframes.ts";
import type {NativeEasing} from "./native-easing.ts";
import {type ResolvedTrackEntry, ResolvedTrackItem} from "./resolved-track-entries.ts";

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

/**
 * The effects WAAPI plays a resolved track entry as. WAAPI's iterations repeat the same keyframes back to back and can only flip their time,
 * so they repeat the entry's iteration as it is only when what it shows takes the whole of it, it has no repeat delay, and it doesn't oscillate in values.
 * Otherwise each WAAPI iteration also lays out what they can't: the hold until the next iteration, and, in an oscillation, the flipped iteration
 * after it with its own hold. Repeating that up to the entry's end would hold past it, so the last iteration, or the last pair, is an effect of its own.
 * The first effect holds before it when the entry does, and every effect holds after it when the entry does.
 */
export function nativeEffectsOf(entry: ResolvedTrackEntry): NativeEffect[] {
    const {start, iterationDuration, repeatCount, repeatDelay, oscillate, holdsBefore, holdsAfter, name, ends} = entry;
    const iterationCount = repeatCount + 1;
    const effect = (
        first: number,
        last: number,
        {iterations = 1, direction = 'normal', holdsUntilNext = false}: { iterations?: number; direction?: PlaybackDirection; holdsUntilNext?: boolean } = {}
    ): NativeEffect => {
        const fill = fillOf(first === 0 && holdsBefore, holdsAfter);
        return {iterations, direction, fill, name, ...timingAndKeyframesOf(entry, first, last, {holdsUntilNext})};
    };

    // iteration
    if (repeatCount === 0)
        return [effect(0, 0)];

    // iteration × iterationCount, alternating when it oscillates in time
    const showsWholeIteration = entry.showsFrom(0) === start && entry.showsUntil(0) === start + iterationDuration;
    if (oscillate !== 'values' && repeatDelay === 0 && showsWholeIteration)
        return [effect(0, 0, {iterations: iterationCount, direction: oscillate === 'time' ? 'alternate' : 'normal'})];

    // [iteration+hold] × repeatCount, then the last iteration on its own; [iteration+hold] × ∞ when repeating forever
    if (!oscillate) {
        const repeating = effect(0, 0, {iterations: repeatCount, holdsUntilNext: true});
        return ends ? [repeating, effect(repeatCount, repeatCount)] : [repeating];
    }

    const repeatingPairs = (iterations: number) => effect(0, 1, {iterations, holdsUntilNext: true});

    // [iteration+hold, flipped+hold] × ∞
    if (!ends)
        return [repeatingPairs(Infinity)];

    // [iteration+hold, flipped+hold] × repeatCount/2, then the last iteration on its own
    if (iterationCount % 2 === 1)
        return [repeatingPairs(repeatCount / 2), effect(repeatCount, repeatCount)];

    // [iteration+hold, flipped] on its own
    if (iterationCount === 2)
        return [effect(0, 1)];

    // [iteration+hold, flipped+hold] × (repeatCount−1)/2, then [iteration+hold, flipped] on its own
    return [repeatingPairs((repeatCount - 1) / 2), effect(repeatCount - 1, repeatCount)];
}

/**
 * The delay, duration, easing and keyframes of an effect that plays the entry's iterations from `first` to `last`: from where the first starts showing
 * to where the last stops, or, with `holdsUntilNext`, to where the one after it starts showing, its end value held until then.
 * One whole iteration of an item keeps its easing on the effect where WAAPI takes it as it is.
 */
function timingAndKeyframesOf(
    entry: ResolvedTrackEntry,
    first: number,
    last: number,
    {holdsUntilNext}: { holdsUntilNext: boolean }
): Pick<NativeEffect, 'delay' | 'duration' | 'easing' | 'keyframes'> {
    if (entry instanceof ResolvedTrackItem && entry.iterationDuration > 0 && first === last && !holdsUntilNext) {
        const {start, scale, easing} = entry.iteration(first);
        const withEffectEasing = keyframesWithEffectEasingOf(scale, easing);
        if (withEffectEasing) return {delay: start, duration: entry.iterationDuration, ...withEffectEasing};
    }

    const builder = new NativeKeyframesBuilder().add(keyframesOf(entry, entry.showsFrom(first), entry.showsUntil(last)));
    if (holdsUntilNext) builder.holdUntil(entry.showsFrom(last + 1));
    return {easing: {type: 'linear'}, ...builder.build()};
}

/** Backwards when it holds before, forwards when it holds after. */
function fillOf(holdsBefore: boolean, holdsAfter: boolean): FillMode {
    if (holdsBefore) return holdsAfter ? 'both' : 'backwards';
    return holdsAfter ? 'forwards' : 'none';
}
