import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {AnimationTiming} from "../src/animation-timing.ts";
import {animation} from "../src/animation.ts";
import {type AnimationValues, resolveTargets} from "../src/dom/mapping.ts";
import {CubicBezierEasing, type Easing, StepsEasing} from "../src/easing.ts";
import {linear} from "../src/easing-specifier.ts";
import {NumericStops} from "./numeric-stops.ts";
import {type AnimationPlan, plan, type Plan, type SequencePlan} from "../src/plan.ts";
import {SequenceDefinition} from "../src/sequence.ts";
import {SequenceTiming} from "../src/sequence-timing.ts";
import type {PlaybackOptions, RepeatDescriptor, RepeatOptions} from "../src/playback-options.ts";
import type {TransitionOptions} from "../src/transition.ts";
import type {Seconds} from "../src/types.ts";
import {lerp} from "../src/utils/math.ts";
import {sortedEntriesOf} from "../src/utils/records.ts";
import type {NativeKeyframe} from "../src/waapi/keyframes.ts";
import type {NativeEffect} from "../src/waapi/native-effect.ts";
import {cssEasingOf, type NativeEasing} from "../src/waapi/native-easing.ts";
import {naming, type EntryPath} from "../src/naming.ts";
import {TrackItemBuilder} from "../src/tracks/track-entry-builder.ts";
import {assignHolds, dropCoveredEntries} from "../src/tracks/track-layering.ts";
import {createTracks, type Track, type Tracks} from "../src/tracks/tracks.ts";
import type {TrackGroup, TrackItem} from "../src/tracks/track-entries.ts";
import {IteratedTimingFunction} from "../src/tracks/timing-function.ts";
import {TweenStops} from "../src/tween-stops.ts";
import {createNativeEffects, type NativeEffects} from "../src/waapi/native-effects.ts";

const element = {} as Element;
const scope = {} as Element;
const line = {x: {0: 0, 1: 1}};

/** The page values come from: it takes any value, a bare number has no unit, and every property is `currentValue` now. */
let currentValue = '0.25';
vi.stubGlobal('CSS', {supports: () => true, registerProperty: () => {}});
vi.stubGlobal('getComputedStyle', () => ({getPropertyValue: () => currentValue}));

function numericStopsOf(values: { [offset: number]: number }): NumericStops {
    return new NumericStops(sortedEntriesOf(values).map(([offset, value]) => ({offset, value})));
}

/** The same values played backwards, as a mirrored play shows them. */
function reversedOf(stops: NumericStops): NumericStops {
    return new NumericStops(stops.stops.map(({offset, value}) => ({offset: 1 - offset, value})).reverse());
}

function animationPlanOf(timing: AnimationTiming, elements: readonly Element[], values: AnimationValues = line): AnimationPlan {
    return plan(animation(elements, values, timing), target => resolveTargets(target, scope))!;
}

/** The timing's definition, with each animation leaf's values and elements by its path; a leaf without elements given has `element`. */
function sequencePlanOf(
    timing: SequenceTiming,
    valuesByPath: { [path: EntryPath]: AnimationValues },
    elementsByPath: { [path: EntryPath]: Element[] } = {}
): SequencePlan {
    const mappingOf = (sequenceTiming: SequenceTiming, path: EntryPath | undefined): object => Object.fromEntries(sequenceTiming.entries.map(entry => {
        const entryPath = naming.entryPathOf(path, entry.name);
        return [entry.name, 'sequence' in entry ? mappingOf(entry.sequence, entryPath) : [elementsByPath[entryPath] ?? [element], valuesByPath[entryPath]]];
    }));
    return plan(SequenceDefinition.of(timing, mappingOf(timing, undefined) as never), target => resolveTargets(target, scope))!;
}

/** How a sequence repeats, as a plan gives it; what's left out is as a sequence that doesn't repeat has it. */
type SequenceRepeats = Partial<RepeatDescriptor>;

/** The plan with the sequence at each path in `repeatsByPath` repeating as given there; paths are within the plan. */
function withRepeats(plan: SequencePlan, repeatsByPath: { [path: EntryPath]: SequenceRepeats }, path?: EntryPath): SequencePlan {
    const entries = [...plan.entries].map(([name, entry]): [string, Plan] => {
        if (entry.type === 'animation')
            return [name, entry];
        const entryPath = naming.entryPathOf(path, name);
        return [name, {...withRepeats(entry, repeatsByPath, entryPath), repetition: {...entry.repetition, ...repeatsByPath[entryPath]}}];
    });
    return {...plan, entries: new Map(entries)};
}

/** Where an entry placed right after the sequence starts, which is the sequence's span duration; paths are within the sequence. */
function sequenceEndOf(
    sequence: SequenceTiming,
    valuesByPath: { [path: EntryPath]: AnimationValues },
    elementsByPath: { [path: EntryPath]: Element[] } = {}
): Seconds {
    const measuring = SequenceTiming.builder().add(sequence, 'measured').add(AnimationTiming.of({duration: 1}), 'next', 'measured>').build();
    const inMeasured = <Value>(byPath: { [path: EntryPath]: Value }) => Object.fromEntries(Object.entries(byPath).map(([path, value]) => [naming.entryPathOf('measured', path), value]));
    return sequencePlanOf(measuring, {...inMeasured(valuesByPath), next: line}, inMeasured(elementsByPath)).entries.get('next')!.start;
}

function animationEffectsOf(timing: AnimationTiming, values: AnimationValues = line, elements = [element]): NativeEffects {
    return createNativeEffects(createTracks(animationPlanOf(timing, elements, values), naming));
}

function sequenceEffectsOf(
    timing: SequenceTiming,
    valuesByPath: { [path: EntryPath]: AnimationValues },
    elementsByPath: { [path: EntryPath]: Element[] } = {}
): NativeEffects {
    return createNativeEffects(createTracks(sequencePlanOf(timing, valuesByPath, elementsByPath), naming));
}

/** The entry's timing function, which the tracks give as an iterated one. */
function iteratedTimingFunctionOf({timingFunction}: TrackItem | TrackGroup): IteratedTimingFunction {
    if (!(timingFunction instanceof IteratedTimingFunction)) throw new Error("The tracks give every entry an iterated timing function, but this entry has another kind.");
    return timingFunction;
}

function timingOf({delay, duration, iterations, direction, fill}: NativeEffect) {
    return {delay, duration, iterations, direction, fill};
}

function keyframesOf(effect: NativeEffect): number[][] {
    return effect.keyframes.map(({offset, value}) => [offset, Number(value)]);
}

function closeTo(rows: number[][]) {
    return rows.map(row => row.map(number => expect.closeTo(number, 9)));
}

/** The easing's output at `x`, as a browser computes it. */
function nativeOffsetAt(easing: NativeEasing | undefined, x: number): number {
    if (!easing || easing.type === 'linear') return x;
    if (easing.type === 'cubic-bezier') return new CubicBezierEasing(easing.params).at(x);
    if (easing.type === 'steps') return new StepsEasing(easing.params).at(x);

    const {points} = easing;
    if (x >= points.at(-1)!.input) return points.at(-1)!.output;
    const index = points.findLastIndex(point => point.input <= x);
    const from = points[Math.max(index, 0)]!;
    const to = points[Math.max(index, 0) + 1]!;
    return to.input > from.input ? lerp(from.output, to.output, (x - from.input) / (to.input - from.input)) : to.output;
}

