/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Supabase のプロジェクト URL（なければクラウド同期は無効） */
  readonly VITE_SUPABASE_URL?: string;
  /** Supabase の anon（公開用）キー。RLS で本人の行しか触れないので、ブラウザに置いてよい */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
