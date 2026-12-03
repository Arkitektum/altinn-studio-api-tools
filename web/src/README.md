# `web/src`

The UI's source. `main.tsx` mounts `App` inside the query client, the session and run log providers, and an error boundary. `App.tsx` lays out the rail, the panels and the sidebar and wires them together, while the decisions live in [`lib/`](lib/).

## Contents

| Path                         | What it holds                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| [`components/`](components/) | The panels and the smaller pieces they are built from                                |
| [`lib/`](lib/)               | Pure logic and small hooks, each with its own tests                                  |
| [`styles/`](styles/)         | The stylesheets, one per area                                                        |
| `main.tsx`                   | Entry point                                                                          |
| `App.tsx`                    | The whole page and the state shared between panels                                   |
| `api.ts`                     | Typed calls to the backend's `/api` routes, and `ApiError`                           |
| `queries.ts`                 | The query client's defaults and the query keys                                       |
| `reads.ts`                   | Hooks for the reads several panels share: the app, the instance and the data element |
| `writes.ts`                  | Hooks for posting and for prevalidating the payload                                  |
| `session.tsx`                | The session context: the token, the target and the server's settings                 |
| `runLog.tsx`                 | The run log context: every request made this session and the latest validations      |
| `types.ts`                   | Types shared with the backend's responses                                            |
| `styles.css`                 | Imports the files in `styles/` in order                                              |

The logic tests live in `lib/` as `*.test.ts`. `App.test.tsx` renders the whole app in jsdom with the backend stubbed, using the helpers in `testDom.ts`.
