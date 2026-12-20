import {type ByElementAndProperty, mapByElementAndProperty} from "../dom/mapping.ts";
import {IteratedTimingFunction} from "../tracks/timing-function.ts";
import type {TrackEntry, TrackItem} from "../tracks/track-entries.ts";
import type {Tracks} from "../tracks/tracks.ts";
import type {Position} from "../types.ts";
import {clamp} from "../utils/math.ts";
import {CurrentValueProvider} from "./css-values.ts";
import {IteratedTimingConverter} from "./iterated-timing-converter.ts";
import {iterationKeyframesOf} from "./iteration-keyframes.ts";
import {type MissingValuesUnresolvedEntry, resolveMissingValues} from "./missing-values.ts";
import {NativeEffectScale, type ScaleStop} from "./native-effect-scale.ts";
import type {NativeEffect} from "./native-effect.ts";
import {type ResolvedTrackEntry, ResolvedTrackGroup, ResolvedTrackItem} from "./resolved-track-entries.ts";
import {TimingFunctionConverters} from "./timing-function-converters.ts";

/** Each element's properties, each with its native effects in the order they show over each other in. */
export type NativeEffects = ByElementAndProperty<NativeEffect[]>;

const converters = new TimingFunctionConverters().set(IteratedTimingFunction, new IteratedTimingConverter(iterationKeyframesOf));

/**
 * Turns tracks into native effects, in their tracks' order: the track's entries, their missing values resolved in stacking order
 * over the property's current value, each built into their effects.
 */
export function createNativeEffects(tracks: Tracks): NativeEffects {
    return mapByElementAndProperty(tracks, (track, element, property) => {
        const currentValues = new CurrentValueProvider(element);
        const nativeEffectScaleFactory = (stops: readonly ScaleStop[]) => new NativeEffectScale(element, property, stops);
        const unresolved = track.map(entry => new UnresolvedTrackEntry(entry, nativeEffectScaleFactory));
        const entries = resolveMissingValues(unresolved, () => currentValues.get(property));
        // requireOnlyFirstHoldsBefore(entries);
        return entries.flatMap(entry => converters.of(entry.timingFunction).convert(entry));
    });
}

/** A track entry whose missing values are yet to be resolved; an item's values become a scale through `nativeEffectScaleFactory`. */
class UnresolvedTrackEntry implements MissingValuesUnresolvedEntry<string, ResolvedTrackEntry> {
    readonly #entry: TrackEntry;
    readonly #nativeEffectScaleFactory: (stops: readonly ScaleStop[]) => NativeEffectScale;

    constructor(entry: TrackEntry, nativeEffectScaleFactory: (stops: readonly ScaleStop[]) => NativeEffectScale) {
        this.#entry = entry;
        this.#nativeEffectScaleFactory = nativeEffectScaleFactory;
    }

    /**
     * An item, its missing start taking the value underneath where it starts, and its missing end where it ends, repeats included;
     * a group, once its entries' missing values are resolved among them, with `valueUnderneath`'s under them all,
     * where the group first reaches the offset of its iteration they're at, or, where it never does, that offset as progress, clamped to its iteration.
     */
    resolve(valueUnderneath: (position: Position) => string): ResolvedTrackEntry {
        const entry = this.#entry;
        if (entry.type === 'item')
            return ResolvedTrackItem.of(entry, this.#nativeEffectScaleFactory(resolvedStopsOf(entry, valueUnderneath)));

        const entries = resolveMissingValues(
            entry.entries.map(inner => new UnresolvedTrackEntry(inner, this.#nativeEffectScaleFactory)),
            offset => valueUnderneath(entry.start + entry.duration * (entry.timingFunction.firstInverseAt(offset) ?? clamp(offset, 0, 1)))
        );
        return ResolvedTrackGroup.of(entry, entries);
    }
}

/** The item's stops, each missing one, which only its ends can be, taking the value underneath where it is. */
function resolvedStopsOf(item: TrackItem, valueUnderneath: (position: Position) => string): ScaleStop[] {
    return item.stops.map(({offset, value}) => ({offset, value: value ?? valueUnderneath(offset === 0 ? item.showsFrom : item.showsUntil)}));
}

/** Throws for an entry that holds before while another starts before it: WAAPI would hold it over that one. */
function requireOnlyFirstHoldsBefore(entries: readonly ResolvedTrackEntry[]): void {
    const firstStart = Math.min(...entries.map(entry => entry.showsFrom));
    if (entries.some(entry => entry.timingFunction.domainStart === -Infinity && entry.showsFrom > firstStart))
        throw new Error("WAAPI holds an effect's start value before it starts only when no effect on its track starts earlier, but one that holds before starts after another. Hold only the first effect before.");
}
