import type {Easing} from "../easing.ts";
import type {Seconds} from "../types.ts";
import {iterationsOf} from "./entry-iterations.ts";
import type {Flip} from "./flips.ts";
import {groupPartsOf} from "./group-layout.ts";
import {type EffectKeyframes, merge, type NativeKeyframe} from "./keyframes.ts";
import type {NativeEasing} from "./native-easing.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";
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

/** The keyframes of an iteration through the scale by the easing, from offset `windowStart` to `windowEnd` of it, at offsets of that window. */
export type KeyframesGenerator = (scale: NativeEffectScale, easing: Easing, windowStart: number, windowEnd: number) => readonly NativeKeyframe[];

/** Makes the effects WAAPI plays a resolved track entry as, each iteration's keyframes from `generateKeyframes`. */
export class NativeEffectFactory {
    constructor(private readonly generateKeyframes: KeyframesGenerator) {}

    /** The effects WAAPI plays the entry as, laid out as below. The first holds before it when the entry does, and every one holds after it when the entry does. */
    create(entry: ResolvedTrackEntry): NativeEffect[] {
        return this.layoutOf(entry).map((builder, index) => builder
            .fill(fillOf(index === 0 && entry.holdsBefore, entry.holdsAfter))
            .name(entry.name)
            .build());
    }

    /**
     * The builders of the entry's effects, in order, each with its keyframes, delay, iterations and direction.
     * WAAPI's iterations repeat the same keyframes back to back
     * and can only flip their time, so they repeat the entry's iteration as it is only when what it shows takes the whole of it, it has no repeat delay,
     * and it doesn't oscillate in values. Otherwise each WAAPI iteration also lays out what they can't: the hold until the next iteration, and, in an oscillation,
     * the flipped iteration after it with its own hold. Repeating that up to the entry's end would hold past it, so the last iteration, or the last pair,
     * is an effect of its own. Each effect starts where what its first iteration shows does.
     */
    private layoutOf(entry: ResolvedTrackEntry): NativeEffectBuilder[] {
        const {start, iterationDuration, repeatCount, repeatDelay, oscillate, ends, startGap, endGap} = entry;
        const iteration = this.effectKeyframesOf(entry, undefined);

        function calcDelay(iterationsBefore: number = 0) {
            return start + iterationsBefore * (iterationDuration + repeatDelay) + startGap;
        }

        // [iteration]
        if (repeatCount === 0)
            return [NativeEffectBuilder.of(iteration).delay(calcDelay())];

        // [iteration] × (repeatCount+1), alternating when it oscillates in time
        if (oscillate !== 'values' && repeatDelay === 0 && startGap === 0 && endGap === 0)
            return [
                NativeEffectBuilder.of(iteration).delay(calcDelay())
                    .iterations(repeatCount + 1)
                    .direction(oscillate === 'time' ? 'alternate' : 'normal')
            ];

        // [iteration+hold] × repeatCount; [iteration], delayed
        // [iteration+hold] × ∞ when repeating forever
        if (!oscillate) {
            const repeating = NativeEffectBuilder
                .of(merge(iteration, holdBetween(entry, entry)))
                .delay(calcDelay()).iterations(repeatCount);
            return ends ? [repeating, NativeEffectBuilder.of(iteration).delay(calcDelay(repeatCount))] : [repeating];
        }

        const flippedEntry = entry.flipped(oscillate);
        const flipped = this.effectKeyframesOf(flippedEntry, oscillate);
        const holdBeforeFlipped = holdBetween(entry, flippedEntry);
        const repeatingPair = NativeEffectBuilder.of(merge(iteration, holdBeforeFlipped, flipped, holdBetween(flippedEntry, entry))).delay(calcDelay());

        // [iteration+hold, flipped+hold] × ∞
        if (!ends)
            return [repeatingPair.iterations(Infinity)];

        // [iteration+hold, flipped+hold] × repeatCount/2; [iteration], delayed
        if (repeatCount % 2 === 0)
            return [repeatingPair.iterations(repeatCount / 2), NativeEffectBuilder.of(iteration).delay(calcDelay(repeatCount))];

        // [iteration+hold, flipped+hold] × (repeatCount−1)/2, if any; [iteration+hold, flipped], delayed
        const last = NativeEffectBuilder
            .of(merge(iteration, holdBeforeFlipped, flipped))
            .delay(calcDelay(repeatCount - 1));
        return repeatCount > 1 ? [repeatingPair.iterations((repeatCount - 1) / 2), last] : [last];
    }

