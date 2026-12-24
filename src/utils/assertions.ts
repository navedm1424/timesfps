/** The error a failed assertion throws, or a callback that makes it from what was asserted. */
export type ErrorSource<Args extends unknown[]> = Error | ((...args: Args) => Error);

function errorFrom<Args extends unknown[]>(error: ErrorSource<Args>, ...args: Args): Error {
    return typeof error === 'function' ? error(...args) : error;
}

/** Throws when the value is `undefined`. */
export function assertDefined<Value>(value: Value, error: ErrorSource<[value: Value]>): asserts value is Exclude<Value, undefined> {
    if (value === undefined) throw errorFrom(error, value);
}

/** Throws unless the value, when it's given, is a finite number. */
export function assertFinite(value: number | undefined, error: ErrorSource<[value: number]>): void {
    if (value !== undefined && !Number.isFinite(value)) throw errorFrom(error, value);
}

/** Throws unless the value, when it's given, is a number, which can be infinite. */
export function assertNotNaN(value: number | undefined, error: ErrorSource<[value: number]>): void {
    if (value !== undefined && (typeof value !== 'number' || Number.isNaN(value))) throw errorFrom(error, value);
}

/** Throws unless the items include the item, when it's given. */
export function assertIncludes<Item>(
    items: readonly Item[],
    item: Item | undefined,
    error: ErrorSource<[items: readonly Item[], item: Item]>
): void {
    if (item !== undefined && !items.includes(item)) throw errorFrom(error, items, item);
}

/** Throws unless the value is from `min` to `max`, both included. */
export function assertInRange(value: number, min: number, max: number, error: ErrorSource<[value: number, min: number, max: number]>): void {
    if (!(value >= min && value <= max)) throw errorFrom(error, value, min, max);
}

/** Throws unless the text matches the pattern. */
export function assertMatches(text: string, pattern: RegExp, error: ErrorSource<[text: string, pattern: RegExp]>): void {
    if (!pattern.test(text)) throw errorFrom(error, text, pattern);
}

/** Throws when an earlier entry has the name. */
export function assertUnique(
    name: string,
    earlierNames: readonly string[],
    error: ErrorSource<[name: string, earlierNames: readonly string[]]>
): void {
    if (earlierNames.includes(name)) throw errorFrom(error, name, earlierNames);
}

export function assertNotEmpty<Item>(items: readonly Item[], error: ErrorSource<[items: readonly Item[]]>): void {
    if (items.length === 0) throw errorFrom(error, items);
}
