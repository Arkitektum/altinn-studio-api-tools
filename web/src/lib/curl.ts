import type { RunStep } from "../types";

/** Wraps a value for bash. Single quotes take everything literally except a single quote itself. */
function quote(value: string): string {
    return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * The authorization value the server logs in place of the bearer token. It is the one header bash is meant to expand, so
 * it goes in double quotes: in single quotes `$TOKEN` would be sent as the literal text.
 */
const TOKEN_HEADER_VALUE = "Bearer $TOKEN";

/**
 * Turns a logged step into a curl command, for handing a surprising request to someone else.
 *
 * The authorization header carries the `$TOKEN` placeholder the server logged rather than a real
 * token, so the command is a `TOKEN=…` away from running. A step whose body was not logged as it was
 * sent, such as a long text cut short, base64 content or an assembled multipart body, says so in a
 * comment instead of pretending what was logged is the payload.
 */
export function toCurl(step: RunStep): string {
    // A step that made no request has nothing to replay.
    if (step.url === "-") return "";

    const lines = [`curl -i -X ${step.method} ${quote(step.url)}`];
    for (const [name, value] of Object.entries(step.requestHeaders ?? {})) {
        lines.push(
            name === "authorization" && value === TOKEN_HEADER_VALUE ? '  -H "authorization: Bearer $TOKEN"' : `  -H ${quote(`${name}: ${value}`)}`
        );
    }
    if (step.requestPreview !== undefined) {
        lines.push(step.requestVerbatim ? `  --data-binary ${quote(step.requestPreview)}` : "  --data-binary @body");
    }

    const command = lines.join(" \\\n");
    return step.requestPreview !== undefined && !step.requestVerbatim
        ? `# The log does not hold the body as it was sent. Put the real payload in ./body first.\n${command}`
        : command;
}
