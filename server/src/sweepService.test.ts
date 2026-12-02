import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { outcomeFor, planSweep, summariseSweep, sweepOne, type SweepOutcome, type SweepRow } from "./sweepService.js";
import { clearTestmotorCache } from "./testmotorClient.js";

const row = (outcome: SweepOutcome, over: Partial<SweepRow> = {}): SweepRow => ({
    app: "dibk/et-v4",
    dataType: "ET",
    file: "01_Maksimumsversjon.xml",
    label: "Maksimumsversjon",
    outcome,
    differences: 0,
    rowIds: 0,
    detail: [],
    ...over
});

describe("outcomeFor", () => {
    it("is identical when nothing came back changed", () => {
        assert.equal(outcomeFor(0, 0), "identical");
    });

    /*
     * Altinn stamps an altinnRowId on every repeating group it stores, so a file that came back
     * untouched still differs from what was sent. Calling that a difference would make every sweep
     * look like a disaster and bury the files where the model actually changed something.
     */
    it("keeps a file whose only differences are row ids out of the findings", () => {
        assert.equal(outcomeFor(0, 1), "row ids only");
        assert.equal(outcomeFor(0, 40), "row ids only");
    });

    it("is differs as soon as one difference meant something, row ids or not", () => {
        assert.equal(outcomeFor(1, 0), "differs");
        assert.equal(outcomeFor(1, 40), "differs");
    });
});

describe("summariseSweep", () => {
    it("counts each outcome, and lumps the two that could not be compared", () => {
        const counts = summariseSweep([
            row("identical"),
            row("identical"),
            row("row ids only", { rowIds: 3 }),
            row("differs", { differences: 2 }),
            row("post failed"),
            row("no stored xml")
        ]);

        assert.deepEqual(counts, { identical: 2, rowIds: 1, differs: 1, failed: 2 });
    });

    /*
     * Row ids are Altinn's own and mean nothing, so a file whose only differences are those is not
     * a finding. Counting it as one would make every sweep look like a disaster.
     */
    it("keeps row ids apart from a real difference", () => {
        const counts = summariseSweep([row("row ids only", { rowIds: 12 })]);

        assert.equal(counts.differs, 0);
        assert.equal(counts.rowIds, 1);
    });

    it("counts nothing for an empty sweep", () => {
        assert.deepEqual(summariseSweep([]), { identical: 0, rowIds: 0, differs: 0, failed: 0 });
    });
});

/*
 * The testmotor names apps {org}/{app}, and holds hb/et-v4 as well as dibk/et-v4, so a sweep has to ask for an app's
 * examples under the org it is sweeping, or it posts another org's files to it.
 */
describe("the examples a sweep posts", () => {
    const originalFetch = globalThis.fetch;
    const asked: string[] = [];

    /** One app with a model for AN, and a testmotor holding an-v2 under two orgs with different files. */
    function stubUpstreams() {
        clearTestmotorCache();
        asked.length = 0;
        globalThis.fetch = (async (input: unknown) => {
            const url = new URL(String(input));
            asked.push(url.pathname);
            const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
            if (url.pathname.endsWith("/api/v1/applicationmetadata")) return json({ dataTypes: [{ id: "AN", appLogic: { classRef: "AN" } }] });
            if (url.pathname === "/api/altinn-app") {
                return json([
                    { appId: "dibk/an-v2", mainFormId: "AN" },
                    { appId: "hb/an-v2", mainFormId: "AN" }
                ]);
            }
            if (url.pathname === "/api/xml/dibk/an-v2")
                return json({ lang: "nb", isFallback: false, files: [{ name: "Direktoratet", contents: "<dibk/>" }] });
            if (url.pathname === "/api/xml/hb/an-v2")
                return json({ lang: "nb", isFallback: false, files: [{ name: "Husbanken", contents: "<hb/>" }] });
            return new Response("not here", { status: 404, statusText: "Not Found" });
        }) as typeof fetch;
    }

    afterEach(() => {
        globalThis.fetch = originalFetch;
        clearTestmotorCache();
    });

    it("plans the files the testmotor holds under the org being swept", async () => {
        stubUpstreams();

        const { files } = await planSweep("token", { token: "token", party: "1", targets: [{ org: "hb", app: "an-v2" }], keep: false });

        assert.deepEqual(
            files.map((file) => [file.org, file.app, file.label]),
            [["hb", "an-v2", "Husbanken"]]
        );
    });

    it("reads the file it posts under the org being swept", async () => {
        stubUpstreams();

        // What happens after the read does not matter here. The stub answers nothing an instance could be made from.
        await sweepOne(
            "token",
            { org: "hb", app: "an-v2", dataType: "AN", kind: "form", file: "Husbanken.xml", label: "Husbanken", party: "1" },
            false
        ).catch(() => undefined);

        assert.ok(asked.includes("/api/xml/hb/an-v2"), `expected the hb examples to be read, asked ${asked.join(", ")}`);
        assert.equal(asked.includes("/api/xml/dibk/an-v2"), false);
    });
});
