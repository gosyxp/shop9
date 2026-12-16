import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores(['.next/**', '.next-*/**', '.local-demo/**', 'dist/**', 'TR-CONTROL-DEMONSTRACAO/**', 'node_modules/**', 'terminal/node_modules/**', 'next-env.d.ts']),
  { files: ['terminal/**/*.cjs'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
]);
