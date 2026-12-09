import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { aiApiPlugin } from './server/vitePlugin';

export default defineConfig(({ mode }) => {
  // .env.local などを読む。VITE_ で始まらない値（SUPABASE_SERVICE_ROLE_KEY）はブラウザには渡らず、サーバー側だけで使う
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [
      react(),
      // ANTHROPIC_API_KEY が空なら、SDK の既定（シェルの環境変数・`ant auth login` のログイン）を使う
      aiApiPlugin({ supabaseUrl: env.VITE_SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY, anthropicApiKey: env.ANTHROPIC_API_KEY || undefined }),
    ],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  };
});
