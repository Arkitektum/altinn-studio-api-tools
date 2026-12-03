# `web/src/styles`

The UI's stylesheets, split by what they style. `../styles.css` imports them in a fixed order, since rules of equal specificity are decided by which comes last.

## Contents

| File           | What it styles                                                         |
| -------------- | ---------------------------------------------------------------------- |
| `base.css`     | The page: the palette, the reset and the panel colours                 |
| `layout.css`   | The shell, the chain strip under the header and the columns            |
| `panel.css`    | The card every part of the tool is drawn on                            |
| `controls.css` | Fields and buttons                                                     |
| `status.css`   | Badges, dots, HTTP methods and notices                                 |
| `token.css`    | The test user panel: the claims list and the stored tokens             |
| `payload.css`  | Data elements, their editor and the example picker                     |
| `log.css`      | Validation issues, the run history, a request in full and the XML diff |
| `overlay.css`  | Windows, the crash screen and saved payloads                           |
| `spacing.css`  | The vertical spacing classes between the parts of a panel              |
