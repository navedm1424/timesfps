"use client";

import {animate} from "motion";
import {useEffect, useMemo, useRef, useState} from "react";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {InterruptionLog} from "./interruption-log";
import {interruptionsIn} from "./interruptions";
import {NativeAnimationDetails} from "./native-animation-details";
import {RunCharts} from "./run-charts";
import {slowSpring} from "./slow-spring";
import {emptyRecording, readFrame, recordFrame} from "./spring-recording";

export function InterruptionDemo() {
    const element = useRef<HTMLDivElement>(null);
    const [isSentAcross, setIsSentAcross] = useState(false);
    const [recording, setRecording] = useState(emptyRecording);
    const {latest, runs} = recording;
    const interruptions = useMemo(() => runs.flatMap(interruptionsIn), [runs]);

    useEffect(() => {
        let frameRequest = requestAnimationFrame(function record() {
            frameRequest = requestAnimationFrame(record);
            const frame = readFrame(element.current!);
            setRecording(current => recordFrame(current, frame));
        });
        return () => cancelAnimationFrame(frameRequest);
    }, []);

    function sendAcross() {
        const box = element.current!;
        const x = isSentAcross ? 0 : box.parentElement!.clientWidth - box.offsetWidth;
        animate(box, {x}, slowSpring);
        setIsSentAcross(!isSentAcross);
    }

    return (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="grid min-w-0 gap-6">
                <Card>
                    <CardHeader className="flex items-center justify-between gap-3">
                        <CardTitle>Spring</CardTitle>
                        <Button onClick={sendAcross}>Send to the other side</Button>
                    </CardHeader>
                    <CardContent className="overflow-x-auto">
                        {/* The track keeps its width, so docking DevTools doesn't move the sides. The padding leaves room to overshoot. */}
                        <div className="w-fit px-40 py-4">
                            <div className="w-96 rounded-lg bg-muted">
                                <div ref={element} id="motion-spring" className="size-14 rounded-lg bg-primary"/>
                            </div>
                        </div>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader>
                        <CardTitle>Measured movement</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <RunCharts run={runs.at(-1) ?? []}/>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader>
                        <CardTitle>Interruptions</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <InterruptionLog interruptions={interruptions}/>
                    </CardContent>
                </Card>
            </div>
            <div className="grid min-w-0 gap-6 lg:sticky lg:top-6">
                <Card>
                    <CardHeader>
                        <CardTitle>Native animation</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <NativeAnimationDetails native={latest?.native}/>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader>
                        <CardTitle>In DevTools</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <DevToolsNote/>
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}

function DevToolsNote() {
    return (
        <ul className="grid list-disc gap-2.5 pl-4 text-muted-foreground">
            <li>The box is <code>#motion-spring</code>.</li>
            <li>
                Open the Animations panel before sending the box. Each send adds a group with one <code>transform</code> animation;
                an interruption adds another.
            </li>
            <li>
                Keep the panel at 100% speed. Motion starts its native animations by <code>performance.now()</code>, which the panel doesn&apos;t
                slow, so after a slowdown every animation starts late until you reload the page.
            </li>
            <li>
                In the console, <code>{"document.querySelector(\"#motion-spring\").getAnimations()"}</code> returns the running animation. Each
                interruption is also logged there, with both <code>Animation</code> objects and every frame measured.
            </li>
        </ul>
    );
}
