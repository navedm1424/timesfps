import type {Easing} from "../easing.ts";
import type {Seconds} from "../types.ts";
import {
    flippedForIteration,
    iterationFlipOf,
    iterationIndexAt,
    iterationStartOf,
    showsFrom,
    showsUntil
} from "./entry-iterations.ts";
import {composedFlip, type Flip} from "./flips.ts";
import {groupPartsOf} from "./group-layout.ts";
import {type EffectKeyframes, keyframesWithEffectEasingOf, merge, type NativeKeyframe} from "./keyframes.ts";
import type {NativeEasing} from "./native-easing.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";
import {type ResolvedTrackEntry, type ResolvedTrackGroup, ResolvedTrackItem} from "./resolved-track-entries.ts";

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

/** The keyframes of an iteration through the scale by the easing, from offset `windowStart` to `windowEnd` of it, at offsets of that window. */
export type KeyframesGenerator = (scale: NativeEffectScale, easing: Easing, windowStart: number, windowEnd: number) => readonly NativeKeyframe[];

/**
 * Makes the effects WAAPI plays a resolved track entry as, each iteration's keyframes from `generateKeyframes`, but for one whole iteration of an item
 * whose easing goes on the effect.
 */
export class NativeEffectFactory {
    constructor(private readonly generateKeyframes: KeyframesGenerator) {}

    /**
     * The effects WAAPI plays the entry as. WAAPI's iterations repeat the same keyframes back to back and can only flip their time,
     * so they repeat the entry's iteration as it is only when what it shows takes the whole of it, it has no repeat delay, and it doesn't oscillate in values.
     * Otherwise each WAAPI iteration also lays out what they can't: the hold until the next iteration, and, in an oscillation, the flipped iteration
     * after it with its own hold. Repeating that up to the entry's end would hold past it, so the last iteration, or the last pair, is an effect of its own.
     * The first effect holds before it when the entry does, and every effect holds after it when the entry does.
     */
    create(entry: ResolvedTrackEntry): NativeEffect[] {
        const {repeatCount, repeatDelay, oscillate, ends} = entry;
        const iterationCount = repeatCount + 1;
        // iteration
        if (repeatCount === 0)
            return [this.builderOf(entry).build()];

        // iteration × iterationCount, alternating when it oscillates in time
        const showsWholeIteration = entry.startGap === 0 && entry.endGap === 0;
        if (oscillate !== 'values' && repeatDelay === 0 && showsWholeIteration)
            return [this.builderOf(entry).iterations(iterationCount).direction(oscillate === 'time' ? 'alternate' : 'normal').build()];

        // [iteration+hold] × repeatCount, then the last iteration on its own; [iteration+hold] × ∞ when repeating forever
        if (!oscillate) {
            const repeating = this.builderOf(entry).iterations(repeatCount).build();
            return ends ? [repeating, this.builderOf(entry, -1).build()] : [repeating];
        }

        const repeatingPair = this.builderOf(entry, 0, 2);
        // [iteration+hold, flipped+hold] × ∞
        if (!ends)
            return [repeatingPair.iterations(Infinity).build()];

        // [iteration+hold, flipped+hold] × repeatCount/2, then the last iteration on its own
        if (iterationCount % 2 === 1)
            return [repeatingPair.iterations(repeatCount / 2).build(), this.builderOf(entry, -1).build()];

        // [iteration+hold, flipped] on its own
        if (iterationCount === 2)
            return [repeatingPair.build()];

        // [iteration+hold, flipped+hold] × (repeatCount−1)/2, then [iteration+hold, flipped] on its own
        return [repeatingPair.iterations((repeatCount - 1) / 2).build(), this.builderOf(entry, -2, 2).build()];
    }

