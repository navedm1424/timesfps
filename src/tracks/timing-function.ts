import type {Easing} from "../easing.ts";
import type {Oscillation} from "../playback-options.ts";
import type {Offset, Progress} from "../types.ts";
import {clamp} from "../utils/math.ts";

/**
 * What a track entry runs over its progress: its easing over one iteration, carried past it by its extension.
 * Progress 0 is where its first iteration starts, and 1 where that iteration ends; each later iteration follows its repeat delay.
 */
export class TimingFunction {
    constructor(readonly easing: Easing, readonly extension: Extension) {}

    /** The offset at `progress`; `undefined` where it shows nothing. */
    at(progress: Progress): Offset | undefined {
        return this.extension.offsetAt(this.easing, progress);
    }

    /** Where it starts showing. */
    get start(): Progress {
        return this.extension.startOf(this.easing);
    }

    /** Where it stops showing, unless it holds after; `Infinity` when it never does. */
    get end(): Progress {
        return this.extension.endOf(this.easing);
    }

    /** Where it starts being defined: `-Infinity` when it holds before, and where it starts showing otherwise. */
    get domainStart(): Progress {
        return this.extension.holdsBefore ? -Infinity : this.start;
    }

    /** Where it stops being defined: `Infinity` when it holds after or never ends, and where it stops showing otherwise. */
    get domainEnd(): Progress {
        return this.extension.holdsAfter ? Infinity : this.end;
    }

    /** Where its first iteration first reaches `offset`; outside 0–1, or where it never reaches it, the nearer end. */
    firstProgressAt(offset: Offset): Progress {
        return this.easing.inversesAt(offset)[0] ?? clamp(offset, 0, 1);
    }
}

/** Whether an extension holds before it starts and after it ends, and where what it extends shows in each iteration. */
export interface ExtensionOptions {
    /** Whether it holds what it shows first before it starts. */
    holdsBefore: boolean;
    /** Whether it holds what it shows last once it ends. */
    holdsAfter: boolean;
    /** The offset at which what it extends starts showing in an iteration: 0 for an item, and where a group's first entry starts for a group. */
    visibleStart?: Offset;
    /** The offset at which what it extends stops showing in an iteration: 1 for an item, and where a group's last entry ends for a group. */
    visibleEnd?: Offset;
}

/**
 * How a timing function carries its easing past its one iteration: its iterations, and what it holds before them, between them and after them.
 * What it extends shows from offset `visibleStart` to `visibleEnd` of each iteration. It holds what an iteration shows last until what the next one shows starts,
 * through the iteration's end, any repeat delay and the next one's start, and, as its options say, what it shows first before it starts
 * and what it shows last once it ends.
 */
export abstract class Extension {
    readonly holdsBefore: boolean;
    readonly holdsAfter: boolean;
    readonly visibleStart: Offset;
    readonly visibleEnd: Offset;

    protected constructor({holdsBefore, holdsAfter, visibleStart = 0, visibleEnd = 1}: ExtensionOptions) {
        this.holdsBefore = holdsBefore;
        this.holdsAfter = holdsAfter;
        this.visibleStart = visibleStart;
        this.visibleEnd = visibleEnd;
    }

    /** The index of its last iteration; `Infinity` when it never ends. */
    abstract get lastIndex(): number;

    /** Where its iteration at `index` starts. */
    abstract iterationStartOf(index: number): Progress;

    /** The index of the iteration at `progress`, or of the one before it in a repeat delay: the first before it starts, and the last after it ends. */
    abstract iterationIndexAt(progress: Progress): number;

    /** Whether its iteration at `index` plays backwards. */
    abstract reverses(index: number): boolean;

    /** Whether its iteration at `index` mirrors its offsets, from 1 to 0. */
    abstract mirrors(index: number): boolean;

    /** Where it stops, even partway through an iteration; `Infinity` unless it's cut. */
    abstract get cut(): Progress;

    /** Where what it extends shows in its iteration at `index`, from where the iteration starts, with the iteration's easing `easing`; reversed with a reversed iteration. */
    windowOf(easing: Easing, index: number): readonly [Progress, Progress] {
        const [from, until] = this.pointsShownIn(easing, index);
        return this.reverses(index) ? [1 - until, 1 - from] : [from, until];
    }

    /** Where it starts showing, with the easing `easing`. */
    startOf(easing: Easing): Progress {
        return this.iterationStartOf(0) + this.windowOf(easing, 0)[0];
    }

    /** Where it stops showing, unless it holds after, with the easing `easing`: where what its last iteration shows ends, or where it's cut; `Infinity` when it never ends. */
    endOf(easing: Easing): Progress {
        const last = this.lastIndex;
        if (last === Infinity) return this.cut;
        return Math.min(this.cut, this.iterationStartOf(last) + this.windowOf(easing, last)[1]);
    }

