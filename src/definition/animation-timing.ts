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

/**
 * What every other iteration of an oscillating repeat flips: its time, so it plays backwards,
 * or its values, so it runs from the end values to the start ones with its easing forwards.
 */
export type Oscillation = 'time' | 'values';

/** The repeat options in the form the later stages read, with every default filled in. */
export interface RepeatDescriptor {
    /** How many iterations follow its first; `Infinity` repeats forever. */
    repeatCount: number;
    /** How long it waits before each repeat. */
    repeatDelay: Seconds;
    /** Without it, every repeat starts over. */
    oscillation?: Oscillation;
}

/** The options of a timing: a delay before the first play, and how it repeats. */
export interface PlaybackOptions extends RepeatOptions {
    delay?: Seconds | DelayFunction;
}

/** A transition with the options of its timing spread into it. */
export type AnimationTimingOptions = TransitionOptions & PlaybackOptions;

/** One run through a transition, with its delay and repeats. */
export class AnimationTiming {
    /** The transition as the author wrote it. */
    readonly transition: TransitionOptions;
    /** Before its first iteration: every target's, or a function that gives each target's. */
    readonly delay: Seconds | DelayFunction;
    /** How it repeats after its first iteration. */
    readonly repetition: RepeatDescriptor;

    private constructor(transition: TransitionOptions, options: PlaybackOptions) {
        validatePlaybackOptions(options);
        const {delay = 0, ...repeatOptions} = options;
        this.transition = transition;
        this.delay = delay;
        this.repetition = createRepeatDescriptor(repeatOptions);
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

/** Only the form changes: counts and delays stay as given, even those no play can run. */
function createRepeatDescriptor({repeat = 0, repeatDelay = 0, repeatMode = 'loop'}: RepeatOptions): RepeatDescriptor {
    const oscillation: Oscillation | undefined = repeatMode === 'reverse' ? 'time' : repeatMode === 'mirror' ? 'values' : undefined;
    return {repeatCount: repeat, repeatDelay, ...(oscillation && {oscillation})};
}

/** Delays must be finite, the repeat count a number, and the repeat mode a known one. */
function validatePlaybackOptions({delay, repeat, repeatDelay, repeatMode}: PlaybackOptions): void {
    if (typeof delay !== 'function') assertFinite(delay, errors.invalidDelay);
    assertNotNaN(repeat, errors.invalidRepeatCount);
    assertFinite(repeatDelay, errors.invalidRepeatDelay);
    assertIncludes(repeatModes, repeatMode, errors.unknownRepeatMode);
}
