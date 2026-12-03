import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * The documentation site is meant to look like the tool it documents, so its colours are the app's. Both are hand-written, in
 * different languages, and nothing else ties them together, so a change to the app's palette would otherwise leave the docs
 * behind unnoticed. This compares each docs colour with the app variable it stands for.
 */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

/** Every `<prefix>name: value;` declaration in a stylesheet, keyed by name. */
function declarations(source: string, prefix: string): Map<string, string> {
    const pattern = new RegExp(`^\\s*${prefix.replace("$", "\\$")}([\\w-]+):\\s*([^;]+);`, "gm");
    return new Map([...source.matchAll(pattern)].map((match) => [match[1] ?? "", (match[2] ?? "").trim().toLowerCase()]));
}

const app = declarations(read("../../web/src/styles/base.css"), "--");
const scheme = declarations(read("../../docs/_sass/color_schemes/altinn.scss"), "$");
const custom = declarations(read("../../docs/_sass/custom/custom.scss"), "--altinn-");

function appColour(name: string): string {
    const value = app.get(name);
    assert.ok(value, `web/src/styles/base.css has no --${name}`);
    return value;
}

/** `rgb(r g b / a%)` laid over an opaque `#rrggbb`, as the browser would draw it, rounded to `#rrggbb`. */
function over(translucent: string, background: string): string {
    const match = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)%\)$/.exec(translucent);
    assert.ok(match, `not an rgb() with alpha: ${translucent}`);
    const alpha = Number(match[4]) / 100;
    const base = [1, 3, 5].map((start) => Number.parseInt(background.slice(start, start + 2), 16));
    return `#${base
        .map((channel, index) => Math.round(Number(match[index + 1]) * alpha + channel * (1 - alpha)))
        .map((channel) => channel.toString(16).padStart(2, "0"))
        .join("")}`;
}

/** The app's colours as the docs need them: opaque, so the two translucent surfaces are resolved against the page. */
const opaque = (name: string): string => {
    if (name === "bg-subtle") return appColour("bg-header");
    if (name === "bg-inset") return over(appColour("bg-inset"), appColour("bg"));
    return appColour(name);
};

/** Each theme variable in the colour scheme, and the app variable it takes its colour from. */
const SCHEME: [docs: string, app: string][] = [
    ["body-background-color", "bg"],
    ["sidebar-color", "bg-inset"],
    ["code-background-color", "bg-inset"],
    ["search-background-color", "bg-subtle"],
    ["table-background-color", "bg-subtle"],
    ["feedback-color", "bg-subtle"],
    ["base-button-color", "bg-subtle"],
    ["border-color", "border"],
    ["body-text-color", "text"],
    ["body-heading-color", "text"],
    ["nav-child-link-color", "text-muted"],
    ["search-result-preview-color", "text-faint"],
    ["code-linenumber-color", "text-faint"],
    ["link-color", "accent"],
    ["btn-primary-color", "accent"],
    ["green-000", "ok"],
    ["green-100", "ok"],
    ["green-300", "ok-border"],
    ["red-000", "bad"],
    ["red-100", "bad"],
    ["red-300", "bad-border"],
    ["yellow-000", "warn"],
    ["yellow-100", "warn"],
    ["yellow-300", "warn-border"],
    ["blue-000", "accent"],
    ["blue-100", "accent"],
    ["blue-300", "accent-border"],
    // The theme's purples, pointed at the accent so nothing is purple by accident.
    ["purple-000", "accent"],
    ["purple-100", "accent"],
    ["purple-200", "accent"],
    ["purple-300", "accent-border"]
];

/** Each custom property in custom.scss (named without its `--altinn-` prefix), and the app variable it takes its colour from. */
const CUSTOM: [docs: string, app: string][] = [
    ["bg", "bg"],
    ["bg-subtle", "bg-subtle"],
    ["bg-inset", "bg-inset"],
    ["border", "border"],
    ["text", "text"],
    ["muted", "text-muted"],
    ["faint", "text-faint"],
    ["accent", "accent"],
    ["accent-bg", "accent-bg"],
    ["accent-border", "accent-border"]
];

describe("the docs palette", () => {
    it("gives every theme colour in color_schemes/altinn.scss the app's value", () => {
        const wrong = SCHEME.filter(([docs, name]) => scheme.get(docs) !== opaque(name)).map(
            ([docs, name]) => `$${docs} is ${scheme.get(docs)}, the app's --${name} is ${opaque(name)}`
        );
        assert.deepEqual(wrong, []);
    });

    it("checks every colour the colour scheme sets", () => {
        assert.deepEqual([...scheme.keys()].sort(), SCHEME.map(([docs]) => docs).sort());
    });

    it("gives every --altinn- property in custom/custom.scss the app's value", () => {
        const wrong = CUSTOM.filter(([docs, name]) => custom.get(docs) !== opaque(name)).map(
            ([docs, name]) => `--altinn-${docs} is ${custom.get(docs)}, the app's --${name} is ${opaque(name)}`
        );
        assert.deepEqual(wrong, []);
    });

    it("checks every --altinn- property custom.scss declares", () => {
        assert.deepEqual([...custom.keys()].sort(), CUSTOM.map(([docs]) => docs).sort());
    });
});
