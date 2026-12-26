import type {Metadata} from "next";
import {InterruptionDemo} from "./interruption-demo";

export const metadata: Metadata = {
    title: "Interrupting Motion's native spring · TimesFPS",
    description: "Whether a Motion spring running as a native animation keeps its momentum when another interrupts it."
};

export default function InterruptionPage() {
    return (
        <main className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-10 sm:px-6">
            <header className="grid gap-1.5">
                <h1 className="font-heading text-2xl font-semibold tracking-tight">Interrupting Motion&apos;s native spring</h1>
                <p className="max-w-2xl text-sm text-muted-foreground">
                    Send the box across, then send it back before it arrives. Every figure here is read from the element on each animation frame:
                    its position from its computed transform, and its animation from <code>getAnimations()</code>.
                </p>
            </header>
            <InterruptionDemo/>
        </main>
    );
}
