import {type Easing, isIdentity} from "../easing.ts";
import {RepeatingExtension} from "../tracks/timing-function.ts";
import {endTimeOf, startTimeOf} from "../tracks/track-entries.ts";
import type {Seconds} from "../types.ts";
import {type EffectKeyframes, merge, type NativeKeyframe} from "./keyframes.ts";
import {type NativeEasing, nativeEasingOf} from "./native-easing.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";
import {meetingTolerance, progressAt, type ResolvedTrackEntry, ResolvedTrackGroup, ResolvedTrackItem} from "./resolved-track-entries.ts";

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

/** Makes the effects WAAPI plays a resolved track entry as, each item's keyframes from `generateKeyframes`. */
export class NativeEffectFactory {
    constructor(private readonly generateKeyframes: KeyframesGenerator) {}

    /** The effects WAAPI plays the entry as, laid out as below. The first holds before it when the entry does, and every one holds after it when the entry does. */
    create(entry: ResolvedTrackEntry): NativeEffect[] {
        const {holdsBefore, holdsAfter} = entry.timingFunction.extension;
        return this.layoutOf(entry).map((builder, index) => builder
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
    private layoutOf(entry: ResolvedTrackEntry): NativeEffectBuilder[] {
        const {extension} = entry.timingFunction;
        const effectEasing = effectEasingOf(entry);
        const effectOf = (keyframes: EffectKeyframes) => NativeEffectBuilder.of(keyframes, effectEasing);
        const calcDelay = (iterationsBefore: number = 0) => shownSpanOf(entry, iterationsBefore)[0];
        const iteration = this.iterationKeyframesOf(entry, 0);

        // [iteration]
        if (!(extension instanceof RepeatingExtension))
            return [effectOf(iteration).delay(calcDelay())];

        const {repeatCount, oscillation} = extension;

        // [iteration] × (repeatCount+1), alternating when it oscillates in time
        if (repeatsNatively(entry))
            return [
                effectOf(iteration).delay(calcDelay())
                    .iterations(repeatCount + 1)
                    .direction(oscillation === 'time' ? 'alternate' : 'normal')
            ];

        const ends = repeatCount !== Infinity;

        // [iteration+hold] × repeatCount; [iteration], delayed, omitted when repeating forever
        if (!oscillation) {
            const repeating = effectOf(merge(iteration, holdAfter(entry, 0))).delay(calcDelay()).iterations(repeatCount);
            return ends ? [repeating, effectOf(iteration).delay(calcDelay(repeatCount))] : [repeating];
        }

        const flipped = this.iterationKeyframesOf(entry, 1);
        const repeatingPair = effectOf(merge(iteration, holdAfter(entry, 0), flipped, holdAfter(entry, 1))).delay(calcDelay());

        // [iteration+hold, flipped+hold] × ∞
        if (!ends)
            return [repeatingPair.iterations(Infinity)];

        // [iteration+hold, flipped+hold] × repeatCount/2; [iteration], delayed
        if (repeatCount % 2 === 0)
            return [repeatingPair.iterations(repeatCount / 2), effectOf(iteration).delay(calcDelay(repeatCount))];

        // [iteration+hold, flipped+hold] × (repeatCount−1)/2, if any; [iteration+hold, flipped], delayed
        const last = effectOf(merge(iteration, holdAfter(entry, 0), flipped)).delay(calcDelay(repeatCount - 1));
        return repeatCount > 1 ? [repeatingPair.iterations((repeatCount - 1) / 2), last] : [last];
    }

    /**
     * The keyframes of what the entry's iteration at `index` shows, from where it starts showing to where it stops.
     * With its easing on its effect, a group's are those of its entries over its whole iteration, which its effect's easing plays them through.
     */
    private iterationKeyframesOf(entry: ResolvedTrackEntry, index: number): EffectKeyframes {
        const pieces = entry instanceof ResolvedTrackGroup && !isIdentity(entry.timingFunction.easing)
            ? contentPiecesOf(entry, entry.timeAt(0), entry.timeAt(1))
            : iterationPiecesOf(entry, index, ...shownSpanOf(entry, index));
        return merge(...pieces.map(piece => this.pieceKeyframesOf(piece)));
    }

    /** A hold's value at its start and end; a clip without duration's jump from where its window starts to where it ends; and any other clip's window's keyframes. */
    private pieceKeyframesOf(piece: Piece): EffectKeyframes {
        const {duration} = piece;
        if ('value' in piece) return {keyframes: [{offset: 0, value: piece.value}, {offset: 1, value: piece.value}], duration};

        const {scale, easing, windowStart, windowEnd} = piece;
        if (duration === 0) {
            const window = easing.segment(windowStart, windowEnd);
            return {keyframes: [{offset: 0, value: scale.valueAt(window.startValue)}, {offset: 1, value: scale.valueAt(window.endValue)}], duration};
        }
        return {keyframes: this.generateKeyframes(scale, easing, windowStart, windowEnd), duration};
    }
}

const nativeEffectDefaults = {delay: 0, iterations: 1, direction: 'normal', fill: 'none', easing: {type: 'linear'}, name: undefined} satisfies Partial<NativeEffect>;

/** Collects a native effect's properties, then builds it. Its delay, iterations, direction, fill, easing and name default to 0, one, normal, none, linear and none. */
class NativeEffectBuilder {
    private constructor(private readonly effect: NativeEffect) {}

    /**
     * A builder of the effect that plays `keyframes` over their duration, through `effectEasing` when it's given, as a group's easing is.
     * WAAPI carries an effect's easing past the keyframes' ends along their first or last two, where a group holds what its entries show there,
     * so its first and last keyframes are doubled, which holds them.
     * Otherwise, two keyframes, the first easing into the second, put that easing on the effect, where WAAPI eases what a fill holds before it too,
     * as a jump-start steps easing's first jump.
     */
    static of({keyframes, duration}: EffectKeyframes, effectEasing?: NativeEasing): NativeEffectBuilder {
        if (effectEasing) {
            const {easing: _, ...first} = keyframes[0]!;
            const held = [first, ...keyframes, {offset: 1, value: keyframes.at(-1)!.value}];
            return new NativeEffectBuilder({...nativeEffectDefaults, keyframes: held, duration, easing: effectEasing});
        }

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

/** What of an item's iteration shows from `start`, for `duration`: the iteration's window from point `windowStart` to `windowEnd`, through its scale by its easing as it plays. */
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

/** What an effect shows over a stretch of it, in seconds after the outermost definition starts, or, inside a group, at its entries' time. */
type Piece = Clip | Hold;

/** An entry of a group, shown from `start` to `end` of the group's first iteration. */
interface Part {
    entry: ResolvedTrackEntry;
    start: Seconds;
    end: Seconds;
}

/** How far from an iteration's start or end a point worked out from a time may land and still count as there. */
const iterationEndTolerance = 1e-9;

/**
 * Whether WAAPI's iterations repeat the entry's iteration as it is: it repeats, with no repeat delay, what it shows takes the whole of its iteration,
 * and it doesn't mirror its iterations, which WAAPI can't.
 */
function repeatsNatively({timingFunction: {easing, extension}}: ResolvedTrackEntry): boolean {
    if (!(extension instanceof RepeatingExtension) || extension.oscillation === 'values' || extension.repeatDelay !== 0) return false;
    const [shownFrom, shownUntil] = extension.windowOf(easing, 0);
    return shownFrom === 0 && shownUntil === 1;
}

/**
 * The easing that goes on the entry's effects: a group's own, when it isn't linear; none for an item, or for a group with a linear easing.
 * WAAPI eases an effect's progress before its keyframes, so a group's easing can only go on an effect that plays exactly its iterations.
 * Throws for a group whose easing has no native form, and for one whose effects would also hold.
 */
function effectEasingOf(entry: ResolvedTrackEntry): NativeEasing | undefined {
    const {easing, extension} = entry.timingFunction;
    if (entry instanceof ResolvedTrackItem || isIdentity(easing)) return undefined;

    const nativeEasing = nativeEasingOf(easing);
    if (!nativeEasing)
        throw new Error("WAAPI plays a sequence's easing as the easing of the sequence's effect, which takes only linear, cubic Bézier and steps easings, but this sequence's easing is none of them. Give the sequence one of those easings.");
    const fillsIteration = extension.visibleStart === 0 && extension.visibleEnd === 1;
    if (!fillsIteration || (extension instanceof RepeatingExtension && !repeatsNatively(entry)))
        throw new Error("WAAPI plays a sequence's easing as the easing of the sequence's effect, so the effect must play exactly the sequence's iterations, but this sequence would also hold in it: its entries leave part of its iteration empty, or it repeats with a repeat delay or in mirror mode. Let its entries fill its whole iteration and repeat it without a repeat delay in loop or reverse mode, or leave its easing linear.");
    return nativeEasing;
}

/** When what the entry's iteration at `index` shows starts and stops, in the time of what it's in, up to where the entry's cut. */
function shownSpanOf({start, duration, timingFunction: {easing, extension}}: ResolvedTrackEntry, index: number): [Seconds, Seconds] {
    const iterationStart = extension.iterationStartOf(index);
    const [shownFrom, shownUntil] = extension.windowOf(easing, index);
    const timeOf = (progress: number) => duration === 0 ? start : start + duration * progress;
    return [timeOf(iterationStart + shownFrom), timeOf(Math.min(iterationStart + shownUntil, extension.endOf(easing)))];
}

/** How long the entry holds what its iteration at `index` shows last, until what the next one shows starts: its end, the repeat delay, and the next one's start. */
function holdAfter(entry: ResolvedTrackEntry, index: number): Seconds {
    return Math.max(0, shownSpanOf(entry, index + 1)[0] - shownSpanOf(entry, index)[1]);
}

/**
 * What the entry shows from `from` to `to`, in the time of what it's in, in time order: what each of its iterations shows there,
 * and a hold of its value wherever it shows nothing, which it must show something throughout. A jump without duration at either end is in it.
 */
function piecesOf(entry: ResolvedTrackEntry, from: Seconds, to: Seconds): Piece[] {
    const {extension} = entry.timingFunction;
    const pieces: Piece[] = [];
    let cursor = from;
    for (let index = Math.max(0, extension.iterationIndexAt(progressAt(entry, from)) - 1); index <= extension.lastIndex; index++) {
        const [shownStart, shownEnd] = shownSpanOf(entry, index);
        if (shownStart > to) break;
        const clipEnd = Math.min(shownEnd, to);
        if (clipEnd < cursor || (clipEnd === cursor && shownStart < shownEnd)) continue;

        if (cursor < shownStart) {
            pieces.push(holdOf(entry, cursor, shownStart));
            cursor = shownStart;
        }
        pieces.push(...iterationPiecesOf(entry, index, cursor, clipEnd));
        cursor = clipEnd;
    }
    if (cursor < to || !pieces.length) pieces.push(holdOf(entry, cursor, to));
    return pieces;
}

/**
 * What the entry's iteration at `index` shows from `from` to `to`, within what it shows, in the time of what it's in, in time order:
 * an item's clip, played backwards in a reversed iteration and through its mirrored values in a mirrored one,
 * or what a group's entries show then, backwards in a flipped iteration, which a linear easing makes a mirrored one too.
 * Throws for a group whose easing isn't linear: its effect is that of what it's in, which can't take its easing.
 */
function iterationPiecesOf(entry: ResolvedTrackEntry, index: number, from: Seconds, to: Seconds): Piece[] {
    const {start, duration, timingFunction: {easing, extension}} = entry;
    const iterationStart = start + duration * extension.iterationStartOf(index);

    if (entry instanceof ResolvedTrackItem) {
        const {scale} = entry;
        if (duration === 0) return [{start: from, duration: 0, scale, easing, windowStart: 0, windowEnd: 1}];
        const pointAt = (time: Seconds) => {
            const point = snappedToEnds((time - iterationStart) / duration);
            return extension.reverses(index) ? 1 - point : point;
        };
        return [{start: from, duration: to - from, scale: extension.mirrors(index) ? scale.flip() : scale, easing, windowStart: pointAt(from), windowEnd: pointAt(to)}];
    }

    if (!isIdentity(easing))
        throw new Error("WAAPI plays a sequence's easing as the easing of the sequence's own effect, but this sequence plays in the effect of a repeating or eased sequence around it, whose easing that effect takes. Leave the inner sequence's easing linear.");

    if (!extension.reverses(index) && !extension.mirrors(index)) {
        const timeInFirst = (time: Seconds) => start + (time - iterationStart);
        return shifted(contentPiecesOf(entry, timeInFirst(from), timeInFirst(to)), iterationStart - start);
    }
    const timeInFirst = (time: Seconds) => start + duration - (time - iterationStart);
    return reflected(contentPiecesOf(entry, timeInFirst(to), timeInFirst(from)), iterationStart + start + duration);
}

/** The pieces, with a first one that's a clip without duration, a jump, held at the value it jumps to instead. */
function withLeadingJumpHeld(pieces: readonly Piece[]): Piece[] {
    const [first, ...rest] = pieces;
    if (!first || 'value' in first || first.duration !== 0) return [...pieces];
    const {start, scale, easing, windowStart, windowEnd} = first;
    return [{start, duration: 0, value: scale.valueAt(easing.segment(windowStart, windowEnd).endValue)}, ...rest];
}

/**
 * What the group's entries show from `from` to `to` of its first iteration, in time order.
 * Nothing shows before them, so a jump right where they start only sets the value they start on, which a flipped iteration ends on; it's held at that value.
 */
function contentPiecesOf(group: ResolvedTrackGroup, from: Seconds, to: Seconds): Piece[] {
    return withLeadingJumpHeld(partsOf(group.entries, from, to).flatMap(({entry, start, end}) => piecesOf(entry, start, end)));
}

/**
 * What shows from `from` to `to` among entries laid over each other in stacking order, in time order: the topmost that has a value, each until the next one,
 * and, when another one has the value right at `to`, that one there, without duration. Either end that lands a hair off where the entries start or end
 * counts as there. Throws where none of them has a value.
 */
function partsOf(entries: readonly ResolvedTrackEntry[], from: Seconds, to: Seconds): Part[] {
    const showingFrom = entries.map(entry => entry.timingFunction.extension.holdsBefore ? -Infinity : startTimeOf(entry));
    const showingUntil = entries.map(entry => entry.timingFunction.extension.holdsAfter ? Infinity : endTimeOf(entry));
    const topmostAt = (time: Seconds) => entries.findLast((_, index) => showingFrom[index]! <= time && time < showingUntil[index]!);
    const start = snapped(from, Math.min(...showingFrom));
    const end = snapped(to, Math.max(...showingUntil));

    const times = [...new Set([start, ...showingFrom, ...showingUntil])].filter(time => time >= start && time < end).sort((first, second) => first - second);
    const parts: Part[] = [];
    times.forEach((time, index) => {
        const entry = topmostAt(time);
        if (!entry)
            throw new Error(`A group shows the topmost of its entries that has a value, but none has one at ${time}s of its first iteration. Hold an entry after it ends where none runs under it.`);
        const partEnd = times[index + 1] ?? end;
        const last = parts.at(-1);
        if (last?.entry === entry) last.end = partEnd;
        else parts.push({entry, start: time, end: partEnd});
    });

    const atEnd = topmostAt(end);
    if (atEnd && atEnd !== parts.at(-1)?.entry) parts.push({entry: atEnd, start: end, end});
    if (!parts.length)
        throw new Error(`A group shows the topmost of its entries that has a value, but none has one at ${end}s of its first iteration. Hold an entry after it ends where none runs under it.`);
    return parts;
}

/** A hold of the entry's value at `from`, until `to`. Throws where it has none. */
function holdOf(entry: ResolvedTrackEntry, from: Seconds, to: Seconds): Hold {
    const value = entry.valueAt(from);
    if (value === undefined)
        throw new Error(`A group holds an entry's value where the entry shows nothing of its own, but the entry has no value at ${from}s. Hold the entry where it's the topmost one with a value.`);
    return {start: from, duration: to - from, value};
}

/** The pieces moved `by` later. */
function shifted(pieces: readonly Piece[], by: Seconds): Piece[] {
    return pieces.map(piece => ({...piece, start: piece.start + by}));
}

/** The pieces at their times taken from `axis`, which mirrors them, in time order: each clip's window played backwards, and each hold as it is. */
function reflected(pieces: readonly Piece[], axis: Seconds): Piece[] {
    return pieces.map((piece): Piece => {
        const start = axis - piece.start - piece.duration;
        return 'value' in piece ? {...piece, start} : {...piece, start, windowStart: piece.windowEnd, windowEnd: piece.windowStart};
    }).reverse();
}

/** The point, exactly 0 or 1 when it's that close to either. */
function snappedToEnds(point: number): number {
    if (Math.abs(point) <= iterationEndTolerance) return 0;
    if (Math.abs(1 - point) <= iterationEndTolerance) return 1;
    return point;
}

/** The time, exactly `bound` when it's that close to it. */
function snapped(time: Seconds, bound: Seconds): Seconds {
    return Math.abs(time - bound) <= meetingTolerance ? bound : time;
}

/** Backwards when it holds before, forwards when it holds after. */
function fillOf(holdsBefore: boolean, holdsAfter: boolean): FillMode {
    return holdsBefore && holdsAfter ? "both"
        : holdsBefore ? "backwards"
            : holdsAfter ? "forwards"
                : "none";
}
