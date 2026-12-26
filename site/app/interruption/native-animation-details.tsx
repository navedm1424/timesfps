import type {NativeAnimationReading} from "./spring-recording";

/** The stops of a `linear()` easing, or none if it's another easing. */
export function linearStopsOf(easing: string): string[] {
    return /^linear\((.+)\)$/.exec(easing)?.[1]!.split(",") ?? [];
}

export function NativeAnimationDetails({native}: { native: NativeAnimationReading | undefined }) {
    if (!native) return <p className="text-muted-foreground"><code>getAnimations()</code> is empty: no native animation is running.</p>;

    const {animation, playState, startTime, currentTime, duration, easing, keyframes} = native;
    const stopCount = linearStopsOf(easing).length;
    const stats: [name: string, value: string][] = [
        ["type", animation.constructor.name],
        ["playState", playState],
        ["startTime", formatMilliseconds(startTime)],
        ["currentTime", formatMilliseconds(currentTime)],
        ["duration", formatMilliseconds(duration)],
        ["keyframes", String(keyframes.length)],
        ...(stopCount > 0 ? [
            ["linear() stops", String(stopCount)],
            ["between stops", formatMilliseconds(duration / (stopCount - 1))]
        ] satisfies [string, string][] : [])
    ];

    return (
        <div className="grid gap-4">
            <dl className="grid gap-2.5">
                {stats.map(([name, value]) => (
                    <div key={name} className="flex items-baseline justify-between gap-4">
                        <dt className="text-muted-foreground">{name}</dt>
                        <dd className="font-medium tabular-nums">{value}</dd>
                    </div>
                ))}
            </dl>
            <SourceText label="easing" text={easing}/>
            <SourceText label="getKeyframes()" text={JSON.stringify(keyframes, null, 2)}/>
        </div>
    );
}

function SourceText({label, text}: { label: string; text: string }) {
    return (
        <div className="grid gap-1.5">
            <span className="text-muted-foreground">{label}</span>
            <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2.5 text-xs whitespace-pre-wrap">{text}</pre>
        </div>
    );
}

function formatMilliseconds(time: number | undefined): string {
    return time === undefined ? "unresolved" : `${time.toFixed(1)} ms`;
}
