import type {TimingFunction} from "../tracks/timing-function.ts";
import type {NativeEffect} from "./native-effect.ts";
import type {ResolvedTrackEntry} from "./resolved-track-entries.ts";

/** Turns the entries that run one kind of timing function into what WAAPI plays; the only place that knows that kind's internals. */
export interface TimingFunctionConverter {
    /** The effects WAAPI plays the entry as. */
    convert(entry: ResolvedTrackEntry): NativeEffect[];
}

/** A class of timing functions, which a converter is registered for. */
type TimingFunctionKind = abstract new (...args: never[]) => TimingFunction;

/** The converter of each kind of timing function, by its class. */
export class TimingFunctionConverters {
    readonly #byKind = new Map<Function, TimingFunctionConverter>();

    /** Registers `converter` for the timing functions of class `kind`, in place of any registered before. */
    set(kind: TimingFunctionKind, converter: TimingFunctionConverter): this {
        this.#byKind.set(kind, converter);
        return this;
    }

    /** The converter registered for the timing function's class. Throws when none is. */
    of(timingFunction: TimingFunction): TimingFunctionConverter {
        const converter = this.#byKind.get(timingFunction.constructor);
        if (!converter)
            throw new Error(`WAAPI plays a timing function through the converter registered for its class, but none is registered for ${timingFunction.constructor.name}. Register one with TimingFunctionConverters.set.`);
        return converter;
    }
}