    /**
     * A builder of the effect that plays `count` of the entry's iterations, starting with iteration `from`: from where the first starts showing to where the last stops,
     * each holding its end value until the next one starts showing, except the entry's last, which has none after it.
     * A negative `from` counts back from the entry's last iteration: -1 is its last, and -2 the one before it. `from` defaults to the first iteration, and `count` to one.
     * The effect holds before it when it starts with the entry's first iteration and the entry does, and after it when the entry does.
     * Throws for a `count` that isn't a positive whole number, and for iterations the entry doesn't have.
     */
    private builderOf(entry: ResolvedTrackEntry, from = 0, count = 1): NativeEffectBuilder {
        if (!Number.isInteger(count) || count < 1)
            throw new Error(`A native effect plays a positive whole number of an entry's iterations, but was asked for ${count}. Ask for a whole number of them, 1 or more.`);

        const first = iterationIndexOf(entry, from);
        const last = first + count - 1;
        return this.iterationsBuilderOf(entry, first, last)
            .fill(fillOf(first === 0 && entry.holdsBefore, entry.holdsAfter))
            .name(entry.name);
    }

    /**
     * A builder of the effect with the timing and keyframes of the entry's iterations from `first` to `last`: from where the first starts showing
     * to where the last stops, its end value held until the next one starts showing, when there is one.
     * One whole iteration of an item with nothing held after it keeps its easing on the effect where WAAPI takes it as it is.
     */
    private iterationsBuilderOf(entry: ResolvedTrackEntry, first: number, last: number): NativeEffectBuilder {
        const shownFrom = showsFrom(entry, first, undefined);
        const shownUntil = showsUntil(entry, last, undefined);
        const heldUntil = last === entry.repeatCount ? shownUntil : showsFrom(entry, last + 1, undefined);
        if (first === last && heldUntil <= shownUntil) {
            const builderWithEffectEasing = builderWithEffectEasingOf(entry, first);
            if (builderWithEffectEasing) return builderWithEffectEasing;
        }

        const pieces = piecesOf(entry, undefined, shownFrom, shownUntil, 0);
        return NativeEffectBuilder.of(this.keyframesOf(pieces, shownFrom, heldUntil)).delay(shownFrom);
    }

    /** The pieces' keyframes, one after another until `end`, the first starting at `start`; each gap between them or after them holds the value before it. */
    private keyframesOf(pieces: readonly Piece[], start: Seconds, end: Seconds): EffectKeyframes {
        const keyframesAndHolds: (EffectKeyframes | Seconds)[] = [];
        let previousEnd = start;
        for (const piece of pieces) {
            keyframesAndHolds.push(gapBetween(previousEnd, piece.start), this.pieceKeyframesOf(piece));
            previousEnd = piece.start + piece.duration;
        }
        return merge(...keyframesAndHolds, gapBetween(previousEnd, end));
    }

    /** A hold's value at its start and end; a clip without duration's jump from where its window starts to where it ends; and any other clip's window's keyframes. */
    private pieceKeyframesOf(piece: Piece): EffectKeyframes {
        const {duration} = piece;
        if ('value' in piece) return {keyframes: [{offset: 0, value: piece.value}, {offset: 1, value: piece.value}], duration};

        const {scale, easing, windowStart, windowEnd} = piece;
        if (duration === 0) return {keyframes: [{offset: 0, value: scale.valueAt(easing.startProgress)}, {offset: 1, value: scale.valueAt(easing.endProgress)}], duration};
        return {keyframes: this.generateKeyframes(scale, easing, windowStart, windowEnd), duration};
    }
}

const nativeEffectDefaults = {delay: 0, iterations: 1, direction: 'normal', fill: 'none', easing: {type: 'linear'}, name: undefined} satisfies Partial<NativeEffect>;

/** Collects a native effect's properties, then builds it. Its delay, iterations, direction, fill, easing and name default to 0, one, normal, none, linear and none. */
class NativeEffectBuilder {
    private constructor(private readonly effect: NativeEffect) {}

    /** A builder of the effect that plays `keyframes` over their duration. */
    static of({keyframes, duration}: EffectKeyframes): NativeEffectBuilder {
        return new NativeEffectBuilder({...nativeEffectDefaults, keyframes, duration});
    }

    delay(delay: Seconds): this {
        this.effect.delay = delay;
        return this;
    }

    iterations(iterations: number): this {
        this.effect.iterations = iterations;
        return this;
    }

