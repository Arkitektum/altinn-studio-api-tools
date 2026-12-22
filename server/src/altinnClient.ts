import { config } from "./config.js";

export interface AltinnRequest {
    url: string;
    method?: string;
    token?: string;
    /**
     * Pre-serialized body. Strings are sent verbatim so XML/JSON round-trips byte-for-byte;
     * a Buffer carries an already-assembled multipart body.
     */
    body?: string | Uint8Array;
    contentType?: string;
    headers?: Record<string, string>;
    accept?: string;
    /**
     * Read the response as bytes and expose them on `bytes`. Needed for stored attachments,
     * where decoding as UTF-8 text would corrupt the file.
     */
    binaryResponse?: boolean;
}

export interface AltinnResponse {
    ok: boolean;
    status: number;
    statusText: string;
    /** Parsed JSON when the response is JSON, otherwise the raw text (truncated). */
    body: unknown;
    contentType: string | null;
    /** Raw bytes, only when the request asked for them. */
    bytes?: Buffer;
    /** The headers this request went out with, so a log entry can be replayed. Never the token. */
    requestHeaders: Record<string, string>;
}

const MAX_LOGGED_BODY = 200_000;

/**
 * What goes in the log in place of the bearer token. The token itself never leaves the server,
 * and the placeholder reads as a shell variable so a copied curl command is a fill-in away from
 * working.
 */
const TOKEN_PLACEHOLDER = "Bearer $TOKEN";

/**
 * An error message with the token taken out. Node's own error for a header value it cannot send quotes the whole value,
 * so a token pasted with a line break inside it would otherwise come back in full in the failure, and from there in the
 * run log. The token is replaced as it is and as JSON would escape it, since either way it is the token.
 */
function withoutToken(message: string, token: string | undefined): string {
    if (!token) return message;
    return [token, JSON.stringify(token).slice(1, -1)].reduce((text, form) => text.replaceAll(form, "$TOKEN"), message);
}

/** The headers as sent, with the token replaced. */
function reportable(headers: Headers): Record<string, string> {
    const reported: Record<string, string> = {};
    headers.forEach((value, key) => {
        reported[key] = key === "authorization" ? TOKEN_PLACEHOLDER : value;
    });
    return reported;
}

/**
 * What stands in for a response that never came, or that broke off while it was being read.
 *
 * `answered` is the response in the second case. What the app answered with is said, because the
 * request may well have done its work: a post answered 201 has stored something even though what it
 * stored was never read. The status is the failure's own, since the call as a whole did not succeed.
 */
function noResponse(request: AltinnRequest, requestHeaders: Record<string, string>, error: unknown, answered?: Response): AltinnResponse {
    const reason = withoutToken(error instanceof Error ? error.message : String(error), request.token);
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    const subject = answered
        ? `Request to ${request.url} was answered ${[answered.status, answered.statusText].join(" ").trim()}, but reading the answer`
        : `Request to ${request.url}`;
    return {
        ok: false,
        status: timedOut ? 504 : 502,
        statusText: timedOut ? "Gateway Timeout" : "Bad Gateway",
        body: { error: timedOut ? `${subject} timed out after ${config.requestTimeoutMs} ms.` : `${subject} failed: ${reason}` },
        contentType: null,
        requestHeaders
    };
}

/**
 * Thin fetch wrapper for Altinn endpoints: attaches the bearer token, applies a timeout
 * and always returns a response object instead of throwing, on a non-2xx, on no answer and on
 * one that breaks off halfway, so callers can put the failing status into a step log and keep
 * what the steps before it had found out.
 */
export async function altinnFetch(request: AltinnRequest): Promise<AltinnResponse> {
    let requestHeaders: Record<string, string> = {};
    let response: Response;
    try {
        // Built inside the try because a header value Node cannot send throws here, and that has to come back as a
        // failed request like any other rather than escape as an exception.
        const headers = new Headers(request.headers ?? {});
        headers.set("accept", request.accept ?? "application/json");
        if (request.token) headers.set("authorization", `Bearer ${request.token}`);
        if (request.contentType && request.body !== undefined) {
            headers.set("content-type", request.contentType);
        }
        requestHeaders = reportable(headers);

        response = await fetch(request.url, {
            method: request.method ?? "GET",
            headers,
            body: request.body,
            signal: AbortSignal.timeout(config.requestTimeoutMs)
        });
    } catch (error) {
        return noResponse(request, requestHeaders, error);
    }

    // The body arrives after the status and headers, so the connection can still break here.
    let content: Buffer;
    try {
        content = Buffer.from(await response.arrayBuffer());
    } catch (error) {
        return noResponse(request, requestHeaders, error, response);
    }

    const contentType = response.headers.get("content-type");

    if (request.binaryResponse) {
        const bytes = content;
        // Text formats stay readable in the log, and JSON is still parsed so error payloads read
        // the same as on any other request. Anything else gets a summary, because a wall of
        // mojibake would be worse than useless.
        let body: unknown;
        if (contentType?.includes("json")) {
            const text = bytes.toString("utf8");
            try {
                body = JSON.parse(text);
            } catch {
                body = text;
            }
        } else if (isTextual(contentType)) {
            body = bytes.toString("utf8");
        } else {
            body = { bytes: bytes.length, contentType };
        }
        return {
            ok: response.ok,
            status: response.status,
            statusText: response.statusText,
            body,
            contentType,
            bytes,
            requestHeaders
        };
    }

    const text = new TextDecoder().decode(content);
    let body: unknown = text.length > MAX_LOGGED_BODY ? `${text.slice(0, MAX_LOGGED_BODY)}…[truncated]` : text;
    if (contentType?.includes("json") && text.trim()) {
        try {
            body = JSON.parse(text);
        } catch {
            /* keep the raw text, since a malformed body is itself useful in the log */
        }
    }
    if (body === "") body = null;

    return {
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        body,
        contentType,
        requestHeaders
    };
}

/**
 * Content types that are safe to hand around as UTF-8 text.
 *
 * Matched on the subtype rather than by substring, because a substring test for "xml" also
 * matches `application/vnd.openxmlformats-officedocument...`, which is a zip. Decoding one of
 * those as text corrupts the file.
 */
export function isTextual(contentType: string | null): boolean {
    if (!contentType) return false;
    const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
    if (type.startsWith("text/")) return true;
    if (type === "application/json" || type === "application/xml") return true;
    return type.endsWith("+json") || type.endsWith("+xml");
}

/** Pull a human-readable message out of an Altinn/ASP.NET error payload. */
export function describeFailure(response: AltinnResponse): string {
    const body = response.body;
    if (typeof body === "string" && body.trim()) return body.slice(0, 500);
    if (body && typeof body === "object") {
        const record = body as Record<string, unknown>;
        for (const key of ["detail", "title", "error", "message"]) {
            const value = record[key];
            if (typeof value === "string" && value.trim()) return value;
        }
        return JSON.stringify(body).slice(0, 500);
    }
    return `${response.status} ${response.statusText}`;
}
