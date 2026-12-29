import { defineConfig, globalIgnores } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';

export default defineConfig([
  globalIgnores(['node_modules', 'coverage', 'main.js', '*.mjs', '*.json', 'vitest.config.ts']),
  ...obsidianmd.configs.recommended,
  {
    files: ['src/**/*.ts', 'tests/**/*.ts'],
    languageOptions: { parserOptions: { project: './tsconfig.json' } },
  },
  {
    // Runs under plain Node in the tests, and its timers always belong to the main window.
    files: ['src/vault/store.ts'],
    rules: { 'obsidianmd/prefer-window-timers': 'off' },
  },
]);
