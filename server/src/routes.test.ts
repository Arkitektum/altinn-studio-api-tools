import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { request as httpRequest, type Server } from "node:http";
import { after, afterEach, before, describe, it } from "node:test";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { appCatalogue } from "./appCatalogue.js";

/**
 * The HTTP surface: what each route insists on, and what a failure turns into on the way out.
 *
 * Only the routing layer is under test here. What the services do once their input is accepted has tests of its own,
 * so everything below is either a route that needs no upstream at all, or a request that is turned away before one is
 * reached. That is also why so few of these stub `fetch`: a request that fails validation never gets that far.
 */

let server: Server;
let base: string;

before(async () => {
    server = createApp().listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
    server.close();
});

const originalFetch = globalThis.fetch;

afterEach(() => {
    globalThis.fetch = originalFetch;
});

/**
 * A token shaped like the ones LocalTest mints: three dot-separated segments, claims in the middle one. Nothing
 * verifies the signature (see jwt.ts), so "sig" is as good a signature as any.
 */
function jwt(claims: Record<string, unknown>): string {
    const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${segment({ alg: "none", typ: "JWT" })}.${segment(claims)}.sig`;
}

const inAnHour = Math.floor(Date.now() / 1000) + 3600;
const anHourAgo = Math.floor(Date.now() / 1000) - 3600;

/** Answers the profile lookup a stored token triggers, so no test depends on LocalTest being up. */
function stubProfile(identity: unknown = { party: { person: { ssn: "01017012345", name: "Ola Nordmann" } } }) {
    globalThis.fetch = (async () => new Response(JSON.stringify(identity), { headers: { "content-type": "application/json" } })) as typeof fetch;
}

interface Answer {
    status: number;
    /**
     * The parsed JSON, deliberately loose. Every assertion below reaches into a different shape (issues, claims,
     * an error string), and typing each one would describe the responses twice over, in the place least likely to
     * be kept honest. The assertions are the description.
     */
    body: any;
    headers: Headers;
}

async function call(path: string, init?: RequestInit & { json?: unknown; raw?: string }): Promise<Answer> {
    const { json, raw, ...rest } = init ?? {};
    // Deliberately the real fetch: the server runs in this process, so a stub meant for its outgoing profile lookup
    // would otherwise answer the test's own request to it and every assertion would be about the stub.
    const response = await originalFetch(`${base}${path}`, {
        ...rest,
        headers: json !== undefined || raw !== undefined ? { "content-type": "application/json", ...rest.headers } : rest.headers,
        body: raw ?? (json !== undefined ? JSON.stringify(json) : undefined)
    });
    const text = await response.text();
    let body: unknown;
    try {
        body = text ? JSON.parse(text) : null;
    } catch {
        body = text;
    }
    return { status: response.status, body, headers: response.headers };
}

/** The paths a 400 complained about, so a test can name the field rather than match a whole message. */
function issuePaths(body: { issues?: { path: string }[] }): string[] {
    return (body.issues ?? []).map((issue) => issue.path).sort();
}

/**
 * Stores a pasted token and answers its id, cleaning it up when the test ends.
 *
 * The context is taken structurally rather than as `TestContext`, which `node:test` declares inside its namespace
 * and does not export by name.
 */
async function storeToken(t: { after: (fn: () => Promise<void>) => void }, claims: Record<string, unknown>): Promise<string> {
    stubProfile();
    const created = await call("/api/tokens/raw", { method: "POST", json: { token: jwt(claims), label: "Test" } });
    assert.equal(created.status, 201);
    const id = created.body.id as string;
    t.after(async () => {
        await call(`/api/tokens/${id}`, { method: "DELETE" });
    });
    return id;
}

describe("routes that need nothing upstream", () => {
    it("answers health with an uptime", async () => {
        const { status, body } = await call("/api/health");

        assert.equal(status, 200);
        assert.equal(body.status, "ok");
        assert.equal(typeof body.uptimeSeconds, "number");
    });

    it("reports the upstreams it is configured against", async () => {
        // The header's status dot and the example picker are built from this, so it has to answer what the process is
        // actually pointed at rather than the defaults.
        const { status, body } = await call("/api/config");

        assert.equal(status, 200);
        assert.deepEqual(body, {
            appHost: config.appHost,
            localtestUrl: config.localtestUrl,
            validationUrl: config.validationUrl,
            testmotorUrl: config.testmotorUrl,
            exampleDataDir: config.exampleDataDir
        });
    });

    it("serves the app catalogue as it stands", async () => {
        const { status, body } = await call("/api/catalogue");

        assert.equal(status, 200);
        assert.equal(body.length, appCatalogue.length);
        assert.deepEqual(body[0], appCatalogue[0]);
    });
});

describe("requests that are turned away", () => {
    it("answers an unknown path under /api with JSON rather than express's HTML", async () => {
        const { status, body } = await call("/api/there-is-no-such-thing");

        assert.equal(status, 404);
        assert.deepEqual(body, { error: "Not found" });
    });

    it("answers an unknown path outside /api the same way", async () => {
        const { status, body } = await call("/nope");

        assert.equal(status, 404);
        assert.deepEqual(body, { error: "Not found" });
    });

    it("answers a preflight without reaching a route", async () => {
        const { status, headers } = await call("/api/tokens/raw", { method: "OPTIONS" });

        assert.equal(status, 204);
        assert.equal(headers.get("access-control-allow-origin"), config.webOrigin);
        assert.match(headers.get("access-control-allow-methods") ?? "", /DELETE/);
    });

    it("puts the allowed origin on an ordinary answer too", async () => {
        const { headers } = await call("/api/health");

        assert.equal(headers.get("access-control-allow-origin"), config.webOrigin);
    });

    it("refuses a request addressed to a name that is not ours, as a page that rebound its domain would send", async () => {
        assert.equal(await statusForHost("attacker.example:4000"), 403);
        // The token list is the thing worth reaching, so check the refusal comes before any route.
        assert.equal(await statusForHost("attacker.example", "/api/tokens"), 403);
    });

    it("answers a request addressed to localhost or an IP address", async () => {
        assert.equal(await statusForHost("localhost:4000"), 200);
        assert.equal(await statusForHost("127.0.0.1:4000"), 200);
        assert.equal(await statusForHost("[::1]:4000"), 200);
    });
});

/**
 * The status the api answers a health check with, given a Host header. fetch will not send a Host other than the
 * URL's, so this goes through node:http.
 */
function statusForHost(host: string, path = "/api/health"): Promise<number> {
    return new Promise((resolve, reject) => {
        const req = httpRequest(`${base}${path}`, { headers: { host } }, (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
        });
        req.on("error", reject);
        req.end();
    });
}

describe("input the schemas reject", () => {
    it("names the field that was missing", async () => {
        const { status, body } = await call("/api/tokens/raw", { method: "POST", json: {} });

        assert.equal(status, 400);
        assert.equal(body.error, "Invalid request");
        assert.deepEqual(issuePaths(body), ["token"]);
    });

    it("passes the schema's own wording through, so the reason is readable", async () => {
        const { status, body } = await call("/api/tokens/raw", { method: "POST", json: { token: "abc" } });

        assert.equal(status, 400);
        assert.equal(body.issues[0].message, "token looks too short to be a JWT");
    });

    it("rejects a test user token with no user id", async () => {
        const { status, body } = await call("/api/tokens/test-user", { method: "POST", json: {} });

        assert.equal(status, 400);
        assert.deepEqual(issuePaths(body), ["userId"]);
    });

    it("names every missing part of an app query at once, not just the first", async () => {
        const { status, body } = await call("/api/app/metadata");

        assert.equal(status, 400);
        assert.deepEqual(issuePaths(body), ["app", "org", "tokenId"]);
    });

    it("refuses an org or app that would change the path of the Altinn URL it goes into", async () => {
        const cases: [org: string, app: string][] = [
            ["..", "et-v4"],
            ["dibk/et-v4", "et-v4"],
            ["dibk", "../../storage/api/v1/instances"],
            ["dibk", "et-v4?x=1"],
            ["dibk", "et v4"]
        ];
        for (const [org, app] of cases) {
            const { status, body } = await call(`/api/app/metadata?tokenId=x&org=${encodeURIComponent(org)}&app=${encodeURIComponent(app)}`);

            assert.equal(status, 400, `${org} ${app}`);
            assert.deepEqual(issuePaths(body), [org === "dibk" ? "app" : "org"], `${org} ${app}`);
        }
    });

    it("refuses a party id that is not a number and an instance id that is not a guid", async () => {
        const { status, body } = await call(
            "/api/instances/data-element?tokenId=x&org=dibk&app=et-v4&instanceOwnerPartyId=512345/x&instanceGuid=../abc&dataGuid=abc"
        );

        assert.equal(status, 400);
        assert.deepEqual(issuePaths(body), ["dataGuid", "instanceGuid", "instanceOwnerPartyId"]);
    });

    it("refuses the same in a run's body and a sweep's targets", async () => {
        const run = await call("/api/runs", {
            method: "POST",
            json: {
                tokenId: "x",
                org: "dibk",
                app: "..",
                instanceOwnerPartyId: "51x",
                instanceGuid: "nope",
                dataElements: [{ dataType: "ET", content: "" }]
            }
        });
        assert.equal(run.status, 400);
        assert.deepEqual(issuePaths(run.body), ["app", "instanceGuid", "instanceOwnerPartyId"]);

        const sweep = await call("/api/sweep", {
            method: "POST",
            json: { tokenId: "x", instanceOwnerPartyId: "510001", targets: [{ org: "dibk/x", app: "et-v4" }] }
        });
        assert.equal(sweep.status, 400);
        assert.deepEqual(issuePaths(sweep.body), ["targets.0.org"]);
    });

    it("refuses a pdf preview task, subform element or language that is not one", async () => {
        const instance = "tokenId=x&org=dibk&app=et-v4&instanceOwnerPartyId=512345&instanceGuid=99d0632c-5917-448c-8ab6-a5d3b681376b";
        const { status, body } = await call(`/api/instances/pdf-preview?${instance}&taskId=Pdf%26x%3D1&dataElementId=abc&language=se`);

        assert.equal(status, 400);
        assert.deepEqual(issuePaths(body), ["dataElementId", "language", "taskId"]);

        // The same request well formed fails on the token instead, which comes after the schema.
        const good = await call(
            `/api/instances/pdf-preview?${instance}&taskId=PdfSubform&dataElementId=e5f46d2e-44d1-4a56-a90d-e98104fd1b81&language=nn`
        );
        assert.equal(good.status, 404);
    });

    it("refuses a language that is not one on process/next, the validation report and a run", async () => {
        const instance = {
            tokenId: "x",
            org: "dibk",
            app: "et-v4",
            instanceOwnerPartyId: "512345",
            instanceGuid: "99d0632c-5917-448c-8ab6-a5d3b681376b"
        };
        const next = await call("/api/instances/process/next", { method: "PUT", json: { ...instance, language: "se" } });
        assert.equal(next.status, 400);
        assert.deepEqual(issuePaths(next.body), ["language"]);

        // The same request well formed fails on the token instead, which comes after the schema.
        const good = await call("/api/instances/process/next", { method: "PUT", json: { ...instance, language: "nn" } });
        assert.equal(good.status, 404);

        const report = await call("/api/validation-report", { method: "POST", json: { formData: "<a/>", language: "se" } });
        assert.equal(report.status, 400);
        assert.deepEqual(issuePaths(report.body), ["language"]);

        const run = await call("/api/runs", {
            method: "POST",
            json: { ...instance, dataElements: [{ dataType: "ET", content: "" }], language: "se" }
        });
        assert.equal(run.status, 400);
        assert.deepEqual(issuePaths(run.body), ["language"]);
    });

    it("lets the shapes Altinn uses through to the next check", async () => {
        // A well-formed request with an unknown token fails on the token, which is after the schema.
        const { status } = await call(
            `/api/instances/data-element?tokenId=does-not-exist&org=dibk&app=et-v4&instanceOwnerPartyId=512345&instanceGuid=99d0632c-5917-448c-8ab6-a5d3b681376b&dataGuid=99D0632C-5917-448C-8AB6-A5D3B681376B`
        );

        assert.equal(status, 404);
    });

    it("rejects an example file of a kind that does not exist", async () => {
        const { status, body } = await call("/api/examples/file?kind=nonsense&name=x");

        assert.equal(status, 400);
        assert.deepEqual(issuePaths(body), ["kind"]);
    });

    it("hands the org and the app on to the testmotor as one {org}/{app} id, for the listing and for a file", async () => {
        const { clearTestmotorCache } = await import("./testmotorClient.js");
        clearTestmotorCache();
        const asked: string[] = [];
        globalThis.fetch = (async (input: unknown) => {
            const { pathname } = new URL(String(input));
            asked.push(pathname);
            const body =
                pathname === "/api/altinn-app"
                    ? [{ appId: "hb/an-v2", mainFormId: "AN" }]
                    : pathname === "/api/xml/hb/an-v2"
                      ? { lang: "nb", isFallback: false, files: [{ name: "Husbanken", contents: "<hb/>" }] }
                      : [];
            return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
        }) as typeof fetch;
        try {
            const listed = await call("/api/examples?org=hb&app=an-v2");
            const file = await call("/api/examples/file?kind=form&group=AN&name=Husbanken.xml&org=hb&app=an-v2");

            assert.equal(listed.status, 200);
            assert.equal(listed.body.remote.app, "hb/an-v2");
            assert.equal(file.status, 200);
            assert.equal(file.body.content, "<hb/>");
            assert.ok(asked.includes("/api/xml/hb/an-v2"));
        } finally {
            clearTestmotorCache();
        }
    });

    it("rejects an example file with no name, since there is nothing to read", async () => {
        const { status, body } = await call("/api/examples/file?kind=form");

        assert.equal(status, 400);
        assert.deepEqual(issuePaths(body), ["name"]);
    });
});

describe("a body express itself refuses", () => {
    it("answers malformed JSON as the caller's mistake, not the server's", async () => {
        const { status, body } = await call("/api/tokens/raw", { method: "POST", raw: "{not json" });

        assert.equal(status, 400);
        assert.match(body.error, /JSON/);
    });

    it("still reads a valid body of the wrong shape as a schema failure", async () => {
        // Parsed fine, so this must reach the schema rather than the body-parser branch.
        const { status, body } = await call("/api/tokens/raw", { method: "POST", raw: "[]" });

        assert.equal(status, 400);
        assert.equal(body.error, "Invalid request");
    });
});

describe("what the token store refuses", () => {
    it("answers an unknown token id with 404 and says why", async () => {
        const { status, body } = await call("/api/app/metadata?tokenId=does-not-exist&org=dibk&app=et-v4");

        assert.equal(status, 404);
        assert.match(body.error, /Unknown tokenId/);
    });

    it("answers an expired token with 410, and forgets it", async (t) => {
        const id = await storeToken(t, { "urn:altinn:userid": "1337", exp: anHourAgo });

        const expired = await call(`/api/app/metadata?tokenId=${id}&org=dibk&app=et-v4`);
        assert.equal(expired.status, 410);
        assert.match(expired.body.error, /expired/);

        // Dropped on the way out, so the next attempt is an unknown id rather than an expired one.
        const again = await call(`/api/app/metadata?tokenId=${id}&org=dibk&app=et-v4`);
        assert.equal(again.status, 404);
    });

    it("refuses a token it cannot decode, without storing it", async () => {
        stubProfile();
        const { status, body } = await call("/api/tokens/raw", { method: "POST", json: { token: "not-a-jwt-but-long-enough" } });

        assert.equal(status, 422);
        assert.match(body.error, /Could not decode the token/);

        const listed = await call("/api/tokens");
        assert.deepEqual(listed.body, []);
    });
});

describe("a token's round trip", () => {
    it("stores a pasted token and never hands the bearer back", async (t) => {
        // The browser is meant to hold an opaque id and nothing else, which is the whole reason tokens live on the server.
        stubProfile();
        const token = jwt({ "urn:altinn:userid": "1337", "urn:altinn:partyid": "510001", exp: inAnHour, scope: "altinn:instances.read" });

        const created = await call("/api/tokens/raw", { method: "POST", json: { token, label: "  Pasted  " } });
        t.after(async () => {
            await call(`/api/tokens/${created.body.id}`, { method: "DELETE" });
        });

        assert.equal(created.status, 201);
        assert.equal(created.body.token, undefined);
        assert.equal(created.body.label, "Pasted");
        assert.equal(created.body.partyId, "510001");
        assert.equal(created.body.userId, "1337");
        assert.deepEqual(created.body.scopes, ["altinn:instances.read"]);
        assert.equal(created.body.ssn, "01017012345");

        const listed = await call("/api/tokens");
        assert.equal(listed.status, 200);
        assert.equal(listed.body.length, 1);
        assert.equal(listed.body[0].token, undefined);
        assert.equal(listed.body[0].id, created.body.id);
    });

    it("answers a delete with 204, and a second one with 404", async () => {
        stubProfile();
        const created = await call("/api/tokens/raw", { method: "POST", json: { token: jwt({ exp: inAnHour }) } });

        const removed = await call(`/api/tokens/${created.body.id}`, { method: "DELETE" });
        assert.equal(removed.status, 204);

        const again = await call(`/api/tokens/${created.body.id}`, { method: "DELETE" });
        assert.equal(again.status, 404);

        assert.deepEqual((await call("/api/tokens")).body, []);
    });
});

describe("the language a request asks for", () => {
    /** Records what the server sends upstream, answering each with an empty JSON object. */
    function recordUpstream() {
        const sent: { url: string; body: string }[] = [];
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            sent.push({ url: String(input), body: String(init?.body ?? "") });
            return new Response("{}", { headers: { "content-type": "application/json" } });
        }) as typeof fetch;
        return sent;
    }

    it("reaches the app as lang on process/next", async (t) => {
        const id = await storeToken(t, { "urn:altinn:userid": "1337", exp: inAnHour });
        const sent = recordUpstream();

        const { status } = await call("/api/instances/process/next", {
            method: "PUT",
            json: {
                tokenId: id,
                org: "dibk",
                app: "et-v4",
                instanceOwnerPartyId: "512345",
                instanceGuid: "99d0632c-5917-448c-8ab6-a5d3b681376b",
                language: "nn"
            }
        });

        assert.equal(status, 200);
        assert.match(sent[0]?.url ?? "", /\/instances\/512345\/99d0632c-5917-448c-8ab6-a5d3b681376b\/process\/next\?lang=nn$/);
    });

    it("reaches the validation service as spraak, and stays out of the submission", async () => {
        const sent = recordUpstream();

        const { status } = await call("/api/validation-report", { method: "POST", json: { formData: "<a/>", language: "nn" } });

        assert.equal(status, 200);
        assert.equal(sent.length, 1);
        assert.equal(new URL(sent[0]!.url).searchParams.get("spraak"), "nn");
        assert.equal("language" in JSON.parse(sent[0]!.body), false);
    });
});
