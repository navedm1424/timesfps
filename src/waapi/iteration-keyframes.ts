import {ROUNDING_TOLERANCE} from "../constants.ts";
import type {CubicBezier} from "../cubic-bezier.ts";
import type {DampedSpring} from "../damped-spring.ts";
import {CubicBezierEasing, type CubicBezierEasingParams, type Easing, LinearEasing, SpringEasing, StepsEasing} from "../easing.ts";
import {linear} from "../easing-specifier.ts";
import type {Offset, Seconds} from "../types.ts";
import {getOrInsertComputed} from "../utils/collections.ts";
import {clamp, invLerp, lerp} from "../utils/math.ts";
import {addJoined, type NativeKeyframe} from "./keyframes.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";
import type {LinearPoint, NativeEasing} from "./native-easing.ts";
import {type Spline, SpringSplineFitter} from "./spring-fit.ts";

/**
 * The keyframes of one iteration through the scale by the easing, from point `windowStart` to `windowEnd` of it, each clamped to 0–1,
 * at offsets of that window: the first exactly at 0, and the last exactly at 1.
 */
export function iterationKeyframesOf(scale: NativeEffectScale, easing: Easing, windowStart = 0, windowEnd = 1): NativeKeyframe[] {
    const from = clamp(windowStart, 0, 1);
    const until = clamp(windowEnd, 0, 1);
    const windowEasing = from === 0 && until === 1 ? easing : easing.segment(from, until);

    const keyframes: NativeKeyframe[] = [];
    for (const piece of keyframedPiecesOf(scale, windowEasing)) {
        addJoined(keyframes, {offset: piece.startPoint, value: piece.startValue, ...(piece.easing && {easing: piece.easing})}, keyframe => keyframe.offset);
        keyframes.push({offset: piece.endPoint, value: piece.endValue});
    }
    return keyframes;
}

/** A stretch of an easing's window between two keyframes, with their values; its points are points of the window. */
interface KeyframedPiece {
    startPoint: number;
    endPoint: number;
    startValue: string;
    endValue: string;
    easing?: NativeEasing;
}

/** A part of an easing whose offsets run from `fromOffset` to `toOffset` as its own run from 0 to 1; its points are points of the window it's part of. */
interface CurveSegment {
    startPoint: number;
    endPoint: number;
    easing: Easing;
    fromOffset: Offset;
    toOffset: Offset;
}

/**
 * The easing's window through the scale as pieces that each ease between two values.
 * Its easing is split wherever it passes a stop, and wherever it turns back, so the value runs linearly with the offset within each piece.
 * With only two stops, it runs so everywhere, even past them, so only a spring's turns split it.
 */
function keyframedPiecesOf(scale: NativeEffectScale, easing: Easing): KeyframedPiece[] {
    const curveSegments = scale.stopOffsets.length === 2 && !(easing instanceof SpringEasing) ? curveSegmentsOf(easing) : curveSegmentsOf(easing).flatMap(splitAtTurningPoints);
    return curveSegments.flatMap(curveSegment => splitAtStops(curveSegment, scale));
}

/** A spring as the segments of its fitted spline within the window; any other easing as one segment. */
function curveSegmentsOf(easing: Easing): CurveSegment[] {
    if (!(easing instanceof SpringEasing))
        return [{startPoint: 0, endPoint: 1, easing, fromOffset: 0, toOffset: 1}];

    const {windowStart, windowEnd} = easing;
    const [low, high] = windowStart <= windowEnd ? [windowStart, windowEnd] : [windowEnd, windowStart];
    const knots = splineOf(easing);
    return knots.slice(1).flatMap((knot, index): CurveSegment[] => {
        const previous = knots[index]!;
        const coveredStart = Math.max(previous.point, low);
        const coveredEnd = Math.min(knot.point, high);
        if (coveredEnd <= coveredStart) return [];

        const [entry, exit] = windowStart <= windowEnd ? [coveredStart, coveredEnd] : [coveredEnd, coveredStart];
        const knotPointOf = (input: number) => invLerp(previous.point, knot.point, input);
        return [{
            startPoint: invLerp(windowStart, windowEnd, entry),
            endPoint: invLerp(windowStart, windowEnd, exit),
            easing: (knot.easing ?? linear).segment(knotPointOf(entry), knotPointOf(exit)),
            fromOffset: previous.offset,
            toOffset: knot.offset
        }];
    }).sort((first, second) => first.startPoint - second.startPoint);
}

const splinesBySpring = new WeakMap<DampedSpring, Map<Seconds, Spline>>();

/** Fitted once per spring and duration, whatever the window. */
function splineOf(easing: SpringEasing): Spline {
    const splinesByDuration = getOrInsertComputed(splinesBySpring, easing.spring, () => new Map());
    return getOrInsertComputed(splinesByDuration, easing.duration, () => SpringSplineFitter.fit(easing));
}

function splitAtTurningPoints(segment: CurveSegment): CurveSegment[] {
    const boundaries = [0, ...segment.easing.turningPoints(), 1];
    return boundaries.slice(1).map((end, index) => {
        const start = boundaries[index]!;
        return {
            ...segment,
            startPoint: lerp(segment.startPoint, segment.endPoint, start),
            endPoint: lerp(segment.startPoint, segment.endPoint, end),
            easing: segment.easing.segment(start, end)
        };
    });
}

/**
 * Between two passes of stops, the curve segment's value runs linearly with its offset, so it eases between their values;
 * a piece that splits further takes the values between them.
 */
