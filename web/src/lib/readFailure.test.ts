import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFailure } from "./readFailure.js";

describe("readFailure", () => {
    it("is null before an answer, and for a read that worked", () => {
        assert.equal(readFailure(null, null), null);
        assert.equal(readFailure({ ok: true, steps: [], failedAt: null }, null), null);
    });

    it("carries the status and the app's words from the step that failed", () => {
        const steps = [
            { ok: true, status: 200 },
            { ok: false, status: 403, error: "Not authorized" }
        ];
        assert.deepEqual(readFailure({ ok: false, steps, failedAt: "Could not read the instance." }, null), {
            status: 403,
            message: "Not authorized"
        });
    });

    it("falls back to where it failed when no step says why", () => {
        assert.deepEqual(readFailure({ ok: false, steps: [], failedAt: "Could not read the instance." }, null), {
            status: null,
            message: "Could not read the instance."
        });
    });

    it("says what an error says, when nothing answered at all", () => {
        assert.deepEqual(readFailure(null, new Error("Failed to fetch")), { status: null, message: "Failed to fetch" });
    });
});
