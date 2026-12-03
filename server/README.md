# `server`

The tool's backend, an Express API on port 4000 under `/api`. It holds the test user tokens, makes every call to the local Altinn apps, LocalTest, the DIBK validation service and the FtPB testmotor, and records each request for the run log. The UI in [`web/`](../web/) talks only to it.

## Contents

| Path            | What it holds                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [`src/`](src/)  | The source, its tests and three command line scripts                                                                                         |
| `package.json`  | The `server` workspace: `dev`, `test`, `typecheck` and the `gaps`, `diff` and `catalogue` scripts                                            |
| `tsconfig.json` | Compiles `src/` to `dist/`                                                                                                                   |
| `.env.example`  | Every setting with its default, to copy to `.env` (see [Configuration](https://arkitektum.github.io/altinn-studio-api-tools/configuration/)) |

`dist/` and `.env` are local only and ignored by git.