function keyframesValueAt(keyframes: readonly NativeKeyframe[], progress: number): number {
    const index = Math.min(Math.max(keyframes.findLastIndex(keyframe => keyframe.offset <= progress), 0), keyframes.length - 2);
    const from = keyframes[index]!;
    const to = keyframes[index + 1]!;
    if (to.offset === from.offset) return Number(to.value);
    return lerp(Number(from.value), Number(to.value), nativeOffsetAt(from.easing, (progress - from.offset) / (to.offset - from.offset)));
}

/** The effect's value at `time`, or undefined when it has none then, as a browser computes it. */
function effectValueAt(effect: NativeEffect, time: number): number | undefined {
    const {delay, duration, iterations, direction, fill} = effect;
    const elapsed = time - delay;
    let iteration: number;
    let x: number;
    if (elapsed < 0) {
        if (fill !== 'backwards' && fill !== 'both') return undefined;
        [iteration, x] = [0, 0];
    } else if (elapsed >= duration * iterations) {
        if (fill !== 'forwards' && fill !== 'both') return undefined;
        [iteration, x] = [iterations - 1, 1];
    } else {
        iteration = Math.floor(elapsed / duration);
        x = elapsed / duration - iteration;
    }
    const backwards = direction === 'reverse'
        || (direction === 'alternate' && iteration % 2 === 1)
        || (direction === 'alternate-reverse' && iteration % 2 === 0);
    return keyframesValueAt(effect.keyframes, nativeOffsetAt(effect.easing, backwards ? 1 - x : x));
}

/** The value the track shows at `time`: the last effect that has one, as later effects show over earlier ones. */
function trackValueAt(effects: readonly NativeEffect[], time: number): number | undefined {
    let value: number | undefined;
    for (const effect of effects) value = effectValueAt(effect, time) ?? value;
    return value;
}

/** The easing's offset at `x`, with its start and end values at its edges. */
function easedOffsetAt(easing: Easing, x: number): number {
    if (x <= 0) return easing.startValue;
    if (x >= 1) return easing.endValue;
    return easing.at(x);
}

/** What the definition means at `time`: each iteration through the stops, held through the repeat delays and after the last iteration. */
function definedValueAt(easing: Easing, stops: NumericStops, iterationDuration: number, options: RepeatOptions, time: number): number {
    const {repeat: repeatCount = 0, repeatDelay = 0, repeatMode = 'loop'} = options;
    const iteration = Math.min(Math.floor(time / (iterationDuration + repeatDelay)), repeatCount);
    const x = Math.min((time - iteration * (iterationDuration + repeatDelay)) / iterationDuration, 1);
    if (iteration % 2 === 0 || repeatMode === 'loop') return stops.valueAt(easedOffsetAt(easing, x));
    if (repeatMode === 'reverse') return stops.valueAt(easedOffsetAt(easing, 1 - x));
    return reversedOf(stops).valueAt(easedOffsetAt(easing, x));
}

describe("plans", () => {
    const threeElements = [{} as Element, {} as Element, {} as Element];

    it("places an animation at its position, and ends it after its latest delay", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}, {delay: index => 0.25 + index * 0.5, repeat: 1, repeatDelay: 0.5}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'next', 'a>')
            .build();
        const sequencePlan = sequencePlanOf(sequence, {a: line, next: line}, {a: threeElements});
        expect(sequencePlan.entries.get('a')).toMatchObject({start: 0, duration: 1});
        expect(sequencePlan.entries.get('next')).toMatchObject({start: 3.75});
    });

    it("counts only the first play of an infinite animation", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}, {delay: 0.5, repeat: Infinity}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'next', 'a>')
            .build();
        const sequencePlan = sequencePlanOf(sequence, {a: line, next: line});
        expect(sequencePlan.entries.get('a')).toMatchObject({duration: 1});
        expect(sequencePlan.entries.get('next')).toMatchObject({start: 1.5});
    });

    it("resolves the targets, and starts the animation on each after its delay for it", () => {
        const timing = AnimationTiming.of({duration: 1}, {delay: index => index * 0.5});
        expect(animationPlanOf(timing, threeElements).targets).toEqual(threeElements.map((target, index) => ({target, start: index * 0.5})));
    });

    it("places an entry of a nested sequence after the outermost definition starts, and its targets after their delays too", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 0.5)
            .add(AnimationTiming.of({duration: 1}, {delay: 0.25}), 'b', 1)
            .build();
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'x')
            .add(s, 's')
            .build();
        const sequencePlan = sequencePlanOf(sequence, {x: line, 's>a': line, 's>b': line});
        const nested = sequencePlan.entries.get('s') as SequencePlan;
        expect(nested).toMatchObject({start: 2, duration: 2.25});
        expect(nested.entries.get('a')).toMatchObject({start: 2.5, targets: [{target: element, start: 2.5}]});
        expect(nested.entries.get('b')).toMatchObject({start: 3, targets: [{target: element, start: 3.25}]});
    });

    it("gives how an animation repeats: by its count, delay and oscillation, a reverse flipping its time and a mirror its values", () => {
        const repeatDescriptorOf = (options: RepeatOptions) => {
            const {repeatCount, repeatDelay, oscillation} = animationPlanOf(AnimationTiming.of({duration: 1}, options), [element]).repetition;
            return {repeatCount, repeatDelay, oscillation};
        };
        expect(repeatDescriptorOf({})).toEqual({repeatCount: 0, repeatDelay: 0, oscillation: undefined});
        expect(repeatDescriptorOf({repeat: 2, repeatDelay: 0.5})).toEqual({repeatCount: 2, repeatDelay: 0.5, oscillation: undefined});
        expect(repeatDescriptorOf({repeat: Infinity, repeatMode: 'reverse'})).toEqual({repeatCount: Infinity, repeatDelay: 0, oscillation: 'time'});
        expect(repeatDescriptorOf({repeat: 1, repeatDelay: 1, repeatMode: 'mirror'})).toEqual({repeatCount: 1, repeatDelay: 1, oscillation: 'values'});
    });

    it("doesn't repeat an animation without duration, nor a sequence", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 0}, {repeat: 2, repeatDelay: 0.5, repeatMode: 'mirror'}), 'a')
            .build();
        const sequencePlan = sequencePlanOf(sequence, {a: line});
        expect(sequencePlan.entries.get('a')!.repetition).toEqual({repeatCount: 0, repeatDelay: 0});
        expect(sequencePlan.repetition).toEqual({repeatCount: 0, repeatDelay: 0});
    });

    it("refers to an entry's start before its delay, and ends a sequence with its latest entry", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a')
            .add(AnimationTiming.of({duration: 2}, {delay: 0.25}), 'b', '+0.5')
            .add(AnimationTiming.of({duration: 1}), 'c', 'b<+0')
            .build();
        const sequencePlan = sequencePlanOf(sequence, {a: line, b: line, c: line});
        expect(sequencePlan.entries.get('b')).toMatchObject({start: 1.5});
        expect(sequencePlan.entries.get('c')).toMatchObject({start: 1.5});
        expect(sequencePlan).toMatchObject({start: 0, duration: 3.75});
        expect(sequenceEndOf(sequence, {a: line, b: line, c: line})).toBe(3.75);
    });

    it("measures a share of an entry from its position, its delay included", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}, {delay: 1}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'b', 'a<+50%')
            .add(AnimationTiming.of({duration: 2}), 'c', 'b>-=50%')
            .build();
        const sequencePlan = sequencePlanOf(sequence, {a: line, b: line, c: line});
        expect(sequencePlan.entries.get('b')).toMatchObject({start: 1});
        expect(sequencePlan.entries.get('c')).toMatchObject({start: 1});
    });

    it("keeps an entry with no targets at its position, taking no time there, however it repeats, but gives it no plan", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a')
            .add(AnimationTiming.of({duration: 1}, {delay: 1, repeat: Infinity}), 'b', '>+2')
            .add(AnimationTiming.of({duration: 1}), 'c', 'b>')
            .add(AnimationTiming.of({duration: 1}), 'd', '>>+1')
            .build();
        const sequencePlan = sequencePlanOf(sequence, {a: line, b: line, c: line, d: line}, {b: [], d: []});
        expect([...sequencePlan.entries.keys()]).toEqual(['a', 'c']);
        expect(sequencePlan.entries.get('c')).toMatchObject({start: 3});
        expect(sequencePlan).toMatchObject({duration: 5});
        expect(sequenceEndOf(sequence, {a: line, b: line, c: line, d: line}, {b: [], d: []})).toBe(5);
    });

    it("has no plan for an animation without targets, nor for a sequence with none in it, at any depth", () => {
        const resolveNone = () => [];
        expect(plan(animation([], line, AnimationTiming.of({duration: 1})), resolveNone)).toBeUndefined();

        const inner = SequenceTiming.builder().add(AnimationTiming.of({duration: 1}), 'a').build();
        const outer = SequenceTiming.builder().add(inner, 's').add(AnimationTiming.of({duration: 1}), 'b').build();
        expect(plan(SequenceDefinition.of(outer, {s: {a: [[], line]}, b: [[], line]} as never), resolveNone)).toBeUndefined();

        const sequencePlan = sequencePlanOf(outer, {'s>a': line, b: line}, {'s>a': []});
        expect([...sequencePlan.entries.keys()]).toEqual(['b']);
        expect(sequencePlan.entries.get('b')).toMatchObject({start: 0});
    });

    it("counts no repeat delays in the span of an animation without duration, which doesn't repeat", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 0}, {repeat: 2, repeatDelay: 0.5}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'next', 'a>')
            .build();
        expect(sequencePlanOf(sequence, {a: line, next: line}).entries.get('next')).toMatchObject({start: 0});
    });

});

