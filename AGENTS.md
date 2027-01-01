# Spline

The plan and every decision behind it: the PRD at
[docs/prd/2026-12-06-spline-plan/](docs/prd/2026-12-06-spline-plan/index.html). The ADRs go in
`docs/adr/`. Change a decision only with the maintainer's agreement, and record the change in the
PRD and in an ADR. Write the docs in ASD-STE100 Simplified Technical English.

## Skillsaw

When working in this repository, use the Skillsaw skills that apply to your task.

## The gate

Use Node 24. Node 22 stops ESLint with `ERR_REQUIRE_CYCLE_MODULE`, and Kolay needs
`RegExp.escape`.

```bash
volta run --node 24.11.1 pnpm install
volta run --node 24.11.1 pnpm gate
```

`pnpm gate` runs each check that CI runs: format, build, lint, typecheck, unit
tests (Vitest, then the script tests with the licence check), Ember tests (headless Chrome), guide
tests, the site build and the touch check of the demos. `pnpm gate --from lint` starts at one step.

CI runs the same steps in parts, at the same time: one job for each part of `PARTS`, and one job for
each shard of `SHARDS` (`scripts/gate.mjs`). The job `gate` passes only when each part passes. To
run what one job runs, use `pnpm gate --part touch --shard 1/2`. When you add a step, put it in a
part: `scripts/gate.test.mjs` fails for a step in no part, and for a part or a shard that `ci.yml`
does not run.

## Shared files: do not edit them

WI-1 made the shared files. A later work item works only in its own package and in its own
folders of `test-app`, `docs-app` and `docs/`. Do not edit these files without the maintainer:

- The root files: `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` (only `pnpm install`
  changes it), the `tsconfig*.json` files, `eslint.config.js`, `vitest.config.ts`,
  `.prettierrc.json`, `.prettierignore`, `.gitignore`, `.changeset/config.json`.
- `.github/workflows/` and `scripts/`. The release kit (`scripts/release-kit/`) and the footer kit
  (`scripts/workbench-footer/`) are copies: change their source in joegaudet.github.io.
- `test-app` and `docs-app` config: `package.json`, `vite.config.mjs`, `babel.config.mjs`,
  `testem.cjs`, `config/`, `tests/test-helper.ts`, `tests/index.html`, `jig/`.

A new dependency changes the lockfile, so ask the maintainer first. Check its licence with
`node scripts/licences.mjs`.

## The packages

Two kinds of package. The kind of each package is fixed.

- **Ember addons (v2):** `ember`, `charts`. They build with Rollup and `@embroider/addon-dev`,
  and `ember-tsc` checks them. Their decorators are the Ember ones. Their unit tests run in
  Vitest. Their render tests go in `test-app/tests/<package>/`.
- **Plain TypeScript:** `core`, `webgl`, `layout`, `io`, `test-support`. `tsc --build` writes
  the declarations and `tsup` writes the JavaScript. Each one is a reference of the root
  `tsconfig.json`. `core` imports nothing from Ember, so its tests run in Node.

In each package, the unit tests are `tests/**/*.test.ts`. Vitest runs them from the root
(`pnpm test`). A test imports the source of other packages: `@spline-ts/<name>` resolves to
`packages/<name>/src/index.ts`. A test that needs a DOM starts with
`// @vitest-environment jsdom`.

## The port

`@spline-ts/core` is a port of `@xyflow/system` (MIT). `PORT_MAP.md` maps each upstream file to
its Spline file, and `NOTICE` keeps the upstream copyright. `pnpm upstream:diff` shows what
changed upstream since the pinned version. Port the upstream tests first, and see them fail.

## Rules

- Write the test first, and see it fail. Then write the code.
- No suppression: no `@ts-ignore`, no `eslint-disable`, no skipped tests, no wider types.
- **A static node has no listener.** The node layer uses no `{{on}}` and no modifier. The pane
  controller has one listener for each event type and finds the node from the event target. The
  interactive parts of a node (handles, the toolbar, the resizer) mount only when the node is
  engaged (hover or focus) or active (drag). A test counts the listeners (NFR-1, WI-4).
- A drag writes `style.transform` in each animation frame and commits to the store at the end.
  It does not write the store in each frame.
- Each component has a harness in `@spline-ts/test-support` that extends `SplineHarness`.
  Harnesses live only there, because the apps compile legacy decorators.
- All component, guide and story tests use the harnesses and the `@harnessed-ts/should`
  matchers. They do not use `assert.*`, `expect(...)` or raw DOM queries. Unit tests of plain
  logic use Vitest `expect`.
- A performance claim needs a bench scenario (`pnpm bench`, see `bench/README.md`) with a
  ratio to React Flow 13.
