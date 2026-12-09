import type { OcrProvider } from '@/types/domain';

/**
 * 開発用のモック OCR。
 * 本番では tesseract.js（端末内処理・プライバシー重視）または
 * Cloud Vision / Azure Read（手書き精度重視）の実装に差し替える。
 *
 *   import Tesseract from 'tesseract.js';
 *   export const tesseractProvider: OcrProvider = {
 *     name: 'tesseract.js',
 *     async recognize(img, onProgress) {
 *       const r = await Tesseract.recognize(img, 'jpn+eng', {
 *         logger: (m) => m.status === 'recognizing text' && onProgress?.(m.progress),
 *       });
 *       return { text: r.data.text, confidence: r.data.confidence / 100 };
 *     },
 *   };
 */
export const mockOcrProvider: OcrProvider = {
  name: 'Mock OCR',
  recognize(_image, onProgress) {
    return new Promise((resolve) => {
      let p = 0;
      const timer = setInterval(() => {
        p = Math.min(1, p + 0.12);
        onProgress?.(p);
        if (p >= 1) {
          clearInterval(timer);
          resolve({
            text:
              '脳の主な領域と機能\n' +
              '・大脳、小脳、脳幹にはそれぞれ役割がある。\n' +
              '・前頭前野は集中や計画を担当する。\n' +
              'これらが協力して、知覚・記憶・運動をコントロールしている。',
            confidence: 0.91,
          });
        }
      }, 180);
    });
  },
};
