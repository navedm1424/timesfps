import type {Oscillation} from "../playback-options.ts";

/** What a flip flips: time, values, or both at once. */
export type Flip = Oscillation | 'both';

export function flipsTime(flip: Flip | undefined): boolean {
    return flip === 'time' || flip === 'both';
}

export function flipsValues(flip: Flip | undefined): boolean {
    return flip === 'values' || flip === 'both';
}

/** Whether flipping by `flip` runs what it flips back to front: flipping time or values does, and flipping both turns it back again. */
export function reversesOrder(flip: Flip | undefined): boolean {
    return flip === 'time' || flip === 'values';
}

/** Flipping by `first`, then by `second`: what both flip cancels out. */
export function composedFlip(first: Flip | undefined, second: Flip | undefined): Flip | undefined {
    const time = flipsTime(first) !== flipsTime(second);
    const values = flipsValues(first) !== flipsValues(second);
    if (time && values) return 'both';
    return time ? 'time' : values ? 'values' : undefined;
}
