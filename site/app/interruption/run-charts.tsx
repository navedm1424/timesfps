import {chartMargin, polylinePoints, scaleFor, ticksBetween} from "../spring/chart-scale";
import {velocityBetween} from "./interruptions";
import type {Frame} from "./spring-recording";

const chartBox = {width: 720, height: 200};

/** The colors native animations take in turn. */
const animationColors = ["var(--series-spring)", "var(--series-spline)"];

export function RunCharts({run}: { run: Frame[] }) {
    if (run.length < 2) return <p className="text-muted-foreground">The box hasn&apos;t moved yet.</p>;

    // Each velocity is the one the box reached its frame with, so across an interruption it spans both animations.
    const velocities = run.slice(1).map((frame, index) => velocityBetween(run[index]!, frame));
    return (
        <div className="grid gap-6">
            <p className="text-muted-foreground">
                The latest run, frame by frame. The color changes where another native animation took over.
            </p>
            <RunChart title="Position (px)" frames={run} values={run.map(({x}) => x)} startTime={run[0]!.time}/>
            <RunChart title="Velocity (px/s)" frames={run.slice(1)} values={velocities} startTime={run[0]!.time}/>
        </div>
    );
}

function RunChart({title, frames, values, startTime}: { title: string; frames: Frame[]; values: number[]; startTime: number }) {
    const times = frames.map(({time}) => (time - startTime) / 1000);
    const duration = times.at(-1)!;
    const lowest = Math.min(...values, 0);
    const highest = Math.max(...values, 1);
    const scale = scaleFor(chartBox, duration, lowest, highest);

    return (
        <figure className="grid gap-2">
            <figcaption className="font-medium">{title}</figcaption>
            <svg viewBox={`0 0 ${chartBox.width} ${chartBox.height}`} className="block w-full">
                {ticksBetween(lowest, highest, 4).map(value => (
                    <g key={value}>
                        <line x1={chartMargin.left} x2={chartBox.width - chartMargin.right} y1={scale.y(value)} y2={scale.y(value)}
                              stroke={value === 0 ? "var(--chart-axis)" : "var(--chart-grid)"}/>
                        <text x={chartMargin.left - 8} y={scale.y(value)} dy="0.32em" textAnchor="end"
                              className="fill-muted-foreground text-[11px] tabular-nums">{value}</text>
                    </g>
                ))}
                {ticksBetween(0, duration, 6).map(time => (
                    <text key={time} x={scale.x(time)} y={chartBox.height - chartMargin.bottom + 18} textAnchor="middle"
                          className="fill-muted-foreground text-[11px] tabular-nums">{+time.toFixed(3)} s</text>
                ))}
                {spansOf(frames).map(({start, end}, index) => (
                    <polyline key={start} points={polylinePoints(times.slice(start, end), values.slice(start, end), scale)} fill="none"
                              stroke={animationColors[index % animationColors.length]} strokeWidth={1.5} strokeLinejoin="round"/>
                ))}
            </svg>
        </figure>
    );
}

/** Splits the frames by the native animation that drew them, each span starting on the last frame of the one before, so the line has no gaps. */
function spansOf(frames: readonly Frame[]): { start: number; end: number }[] {
    const starts = frames.flatMap(({native}, index) =>
        index === 0 || native?.animation !== frames[index - 1]!.native?.animation ? [index] : []);
    return starts.map((start, index) => ({start: Math.max(start - 1, 0), end: starts[index + 1] ?? frames.length}));
}
