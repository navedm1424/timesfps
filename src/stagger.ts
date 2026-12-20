import {checkEasingSpecifier, type EasingSpecifier, resolveEasing} from "./easing-specifier.ts";
import type {DelayFunction} from "./playback-options.ts";
import type {Seconds} from "./types.ts";
import {checkNumber} from "./utils/validation.ts";

export type StaggerOrigin = 'first' | 'last' | 'center' | number;

/** `step` spaces neighbouring elements; `spread` is how far apart the origin's and the farthest element's delays are. */
export type StaggerSpacing = { step: Seconds; spread?: never } | { spread: Seconds; step?: never };

/** `startDelay` is the origin's delay. */
export interface StaggerOptions {
    startDelay?: Seconds;
    from?: StaggerOrigin;
    easing?: EasingSpecifier;
}

/** A delay function that spaces elements out from the origin, `from`. */
export function stagger(step: Seconds, options?: StaggerOptions): DelayFunction;
export function stagger(options: StaggerSpacing & StaggerOptions): DelayFunction;
export function stagger(stepOrOptions: Seconds | (StaggerSpacing & StaggerOptions), options: StaggerOptions = {}): DelayFunction {
    const spacedOptions: StaggerSpacing & StaggerOptions = typeof stepOrOptions === 'number' ? {...options, step: stepOrOptions} : stepOrOptions;
    const {step, spread, startDelay = 0, from = 'first', easing} = spacedOptions;
    if ((step === undefined) === (spread === undefined))
        throw new TypeError("A stagger takes either `step` or `spread`.");
    checkNumber(step, "The stagger's step");
    checkNumber(spread, "The stagger's spread");
    checkNumber(startDelay, "The stagger's start delay");
    if (typeof from === 'number') checkNumber(from, "The stagger's origin");
    if (easing !== undefined) checkEasingSpecifier(easing, "The stagger's easing");
    const spacingEasing = resolveEasing(easing ?? 'linear');
    const calcSpreadDelay = (index: number, total: number): Seconds => {
        const origin = calcOriginIndex(from, total);
        const farthestDistance = Math.max(origin, total - 1 - origin);
        if (farthestDistance === 0) return 0;
        return spacingEasing.at(Math.abs(index - origin) / farthestDistance) * (spread ?? farthestDistance * step!);
    };
    return (index, total) => startDelay + calcSpreadDelay(index, total);
}

function calcOriginIndex(from: StaggerOrigin, total: number): number {
    switch (from) {
        case 'first': return 0;
        case 'last': return total - 1;
        case 'center': return (total - 1) / 2;
        default: return from;
    }
}
