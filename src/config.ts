import { cloudConfigured } from './lib/sync';

/**
 * 機能の公開スイッチ。false の機能は「準備中」の案内を表示する（コードは残してある）。
 * - ocr: 今の OCR はダミー（決まった文章を返す）。本物のエンジンをつないだら true に
 * - community: 投稿は Supabase に保存する。クラウド同期（接続情報）を設定したときだけ使える
 */
export const FEATURES = {
  ocr: false,
  community: cloudConfigured,
} as const;
