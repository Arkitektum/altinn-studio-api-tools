import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { appUiUrl } from "./urls.js";
import { createTestUserToken, fetchTokenIdentity, listTestUsers } from "./localtestClient.js";
import { deleteToken, listTokens, requireToken, storeToken, toPublicToken } from "./tokenStore.js";
import { fetchApplicationMetadata, fetchInstantiableParties } from "./appService.js";
import { postDataToApp } from "./runService.js";
import { compareStored } from "./compareService.js";
import { fetchValidationReport } from "./validationService.js";
import {
    advanceProcess,
    deleteInstance,
    listInstances,
    previewPdf,
    readDataElement,
    readPdfTargets,
    readInstance,
    validateDataElement,
    validateInstance
} from "./readService.js";
import { appCatalogue } from "./appCatalogue.js";
import { listExamples, readExample } from "./examples.js";
import { cancelSweep, startSweep, sweepState } from "./sweepJob.js";

/** Wrap an async handler so rejected promises reach the error middleware. */
const asyncHandler =
    (handler: (req: Request, res: Response) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction): void => {
        handler(req, res).catch(next);
    };

/*
 * The parts of a request that end up in an Altinn URL's path. Each is checked for the shape Altinn gives it rather than
 * only for being present, since none of them is encoded on the way: a "../" in an org would walk the request, bearer
 * token and all, to another path on the app host, and "dibk/et-v4" pasted into the org field would quietly address
 * something else.
 */
const orgField = z
    .string()
    .trim()
    .min(1, "org is required")
    .regex(/^[a-z0-9][a-z0-9-]*$/i, "org may only hold letters, digits and hyphens");
const appField = z
    .string()
    .trim()
    .min(1, "app is required")
    .regex(/^[a-z0-9][a-z0-9-]*$/i, "app may only hold letters, digits and hyphens");
const partyIdField = z.string().trim().min(1, "instanceOwnerPartyId is required").regex(/^\d+$/, "instanceOwnerPartyId must be a number");
const guid = (name: string) =>
    z
        .string()
        .trim()
        .min(1, `${name} is required`)
        .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, `${name} must be a guid`);

const testUserTokenSchema = z.object({
    userId: z.string().trim().min(1, "userId is required"),
    label: z.string().trim().optional()
});

const rawTokenSchema = z.object({
    token: z.string().trim().min(10, "token looks too short to be a JWT"),
    label: z.string().trim().optional()
});

const appQuerySchema = z.object({
    tokenId: z.string().min(1),
    org: orgField,
    app: appField
});

const dataElementSchema = z.object({
    dataType: z.string().trim().min(1, "dataType is required"),
    content: z.string(),
    encoding: z.enum(["utf8", "base64"]).optional(),
    contentType: z.string().trim().optional(),
    filename: z.string().trim().optional()
});

const runSchema = z
    .object({
        tokenId: z.string().min(1, "tokenId is required"),
        org: orgField,
        app: appField,
        instanceOwnerPartyId: partyIdField,
        dataElements: z.array(dataElementSchema).min(1, "at least one data element is required"),
        mode: z.enum(["sequential", "multipart", "existing"]).optional(),
        instanceGuid: guid("instanceGuid").optional(),
        instanceTemplate: z.record(z.string(), z.unknown()).optional(),
        validate: z.boolean().optional(),
        advanceProcess: z.boolean().optional(),
        // Sent with process/next as `lang`, the same as on /instances/process/next.
        language: z.enum(["nb", "nn", "en"]).optional()
    })
    .refine((value) => value.mode !== "existing" || Boolean(value.instanceGuid), {
        message: 'instanceGuid is required when mode is "existing"',
        path: ["instanceGuid"]
    });

const partyLookupSchema = appQuerySchema.extend({
    instanceOwnerPartyId: partyIdField
});

const instanceLookupSchema = partyLookupSchema.extend({
    instanceGuid: guid("instanceGuid")
});

export const router = Router();

