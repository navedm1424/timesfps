import type {Easing} from "../easing.ts";
import type {Oscillation} from "../playback-options.ts";
import {repeatsForever, type TrackEntry, type TrackGroup, type TrackItem} from "../tracks/track-entries.ts";
import type {Progress, Seconds} from "../types.ts";
import {getOrInsertComputed} from "../utils/collections.ts";
import {clamp, invLerp} from "../utils/math.ts";
import {flippedForIteration, iterationIndexAt, iterationStartOf, showsFrom} from "./entry-iterations.ts";
import {composedFlip, type Flip, flipsTime, flipsValues, reversesOrder} from "./flips.ts";
import {type GroupPart, groupPartsOf} from "./group-layout.ts";
import type {MissingValuesResolvedEntry} from "./missing-values.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";

/** A track item's run, name and holds, with its values as a scale in place of its stops. */
type ResolvedTrackItemFields = Omit<TrackItem, 'type' | 'stops'> & { scale: NativeEffectScale };

/** A track group's run, name and holds. */
type ResolvedTrackGroupFields = Omit<TrackGroup, 'type' | 'entries'>;

/** A track entry with its missing values resolved: an item or a group. */
export type ResolvedTrackEntry = ResolvedTrackItem | ResolvedTrackGroup;

/**
 * The key of an entry's method that gives it moved later. Moving isn't part of an entry's contract, but a flipped group moves its entries to their mirror images,
 * so only this module, which keeps the key, can call it.
 */
const moved = Symbol('moved');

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
    declare readonly holdsBefore: boolean;
    declare readonly holdsAfter: boolean;
    /** Its values; from its end to its start when it's flipped by values. */
    readonly scale: NativeEffectScale;
    /**
     * Its easing as it plays, flipped: backwards when it's flipped by time, and through the mirror image of its window when it's flipped by values,
     * so it runs forwards from the end values to the start ones.
     */
    readonly easing: Easing;
    /** None: what it shows takes the whole of its iteration. */
    readonly startGap = 0;
    /** None: what it shows takes the whole of its iteration. */
    readonly endGap = 0;

    /**
     * `runFlip` is what it's flipped by as a whole, none for the item as it is. `versions` are its versions by what each is flipped by,
     * shared among them, so each is made once.
     */
    private constructor(
        private readonly fields: ResolvedTrackItemFields,
        private readonly runFlip: Flip | undefined,
        private readonly versions: Map<Flip | undefined, ResolvedTrackItem>
    ) {
        Object.assign(this, fields);
        this.scale = flipsValues(runFlip) ? fields.scale.flip() : fields.scale;
        this.easing = flippedEasingOf(fields.easing, runFlip);
    }

    /** The item, with its values as `scale`. */
    static of({type: _, stops: __, ...fields}: TrackItem, scale: NativeEffectScale): ResolvedTrackItem {
        return ResolvedTrackItem.withOwnVersions({...fields, scale}, undefined);
    }

    /** The item with `fields`, flipped by `runFlip` as a whole, as the first of its versions. */
    private static withOwnVersions(fields: ResolvedTrackItemFields, runFlip: Flip | undefined): ResolvedTrackItem {
        const versions = new Map<Flip | undefined, ResolvedTrackItem>();
        return getOrInsertComputed(versions, runFlip, () => new ResolvedTrackItem(fields, runFlip, versions));
    }

    /** Whether it ends: it doesn't when it repeats forever. */
    get ends(): boolean {
        return !repeatsForever(this);
    }

    /** The value its first iteration starts on. */
    get startValue(): string {
        const {scale, easing} = flippedForIteration<ResolvedTrackItem>(this, 0, this.runFlip);
        return scale.valueAt(easing.startProgress);
    }

    /** The value its last iteration ends on; it must end. */
    get endValue(): string {
        if (!this.ends)
            throw new Error("A resolved track item that repeats forever never ends, so it has no end value. Check `ends` first.");
        const {scale, easing} = flippedForIteration<ResolvedTrackItem>(this, this.repeatCount, this.runFlip);
        return scale.valueAt(easing.endProgress);
    }

    valueAt(time: Seconds): string | undefined {
        if ((time < this.start && !this.holdsBefore) || (time >= this.end && !this.holdsAfter)) return undefined;
        return this.clampedValueAt(time);
    }

    /** Its value at `time` as though it held before and after: its iteration's then, held through the repeat delay after it. */
    clampedValueAt(time: Seconds): string {
        const index = iterationIndexAt(this, time);
        const {scale, easing} = flippedForIteration<ResolvedTrackItem>(this, index, this.runFlip);
        return scale.valueAt(progressAt(easing, time - iterationStartOf(this, index), this.iterationDuration));
    }

    /**
     * The same item flipped by `flip` as a whole, over the same time: each iteration flipped by it on top of its own,
     * in reverse order when the flip reverses order.
     */
    flipped(flip: Flip): ResolvedTrackItem {
        const runFlip = composedFlip(this.runFlip, flip);
        return getOrInsertComputed(this.versions, runFlip, () => new ResolvedTrackItem(this.fields, runFlip, this.versions));
    }

    /** The same item moved `by` later. */
    [moved](by: Seconds): ResolvedTrackItem {
        return ResolvedTrackItem.withOwnVersions(movedFieldsOf(this.fields, by), this.runFlip);
    }
}

