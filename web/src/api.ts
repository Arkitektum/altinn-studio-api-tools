import type {
    AdvanceProcessResult,
    AppMetadataResponse,
    AppParty,
    CatalogueApp,
    CompareResult,
    DeleteInstanceResult,
    ExampleContent,
    ExampleKind,
    ExamplesResponse,
    ListInstancesResult,
    LocaltestStatus,
    LocaltestUsers,
    PdfPreviewResult,
    PdfTargetsResult,
    PublicToken,
    ReadDataElementResult,
    ReadInstanceResult,
    RunResult,
    ServerConfig,
    SweepState,
    ValidateResult,
    ValidationReportRequest,
    ValidationReportResult
} from "./types";

export class ApiError extends Error {
    readonly status: number;
    readonly issues: { path: string; message: string }[];

    constructor(status: number, message: string, issues: { path: string; message: string }[] = []) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.issues = issues;
    }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
        response = await fetch(`/api${path}`, {
            ...init,
            headers: {
                ...(init?.body ? { "content-type": "application/json" } : {}),
                ...init?.headers
            }
        });
    } catch (error) {
        throw new ApiError(
            0,
            `Cannot reach the local API. Is the server running on port 4000? (${error instanceof Error ? error.message : String(error)})`
        );
    }

    if (response.status === 204) return undefined as T;

    const text = await response.text();
    let payload: unknown = null;
    if (text) {
        try {
            payload = JSON.parse(text);
        } catch {
            payload = text;
        }
    }

    if (!response.ok) {
        const record = (payload ?? {}) as Record<string, unknown>;
        const message =
            typeof record["error"] === "string"
                ? record["error"]
                : typeof payload === "string" && payload
                  ? payload
                  : `${response.status} ${response.statusText}`;
        const issues = Array.isArray(record["issues"]) ? (record["issues"] as { path: string; message: string }[]) : [];
        throw new ApiError(response.status, message, issues);
    }

    return payload as T;
}

const jsonBody = (value: unknown): RequestInit => ({
    method: "POST",
    body: JSON.stringify(value)
});

