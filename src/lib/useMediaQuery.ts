import { useEffect, useState } from 'react';

/** メディアクエリに一致しているかを返す（画面幅の変化に追従） */
export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

/** スマホ幅（styles.css のレスポンシブ境界と同じ 900px） */
export const NARROW = '(max-width: 900px)';
