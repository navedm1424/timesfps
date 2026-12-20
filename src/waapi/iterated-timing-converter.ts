import {ROUNDING_TOLERANCE} from "../constants.ts";
import {isIdentity} from "../easing.ts";
import {IteratedTimingFunction} from "../tracks/timing-function.ts";
import type {Position, Progress} from "../types.ts";
import {type EffectKeyframes, merge} from "./keyframes.ts";
import {type NativeEasing, nativeEasingOf} from "./native-easing.ts";
import {fillOf, NativeEffectBuilder} from "./native-effect-builder.ts";
import type {KeyframesGenerator, NativeEffect} from "./native-effect.ts";
import {contentPiecesOf, holdOf, type Piece, pieceKeyframesOf, reflected, scaled} from "./pieces.ts";
import {calcProgress, type ResolvedTrackEntry, ResolvedTrackGroup, ResolvedTrackItem} from "./resolved-track-entries.ts";
import type {TimingFunctionConverter} from "./timing-function-converters.ts";

/**
 * Turns the entries that run an iterated timing function into what WAAPI plays, each clip's keyframes from `generateKeyframes`.
 * A group plays its entries in its own effects, so it reads their timing functions too, which must be iterated ones.
 */
export class IteratedTimingConverter implements TimingFunctionConverter {
    readonly #generateKeyframes: KeyframesGenerator;

    constructor(generateKeyframes: KeyframesGenerator) {
        this.#generateKeyframes = generateKeyframes;
    }

