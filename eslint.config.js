import tseslint from 'typescript-eslint';
export default [{ files: ['src/**/*.{ts,tsx}'], languageOptions: { parser: tseslint.parser },
  plugins: { '@typescript-eslint': tseslint.plugin },
  rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } }];
