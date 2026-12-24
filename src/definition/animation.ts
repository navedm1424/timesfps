import {AnimationTiming, type AnimationTimingOptions} from "./animation-timing.ts";
import type {AnimationMapping, PlatformContract, StopsOf, ValuesOf} from "./platform-contract.ts";
import {createStops} from "./values.ts";

/** What defines an animation: a target and values that suit each other, and a timing. */
export type AnimationArgs<Platform extends PlatformContract> = [...mapping: AnimationMapping<Platform>, timing: AnimationTiming | AnimationTimingOptions];

/** Defines one animation: which targets, which values, and how it moves through them. */
export function createAnimation<Platform extends PlatformContract>(...args: AnimationArgs<Platform>): AnimationDefinition<Platform>;
export function createAnimation<Platform extends PlatformContract>(target: Platform["target"], values: ValuesOf<Platform>, timing: AnimationTiming | AnimationTimingOptions): AnimationDefinition<Platform> {
    return new AnimationDefinition<Platform>(target, values, timing);
}

/** A timing bound to a target and its properties' stops, ready to play any number of times. */
export class AnimationDefinition<Platform extends PlatformContract = PlatformContract> {
    readonly target: Platform["target"];
    readonly stops: StopsOf<Platform>;
    readonly timing: AnimationTiming;

    constructor(target: Platform["target"], values: ValuesOf<Platform>, timing: AnimationTiming | AnimationTimingOptions) {
        this.target = target;
        this.stops = Object.fromEntries(
            Object.entries(values).map(([property, propertyValues]) => [property, createStops(property, propertyValues)])
        ) as StopsOf<Platform>;
        this.timing = timing instanceof AnimationTiming ? timing : AnimationTiming.of(timing);
    }
}