    direction(direction: PlaybackDirection): this {
        this.effect.direction = direction;
        return this;
    }

    fill(fill: FillMode): this {
        this.effect.fill = fill;
        return this;
    }

    easing(easing: NativeEasing): this {
        this.effect.easing = easing;
        return this;
    }

    name(name: string | undefined): this {
        this.effect.name = name;
        return this;
    }

    build(): NativeEffect {
        return {...this.effect};
    }
}

/** What of an item's iteration shows from `start`, for `duration`: the iteration's window from offset `windowStart` to `windowEnd`, through its scale by its easing as it plays. */
interface Clip {
    start: Seconds;
    duration: Seconds;
    scale: NativeEffectScale;
    easing: Easing;
    windowStart: number;
    windowEnd: number;
}

/** A value held from `start`, for `duration`. */
interface Hold {
    start: Seconds;
    duration: Seconds;
    value: string;
}

/** What an effect shows over a stretch of it, in seconds after the outermost definition starts. */
type Piece = Clip | Hold;

/** How far from an iteration's start or end an offset worked out from a time may land and still count as there. */
const iterationEndTolerance = 1e-9;

/** How far apart two pieces may be and still meet: a piece's end, its start plus its duration, may land a hair off where the next one starts. */
const meetingTolerance = 1e-9;

/** The index of the entry's iteration `index` stands for, counting back from the last when it's negative. Throws for a negative index when the entry repeats forever, and for one counted back past the first. */
function iterationIndexOf(entry: ResolvedTrackEntry, index: number): number {
    if (index >= 0) return index;

    if (!entry.ends)
        throw new Error(`A native effect counts negative iterations back from the entry's last, but this entry repeats forever, so it has no last iteration to count iteration ${index} back from. Ask for iterations from its first on.`);

    const iterationCount = entry.repeatCount + 1;
    if (index < -iterationCount)
        throw new Error(`A native effect counts negative iterations back from the entry's last, but this entry has ${iterationCount}, so iteration ${index} counts back past its first. Ask for iterations from -${iterationCount} on.`);
    return iterationCount + index;
}

/** A builder of the effect of the item's iteration at `index` with its easing on the effect, when WAAPI takes it as it is; undefined otherwise, and for a group. */
function builderWithEffectEasingOf(entry: ResolvedTrackEntry, index: number): NativeEffectBuilder | undefined {
    if (!(entry instanceof ResolvedTrackItem) || entry.iterationDuration === 0) return undefined;

    const {scale, easing} = flippedForIteration(entry, index, undefined);
    const withEffectEasing = keyframesWithEffectEasingOf(scale, easing);
    if (!withEffectEasing) return undefined;
    return NativeEffectBuilder.of({keyframes: withEffectEasing.keyframes, duration: entry.iterationDuration})
        .easing(withEffectEasing.easing)
        .delay(iterationStartOf(entry, index));
}

/**
 * What the entry shows from `start` to `end`, at its own times plus `shift`, flipped by `runFlip` as a whole, in time order: clips of its items' iterations,
 * and, where it shows nothing yet, a hold of what it shows first. A gap between two pieces holds the value before it.
 */
function piecesOf(entry: ResolvedTrackEntry, runFlip: Flip | undefined, start: Seconds, end: Seconds, shift: Seconds): Piece[] {
    const shown = entry instanceof ResolvedTrackItem ? itemClipsOf(entry, runFlip, start, end, shift) : groupPiecesOf(entry, runFlip, start, end, shift);
    const shownFrom = shown[0]?.start ?? end;
    if (shown.length && shownFrom <= start) return shown;
    return [{start, duration: shownFrom - start, value: entry.clampedValueAt(start - shift)}, ...shown];
}

/**
 * What of each of the item's iterations runs from `start` to `end`, at its own times plus `shift`, flipped by `runFlip` as a whole.
 * A window's offset at the iteration's own ends is exactly 0 or 1. An item without duration jumps from its start value to its end value
 * when that's within the range, ends included, so a jump that ends what an effect shows is in it.
 */
