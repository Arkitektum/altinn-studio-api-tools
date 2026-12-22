# `web/src/lib`

The UI's logic, kept out of the components so it can be tested as plain functions. Most files are pure functions, and the `use*.ts` files are React hooks.

## Contents

| Area                                         | Files                                                                                                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where the tool is pointed and who it acts as | `target.ts`, `identity.ts`, `partyChoice.ts`, `instanceId.ts`, `readiness.ts` (why a panel cannot be used yet), `chain.ts` (the rail's steps)                                               |
| The payload                                  | `payloadDefaults.ts`, `contentType.ts`, `dataTypeGroups.ts`, `exampleOptions.ts`, `formIdentity.ts`, `fileUpload.ts`, `formats.ts`, `savedPayloads.ts`, `elementKeys.ts`, `postBlockers.ts` |
| Validation                                   | `validationRequest.ts`, `validationReport.ts` (the DIBK service), `validations.ts`, `issueGroups.ts`, `elementValidation.ts` (Altinn's own)                                                 |
| Reading back and comparing                   | `comparisons.ts`, `differences.ts`, `heldElement.ts`, `readFailure.ts`, `download.ts`, `instanceCleanup.ts`                                                                                 |
| Pdf and process                              | `pdfTargets.ts`, `pdfCache.ts`, `processAction.ts`, `advanceOutcome.ts`, `requestLanguage.ts`                                                                                               |
| The run log and display                      | `logResults.ts`, `curl.ts`, `format.ts`, `highlight.ts`                                                                                                                                     |
| Hooks and browser helpers                    | `useLocalStorage.ts`, `useDebounced.ts`, `useScrollSpy.ts`, `scrollSpy.ts`                                                                                                                  |

Tests sit next to the code as `<name>.test.ts`, or `<name>.test.tsx` for the hooks, which are rendered in a small component to run.