/**
 * A repeating sequence's part of a track, with its entries' missing values resolved: its run, and the entries in its first iteration,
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
    /**
     * The entries in its first iteration, in the order they show over each other in, each flipped as the group is.
     * When it's flipped back to front, each one runs at its mirror image within the iteration.
     */
    readonly entries: readonly ResolvedTrackEntry[];
    /** How long its first iteration shows nothing before its entries do. */
    readonly startGap: Seconds;
    /** How long its first iteration shows nothing after its entries do. */
    readonly endGap: Seconds;

    /** What shows in its first iteration, in time order. */
    private readonly parts: readonly GroupPart<ResolvedTrackEntry>[];

    /**
     * `unflippedEntries` are its first iteration's as the group is resolved, and `runFlip` what it's flipped by as a whole, none for the group as it is.
     * `versions` are its versions by what each is flipped by, shared among them, so each is made once.
     */
    private constructor(
        private readonly fields: ResolvedTrackGroupFields,
        private readonly unflippedEntries: readonly ResolvedTrackEntry[],
        private readonly runFlip: Flip | undefined,
        private readonly versions: Map<Flip | undefined, ResolvedTrackGroup>
    ) {
        Object.assign(this, fields);
        this.entries = runFlip ? unflippedEntries.map(entry => this.flippedEntryOf(entry, runFlip)) : unflippedEntries;
        this.parts = groupPartsOf(this.entries, runFlip);
        this.startGap = this.parts[0]!.start - this.start;
        this.endGap = this.start + this.iterationDuration - this.parts.at(-1)!.end;
    }

    /** The group, with its entries resolved. Throws without entries, or when one of them holds before or repeats forever. */
    static of({type: _, entries: __, ...fields}: TrackGroup, entries: readonly ResolvedTrackEntry[]): ResolvedTrackGroup {
        if (!entries.length)
            throw new Error("A repeating sequence's iteration lays out the entries in it, but it was given none. Give it at least one.");
        if (entries.some(entry => entry.holdsBefore))
            throw new Error("WAAPI doesn't hold an entry of a repeating sequence before it starts, but one of them holds before. Hold none of a repeating sequence's entries before.");
        if (!entries.every(entry => entry.ends))
            throw new Error("WAAPI lays out every iteration of an entry of a repeating sequence, but one of them repeats forever. Give the sequence that one without its repeats.");

        return ResolvedTrackGroup.withOwnVersions(fields, entries, undefined);
    }

    /** The group with `fields` and `unflippedEntries`, flipped by `runFlip` as a whole, as the first of its versions. */
    private static withOwnVersions(fields: ResolvedTrackGroupFields, unflippedEntries: readonly ResolvedTrackEntry[], runFlip: Flip | undefined): ResolvedTrackGroup {
        const versions = new Map<Flip | undefined, ResolvedTrackGroup>();
        return getOrInsertComputed(versions, runFlip, () => new ResolvedTrackGroup(fields, unflippedEntries, runFlip, versions));
    }

    /** Whether it ends: it doesn't when it repeats forever. */
    get ends(): boolean {
        return !repeatsForever(this);
    }

    valueAt(time: Seconds): string | undefined {
        if ((time < showsFrom<ResolvedTrackGroup>(this, 0, this.runFlip) && !this.holdsBefore) || (time >= this.end && !this.holdsAfter)) return undefined;
        return this.clampedValueAt(time);
    }

    /** Its value at `time` as though it held before and after: its iteration's then, the one before's end value held until what shows in it starts. */
    clampedValueAt(time: Seconds): string {
        const index = iterationIndexAt(this, time);
        const {parts} = flippedForIteration<ResolvedTrackGroup>(this, index, this.runFlip);
        const timeInFirst = this.timeInFirstIterationOf(time, index);
        if (index > 0 && timeInFirst < parts[0]!.start) {
            const {parts: partsBefore} = flippedForIteration<ResolvedTrackGroup>(this, index - 1, this.runFlip);
            return clampedPartValueAt(partsBefore.at(-1)!, this.timeInFirstIterationOf(time, index - 1));
        }
        return clampedPartValueAt(parts.findLast(part => part.start <= timeInFirst) ?? parts[0]!, timeInFirst);
    }

    /**
     * The same group flipped by `flip` as a whole, over the same time: each iteration flipped by it on top of its own,
     * in reverse order when the flip reverses order.
     */
    flipped(flip: Flip): ResolvedTrackGroup {
        const runFlip = composedFlip(this.runFlip, flip);
        return getOrInsertComputed(this.versions, runFlip, () => new ResolvedTrackGroup(this.fields, this.unflippedEntries, runFlip, this.versions));
    }

    /** The same group moved `by` later, its entries with it. */
    [moved](by: Seconds): ResolvedTrackGroup {
        return ResolvedTrackGroup.withOwnVersions(movedFieldsOf(this.fields, by), this.unflippedEntries.map(entry => entry[moved](by)), this.runFlip);
    }

    /** `time` moved from its iteration at `index` to the same point of its first, where its parts are. */
    private timeInFirstIterationOf(time: Seconds, index: number): Seconds {
        return time - (iterationStartOf(this, index) - this.start);
    }

    /** The entry flipped by `flip` as a whole, and, when the flip reverses order, moved to its mirror image within the group's first iteration. */
    private flippedEntryOf(entry: ResolvedTrackEntry, flip: Flip): ResolvedTrackEntry {
        const flipped = entry.flipped(flip);
        if (!reversesOrder(flip)) return flipped;

        const mirror = 2 * this.start + this.iterationDuration;
        return flipped[moved](mirror - runEndOf(entry) - entry.start);
    }
}

/** An entry's fields with its run moved `by` later. */
function movedFieldsOf<Fields extends Pick<TrackEntry, 'start'> & { end: Seconds }>(fields: Fields, by: Seconds): Fields {
    return {...fields, start: fields.start + by, end: fields.end + by};
}

/** When the entry's last iteration ends; it must end. */
function runEndOf(entry: TrackEntry): Seconds {
    return iterationStartOf(entry, entry.repeatCount) + entry.iterationDuration;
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
function clampedPartValueAt({entry, start, end}: GroupPart<ResolvedTrackEntry>, time: Seconds): string {
    return entry.clampedValueAt(clamp(time, start, end));
}
