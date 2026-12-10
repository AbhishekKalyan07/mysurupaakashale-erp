import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default defineConfig(async (env) => {
  const baseConfig = typeof viteConfig === 'function' ? await viteConfig(env) : viteConfig;

  const merged = mergeConfig(baseConfig, {
    test: {
      include: ['tests/active-backend/**/*.test.ts'],
      testTimeout: 30000,
    },
  });

  if (merged.test) {
    merged.test.exclude = ['node_modules', 'dist', '.git', 'functions/**'];
  }

  return merged;
});

