import type {Easing} from "../easing.ts";
import type {Oscillation} from "../playback-options.ts";
import {repeatsForever, type TrackEntry, type TrackGroup, type TrackItem} from "../tracks/track-entries.ts";
import type {Progress, Seconds} from "../types.ts";
import {clamp, invLerp} from "../utils/math.ts";
import {getOrInsertComputed} from "../utils/collections.ts";
import type {MissingValuesResolvedEntry} from "./missing-values.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";

/** What a flip flips: time, values, or both at once. */
export type Flip = Oscillation | 'both';

/** A track item's run, name and holds, with its values as a scale in place of its stops. */
type ResolvedTrackItemFields = Omit<TrackItem, 'type' | 'stops'> & { scale: NativeEffectScale };

/** A track group's run, name and holds. */
type ResolvedTrackGroupFields = Omit<TrackGroup, 'type' | 'entries'>;

/** A track entry with its missing values resolved: an item or a group. */
export type ResolvedTrackEntry = ResolvedTrackItem | ResolvedTrackGroup;

/** One iteration of an item, flipped as it plays: when it starts, and its values through its easing. */
export interface ItemIteration {
    start: Seconds;
    scale: NativeEffectScale;
    easing: Easing;
}

/**
 * An entry in a group's iteration, shown from `start` to `end` in the group's time, which is the entry's own plus `shift`.
 * Where it shows past the entry's run, it holds what the entry shows at its nearer end.
 */
export interface GroupPart {
    entry: ResolvedTrackEntry;
    start: Seconds;
    end: Seconds;
    shift: Seconds;
}

/**
 * A track item with its missing values resolved: its run through its scale, by its easing, or a flipped version of one.
 */
export class ResolvedTrackItem implements MissingValuesResolvedEntry<string> {
    declare readonly name: string | undefined;
    declare readonly start: Seconds;
    declare readonly end: Seconds;
    declare readonly iterationDuration: Seconds;
    declare readonly repeatCount: number;
    declare readonly repeatDelay: Seconds;
    declare readonly oscillate?: Oscillation;
    declare readonly easing: Easing;
    declare readonly scale: NativeEffectScale;
    declare readonly holdsBefore: boolean;
    declare readonly holdsAfter: boolean;

    /** Its scale from its end to its start, once a values-flipped iteration asks for it. */
    private valuesFlippedScale?: NativeEffectScale;

    /** `runFlip` is what it's flipped by as a whole; none for the item as it is. */
    private constructor(private readonly fields: ResolvedTrackItemFields, private readonly runFlip?: Flip) {
        Object.assign(this, fields);
    }

    /** The item, with its values as `scale`. */
    static of({type: _, stops: __, ...fields}: TrackItem, scale: NativeEffectScale): ResolvedTrackItem {
        return new ResolvedTrackItem({...fields, scale});
    }

    /** Whether it ends: it doesn't when it repeats forever. */
    get ends(): boolean {
        return !repeatsForever(this);
    }

    /** The value its first iteration starts on. */
    get startValue(): string {
        const {scale, easing} = this.iteration(0);
        return scale.valueAt(easing.startProgress);
    }

    /** The value its last iteration ends on; it must end. */
    get endValue(): string {
        if (!this.ends)
            throw new Error("A resolved track item that repeats forever never ends, so it has no end value. Check `ends` first.");
        const {scale, easing} = this.iteration(this.repeatCount);
        return scale.valueAt(easing.endProgress);
    }

    valueAt(time: Seconds): string | undefined {
        if ((time < this.start && !this.holdsBefore) || (time >= this.end && !this.holdsAfter)) return undefined;
        return this.clampedValueAt(time);
    }

    /** Its value at `time` as though it held before and after: its iteration's then, held through the repeat delay after it. */
    clampedValueAt(time: Seconds): string {
        const {start, scale, easing} = this.iteration(iterationIndexAt(this, time));
        return scale.valueAt(progressAt(easing, time - start, this.iterationDuration));
    }

