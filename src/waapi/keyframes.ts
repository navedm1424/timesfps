import type {CubicBezier} from "../cubic-bezier.ts";
import {CubicBezierEasing, type CubicBezierEasingParams, type Easing, LinearEasing, SpringEasing, StepsEasing} from "../easing.ts";
import {linear} from "../easing-specifier.ts";
import type {DampedSpring} from "../damped-spring.ts";
import type {Progress, Seconds} from "../types.ts";
import {clamp, invLerp, lerp} from "../utils/math.ts";
import {sortedEntriesOf} from "../utils/records.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";
import type {LinearPoint, NativeEasing} from "./native-easing.ts";
import {iterationIndexAt, type ResolvedTrackEntry, ResolvedTrackGroup, type ResolvedTrackItem} from "./resolved-track-entries.ts";
import {type Spline, SpringSplineFitter} from "./spring-fit.ts";

/** `easing` leads to the next keyframe; without one, it's linear. The offset is a fraction of the effect, and the value is CSS text. */
export interface NativeKeyframe {
    offset: number;
    value: string;
    easing?: NativeEasing;
}

/** A keyframe at a time after the outermost definition starts, before it's an offset of an effect. */
export interface TimedKeyframe {
    time: Seconds;
    value: string;
    easing?: NativeEasing;
}

/** A keyframe at an offset of one iteration. */
interface IterationKeyframe {
    offset: number;
    value: string;
    easing?: NativeEasing;
}

/** How far from an iteration's start or end an offset worked out from a time may land and still count as there. */
const iterationEndTolerance = 1e-9;

/**
 * Collects keyframes in time order, then builds them into an effect's: the effect runs from the first keyframe to the last, and each keyframe is at its offset of it.
 * A gap between keyframes holds the value before it.
 */
export class NativeKeyframesBuilder {
    private readonly timedKeyframes: TimedKeyframe[] = [];

    /** Its keyframes so far. */
    get keyframes(): readonly TimedKeyframe[] {
        return this.timedKeyframes;
    }

    /** Adds keyframes that come where the last one is or later; a first one with the last one's time and value takes its place. Throws for ones that come earlier. */
    add(keyframes: readonly TimedKeyframe[]): this {
        const [first, ...rest] = keyframes;
        if (!first) return this;

        const last = this.timedKeyframes.at(-1);
        if (last && first.time < last.time)
            throw new Error(`A native keyframes builder adds keyframes in time order, but ones from ${first.time}s came after one at ${last.time}s. Add keyframes from the last one's time on.`);
        this.holdUntil(first.time);
        addJoined(this.timedKeyframes, first, keyframe => keyframe.time);
        this.timedKeyframes.push(...rest.map(keyframe => ({...keyframe})));
        return this;
    }

    /** Holds the last value until `time`, when that's later. */
    holdUntil(time: Seconds): this {
        const last = this.timedKeyframes.at(-1);
        if (last && time > last.time) this.timedKeyframes.push({time, value: last.value});
        return this;
    }

    /** The effect's delay and duration, and its keyframes. Throws without keyframes. */
    build(): { delay: Seconds; duration: Seconds; keyframes: NativeKeyframe[] } {
        const first = this.timedKeyframes[0];
        const last = this.timedKeyframes.at(-1);
        if (!first || !last)
            throw new Error("A native keyframes builder builds an effect from its keyframes, but none were added. Add keyframes before building it.");

        const delay = first.time;
        const duration = last.time - delay;
        if (duration === 0) return {delay, duration, keyframes: [{offset: 0, value: first.value}, {offset: 1, value: last.value}]};

        // Rounding may leave offsets a hair outside 0–1 or out of order, which WAAPI rejects.
        let previousOffset = 0;
        const keyframes = this.timedKeyframes.map(({time, ...keyframe}): NativeKeyframe => {
            previousOffset = clamp((time - delay) / duration, previousOffset, 1);
            return {offset: previousOffset, ...keyframe};
        });
        return {delay, duration, keyframes};
    }
}

/**
 * The entry's keyframes from `start` to `end`, as though it held what it shows first before it and what it shows last after it; by default an iteration long,
 * from its start. A repeat delay holds the value before it.
 */
