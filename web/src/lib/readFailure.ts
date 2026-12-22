import type { RunStep } from "../types";

/** Why a read gave nothing back, as the panel showing it says it. */
export interface ReadFailure {
    /** The app's status for the read, or null when it never answered. */
    status: number | null;
    /** What the app said about it, or what went wrong with asking. */
    message: string;
}

/**
 * What went wrong with a read, or null when it worked or has not answered yet.
 *
 * A read can fail in two ways. The app can refuse it, which is an answer with `ok: false` and the
 * app's words on the step that failed, or the tool's own server can fail to answer, which is an
 * error. A panel has the same thing to say about both: there is nothing to show, and why.
 */
export function readFailure(
    result: { ok: boolean; steps: Pick<RunStep, "ok" | "status" | "error">[]; failedAt: string | null } | null,
    error: unknown
): ReadFailure | null {
    if (error) return { status: null, message: error instanceof Error ? error.message : String(error) };
    if (!result || result.ok) return null;
    const step = result.steps.find((each) => !each.ok);
    return { status: step?.status ?? null, message: step?.error ?? result.failedAt ?? "The read failed." };
}