    /** When its iteration at `index` starts showing: when it starts. Throws for iterations it doesn't have. */
    showsFrom(index: number): Seconds {
        requireIteration(this, index);
        return iterationStartOf(this, index);
    }

    /** When its iteration at `index` stops showing: when it ends. Throws for iterations it doesn't have. */
    showsUntil(index: number): Seconds {
        return this.showsFrom(index) + this.iterationDuration;
    }

    /** The same item flipped by `flip` as a whole: each iteration flipped by it on top of its own, in reverse order when the flip reverses order. */
    flipped(flip: Flip): ResolvedTrackItem {
        return new ResolvedTrackItem(this.fields, composedFlip(this.runFlip, flip));
    }

    /** Its iteration at `index`, flipped as it plays. Throws for iterations it doesn't have. */
    iteration(index: number): ItemIteration {
        const start = this.showsFrom(index);
        const flip = iterationFlipOf(this, index, this.runFlip);
        const scale = flipsValues(flip) ? this.valuesFlippedScale ??= this.scale.flip() : this.scale;
        return {start, scale, easing: flippedEasingOf(this.easing, flip)};
    }
}

/**
 * A repeating sequence's part of a track, with its entries' missing values resolved: its run, and the parts of its first iteration,
 * which each of its iterations shows, every other one of an oscillation flipped; or a flipped version of one.
 */
export class ResolvedTrackGroup implements MissingValuesResolvedEntry<string> {
    declare readonly name: string | undefined;
    declare readonly start: Seconds;
    declare readonly end: Seconds;
    declare readonly iterationDuration: Seconds;
    declare readonly repeatCount: number;
    declare readonly repeatDelay: Seconds;
    declare readonly oscillate?: Oscillation;
    declare readonly holdsBefore: boolean;
    declare readonly holdsAfter: boolean;

    /** Its first iteration's parts by each flip they're asked for in, once they are. */
    private readonly flippedFirstParts = new Map<Flip, readonly GroupPart[]>();

    /** `firstParts` are its first iteration's, in time order, each until the next starts; `runFlip` is what it's flipped by as a whole, none for the group as it is. */
    private constructor(
        private readonly fields: ResolvedTrackGroupFields,
        private readonly firstParts: readonly GroupPart[],
        private readonly runFlip?: Flip
    ) {
        Object.assign(this, fields);
    }

    /**
     * The group, with its entries resolved: its first iteration shows each entry from where it starts showing to where it stops, laid over each other in stacking order.
     * One that starts within the ones before it replaces them while it shows; one that starts where they end, or later, follows them,
     * the last of them held until it starts. Throws without entries, or when one of them holds before or repeats forever.
     */
    static of({type: _, entries: __, ...fields}: TrackGroup, entries: readonly ResolvedTrackEntry[]): ResolvedTrackGroup {
        if (!entries.length)
            throw new Error("A repeating sequence's iteration lays out the entries in it, but it was given none. Give it at least one.");
        if (entries.some(entry => entry.holdsBefore))
            throw new Error("WAAPI doesn't hold an entry of a repeating sequence before it starts, but one of them holds before. Hold none of a repeating sequence's entries before.");
        if (!entries.every(entry => entry.ends))
            throw new Error("WAAPI lays out every iteration of an entry of a repeating sequence, but one of them repeats forever. Give the sequence that one without its repeats.");

        const [first, ...rest] = entries.map((entry): GroupPart => ({entry, start: entry.showsFrom(0), end: entry.showsUntil(entry.repeatCount), shift: 0}));
        const parts = rest.reduce(overlay, [first!]);
        return new ResolvedTrackGroup(fields, parts.map((part, index) => ({...part, end: parts[index + 1]?.start ?? part.end})));
    }

    /** Whether it ends: it doesn't when it repeats forever. */
    get ends(): boolean {
        return !repeatsForever(this);
    }

