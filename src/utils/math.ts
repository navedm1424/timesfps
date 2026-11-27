/** Exact at both ends: `from` at 0 and `to` at 1. */
export function lerp(from: number, to: number, amount: number): number {
    return from * (1 - amount) + to * amount;
}

/** The amount at which `lerp` from `from` to `to` gives `value`. */
export function invLerp(from: number, to: number, value: number): number {
    return (value - from) / (to - from);
}

/** Maps `value` from the range `fromStart`–`fromEnd` onto the range `toStart`–`toEnd`. */
export function remap(value: number, fromStart: number, fromEnd: number, toStart: number, toEnd: number): number {
    return lerp(toStart, toEnd, invLerp(fromStart, fromEnd, value));
}

/** `value` kept within `low`–`high`. */
export function clamp(value: number, low: number, high: number): number {
    return Math.min(Math.max(value, low), high);
}

/**
 * The input between `low` and `high` at which `fn`, which only rises or only falls there, reaches `target`:
 * Newton's method kept inside a shrinking bracket, bisecting whenever a step leaves it.
 */
export function solveMonotone(
    fn: (input: number) => number,
    derivative: (input: number) => number,
    target: number,
    low: number,
    high: number,
    tolerance = 1e-12,
    maxIterations = 64
): number {
    const lowOutput = fn(low);
    const highOutput = fn(high);
    if (target === lowOutput) return low;
    if (target === highOutput) return high;

    const rising = highOutput >= lowOutput;
    let input = (low + high) / 2;
    for (let iteration = 0; iteration < maxIterations; iteration++) {
        const error = fn(input) - target;
        if (Math.abs(error) <= tolerance) return input;
        if ((error < 0) === rising) low = input;
        else high = input;

        const newtonInput = input - error / derivative(input);
        input = newtonInput > low && newtonInput < high ? newtonInput : (low + high) / 2;
    }
    return input;
}

/** Where `fn` is 0 at one of the inputs, or crosses 0 between two neighboring ones at which it has opposite signs, found by bisection; a NaN output has no sign. */
export function rootsAcross(fn: (input: number) => number, inputs: readonly number[], steps = 60): number[] {
    const outputs = inputs.map(fn);
    return inputs.flatMap((input, index) => {
        const [output, nextOutput] = [outputs[index]!, outputs[index + 1]];
        if (output === 0) return [input];
        const crossesToNext = nextOutput !== undefined && output * nextOutput < 0;
        return crossesToNext ? [rootBetween(fn, input, inputs[index + 1]!, Math.sign(output), steps)] : [];
    });
}

/** Where `fn`, which has the sign `lowSign` at `low` and the opposite one at `high`, crosses 0 between them, by bisection. */
function rootBetween(fn: (input: number) => number, low: number, high: number, lowSign: number, steps: number): number {
    for (let step = 0; step < steps; step++) {
        const middle = (low + high) / 2;
        if (Math.sign(fn(middle)) === lowSign) low = middle;
        else high = middle;
    }
    return (low + high) / 2;
}

const inverseGoldenRatio = (Math.sqrt(5) - 1) / 2;

/** The height of the one peak of `fn` between `low` and `high`, by golden-section search. */
export function peakOf(fn: (input: number) => number, low: number, high: number, steps = 30): number {
    let [left, right] = [high - inverseGoldenRatio * (high - low), low + inverseGoldenRatio * (high - low)];
    let [leftOutput, rightOutput] = [fn(left), fn(right)];
    for (let step = 0; step < steps; step++) {
        if (leftOutput < rightOutput) {
            [low, left, leftOutput] = [left, right, rightOutput];
            right = low + inverseGoldenRatio * (high - low);
            rightOutput = fn(right);
        } else {
            [high, right, rightOutput] = [right, left, leftOutput];
            left = high - inverseGoldenRatio * (high - low);
            leftOutput = fn(left);
        }
    }
    return Math.max(leftOutput, rightOutput);
}
