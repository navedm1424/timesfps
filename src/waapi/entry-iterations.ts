import type {Oscillation} from "../playback-options.ts";
import type {TrackEntry} from "../tracks/track-entries.ts";
import type {Seconds} from "../types.ts";
import {clamp} from "../utils/math.ts";
import {composedFlip, type Flip, reversesOrder} from "./flips.ts";

/**
 * A resolved track entry, as its iterations need it: its run, how long its iteration leaves empty before and after what it shows,
 * and its versions flipped as a whole.
 */
export interface IteratedEntry<Self> extends TrackEntry {
    startGap: Seconds;
    endGap: Seconds;
    flipped(flip: Flip): Self;
}

/** The index of the entry's iteration at `time`, or the one before it in a repeat delay, the first before it starts, or the last after it ends. */
export function iterationIndexAt({start, iterationDuration, repeatDelay, repeatCount}: TrackEntry, time: Seconds): number {
    return repeatCount === 0 ? 0 : clamp(Math.floor((time - start) / (iterationDuration + repeatDelay)), 0, repeatCount);
}

/** When the entry's iteration at `index` starts. */
export function iterationStartOf({start, iterationDuration, repeatDelay}: TrackEntry, index: number): Seconds {
    return start + index * (iterationDuration + repeatDelay);
}

/**
 * The entry as its iteration at `index` plays, over the time of its first iteration: flipped by its oscillation when that iteration is,
 * on top of `runFlip`, what the entry is flipped by as a whole. Throws for iterations it doesn't have.
 */
export function flippedForIteration<Entry extends IteratedEntry<Entry>>(entry: Entry, index: number, runFlip: Flip | undefined): Entry {
    const flip = iterationFlipOf(entry, index, runFlip);
    return flip ? entry.flipped(flip) : entry;
}

/**
 * What the entry's iteration at `index` is flipped by on top of `runFlip`, what the entry is flipped by as a whole: every other one of an oscillation is.
 * Run back to front, the entry's iteration at `index` plays what the one at the same index from its end did. Throws for iterations it doesn't have.
 */
function iterationFlipOf({repeatCount, oscillate}: TrackEntry, index: number, runFlip: Flip | undefined): Oscillation | undefined {
    if (!Number.isInteger(index) || index < 0 || index > repeatCount)
        throw new Error(`A resolved track entry's iterations are 0 to its repeat count, ${repeatCount}, but iteration ${index} was asked for. Ask for a whole iteration within that range.`);

    const playedIndex = reversesOrder(runFlip) ? repeatCount - index : index;
    return playedIndex % 2 === 1 ? oscillate : undefined;
}

/** One iteration of an entry as it plays: when it starts, and the entry flipped as it plays, over its first iteration's time, with `runFlip`, what that's flipped by as a whole. */
export interface PlayedIteration<Entry> {
    start: Seconds;
    entry: Entry;
    runFlip: Flip | undefined;
}

/** Each of the entry's iterations as it plays, in order, the entry flipped by `runFlip` as a whole. Throws for an entry that repeats forever. */
export function iterationsOf<Entry extends IteratedEntry<Entry>>(entry: Entry, runFlip: Flip | undefined): PlayedIteration<Entry>[] {
    if (entry.repeatCount === Infinity)
        throw new Error("An entry's iterations are laid out one by one, but this entry repeats forever. Lay out only entries that end.");

    return Array.from({length: entry.repeatCount + 1}, (_, index): PlayedIteration<Entry> => {
        const flip = iterationFlipOf(entry, index, runFlip);
        return {start: iterationStartOf(entry, index), entry: flip ? entry.flipped(flip) : entry, runFlip: composedFlip(runFlip, flip)};
    });
}

/** When what shows in the entry's first iteration starts showing. */
export function showsFrom(entry: IteratedEntry<unknown>): Seconds {
    return entry.start + entry.startGap;
}