    valueAt(time: Seconds): string | undefined {
        if ((time < this.showsFrom(0) && !this.holdsBefore) || (time >= this.end && !this.holdsAfter)) return undefined;
        return this.clampedValueAt(time);
    }

    /** Its value at `time` as though it held before and after: its iteration's then, the one before's end value held until what shows in it starts. */
    clampedValueAt(time: Seconds): string {
        const index = iterationIndexAt(this, time);
        const parts = this.partsIn(index);
        if (index > 0 && time < parts[0]!.start) return clampedPartValueAt(this.partsIn(index - 1).at(-1)!, time);
        return clampedPartValueAt(parts.findLast(part => part.start <= time) ?? parts[0]!, time);
    }

    /** When what shows in its iteration at `index` starts showing. Throws for iterations it doesn't have. */
    showsFrom(index: number): Seconds {
        return this.partsIn(index)[0]!.start;
    }

    /** When what shows in its iteration at `index` stops showing. Throws for iterations it doesn't have. */
    showsUntil(index: number): Seconds {
        return this.partsIn(index).at(-1)!.end;
    }

    /** The same group flipped by `flip` as a whole: each iteration flipped by it on top of its own, in reverse order when the flip reverses order. */
    flipped(flip: Flip): ResolvedTrackGroup {
        return new ResolvedTrackGroup(this.fields, this.firstParts, composedFlip(this.runFlip, flip));
    }

    /** What shows in its iteration at `index`, in time order: its first iteration's parts, moved to it and flipped as it plays. Throws for iterations it doesn't have. */
    partsIn(index: number): GroupPart[] {
        requireIteration(this, index);
        const shift = iterationStartOf(this, index) - this.start;
        return this.firstPartsFlippedBy(iterationFlipOf(this, index, this.runFlip))
            .map(part => ({...part, start: part.start + shift, end: part.end + shift, shift: part.shift + shift}));
    }

    /**
     * Its first iteration's parts flipped by `flip`: each one's entry flipped as a whole, and, when the flip reverses their order,
     * each one moved to its mirror image within the iteration, showing the mirror image of what it showed of its entry.
     */
    private firstPartsFlippedBy(flip: Flip | undefined): readonly GroupPart[] {
        if (!flip) return this.firstParts;
        return getOrInsertComputed(this.flippedFirstParts, flip, () => {
            if (!reversesOrder(flip)) return this.firstParts.map(part => ({...part, entry: part.entry.flipped(flip)}));

            const mirror = 2 * this.start + this.iterationDuration;
            return this.firstParts.map(({entry, start, end, shift}): GroupPart => ({
                entry: entry.flipped(flip),
                start: mirror - end,
                end: mirror - start,
                // The flipped entry runs over the same time as the entry, so the part shows the mirror image of its range in the entry's run.
                shift: mirror - entry.start - runEndOf(entry) - shift
            })).reverse();
        });
    }
}

/** The index of the entry's iteration at `time`, or the one before it in a repeat delay, the first before it starts, or the last after it ends. */
export function iterationIndexAt({start, iterationDuration, repeatDelay, repeatCount}: TrackEntry, time: Seconds): number {
    return repeatCount === 0 ? 0 : clamp(Math.floor((time - start) / (iterationDuration + repeatDelay)), 0, repeatCount);
}

/** When the entry's iteration at `index` starts. */
function iterationStartOf({start, iterationDuration, repeatDelay}: TrackEntry, index: number): Seconds {
    return start + index * (iterationDuration + repeatDelay);
}

/** When the entry's last iteration ends; it must end. */
function runEndOf(entry: TrackEntry): Seconds {
    return iterationStartOf(entry, entry.repeatCount) + entry.iterationDuration;
}

/** Throws for an iteration the entry doesn't have. */
function requireIteration({repeatCount}: TrackEntry, index: number): void {
    if (!Number.isInteger(index) || index < 0 || index > repeatCount)
        throw new Error(`A resolved track entry's iterations are 0 to its repeat count, ${repeatCount}, but iteration ${index} was asked for. Ask for a whole iteration within that range.`);
}

