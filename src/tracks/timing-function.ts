import type {Easing} from "../easing.ts";
import type {Oscillation} from "../playback-options.ts";
import type {Offset, Progress} from "../types.ts";
import {clamp} from "../utils/math.ts";

/** A function of progress that gives an offset on the value axis, defined from `domainStart` up to, but not at, `domainEnd`. */
export interface TimingFunction {
    /** The offset at `progress`; `undefined` outside its domain. */
    at(progress: Progress): Offset | undefined;
    /** Where it starts being defined; `-Infinity` when it's defined all the way before. */
    readonly domainStart: Progress;
    /** Where it stops being defined; `Infinity` when it's defined all the way after. */
    readonly domainEnd: Progress;
    /** The first progress, from where it starts, at which it gives `offset`; `undefined` where it never does. */
    firstInverseAt(offset: Offset): Progress | undefined;
}

/** How an iterated timing function repeats its iteration, in progress. */
export interface NormalizedRepetition {
    /** How many iterations follow its first; 0 plays it once, and `Infinity` repeats it forever. */
    repeatCount: number;
    /** How long it holds between iterations. */
    repeatDelay: Progress;
    /** Without it, every repeat starts over. */
    oscillation?: Oscillation | undefined;
}

/** Whether an iterated timing function holds before it starts and after it ends, where its easing shows in each iteration, and where it's cut. */
export interface IteratedTimingFunctionOptions {
    /** Whether it holds what it shows first before it starts. */
    holdsBefore: boolean;
    /** Whether it holds what it shows last once it ends. */
    holdsAfter: boolean;
    /** The offset at which what it runs starts showing in an iteration: 0 for an item, and where a group's first entry starts for a group. */
    visibleStart?: Offset;
    /** The offset at which what it runs stops showing in an iteration: 1 for an item, and where a group's last entry ends for a group. */
    visibleEnd?: Offset;
    /** Where it stops, even partway through an iteration: an entry that repeats forever is cut where the group it's in ends. */
    cut?: Progress;
}

/**
 * An easing played over iterations: once, or repeated after each repeat delay, every other iteration flipped by its oscillation,
 * played backwards by `'time'` and mirrored by `'values'`. Progress 0 is where its first iteration starts, and 1 where that iteration ends.
 * What it runs shows from offset `visibleStart` to `visibleEnd` of each iteration. It holds what an iteration shows last until what the next one shows starts,
 * through the iteration's end, any repeat delay and the next one's start, and, as its options say, what it shows first before it starts
 * and what it shows last once it ends.
 */
export class IteratedTimingFunction implements TimingFunction {
    readonly repeatCount: number;
    readonly repeatDelay: Progress;
    readonly oscillation: Oscillation | undefined;
    readonly holdsBefore: boolean;
    readonly holdsAfter: boolean;
    readonly visibleStart: Offset;
    readonly visibleEnd: Offset;
    readonly cut: Progress;
    #start?: Progress;
    #end?: Progress;

    constructor(
        readonly easing: Easing,
        {repeatCount, repeatDelay, oscillation}: NormalizedRepetition,
        {holdsBefore, holdsAfter, visibleStart = 0, visibleEnd = 1, cut = Infinity}: IteratedTimingFunctionOptions
    ) {
        this.repeatCount = repeatCount;
        this.repeatDelay = repeatDelay;
        this.oscillation = oscillation;
        this.holdsBefore = holdsBefore;
        this.holdsAfter = holdsAfter;
        this.visibleStart = visibleStart;
        this.visibleEnd = visibleEnd;
        this.cut = cut;
    }

    at(progress: Progress): Offset | undefined {
        const {start, end} = this;
        if ((progress < start && !this.holdsBefore) || (progress >= end && !this.holdsAfter)) return undefined;
        return this.#heldOffsetAt(clamp(progress, start, end));
    }

    /**
     * The first progress, from where it starts, at which it gives `offset`: in its first iteration, or else in its second,
     * past which every iteration gives what one of those two gives. What it holds before it starts doesn't count.
     */
    firstInverseAt(offset: Offset): Progress | undefined {
        for (let index = 0; index <= Math.min(this.lastIndex, 1); index++) {
            const [from, until] = this.#pointsShownIn(index);
            const iterationStart = this.iterationStartOf(index);
            const progresses = this.easing.inversesAt(this.mirrors(index) ? 1 - offset : offset)
                .filter(point => point >= from && point <= until)
                .map(point => iterationStart + (this.reverses(index) ? 1 - point : point))
                .filter(progress => progress <= this.end);
            if (progresses.length) return Math.min(...progresses);
        }
        return undefined;
    }

