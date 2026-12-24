import {errors} from "../errors.ts";
import type {Seconds} from "../types.ts";
import {assertFinite, assertIncludes} from "../utils/assertions.ts";

type AnchorMark = '<' | '>';
type AtPoint<Name extends string> = '' | AnchorMark | Name | `${Name}${AnchorMark}` | '<<' | '>>';

type AtOffsetSign = '+' | '-';
type AtSecondsOffset = `${AtOffsetSign}${number}`;
type AtReferencePercentageOffset = `${AtOffsetSign}${number}%`;
type AtSelfPercentageOffset = `${AtOffsetSign}=${number}%`;

/**
 * An entry's position as an expression: a reference point, then at most one offset of each kind, in this order.
 * The point is the previous entry's end (`>`, or nothing) or start (`<`), a named entry's end or start, the start of the sequence (`<<`), or the end of everything so far (`>>`).
 * The offsets are a share of the reference duration (`%`), a share of the inserted entry's duration (`=%`), and seconds, each with a sign.
 * A number is the same as `<<` with that offset in seconds, and an entry without a position starts at the previous entry's end.
 */
export type At<Name extends string = string> =
    | Seconds
    | `${AtPoint<Name>}${AtReferencePercentageOffset | ""}${AtSelfPercentageOffset | ""}${AtSecondsOffset | ""}`;

/** The span whose start or end is the reference point, and whose duration is the reference duration; everything so far spans from 0 to the latest end. */
export type PositionReference =
    | { kind: 'previousEntry' }
    | { kind: 'entry'; name: string }
    | { kind: 'everythingSoFar' };

export type PositionAnchor = 'start' | 'end';

/** A position's offset from its reference point, as the sum of one amount of each kind. */
export interface PositionOffset {
    seconds: Seconds;
    /** A fraction of the reference duration. */
    referenceFraction: number;
    /** A fraction of the inserted entry's duration. */
    selfFraction: number;
}

/** What an `at` means: a reference point and duration, and an offset from that point. */
export interface PositionDescriptor {
    reference: PositionReference;
    anchor: PositionAnchor;
    offset: PositionOffset;
}

/** The kinds of offset, in the order they're written. */
const offsetKindOrder = ['referenceFraction', 'selfFraction', 'seconds'] as const satisfies readonly (keyof PositionOffset)[];

/** One offset: a sign, `=` for the inserted entry's duration, an amount whose exponent may have its own sign, and `%` for a share. */
const offsetPattern = /([+-])(=?)((?:[eE][+-]|[^+\-%])*)(%?)/y;

function parseAt(at: At): PositionDescriptor {
    if (typeof at === 'number')
        return {reference: {kind: 'everythingSoFar'}, anchor: 'start', offset: {seconds: at, referenceFraction: 0, selfFraction: 0}};

    const [, name = '', mark, offsetsText = ''] = /^(\w*)(<<|>>|<|>)?(.*)$/s.exec(at) ?? [];
    if (name && (mark === '<<' || mark === '>>')) throw errors.nameBeforeSequenceMark(at, mark);
    const reference: PositionReference = mark === '<<' || mark === '>>' ? {kind: 'everythingSoFar'}
        : name ? {kind: 'entry', name}
        : {kind: 'previousEntry'};
    const anchor: PositionAnchor = mark === '<' || mark === '<<' ? 'start' : 'end';

    const offset: PositionOffset = {seconds: 0, referenceFraction: 0, selfFraction: 0};
    let previousKindIndex = -1;
    offsetPattern.lastIndex = 0;
    while (offsetPattern.lastIndex < offsetsText.length) {
        const [, sign, equals, amountText = '', percent] = offsetPattern.exec(offsetsText) ?? [];
        if (!sign) throw errors.offsetWithoutSign(at);
        if (!amountText) throw errors.offsetWithoutAmount(at, sign);
        if (equals && !percent) throw errors.equalsWithoutPercent(at);
        const amount = Number(amountText);
        if (!amountText.trim() || Number.isNaN(amount)) throw errors.invalidOffsetAmount(at, amountText);

        const kind: keyof PositionOffset = !percent ? 'seconds' : equals ? 'selfFraction' : 'referenceFraction';
        const kindIndex = offsetKindOrder.indexOf(kind);
        if (kindIndex === previousKindIndex) throw errors.repeatedOffsetKind(at, kind);
        if (kindIndex < previousKindIndex) throw errors.misorderedOffsets(at, offsetKindOrder);
        previousKindIndex = kindIndex;

        const signed = sign === '-' ? -amount : amount;
        offset[kind] = percent ? signed / 100 : signed;
    }
    return {reference, anchor, offset};
}

/**
 * What an entry's `at` means; without one, it starts at the previous entry's end.
 * An `at` must follow the syntax, its offsets must be finite, and the entry it refers to must come before it; `entry` is this entry's name, or its place from 1.
 */
export function createPositionDescriptor(at: At = '>', earlierNames: readonly string[], entry: string | number): PositionDescriptor {
    const position = parseAt(at);
    const {reference, offset} = position;
    for (const amount of Object.values(offset))
        assertFinite(amount, () => errors.infinitePosition(entry, at));
    if (reference.kind === 'entry')
        assertIncludes(earlierNames, reference.name, () => errors.unknownReference(entry, reference.name));
    return position;
}