router.get("/health", (_req, res) => {
    res.json({ status: "ok", uptimeSeconds: Math.round(process.uptime()) });
});

router.get("/config", (_req, res) => {
    res.json({
        appHost: config.appHost,
        localtestUrl: config.localtestUrl,
        validationUrl: config.validationUrl,
        testmotorUrl: config.testmotorUrl,
        exampleDataDir: config.exampleDataDir
    });
});

/** Is LocalTest actually up? Drives the status dot in the header. */
router.get(
    "/localtest/status",
    asyncHandler(async (_req, res) => {
        try {
            const response = await fetch(`${config.localtestUrl}/`, {
                signal: AbortSignal.timeout(3_000)
            });
            res.json({ reachable: response.ok, status: response.status, url: config.localtestUrl });
        } catch (error) {
            res.json({
                reachable: false,
                status: null,
                url: config.localtestUrl,
                error: error instanceof Error ? error.message : String(error)
            });
        }
    })
);

/** The test users LocalTest knows about, so the picker is not a hardcoded pair. */
router.get(
    "/localtest/users",
    asyncHandler(async (_req, res) => {
        res.json(await listTestUsers());
    })
);

// ---------------------------------------------------------------- catalogue & examples

router.get("/catalogue", (_req, res) => {
    res.json(appCatalogue);
});

/**
 * What is on offer for one app. The app matters because the main form and subform examples come
 * from the testmotor, which is keyed by app id (`{org}/{app}`) rather than by data type. Without
 * both an org and an app, only the examples still on disk are listed.
 */
const examplesSchema = z.object({ org: z.string().trim().default(""), app: z.string().trim().default("") });

router.get(
    "/examples",
    asyncHandler(async (req, res) => {
        const query = examplesSchema.parse(req.query);
        res.json(await listExamples(query.org, query.app));
    })
);

const exampleFileSchema = z.object({
    kind: z.enum(["form", "subform", "attachment"]),
    // Data type for forms and subforms. Attachments are flat, so it may be empty.
    group: z.string().trim().default(""),
    name: z.string().trim().min(1),
    // Which app's main form example, for the same reason as above.
    org: z.string().trim().default(""),
    app: z.string().trim().default("")
});

router.get(
    "/examples/file",
    asyncHandler(async (req, res) => {
        const query = exampleFileSchema.parse(req.query);
        res.json(await readExample(query.kind, query.group, query.name, query.org, query.app));
    })
);

// ---------------------------------------------------------------- tokens

router.post(
    "/tokens/test-user",
    asyncHandler(async (req, res) => {
        const input = testUserTokenSchema.parse(req.body);
        const token = await createTestUserToken(input.userId, input.label);
        res.status(201).json(toPublicToken(token));
    })
);

router.post(
    "/tokens/raw",
    asyncHandler(async (req, res) => {
        const input = rawTokenSchema.parse(req.body);
        // A pasted token gets the same lookup, since a pasted LocalTest token is the common case
        // and it is the only way to learn who it acts as. The bearer goes to the configured
        // LocalTest, which is where every other request in this tool sends it too.
        const identity = await fetchTokenIdentity(input.token);
        const token = storeToken({
            kind: "raw",
            // Already trimmed: rawTokenSchema declares the label as z.string().trim().
            label: input.label || identity.name || "Pasted token",
            token: input.token,
            ssn: identity.ssn
        });
        res.status(201).json(toPublicToken(token));
    })
);

router.get("/tokens", (_req, res) => {
    res.json(listTokens());
});

router.delete("/tokens/:id", (req, res) => {
    const removed = deleteToken(req.params.id);
    res.status(removed ? 204 : 404).end();
});

// ---------------------------------------------------------------- app introspection

router.get(
    "/app/metadata",
    asyncHandler(async (req, res) => {
        const query = appQuerySchema.parse(req.query);
        const token = requireToken(query.tokenId);
        const metadata = await fetchApplicationMetadata(token.token, query.org, query.app);
        res.json({ appUrl: appUiUrl(query.org, query.app), metadata });
    })
);

