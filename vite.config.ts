import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { aiApiPlugin } from './server/vitePlugin';

export default defineConfig(({ mode }) => {
  // .env.local などを読む。VITE_ で始まらない値（SUPABASE_SERVICE_ROLE_KEY）はブラウザには渡らず、サーバー側だけで使う
  const env = loadEnv(mode, process.cwd(), '');
  // Claude の API キーを .env.local に書いた場合も、サーバー（server/ai.ts の new Anthropic()）が読めるようにする。
  // シェルで設定済みのキーや `ant auth login` のログインがあれば、そちらを優先する
  if (env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_API_KEY) process.env.ANTHROPIC_API_KEY = env.ANTHROPIC_API_KEY;
  return {
    plugins: [
      react(),
      aiApiPlugin({ supabaseUrl: env.VITE_SUPABASE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY }),
    ],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  };
});
