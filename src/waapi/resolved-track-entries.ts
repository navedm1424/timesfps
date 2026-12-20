import {ROUNDING_TOLERANCE} from "../constants.ts";
import type {TimingFunction} from "../tracks/timing-function.ts";
import type {TrackGroup, TrackItem} from "../tracks/track-entries.ts";
import type {Offset, Position, Progress} from "../types.ts";
import {type MissingValuesResolvedEntry, topmostValueAt} from "./missing-values.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";

/** A track entry with its missing values resolved: an item or a group. */
export type ResolvedTrackEntry = ResolvedTrackItem | ResolvedTrackGroup;

/** A track item with its missing values resolved: its run through its scale, by its timing function. */
export class ResolvedTrackItem implements MissingValuesResolvedEntry<string> {
    private constructor(
        readonly name: string | undefined,
        readonly start: Position,
        readonly duration: Position,
        readonly timingFunction: TimingFunction,
        readonly showsFrom: Position,
        readonly showsUntil: Position,
        /** Its values. */
        readonly scale: NativeEffectScale
    ) {}

    /** The item, with its values as `scale`. */
    static of({name, start, duration, timingFunction, showsFrom, showsUntil}: TrackItem, scale: NativeEffectScale): ResolvedTrackItem {
        return new ResolvedTrackItem(name, start, duration, timingFunction, showsFrom, showsUntil, scale);
    }

    /** Its value at `position` in what it's in. */
    valueAt(position: Position): string | undefined {
        return this.valueAtProgress(calcProgress(this, position));
    }

    /** Its scale's value at the offset its timing function gives at `progress`. */
    valueAtProgress(progress: Progress): string | undefined {
        const offset = this.timingFunction.at(progress);
        return offset === undefined ? undefined : this.scale.valueAt(offset);
    }
}

/** A group with its entries' missing values resolved: its run, and the entries in its iteration, positioned at offsets of it, which its timing function reads them at. */
export class ResolvedTrackGroup implements MissingValuesResolvedEntry<string> {
    /** Where its entries start showing in its iteration. */
    readonly #entriesStart: Offset;
    /** Where its entries stop showing in its iteration, unless they hold after. */
    readonly #entriesEnd: Offset;

    private constructor(
        readonly name: string | undefined,
        readonly start: Position,
        readonly duration: Position,
        readonly timingFunction: TimingFunction,
        readonly showsFrom: Position,
        readonly showsUntil: Position,
        /** In the order they show over each other in. */
        readonly entries: readonly ResolvedTrackEntry[]
    ) {
        this.#entriesStart = Math.min(...entries.map(entry => entry.showsFrom));
        this.#entriesEnd = Math.max(...entries.map(entry => entry.showsUntil));
    }

    /** The group, with its entries resolved. Throws without entries, or when one of them holds before. */
    static of({name, start, duration, timingFunction, showsFrom, showsUntil}: TrackGroup, entries: readonly ResolvedTrackEntry[]): ResolvedTrackGroup {
        if (!entries.length)
            throw new Error("A group's iteration lays out the entries in it, but it was given none. Give it at least one.");
        if (entries.some(entry => entry.timingFunction.domainStart === -Infinity))
            throw new Error("A group shows each of its entries only from where it starts, but one of them holds before. Hold none of a repeating sequence's entries before.");
        return new ResolvedTrackGroup(name, start, duration, timingFunction, showsFrom, showsUntil, entries);
    }

    /** Its value at `position` in what it's in. */
    valueAt(position: Position): string | undefined {
        return this.valueAtProgress(calcProgress(this, position));
    }

    /** The value of the topmost of its entries that has one at the offset its timing function gives at `progress`. */
    valueAtProgress(progress: Progress): string | undefined {
        const offset = this.timingFunction.at(progress);
        return offset === undefined ? undefined : topmostValueAt(this.entries, this.#snapped(offset));
    }

    /** The offset, exactly where its entries start or end when it lands a hair off there, as an easing's inverse can. */
    #snapped(offset: Offset): Offset {
        if (Math.abs(offset - this.#entriesStart) <= ROUNDING_TOLERANCE) return this.#entriesStart;
        if (Math.abs(offset - this.#entriesEnd) <= ROUNDING_TOLERANCE) return this.#entriesEnd;
        return offset;
    }
}

/** The entry's progress at `position` in what it's in; for an entry without duration, all of it from its start on, and none before. */
export function calcProgress({start, duration}: { start: Position; duration: Position }, position: Position): Progress {
    if (duration === 0) return position < start ? -Infinity : Infinity;
    return (position - start) / duration;
}
