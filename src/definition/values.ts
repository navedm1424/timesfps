import {errors} from "../errors.ts";
import {assertInRange, assertNotEmpty} from "../utils/assertions.ts";

/** Values keyed by their offset, from 0 to 1. */
export type ValuesByOffset<Value> = { readonly [offset: number]: Value | null };

/**
 * One property's values: one value to animate to, values listed evenly from 0 to 1, or values keyed by offset.
 * `null` at an end stands for the value underneath, and one between the ends is skipped.
 * An array is always a list, and a plain object is always keyed by offset; anything else is one value.
 */
export type PropertyValues<Value> = Value | readonly (Value | null)[] | ValuesByOffset<Value>;

export function isValueList<Value>(values: PropertyValues<Value>): values is readonly (Value | null)[] {
    return Array.isArray(values);
}

/** Only a plain object is keyed by offset, so a platform's values can be instances of a class. */
export function isKeyedByOffset<Value>(values: PropertyValues<Value>): values is ValuesByOffset<Value> {
    if (typeof values !== 'object' || values === null || Array.isArray(values)) return false;
    const prototype: unknown = Object.getPrototypeOf(values);
    return prototype === null || Object.getPrototypeOf(prototype) === null;
}

/** Every property must have a value other than `null`, and offsets must be from 0 to 1; whether the values suit the property is for the platform to say. */
export function validateValues(values: { readonly [property: string]: PropertyValues<unknown> }): void {
    for (const [property, propertyValues] of Object.entries(values)) {
        if (isKeyedByOffset(propertyValues)) {
            for (const offset of Object.keys(propertyValues))
                assertInRange(Number(offset), 0, 1, () => errors.offsetOutOfRange(property, offset));
        }
        const givenValues = listedValuesOf(propertyValues).filter(value => value !== null && value !== undefined);
        assertNotEmpty(givenValues, () => errors.noValues(property));
    }
}

function listedValuesOf(values: PropertyValues<unknown>): readonly unknown[] {
    if (isValueList(values)) return values;
    return isKeyedByOffset(values) ? Object.values(values) : [values];
}
