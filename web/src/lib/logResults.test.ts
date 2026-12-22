import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    issueRow,
    logFromCompare,
    logFromDataElement,
    logFromAdvance,
    logFromCleanup,
    logFromDelete,
    logFromInstances,
    logFromPdf,
    logFromPdfTargets,
    logFromRead,
    logFromRun,
    logFromValidation,
    renumber,
    toValidation
} from "./logResults";
import type {
    DataElementSummary,
    DeleteInstanceResult,
    InstanceState,
    ListInstancesResult,
    ReadInstanceResult,
    RunResult,
    RunStep,
    ValidateResult
} from "../types";

const GUID = "99d0632c-5917-448c-8ab6-a5d3b681376b";
const DATA_GUID = "fdeb5550-f4e8-4f23-87d0-111234ac4771";

function step(name: string, index = 1): RunStep {
    return { index, name, method: "GET", url: `http://local/${name}`, status: 200, ok: true, durationMs: 5 };
}

const ELEMENTS: DataElementSummary[] = [
    { id: DATA_GUID, dataType: "ET", contentType: "application/xml", filename: null, size: 100, lastChanged: null },
    { id: "aaaa", dataType: "vedlegg", contentType: "application/pdf", filename: "plan.pdf", size: 200, lastChanged: null }
];

function validation(overrides: Partial<ValidateResult> = {}): ValidateResult {
    return {
        ok: true,
        steps: [step("Validate instance")],
        failedAt: null,
        instanceGuid: GUID,
        dataGuid: null,
        issues: [],
        counts: { errors: 0, warnings: 0, other: 0 },
        ...overrides
    };
}

function run(overrides: Partial<RunResult> = {}): RunResult {
    return {
        ok: true,
        mode: "sequential",
        steps: [step("Create instance"), step("Add data element", 2)],
        instanceOwnerPartyId: "510001",
        instanceGuid: GUID,
        instance: null,
        failedAt: null,
        ...overrides
    };
}

function instanceRead(overrides: Partial<ReadInstanceResult> = {}): ReadInstanceResult {
    return {
        ok: true,
        steps: [step("Get instance")],
        failedAt: null,
        instanceOwnerPartyId: "510001",
        instanceGuid: GUID,
        instance: null,
        dataElements: ELEMENTS,
        process: { currentTask: "Task_1", taskType: "data", started: null, ended: null, endEvent: null },
        ...overrides
    };
}

const ISSUES = [
    { severity: 2, code: "advice", description: "Anbefalt felt mangler.", field: "epost", dataElementId: DATA_GUID, source: "ETValidator" },
    { severity: 1, code: "required", description: "Feltet er obligatorisk.", field: "tiltakshaver", dataElementId: null, source: null }
];

describe("renumber", () => {
    it("numbers concatenated steps from one, since each request numbers its own", () => {
        const steps = renumber([step("a"), step("b"), step("c")]);
        assert.deepEqual(
            steps.map((entry) => entry.index),
            [1, 2, 3]
        );
    });

    it("leaves everything else on the step untouched", () => {
        assert.equal(renumber([step("Get instance")])[0]?.name, "Get instance");
    });
});

describe("issueRow", () => {
    it("reads as none when nothing came back", () => {
        const row = issueRow(validation());
        assert.equal(row.value, "none");
        assert.equal(row.tone, "ok");
    });

    it("counts by severity, and singular reads as singular", () => {
        const row = issueRow(validation({ issues: ISSUES, counts: { errors: 1, warnings: 1, other: 0 } }));
        assert.equal(row.value, "1 error, 1 warning");
        assert.equal(row.tone, "bad");
    });

    it("mentions other severities only when there are some", () => {
        const row = issueRow(validation({ issues: ISSUES, counts: { errors: 0, warnings: 2, other: 3 } }));
        assert.equal(row.value, "0 errors, 2 warnings, 3 other");
        // Warnings alone do not block a submission, so they are amber rather than red.
        assert.equal(row.tone, "warn");
    });
});

describe("toValidation", () => {
    it("gives nothing when the request itself failed", () => {
        // Absent means no validation ran, which is what keeps earlier results on screen.
        assert.equal(toValidation(validation({ ok: false }), ELEMENTS), undefined);
        assert.equal(toValidation(null, ELEMENTS), undefined);
    });

    it("sorts issues worst first and names the data element by its type", () => {
        const view = toValidation(validation({ issues: ISSUES }), ELEMENTS);

        assert.equal(view?.key, "instance");
        assert.equal(view?.scope, "instance");
        assert.equal(view?.issues[0]?.severity, 1);
        assert.equal(view?.issues[0]?.severityLabel, "error");
        // The guid is resolved, so an issue says ET rather than fdeb5550-…
        assert.equal(view?.issues[1]?.dataElement, "ET");
    });

    it("keeps an unresolvable data element id as the id", () => {
        const view = toValidation(validation({ issues: [{ ...ISSUES[0]!, dataElementId: "unknown-guid" }] }), []);
        assert.equal(view?.issues[0]?.dataElement, "unknown-guid");
    });

    it("labels a data element validation by type, and keys it per element", () => {
        const view = toValidation(validation({ dataGuid: DATA_GUID }), ELEMENTS);
        assert.equal(view?.key, `data:${DATA_GUID}`);
        assert.equal(view?.scope, "data element");
        assert.equal(view?.label, "ET");
    });
});