describe("createNativeEffects plans", () => {
    const play = {duration: 1};
    const effectsOf = (timing: AnimationTiming) => animationEffectsOf(timing).get(element)!.x!;
    const repeats = (options: PlaybackOptions) => effectsOf(AnimationTiming.of(play, {repeatDelay: 0.5, ...options}));

    it("plays once with the easing on the effect and the stops as keyframes", () => {
        const [effect, ...rest] = effectsOf(AnimationTiming.of({duration: 1, easing: 'easeInOut'}));
        expect(rest).toEqual([]);
        expect(timingOf(effect!)).toEqual({delay: 0, duration: 1, iterations: 1, direction: 'normal', fill: 'both'});
        expect(effect!.easing).toEqual({type: 'cubic-bezier', params: [0.42, 0, 0.58, 1]});
        expect(keyframesOf(effect!)).toEqual([[0, 0], [1, 1]]);
    });

    it("repeats natively without a repeat delay", () => {
        expect(effectsOf(AnimationTiming.of(play, {repeat: 2, repeatMode: 'loop'})).map(timingOf))
            .toEqual([{delay: 0, duration: 1, iterations: 3, direction: 'normal', fill: 'both'}]);
        expect(effectsOf(AnimationTiming.of(play, {repeat: 2, repeatMode: 'reverse'})).map(timingOf))
            .toEqual([{delay: 0, duration: 1, iterations: 3, direction: 'alternate', fill: 'both'}]);
    });

    it("loops as [original+hold] × repeatCount, then original on its own", () => {
        const effects = repeats({repeat: 2, repeatMode: 'loop'});
        expect(effects.map(timingOf)).toEqual([
            {delay: 0, duration: 1.5, iterations: 2, direction: 'normal', fill: 'both'},
            {delay: 3, duration: 1, iterations: 1, direction: 'normal', fill: 'forwards'}
        ]);
        expect(keyframesOf(effects[0]!)).toEqual(closeTo([[0, 0], [2 / 3, 1], [1, 1]]));
        expect(keyframesOf(effects[1]!)).toEqual(closeTo([[0, 0], [1, 1]]));
    });

    it("loops forever as [original+hold] × ∞", () => {
        expect(repeats({repeat: Infinity, repeatMode: 'loop'}).map(timingOf))
            .toEqual([{delay: 0, duration: 1.5, iterations: Infinity, direction: 'normal', fill: 'backwards'}]);
    });

    it("mirrors an odd play count as [original+hold, backward+hold] × repeatCount/2, then original on its own", () => {
        const effects = repeats({repeat: 2, repeatMode: 'mirror'});
        expect(effects.map(timingOf)).toEqual([
            {delay: 0, duration: 3, iterations: 1, direction: 'normal', fill: 'both'},
            {delay: 3, duration: 1, iterations: 1, direction: 'normal', fill: 'forwards'}
        ]);
        expect(keyframesOf(effects[0]!)).toEqual(closeTo([[0, 0], [1 / 3, 1], [0.5, 1], [5 / 6, 0], [1, 0]]));
    });

    it("mirrors an even play count as [original+hold, backward+hold] × (playCount−2)/2, then [original+hold, backward] once", () => {
        const effects = repeats({repeat: 3, repeatMode: 'mirror'});
        expect(effects.map(timingOf)).toEqual([
            {delay: 0, duration: 3, iterations: 1, direction: 'normal', fill: 'both'},
            {delay: 3, duration: 2.5, iterations: 1, direction: 'normal', fill: 'forwards'}
        ]);
        expect(keyframesOf(effects[1]!)).toEqual(closeTo([[0, 0], [0.4, 1], [0.6, 1], [1, 0]]));
    });

    it("mirrors two plays as [original+hold, backward] once", () => {
        expect(repeats({repeat: 1, repeatMode: 'mirror'}).map(timingOf))
            .toEqual([{delay: 0, duration: 2.5, iterations: 1, direction: 'normal', fill: 'both'}]);
    });

    it("mirrors forever as [original+hold, backward+hold] × ∞", () => {
        expect(repeats({repeat: Infinity, repeatMode: 'mirror'}).map(timingOf))
            .toEqual([{delay: 0, duration: 3, iterations: Infinity, direction: 'normal', fill: 'backwards'}]);
    });

    it("puts each keyframe's easing on the way to the next one", () => {
        const [repeating] = animationEffectsOf(AnimationTiming.of({duration: 1, easing: 'easeIn'}, {repeat: 1, repeatDelay: 0.5})).get(element)!.x!;
        expect(repeating!.keyframes.map(({easing}) => easing?.type)).toEqual(['cubic-bezier', undefined, undefined]);
    });

    it("jumps to the end values for a play without duration", () => {
        const effects = effectsOf(AnimationTiming.of({duration: 0}));
        expect(effects.map(timingOf)).toEqual([{delay: 0, duration: 0, iterations: 1, direction: 'normal', fill: 'both'}]);
        expect(keyframesOf(effects[0]!)).toEqual([[0, 0], [1, 1]]);
    });

    it("plays a play without duration once, whatever its repeats", () => {
        const effects = effectsOf(AnimationTiming.of({duration: 0}, {repeat: 1, repeatDelay: 0.5, repeatMode: 'mirror'}));
        expect(effects.map(timingOf)).toEqual([{delay: 0, duration: 0, iterations: 1, direction: 'normal', fill: 'both'}]);
        expect([trackValueAt(effects, 0.25), trackValueAt(effects, 1)]).toEqual([1, 1]);
    });

    it("adds each element's staggered delay to its effects", () => {
        const elements = [{} as Element, {} as Element, {} as Element];
        const timing = AnimationTiming.of({duration: 1}, {repeat: 2, repeatDelay: 0.5, repeatMode: 'loop', delay: index => index * 0.25});
        const tracks = animationEffectsOf(timing, line, elements);
        expect(elements.map(element => tracks.get(element)!.x!.map(({delay}) => delay))).toEqual([[0, 3], [0.25, 3.25], [0.5, 3.5]]);
    });
});

