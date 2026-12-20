import type {TweenStop} from "../tween-stops.ts";
import type {Position} from "../types.ts";
import type {TimingFunction} from "./timing-function.ts";

/**
 * Where an entry's first iteration starts, how long each of its iterations lasts, what it runs over them, and where it shows,
 * as positions in what it's in: seconds on a track, and offsets of the group's iteration in a group.
 */
export interface TrackEntryTiming {
    start: Position;
    duration: Position;
    /** Its easing, carried past its one iteration by its repeats and holds. */
    timingFunction: TimingFunction;
    /** Where it starts showing. */
    showsFrom: Position;
    /** Where it stops showing, unless it holds after; `Infinity` when it never does. */
    showsUntil: Position;
}

/** What an animation leaf plays on one property of one target: its stops, by its timing function. */
export interface TrackItem extends TrackEntryTiming {
    type: 'item';
    name: string | undefined;
    /** Its values at offsets, in order; `null` for the value underneath, left for the stage that plays the track to give. */
    stops: readonly TweenStop[];
}

/**
 * A sequence's part of one property of one target, when the sequence runs a timing function of its own: the entries in it as they play in its iteration,
 * positioned at offsets of it. Its timing function gives the offset its entries are read at.
 */
export interface TrackGroup extends TrackEntryTiming {
    type: 'group';
    name: string | undefined;
    /** In the order they show over each other in, none of them holding before it starts, and each that repeats forever cut where the group's iteration ends. */
    entries: readonly TrackEntry[];
}

export type TrackEntry = TrackItem | TrackGroup;
