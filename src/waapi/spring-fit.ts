import {PRECISION} from "../constants.ts";
import {CubicBezierEasing, type SpringEasing} from "../easing.ts";
import type {Offset, Seconds} from "../types.ts";
import {lerp, peakOf, rootsAcross} from "../utils/math.ts";

/** A point of the spring's easing at which its spline is broken, with its offset there; `easing` leads from the knot before it. */
export interface SplineKnot {
    point: number;
    offset: Offset;
    easing?: CubicBezierEasing;
}

/** Its knots in order, from point 0 to point 1. */
export type Spline = readonly SplineKnot[];

const maxSplitDepth = 12;
const gapSamples = 32;
const handleScanSteps = 256;

/** A moment on the spring that a fitted segment starts or ends at; its two slopes differ only where the closing gap starts closing. */
interface SpringKnot {
    time: Seconds;
    offset: Offset;
    slopeBefore: number;
    slopeAfter: number;
    acceleration: number;
}

/** How far a segment's handles reach in time from its start and its end, each along the spring's slope there. */
type Handles = readonly [from: Seconds, to: Seconds];

/** A segment's easing, with the largest gap between it and the spring. */
interface MeasuredEasing {
    easing: CubicBezierEasing;
    gap: Offset;
}

/** What one end of a segment asks of its handle `h` to match the spring's curvature there: `(3/2)·acceleration·h² = otherAboveTangent − slopeChange·otherHandle`. */
interface CurvatureCondition {
    acceleration: number;
    /** How far the segment's other end lies above the line of this end's slope. */
    otherAboveTangent: Offset;
}

/**
 * Fits cubic Bézier segments to the whole of a spring easing, each matching the spring's slope and curvature at both ends
 * (de Boor, Höllig and Sabin's geometric Hermite curves), so neither the velocity nor the acceleration jumps where two meet.
 * It starts with a segment between each pair of neighbors among the ends, the turning times and the inflection times.
 */
export class SpringSplineFitter {
    readonly #easing: SpringEasing;
    /** Its knots so far, in order: each stretch is fitted after the ones before it. */
    readonly #spline: SplineKnot[] = [{point: 0, offset: 0}];

    private constructor(easing: SpringEasing) {
        this.#easing = easing;
    }

    static fit(easing: SpringEasing): Spline {
        const fitter = new SpringSplineFitter(easing);
        const {turningTimes, inflectionTimes, duration} = easing;
        const innerTimes = [...turningTimes, ...inflectionTimes].sort((first, second) => first - second);
        const knots = [
            {...fitter.#knotAt(0), offset: 0},
            ...innerTimes.map(time => fitter.#knotAt(time)),
            {...fitter.#knotAt(duration), offset: 1}
        ];
        knots.slice(1).forEach((knot, index) => fitter.#fitStretch(knots[index]!, knot, 0));
        return fitter.#spline;
    }

    /**
     * Halves the stretch until its closest curvature-matching easing follows the spring within `PRECISION`.
     * At the depth limit, a stretch without one takes the easing whose handles are each a third of its span.
     */
    #fitStretch(from: SpringKnot, to: SpringKnot, depth: number): void {
        const closest = this.#closestMatchingEasing(from, to);
        const followsSpring = closest !== undefined && closest.gap <= PRECISION;
        if (!followsSpring && depth < maxSplitDepth) {
            const middle = this.#knotAt((from.time + to.time) / 2);
            this.#fitStretch(from, middle, depth + 1);
            this.#fitStretch(middle, to, depth + 1);
            return;
        }
        const third = (to.time - from.time) / 3;
        const easing = closest?.easing ?? SpringSplineFitter.#easingBetween(from, to, [third, third]);
        this.#spline.push({point: to.time / this.#easing.duration, offset: to.offset, easing});
    }

    /** Of the easings that match the spring's curvature at both ends of the stretch, the one closest to the spring. */
    #closestMatchingEasing(from: SpringKnot, to: SpringKnot): MeasuredEasing | undefined {
        const candidates = SpringSplineFitter.#curvatureMatchingHandles(from, to).map((handles): MeasuredEasing => {
            const easing = SpringSplineFitter.#easingBetween(from, to, handles);
            return {easing, gap: this.#calcLargestGap(from, to, easing)};
        });
        return candidates.sort((first, second) => first.gap - second.gap)[0];
    }

    /**
     * Every pair of handles, each within the stretch's span so it stays a CSS easing, that gives the segment the spring's curvature at both ends.
     * With `a` the acceleration, `s` the slope and `Δt`, `Δp` the stretch's span and rise, the handles `h₀`, `h₁` must meet
     * `(3/2)·a₀·h₀² = Δp − s₀·Δt − (s₁ − s₀)·h₁` and `(3/2)·a₁·h₁² = s₁·Δt − Δp − (s₁ − s₀)·h₀`.
     */
    static #curvatureMatchingHandles(from: SpringKnot, to: SpringKnot): Handles[] {
        const span = to.time - from.time;
        const rise = to.offset - from.offset;
        const slopeChange = to.slopeBefore - from.slopeAfter;
        const fromCondition = {acceleration: from.acceleration, otherAboveTangent: rise - from.slopeAfter * span};
        const toCondition = {acceleration: to.acceleration, otherAboveTangent: to.slopeBefore * span - rise};

        // Deriving the handle of the end that curves more keeps it from dividing by an acceleration near 0.
        const handlePairs = Math.abs(from.acceleration) >= Math.abs(to.acceleration)
            ? SpringSplineFitter.#matchingHandlePairs(toCondition, fromCondition, slopeChange, span).map(([toHandle, fromHandle]): Handles => [fromHandle, toHandle])
            : SpringSplineFitter.#matchingHandlePairs(fromCondition, toCondition, slopeChange, span);
        return handlePairs.filter(handles => handles.every(handle => handle > 0 && handle <= span));
    }