function splitAtStops({startPoint, endPoint, easing, fromOffset, toOffset}: CurveSegment, scale: NativeEffectScale): KeyframedPiece[] {
    const offsetOf = (eased: Offset) => lerp(fromOffset, toOffset, eased);
    const startEased = easing.startValue;
    const endEased = easing.endValue;
    const lowest = Math.min(offsetOf(startEased), offsetOf(endEased));
    const highest = Math.max(offsetOf(startEased), offsetOf(endEased));
    const crossings = scale.stopOffsets
        .filter(offset => offset > lowest && offset < highest)
        .flatMap(offset => {
            const eased = invLerp(fromOffset, toOffset, offset);
            const [point] = easing.inversesAt(eased);
            return point === undefined ? [] : [{point, eased, offset}];
        })
        .sort((first, second) => first.point - second.point);
    const bounds = [
        {point: 0, eased: startEased, offset: offsetOf(startEased)},
        ...crossings,
        {point: 1, eased: endEased, offset: offsetOf(endEased)}
    ];

    return bounds.slice(1).flatMap((end, index) => {
        const start = bounds[index]!;
        if (end.point <= start.point) return [];

        const segmentPointOf = (piecePoint: number) => lerp(startPoint, endPoint, lerp(start.point, end.point, piecePoint));
        const valueAt = (pieceOffset: Offset) => scale.valueAt(lerp(start.offset, end.offset, pieceOffset));
        const pieces = nativePiecesOf(easing.segment(start.point, end.point), start.eased, end.eased);
        return pieces.map((piece, pieceIndex): KeyframedPiece => {
            const previous = pieces[pieceIndex - 1] ?? {point: 0, offset: 0};
            return {
                startPoint: segmentPointOf(previous.point),
                endPoint: segmentPointOf(piece.point),
                startValue: valueAt(previous.offset),
                endValue: valueAt(piece.offset),
                ...(piece.easing && {easing: piece.easing})
            };
        });
    });
}

/** A piece of a split easing, rescaled to 0–1, ending at `point` where the whole runs `offset` of the way. */
interface NativePiece {
    point: number;
    offset: Offset;
    easing?: NativeEasing;
}

/** The window as native easings that run from `startEased` to `endEased`, which steps only reach as they jump past them. */
function nativePiecesOf(easing: Easing, startEased: Offset, endEased: Offset): NativePiece[] {
    if (startEased === endEased || easing instanceof LinearEasing) return [{point: 1, offset: 1}];
    if (easing instanceof CubicBezierEasing) return cubicBezierPiecesOf(easing);
    if (easing instanceof StepsEasing) return [{point: 1, offset: 1, easing: stepsEasingOf(easing, startEased, endEased)}];
    throw new Error("A spring's window must be fitted before it's made native.");
}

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
        const start = forwardPieces[index - 1] ?? {point: 0, offset: 0};
        const [x1, y1, x2, y2] = piece.params;
        return {point: 1 - start.point, offset: 1 - start.offset, params: [1 - x2, 1 - y2, 1 - x1, 1 - y1]};
    }).reverse();
    return pieces.map(({point, offset, params}) => ({point, offset, easing: {type: 'cubic-bezier', params}}));
}

interface StretchedPiece {
    point: number;
    offset: Offset;
    params: CubicBezierEasingParams;
}

/**
 * The curve as one piece, or as two when stretching it would push its handles outside the 0–1 time range.
 * That only happens to a piece that contains the point where time moves slowest, and splitting there always fixes it.
 */
function stretchedPiecesOf(curve: CubicBezier): StretchedPiece[] {
    const [x1, , x2] = stretchedParamsOf(curve);
    const inflection = curve.inflectionParameter('x');
    const fitsInTime = isWithinTime(x1) && isWithinTime(x2);
    const parts = fitsInTime || inflection === undefined || inflection <= 0 || inflection >= 1 ? [curve] : curve.splitAt(inflection);
    const clampToTime = (x: number) => clamp(x, 0, 1);
    return parts.map(part => {
        const [x1, y1, x2, y2] = stretchedParamsOf(part);
        return {
            point: invLerp(curve.start.x, curve.end.x, part.end.x),
            offset: invLerp(curve.start.y, curve.end.y, part.end.y),
            params: [clampToTime(x1), y1, clampToTime(x2), y2]
        };
    });
}

function isWithinTime(x: number): boolean {
    return x >= -ROUNDING_TOLERANCE && x <= 1 + ROUNDING_TOLERANCE;
}

/** The control points of the curve stretched to run from (0, 0) to (1, 1). */
function stretchedParamsOf(curve: CubicBezier): CubicBezierEasingParams {
    const {start, end} = curve;
    const stretch = ({x, y}: { x: number; y: number }) => [invLerp(start.x, end.x, x), invLerp(start.y, end.y, y)] as const;
    return [...stretch(curve.control1), ...stretch(curve.control2)];
}

/** The window's levels as a `linear()` with hard jumps, or the steps themselves when the window is the whole easing and runs 0 to 1. */
function stepsEasingOf(easing: StepsEasing, startEased: Offset, endEased: Offset): NativeEasing {
    if (easing.isWhole && startEased === 0 && endEased === 1) return {type: 'steps', params: easing.params};

    const bounds = [0, ...easing.jumpPoints(), 1];
    const points: LinearPoint[] = [{input: 0, output: 0}];
    bounds.slice(1).forEach((end, index) => {
        const start = bounds[index]!;
        const level = invLerp(startEased, endEased, easing.at((start + end) / 2));
        points.push({input: start, output: level}, {input: end, output: level});
    });
    points.push({input: 1, output: 1});
    return {type: 'linear-points', points: points.filter((point, index) => {
        const previous = points[index - 1];
        return !previous || previous.input !== point.input || previous.output !== point.output;
    })};
}