    /** The offset `easing`, extended, gives at `progress`; `undefined` before it starts and once it ends, unless it holds there. */
    offsetAt(easing: Easing, progress: Progress): Offset | undefined {
        const start = this.startOf(easing);
        const end = this.endOf(easing);
        if ((progress < start && !this.holdsBefore) || (progress >= end && !this.holdsAfter)) return undefined;
        return this.heldOffsetAt(easing, clamp(progress, start, end));
    }

    /**
     * The offset `easing`, extended, gives at `progress`, from where it starts to where it ends: what the iteration there shows,
     * or, where it shows nothing, what it showed last, or what the iteration before it showed last.
     */
    private heldOffsetAt(easing: Easing, progress: Progress): Offset {
        const indexThere = this.iterationIndexAt(progress);
        const elapsed = progress - this.iterationStartOf(indexThere);
        const showsNothingYet = indexThere > 0 && elapsed < this.windowOf(easing, indexThere)[0];
        const index = showsNothingYet ? indexThere - 1 : indexThere;
        const [from, until] = this.pointsShownIn(easing, index);
        const point = showsNothingYet
            ? (this.reverses(index) ? from : until)
            : clamp(this.reverses(index) ? 1 - elapsed : elapsed, from, until);

        const offset = easedAt(easing, point);
        return this.mirrors(index) ? 1 - offset : offset;
    }

    /**
     * Where what it extends shows in its iteration at `index`, as points of `easing`, the iteration's easing, whichever way the iteration plays it:
     * where the easing reaches `visibleStart` and `visibleEnd`, or, in a mirrored iteration, where it reaches their mirrored offsets.
     */
    private pointsShownIn(easing: Easing, index: number): readonly [number, number] {
        const [start, end] = this.mirrors(index) ? [1 - this.visibleEnd, 1 - this.visibleStart] : [this.visibleStart, this.visibleEnd];
        if (start === 0 && end === 1) return [0, 1];
        return [easing.inversesAt(start)[0] ?? 0, easing.inversesAt(end).at(-1) ?? 1];
    }
}

/** It plays its iteration once. */
export class NonRepeatingExtension extends Extension {
    constructor(options: ExtensionOptions) {
        super(options);
    }

    get lastIndex(): number {
        return 0;
    }

    iterationStartOf(): Progress {
        return 0;
    }

    iterationIndexAt(): number {
        return 0;
    }

    reverses(): boolean {
        return false;
    }

    mirrors(): boolean {
        return false;
    }

    get cut(): Progress {
        return Infinity;
    }
}

/** How a repeating extension repeats its iteration. */
export interface Repetition {
    /** How many iterations follow its first; `Infinity` repeats forever. */
    repeatCount: number;
    /** How long it holds between iterations, as a fraction of an iteration. */
    repeatDelay: number;
    /** Without it, every repeat starts over. */
    oscillation?: Oscillation | undefined;
    /** Where it stops, even partway through an iteration: an entry that repeats forever is cut where the group it's in ends. */
    cut?: Progress;
}

/** It plays its iteration, then repeats it after each repeat delay, every other iteration flipped by its oscillation: played backwards by `'time'`, and mirrored by `'values'`. */
export class RepeatingExtension extends Extension {
    readonly repeatCount: number;
    readonly repeatDelay: number;
    readonly oscillation: Oscillation | undefined;
    readonly cut: Progress;

    constructor({repeatCount, repeatDelay, oscillation, cut = Infinity}: Repetition, options: ExtensionOptions) {
        super(options);
        this.repeatCount = repeatCount;
        this.repeatDelay = repeatDelay;
        this.oscillation = oscillation;
        this.cut = cut;
    }

    /** How far apart its iterations start: an iteration and its repeat delay. */
    private get period(): Progress {
        return 1 + this.repeatDelay;
    }

    /** Its repeat count, or, when it's cut, the index of the iteration it's cut in, the earlier one where it's cut where one starts. */
    get lastIndex(): number {
        if (this.cut === Infinity) return this.repeatCount;
        return Math.min(this.repeatCount, Math.max(0, Math.ceil(this.cut / this.period) - 1));
    }

    iterationStartOf(index: number): Progress {
        return index * this.period;
    }

    iterationIndexAt(progress: Progress): number {
        return clamp(Math.floor(progress / this.period), 0, this.lastIndex);
    }

    reverses(index: number): boolean {
        return this.oscillation === 'time' && index % 2 === 1;
    }

    mirrors(index: number): boolean {
        return this.oscillation === 'values' && index % 2 === 1;
    }
}

/** The easing's value at `point`: its start value at 0 or before, and its end value at 1 or after, where it's there at once. */
function easedAt(easing: Easing, point: number): Offset {
    if (point <= 0) return easing.startValue;
    if (point >= 1) return easing.endValue;
    return easing.at(point);
}