describe("logFromRun", () => {
    it("folds the post, the read and the validation into one entry", () => {
        const entry = logFromRun(run(), {
            instance: instanceRead(),
            validation: validation({ issues: ISSUES, counts: { errors: 1, warnings: 1, other: 0 } })
        });

        assert.equal(entry.title, "Posted");
        // Two post steps, one read, one validate, renumbered across the lot.
        assert.deepEqual(
            entry.steps.map((s) => s.index),
            [1, 2, 3, 4]
        );
        assert.deepEqual(
            entry.rows.map((row) => row.label),
            ["Mode", "Party", "Instance", "Data elements", "Task", "Issues"]
        );
        assert.equal(entry.rows.find((row) => row.label === "Task")?.value, "Task_1");
        assert.equal(entry.validation?.issues.length, 2);
    });

    it("says only what it knows when the follow-ups did not answer", () => {
        const entry = logFromRun(run({ ok: false, failedAt: "Instance creation failed.", instanceGuid: null }), {
            instance: null,
            validation: null
        });

        assert.equal(entry.ok, false);
        assert.equal(entry.failedAt, "Instance creation failed.");
        assert.deepEqual(
            entry.rows.map((row) => row.label),
            ["Mode", "Party"]
        );
        assert.equal(entry.validation, undefined);
    });
});

describe("logFromDataElement", () => {
    const read = {
        ok: true,
        steps: [step("Get data element")],
        failedAt: null,
        dataGuid: DATA_GUID,
        contentType: "application/xml",
        encoding: "utf8" as const,
        content: "<ET/>"
    };

    it("reports the decoded byte count for base64 content", () => {
        // Eight base64 characters carry six bytes, and two fewer for the padding they end in.
        const rows = logFromDataElement({ ...read, encoding: "base64", content: "AAAAAA==", contentType: "image/png" }).rows;
        assert.equal(rows.find((row) => row.label === "Bytes")?.value, "4");
    });

    it("leaves the byte count out for text, and for a read that failed", () => {
        assert.equal(
            logFromDataElement(read).rows.some((row) => row.label === "Bytes"),
            false
        );
        assert.equal(
            logFromDataElement({ ...read, ok: false, encoding: "base64", content: null }).rows.some((row) => row.label === "Bytes"),
            false
        );
    });
});

describe("logFromCleanup", () => {
    const cleared = (guid: string, ok = true): DeleteInstanceResult => ({
        ok,
        steps: [step("Delete instance")],
        failedAt: ok ? null : "Altinn refused",
        instanceOwnerPartyId: "510001",
        instanceGuid: guid,
        hard: true
    });

    /*
     * One entry for the lot. Forty of these as forty runs would push everything else out of a log
     * that keeps the last twenty five, and what it would push out is the run you were deleting
     * after.
     */
    it("is one entry holding every delete as a step", () => {
        const entry = logFromCleanup([cleared("a"), cleared("b"), cleared("c")]);

        assert.equal(entry.ok, true);
        assert.equal(entry.title, "Cleared soft deleted instances");
        assert.equal(entry.steps.length, 3);
        assert.equal(entry.rows.find((row) => row.label === "Cleared")?.value, "3");
        // Nothing refused, so the row that would say so is left out rather than reading zero.
        assert.equal(
            entry.rows.find((row) => row.label === "Refused"),
            undefined
        );
    });

    /* Each delete counted its own steps from one, and a list of forty should read as forty. */
    it("renumbers the steps, since each delete counted its own from one", () => {
        const entry = logFromCleanup([cleared("a"), cleared("b"), cleared("c")]);
        assert.deepEqual(
            entry.steps.map((each) => each.index),
            [0, 1, 2]
        );
    });

    it("counts what refused apart, and carries the first reason", () => {
        const entry = logFromCleanup([cleared("a"), cleared("b", false), cleared("c", false)]);

        assert.equal(entry.ok, false);
        assert.equal(entry.failedAt, "Altinn refused");
        assert.equal(entry.rows.find((row) => row.label === "Cleared")?.value, "1");
        assert.equal(entry.rows.find((row) => row.label === "Refused")?.value, "2");
        assert.equal(entry.rows.find((row) => row.label === "Refused")?.tone, "bad");
    });

    it("names the party it cleared for", () => {
        assert.equal(logFromCleanup([cleared("a")]).rows.find((row) => row.label === "Party")?.value, "510001");
    });
});