export const api = {
    getConfig: () => request<ServerConfig>("/config"),
    getLocaltestStatus: () => request<LocaltestStatus>("/localtest/status"),
    getLocaltestUsers: () => request<LocaltestUsers>("/localtest/users"),

    getCatalogue: () => request<CatalogueApp[]>("/catalogue"),
    // The org and app are part of both, because the main form examples come from the testmotor and it is
    // keyed by app id, {org}/{app}: fa-v3 and fa-v5 are both filed under the data type FA and differ, and
    // dibk/et-v4 and hb/et-v4 are different apps.
    getExamples: (org: string, app: string) => request<ExamplesResponse>(`/examples?${new URLSearchParams({ org, app })}`),
    getExampleFile: (params: { kind: ExampleKind; group: string; name: string; org: string; app: string }) =>
        request<ExampleContent>(`/examples/file?${new URLSearchParams(params)}`),

    // The sweep is a job rather than a request: a hundred posts and a hundred deletes, so it is
    // started and then asked about. See server/src/sweepJob.ts.
    startSweep: (input: { tokenId: string; instanceOwnerPartyId: string; targets?: { org: string; app: string }[]; keep?: boolean }) =>
        request<SweepState>("/sweep", jsonBody(input)),
    getSweep: () => request<SweepState>("/sweep"),
    cancelSweep: () => request<SweepState>("/sweep", { method: "DELETE" }),

    listTokens: () => request<PublicToken[]>("/tokens"),
    createTestUserToken: (input: { userId: string; label?: string }) => request<PublicToken>("/tokens/test-user", jsonBody(input)),
    deleteToken: (id: string) => request<void>(`/tokens/${id}`, { method: "DELETE" }),

    getAppMetadata: (params: { tokenId: string; org: string; app: string }) =>
        request<AppMetadataResponse>(`/app/metadata?${new URLSearchParams(params)}`),
    getAppParties: (params: { tokenId: string; org: string; app: string }) => request<AppParty[]>(`/app/parties?${new URLSearchParams(params)}`),

    postRun: (input: Record<string, unknown>) => request<RunResult>("/runs", jsonBody(input)),

    listInstances: (params: {
        tokenId: string;
        org: string;
        app: string;
        instanceOwnerPartyId: string;
        /** Ask storage for the finished ones too, which the app's active list leaves out. */
        includeCompleted: "true" | "false";
    }) => request<ListInstancesResult>(`/instances/active?${new URLSearchParams(params)}`),

    getInstance: (params: { tokenId: string; org: string; app: string; instanceOwnerPartyId: string; instanceGuid: string }) =>
        request<ReadInstanceResult>(`/instances?${new URLSearchParams(params)}`),

    getDataElement: (params: { tokenId: string; org: string; app: string; instanceOwnerPartyId: string; instanceGuid: string; dataGuid: string }) =>
        request<ReadDataElementResult>(`/instances/data-element?${new URLSearchParams(params)}`),

    validateInstance: (params: { tokenId: string; org: string; app: string; instanceOwnerPartyId: string; instanceGuid: string }) =>
        request<ValidateResult>(`/instances/validate?${new URLSearchParams(params)}`),

    validateDataElement: (params: {
        tokenId: string;
        org: string;
        app: string;
        instanceOwnerPartyId: string;
        instanceGuid: string;
        dataGuid: string;
    }) => request<ValidateResult>(`/instances/data-element/validate?${new URLSearchParams(params)}`),
    /** The task, element and language only when given, so a plain preview is the request it always was. */
    previewPdf: ({
        taskId,
        dataElementId,
        language,
        ...params
    }: {
        tokenId: string;
        org: string;
        app: string;
        instanceOwnerPartyId: string;
        instanceGuid: string;
        taskId?: string | null;
        dataElementId?: string | null;
        language?: string;
    }) => {
        const query = new URLSearchParams(params);
        if (taskId) query.set("taskId", taskId);
        if (dataElementId) query.set("dataElementId", dataElementId);
        if (language) query.set("language", language);
        return request<PdfPreviewResult>(`/instances/pdf-preview?${query}`);
    },

    getPdfTargets: (params: { tokenId: string; org: string; app: string; instanceOwnerPartyId: string; instanceGuid: string }) =>
        request<PdfTargetsResult>(`/instances/pdf-targets?${new URLSearchParams(params)}`),

    /** No tokenId: the validation service is not Altinn, and no token is sent to it. The language goes to it as `spraak`. */
    validationReport: (input: ValidationReportRequest, language?: string) =>
        request<ValidationReportResult>("/validation-report", jsonBody(language ? { ...input, language } : input)),

    compareStored: (input: {
        tokenId: string;
        org: string;
        app: string;
        instanceOwnerPartyId: string;
        instanceGuid: string;
        dataGuid: string;
        dataType: string;
        left: string;
    }) => request<CompareResult>("/instances/data-element/compare", jsonBody(input)),

    advanceProcess: (params: {
        tokenId: string;
        org: string;
        app: string;
        instanceOwnerPartyId: string;
        instanceGuid: string;
        /** Task the instance sits in, which decides the action the request names. */
        taskType?: string | null;
        /** Sent to the app as `lang`, for the pdf the task may end in. */
        language?: string;
    }) => request<AdvanceProcessResult>("/instances/process/next", { method: "PUT", body: JSON.stringify(params) }),

    deleteInstance: (params: {
        tokenId: string;
        org: string;
        app: string;
        instanceOwnerPartyId: string;
        instanceGuid: string;
        hard: "true" | "false";
    }) => request<DeleteInstanceResult>(`/instances?${new URLSearchParams(params)}`, { method: "DELETE" })
};
