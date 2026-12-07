import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@kubition/domain': path.resolve(__dirname, 'packages/domain/src/index.ts'),
      '@kubition/application': path.resolve(__dirname, 'packages/application/src/index.ts'),
      '@kubition/content-classic': path.resolve(__dirname, 'packages/content-classic/src/index.ts'),
      '@kubition/plugin-renderer-text': path.resolve(__dirname, 'packages/plugins/renderer-text/src/index.ts'),
      '@kubition/plugin-renderer-2d': path.resolve(__dirname, 'packages/plugins/renderer-2d/src/index.ts'),
      '@kubition/plugin-audio': path.resolve(__dirname, 'packages/plugins/audio/src/index.ts'),
      '@kubition/plugin-agent-autopilot': path.resolve(__dirname, 'packages/plugins/agent-autopilot/src/index.ts'),
      '@kubition/plugin-ai-narrator': path.resolve(__dirname, 'packages/plugins/ai-narrator/src/index.ts'),
    },
  },
});
