import { useEffect, useState } from 'react';
import type { RouteKey } from '@/types/domain';

const ROUTES: RouteKey[] = ['home', 'notes', 'graph', 'analyze', 'lyrics', 'ocr', 'community', 'admin'];

function parse(): RouteKey {
  const h = location.hash.replace(/^#\/?/, '') as RouteKey;
  return ROUTES.includes(h) ? h : 'home';
}

/** 依存を増やさないための最小ハッシュルーター */
export function useRoute(): RouteKey {
  const [r, setR] = useState<RouteKey>(parse);
  useEffect(() => {
    const on = () => setR(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}

export function navigate(r: RouteKey) {
  location.hash = `/${r}`;
}

export function relativeTime(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return 'たった今';
  if (diff < 3600) return `${Math.floor(diff / 60)}分前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}時間前`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}日前`;
  return new Date(iso).toLocaleDateString('ja-JP');
}
