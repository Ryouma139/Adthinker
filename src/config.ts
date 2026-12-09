/**
 * 機能の公開スイッチ。false の機能は「準備中」の案内を表示する（コードは残してある）。
 * - ocr: 今の OCR はダミー（決まった文章を返す）。本物のエンジンをつないだら true に
 * - community: 投稿がこのブラウザ内にしか保存されない。サーバーと認証を用意したら true に
 */
export const FEATURES = {
  ocr: false,
  community: false,
} as const;