describe("logFromDelete", () => {
    const deleted = { ok: true, steps: [step("Delete instance")], failedAt: null, instanceOwnerPartyId: "510001", instanceGuid: GUID };

    it("says which kind of delete it was, in the title and in a row", () => {
        assert.equal(logFromDelete({ ...deleted, hard: true }).title, "Deleted instance");
        assert.equal(logFromDelete({ ...deleted, hard: false }).title, "Marked instance deleted");
        assert.equal(logFromDelete({ ...deleted, hard: false }).rows.find((row) => row.label === "Delete")?.value, "soft");
    });
});

describe("logFromValidation", () => {
    it("titles itself by what was validated", () => {
        assert.equal(logFromValidation(validation(), ELEMENTS).title, "Validated instance");
        assert.equal(logFromValidation(validation({ dataGuid: DATA_GUID }), ELEMENTS).title, "Validated data element");
    });

    it("leaves out the issue row on a failed request, where none would read as clean", () => {
        const entry = logFromValidation(validation({ ok: false, failedAt: "Could not validate the instance." }), ELEMENTS);
        assert.deepEqual(entry.rows, []);
        assert.equal(entry.validation, undefined);
    });
});

describe("logFromRead", () => {
    it("folds the read and its validation into one entry", () => {
        const entry = logFromRead(instanceRead(), validation({ issues: ISSUES, counts: { errors: 1, warnings: 1, other: 0 } }));

        assert.equal(entry.title, "Read instance");
        // One read step and one validate step, renumbered across both.
        assert.deepEqual(
            entry.steps.map((step) => step.index),
            [1, 2]
        );
        assert.deepEqual(
            entry.rows.map((row) => row.label),
            ["Party", "Instance", "Data elements", "Task", "Issues"]
        );
        assert.equal(entry.validation?.issues.length, 2);
    });

    it("leaves the task row out for an instance with no process", () => {
        const rows = logFromRead(instanceRead({ process: null }), null).rows;
        assert.equal(
            rows.some((row) => row.label === "Task"),
            false
        );
    });

    it("says only what it knows when the read failed", () => {
        const entry = logFromRead(instanceRead({ ok: false, failedAt: "Could not read the instance." }), null);

        assert.equal(entry.ok, false);
        assert.deepEqual(
            entry.rows.map((row) => row.label),
            ["Party", "Instance"]
        );
        assert.equal(entry.validation, undefined);
    });
});

describe("logFromCompare", () => {
    const compared = {
        ok: true,
        steps: [step("Read the stored data element")],
        failedAt: null,
        dataGuid: DATA_GUID,
        storedContentType: "application/xml",
        stored: "<ettrinn/>"
    };

    it("counts the differences that mean something, and names the row ids apart", () => {
        // The panel hides row ids by default, so a bare count of twelve would disagree with it.
        const entry = logFromCompare({
            ...compared,
            diff: {
                same: false,
                differences: [
                    { path: "/ettrinn/part[1]/@altinnRowId", kind: "added" as const, left: null, right: "guid", type: "uuid" },
                    { path: "/ettrinn/part[2]/@altinnRowId", kind: "added" as const, left: null, right: "guid", type: "uuid" },
                    { path: "/ettrinn/festenr", kind: "missing" as const, left: "2", right: null, type: null }
                ]
            }
        });

        assert.equal(entry.rows.find((row) => row.label === "Differences")?.value, "1, plus 2 altinnRowId");
        assert.equal(entry.rows.find((row) => row.label === "Differences")?.tone, "warn");
    });

    it("reads as none for two documents that say the same thing", () => {
        const entry = logFromCompare({ ...compared, diff: { same: true, differences: [] } });
        const row = entry.rows.find((entry) => entry.label === "Differences");
        assert.equal(row?.value, "none");
        assert.equal(row?.tone, "ok");
    });

    it("reads as ok when only row ids differ, since nothing meaningful did", () => {
        const entry = logFromCompare({
            ...compared,
            diff: {
                same: false,
                differences: [{ path: "/ettrinn/part[1]/@altinnRowId", kind: "added" as const, left: null, right: "guid", type: "uuid" }]
            }
        });
        const row = entry.rows.find((entry) => entry.label === "Differences");
        assert.equal(row?.value, "0, plus 1 altinnRowId");
        assert.equal(row?.tone, "ok");
    });

    it("says nothing about differences when the comparison never happened", () => {
        const entry = logFromCompare({ ...compared, ok: false, failedAt: "Could not read the stored data element.", diff: null });
        assert.equal(
            entry.rows.some((row) => row.label === "Differences"),
            false
        );
    });
});

