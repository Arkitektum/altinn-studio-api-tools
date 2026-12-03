// First, because it is what puts a browser in front of everything below. See testDom.ts.
import { render, type Rendered } from "../testDom";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { useRef } from "react";
import { useScrollSpy } from "./useScrollSpy";

/*
 * jsdom lays nothing out, so every rectangle is zeros and the page has no height. Each element here
 * says where it is in data attributes, and the page height and the animation frame are stubbed for
 * the length of a test.
 */
const prototype = window.HTMLElement.prototype;
const realRect = prototype.getBoundingClientRect;
let frames = 0;

beforeEach(() => {
    prototype.getBoundingClientRect = function rect(this: HTMLElement) {
        const top = Number(this.dataset.top ?? 0);
        return { top, bottom: Number(this.dataset.bottom ?? top), left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) };
    };
    pageHeight(10_000);
    frames = 0;
    // jsdom without pretendToBeVisual has no animation frames. A timer stands in, and counts.
    globalThis.requestAnimationFrame = (callback: FrameRequestCallback) => {
        frames += 1;
        return setTimeout(() => callback(0), 0) as unknown as number;
    };
});

let rendered: Rendered | null = null;

afterEach(async () => {
    await rendered?.unmount();
    rendered = null;
    prototype.getBoundingClientRect = realRect;
});

function pageHeight(height: number): void {
    Object.defineProperty(document.documentElement, "scrollHeight", { value: height, configurable: true });
}

interface Panel {
    id: string;
    top: number;
    scrollMargin?: number;
}

/** A strip whose bottom edge is at `stripBottom`, the panels below it, and the answer in an output. */
function Page({ anchors, panels, stripBottom }: { anchors: string[]; panels: Panel[]; stripBottom: number | null }) {
    const stripRef = useRef<HTMLElement>(null);
    const here = useScrollSpy(anchors, stripRef);
    return (
        <>
            {stripBottom === null ? null : <nav ref={stripRef} data-top={0} data-bottom={stripBottom} />}
            {panels.map((panel) => (
                <section
                    key={panel.id}
                    id={panel.id}
                    data-top={panel.top}
                    style={panel.scrollMargin ? { scrollMarginTop: `${panel.scrollMargin}px` } : undefined}
                />
            ))}
            <output>{here ?? "none"}</output>
        </>
    );
}

async function renderPage(anchors: string[], panels: Panel[], stripBottom: number | null = 50): Promise<Rendered> {
    rendered = await render(<Page anchors={anchors} panels={panels} stripBottom={stripBottom} />);
    return rendered;
}

function here(view: Rendered): string | null | undefined {
    return view.container.querySelector("output")?.textContent;
}

function move(view: Rendered, id: string, top: number): void {
    view.container.querySelector<HTMLElement>(`#${id}`)!.dataset.top = String(top);
}

describe("useScrollSpy", () => {
    it("marks the last panel to have reached the strip, measured on mount", async () => {
        const view = await renderPage(
            ["a", "b", "c"],
            [
                { id: "a", top: 0 },
                { id: "b", top: 40 },
                { id: "c", top: 300 }
            ]
        );
        assert.equal(here(view), "b");
    });

    it("takes a panel's own scroll margin over the strip's edge", async () => {
        const view = await renderPage(
            ["a", "b"],
            [
                { id: "a", top: 0 },
                { id: "b", top: 100, scrollMargin: 120 }
            ]
        );
        assert.equal(here(view), "b");
    });

    it("measures from the top of the window when there is no strip", async () => {
        const view = await renderPage(
            ["a", "b"],
            [
                { id: "a", top: 0 },
                { id: "b", top: 20 }
            ],
            null
        );
        assert.equal(here(view), "a");
    });

    it("measures again on scroll, once per frame however many events arrive", async () => {
        const view = await renderPage(
            ["a", "b"],
            [
                { id: "a", top: 0 },
                { id: "b", top: 300 }
            ]
        );
        assert.equal(here(view), "a");

        move(view, "a", -300);
        move(view, "b", 0);
        await view.act(() => {
            window.dispatchEvent(new window.Event("scroll"));
            window.dispatchEvent(new window.Event("scroll"));
            window.dispatchEvent(new window.Event("scroll"));
        });
        // The measure waits for the next frame.
        await view.wait(5);
        assert.equal(here(view), "b");
        assert.equal(frames, 1);

        // And again, for the next frame's worth of scrolling.
        move(view, "a", 0);
        move(view, "b", 300);
        await view.act(() => {
            window.dispatchEvent(new window.Event("scroll"));
        });
        await view.wait(5);
        assert.equal(here(view), "a");
        assert.equal(frames, 2);
    });

    it("measures again on resize", async () => {
        const view = await renderPage(
            ["a", "b"],
            [
                { id: "a", top: 0 },
                { id: "b", top: 300 }
            ]
        );
        move(view, "b", 10);
        await view.act(() => {
            window.dispatchEvent(new window.Event("resize"));
        });
        await view.wait(5);
        assert.equal(here(view), "b");
    });

    it("marks the last panel at the bottom of the page, however far down it starts", async () => {
        pageHeight(window.innerHeight);
        const view = await renderPage(
            ["a", "b"],
            [
                { id: "a", top: 0 },
                { id: "b", top: 600 }
            ]
        );
        assert.equal(here(view), "b");
    });

    it("skips an anchor with no panel on the page, and has no answer with none at all", async () => {
        const view = await renderPage(["gone", "a"], [{ id: "a", top: 300 }]);
        assert.equal(here(view), "a");

        await view.unmount();
        rendered = null;
        const empty = await renderPage(["gone"], []);
        assert.equal(here(empty), "none");
    });

    it("stops listening once unmounted", async () => {
        const view = await renderPage(["a"], [{ id: "a", top: 0 }]);
        await view.unmount();
        rendered = null;
        window.dispatchEvent(new window.Event("scroll"));
        window.dispatchEvent(new window.Event("resize"));
        assert.equal(frames, 0);
    });
});
