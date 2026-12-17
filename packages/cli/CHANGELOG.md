# @spline-ts/cli

## 1.2.0

### Minor Changes

- 5b07c7f: The new `@spline-ts/cli` package copies the source of the Spline components into your Ember app,
  as the `add` command of shadcn/ui does: `npx @spline-ts/cli add flow`. Its command is `spline`.
  `list` shows the components of `@spline-ts/ember` and `@spline-ts/charts`. `add` again updates a
  copy that you did not change, and `--dry-run`, `--diff` and `--view` show the changes first.