    /** `-Infinity` when it holds before, and where it starts showing otherwise. */
    get domainStart(): Progress {
        return this.holdsBefore ? -Infinity : this.start;
    }

    /** `Infinity` when it holds after or never ends, and where it stops showing otherwise. */
    get domainEnd(): Progress {
        return this.holdsAfter ? Infinity : this.end;
    }

    /** Where it starts showing: where what its first iteration shows starts. */
    get start(): Progress {
        return this.#start ??= this.iterationStartOf(0) + this.windowOf(0)[0];
    }

    /** Where it stops showing, unless it holds after: where what its last iteration shows ends, or where it's cut; `Infinity` when it never ends. */
    get end(): Progress {
        return this.#end ??= this.lastIndex === Infinity
            ? this.cut
            : Math.min(this.cut, this.iterationStartOf(this.lastIndex) + this.windowOf(this.lastIndex)[1]);
    }

    /** How far apart its iterations start: an iteration and its repeat delay. */
    get #period(): Progress {
        return 1 + this.repeatDelay;
    }

    /** The index of its last iteration: its repeat count, or, when it's cut, the iteration it's cut in, the earlier one where it's cut where one starts; `Infinity` when it never ends. */
    get lastIndex(): number {
        if (this.cut === Infinity) return this.repeatCount;
        return Math.min(this.repeatCount, Math.max(0, Math.ceil(this.cut / this.#period) - 1));
    }

    /** Where its iteration at `index` starts. */
    iterationStartOf(index: number): Progress {
        return index * this.#period;
    }

    /** The index of the iteration at `progress`, or of the one before it in a repeat delay: the first before it starts, and the last after it ends. */
    iterationIndexAt(progress: Progress): number {
        return clamp(Math.floor(progress / this.#period), 0, this.lastIndex);
    }

    /** Whether its iteration at `index` plays backwards. */
    reverses(index: number): boolean {
        return this.oscillation === 'time' && index % 2 === 1;
    }

    /** Whether its iteration at `index` mirrors its offsets, from 1 to 0. */
    mirrors(index: number): boolean {
        return this.oscillation === 'values' && index % 2 === 1;
    }

    /** Where what it runs shows in its iteration at `index`, from where the iteration starts; reversed with a reversed iteration. */
    windowOf(index: number): readonly [Progress, Progress] {
        const [from, until] = this.#pointsShownIn(index);
        return this.reverses(index) ? [1 - until, 1 - from] : [from, until];
    }

    /**
     * The offset at `progress`, from where it starts to where it ends: what the iteration there shows,
     * or, where it shows nothing, what it showed last, or what the iteration before it showed last.
     */
    #heldOffsetAt(progress: Progress): Offset {
        const indexThere = this.iterationIndexAt(progress);
        const elapsed = progress - this.iterationStartOf(indexThere);
        const showsNothingYet = indexThere > 0 && elapsed < this.windowOf(indexThere)[0];
        const index = showsNothingYet ? indexThere - 1 : indexThere;
        const [from, until] = this.#pointsShownIn(index);
        const point = showsNothingYet
            ? (this.reverses(index) ? from : until)
            : clamp(this.reverses(index) ? 1 - elapsed : elapsed, from, until);

        const offset = easedAt(this.easing, point);
        return this.mirrors(index) ? 1 - offset : offset;
    }

    /**
     * Where what it runs shows in its iteration at `index`, as points of its easing, whichever way the iteration plays it:
     * where the easing reaches `visibleStart` and `visibleEnd`, or, in a mirrored iteration, where it reaches their mirrored offsets.
     */
    #pointsShownIn(index: number): readonly [Progress, Progress] {
        const [start, end] = this.mirrors(index) ? [1 - this.visibleEnd, 1 - this.visibleStart] : [this.visibleStart, this.visibleEnd];
        if (start === 0 && end === 1) return [0, 1];
        return [this.easing.inversesAt(start)[0] ?? 0, this.easing.inversesAt(end).at(-1) ?? 1];
    }
}

/** The easing's value at `point`: its start value at 0 or before, and its end value at 1 or after, where it's there at once. */
function easedAt(easing: Easing, point: Progress): Offset {
    if (point <= 0) return easing.startValue;
    if (point >= 1) return easing.endValue;
    return easing.at(point);
}