const valuesWithStop = {x: {0: 0, 0.4: 0.7, 1: 1}};
const stopsWithStop = numericStopsOf(valuesWithStop.x);
const transitions: [string, TransitionOptions, number][] = [
    ['a cubic Bézier easing', {duration: 1, easing: 'easeInOut'}, 1e-6],
    ['an overshooting cubic Bézier easing', {duration: 1, easing: [0.3, 1.6, 0.6, 1]}, 1e-6],
    ['a jump-start steps easing', {duration: 1, easing: [4, 'jumpStart']}, 1e-6],
    ['a jump-end steps easing', {duration: 1, easing: [3, 'jumpEnd']}, 1e-6],
    ['a spring', {duration: 1, bounce: 0.4}, 2e-3]
];

/**
 * Compares the track with the defined value from the track's first start on, at times that miss the round ones, where steps and repeats jump.
 * Before it, a fill backwards shows a jump right at the start as already made, which only an effect's own steps easing avoids.
 */
function expectTrackToFollow(effects: readonly NativeEffect[], definedAt: (time: number) => number, tolerance: number, span: number, label = '') {
    const sampleCount = 1999;
    const firstStart = Math.min(...effects.map(({delay}) => delay));
    for (let sample = 0; sample < sampleCount; sample++) {
        const time = firstStart + (sample + 0.37) / sampleCount * span;
        expect(Math.abs(trackValueAt(effects, time)! - definedAt(time)), `${label} at ${time}`).toBeLessThan(tolerance);
    }
}

describe("createNativeEffects values", () => {
    const repeatings: RepeatOptions[] = [
        {},
        {repeat: 2, repeatMode: 'loop'},
        ...(['loop', 'reverse', 'mirror'] as const).flatMap(repeatMode => [
            {repeat: 2, repeatDelay: 0.5, repeatMode},
            {repeat: 3, repeatDelay: 0.5, repeatMode},
            {repeat: Infinity, repeatDelay: 0.5, repeatMode}
        ])
    ];

    for (const [name, transition, tolerance] of transitions) {
        it(`follows ${name} through every repeat`, () => {
            for (const options of repeatings) {
                const timing = AnimationTiming.of(transition, options);
                const {duration, easing} = timing;
                const effects = animationEffectsOf(timing, valuesWithStop).get(element)!.x!;
                const definedAt = (time: number) => definedValueAt(easing, stopsWithStop, duration, options, time);
                expectTrackToFollow(effects, definedAt, tolerance, 10, JSON.stringify(options));
            }
        });
    }
});

describe("createNativeEffects sequences", () => {
    const sample = (effects: readonly NativeEffect[], times: number[]) => times.map(time => trackValueAt(effects, time));

    it("keeps entries that don't overlap apart, in the order they start, each holding after it and only the first before it", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 2)
            .add(AnimationTiming.of({duration: 1}), 'b', 0)
            .build();
        const effects = sequenceEffectsOf(sequence, {a: {x: {0: 0, 1: 1}}, b: {x: {0: 5, 1: 6}}}).get(element)!.x!;
        expect(effects.map(({name, delay, fill}) => ({name, delay, fill}))).toEqual([{name: 'b', delay: 0, fill: 'both'}, {name: 'a', delay: 2, fill: 'forwards'}]);
        expect(sample(effects, [1.5, 2.5, 4])).toEqual([6, 0.5, 1]);
    });

    it("keeps entries whose ends only touch apart", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'b')
            .build();
        expect(sequenceEffectsOf(sequence, {a: line, b: line}).get(element)!.x!.map(({name}) => name)).toEqual(['a', 'b']);
    });

    it("layers entries that overlap, the one that starts later over the earlier, whichever is declared first", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'a', 0.5)
            .add(AnimationTiming.of({duration: 1}), 'b', 0)
            .build();
        const effects = sequenceEffectsOf(sequence, {a: {x: line.x}, b: {x: line.x}}).get(element)!.x!;
        expect(effects.map(effect => ({name: effect.name, ...timingOf(effect)}))).toEqual([
            {name: 'b', delay: 0, duration: 1, iterations: 1, direction: 'normal', fill: 'both'},
            {name: 'a', delay: 0.5, duration: 2, iterations: 1, direction: 'normal', fill: 'forwards'}
        ]);
        expect(sample(effects, [0.25, 0.75, 2])).toEqual(closeTo([[0.25, 0.125, 0.75]])[0]);
    });

    it("puts an entry over one that starts with it when it's declared later, and shows the earlier one again once it ends", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 0)
            .build();
        const effects = sequenceEffectsOf(sequence, {a: {x: line.x}, b: {x: {0: 5, 1: 6}}}).get(element)!.x!;
        expect(sample(effects, [0.5, 1.5])).toEqual(closeTo([[5.5, 0.75]])[0]);
    });

    it("keeps the repeats of an entry with another over it as its own", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}, {repeat: 2}), 'a')
            .add(AnimationTiming.of({duration: 0.5}), 'b', 1.5)
            .build();
        const effects = sequenceEffectsOf(sequence, {a: line, b: {x: {0: 5, 1: 6}}}).get(element)!.x!;
        expect(effects.map(timingOf)).toEqual([
            {delay: 0, duration: 1, iterations: 3, direction: 'normal', fill: 'both'},
            {delay: 1.5, duration: 0.5, iterations: 1, direction: 'normal', fill: 'none'}
        ]);
        expect(sample(effects, [0.5, 1.75, 2.5])).toEqual(closeTo([[0.5, 5.5, 0.5]])[0]);
    });

    it("keeps an entry without duration that falls within another apart", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'a')
            .add(AnimationTiming.of({duration: 0}), 'b', 1)
            .build();
        expect(sequenceEffectsOf(sequence, {a: line, b: {x: {0: 5, 1: 6}}}).get(element)!.x!.map(({name}) => name)).toEqual(['a', 'b']);
    });

    it("layers an entry that repeats forever between the entries that start before and after it", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'i', 1)
            .add(AnimationTiming.of({duration: 1.5}), 'b', 1.5)
            .build();
        const effects = sequenceEffectsOf(sequence, {a: line, i: {x: {0: 10, 1: 11}}, b: {x: {0: 5, 1: 6}}}).get(element)!.x!;
        expect(effects.map(({name}) => name)).toEqual(['a', 'i', 'b']);
        expect(sample(effects, [0.5, 1.25, 2.25, 3.5])).toEqual(closeTo([[0.25, 10.25, 5.5, 10.5]])[0]);
    });

    it("keeps an entry that repeats forever apart, and doesn't hold an entry over it after it ends", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'b', 2)
            .build();
        const effects = sequenceEffectsOf(sequence, {a: line, b: {x: {0: 5, 1: 6}}}).get(element)!.x!;
        expect(effects.map(({name, iterations, fill}) => ({name, iterations, fill})))
            .toEqual([{name: 'a', iterations: Infinity, fill: 'backwards'}, {name: 'b', iterations: 1, fill: 'none'}]);
        expect(sample(effects, [2.5, 3.5])).toEqual(closeTo([[5.5, 0.5]])[0]);
    });

    it("sets an entry without duration at its position, between the entries around it", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a')
            .add(AnimationTiming.of({duration: 0}), 'b', '+0.5')
            .add(AnimationTiming.of({duration: 1}), 'c', '+0.5')
            .build();
        const effects = sequenceEffectsOf(sequence, {a: {x: line.x}, b: {x: {0: 0.25, 1: 0.75}}, c: {x: {0: 0.75, 1: 0}}}).get(element)!.x!;
        expect(sample(effects, [1.25, 1.75, 2.5, 3.5])).toEqual(closeTo([[1, 0.75, 0.375, 0]])[0]);
    });

    it("shows an entry that starts within an earlier one over it, while it runs", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 0.5}), 'a', 0.25)
            .add(AnimationTiming.of({duration: 1}), 'b', 0)
            .build();
        const effects = sequenceEffectsOf(sequence, {a: {x: {0: 5, 1: 6}}, b: {x: line.x}}).get(element)!.x!;
        expect(effects).toHaveLength(2);
        expect(sample(effects, [0.125, 0.5, 0.875])).toEqual(closeTo([[0.125, 5.5, 0.875]])[0]);
    });
});

