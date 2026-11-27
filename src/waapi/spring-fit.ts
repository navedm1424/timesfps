import type {Progress, Seconds} from "../types.ts";
import {lerp, peakOf, rootsAcross} from "../utils/math.ts";
import {PRECISION} from "../constants.ts";
import {CubicBezierEasing, type SpringEasing} from "../easing.ts";

/** Keyed by the offset at which the spring is broken; `easing` leads from the previous point. */
export type Spline = {
    [offset: number]: {
        progress: Progress;
        easing?: CubicBezierEasing;
    };
};

const maxSplitDepth = 12;
const gapSamples = 32;
const handleScanSteps = 256;

/** A moment on the spring that a fitted segment starts or ends at; its two slopes differ only where the closing gap starts closing. */
interface SpringKnot {
    time: Seconds;
    progress: Progress;
    slopeBefore: number;
    slopeAfter: number;
    acceleration: number;
}

/** How far a segment's handles reach in time from its start and its end, each along the spring's slope there. */
type Handles = readonly [from: Seconds, to: Seconds];

/** A segment's easing, with the largest gap between it and the spring. */
interface MeasuredEasing {
    easing: CubicBezierEasing;
    gap: Progress;
}

/** What one end of a segment asks of its handle `h` to match the spring's curvature there: `(3/2)·acceleration·h² = otherAboveTangent − slopeChange·otherHandle`. */
interface CurvatureCondition {
    acceleration: number;
    /** How far the segment's other end lies above the line of this end's slope. */
    otherAboveTangent: Progress;
}

/**
 * Fits cubic Bézier segments to the whole of a spring easing, each matching the spring's slope and curvature at both ends
 * (de Boor, Höllig and Sabin's geometric Hermite curves), so neither the velocity nor the acceleration jumps where two meet.
 * It starts with a segment between each pair of neighbors among the ends, the turning times and the inflection times.
 */
export class SpringSplineFitter {
    private readonly spline: Spline = {0: {progress: 0}};

    private constructor(private readonly easing: SpringEasing) {}

    static fit(easing: SpringEasing): Spline {
        const fitter = new SpringSplineFitter(easing);
        const {turningTimes, inflectionTimes, duration} = easing;
        const innerTimes = [...turningTimes, ...inflectionTimes].sort((first, second) => first - second);
        const knots = [
            {...fitter.knotAt(0), progress: 0},
            ...innerTimes.map(time => fitter.knotAt(time)),
            {...fitter.knotAt(duration), progress: 1}
        ];
        knots.slice(1).forEach((knot, index) => fitter.fitStretch(knots[index]!, knot, 0));
        return fitter.spline;
    }

    /**
     * Halves the stretch until its closest curvature-matching easing follows the spring within `PRECISION`.
     * At the depth limit, a stretch without one takes the easing whose handles are each a third of its span.
     */
    private fitStretch(from: SpringKnot, to: SpringKnot, depth: number): void {
        const closest = this.closestMatchingEasing(from, to);
        const followsSpring = closest !== undefined && closest.gap <= PRECISION;
        if (!followsSpring && depth < maxSplitDepth) {
            const middle = this.knotAt((from.time + to.time) / 2);
            this.fitStretch(from, middle, depth + 1);
            this.fitStretch(middle, to, depth + 1);
            return;
        }
        const third = (to.time - from.time) / 3;
        const easing = closest?.easing ?? SpringSplineFitter.easingBetween(from, to, [third, third]);
        this.spline[to.time / this.easing.duration] = {progress: to.progress, easing};
    }

    /** Of the easings that match the spring's curvature at both ends of the stretch, the one closest to the spring. */
    private closestMatchingEasing(from: SpringKnot, to: SpringKnot): MeasuredEasing | undefined {
        const candidates = SpringSplineFitter.curvatureMatchingHandles(from, to).map((handles): MeasuredEasing => {
            const easing = SpringSplineFitter.easingBetween(from, to, handles);
            return {easing, gap: this.largestGapBetween(from, to, easing)};
        });
        return candidates.sort((first, second) => first.gap - second.gap)[0];
    }

