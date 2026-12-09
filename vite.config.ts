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
      aiApiPlugin({ supabaseUrl: env.VITE_SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY }),
    ],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  };
});