    /** The handles that meet both conditions: the derived end's handle follows from the scanned one, which is scanned across the span for where its own condition holds. */
    static #matchingHandlePairs(scanned: CurvatureCondition, derived: CurvatureCondition, slopeChange: number, span: Seconds): [scanned: Seconds, derived: Seconds][] {
        // NaN where the derived handle would have to be the square root of a negative number: there's no such handle.
        const calcDerivedHandle = (scannedHandle: Seconds) => Math.sqrt((derived.otherAboveTangent - slopeChange * scannedHandle) / (1.5 * derived.acceleration));
        const calcMismatch = (scannedHandle: Seconds) =>
            1.5 * scanned.acceleration * scannedHandle ** 2 - scanned.otherAboveTangent + slopeChange * calcDerivedHandle(scannedHandle);
        const scannedHandles = Array.from({length: handleScanSteps + 1}, (_, step) => span * step / handleScanSteps);
        return rootsAcross(calcMismatch, scannedHandles).map(scannedHandle => [scannedHandle, calcDerivedHandle(scannedHandle)]);
    }

    /** The easing from one knot to the next, in that stretch's own 0–1 units, along the spring's slope at both ends. */
    static #easingBetween(from: SpringKnot, to: SpringKnot, [fromHandle, toHandle]: Handles): CubicBezierEasing {
        const span = to.time - from.time;
        const rise = to.offset - from.offset;
        return CubicBezierEasing.of(
            fromHandle / span,
            from.slopeAfter * fromHandle / rise,
            1 - toHandle / span,
            1 - to.slopeBefore * toHandle / rise
        );
    }

    /** The largest gap between the easing, laid over the stretch, and the spring: each peak among the samples, searched around for its height. */
    #calcLargestGap(from: SpringKnot, to: SpringKnot, easing: CubicBezierEasing): Offset {
        const {curve} = easing;
        const gapAt = (parameter: number) => {
            const time = lerp(from.time, to.time, curve.coordinateAt('x', parameter));
            const offset = lerp(from.offset, to.offset, curve.coordinateAt('y', parameter));
            return Math.abs(offset - this.#easing.progressAtTime(time));
        };
        const gaps = Array.from({length: gapSamples + 1}, (_, sample) => gapAt(sample / gapSamples));
        let largestGap = 0;
        for (let sample = 1; sample < gapSamples; sample++) {
            if (gaps[sample]! < gaps[sample - 1]! || gaps[sample]! < gaps[sample + 1]!) continue;
            // With two peaks around the sample, the search may settle on the lower one.
            largestGap = Math.max(largestGap, gaps[sample]!, peakOf(gapAt, (sample - 1) / gapSamples, (sample + 1) / gapSamples));
        }
        return largestGap;
    }

    #knotAt(time: Seconds): SpringKnot {
        const easing = this.#easing;
        return {
            time,
            offset: easing.progressAtTime(time),
            slopeBefore: easing.slopeAtTime(time),
            slopeAfter: easing.slopeAfterTime(time),
            acceleration: easing.accelerationAtTime(time)
        };
    }
}