describe("createNativeEffects missing values", () => {
    const sample = (effects: readonly NativeEffect[], times: number[]) => times.map(time => trackValueAt(effects, time));

    it("ends an entry without a value at 1 and nothing under it on the property's current value, whatever comes after it", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'b', '+0.5')
            .build();
        const [a] = sequenceEffectsOf(sequence, {a: {x: {0: 0}}, b: {x: {0: 5, 1: 6}}}).get(element)!.x!;
        expect(keyframesOf(a!)).toEqual([[0, 0], [1, 0.25]]);
    });

    it("ends an entry without a value at 1 on the end an entry under it holds there", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'b', 0.5)
            .build();
        const [, b] = sequenceEffectsOf(sequence, {a: line, b: {x: {0: 3}}}).get(element)!.x!;
        expect(keyframesOf(b!)).toEqual([[0, 3], [1, 1]]);
    });

    it("starts an entry over another without a value at 0 from the value of the one under it there", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'b', '-0.5')
            .build();
        const effects = sequenceEffectsOf(sequence, {a: {x: {0: 0, 1: 1}}, b: {x: {1: 2}}}).get(element)!.x!;
        expect(sample(effects, [0.25, 0.75, 1.5])).toEqual(closeTo([[0.25, 0.875, 2]])[0]);
    });

    it("ends an entry over another without a value at 1 on the value of the one under it there", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'a')
            .add(AnimationTiming.of({duration: 0.5}), 'b', 0.5)
            .build();
        const effects = sequenceEffectsOf(sequence, {a: line, b: {x: {0: 3}}}).get(element)!.x!;
        expect(sample(effects, [0.75])).toEqual(closeTo([[1.75]])[0]);
    });

    it("starts an entry over one that repeats forever from the last stop that one reached", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'b', 1.5)
            .build();
        const [, b] = sequenceEffectsOf(sequence, {a: {x: {0: 0, 0.5: 0.7, 1: 1}}, b: {x: {1: 6}}}).get(element)!.x!;
        expect(keyframesOf(b!)).toEqual([[0, 0.7], [1, 6]]);
    });

    it("takes nothing from one under an entry that it hides, from its start to its end", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'a')
            .add(AnimationTiming.of({duration: 2}), 'b', 0)
            .build();
        const effects = sequenceEffectsOf(sequence, {a: line, b: {x: {0.5: 6}}}).get(element)!.x!;
        expect(sample(effects, [0, 2])).toEqual([0.25, 0.25]);
    });

    it("starts an entry from the current value when the closest one to end before it doesn't hold its end", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 0)
            .add(AnimationTiming.of({duration: 0}), 'n', 0)
            .build();
        const [a] = sequenceEffectsOf(sequence, {a: {x: {1: 1}}, b: line, n: {x: {0: 7, 1: 9}}}).get(element)!.x!;
        expect(keyframesOf(a!)[0]).toEqual([0, 0.25]);
    });

    it("starts an entry without a value at 0 and nothing before it from the property's current value", () => {
        const effects = animationEffectsOf(AnimationTiming.of({duration: 1}), {x: {1: 1}}).get(element)!.x!;
        expect(keyframesOf(effects[0]!)).toEqual([[0, 0.25], [1, 1]]);
    });
});

