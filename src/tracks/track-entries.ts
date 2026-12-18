import type {CSSValue} from "../dom/mapping.ts";
import type {Offset, Seconds} from "../types.ts";
import type {TimingFunction} from "./timing-function.ts";

/** A value at an offset: a given one, or `null` for the value underneath, left for the stage that plays the track to give. */
export interface TrackStop {
    offset: Offset;
    value: CSSValue | null;
}

/** When an entry's first iteration starts, how long each of its iterations lasts, and what it runs over them. */
export interface TrackEntryTiming {
    /** After the outermost definition starts. */
    start: Seconds;
    duration: Seconds;
    /** Its easing, carried past its one iteration by its repeats and holds. */
    timingFunction: TimingFunction;
}

/** What an animation leaf plays on one property of one target: its stops, by its timing function. */
export interface TrackItem extends TrackEntryTiming {
    type: 'item';
    name: string | undefined;
    /** Its values at offsets, in order. */
    stops: readonly TrackStop[];
}

/**
 * A sequence's part of one property of one target, when the sequence runs a timing function of its own: the entries in it as they play in its first iteration.
 * Its timing function gives the offset, in that iteration, whose time its entries are read at.
 */
export interface TrackGroup extends TrackEntryTiming {
    type: 'group';
    name: string | undefined;
    /** In the order they show over each other in, none of them holding before it starts, and each that repeats forever cut where the group's iteration ends. */
    entries: readonly TrackEntry[];
}

export type TrackEntry = TrackItem | TrackGroup;

/** When the entry starts showing. */
export function startTimeOf({start, duration, timingFunction}: TrackEntryTiming): Seconds {
    return duration === 0 ? start : start + duration * timingFunction.start;
}

/** When the entry stops showing, unless it holds after; `Infinity` when it never does. */
export function endTimeOf({start, duration, timingFunction}: TrackEntryTiming): Seconds {
    return duration === 0 ? start : start + duration * timingFunction.end;
}
