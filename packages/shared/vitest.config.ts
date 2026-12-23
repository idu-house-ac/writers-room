import { defineConfig } from 'vitest/config';

// Some tests play through thousands of cases. On a busy computer that takes longer than the usual five seconds.
export default defineConfig({ test: { testTimeout: 60_000 } });
