import type {Seconds} from "../types.ts";
import {flippedForIteration, type IteratedEntry, iterationStartOf, showsFrom} from "./entry-iterations.ts";
import {type Flip, reversesOrder} from "./flips.ts";

/** An entry in a group's iteration, shown from `start` to `end`. Where it shows past the entry's run, it holds what the entry shows at its nearer end. */
export interface GroupPart<Entry> {
    entry: Entry;
    start: Seconds;
    end: Seconds;
}

/**
 * What shows in a group's iteration whose entries are `entries`, in time order, each of them flipped by `runFlip` as a whole: each entry from where it starts showing
 * to where it stops, laid over each other in stacking order. One that starts within the ones before it replaces them while it shows; one that starts where they end,
 * or later, follows them, the last of them held until it starts. Each part lasts until the next one starts.
 * When `runFlip` reverses order, the iteration is the mirror image of that one: one that ends where the ones before it start, or earlier, comes before them,
 * the first of them held from where it ends, and each part lasts from where the one before it ends. Throws without entries.
 */
export function groupPartsOf<Entry extends IteratedEntry<Entry>>(entries: readonly Entry[], runFlip: Flip | undefined): GroupPart<Entry>[] {
    const shown = entries.map((entry): GroupPart<Entry> => {
        const first = flippedForIteration(entry, 0, runFlip);
        const last = flippedForIteration(entry, entry.repeatCount, runFlip);
        return {entry, start: showsFrom(first), end: iterationStartOf(entry, entry.repeatCount) + entry.iterationDuration - last.endGap};
    });
    if (!reversesOrder(runFlip)) return laidOut(shown);
    // Mirrored around 0, which negating does exactly.
    return laidOut(shown.map(mirrored)).map(mirrored).reverse();
}

/** The parts laid over each other in stacking order, in time order, each until the next starts. Throws without parts. */
function laidOut<Entry>(parts: readonly GroupPart<Entry>[]): GroupPart<Entry>[] {
    const [first, ...rest] = parts;
    if (!first)
        throw new Error("A group's iteration lays out the entries in it, but it was given none. Give it at least one.");

    const laid = rest.reduce(overlay, [first]);
    return laid.map((part, index) => ({...part, end: laid[index + 1]?.start ?? part.end}));
}

/** The part at the mirror image of its time around 0. */
function mirrored<Entry>(part: GroupPart<Entry>): GroupPart<Entry> {
    return {...part, start: -part.end, end: -part.start};
}

/** The parts with `top` in place of what they show for as long as it shows, or, when it starts where they end or later, followed by it. */
function overlay<Entry>(below: readonly GroupPart<Entry>[], top: GroupPart<Entry>): GroupPart<Entry>[] {
    const start = below[0]!.start;
    const end = below.at(-1)!.end;
    if (top.start >= end) return [...below, top];
    return [...clipped(below, start, top.start), top, ...clipped(below, top.end, end)];
}

/** What of the parts shows from `start` to `end`. A part without duration stays when it's from `start` up to, but not at, `end`. */
function clipped<Entry>(parts: readonly GroupPart<Entry>[], start: Seconds, end: Seconds): GroupPart<Entry>[] {
    return parts.flatMap(part => {
        if (part.start === part.end) return start <= part.start && part.start < end ? [part] : [];
        const clippedStart = Math.max(part.start, start);
        const clippedEnd = Math.min(part.end, end);
        return clippedEnd > clippedStart ? [{...part, start: clippedStart, end: clippedEnd}] : [];
    });
}