describe("createNativeEffects repeating sequences", () => {
    const sample = (effects: readonly NativeEffect[], times: number[]) => times.map(time => trackValueAt(effects, time));
    const effectsOf = (timing: SequenceTiming, repeatsByPath: { [path: EntryPath]: SequenceRepeats }, valuesByPath: { [path: EntryPath]: AnimationValues }) =>
        createNativeEffects(createTracks(withRepeats(sequencePlanOf(timing, valuesByPath), repeatsByPath), naming)).get(element)!.x!;

    it("merges a repeating sequence's entries into one entry that repeats as the sequence does, each end held until the next entry starts", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1.5)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>a': line, 's>b': {x: {0: 5, 1: 6}}});
        expect(effects.map(effect => ({name: effect.name, ...timingOf(effect)})))
            .toEqual([{name: 's>a+s>b', delay: 0, duration: 2.5, iterations: 2, direction: 'normal', fill: 'both'}]);
        expect(sample(effects, [0.5, 1.25, 2, 3, 3.75, 4.5, 6])).toEqual(closeTo([[0.5, 1, 5.5, 0.5, 1, 5.5, 6]])[0]);
    });

    it("starts an entry of a group without a value at 0 from the end an entry before it in the group holds", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1.5)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>a': {x: {0: 0, 1: 5}}, 's>b': {x: {1: 6}}});
        expect(sample(effects, [1.25, 2])).toEqual(closeTo([[5, 5.5]])[0]);
    });

    it("gives what goes on with an entry that repeats forever the values underneath it, not the ones its copy in the group takes", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'fade', 0)
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'pulse', 1)
            .build();
        const [continuation, group] = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>fade': {x: {0: 0, 1: 0.2}}, 's>pulse': {x: {1: 0.5}}});
        expect(keyframesOf(continuation!)).toEqual([[0, 0.25], [1, 0.5]]);
        expect(sample([group!], [1])).toEqual([0.2]);
    });

    it("flips a mirrored sequence's whole iteration", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1.5)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1, oscillation: 'values'}}, {'s>a': line, 's>b': {x: {0: 5, 1: 6}}});
        expect(sample(effects, [0.5, 2, 3, 3.75, 4.5, 6])).toEqual(closeTo([[0.5, 5.5, 5.5, 1, 0.5, 0]])[0]);
    });

    it("shows what a repeating sequence in a repeating sequence holds in its repeat delay, once an entry over it ends there", () => {
        const inner = SequenceTiming.builder().add(AnimationTiming.of({duration: 1}), 'a', 0).build();
        const s = SequenceTiming.builder()
            .add(inner, 'i', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 0.5)
            .add(AnimationTiming.of({duration: 0.5}), 'c', 3)
            .build();
        const effects = effectsOf(
            SequenceTiming.builder().add(s, 's').build(),
            {'s': {repeatCount: 1}, 's>i': {repeatCount: 1, repeatDelay: 1}},
            {'s>i>a': line, 's>b': {x: {0: 5, 1: 6}}, 's>c': {x: {0: 7, 1: 8}}}
        );
        expect(sample(effects, [1, 1.75, 2.5, 3.25, 5.25])).toEqual(closeTo([[5.5, 1, 0.5, 7.5, 1]])[0]);
    });

    it("flips what a repeating sequence in a mirrored sequence flips on top of its own oscillation", () => {
        const p = (x: number) => AnimationTiming.of({duration: 1, easing: 'easeIn'}).easing.at(x);
        const inner = SequenceTiming.builder().add(AnimationTiming.of({duration: 1, easing: 'easeIn'}), 'a', 0).build();
        const s = SequenceTiming.builder()
            .add(inner, 'i', 0)
            .add(AnimationTiming.of({duration: 0.5}), 'c', 2)
            .build();
        const effects = effectsOf(
            SequenceTiming.builder().add(s, 's').build(),
            {'s': {repeatCount: 1, oscillation: 'values'}, 's>i': {repeatCount: 1, oscillation: 'values'}},
            {'s>i>a': line, 's>c': {x: {0: 5, 1: 6}}}
        );
        // The second iteration plays the first back to front, each part from its end values to its start ones: the inner sequence's flipped iteration comes back unflipped.
        expect(sample(effects, [0.4, 1.25, 2.25, 2.75, 3.25, 4.25]))
            .toEqual([p(0.4), 1 - p(0.25), 5.5, 5.5, p(0.25), 1 - p(0.25)].map(value => expect.closeTo(value, 6)));
    });

    it("puts an entry in a repeating sequence over the one under it while it runs, and shows that one again once it ends, in every iteration", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'a', 0)
            .add(AnimationTiming.of({duration: 0.5}), 'b', 0.5)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>a': line, 's>b': {x: {0: 5, 1: 6}}});
        expect(effects).toHaveLength(1);
        expect(sample(effects, [0.25, 0.75, 1.5, 2.25, 2.75, 3.5])).toEqual(closeTo([[0.125, 5.5, 0.75, 0.125, 5.5, 0.75]])[0]);
    });

    it("ends an entry in a repeating sequence without a value at 1 and nothing under it on the property's current value", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1.5)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>a': {x: {0: 0}}, 's>b': {x: {0: 5, 1: 6}}});
        expect(sample(effects, [0.5, 1.25, 3])).toEqual(closeTo([[0.125, 0.25, 0.125]])[0]);
    });

    it("starts an entry in a repeating sequence without a value at 0 from the value of the one under it there", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>a': line, 's>b': {x: {1: 3}}});
        expect(sample(effects, [1.5, 3.5])).toEqual(closeTo([[1.75, 1.75]])[0]);
    });

    it("gives the property's current value to an end and the start after it when both are missing in a repeating sequence", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1.5)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>a': {x: {0: 0}}, 's>b': {x: {1: 6}}});
        expect(sample(effects, [0.5, 1.25, 2])).toEqual(closeTo([[0.125, 0.25, 3.125]])[0]);
    });

    it("ends a repeating sequence's iteration without a value and nothing under it on the property's current value, whatever comes after the sequence", () => {
        const s = SequenceTiming.builder().add(AnimationTiming.of({duration: 1}), 'a').build();
        const sequence = SequenceTiming.builder()
            .add(s, 's', 0)
            .add(AnimationTiming.of({duration: 1}), 'n', 3)
            .build();
        const effects = effectsOf(sequence, {s: {repeatCount: 1}}, {'s>a': {x: {0: 0}}, n: {x: {0: 5, 1: 6}}});
        expect(effects.map(({name}) => name)).toEqual(['s>a', 'n']);
        expect(sample(effects, [0.5, 1.5, 2.5])).toEqual(closeTo([[0.125, 0.125, 0.25]])[0]);
    });

    it("plays all the repeats of a repeating sequence inside a repeating sequence in each of the outer one's iterations", () => {
        const t = SequenceTiming.builder().add(AnimationTiming.of({duration: 1}), 'a').build();
        const s = SequenceTiming.builder()
            .add(t, 't', 0)
            .add(AnimationTiming.of({duration: 0.5}), 'b', 2.5)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}, 's>t': {repeatCount: 1, oscillation: 'values'}}, {'s>t>a': line, 's>b': {x: {0: 5, 1: 6}}});
        expect(effects.map(effect => ({name: effect.name, ...timingOf(effect)})))
            .toEqual([{name: 's>t>a+s>b', delay: 0, duration: 3, iterations: 2, direction: 'normal', fill: 'both'}]);
        expect(sample(effects, [0.5, 1.25, 2.25, 2.75, 3.5, 4.25, 5.25, 5.75])).toEqual(closeTo([[0.5, 0.75, 0, 5.5, 0.5, 0.75, 0, 5.5]])[0]);
    });

    it("plays an entry that repeats forever in a repeating sequence once in each iteration, and goes on with it under the sequence once that ends", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>a': line, 's>b': {x: {0: 5, 1: 6}}});
        expect(effects.map(({name, iterations}) => ({name, iterations}))).toEqual([{name: 's>a', iterations: Infinity}, {name: 's>a+s>b', iterations: 2}]);
        expect(sample(effects, [0.5, 1.5, 2.5, 3.5, 4.5, 5.25])).toEqual(closeTo([[0.5, 5.5, 0.5, 5.5, 0.5, 0.25]])[0]);
    });

    it("plays a sequence that repeats forever in a repeating sequence once in each iteration, and goes on with it under the sequence once that ends", () => {
        const t = SequenceTiming.builder().add(AnimationTiming.of({duration: 1}), 'a').build();
        const s = SequenceTiming.builder()
            .add(t, 't', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}, 's>t': {repeatCount: Infinity}}, {'s>t>a': line, 's>b': {x: {0: 5, 1: 6}}});
        expect(effects.map(({name, iterations}) => ({name, iterations}))).toEqual([{name: 's>t>a', iterations: Infinity}, {name: 's>t>a+s>b', iterations: 2}]);
        expect(sample(effects, [0.5, 1.5, 2.5, 3.5, 4.5, 5.25])).toEqual(closeTo([[0.5, 5.5, 0.5, 5.5, 0.5, 0.25]])[0]);
    });

    it("makes no continuations in a sequence that repeats forever", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1)
            .build();
        const effects = effectsOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: Infinity}}, {'s>a': line, 's>b': {x: {0: 5, 1: 6}}});
        expect(effects.map(({name, iterations}) => ({name, iterations}))).toEqual([{name: 's>a+s>b', iterations: Infinity}]);
        expect(sample(effects, [4.5, 5.5])).toEqual(closeTo([[0.5, 5.5]])[0]);
    });

    it("takes nothing for what goes on under a repeating sequence from an entry the sequence hides, where that entry runs", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'i', 1)
            .build();
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 4}), 'e', 0)
            .add(s, 's', 0)
            .build();
        const effects = effectsOf(sequence, {s: {repeatCount: 1}}, {e: {x: {0: 2, 1: 6}}, 's>a': {x: {0: 5, 1: 6}}, 's>i': {x: {1: 10}}});
        expect(effects.map(({name}) => name)).toEqual(['s>i', 's>a+s>i']);
        expect(keyframesOf(effects[0]!)).toEqual([[0, 0.25], [1, 10]]);
    });

    it("takes nothing for what goes on under a repeating sequence from an entry the sequence hides, where that entry ends before it", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'i', 1)
            .build();
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 0.5}), 'e', 0)
            .add(s, 's', 0)
            .build();
        const effects = effectsOf(sequence, {s: {repeatCount: 1}}, {e: {x: {0: 2, 1: 6}}, 's>a': {x: {0: 5, 1: 6}}, 's>i': {x: {1: 10}}});
        expect(effects.map(({name}) => name)).toEqual(['s>i', 's>a+s>i']);
        expect(keyframesOf(effects[0]!)).toEqual([[0, 0.25], [1, 10]]);
    });

    it("layers a repeating sequence over the entries outside it as one entry, repeating as the sequence does", () => {
        const s = SequenceTiming.builder().add(AnimationTiming.of({duration: 0.5}), 'a').build();
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 4}), 'x', 0)
            .add(s, 's', 1)
            .build();
        const effects = effectsOf(sequence, {s: {repeatCount: 1}}, {x: {x: {0: 10, 1: 14}}, 's>a': line});
        expect(effects.map(({name, iterations}) => ({name, iterations}))).toEqual([{name: 'x', iterations: 1}, {name: 's>a', iterations: 2}]);
        expect(sample(effects, [0.5, 1.25, 1.75, 2.5])).toEqual(closeTo([[10.5, 0.5, 0.5, 12.5]])[0]);
    });

    it("starts an entry over a repeating sequence, before the sequence's entries start again, from the value its last iteration ended on", () => {
        const s = SequenceTiming.builder().add(AnimationTiming.of({duration: 1}), 'a', 1).build();
        const sequence = SequenceTiming.builder()
            .add(s, 's', 0)
            .add(AnimationTiming.of({duration: 1}), 'n', 2.5)
            .build();
        const effects = effectsOf(sequence, {s: {repeatCount: 1}}, {'s>a': line, n: {x: {1: 5}}});
        expect(keyframesOf(effects.at(-1)!)).toEqual([[0, 1], [1, 5]]);
    });

    it("starts an entry over a repeating sequence, where a reversed iteration ends, from the start of the sequence's first entry, even one without duration", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 0}), 'j', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 0.5)
            .build();
        const sequence = SequenceTiming.builder()
            .add(s, 's', 0)
            .add(AnimationTiming.of({duration: 1}), 'n', 4)
            .build();
        const effects = effectsOf(sequence, {s: {repeatCount: 2, repeatDelay: 1, oscillation: 'time'}}, {'s>j': {x: {0: 2, 1: 3}}, 's>b': line, n: {x: {1: 5}}});
        expect(keyframesOf(effects.at(-1)!)).toEqual([[0, 2], [1, 5]]);
    });
});