export function keyframesOf(entry: ResolvedTrackEntry, start: Seconds = entry.start, end: Seconds = start + entry.iterationDuration): readonly TimedKeyframe[] {
    return shiftedKeyframesOf(entry, start, end, 0);
}

/**
 * The keyframes of an iteration through the scale by the easing, with the easing on the effect, when it's one WAAPI takes as it is and the scale's stops lie within 0–1:
 * the stops, as linear keyframes; undefined otherwise.
 */
export function keyframesWithEffectEasingOf(scale: NativeEffectScale, easing: Easing): { easing: NativeEasing; keyframes: NativeKeyframe[] } | undefined {
    if (!easing.isWhole || easing instanceof SpringEasing || !scale.stopOffsets.every(offset => offset >= 0 && offset <= 1)) return undefined;
    return {easing: wholeNativeEasingOf(easing), keyframes: scale.stopOffsets.map(offset => ({offset, value: scale.valueAt(offset)}))};
}

function wholeNativeEasingOf(easing: Easing): NativeEasing {
    if (easing instanceof CubicBezierEasing) return {type: 'cubic-bezier', definition: easing.params};
    if (easing instanceof StepsEasing) return {type: 'steps', definition: easing.params};
    return {type: 'linear'};
}

/**
 * The entry's keyframes from `start` to `end`, times that are its own plus `shift`, covering the whole range: they start from its value at `start`,
 * and its last value is held until `end`.
 */
function shiftedKeyframesOf(entry: ResolvedTrackEntry, start: Seconds, end: Seconds, shift: Seconds): readonly TimedKeyframe[] {
    const shown = entry instanceof ResolvedTrackGroup ? groupKeyframesOf(entry, start, end, shift) : itemKeyframesOf(entry, start, end, shift);
    const builder = new NativeKeyframesBuilder();
    if (!shown.length || shown[0]!.time > start) builder.add([{time: start, value: entry.clampedValueAt(start - shift)}]);
    return builder.add(shown).holdUntil(end).keyframes;
}

/** What of each part of each of the group's iterations shows from `start` to `end`, times that are the group's own plus `shift`, through the part's entry's keyframes. */
function groupKeyframesOf(group: ResolvedTrackGroup, start: Seconds, end: Seconds, shift: Seconds): readonly TimedKeyframe[] {
    const builder = new NativeKeyframesBuilder();
    for (const index of iterationIndicesAround(group, start - shift, end - shift))
        for (const part of group.partsIn(index)) {
            const partStart = part.start + shift;
            const partEnd = part.end + shift;
            if (overlaps(partStart, partEnd, start, end))
                builder.add(shiftedKeyframesOf(part.entry, Math.max(partStart, start), Math.min(partEnd, end), shift + part.shift));
        }
    return builder.keyframes;
}

/**
 * What of each of the item's iterations runs from `start` to `end`, times that are the item's own plus `shift`, through its iteration keyframes.
 * An offset at the range's ends lands exactly on them, and one at the iteration's own ends is exactly 0 or 1.
 * An item without duration jumps from its start value to its end value when that's within the range, ends included, so a jump that ends what an effect shows is in it.
 */
