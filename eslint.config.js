import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import ember from 'eslint-plugin-ember/recommended'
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
