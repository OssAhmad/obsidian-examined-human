import tseslint from 'typescript-eslint';
import { SCORECARD_TYPE_RULES } from './scripts/scorecard-type-rules.mjs';
import { defineConfig } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';

export default defineConfig([
  { ignores: ['src/**/*.test.mjs'] },
  ...obsidianmd.configs.recommendedWithLocalesEn,
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.test.mjs'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { project: './tsconfig.json', tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // Examined Human and SQLite are intentional technical acronyms in user-facing text.
      'obsidianmd/ui/sentence-case': 'off',
      // Check the five type families locally even when directory severity differs.
      ...SCORECARD_TYPE_RULES,
    },
  },
]);
