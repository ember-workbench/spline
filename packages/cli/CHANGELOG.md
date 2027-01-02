# @spline-ts/cli

## 1.2.0

### Minor Changes

- 5b07c7f: The new `@spline-ts/cli` package copies the source of the Spline components into your Ember app,
  as the `add` command of shadcn/ui does: `npx @spline-ts/cli add flow`. Its command is `spline`.
  `list` shows the components of `@spline-ts/ember` and `@spline-ts/charts`. `add` again updates a
  copy that you did not change, and `--dry-run`, `--diff` and `--view` show the changes first.

### Patch Changes

- 09a16c2: `add` finds the package manager of a monorepo: it looks for the lockfile, or for `packageManager`
  in `package.json`, from the folder of your app up to the root of your Git repo. Before, it ran
  `npm install` in an app of a pnpm, yarn or bun monorepo.

  It also stops when the folder of `--cwd` does not exist, and when `--path` is empty and the record
  has another path. It names the JSON file that is not valid, and it accepts a folder such as `..foo`.
