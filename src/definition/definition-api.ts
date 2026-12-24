import {type AnimationArgs, type AnimationDefinition, createAnimation} from "./animation.ts";
import type {PlatformContract} from "./platform-contract.ts";
import {sequence, type SequenceDefinition, type SequenceDefinitionBuilder, type SequenceMapping} from "./sequence.ts";
import type {SequenceTiming} from "./sequence-timing.ts";

/** What authors define animations with, typed by what their platform can animate. */
export interface DefinitionAPI<Platform extends PlatformContract> {
    /** Defines one animation: which targets, which values, and how it moves through them. */
    createAnimation(...args: AnimationArgs<Platform>): AnimationDefinition<Platform>;
    /** A sequence built entry by entry, typed by the platforms of the definitions added to it. */
    sequence(): SequenceDefinitionBuilder;
    /** A sequence timing given with its mapping. */
    sequence<Timing extends SequenceTiming>(timing: Timing, mapping: SequenceMapping<Platform, Timing>): SequenceDefinition<Platform>;
}

/** The definition API of a platform, or of several as a union of their contracts. Only the types differ between platforms. */
export function createDefinitionAPI<Platform extends PlatformContract>(): DefinitionAPI<Platform> {
    return {createAnimation, sequence};
}