    /** The keyframes of what shows in one iteration of the entry, which is flipped by `runFlip` as a whole: from where it starts showing to where it stops. */
    private effectKeyframesOf(entry: ResolvedTrackEntry, runFlip: Flip | undefined): EffectKeyframes {
        const visibleStart = entry.start + entry.startGap;
        const visibleEnd = entry.start + entry.iterationDuration - entry.endGap;
        return this.keyframesOf(iterationPiecesOf(entry, runFlip, visibleStart, visibleEnd, entry.start), visibleStart, visibleEnd);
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

    /**
     * A builder of the effect that plays `keyframes` over their duration. Two keyframes, the first easing into the second, put that easing on the effect,
     * where WAAPI eases what a fill holds before it too, as a jump-start steps easing's first jump.
     */
    static of({keyframes, duration}: EffectKeyframes): NativeEffectBuilder {
        const [first, last, ...rest] = keyframes;
        if (!first?.easing || !last || rest.length > 0) return new NativeEffectBuilder({...nativeEffectDefaults, keyframes, duration});

        const {easing, ...linearFirst} = first;
        return new NativeEffectBuilder({...nativeEffectDefaults, keyframes: [linearFirst, last], duration, easing});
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

/** How long `before`'s iteration's end value holds until what `after`'s iteration, the next one, shows starts: the gaps around the repeat delay, and the delay. */
function holdBetween(before: ResolvedTrackEntry, after: ResolvedTrackEntry): Seconds {
    return before.endGap + before.repeatDelay + after.startGap;
}

/**
 * What one iteration of the entry, which is flipped by `runFlip` as a whole, shows from `start` to `end`, the iteration starting at `iterationStart`, in time order:
 * an item's clip, or the pieces of each part of a group's iteration that shows then, through the part's entry. A part without duration shows anywhere within them, ends included.
 */
function iterationPiecesOf(entry: ResolvedTrackEntry, runFlip: Flip | undefined, start: Seconds, end: Seconds, iterationStart: Seconds): Piece[] {
    if (entry instanceof ResolvedTrackItem) return itemClipOf(entry, start, end, iterationStart);

    const shift = iterationStart - entry.start;
    return groupPartsOf(entry.entries, runFlip).flatMap(part => {
        const partStart = part.start + shift;
        const partEnd = part.end + shift;
        if (!overlaps(partStart, partEnd, start, end)) return [];
        return runPiecesOf(part.entry, runFlip, Math.max(partStart, start), Math.min(partEnd, end), shift);
    });
}

/**
 * What the entry's run, which is flipped by `runFlip` as a whole, shows from `start` to `end`, at its own times plus `shift`, in time order: what each of its iterations shows,
 * each as it plays, and, where it shows nothing yet, a hold of what it shows first. A gap between two pieces holds the value before it.
 */
function runPiecesOf(entry: ResolvedTrackEntry, runFlip: Flip | undefined, start: Seconds, end: Seconds, shift: Seconds): Piece[] {
    const shown = iterationsOf(entry, runFlip).flatMap(iteration => {
        const iterationStart = iteration.start + shift;
        if (!mayShowWithin(iterationStart, iterationStart + entry.iterationDuration, start, end)) return [];
        return iterationPiecesOf(iteration.entry, iteration.runFlip, start, end, iterationStart);
    });
    const shownFrom = shown[0]?.start ?? end;
    if (shown.length && shownFrom <= start) return shown;
    return [{start, duration: shownFrom - start, value: entry.clampedValueAt(start - shift)}, ...shown];
}

/**
 * What of the item's iteration starting at `iterationStart` runs from `start` to `end`: none, or a clip of its window there. A window's offset at the iteration's own ends is exactly 0 or 1.
 * An item without duration jumps from its start value to its end value when that's within them, ends included, so a jump that ends what an effect shows is in it.
 */
function itemClipOf(item: ResolvedTrackItem, start: Seconds, end: Seconds, iterationStart: Seconds): Clip[] {
    const {iterationDuration, scale, easing} = item;
    if (iterationDuration === 0)
        return overlaps(iterationStart, iterationStart, start, end) ? [{start: iterationStart, duration: 0, scale, easing, windowStart: 0, windowEnd: 1}] : [];

    const clipStart = Math.max(start, iterationStart);
    const clipEnd = Math.min(end, iterationStart + iterationDuration);
    if (clipEnd <= clipStart) return [];

    const offsetOf = (time: Seconds) => snappedToEnds((time - iterationStart) / iterationDuration);
    return [{start: clipStart, duration: clipEnd - clipStart, scale, easing, windowStart: offsetOf(clipStart), windowEnd: offsetOf(clipEnd)}];
}

/** Whether an iteration from `iterationStart` to `iterationEnd` may show anything from `start` to `end`, ends included for a jump there; one that can't is skipped. */
function mayShowWithin(iterationStart: Seconds, iterationEnd: Seconds, start: Seconds, end: Seconds): boolean {
    return iterationStart <= end && iterationEnd >= start;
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