describe("createTracks", () => {
    type EntryShape = Pick<TrackItem | TrackGroup, 'type' | 'name' | 'start'> & { repeatCount: number; holdsBefore: boolean; holdsAfter: boolean; entries?: EntryShape[] };
    const shapeOf = (entry: TrackItem | TrackGroup): EntryShape => {
        const {type, name, start} = entry;
        const {repeatCount, holdsBefore, holdsAfter} = iteratedTimingFunctionOf(entry);
        return {type, name, start, repeatCount, holdsBefore, holdsAfter, ...(entry.type === 'group' && {entries: entry.entries.map(shapeOf)})};
    };
    const trackOf = (timing: SequenceTiming, repeatsByPath: { [path: EntryPath]: SequenceRepeats }, valuesByPath: { [path: EntryPath]: AnimationValues }): Track =>
        createTracks(withRepeats(sequencePlanOf(timing, valuesByPath), repeatsByPath), naming).get(element)!.x!;

    it("keeps a repeating sequence as a group of its entries, at offsets of its iteration, a repeating sequence in it as a group too, each with its own repeats", () => {
        const t = SequenceTiming.builder().add(AnimationTiming.of({duration: 1}), 'a').build();
        const s = SequenceTiming.builder()
            .add(t, 't', 0)
            .add(AnimationTiming.of({duration: 0.5}), 'b', 2.5)
            .build();
        const track = trackOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}, 's>t': {repeatCount: 1, oscillation: 'values'}}, {'s>t>a': line, 's>b': line});
        expect(track.map(shapeOf)).toEqual([{
            type: 'group', name: 's>t>a+s>b', start: 0, repeatCount: 1, holdsBefore: true, holdsAfter: true, entries: [
                {
                    type: 'group', name: 's>t>a', start: 0, repeatCount: 1, holdsBefore: false, holdsAfter: true, entries: [
                        {type: 'item', name: 's>t>a', start: 0, repeatCount: 0, holdsBefore: false, holdsAfter: true}
                    ]
                },
                {type: 'item', name: 's>b', start: 2.5 / 3, repeatCount: 0, holdsBefore: false, holdsAfter: true}
            ]
        }]);
    });

    it("lays the entries of a sequence that doesn't repeat out on the track around it", () => {
        const u = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1)
            .build();
        const track = trackOf(SequenceTiming.builder().add(u, 'u').build(), {}, {'u>a': line, 'u>b': line});
        expect(track.map(shapeOf)).toEqual([
            {type: 'item', name: 'u>a', start: 0, repeatCount: 0, holdsBefore: true, holdsAfter: true},
            {type: 'item', name: 'u>b', start: 1, repeatCount: 0, holdsBefore: false, holdsAfter: true}
        ]);
    });

    it("plays an entry that repeats forever once in a repeating group, and puts what goes on with it right under the group", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1)
            .build();
        const track = trackOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>a': line, 's>b': line});
        expect(track.map(shapeOf)).toEqual([
            {type: 'item', name: 's>a', start: 0, repeatCount: Infinity, holdsBefore: false, holdsAfter: false},
            {
                type: 'group', name: 's>a+s>b', start: 0, repeatCount: 1, holdsBefore: true, holdsAfter: false, entries: [
                    {type: 'item', name: 's>a', start: 0, repeatCount: 0, holdsBefore: false, holdsAfter: true},
                    {type: 'item', name: 's>b', start: 1 / 2, repeatCount: 0, holdsBefore: false, holdsAfter: true}
                ]
            }
        ]);
    });

    it("leaves out what goes on with an entry of a repeating group when an entry over it covers that", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'fade', 0)
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'pulse', 1)
            .build();
        const sequence = SequenceTiming.builder()
            .add(s, 's', 0)
            .add(AnimationTiming.of({duration: 1}, {repeat: Infinity}), 'x', 0.5)
            .build();
        const track = trackOf(sequence, {s: {repeatCount: 1}}, {'s>fade': line, 's>pulse': line, x: line});
        expect(track.map(({name}) => name)).toEqual(['s>fade+s>pulse', 'x']);
    });

    it("holds an entry of a group after it ends only when none under it runs there", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 2}), 'a', 0)
            .add(AnimationTiming.of({duration: 0.5}), 'b', 0.5)
            .build();
        const [group] = trackOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>a': line, 's>b': line});
        expect((group as TrackGroup).entries.map(entry => ({name: entry.name, holdsAfter: iteratedTimingFunctionOf(entry).holdsAfter}))).toEqual([
            {name: 's>a', holdsAfter: true},
            {name: 's>b', holdsAfter: false}
        ]);
    });

    it("leaves an entry's missing values as null", () => {
        const s = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a', 0)
            .add(AnimationTiming.of({duration: 1}), 'b', 1)
            .build();
        const [group] = trackOf(SequenceTiming.builder().add(s, 's').build(), {s: {repeatCount: 1}}, {'s>a': {x: {0: 0}}, 's>b': {x: {0: 5, 1: 6}}});
        expect(((group as TrackGroup).entries[0] as TrackItem).stops).toEqual([{offset: 0, value: 0}, {offset: 1, value: null}]);
    });
});

