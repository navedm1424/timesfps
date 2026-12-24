import {errors} from "../errors.ts";
import type {TransitionOptions} from "../transition.ts";
import type {Seconds} from "../types.ts";
import {assertFinite, assertIncludes, assertNotNaN} from "../utils/assertions.ts";

/** The delay of each target, from its index among total: what `delay` takes besides a number. */
export type DelayFunction = (index: number, total: number) => Seconds;

export type RepeatMode = 'loop' | 'reverse' | 'mirror';

export interface RepeatOptions {
    /** How many times it plays again after the first; `Infinity` repeats forever. */
    repeat?: number;
    /** How long it waits before each repeat. */
    repeatDelay?: Seconds;
    /** `loop` starts every repeat over, `reverse` plays every other one backwards, and `mirror` swaps the values of every other one. */
    repeatMode?: RepeatMode;
}

/** The options of a timing: a delay before the first play, and how it repeats. */
export interface PlaybackOptions extends RepeatOptions {
    delay?: Seconds | DelayFunction;
}

/** A transition with the options of its timing spread into it. */
export type AnimationTimingOptions = TransitionOptions & PlaybackOptions;

/** One run through a transition, with its delay and repeats, all as the author wrote them. */
export class AnimationTiming {
    private constructor(
        readonly transition: TransitionOptions,
        readonly options: PlaybackOptions
    ) {
        validatePlaybackOptions(options);
    }

    /** One object is split by key into its transition and its options. */
    static of(timing: AnimationTimingOptions): AnimationTiming;
    static of(transition: TransitionOptions, options?: PlaybackOptions): AnimationTiming;
    static of(transition: TransitionOptions | AnimationTimingOptions, options?: PlaybackOptions): AnimationTiming {
        const entries = Object.entries({...transition, ...options}).filter(([, value]) => value !== undefined);
        return new AnimationTiming(
            Object.fromEntries(entries.filter(([key]) => !isPlaybackKey(key))) as unknown as TransitionOptions,
            Object.fromEntries(entries.filter(([key]) => isPlaybackKey(key))) as PlaybackOptions
        );
    }
}

const playbackKeys = {delay: true, repeat: true, repeatDelay: true, repeatMode: true} as const satisfies { [Key in keyof PlaybackOptions]-?: true };

/** Every other key belongs to the transition. */
function isPlaybackKey(key: string): boolean {
    return Object.hasOwn(playbackKeys, key);
}

const repeatModes: readonly RepeatMode[] = ['loop', 'reverse', 'mirror'];

/** Delays must be finite, the repeat count a number, and the repeat mode a known one. */
function validatePlaybackOptions({delay, repeat, repeatDelay, repeatMode}: PlaybackOptions): void {
    if (typeof delay !== 'function') assertFinite(delay, errors.invalidDelay);
    assertNotNaN(repeat, errors.invalidRepeatCount);
    assertFinite(repeatDelay, errors.invalidRepeatDelay);
    assertIncludes(repeatModes, repeatMode, errors.unknownRepeatMode);
}
