import type {Seconds} from "../types.ts";
import {keyframesOf, keyframesWithEffectEasingOf, type NativeKeyframe, NativeKeyframesBuilder} from "./keyframes.ts";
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

const nativeEffectDefaults = {iterations: 1, direction: 'normal', easing: {type: 'linear'}} satisfies Partial<NativeEffect>;

/** Collects a native effect's properties, then builds it. Its iterations, direction and easing default to one, normal and linear. */
class NativeEffectBuilder {
    private constructor(private readonly effect: NativeEffect) {}

    /**
     * A builder of the effect that plays `count` of the entry's iterations, starting with iteration `from`: from where the first starts showing to where the last stops,
     * each holding its end value until the next one starts showing, except the entry's last, which has none after it.
     * A negative `from` counts back from the entry's last iteration: -1 is its last, and -2 the one before it. `from` defaults to the first iteration, and `count` to one.
     * One whole iteration of an item with nothing held after it keeps its easing on the effect where WAAPI takes it as it is.
     * The effect holds before it when it starts with the entry's first iteration and the entry does, and after it when the entry does.
     * Throws for a `count` that isn't a positive whole number, and for iterations the entry doesn't have.
     */
    static of(entry: ResolvedTrackEntry, from = 0, count = 1): NativeEffectBuilder {
        if (!Number.isInteger(count) || count < 1)
            throw new Error(`A native effect builder plays a positive whole number of an entry's iterations, but was asked for ${count}. Ask for a whole number of them, 1 or more.`);

        const first = iterationIndexOf(entry, from);
        const last = first + count - 1;
        return new NativeEffectBuilder({
            ...nativeEffectDefaults,
            ...timingAndKeyframesOf(entry, first, last),
            fill: fillOf(first === 0 && entry.holdsBefore, entry.holdsAfter),
            name: entry.name
        });
    }

    iterations(iterations: number): this {
        this.effect.iterations = iterations;
        return this;
    }

    direction(direction: PlaybackDirection): this {
        this.effect.direction = direction;
        return this;
    }

    build(): NativeEffect {
        return {...this.effect};
    }
}

/**
 * The effects WAAPI plays a resolved track entry as. WAAPI's iterations repeat the same keyframes back to back and can only flip their time,
 * so they repeat the entry's iteration as it is only when what it shows takes the whole of it, it has no repeat delay, and it doesn't oscillate in values.
 * Otherwise each WAAPI iteration also lays out what they can't: the hold until the next iteration, and, in an oscillation, the flipped iteration
 * after it with its own hold. Repeating that up to the entry's end would hold past it, so the last iteration, or the last pair, is an effect of its own.
 * The first effect holds before it when the entry does, and every effect holds after it when the entry does.
 */
export function nativeEffectsOf(entry: ResolvedTrackEntry): NativeEffect[] {
    const {start, iterationDuration, repeatCount, repeatDelay, oscillate, ends} = entry;
    const iterationCount = repeatCount + 1;
    // original
    const original = NativeEffectBuilder.of(entry);
    if (repeatCount === 0)
        return [original.build()];

    // original × iterationCount, alternating when it oscillates in time
    const showsWholeIteration = entry.showsFrom(0) === start && entry.showsUntil(0) === start + iterationDuration;
    if (oscillate !== 'values' && repeatDelay === 0 && showsWholeIteration)
        return [original.iterations(iterationCount).direction(oscillate === 'time' ? 'alternate' : 'normal').build()];

    // [original+hold] × repeatCount, then the last iteration on its own; [original+hold] × ∞ when repeating forever
    if (!oscillate) {
        const repeating = original.iterations(repeatCount).build();
        return ends ? [repeating, NativeEffectBuilder.of(entry, -1).build()] : [repeating];
    }

    const repeatingPair = NativeEffectBuilder.of(entry, 0, 2);
    // [original+hold, flipped+hold] × ∞
    if (!ends)
        return [repeatingPair.iterations(Infinity).build()];

    // [original+hold, flipped+hold] × repeatCount/2, then the last iteration on its own
    if (iterationCount % 2 === 1)
        return [repeatingPair.iterations(repeatCount / 2).build(), NativeEffectBuilder.of(entry, -1).build()];

    // [original+hold, flipped] on its own
    if (iterationCount === 2)
        return [repeatingPair.build()];

    // [original+hold, flipped+hold] × (repeatCount−1)/2, then [original+hold, flipped] on its own
    return [repeatingPair.iterations((repeatCount - 1) / 2).build(), NativeEffectBuilder.of(entry, -2, 2).build()];
}

/** The index of the entry's iteration `index` stands for, counting back from the last when it's negative. Throws for a negative index when the entry repeats forever, and for one counted back past the first. */
function iterationIndexOf(entry: ResolvedTrackEntry, index: number): number {
    if (index >= 0) return index;

    if (!entry.ends)
        throw new Error(`A native effect builder counts negative iterations back from the entry's last, but this entry repeats forever, so it has no last iteration to count iteration ${index} back from. Ask for iterations from its first on.`);

    const iterationCount = entry.repeatCount + 1;
    if (index < -iterationCount)
        throw new Error(`A native effect builder counts negative iterations back from the entry's last, but this entry has ${iterationCount}, so iteration ${index} counts back past its first. Ask for iterations from -${iterationCount} on.`);
    return iterationCount + index;
}

/**
 * The delay, duration and keyframes of an effect that plays the entry's iterations from `first` to `last`, and its easing when it goes on the effect:
 * from where the first starts showing to where the last stops, its end value held until the next one starts showing, when there is one.
 */
function timingAndKeyframesOf(
    entry: ResolvedTrackEntry,
    first: number,
    last: number
): Pick<NativeEffect, 'delay' | 'duration' | 'keyframes'> & Partial<Pick<NativeEffect, 'easing'>> {
    const shownUntil = entry.showsUntil(last);
    const heldUntil = last === entry.repeatCount ? shownUntil : entry.showsFrom(last + 1);
    const holdsAfterLast = heldUntil > shownUntil;
    if (entry instanceof ResolvedTrackItem && entry.iterationDuration > 0 && first === last && !holdsAfterLast) {
        const {start, scale, easing} = entry.iteration(first);
        const withEffectEasing = keyframesWithEffectEasingOf(scale, easing);
        if (withEffectEasing) return {delay: start, duration: entry.iterationDuration, ...withEffectEasing};
    }

    return new NativeKeyframesBuilder().add(keyframesOf(entry, entry.showsFrom(first), shownUntil)).holdUntil(heldUntil).build();
}

/** Backwards when it holds before, forwards when it holds after. */
function fillOf(holdsBefore: boolean, holdsAfter: boolean): FillMode {
    return holdsBefore && holdsAfter ? "both"
        : holdsBefore ? "backwards"
            : holdsAfter ? "forwards"
                : "none";
}
