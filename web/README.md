# `web`

The tool's UI, a React app built with Vite. The dev server runs on `127.0.0.1:5173` and proxies `/api` to the backend in [`server/`](../server/), so the browser stays same-origin.

## Contents

| Path                 | What it holds                                                                          |
| -------------------- | -------------------------------------------------------------------------------------- |
| [`public/`](public/) | Static files served as is                                                              |
| [`src/`](src/)       | The application source and its tests                                                   |
| `index.html`         | The page Vite serves, which loads `src/main.tsx`                                       |
| `vite.config.ts`     | The React plugin, host and port, and the `/api` proxy (`API_URL` overrides its target) |
| `package.json`       | The `web` workspace: `dev`, `build`, `typecheck` and `test`                            |
| `tsconfig.json`      | TypeScript settings for `src/`                                                         |

`dist/`, `node_modules/` and `tsconfig.tsbuildinfo` are build output and ignored by git.
