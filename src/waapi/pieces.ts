import {ROUNDING_TOLERANCE} from "../constants.ts";
import type {Easing} from "../easing.ts";
import type {Offset, Position, Progress} from "../types.ts";
import type {EffectKeyframes} from "./keyframes.ts";
import type {NativeEffectScale} from "./native-effect-scale.ts";
import type {KeyframesGenerator} from "./native-effect.ts";
import type {ResolvedTrackEntry, ResolvedTrackGroup} from "./resolved-track-entries.ts";

/** What of an item's iteration shows for `duration`: the iteration's window from point `windowStart` to `windowEnd`, through its scale by its easing as it plays. */
export interface Clip {
    duration: number;
    scale: NativeEffectScale;
    easing: Easing;
    windowStart: number;
    windowEnd: number;
}

/** A value held for `duration`. */
export interface Hold {
    duration: number;
    value: string;
}

/**
 * What an entry shows over a stretch, one piece right after another: seconds long in an effect, and as long as the positions or progress
 * it's laid out in elsewhere say.
 */
export type Piece = Clip | Hold;

/** What the entry shows from `from` to `to`, positions in what it's in, in order. */
export type PiecesProvider = (entry: ResolvedTrackEntry, from: Position, to: Position) => Piece[];

/** An entry of a group, shown from offset `start` to `end` of the group's iteration. */
interface Part {
    entry: ResolvedTrackEntry;
    start: Offset;
    end: Offset;
}

/** A hold's value at its start and end; a clip without duration's jump from where its window starts to where it ends; and any other clip's window's keyframes, from `generateKeyframes`. */
export function pieceKeyframesOf(piece: Piece, generateKeyframes: KeyframesGenerator): EffectKeyframes {
    const {duration} = piece;
    if ('value' in piece) return {keyframes: [{offset: 0, value: piece.value}, {offset: 1, value: piece.value}], duration};

    const {scale, easing, windowStart, windowEnd} = piece;
    if (duration === 0) {
        const window = easing.segment(windowStart, windowEnd);
        return {keyframes: [{offset: 0, value: scale.valueAt(window.startValue)}, {offset: 1, value: scale.valueAt(window.endValue)}], duration};
    }
    return {keyframes: generateKeyframes(scale, easing, windowStart, windowEnd), duration};
}

/**
 * What the group's entries show from offset `from` to `to` of its iteration, in order, each entry's from `piecesOf`.
 * Nothing shows before them, so a jump right where they start only sets the value they start on, which a flipped iteration ends on; it's held at that value.
 */
export function contentPiecesOf(group: ResolvedTrackGroup, from: Offset, to: Offset, piecesOf: PiecesProvider): Piece[] {
    return withLeadingJumpHeld(partsOf(group.entries, from, to).flatMap(({entry, start, end}) => piecesOf(entry, start, end)));
}

/** A hold, for `duration`, of the entry's value at `progress`. Throws where it has none. */
export function holdOf(entry: ResolvedTrackEntry, progress: Progress, duration: number): Hold {
    const value = entry.valueAtProgress(progress);
    if (value === undefined)
        throw new Error(`A group holds an entry's value where the entry shows nothing of its own, but the entry has no value at progress ${progress}. Hold the entry where it's the topmost one with a value.`);
    return {duration, value};
}

/** The pieces, each `by` times as long. */
export function scaled(pieces: readonly Piece[], by: number): Piece[] {
    return pieces.map(piece => ({...piece, duration: piece.duration * by}));
}

/** The pieces played backwards: in reverse order, each clip's window played backwards, and each hold as it is. */
export function reflected(pieces: readonly Piece[]): Piece[] {
    return pieces.map((piece): Piece => 'value' in piece ? piece : {...piece, windowStart: piece.windowEnd, windowEnd: piece.windowStart}).reverse();
}

/** The pieces, with a first one that's a clip without duration, a jump, held at the value it jumps to instead. */
function withLeadingJumpHeld(pieces: readonly Piece[]): Piece[] {
    const [first, ...rest] = pieces;
    if (!first || 'value' in first || first.duration !== 0) return [...pieces];
    const {scale, easing, windowStart, windowEnd} = first;
    return [{duration: 0, value: scale.valueAt(easing.segment(windowStart, windowEnd).endValue)}, ...rest];
}

/**
 * What shows from offset `from` to `to` among entries laid over each other in stacking order, in order: the topmost that has a value, each until the next one,
 * and, when another one has the value right at `to`, that one there, without duration. An entry has a value from where it starts showing, or from forever before
 * when it holds before, up to where it stops, or forever after when it holds after. Either end that lands a hair off where the entries start or end counts as there.
 * Throws where none of them has a value.
 */
function partsOf(entries: readonly ResolvedTrackEntry[], from: Offset, to: Offset): Part[] {
    const showingFrom = entries.map(({showsFrom, timingFunction}) => timingFunction.domainStart === -Infinity ? -Infinity : showsFrom);
    const showingUntil = entries.map(({showsUntil, timingFunction}) => timingFunction.domainEnd === Infinity ? Infinity : showsUntil);
    const topmostAt = (offset: Offset) => entries.findLast((_, index) => showingFrom[index]! <= offset && offset < showingUntil[index]!);
    const start = snapped(from, Math.min(...showingFrom));
    const end = snapped(to, Math.max(...showingUntil));

    const offsets = [...new Set([start, ...showingFrom, ...showingUntil])].filter(offset => offset >= start && offset < end).sort((first, second) => first - second);
    const parts: Part[] = [];
    offsets.forEach((offset, index) => {
        const entry = topmostAt(offset);
        if (!entry)
            throw new Error(`A group shows the topmost of its entries that has a value, but none has one at offset ${offset} of its iteration. Hold an entry after it ends where none runs under it.`);
        const partEnd = offsets[index + 1] ?? end;
        const last = parts.at(-1);
        if (last?.entry === entry) last.end = partEnd;
        else parts.push({entry, start: offset, end: partEnd});
    });

    const atEnd = topmostAt(end);
    if (atEnd && atEnd !== parts.at(-1)?.entry) parts.push({entry: atEnd, start: end, end});
    if (!parts.length)
        throw new Error(`A group shows the topmost of its entries that has a value, but none has one at offset ${end} of its iteration. Hold an entry after it ends where none runs under it.`);
    return parts;
}

/** The offset, exactly `bound` when it's that close to it. */
function snapped(offset: Offset, bound: Offset): Offset {
    return Math.abs(offset - bound) <= ROUNDING_TOLERANCE ? bound : offset;
}
