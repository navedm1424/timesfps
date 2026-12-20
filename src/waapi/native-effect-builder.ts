import type {Seconds} from "../types.ts";
import type {EffectKeyframes} from "./keyframes.ts";
import type {NativeEasing} from "./native-easing.ts";
import type {NativeEffect} from "./native-effect.ts";

const nativeEffectDefaults = {delay: 0, iterations: 1, direction: 'normal', fill: 'none', easing: {type: 'linear'}, name: undefined} satisfies Partial<NativeEffect>;

/** Collects a native effect's properties, then builds it. Its delay, iterations, direction, fill, easing and name default to 0, one, normal, none, linear and none. */
export class NativeEffectBuilder {
    readonly #effect: NativeEffect;

    private constructor(effect: NativeEffect) {
        this.#effect = effect;
    }

    /**
     * A builder of the effect that plays `keyframes` over their duration, through `effectEasing` when it's given, as a group's easing is.
     * WAAPI carries an effect's easing past the keyframes' ends along their first or last two, where a group holds what its entries show there,
     * so its first and last keyframes are doubled, which holds them.
     * Otherwise, two keyframes, the first easing into the second, put that easing on the effect, where WAAPI eases what a fill holds before it too,
     * as a jump-start steps easing's first jump.
     */
    static of({keyframes, duration}: EffectKeyframes, effectEasing?: NativeEasing): NativeEffectBuilder {
        if (effectEasing) {
            const {offset, value} = keyframes[0]!;
            const held = [{offset, value}, ...keyframes, {offset: 1, value: keyframes.at(-1)!.value}];
            return new NativeEffectBuilder({...nativeEffectDefaults, keyframes: held, duration, easing: effectEasing});
        }

        const [first, last, ...rest] = keyframes;
        if (!first?.easing || !last || rest.length > 0) return new NativeEffectBuilder({...nativeEffectDefaults, keyframes, duration});

        const {easing, ...linearFirst} = first;
        return new NativeEffectBuilder({...nativeEffectDefaults, keyframes: [linearFirst, last], duration, easing});
    }

    delay(delay: Seconds): this {
        this.#effect.delay = delay;
        return this;
    }

    iterations(iterations: number): this {
        this.#effect.iterations = iterations;
        return this;
    }

    direction(direction: PlaybackDirection): this {
        this.#effect.direction = direction;
        return this;
    }

    fill(fill: FillMode): this {
        this.#effect.fill = fill;
        return this;
    }

    name(name: string | undefined): this {
        this.#effect.name = name;
        return this;
    }

    build(): NativeEffect {
        return {...this.#effect};
    }
}

/** Backwards when it holds before, forwards when it holds after. */
export function fillOf(holdsBefore: boolean, holdsAfter: boolean): FillMode {
    return holdsBefore && holdsAfter ? "both"
        : holdsBefore ? "backwards"
            : holdsAfter ? "forwards"
                : "none";
}
