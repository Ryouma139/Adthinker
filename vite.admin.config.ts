import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

/**
 * 管理サイト（admin/）のビルド設定。一般向けのアプリとは別に、dist-admin/ に出力する。
 * 管理サイトは Supabase だけを使うので、AI の窓口（/api/ai）は持たない。
 */
export default defineConfig({
  root: fileURLToPath(new URL('./admin', import.meta.url)),
  // .env.local（VITE_SUPABASE_URL など）はリポジトリの一番上から読む
  envDir: fileURLToPath(new URL('.', import.meta.url)),
  // ロゴなどは一般向けのアプリと同じ public/ を使う
  publicDir: fileURLToPath(new URL('./public', import.meta.url)),
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5174 },
  build: { outDir: fileURLToPath(new URL('./dist-admin', import.meta.url)), emptyOutDir: true },
});
