import {useEffect, useRef} from "react";
import {fewestFrames, type Interruption, measuredWindow} from "./interruptions";
import {linearStopsOf} from "./native-animation-details";
import type {NativeAnimationReading} from "./spring-recording";

export function InterruptionLog({interruptions}: { interruptions: Interruption[] }) {
    const loggedCount = useRef(0);

    useEffect(() => {
        interruptions.slice(loggedCount.current).forEach(logToConsole);
        loggedCount.current = interruptions.length;
    }, [interruptions]);

    if (interruptions.length === 0) {
        return <p className="text-muted-foreground">None yet. Send the box to the other side while it&apos;s still moving.</p>;
    }
    return (
        <div className="grid gap-6">
            <div className="grid gap-2 text-muted-foreground">
                <p>
                    The first two rows are raw frames. Between the stops of a <code>linear()</code> easing the box moves at a constant velocity,
                    so its velocity changes in steps, and those two can differ even when momentum is kept.
                </p>
                <p>
                    The next two are the position and velocity when the second animation started, worked out twice: from up
                    to {measuredWindow} ms of frames before it, and from as many after. Each is the start whose spring, solved without Motion, passes closest
                    to those frames. A spring that lost its momentum would show about 0 px/s after.
                </p>
                <p>Interruptions with fewer than {fewestFrames} frames on either side are left out.</p>
            </div>
            <ol className="grid gap-6">
                {interruptions.map((interruption, index) => (
                    <li key={interruption.time}><InterruptionTable interruption={interruption} number={index + 1}/></li>
                )).reverse()}
            </ol>
        </div>
    );
}

function InterruptionTable({interruption: {time, before, after}, number}: { interruption: Interruption; number: number }) {
    const rows: [name: string, before: number, after: number, unit: string][] = [
        ["Position on the nearest frame", before.nearestFrame.x, after.nearestFrame.x, "px"],
        ["Velocity between the nearest frames", before.nearestVelocity, after.nearestVelocity, "px/s"],
        ["Position at the interruption", before.atInterruption.position, after.atInterruption.position, "px"],
        ["Velocity at the interruption", before.atInterruption.velocity, after.atInterruption.velocity, "px/s"]
    ];

    return (
        <div className="overflow-x-auto">
            <table className="w-full text-right tabular-nums [&_td]:py-1 [&_td]:pl-4 [&_td:nth-child(4)]:whitespace-nowrap [&_th]:py-1 [&_th]:font-medium [&_th:not(:first-child)]:pl-4">
                <thead>
                    <tr className="border-b">
                        <th className="text-left">Interruption {number}</th>
                        <th>Before</th>
                        <th>After</th>
                        <th>Change</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(([name, before, after, unit]) => (
                        <tr key={name}>
                            <td className="pl-0! text-left text-muted-foreground">{name}</td>
                            <td>{before.toFixed(1)} {unit}</td>
                            <td>{after.toFixed(1)} {unit}</td>
                            <td>{(after - before).toFixed(1)} {unit}</td>
                        </tr>
                    ))}
                    <tr>
                        <td className="pl-0! text-left text-muted-foreground">Nearest frame, from the interruption</td>
                        <td>{(before.nearestFrame.time - time).toFixed(1)} ms</td>
                        <td>+{(after.nearestFrame.time - time).toFixed(1)} ms</td>
                        <td/>
                    </tr>
                    <tr>
                        <td className="pl-0! text-left text-muted-foreground">Native animation</td>
                        <td>{summaryOf(before.native)}</td>
                        <td>{summaryOf(after.native)}</td>
                        <td/>
                    </tr>
                </tbody>
            </table>
        </div>
    );
}

function summaryOf({playState, easing, keyframes}: NativeAnimationReading): string {
    const stopCount = linearStopsOf(easing).length;
    return `${playState}, ${keyframes.length} keyframes, ${stopCount > 0 ? `linear() with ${stopCount} stops` : easing}`;
}

function logToConsole({time, frames, before, after}: Interruption): void {
    console.groupCollapsed(`Interrupted at ${time.toFixed(1)} ms: ${before.atInterruption.velocity.toFixed(1)} px/s before, ${after.atInterruption.velocity.toFixed(1)} px/s after`);
    console.log("Before", before.native.animation, before);
    console.log("After", after.native.animation, after);
    console.table(frames.map(({time: frameTime, x, native}) => ({
        "from the interruption (ms)": frameTime - time,
        "x (px)": x,
        animation: native!.animation === before.native.animation ? "before" : "after"
    })));
    console.groupEnd();
}
