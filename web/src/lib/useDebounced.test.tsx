// First, because it is what puts a browser in front of everything below. See testDom.ts.
import { find, render, type, type Rendered } from "../testDom";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { useState } from "react";
import { useDebounced, useSettled } from "./useDebounced";

/** Short enough to keep the suite quick, long enough that a step inside it is clearly inside it. */
const DELAY_MS = 60;

let rendered: Rendered | null = null;

/** A field to type in, with the debounced value and whether it has settled shown beside it. */
function Probe({ initial }: { initial: string }) {
    const [value, setValue] = useState(initial);
    const debounced = useDebounced(value, DELAY_MS);
    const settled = useSettled(value, DELAY_MS);
    return (
        <>
            <input value={value} onChange={(event) => setValue(event.target.value)} />
            <output data-debounced={debounced} data-settled={String(settled)} />
        </>
    );
}

async function renderProbe(initial: string): Promise<Rendered> {
    rendered = await render(<Probe initial={initial} />);
    return rendered;
}

/** The field set to `value` the way typing sets it. */
async function enter(view: Rendered, value: string): Promise<void> {
    await type(view, find<HTMLInputElement>(view, "input"), value);
}

function read(view: Rendered): { debounced: string | null; settled: string | null } {
    const output = view.container.querySelector("output");
    return { debounced: output?.getAttribute("data-debounced") ?? null, settled: output?.getAttribute("data-settled") ?? null };
}

afterEach(async () => {
    await rendered?.unmount();
    rendered = null;
});

describe("useDebounced", () => {
    it("starts settled on the first value, with nothing to wait for", async () => {
        const view = await renderProbe("et");
        assert.deepEqual(read(view), { debounced: "et", settled: "true" });
    });

    it("keeps the last settled value until the new one has held for the delay", async () => {
        const view = await renderProbe("et");
        await enter(view, "et-v4");
        assert.deepEqual(read(view), { debounced: "et", settled: "false" });

        await view.wait(DELAY_MS / 2);
        assert.deepEqual(read(view), { debounced: "et", settled: "false" });

        await view.wait(DELAY_MS);
        assert.deepEqual(read(view), { debounced: "et-v4", settled: "true" });
    });

    it("starts the wait again on every change, so only the value typing stopped at comes through", async () => {
        const view = await renderProbe("e");
        await enter(view, "et");
        await view.wait(DELAY_MS * 0.6);
        await enter(view, "et-");
        await view.wait(DELAY_MS * 0.6);
        // Longer than the delay since the first change, but not since the last one.
        assert.deepEqual(read(view), { debounced: "e", settled: "false" });

        await view.wait(DELAY_MS);
        assert.deepEqual(read(view), { debounced: "et-", settled: "true" });
    });

    it("is settled again at once when the value goes back to the settled one", async () => {
        const view = await renderProbe("et");
        await enter(view, "et-v4");
        await enter(view, "et");
        assert.deepEqual(read(view), { debounced: "et", settled: "true" });

        // And the timer for the value it left does not fire later.
        await view.wait(DELAY_MS * 1.5);
        assert.deepEqual(read(view), { debounced: "et", settled: "true" });
    });
});