function itemClipsOf(item: ResolvedTrackItem, runFlip: Flip | undefined, start: Seconds, end: Seconds, shift: Seconds): Clip[] {
    const {iterationDuration} = item;
    if (iterationDuration === 0) {
        const time = item.start + shift;
        const {scale, easing} = flippedForIteration(item, 0, runFlip);
        return overlaps(time, time, start, end) ? [{start: time, duration: 0, scale, easing, windowStart: 0, windowEnd: 1}] : [];
    }

    return iterationIndicesAround(item, start - shift, end - shift).flatMap((index): Clip[] => {
        const iterationStart = iterationStartOf(item, index) + shift;
        const clipStart = Math.max(start, iterationStart);
        const clipEnd = Math.min(end, iterationStart + iterationDuration);
        if (clipEnd <= clipStart) return [];

        const {scale, easing} = flippedForIteration(item, index, runFlip);
        const offsetOf = (time: Seconds) => snappedToEnds((time - iterationStart) / iterationDuration);
        return [{start: clipStart, duration: clipEnd - clipStart, scale, easing, windowStart: offsetOf(clipStart), windowEnd: offsetOf(clipEnd)}];
    });
}

/**
 * What of each part of each of the group's iterations shows from `start` to `end`, at its own times plus `shift`, flipped by `runFlip` as a whole,
 * through the part's entry's pieces. A part without duration shows anywhere within the range, ends included.
 */
function groupPiecesOf(group: ResolvedTrackGroup, runFlip: Flip | undefined, start: Seconds, end: Seconds, shift: Seconds): Piece[] {
    return iterationIndicesAround(group, start - shift, end - shift).flatMap(index => {
        const iterationGroup = flippedForIteration(group, index, runFlip);
        const iterationRunFlip = composedFlip(runFlip, iterationFlipOf(group, index, runFlip));
        const iterationShift = shift + iterationStartOf(group, index) - group.start;
        return groupPartsOf(iterationGroup.entries, iterationRunFlip).flatMap(part => {
            const partStart = part.start + iterationShift;
            const partEnd = part.end + iterationShift;
            if (!overlaps(partStart, partEnd, start, end)) return [];
            return piecesOf(part.entry, iterationRunFlip, Math.max(partStart, start), Math.min(partEnd, end), iterationShift);
        });
    });
}

/** The indices of the entry's iterations that may run from `start` to `end`: the ones there, and one either side, since rounding may land a time in the next. */
function iterationIndicesAround(entry: ResolvedTrackEntry, start: Seconds, end: Seconds): number[] {
    const first = Math.max(0, iterationIndexAt(entry, start) - 1);
    const last = Math.min(entry.repeatCount, iterationIndexAt(entry, end) + 1);
    return Array.from({length: last - first + 1}, (_, index) => first + index);
}

/**
 * Whether something from `partStart` to `partEnd` shows from `start` to `end`. Something without duration does anywhere within them, ends included,
 * so a jump that ends what an effect shows is in it.
 */
function overlaps(partStart: Seconds, partEnd: Seconds, start: Seconds, end: Seconds): boolean {
    if (partStart === partEnd) return start <= partStart && partStart <= end;
    return Math.max(partStart, start) < Math.min(partEnd, end);
}

/** The offset, exactly 0 or 1 when it's that close to either. */
function snappedToEnds(offset: number): number {
    if (Math.abs(offset) <= iterationEndTolerance) return 0;
    if (Math.abs(1 - offset) <= iterationEndTolerance) return 1;
    return offset;
}

/** How long from `end` to `start`; none when they meet. */
function gapBetween(end: Seconds, start: Seconds): Seconds {
    const gap = start - end;
    return Math.abs(gap) <= meetingTolerance ? 0 : gap;
}

/** Backwards when it holds before, forwards when it holds after. */
function fillOf(holdsBefore: boolean, holdsAfter: boolean): FillMode {
    return holdsBefore && holdsAfter ? "both"
        : holdsBefore ? "backwards"
            : holdsAfter ? "forwards"
                : "none";
}
