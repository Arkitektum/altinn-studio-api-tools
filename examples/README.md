# `examples`

The example data that ships on disk, offered by the server (`server/src/examples.ts`) in the payload's example picker. Main form and subform examples are not here: they come from the FtPB testmotor. `ALTINN_EXAMPLE_DATA_DIR` can point the server at another folder with the same layout.

## Contents

| Path | What it holds |
| --- | --- |
| [`attachments/`](attachments/) | One dummy file per format (`dummy.pdf`, `dummy.png`, `dummy.gml` and so on), offered for every content type its extension can be posted as |
| [`forms/`](forms/) | Form examples on disk, one folder per data type |

The server lists every file in `attachments/` with a known extension as an example to post, and `.md` is one of them, so that folder holds only example files and has no README of its own. A new format is offered by adding a file whose extension is listed in `server/src/examples.ts`.