router.get(
    "/app/parties",
    asyncHandler(async (req, res) => {
        const query = appQuerySchema.parse(req.query);
        const token = requireToken(query.tokenId);
        res.json(await fetchInstantiableParties(token.token, query.org, query.app));
    })
);

// ---------------------------------------------------------------- posting data

router.post(
    "/runs",
    asyncHandler(async (req, res) => {
        const input = runSchema.parse(req.body);
        const token = requireToken(input.tokenId);
        const { tokenId: _ignored, ...runRequest } = input;
        const result = await postDataToApp(token.token, runRequest);
        // A failed run still returns 200 with ok:false, so the UI can render the whole step log
        // instead of collapsing it into a single error.
        res.status(200).json(result);
    })
);

// ---------------------------------------------------------------- reading data

/** Which instances does this party have, so a guid never has to be pasted by hand. */
const listInstancesSchema = partyLookupSchema.extend({
    // A second read, of LocalTest's storage api, for the instances the app's active list leaves
    // out. Opt in rather than always, since it is a request that often has nothing to add.
    includeCompleted: z
        .enum(["true", "false"])
        .optional()
        .transform((value) => value === "true")
});

router.get(
    "/instances/active",
    asyncHandler(async (req, res) => {
        const query = listInstancesSchema.parse(req.query);
        const token = requireToken(query.tokenId);
        res.json(await listInstances(token.token, query));
    })
);

router.get(
    "/instances",
    asyncHandler(async (req, res) => {
        const query = instanceLookupSchema.parse(req.query);
        const token = requireToken(query.tokenId);
        // 200 with ok:false on an Altinn error, matching /api/runs, so the caller keeps the log.
        res.json(await readInstance(token.token, query));
    })
);

/** Destructive, so the intent is spelled out rather than defaulted to the stronger reading. */
const deleteInstanceSchema = instanceLookupSchema.extend({
    hard: z
        .enum(["true", "false"])
        .optional()
        .transform((value) => value === "true")
});

router.delete(
    "/instances",
    asyncHandler(async (req, res) => {
        const query = deleteInstanceSchema.parse(req.query);
        const token = requireToken(query.tokenId);
        res.json(await deleteInstance(token.token, query));
    })
);

const readDataElementSchema = instanceLookupSchema.extend({
    dataGuid: guid("dataGuid")
});

router.get(
    "/instances/data-element",
    asyncHandler(async (req, res) => {
        const query = readDataElementSchema.parse(req.query);
        const token = requireToken(query.tokenId);
        res.json(await readDataElement(token.token, query));
    })
);

router.get(
    "/instances/validate",
    asyncHandler(async (req, res) => {
        const query = instanceLookupSchema.parse(req.query);
        const token = requireToken(query.tokenId);
        res.json(await validateInstance(token.token, query));
    })
);

router.get(
    "/instances/data-element/validate",
    asyncHandler(async (req, res) => {
        const query = readDataElementSchema.parse(req.query);
        const token = requireToken(query.tokenId);
        res.json(await validateDataElement(token.token, query));
    })
);

/**
 * The stored xml against the xml as written. A POST because the left-hand side is a whole
 * document, which has no business in a query string.
 */
const compareSchema = instanceLookupSchema.extend({
    dataGuid: guid("dataGuid"),
    // Optional: without it the differences come back with no field types, which is a loss and
    // not a failure.
    dataType: z.string().trim().optional(),
    left: z.string().min(1, "the xml to compare against is required")
});

router.post(
    "/instances/data-element/compare",
    asyncHandler(async (req, res) => {
        const input = compareSchema.parse(req.body);
        const token = requireToken(input.tokenId);
        res.json(await compareStored(token.token, input));
    })
);

/**
 * What the DIBK validation service says about a payload. No token: it is not Altinn, and nothing
 * here hands it one.
 */
