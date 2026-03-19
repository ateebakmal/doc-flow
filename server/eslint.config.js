import js from '@eslint/js';
import pluginN from 'eslint-plugin-n';
import pluginImport from 'eslint-plugin-import';
import prettierPlugin from 'eslint-plugin-prettier/recommended';

export default [
  {
    ignores: ['eslint.config.js'],
  },
  js.configs.recommended,
  pluginN.configs['flat/recommended'],
  pluginImport.flatConfigs.recommended,
  prettierPlugin,
  {
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'module',
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: 'next' }],
      'no-undef': 'error',
      'n/no-unsupported-features/es-syntax': ['error', { ignores: ['modules'] }],
      'n/no-process-exit': 'off',
      'import/namespace': 'off',
    },
  },
];