/**
 * What the entry's iteration at `index` is flipped by: every other one of an oscillation is, and every one of an entry flipped by `runFlip` as a whole is too.
 * Run back to front, the entry's iteration at `index` plays what the one at the same index from its end did.
 */
function iterationFlipOf(entry: TrackEntry, index: number, runFlip: Flip | undefined): Flip | undefined {
    const playedIndex = reversesOrder(runFlip) ? entry.repeatCount - index : index;
    return composedFlip(playedIndex % 2 === 1 ? entry.oscillate : undefined, runFlip);
}

function flipsTime(flip: Flip | undefined): boolean {
    return flip === 'time' || flip === 'both';
}

function flipsValues(flip: Flip | undefined): boolean {
    return flip === 'values' || flip === 'both';
}

/** Whether flipping by `flip` runs what it flips back to front: flipping time or values does, and flipping both turns it back again. */
function reversesOrder(flip: Flip | undefined): boolean {
    return flip === 'time' || flip === 'values';
}

/** Flipping by `first`, then by `second`: what both flip cancels out. */
function composedFlip(first: Flip | undefined, second: Flip | undefined): Flip | undefined {
    const time = flipsTime(first) !== flipsTime(second);
    const values = flipsValues(first) !== flipsValues(second);
    if (time && values) return 'both';
    return time ? 'time' : values ? 'values' : undefined;
}

/**
 * The easing as an iteration flipped by `flip` plays it: backwards when it flips time, and through the mirror image of its window when it flips values,
 * so it runs forwards from the end values to the start ones.
 */
function flippedEasingOf(easing: Easing, flip: Flip | undefined): Easing {
    const timeFlipped = flipsTime(flip) ? easing.reverse() : easing;
    return flipsValues(flip) ? mirroredWindowOf(timeFlipped) : timeFlipped;
}

/** The easing over the mirror image of its window, from 1 minus its end to 1 minus its start. */
function mirroredWindowOf(easing: Easing): Easing {
    const {windowStart, windowEnd} = easing;
    return easing.segment(invLerp(windowStart, windowEnd, 1 - windowEnd), invLerp(windowStart, windowEnd, 1 - windowStart));
}

/** The easing's progress `elapsed` into an iteration lasting `duration`: its start progress before it, and its end progress after it, or where it starts and ends at once. */
function progressAt(easing: Easing, elapsed: Seconds, duration: Seconds): Progress {
    if (elapsed >= duration) return easing.endProgress;
    if (elapsed <= 0) return easing.startProgress;
    return easing.progressAt(elapsed / duration);
}

/** The part's entry's value at `time`, as though the part held what it shows first before it and what it shows last after it. */
function clampedPartValueAt({entry, start, end, shift}: GroupPart, time: Seconds): string {
    return entry.clampedValueAt(clamp(time, start, end) - shift);
}

/** The parts with `top` in place of what they show for as long as it shows, or, when it starts where they end or later, followed by it. */
function overlay(below: readonly GroupPart[], top: GroupPart): GroupPart[] {
    const start = below[0]!.start;
    const end = below.at(-1)!.end;
    if (top.start >= end) return [...below, top];
    return [...clipped(below, start, top.start), top, ...clipped(below, top.end, end)];
}

/** What of the parts shows from `start` to `end`. A part without duration stays when it's from `start` up to, but not at, `end`. */
function clipped(parts: readonly GroupPart[], start: Seconds, end: Seconds): GroupPart[] {
    return parts.flatMap(part => {
        if (part.start === part.end) return start <= part.start && part.start < end ? [part] : [];
        const clippedStart = Math.max(part.start, start);
        const clippedEnd = Math.min(part.end, end);
        return clippedEnd > clippedStart ? [{...part, start: clippedStart, end: clippedEnd}] : [];
    });
}