const validationReportSchema = z.object({
    authenticatedSubmitter: z.string().trim().default(""),
    /**
     * The main form's data type, used only to label its findings. The submission is split into one
     * request per form and the answers are merged, so a message has to say which form it came from
     * or a subform's error reads as the main form's. The service works out what it was given from
     * the form itself, so nothing depends on this being right.
     */
    mainFormName: z.string().trim().default("the form"),
    formData: z.string().min(1, "formData is required"),
    subForms: z.array(z.object({ formName: z.string().trim().min(1), subFormData: z.string() })).default([]),
    attachments: z
        .array(z.object({ attachmentTypeName: z.string().trim().min(1), filename: z.string(), fileSize: z.number().int().nonnegative() }))
        .default([]),
    /** Sent to the service as `spraak`. Not part of the submission, so it is taken off before the split. */
    language: z.enum(["nb", "nn", "en"]).optional()
});

router.post(
    "/validation-report",
    asyncHandler(async (req, res) => {
        const { mainFormName, language, ...submission } = validationReportSchema.parse(req.body);
        // 200 with ok:false when the service refuses, matching every other call that got an answer.
        res.json(await fetchValidationReport(submission, mainFormName, language));
    })
);

/**
 * A task id goes into the app's query string rather than its path, so it cannot move the request,
 * but it is still held to the shape BPMN element ids take so a typo is refused here with a reason.
 */
const pdfPreviewSchema = instanceLookupSchema.extend({
    taskId: z
        .string()
        .trim()
        .regex(/^[A-Za-z_][\w.-]*$/, "taskId must be a process task id")
        .optional(),
    dataElementId: guid("dataElementId").optional(),
    language: z.enum(["nb", "nn", "en"]).optional()
});

router.get(
    "/instances/pdf-preview",
    asyncHandler(async (req, res) => {
        const query = pdfPreviewSchema.parse(req.query);
        const token = requireToken(query.tokenId);
        res.json(await previewPdf(token.token, query));
    })
);

router.get(
    "/instances/pdf-targets",
    asyncHandler(async (req, res) => {
        const query = instanceLookupSchema.parse(req.query);
        const token = requireToken(query.tokenId);
        res.json(await readPdfTargets(token.token, query));
    })
);

const advanceSchema = instanceLookupSchema.extend({
    // The task the instance sits in, which decides the action the request is authorised against.
    // Optional, and an absent one sends no action, leaving the choice to Altinn.
    taskType: z.string().trim().nullish(),
    // Sent to the app as `lang`, in place of the profile's language.
    language: z.enum(["nb", "nn", "en"]).optional()
});

router.put(
    "/instances/process/next",
    asyncHandler(async (req, res) => {
        const input = advanceSchema.parse(req.body);
        const token = requireToken(input.tokenId);
        // 200 with ok:false on an Altinn error, matching the read endpoints. A refusal here is
        // usually the app's validation talking, which belongs in the log rather than in an error.
        res.json(await advanceProcess(token.token, input));
    })
);

// ---------------------------------------------------------------- the sweep

/**
 * Posting every example and reporting what each app's model did to it. A job rather than a request:
 * it is a hundred posts and a hundred deletes, so it is started, then asked about. See sweepJob.ts.
 */
const sweepSchema = z.object({
    tokenId: z.string().trim().min(1),
    /** Where the instances are posted. The token's own party is the one it is certainly allowed. */
    instanceOwnerPartyId: partyIdField,
    /** Empty walks the whole catalogue, which is the usual way to run it. */
    targets: z.array(z.object({ org: orgField, app: appField })).default([]),
    keep: z.boolean().default(false)
});

router.post("/sweep", (req, res) => {
    const input = sweepSchema.parse(req.body);
    const token = requireToken(input.tokenId);
    res.status(202).json(startSweep({ token: token.token, party: input.instanceOwnerPartyId, targets: input.targets, keep: input.keep }));
});

router.get("/sweep", (_req, res) => {
    res.json(sweepState());
});

router.delete("/sweep", (_req, res) => {
    res.json(cancelSweep());
});
