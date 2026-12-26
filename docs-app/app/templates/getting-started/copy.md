# Copy components

Use the components from npm, or copy their source into your app and own it. The
`@spline-ts/cli` package copies a component, as the `add` command of shadcn/ui does. Its
command is `spline`.

**Not on npm yet.** The `@spline-ts/cli` package comes with the next release of Spline. Until then, `npx` cannot
find it.

```bash
npx @spline-ts/cli add default-node
```

```text
Created app/spline/components/nodes/default-node.gts
Created app/spline/components/nodes/label.ts
Created app/spline/types.ts
Created app/spline/components/handle.gts
```

The CLI writes the default node into `app/spline/`. It also writes the components that the node
uses (here, Handle) and each file that they import. The copies keep the folder layout of the
package, so a relative import in a copy finds the other copies. Then the CLI installs the npm
packages that the copies import and that your app does not have, with the package manager of your
lockfile.

`npx @spline-ts/cli list` shows the names. Name one or more components, or use `--all` to copy
all the components.

## What you can copy

| Group               | Components                                                                   |
| ------------------- | ---------------------------------------------------------------------------- |
| Flow and its parts  | `flow`, `background`, `controls`, `minimap`, `palette`                       |
| The parts of a node | `handle`, `node-resizer`, `node-toolbar`                                     |
| The built-in nodes  | `default-node`, `input-node`, `output-node`, `group-node`                    |
| The built-in edges  | `base-edge`, `bezier-edge`, `straight-edge`, `step-edge`, `smooth-step-edge` |
| The charts          | `sankey`, `treemap`, `sunburst`, `chord`, `gantt`, `scatter`, `line`         |

- **`flow`** copies Flow with its node layer, its edge layer, the editor, the pane controller and
  `spline.css`. Flow uses Background, Controls, MiniMap, the built-in nodes and the built-in
  edges, so the CLI copies them too.
- **`background`, `controls`, `minimap` and `palette`** use the types of Flow, so the CLI also
  copies `flow`.
- **A node or an edge** does not need Flow. Copy it, and give it to the Flow of
  `@spline-ts/ember` in `@nodeTypes` or `@edgeTypes`. See [Custom node](../recipes/custom-node.md)
  and [Custom edge](../recipes/custom-edge.md).
- **A chart** goes into `app/spline/charts/`, with `charts.css` and its layout function. See
  [Charts](../charts/index.md).

The engine stays in npm packages: `@spline-ts/core`, and `@spline-ts/webgl` for the large graphs
and the large-data charts. The CLI installs them when a copy imports them.

## Use a copy

Import a copy from your app by its path. This flow uses your copy of the default node for each
node with no type:

```gts
import { Flow } from '@spline-ts/ember'
import DefaultNode from 'my-app/spline/components/nodes/default-node.gts'

const nodeTypes = { default: DefaultNode }

<template><Flow @nodes={{@nodes}} @edges={{@edges}} @nodeTypes={{nodeTypes}} /></template>
```

- **TypeScript.** The copies are `.gts` and `.ts` files. Your app needs TypeScript and
  `@babel/plugin-transform-typescript`. The CLI tells you when your `package.json` does not list
  `typescript`.
- **The same CSS.** A copy of `flow` imports its copy of `spline.css`, and a chart imports its
  copy of `charts.css`. A copied node, edge or node part uses the classes of `spline.css`: it
  gets them from Flow. The custom properties of [Theming](../recipes/theming.md) also change the
  copies.
- **The same harnesses.** The copies keep the test selectors of Spline. The harnesses of
  `@spline-ts/test-support` test your copies with no change. See
  [Testing](../recipes/testing.md).

## spline.json

The first `add` writes `spline.json` at the root of your app. It records the folder of the
copies, and a hash of each file that the CLI wrote. With the hashes, a later `add` knows a copy
that you changed from a copy that you did not change. Commit it with the copies.

```json
{
  "path": "app/spline",
  "files": {
    "components/handle.gts": "88c8d840…",
    "components/nodes/default-node.gts": "cf24d670…"
  }
}
```

To put the copies in a different folder, use `--path` on the first `add`
(`npx @spline-ts/cli add flow --path app/diagram`). After that, `--path` must be the path in the
file. To move the copies, move the files and change `path`.

## Update a copy

Your copies do not change when Spline changes. Run `add` again with the new version. The CLI
updates each copy that you did not change. It does not overwrite a copy that you changed: it
asks, or it keeps your file and tells you.

```bash
npx @spline-ts/cli@latest add flow --dry-run          # the files that change
npx @spline-ts/cli@latest add flow --diff flow.gts    # the change to one file
npx @spline-ts/cli@latest add flow --overwrite        # use the new version
```

`--dry-run` shows each file as `create`, `update`, `overwrite` or `unchanged`, and the npm
packages that `add` installs. With `--yes`, or with no terminal (in CI), `add` keeps each file
that you changed and shows a list of them.

## Options

```bash
npx @spline-ts/cli add [components...] [options]
```

| Option          | Short | What it does                                                       |
| --------------- | ----- | ------------------------------------------------------------------ |
| `--path <path>` | `-p`  | The folder of the copies. The default is `app/spline`.             |
| `--cwd <cwd>`   | `-c`  | The folder of your app. The default is the current folder.         |
| `--all`         | `-a`  | Copy all the components.                                           |
| `--yes`         | `-y`  | Do not ask. Files that you changed stay as they are.               |
| `--overwrite`   | `-o`  | Overwrite the files that exist.                                    |
| `--silent`      | `-s`  | Show no output.                                                    |
| `--dry-run`     |       | Show the changes, and write nothing.                               |
| `--diff [file]` |       | Show the diffs: the first five changed files, or the named file.   |
| `--view [file]` |       | Show the files of this version: the first five, or the named file. |

They are the options of the `add` command of shadcn/ui, with the same names.