function itemKeyframesOf(item: ResolvedTrackItem, start: Seconds, end: Seconds, shift: Seconds): readonly TimedKeyframe[] {
    const {iterationDuration} = item;
    if (iterationDuration === 0) {
        const time = item.start + shift;
        return start <= time && time <= end ? [{time, value: item.startValue}, {time, value: item.endValue}] : [];
    }

    const builder = new NativeKeyframesBuilder();
    for (const index of iterationIndicesAround(item, start - shift, end - shift)) {
        const {start: iterationStart, scale, easing} = item.iteration(index);
        const shownStart = iterationStart + shift;
        const from = Math.max(start, shownStart);
        const until = Math.min(end, shownStart + iterationDuration);
        if (until <= from) continue;

        const offsetOf = (time: Seconds) => snappedToEnds((time - shownStart) / iterationDuration);
        const fromOffset = offsetOf(from);
        const untilOffset = offsetOf(until);
        const timeOf = (offset: number) => {
            if (offset === fromOffset) return from;
            if (offset === untilOffset) return until;
            return shownStart + offset * iterationDuration;
        };
        builder.add(iterationKeyframesOf(scale, easing, fromOffset, untilOffset).map(({offset, ...keyframe}) => ({time: timeOf(offset), ...keyframe})));
    }
    return builder.keyframes;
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

/**
 * The keyframes of one iteration through the scale by the easing, from offset `start` to `end` of it, each clamped to 0–1:
 * the first keyframe exactly at `start`, and the last exactly at `end`.
 */
function iterationKeyframesOf(scale: NativeEffectScale, easing: Easing, start = 0, end = 1): IterationKeyframe[] {
    const from = clamp(start, 0, 1);
    const until = clamp(end, 0, 1);
    const windowEasing = from === 0 && until === 1 ? easing : easing.segment(from, until);
    const offsetOf = (windowOffset: number) => lerp(from, until, windowOffset);

    const keyframes: IterationKeyframe[] = [];
    for (const piece of keyframedPiecesOf(scale, windowEasing)) {
        addJoined(keyframes, {offset: offsetOf(piece.startOffset), value: piece.startValue, ...(piece.easing && {easing: piece.easing})}, keyframe => keyframe.offset);
        keyframes.push({offset: offsetOf(piece.endOffset), value: piece.endValue});
    }
    return keyframes;
}

/** Adds `keyframe` after the keyframes, or, when it's where the last one is, `placeOf` says, with its value, passes its easing on to that one in its place. */
function addJoined<Keyframe extends { value: string; easing?: NativeEasing }>(keyframes: Keyframe[], keyframe: Keyframe, placeOf: (keyframe: Keyframe) => number): void {
    const last = keyframes.at(-1);
    if (last && placeOf(last) === placeOf(keyframe) && last.value === keyframe.value) {
        if (keyframe.easing) last.easing = keyframe.easing;
    } else
        keyframes.push({...keyframe});
}

/** A stretch of an easing's window between two keyframes, with their values; offsets are fractions of the window. */
interface KeyframedPiece {
    startOffset: number;
    endOffset: number;
    startValue: string;
    endValue: string;
    easing?: NativeEasing;
}

/** A part of an easing whose progress is `fromProgress` to `toProgress` scaled by its own; offsets are fractions of the window it's part of. */
interface CurveSegment {
    startOffset: number;
    endOffset: number;
    easing: Easing;
    fromProgress: Progress;
    toProgress: Progress;
}

/**
 * The easing's window through the scale as pieces that each ease between two values.
 * Its easing is split wherever it passes a stop, and wherever it turns back, so the value runs linearly with the progress within each piece.
 * With only two stops, it runs so everywhere, even past them, so only a spring's turns split it.
 */
function keyframedPiecesOf(scale: NativeEffectScale, easing: Easing): KeyframedPiece[] {
    const curveSegments = scale.stopOffsets.length === 2 && !(easing instanceof SpringEasing) ? curveSegmentsOf(easing) : curveSegmentsOf(easing).flatMap(splitAtTurningPoints);
    return curveSegments.flatMap(curveSegment => splitAtStops(curveSegment, scale));
}

/** A spring as the segments of its fitted spline within the window; any other easing as one segment. */
function curveSegmentsOf(easing: Easing): CurveSegment[] {
    if (!(easing instanceof SpringEasing))
        return [{startOffset: 0, endOffset: 1, easing, fromProgress: 0, toProgress: 1}];

    const {windowStart, windowEnd} = easing;
    const [low, high] = windowStart <= windowEnd ? [windowStart, windowEnd] : [windowEnd, windowStart];
    const points = splinePointsOf(easing);
    return points.slice(1).flatMap(([endInput, {progress: toProgress, easing: pieceEasing = linear}], index): CurveSegment[] => {
        const [startInput, {progress: fromProgress}] = points[index]!;
        const coveredStart = Math.max(startInput, low);
        const coveredEnd = Math.min(endInput, high);
        if (coveredEnd <= coveredStart) return [];

        const [entry, exit] = windowStart <= windowEnd ? [coveredStart, coveredEnd] : [coveredEnd, coveredStart];
        const pieceOffsetOf = (input: number) => invLerp(startInput, endInput, input);
        return [{
            startOffset: invLerp(windowStart, windowEnd, entry),
            endOffset: invLerp(windowStart, windowEnd, exit),
            easing: pieceEasing.segment(pieceOffsetOf(entry), pieceOffsetOf(exit)),
            fromProgress,
            toProgress
        }];
    }).sort((first, second) => first.startOffset - second.startOffset);
}

const splinesBySpring = new WeakMap<DampedSpring, Map<Seconds, [number, Spline[number]][]>>();

/** Fitted once per spring and duration, whatever the window. */
function splinePointsOf(easing: SpringEasing): [number, Spline[number]][] {
    let splinesByDuration = splinesBySpring.get(easing.spring);
    if (!splinesByDuration) splinesBySpring.set(easing.spring, splinesByDuration = new Map());
    let points = splinesByDuration.get(easing.duration);
    if (!points) splinesByDuration.set(easing.duration, points = sortedEntriesOf(SpringSplineFitter.fit(easing)));
    return points;
}

function splitAtTurningPoints(segment: CurveSegment): CurveSegment[] {
    const boundaries = [0, ...segment.easing.turningOffsets(), 1];
    return boundaries.slice(1).map((end, index) => {
        const start = boundaries[index]!;
        return {
            ...segment,
            startOffset: lerp(segment.startOffset, segment.endOffset, start),
            endOffset: lerp(segment.startOffset, segment.endOffset, end),
            easing: segment.easing.segment(start, end)
        };
    });
}

/**
 * Between two passes of stops, the curve segment's value runs linearly with its progress, so it eases between their values;
 * a piece that splits further takes the values between them.
 */
function splitAtStops({startOffset, endOffset, easing, fromProgress, toProgress}: CurveSegment, scale: NativeEffectScale): KeyframedPiece[] {
    const progressOf = (easedProgress: Progress) => lerp(fromProgress, toProgress, easedProgress);
    const startEased = easing.startProgress;
    const endEased = easing.endProgress;
    const lowest = Math.min(progressOf(startEased), progressOf(endEased));
    const highest = Math.max(progressOf(startEased), progressOf(endEased));
    const crossings = scale.stopOffsets
        .filter(progress => progress > lowest && progress < highest)
        .flatMap(progress => {
            const eased = invLerp(fromProgress, toProgress, progress);
            const [offset] = easing.offsetsAt(eased);
            return offset === undefined ? [] : [{offset, eased, progress}];
        })
        .sort((first, second) => first.offset - second.offset);
    const bounds = [
        {offset: 0, eased: startEased, progress: progressOf(startEased)},
        ...crossings,
        {offset: 1, eased: endEased, progress: progressOf(endEased)}
    ];

    return bounds.slice(1).flatMap((end, index) => {
        const start = bounds[index]!;
        if (end.offset <= start.offset) return [];

        const segmentOffsetOf = (pieceOffset: number) => lerp(startOffset, endOffset, lerp(start.offset, end.offset, pieceOffset));
        const valueAt = (pieceProgress: Progress) => scale.valueAt(lerp(start.progress, end.progress, pieceProgress));
        const pieces = nativePiecesOf(easing.segment(start.offset, end.offset), start.eased, end.eased);
        return pieces.map((piece, pieceIndex): KeyframedPiece => {
            const previous = pieces[pieceIndex - 1] ?? {offset: 0, progress: 0};
            return {
                startOffset: segmentOffsetOf(previous.offset),
                endOffset: segmentOffsetOf(piece.offset),
                startValue: valueAt(previous.progress),
                endValue: valueAt(piece.progress),
                ...(piece.easing && {easing: piece.easing})
            };
        });
    });
}

/** A piece of a split easing, rescaled to 0–1, ending at `offset` where the whole runs `progress` of the way. */
interface NativePiece {
    offset: number;
    progress: Progress;
    easing?: NativeEasing;
}

/** The window as native easings that run from `startEased` to `endEased`, which steps only reach as they jump past them. */
function nativePiecesOf(easing: Easing, startEased: Progress, endEased: Progress): NativePiece[] {
    if (startEased === endEased || easing instanceof LinearEasing) return [{offset: 1, progress: 1}];
    if (easing instanceof CubicBezierEasing) return cubicBezierPiecesOf(easing);
    if (easing instanceof StepsEasing) return [{offset: 1, progress: 1, easing: stepsEasingOf(easing, startEased, endEased)}];
    throw new Error("A spring's window must be fitted before it's made native.");
}

const timeTolerance = 1e-9;

/** The window cut out of the curve and stretched to (0, 0)–(1, 1), as one piece or two. */
function cubicBezierPiecesOf(easing: CubicBezierEasing): NativePiece[] {
    const {curve, windowStart, windowEnd} = easing;
    const [low, high] = windowStart <= windowEnd ? [windowStart, windowEnd] : [windowEnd, windowStart];
    const lowParameter = curve.parameterAt('x', low);
    const highParameter = curve.parameterAt('x', high);
    const [, fromLow] = curve.splitAt(lowParameter);
    const [window] = fromLow.splitAt(invLerp(lowParameter, 1, highParameter));
    const forwardPieces = stretchedPiecesOf(window);
    const pieces = windowStart <= windowEnd ? forwardPieces : forwardPieces.map((piece, index): StretchedPiece => {
        const start = forwardPieces[index - 1] ?? {offset: 0, progress: 0};
        const [x1, y1, x2, y2] = piece.definition;
        return {offset: 1 - start.offset, progress: 1 - start.progress, definition: [1 - x2, 1 - y2, 1 - x1, 1 - y1]};
    }).reverse();
    return pieces.map(({offset, progress, definition}) => ({offset, progress, easing: {type: 'cubic-bezier', definition}}));
}

interface StretchedPiece {
    offset: number;
    progress: Progress;
    definition: CubicBezierEasingParams;
}

/**
 * The curve as one piece, or as two when stretching it would push its handles outside the 0–1 time range.
 * That only happens to a piece that contains the point where time moves slowest, and splitting there always fixes it.
 */
function stretchedPiecesOf(curve: CubicBezier): StretchedPiece[] {
    const [x1, , x2] = stretchedDefinitionOf(curve);
    const inflection = curve.inflectionParameter('x');
    const fitsInTime = isWithinTime(x1) && isWithinTime(x2);
    const parts = fitsInTime || inflection === undefined || inflection <= 0 || inflection >= 1 ? [curve] : curve.splitAt(inflection);
    const clampToTime = (x: number) => clamp(x, 0, 1);
    return parts.map(part => {
        const [x1, y1, x2, y2] = stretchedDefinitionOf(part);
        return {
            offset: invLerp(curve.start.x, curve.end.x, part.end.x),
            progress: invLerp(curve.start.y, curve.end.y, part.end.y),
            definition: [clampToTime(x1), y1, clampToTime(x2), y2]
        };
    });
}

function isWithinTime(x: number): boolean {
    return x >= -timeTolerance && x <= 1 + timeTolerance;
}

/** The control points of the curve stretched to run from (0, 0) to (1, 1). */
function stretchedDefinitionOf(curve: CubicBezier): CubicBezierEasingParams {
    const {start, end} = curve;
    const stretch = ({x, y}: { x: number; y: number }) => [invLerp(start.x, end.x, x), invLerp(start.y, end.y, y)] as const;
    return [...stretch(curve.control1), ...stretch(curve.control2)];
}

/** The window's levels as a `linear()` with hard jumps, or the steps themselves when the window is the whole easing and runs 0 to 1. */
function stepsEasingOf(easing: StepsEasing, startEased: Progress, endEased: Progress): NativeEasing {
    if (easing.isWhole && startEased === 0 && endEased === 1) return {type: 'steps', definition: easing.params};

    const bounds = [0, ...easing.jumpOffsets(), 1];
    const points: LinearPoint[] = [{input: 0, output: 0}];
    bounds.slice(1).forEach((end, index) => {
        const start = bounds[index]!;
        const level = invLerp(startEased, endEased, easing.progressAt((start + end) / 2));
        points.push({input: start, output: level}, {input: end, output: level});
    });
    points.push({input: 1, output: 1});
    return {type: 'linear-points', points: points.filter((point, index) => {
        const previous = points[index - 1];
        return !previous || previous.input !== point.input || previous.output !== point.output;
    })};
}