    /** The effects laid out as `#layoutOf` says. The first holds before it when the entry does, and every one holds after it when the entry does. */
    convert(entry: ResolvedTrackEntry): NativeEffect[] {
        const timingFunction = iteratedTimingFunctionOf(entry);
        const {holdsBefore, holdsAfter} = timingFunction;
        return this.#layoutOf(entry, timingFunction).map((builder, index) => builder
            .fill(fillOf(index === 0 && holdsBefore, holdsAfter))
            .name(entry.name)
            .build());
    }

    /**
     * The builders of the entry's effects, in order, each with its keyframes, delay, iterations and direction.
     * WAAPI's iterations repeat the same keyframes back to back and can only play them backwards, so they repeat the entry's iteration as it is
     * only when it repeats natively (`repeatsNatively`). Otherwise each WAAPI iteration also lays out what they can't: the hold until the next iteration,
     * and, in an oscillation, the flipped iteration after it with its own hold. Repeating that up to the entry's end would hold past it,
     * so the last iteration, or the last pair, is an effect of its own. Each effect starts where what its first iteration shows does.
     * A group's easing, when it isn't linear, goes on its effect (`effectEasingOf`).
     */
    #layoutOf(entry: ResolvedTrackEntry, timingFunction: IteratedTimingFunction): NativeEffectBuilder[] {
        const effectEasing = effectEasingOf(entry, timingFunction);
        const effectOf = (keyframes: EffectKeyframes) => NativeEffectBuilder.of(keyframes, effectEasing);
        const calcDelay = (iterationsBefore: number = 0) => entry.start + entry.duration * shownSpanOf(timingFunction, iterationsBefore)[0];
        const iteration = this.#iterationEffectKeyframesOf(entry, timingFunction, 0);
        const {repeatCount, oscillation} = timingFunction;

        // [iteration]
        if (repeatCount === 0)
            return [effectOf(iteration).delay(calcDelay())];

        // [iteration] × (repeatCount+1), alternating when it oscillates in time
        if (repeatsNatively(timingFunction))
            return [
                effectOf(iteration).delay(calcDelay())
                    .iterations(repeatCount + 1)
                    .direction(oscillation === 'time' ? 'alternate' : 'normal')
            ];

        const ends = repeatCount !== Infinity;

        // [iteration+hold] × repeatCount; [iteration], delayed, omitted when repeating forever
        if (!oscillation) {
            const repeating = effectOf(merge(iteration, entry.duration * calcHoldDuration(timingFunction, 0))).delay(calcDelay()).iterations(repeatCount);
            return ends ? [repeating, effectOf(iteration).delay(calcDelay(repeatCount))] : [repeating];
        }

        const flipped = this.#iterationEffectKeyframesOf(entry, timingFunction, 1);
        const repeatingPair = effectOf(merge(iteration, entry.duration * calcHoldDuration(timingFunction, 0), flipped, entry.duration * calcHoldDuration(timingFunction, 1))).delay(calcDelay());

        // [iteration+hold, flipped+hold] × ∞
        if (!ends)
            return [repeatingPair.iterations(Infinity)];

        // [iteration+hold, flipped+hold] × repeatCount/2; [iteration], delayed
        if (repeatCount % 2 === 0)
            return [repeatingPair.iterations(repeatCount / 2), effectOf(iteration).delay(calcDelay(repeatCount))];

        // [iteration+hold, flipped+hold] × (repeatCount−1)/2, if any; [iteration+hold, flipped], delayed
        const last = effectOf(merge(iteration, entry.duration * calcHoldDuration(timingFunction, 0), flipped)).delay(calcDelay(repeatCount - 1));
        return repeatCount > 1 ? [repeatingPair.iterations((repeatCount - 1) / 2), last] : [last];
    }

    /**
     * The keyframes of what the entry's iteration at `index` shows, from where it starts showing to where it stops,
     * over exactly that span's duration, which adding up their pieces' can miss by a rounding error.
     * With its easing on its effect, a group's are those of its entries over its whole iteration, which its effect's easing plays them through.
     */
    #iterationEffectKeyframesOf(entry: ResolvedTrackEntry, timingFunction: IteratedTimingFunction, index: number): EffectKeyframes {
        const playsEffectEasing = entry instanceof ResolvedTrackGroup && !isIdentity(timingFunction.easing);
        const [from, to] = playsEffectEasing ? [0, 1] : shownSpanOf(timingFunction, index);
        const pieces = playsEffectEasing ? contentPiecesOf(entry, from, to, piecesOf) : iterationPiecesOf(entry, timingFunction, index, from, to);
        const {keyframes} = merge(...scaled(pieces, entry.duration).map(piece => pieceKeyframesOf(piece, this.#generateKeyframes)));
        return {keyframes, duration: entry.duration * (to - from)};
    }
}

/** The entry's timing function, which the converter reads for the entries in a group too. Throws for any other kind than an iterated one. */
function iteratedTimingFunctionOf({timingFunction}: ResolvedTrackEntry): IteratedTimingFunction {
    if (!(timingFunction instanceof IteratedTimingFunction))
        throw new Error(`A group's iterated timing function plays the entries in it in the group's own effects, so each of them must run an iterated timing function too, but one of them runs a ${timingFunction.constructor.name}. Give every entry of such a group an iterated timing function.`);
    return timingFunction;
}

/**
 * Whether WAAPI's iterations repeat the entry's iteration as it is: it repeats, with no repeat delay, what it shows takes the whole of its iteration,
 * and it doesn't mirror its iterations, which WAAPI can't.
 */
function repeatsNatively(timingFunction: IteratedTimingFunction): boolean {
    const {repeatCount, repeatDelay, oscillation} = timingFunction;
    if (repeatCount === 0 || oscillation === 'values' || repeatDelay !== 0) return false;
    const [shownFrom, shownUntil] = timingFunction.windowOf(0);
    return shownFrom === 0 && shownUntil === 1;
}

/**
 * The easing that goes on the entry's effects: a group's own, when it isn't linear; none for an item, or for a group with a linear easing.
 * WAAPI eases an effect's progress before its keyframes, so a group's easing can only go on an effect that plays exactly its iterations.
 * Throws for a group whose easing has no native form, and for one whose effects would also hold.
 */
function effectEasingOf(entry: ResolvedTrackEntry, timingFunction: IteratedTimingFunction): NativeEasing | undefined {
    const {easing, visibleStart, visibleEnd, repeatCount} = timingFunction;
    if (entry instanceof ResolvedTrackItem || isIdentity(easing)) return undefined;

    const nativeEasing = nativeEasingOf(easing);
    if (!nativeEasing)
        throw new Error("WAAPI plays a sequence's easing as the easing of the sequence's effect, which takes only linear, cubic Bézier and steps easings, but this sequence's easing is none of them. Give the sequence one of those easings.");
    const fillsIteration = visibleStart === 0 && visibleEnd === 1;
    if (!fillsIteration || (repeatCount > 0 && !repeatsNatively(timingFunction)))
        throw new Error("WAAPI plays a sequence's easing as the easing of the sequence's effect, so the effect must play exactly the sequence's iterations, but this sequence would also hold in it: its entries leave part of its iteration empty, or it repeats with a repeat delay or in mirror mode. Let its entries fill its whole iteration and repeat it without a repeat delay in loop or reverse mode, or leave its easing linear.");
    return nativeEasing;
}

/** Where what the timing function's iteration at `index` shows starts and stops, up to where it's cut. */
function shownSpanOf(timingFunction: IteratedTimingFunction, index: number): [Progress, Progress] {
    const iterationStart = timingFunction.iterationStartOf(index);
    const [shownFrom, shownUntil] = timingFunction.windowOf(index);
    return [iterationStart + shownFrom, Math.min(iterationStart + shownUntil, timingFunction.end)];
}

/** How long the timing function holds what its iteration at `index` shows last, until what the next one shows starts: its end, the repeat delay, and the next one's start. */
function calcHoldDuration(timingFunction: IteratedTimingFunction, index: number): Progress {
    return Math.max(0, shownSpanOf(timingFunction, index + 1)[0] - shownSpanOf(timingFunction, index)[1]);
}

/**
 * What the entry shows from `from` to `to`, positions in what it's in, in order, as long as those positions say.
 * An entry without duration is all at its start: what it holds before, its jump there, and what it holds after.
 */
function piecesOf(entry: ResolvedTrackEntry, from: Position, to: Position): Piece[] {
    const timingFunction = iteratedTimingFunctionOf(entry);
    const {start, duration} = entry;
    if (duration > 0) return scaled(progressPiecesOf(entry, timingFunction, calcProgress(entry, from), calcProgress(entry, to)), duration);

    const pieces: Piece[] = [];
    if (from < start) pieces.push(holdOf(entry, calcProgress(entry, from), Math.min(start, to) - from));
    if (from <= start && start <= to) pieces.push(...scaled(iterationPiecesOf(entry, timingFunction, 0, 0, 1), 0));
    const after = Math.max(from, start);
    if (after < to || !pieces.length) pieces.push(holdOf(entry, calcProgress(entry, after), to - after));
    return pieces;
}

/**
 * What the entry shows from progress `from` to `to`, in order, as long as that progress says: what each of its iterations shows there,
 * and a hold of its value wherever it shows nothing, which it must show something throughout. A jump without duration at either end is in it.
 */
function progressPiecesOf(entry: ResolvedTrackEntry, timingFunction: IteratedTimingFunction, from: Progress, to: Progress): Piece[] {
    const pieces: Piece[] = [];
    let cursor = from;
    for (let index = Math.max(0, timingFunction.iterationIndexAt(from) - 1); index <= timingFunction.lastIndex; index++) {
        const [shownStart, shownEnd] = shownSpanOf(timingFunction, index);
        if (shownStart > to) break;
        const clipEnd = Math.min(shownEnd, to);
        if (clipEnd < cursor || (clipEnd === cursor && shownStart < shownEnd)) continue;

        if (cursor < shownStart) {
            pieces.push(holdOf(entry, cursor, shownStart - cursor));
            cursor = shownStart;
        }
        pieces.push(...iterationPiecesOf(entry, timingFunction, index, cursor, clipEnd));
        cursor = clipEnd;
    }
    if (cursor < to || !pieces.length) pieces.push(holdOf(entry, cursor, to - cursor));
    return pieces;
}

/**
 * What the entry's iteration at `index` shows from progress `from` to `to`, within what it shows, in order, as long as that progress says:
 * an item's clip, played backwards in a reversed iteration and through its mirrored values in a mirrored one,
 * or what a group's entries show then, at the same offsets of its iteration, or, in a flipped iteration, at the mirrored ones and backwards,
 * since a linear easing makes a mirrored iteration a reversed one too.
 * Throws for a group whose easing isn't linear: its effect is that of what it's in, which can't take its easing.
 */
function iterationPiecesOf(entry: ResolvedTrackEntry, timingFunction: IteratedTimingFunction, index: number, from: Progress, to: Progress): Piece[] {
    const {easing} = timingFunction;
    const iterationStart = timingFunction.iterationStartOf(index);

    if (entry instanceof ResolvedTrackItem) {
        const {scale} = entry;
        const pointAt = (progress: Progress) => {
            const point = snappedToEnds(progress - iterationStart);
            return timingFunction.reverses(index) ? 1 - point : point;
        };
        return [{duration: to - from, scale: timingFunction.mirrors(index) ? scale.flip() : scale, easing, windowStart: pointAt(from), windowEnd: pointAt(to)}];
    }

    if (!isIdentity(easing))
        throw new Error("WAAPI plays a sequence's easing as the easing of the sequence's own effect, but this sequence plays in the effect of a repeating or eased sequence around it, whose easing that effect takes. Leave the inner sequence's easing linear.");

    if (!timingFunction.reverses(index) && !timingFunction.mirrors(index))
        return contentPiecesOf(entry, from - iterationStart, to - iterationStart, piecesOf);
    return reflected(contentPiecesOf(entry, 1 - (to - iterationStart), 1 - (from - iterationStart), piecesOf));
}

/** The point, exactly 0 or 1 when it's that close to either. */
function snappedToEnds(point: number): number {
    if (Math.abs(point) <= ROUNDING_TOLERANCE) return 0;
    if (Math.abs(1 - point) <= ROUNDING_TOLERANCE) return 1;
    return point;
}