describe("logFromInstances", () => {
    function instance(guid: string, state: InstanceState) {
        return { id: `510001/${guid}`, instanceOwnerPartyId: "510001", instanceGuid: guid, lastChanged: null, lastChangedBy: null, state };
    }

    const listed: ListInstancesResult = {
        ok: true,
        steps: [step("List active instances")],
        failedAt: null,
        instanceOwnerPartyId: "510001",
        instances: [instance(GUID, "active"), instance("bbbb", "completed"), instance("cccc", "deleted")],
        completedListed: null,
        completedStatus: null
    };

    it("says nothing about storage when storage was not asked", () => {
        const entry = logFromInstances({ ...listed, instances: [instance(GUID, "active")] });
        assert.equal(entry.rows.find((row) => row.label === "Instances")?.value, "1");
        assert.equal(
            entry.rows.some((row) => row.label === "From storage"),
            false
        );
    });

    it("counts what the second read added", () => {
        const entry = logFromInstances({ ...listed, completedListed: true });
        assert.equal(entry.rows.find((row) => row.label === "Instances")?.value, "3");
        assert.equal(entry.rows.find((row) => row.label === "From storage")?.value, "2 completed or deleted");
    });

    it("says the completed ones are missing rather than letting the count imply none", () => {
        const entry = logFromInstances({ ...listed, instances: [instance(GUID, "active")], completedListed: false });
        const row = entry.rows.find((row) => row.label === "From storage");
        assert.equal(row?.value, "not listed");
        assert.equal(row?.tone, "warn");
    });

    it("counts nothing when the listing itself failed", () => {
        const entry = logFromInstances({ ...listed, ok: false, failedAt: "Could not list the instances for this party.", instances: [] });
        assert.deepEqual(entry.rows, [{ label: "Party", value: "510001" }]);
    });
});

describe("logFromAdvance", () => {
    const advanced = {
        ok: true,
        steps: [step("Advance process to next task")],
        failedAt: null,
        instanceOwnerPartyId: "510001",
        instanceGuid: GUID,
        process: { currentTask: null, taskType: null, started: null, ended: "2026-09-10T09:00:00Z", endEvent: "EndEvent_1" }
    };

    it("names the move by the task it was asked from, not the one it landed in", () => {
        // The result carries the task it landed in, which for a submission is no task at all.
        assert.equal(logFromAdvance(advanced, null, "data").title, "Signed and submitted");
        assert.equal(logFromAdvance(advanced, null, "signing").title, "Signed");
    });

    it("promises only the move when the task type was not known", () => {
        assert.equal(logFromAdvance(advanced, null, null).title, "Advanced the process");
    });

    it("reports where the instance ended up", () => {
        const entry = logFromAdvance(advanced, null, "data");
        assert.equal(entry.rows.find((row) => row.label === "Task")?.value, "ended · EndEvent_1");
    });
});

describe("logFromPdf", () => {
    const rendered = { ok: true, steps: [], failedAt: null, contentType: "application/pdf", content: "", size: 8 };

    it("names what was rendered and in which language, when told", () => {
        const entry = logFromPdf(rendered, 8, { label: "Main form", language: "nn" });

        assert.deepEqual(
            entry.rows.map((row) => `${row.label}: ${row.value}`),
            ["Of: Main form", "Language: nn", "Content type: application/pdf", "Bytes: 8"]
        );
    });
});

describe("logFromPdfTargets", () => {
    it("lists the tasks, and says which subform each renders where the app said", () => {
        const entry = logFromPdfTargets({
            ok: true,
            steps: [],
            failedAt: null,
            pdfTasks: ["PdfForm"],
            subformPdfTasks: [
                { taskId: "PdfSubform", dataType: "Plan" },
                { taskId: "PdfOther", dataType: null }
            ]
        });

        assert.equal(entry.title, "Read pdf tasks");
        assert.deepEqual(
            entry.rows.map((row) => row.value),
            ["PdfForm", "PdfSubform (Plan), PdfOther (subform not named)"]
        );
    });

    it("says none rather than nothing, and nothing at all when the read failed", () => {
        const empty = logFromPdfTargets({ ok: true, steps: [], failedAt: null, pdfTasks: [], subformPdfTasks: [] });
        assert.deepEqual(
            empty.rows.map((row) => row.value),
            ["none", "none"]
        );

        const failed = logFromPdfTargets({ ok: false, steps: [], failedAt: "Could not read the process tasks.", pdfTasks: [], subformPdfTasks: [] });
        assert.deepEqual(failed.rows, []);
    });
});
