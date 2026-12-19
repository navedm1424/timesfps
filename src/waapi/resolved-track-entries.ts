import type {TimingFunction} from "../tracks/timing-function.ts";
import {endTimeOf, startTimeOf, type TrackGroup, type TrackItem} from "../tracks/track-entries.ts";
import type {Offset, Progress, Seconds} from "../types.ts";
import {type MissingValuesResolvedEntry, topmostValueAt} from "./missing-values.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";

/** A track entry with its missing values resolved: an item or a group. */
export type ResolvedTrackEntry = ResolvedTrackItem | ResolvedTrackGroup;

/** A track item with its missing values resolved: its run through its scale, by its timing function. */
export class ResolvedTrackItem implements MissingValuesResolvedEntry<string> {
    private constructor(
        readonly name: string | undefined,
        readonly start: Seconds,
        readonly duration: Seconds,
        readonly timingFunction: TimingFunction,
        /** Its values. */
        readonly scale: NativeEffectScale
    ) {}

    /** The item, with its values as `scale`. */
    static of({name, start, duration, timingFunction}: TrackItem, scale: NativeEffectScale): ResolvedTrackItem {
        return new ResolvedTrackItem(name, start, duration, timingFunction, scale);
    }

    /** Its scale's value at the offset its timing function gives at `time`. */
    valueAt(time: Seconds): string | undefined {
        const offset = this.timingFunction.at(progressAt(this, time));
        return offset === undefined ? undefined : this.scale.valueAt(offset);
    }
}

/** A group with its entries' missing values resolved: its run, and the entries in its first iteration, which its timing function reads them in. */
export class ResolvedTrackGroup implements MissingValuesResolvedEntry<string> {
    /** Where its entries start showing in its first iteration. */
    private readonly entriesStart: Seconds;
    /** Where its entries stop showing in its first iteration, unless they hold after. */
    private readonly entriesEnd: Seconds;

    private constructor(
        readonly name: string | undefined,
        readonly start: Seconds,
        readonly duration: Seconds,
        readonly timingFunction: TimingFunction,
        /** In the order they show over each other in. */
        readonly entries: readonly ResolvedTrackEntry[]
    ) {
        this.entriesStart = Math.min(...entries.map(startTimeOf));
        this.entriesEnd = Math.max(...entries.map(endTimeOf));
    }

    /** The group, with its entries resolved. Throws without entries, or when one of them holds before. */
    static of({name, start, duration, timingFunction}: TrackGroup, entries: readonly ResolvedTrackEntry[]): ResolvedTrackGroup {
        if (!entries.length)
            throw new Error("A group's iteration lays out the entries in it, but it was given none. Give it at least one.");
        if (entries.some(entry => entry.timingFunction.domainStart === -Infinity))
            throw new Error("A group shows each of its entries only from where it starts, but one of them holds before. Hold none of a repeating sequence's entries before.");
        return new ResolvedTrackGroup(name, start, duration, timingFunction, entries);
    }

    /** The value of the topmost of its entries that has one at the time, in its first iteration, of the offset its timing function gives at `time`. */
    valueAt(time: Seconds): string | undefined {
        const offset = this.timingFunction.at(progressAt(this, time));
        return offset === undefined ? undefined : topmostValueAt(this.entries, this.timeAt(offset));
    }

    /** The time at `offset` of its first iteration, where its entries are; exactly where they start or end when it lands a hair off there. */
    timeAt(offset: Offset): Seconds {
        const time = this.start + offset * this.duration;
        if (Math.abs(time - this.entriesStart) <= meetingTolerance) return this.entriesStart;
        if (Math.abs(time - this.entriesEnd) <= meetingTolerance) return this.entriesEnd;
        return time;
    }
}

/** How far apart two times may be and still meet: a time worked out through an offset may land a hair off the one it stands for. */
export const meetingTolerance = 1e-9;

/** The entry's progress at `time`; for an entry without duration, all of it from its start on, and none before. */
export function progressAt({start, duration}: { start: Seconds; duration: Seconds }, time: Seconds): Progress {
    if (duration === 0) return time < start ? -Infinity : Infinity;
    return (time - start) / duration;
}
