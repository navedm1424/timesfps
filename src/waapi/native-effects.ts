import {type ByElementAndProperty, mapByElementAndProperty} from "../dom/mapping.ts";
import {isIdentity} from "../easing.ts";
import {endTimeOf, startTimeOf, type TrackEntry, type TrackGroup} from "../tracks/track-entries.ts";
import type {Tracks} from "../tracks/tracks.ts";
import type {Seconds} from "../types.ts";
import {CurrentValueProvider} from "./css-values.ts";
import {iterationKeyframesOf} from "./keyframes.ts";
import {type MissingValuesUnresolvedEntry, resolveMissingValues} from "./missing-values.ts";
import {NativeEffectScale, type ScaleStop} from "./native-effect-scale.ts";
import {type NativeEffect, NativeEffectFactory} from "./native-effect.ts";
import {ResolvedTrackGroup, ResolvedTrackItem, type ResolvedTrackEntry} from "./resolved-track-entries.ts";

/** Each element's properties, each with its native effects in the order they show over each other in. */
export type NativeEffects = ByElementAndProperty<NativeEffect[]>;

const nativeEffectFactory = new NativeEffectFactory(iterationKeyframesOf);

/**
 * Turns tracks into native effects, in their tracks' order: the track's entries, their missing values resolved in stacking order
 * over the property's current value, each build into their effects.
 */
export class NativeEffectsResolver {
    static resolve(tracks: Tracks): NativeEffects {
        return mapByElementAndProperty(tracks, (track, element, property) => {
            const currentValues = new CurrentValueProvider(element);
            const nativeEffectScaleFactory = (stops: readonly ScaleStop[]) => new NativeEffectScale(element, property, stops);
            const unresolved = track.map(entry => new UnresolvedTrackEntry(entry, nativeEffectScaleFactory));
            const entries = resolveMissingValues(unresolved, () => currentValues.get(property));
            // requireOnlyFirstHoldsBefore(entries);
            return entries.flatMap(entry => nativeEffectFactory.create(entry));
        });
    }
}

/** A track entry whose missing values are yet to be resolved; an item's values become a scale through `nativeEffectScaleFactory`. */
class UnresolvedTrackEntry implements MissingValuesUnresolvedEntry<string, ResolvedTrackEntry> {
    constructor(
        private readonly entry: TrackEntry,
        private readonly nativeEffectScaleFactory: (stops: readonly ScaleStop[]) => NativeEffectScale
    ) {}

    /**
     * An item, its missing start taking the value underneath where it starts, and its missing end where it ends, repeats included;
     * a group, once its entries' missing values are resolved among them, with `valueUnderneath`'s under them all,
     * at the time the group's first iteration shows what its entries show at theirs.
     */
    resolve(valueUnderneath: (time: Seconds) => string): ResolvedTrackEntry {
        const {entry, nativeEffectScaleFactory} = this;
        if (entry.type === 'item')
            return ResolvedTrackItem.of(entry, nativeEffectScaleFactory(this.resolvedStopsOf(valueUnderneath)));

        const entries = resolveMissingValues(
            entry.entries.map(inner => new UnresolvedTrackEntry(inner, nativeEffectScaleFactory)),
            time => valueUnderneath(firstShownTimeOf(entry, time))
        );
        return ResolvedTrackGroup.of(entry, entries);
    }

    /** The item's stops, each missing one, which only its ends can be, taking the value underneath at its time. */
    private resolvedStopsOf(valueUnderneath: (time: Seconds) => string): ScaleStop[] {
        const item = this.entry;
        if (item.type !== 'item')
            throw new Error("Only a track item has stops to resolve, but this entry is a group. Resolve the stops of the items in it.");
        return item.stops.map(({offset, value}) => ({offset, value: value ?? valueUnderneath(offset === 0 ? startTimeOf(item) : endTimeOf(item))}));
    }
}

/** When the group's first iteration shows what its entries show at `time`, in their time: `time` itself under a linear easing. */
function firstShownTimeOf({start, duration, timingFunction}: TrackGroup, time: Seconds): Seconds {
    if (duration === 0 || isIdentity(timingFunction.easing)) return time;
    return start + duration * timingFunction.firstProgressAt((time - start) / duration);
}

/** Throws for an entry that holds before while another starts before it: WAAPI would hold it over that one. */
function requireOnlyFirstHoldsBefore(entries: readonly ResolvedTrackEntry[]): void {
    const firstStart = Math.min(...entries.map(startTimeOf));
    if (entries.some(entry => entry.timingFunction.extension.holdsBefore && startTimeOf(entry) > firstStart))
        throw new Error("WAAPI holds an effect's start value before it starts only when no effect on its track starts earlier, but one that holds before starts after another. Hold only the first effect before.");
}
