import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fitKeys, withoutKey } from "./elementKeys";

const none = { keys: [], next: 0 };

describe("fitKeys", () => {
    it("gives a new list one key each, and adds new ones as it grows", () => {
        const two = fitKeys(none, 2);
        assert.deepEqual(two.keys, [0, 1]);
        assert.deepEqual(fitKeys(two, 3).keys, [0, 1, 2]);
    });

    it("drops the last ones when the list has shrunk", () => {
        assert.deepEqual(fitKeys(fitKeys(none, 3), 1).keys, [0]);
    });
});

describe("withoutKey", () => {
    it("leaves the other elements the keys they had", () => {
        assert.deepEqual(withoutKey(fitKeys(none, 3), 0).keys, [1, 2]);
    });

    it("never gives a removed element's key to a new one", () => {
        assert.deepEqual(fitKeys(withoutKey(fitKeys(none, 2), 1), 2).keys, [0, 2]);
    });
});
