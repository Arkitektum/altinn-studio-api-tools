# `server/src`

The backend's source. `index.ts` starts the server, `app.ts` builds the Express app (host check, body limit, CORS, error handling), and `routes.ts` declares every `/api` route and validates its input before handing it to a service.

## Contents

| Files                                                                          | What they hold                                                                                                                    |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`, `app.ts`, `routes.ts`, `config.ts`, `hostCheck.ts`, `httpError.ts` | Startup, the Express app, the routes, settings read from the environment, the Host header check and the error type routes throw   |
| `altinnClient.ts`, `urls.ts`, `multipart.ts`, `stepRecorder.ts`                | The one fetch every outgoing call goes through, the Altinn URLs, hand-built multipart bodies and the per-request log the UI shows |
| `tokenStore.ts`, `jwt.ts`, `localtestClient.ts`                                | Tokens held in memory, claims decoded for display, and LocalTest's user list                                                      |
| `appService.ts`, `appCatalogue.ts`                                             | An app's metadata and instantiable parties, and the known apps from `@arkitektum/ftpb-app-catalogue`                              |
| `runService.ts`, `readService.ts`, `processAction.ts`                          | Posting data, reading, deleting and listing instances, and advancing the process                                                  |
| `examples.ts`, `testmotorClient.ts`                                            | Example data from [`examples/`](../../examples/) and from the FtPB testmotor                                                      |
| `validationService.ts`, `validationSplit.ts`                                   | The DIBK validation service, with one request per form                                                                            |
| `compareService.ts`, `xmlDiff.ts`, `schemaTypes.ts`                            | Comparing posted XML with what Altinn stored, with field types read from the app's JSON schema                                    |
| `sweepService.ts`, `sweepJob.ts`                                               | Posting every example and reporting what each app's model changed, run as one background job                                      |
| `catalogueDrift.ts`                                                            | Where the app catalogue and the testmotor disagree                                                                                |
| `contentTypeGaps.ts`, `storedDiffSweep.ts`, `catalogueCheck.ts`                | The `gaps`, `diff` and `catalogue` scripts in `server/package.json`                                                               |

Tests sit next to the code as `*.test.ts` and run with `node:test` through `tsx`, with Altinn stubbed. `relatedRepositories.test.ts` checks this repository's row in `ARCHITECTURE.md` against `package.json`. `docsPalette.test.ts` checks that the documentation site's colours in `docs/_sass` are the app's, from `web/src/styles/base.css`.
