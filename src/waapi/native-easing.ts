import {CubicBezierEasing, type CubicBezierEasingParams, type Easing, LinearEasing, type StepPosition, StepsEasing, type StepsEasingParams} from "../easing.ts";

/** A point of a CSS `linear()` easing; two at the same input make a jump. */
export interface LinearPoint {
    input: number;
    output: number;
}

/** An easing WAAPI takes as it is. */
export type NativeEasing =
    | { type: 'linear' }
    | { type: 'cubic-bezier'; definition: CubicBezierEasingParams }
    | { type: 'steps'; definition: StepsEasingParams }
    | { type: 'linear-points'; points: readonly LinearPoint[] };

const cssStepPositions: { [Position in StepPosition]: string } = {
    jumpStart: 'jump-start',
    jumpEnd: 'jump-end',
    jumpNone: 'jump-none',
    jumpBoth: 'jump-both'
};

/** The easing as WAAPI takes it as it is, over its whole window; `undefined` for one CSS has no single form of, which every other easing is. */
export function nativeEasingOf(easing: Easing): NativeEasing | undefined {
    if (!easing.isWhole) return undefined;
    if (easing instanceof LinearEasing) return {type: 'linear'};
    if (easing instanceof CubicBezierEasing) return {type: 'cubic-bezier', definition: easing.params};
    if (easing instanceof StepsEasing) return {type: 'steps', definition: easing.params};
    return undefined;
}

export function cssEasingOf(easing: NativeEasing): string {
    switch (easing.type) {
        case 'linear':
            return 'linear';
        case 'cubic-bezier':
            return `cubic-bezier(${easing.definition.join(', ')})`;
        case 'steps': {
            const [count, position = 'jumpEnd'] = easing.definition;
            return `steps(${count}, ${cssStepPositions[position]})`;
        }
        case 'linear-points':
            return `linear(${easing.points.map(({input, output}) => `${output} ${input * 100}%`).join(', ')})`;
    }
}