    /**
     * Every pair of handles, each within the stretch's span so it stays a CSS easing, that gives the segment the spring's curvature at both ends.
     * With `a` the acceleration, `s` the slope and `Δt`, `Δp` the stretch's span and rise, the handles `h₀`, `h₁` must meet
     * `(3/2)·a₀·h₀² = Δp − s₀·Δt − (s₁ − s₀)·h₁` and `(3/2)·a₁·h₁² = s₁·Δt − Δp − (s₁ − s₀)·h₀`.
     */
    private static curvatureMatchingHandles(from: SpringKnot, to: SpringKnot): Handles[] {
        const span = to.time - from.time;
        const rise = to.progress - from.progress;
        const slopeChange = to.slopeBefore - from.slopeAfter;
        const fromCondition = {acceleration: from.acceleration, otherAboveTangent: rise - from.slopeAfter * span};
        const toCondition = {acceleration: to.acceleration, otherAboveTangent: to.slopeBefore * span - rise};

        // Deriving the handle of the end that curves more keeps it from dividing by an acceleration near 0.
        const handlePairs = Math.abs(from.acceleration) >= Math.abs(to.acceleration)
            ? SpringSplineFitter.matchingHandlePairs(toCondition, fromCondition, slopeChange, span).map(([toHandle, fromHandle]): Handles => [fromHandle, toHandle])
            : SpringSplineFitter.matchingHandlePairs(fromCondition, toCondition, slopeChange, span);
        return handlePairs.filter(handles => handles.every(handle => handle > 0 && handle <= span));
    }

    /** The handles that meet both conditions: the derived end's handle follows from the scanned one, which is scanned across the span for where its own condition holds. */
    private static matchingHandlePairs(scanned: CurvatureCondition, derived: CurvatureCondition, slopeChange: number, span: Seconds): [scanned: Seconds, derived: Seconds][] {
        // NaN where the derived handle would have to be the square root of a negative number: there's no such handle.
        const derivedHandleFor = (scannedHandle: Seconds) => Math.sqrt((derived.otherAboveTangent - slopeChange * scannedHandle) / (1.5 * derived.acceleration));
        const mismatchFor = (scannedHandle: Seconds) =>
            1.5 * scanned.acceleration * scannedHandle ** 2 - scanned.otherAboveTangent + slopeChange * derivedHandleFor(scannedHandle);
        const scannedHandles = Array.from({length: handleScanSteps + 1}, (_, step) => span * step / handleScanSteps);
        return rootsAcross(mismatchFor, scannedHandles).map(scannedHandle => [scannedHandle, derivedHandleFor(scannedHandle)]);
    }

    /** The easing from one knot to the next, in that stretch's own 0–1 units, along the spring's slope at both ends. */
    private static easingBetween(from: SpringKnot, to: SpringKnot, [fromHandle, toHandle]: Handles): CubicBezierEasing {
        const span = to.time - from.time;
        const rise = to.progress - from.progress;
        return CubicBezierEasing.of(
            fromHandle / span,
            from.slopeAfter * fromHandle / rise,
            1 - toHandle / span,
            1 - to.slopeBefore * toHandle / rise
        );
    }

    /** The largest gap between the easing, laid over the stretch, and the spring: each peak among the samples, searched around for its height. */
    private largestGapBetween(from: SpringKnot, to: SpringKnot, easing: CubicBezierEasing): Progress {
        const {curve} = easing;
        const gapAt = (parameter: number) => {
            const time = lerp(from.time, to.time, curve.coordinateAt('x', parameter));
            const progress = lerp(from.progress, to.progress, curve.coordinateAt('y', parameter));
            return Math.abs(progress - this.easing.progressAtTime(time));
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

    private knotAt(time: Seconds): SpringKnot {
        const {easing} = this;
        return {
            time,
            progress: easing.progressAtTime(time),
            slopeBefore: easing.slopeAtTime(time),
            slopeAfter: easing.slopeAfterTime(time),
            acceleration: easing.accelerationAtTime(time)
        };
    }
}