describe("createNativeEffects holds", () => {
    const itemOf = (name: string, start: Seconds, holdsBefore: boolean): TrackItem => ({
        type: 'item', name, start, duration: 1, timingFunction: new IteratedTimingFunction(linear, {repeatCount: 0, repeatDelay: 0}, {holdsBefore, holdsAfter: true}),
        showsFrom: start, showsUntil: start + 1, stops: [{offset: 0, value: 0}, {offset: 1, value: 1}]
    });
    const resolve = (track: Track) => createNativeEffects(new Map([[element, {x: track}]]) satisfies Tracks);

    it("holds every run before that starts with the first", () => {
        expect(resolve([itemOf('a', 0, true), itemOf('b', 0, true)]).get(element)!.x!.map(({fill}) => fill)).toEqual(['both', 'both']);
    });

    it("throws for a run that holds before and starts after another", () => {
        expect(() => resolve([itemOf('a', 0, true), itemOf('b', 1, true)])).toThrow("Hold only the first effect before.");
    });

    it("throws for an entry of a repeating sequence that holds before", () => {
        const timingFunction = new IteratedTimingFunction(linear, {repeatCount: 1, repeatDelay: 0}, {holdsBefore: true, holdsAfter: true});
        const group: TrackGroup = {type: 'group', name: 's', start: 0, duration: 1, timingFunction, showsFrom: 0, showsUntil: 2, entries: [itemOf('a', 0, true)]};
        expect(() => resolve([group])).toThrow("Hold none of a repeating sequence's entries before.");
    });
});

describe("dropCoveredEntries and assignHolds", () => {
    const builderOf = (name: string, start: Seconds, duration: Seconds) =>
        TrackItemBuilder.of(name, {start, duration, easing: linear, repetition: {repeatCount: 0, repeatDelay: 0}}, TweenStops.of('x', {0: 0, 1: 1}));

    it("holds a run after it ends when the one under its end never shows", () => {
        const showing = dropCoveredEntries([builderOf('e', 1, 2), builderOf('b', 0, 2), builderOf('c', 0.5, 2.5)]);
        assignHolds(showing);
        expect(showing.map(builder => builder.build()).map(entry => ({name: entry.name, holdsAfter: iteratedTimingFunctionOf(entry).holdsAfter}))).toEqual([
            {name: 'b', holdsAfter: true},
            {name: 'c', holdsAfter: true}
        ]);
    });
});

describe("createNativeEffects values passed through", () => {
    // Every property is 'none' now; colours have no numbers.
    beforeEach(() => currentValue = 'none');
    afterEach(() => currentValue = '0.25');
    const textsOf = (effect: NativeEffect) => effect.keyframes.map(({value}) => value);
    const resolvedWith = (timing: AnimationTiming, values: AnimationValues) => animationEffectsOf(timing, values, [element]).get(element)!;

    it("passes values through as text when the easing is split at the stops", () => {
        const [effect] = resolvedWith(AnimationTiming.of({duration: 1, easing: 'easeOut'}), {color: {0: 'red', 0.5: 'white', 1: 'blue'}}).color!;
        expect(textsOf(effect!)).toEqual(['red', 'white', 'blue']);
    });

    it("passes values through when each clip is one whole native easing between two stops", () => {
        const [effect] = resolvedWith(AnimationTiming.of({duration: 1, easing: 'easeOut'}, {repeat: 1, repeatDelay: 0.5}), {color: {0: 'red', 1: 'blue'}}).color!;
        expect(textsOf(effect!)).toEqual(['red', 'blue', 'blue']);
    });

    it("passes values through a reversed play whose easing needn't be split", () => {
        const timing = AnimationTiming.of({duration: 1, easing: 'easeOut'}, {repeat: 1, repeatDelay: 0.5, repeatMode: 'reverse'});
        const [effect] = resolvedWith(timing, {color: {0: 'red', 1: 'blue'}}).color!;
        expect(textsOf(effect!)).toEqual(['red', 'blue', 'blue', 'red']);
        expect(effect!.keyframes[2]!.easing).toEqual({type: 'cubic-bezier', params: [1 - 0.58, 0, 1, 1]});
    });

    it("passes values through an overshooting Bézier between two stops in a repeat", () => {
        const timing = AnimationTiming.of({duration: 1, easing: [0.3, 1.6, 0.6, 1]}, {repeat: 1, repeatDelay: 0.5, repeatMode: 'mirror'});
        const [effect] = resolvedWith(timing, {color: {0: 'red', 1: 'blue'}}).color!;
        expect(textsOf(effect!)).toEqual(['red', 'blue', 'blue', 'red']);
    });

    it("starts from the current value as it is", () => {
        const [effect] = resolvedWith(AnimationTiming.of({duration: 1}), {translate: {1: '10px'}}).translate!;
        expect(textsOf(effect!)).toEqual(['none', '10px']);
    });

    it("starts an entry from the stop the track holds as it starts", () => {
        const sequence = SequenceTiming.builder()
            .add(AnimationTiming.of({duration: 1}), 'a')
            .add(AnimationTiming.of({duration: 1}), 'b', '+0.5')
            .build();
        const [, b] = sequenceEffectsOf(sequence, {a: {color: {0: 'red', 1: 'blue'}}, b: {color: {1: 'green'}}}).get(element)!.color!;
        expect(textsOf(b!)).toEqual(['blue', 'green']);
    });

    it("needs numbers for a spring", () => {
        expect(() => resolvedWith(AnimationTiming.of({duration: 1, bounce: 0.3}), {color: {0: 'red', 1: 'blue'}})).toThrow();
        const [effect] = resolvedWith(AnimationTiming.of({duration: 1, bounce: 0.3}), {x: {0: '0', 1: '1'}}).x!;
        expect(effect!.keyframes.length).toBeGreaterThan(2);
    });
});

describe("cssEasingOf", () => {
    it("writes each native easing as CSS", () => {
        expect(cssEasingOf({type: 'steps', params: [4, 'jumpStart']})).toBe('steps(4, jump-start)');
        expect(cssEasingOf({type: 'linear-points', points: [{input: 0, output: 0}, {input: 0.5, output: 0}, {input: 0.5, output: 1}, {input: 1, output: 1}]}))
            .toBe('linear(0 0%, 0 50%, 1 50%, 1 100%)');
    });
});

describe("Easing windows", () => {
    it("gives the progress of the window without rescaling it, and runs it backwards when reversed", () => {
        const easing = linear.segment(0.25, 0.75);
        expect([easing.at(0), easing.at(1), easing.reverse().at(0)]).toEqual([0.25, 0.75, 0.75]);
        expect(easing.inversesAt(0.5)).toEqual([0.5]);
    });
});
