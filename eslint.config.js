import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import ember from 'eslint-plugin-ember/recommended'
import emberTemplates from 'eslint-plugin-ember/configs/template-lint-migration'
import prettier from 'eslint-config-prettier'
import globals from 'globals'

// The Ember packages and apps. The other packages are plain TypeScript (AGENTS.md).
const emberFiles = ['packages/ember/**', 'packages/charts/**', 'docs-app/**', 'test-app/**']

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/dist-jig/**',
      '**/declarations/**',
      '**/*.d.ts',
      'docs/**',
      '.skillsaw/**',
      // The Ember Workbench release kit: a copy, checked by scripts/release-kit.test.mjs.
      'scripts/release-kit/**',
      // The Ember Workbench footer kit: a copy and the component that it writes, checked by
      // scripts/workbench-footer.test.mjs.
      'scripts/workbench-footer/**',
      'docs-app/app/components/workbench-footer.gts',
      'docs-app/app/components/workbench-header.gts',
      // The registry of @spline-ts/cli: copies of the component source, written by its build.
      'packages/cli/registry/**',
      'test-app/config/**',
      'docs-app/config/**',
      'docs-app/tmp/**',
      'test-app/tmp/**',
      '**/*.cjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // Tests and build tooling are not in the publishable projects, so they use the tools project.
    files: [
      '*.config.ts',
      'eslint.config.js',
      'packages/*/tsup.config.ts',
      'packages/*/vitest.config.ts',
      'packages/*/tests/**/*.ts',
      'packages/*/suite/**/*.ts',
    ],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: './tsconfig.tools.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  // The Ember packages: `.gts` needs the Ember parser. These rules do not use type information.
  ...[ember.configs.base, ember.configs.gts].map(config => ({ ...config, files: emberFiles })),
  // The rules of ember-template-lint, as rules of eslint-plugin-ember.
  ...emberTemplates.map(config => ({
    ...config,
    files: emberFiles.map(glob => `${glob}/*.gts`),
  })),
  {
    // The value is 0 or -1: one tab stop for all the marks or nodes (a roving tabindex). The rule
    // cannot read a value that a helper gives.
    files: ['packages/charts/src/components/*.gts', 'packages/ember/src/components/node-layer.gts'],
    rules: { 'ember/template-no-positive-tabindex': 'off' },
  },
  {
    // One listener on the parent serves all the marks or buttons in it, which take the focus.
    files: ['packages/charts/src/components/*.gts', 'packages/ember/src/components/controls.gts'],
    rules: { 'ember/template-no-invalid-interactive': 'off' },
  },
  {
    // The `role="img"` of a chart is in its documented contract (packages/charts/README.md), and
    // a new role is a decision of the maintainer. In a large-data chart the children have no role:
    // a canvas, and an SVG that is `aria-hidden`.
    files: ['packages/charts/src/components/*.gts', 'packages/charts/src/-private/plot-chart.gts'],
    rules: { 'ember/template-require-presentational-children': 'off' },
  },
  {
    // A test gives its flow or chart a box of a fixed size, for that test only. The handle example
    // shows how to place a handle, and its place belongs to that node only.
    files: ['test-app/tests/**/*.gts', 'docs-app/app/examples/components-handle.gts'],
    rules: { 'ember/template-no-inline-styles': 'off' },
  },
  {
    files: emberFiles.map(glob => `${glob}/*.{ts,gts}`),
    languageOptions: {
      parser: ember.parser,
      parserOptions: { projectService: false, project: null },
      globals: globals.browser,
    },
  },
  {
    // The scripts and the CLI are plain Node modules. No TypeScript project has them.
    files: [
      'scripts/**/*.mjs',
      'bench/**/*.mjs',
      'packages/cli/**/*.mjs',
      ...emberFiles.map(glob => `${glob}/*.mjs`),
    ],
    languageOptions: {
      parserOptions: { projectService: false, project: null },
      globals: globals.node,
    },
  },
  {
    // The bench pages, and the parts of bench/run.mjs that run in the page, use the browser.
    files: ['bench/**/*.mjs'],
    languageOptions: { globals: globals.browser },
  },
  prettier,
)
