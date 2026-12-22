import { ApiError } from "../api";
import type { ReadFailure } from "../lib/readFailure";

export function ErrorNotice({ error }: { error: unknown }) {
    if (!error) return null;
    const message = error instanceof Error ? error.message : String(error);
    const issues = error instanceof ApiError ? error.issues : [];

    return (
        <div className="notice notice--bad" role="alert">
            <div>
                {message}
                {issues.length > 0 && (
                    <ul>
                        {issues.map((issue) => (
                            <li key={`${issue.path}:${issue.message}`}>
                                <strong>{issue.path || "request"}</strong>: {issue.message}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}

/** A read that gave nothing back, in place of what it would have shown. The panel's Refresh is what asks again. */
export function ReadFailureNotice({ what, failure }: { what: string; failure: ReadFailure }) {
    return (
        <div className="notice notice--bad above-m" role="alert">
            <div>
                Could not read {what}
                {failure.status === null ? "" : ` (${failure.status})`}.<div className="notice__detail">{failure.message}</div>
                <span className="notice__why above-s">Refresh asks again.</span>
            </div>
        </div>
    );
}
