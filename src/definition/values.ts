import {errors} from "../errors.ts";
import type {Offset} from "../types.ts";
import {assertInRange, assertNotEmpty} from "../utils/assertions.ts";
import {sortedEntriesOf} from "../utils/records.ts";

/** Values keyed by their offset, from 0 to 1. */
export type ValuesByOffset<Value> = { readonly [offset: number]: Value | null };

/**
 * One property's values: one value to animate to, values listed evenly from 0 to 1, or values keyed by offset.
 * `null` at an end stands for the value underneath, and one between the ends is skipped.
 * An array is always a list, and a plain object is always keyed by offset; anything else is one value.
 */
export type PropertyValues<Value> = Value | readonly (Value | null)[] | ValuesByOffset<Value>;

/** One value at its offset. A `null` value, which only a stop at 0 or 1 can have, is the value underneath. */
export interface TweenStop<Value = unknown> {
    offset: Offset;
    value: Value | null;
}

export function isValueList<Value>(values: PropertyValues<Value>): values is readonly (Value | null)[] {
    return Array.isArray(values);
}

/** Only a plain object is keyed by offset, so a platform's values can be instances of a class. */
export function isKeyedByOffset<Value>(values: PropertyValues<Value>): values is ValuesByOffset<Value> {
    if (typeof values !== 'object' || values === null || Array.isArray(values)) return false;
    const prototype: unknown = Object.getPrototypeOf(values);
    return prototype === null || Object.getPrototypeOf(prototype) === null;
}

/** The stops one property's values stand for, in order, with one at each end; `property` names it in messages. Whether the values suit the property is for the platform to say. */
export function createStops<Value>(property: string, values: PropertyValues<Value>): readonly TweenStop<Value>[] {
    const givenStops = isValueList(values) ? createListedStops(values)
        : isKeyedByOffset(values) ? createKeyedStops(property, values)
        : [{offset: 1, value: values ?? null}];
    assertNotEmpty(givenStops.filter(({value}) => value !== null), () => errors.noValues(property));

    const stops = givenStops.filter(({offset, value}) => value !== null || offset === 0 || offset === 1);
    if (stops[0]?.offset !== 0) stops.unshift({offset: 0, value: null});
    if (stops.at(-1)?.offset !== 1) stops.push({offset: 1, value: null});
    return stops;
}

/** Values spread evenly from 0 to 1; a list of one is the same as its value alone. */
function createListedStops<Value>(values: readonly (Value | null)[]): TweenStop<Value>[] {
    const lastIndex = values.length - 1;
    return values.map((value, index) => ({offset: lastIndex === 0 ? 1 : index / lastIndex, value: value ?? null}));
}

function createKeyedStops<Value>(property: string, values: ValuesByOffset<Value>): TweenStop<Value>[] {
    for (const offset of Object.keys(values))
        assertInRange(Number(offset), 0, 1, () => errors.offsetOutOfRange(property, offset));
    return sortedEntriesOf(values).map(([offset, value]) => ({offset, value: value ?? null}));
}
