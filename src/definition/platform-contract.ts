import type {PropertyValues, TweenStop} from "./values.ts";

/** What a platform says can be animated. Definitions are generic over it, and take a union of contracts for several platforms. */
export interface PlatformContract {
    /** Everything an author may pass as a target, including what the platform looks its targets up by. */
    target: unknown;
    /** The type one value of each property has; an index signature gives the type of every property that isn't named. */
    properties: object;
}

/** Each property's values. */
export type ValuesOf<Platform extends PlatformContract> = Platform extends PlatformContract ?
    { readonly [Property in keyof Platform["properties"]]?: PropertyValues<Platform["properties"][Property]> } :
    never;

/** Each property's stops, which its values stand for. */
export type StopsOf<Platform extends PlatformContract> = Platform extends PlatformContract ?
    { readonly [Property in keyof Platform["properties"]]?: readonly TweenStop<Platform["properties"][Property]>[] } :
    never;

/** A target and its values. With several platforms, both must come from the same one. */
export type AnimationMapping<Platform extends PlatformContract> = Platform extends PlatformContract ?
    [target: Platform["target"], values: ValuesOf<Platform>] :
    never;
