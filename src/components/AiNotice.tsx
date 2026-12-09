import { useEffect, useState } from 'react';
import { onAiNotice } from '@/lib/ai';

/** AI の利用上限などのお知らせを、画面の下に数秒だけ出す（刺激を抑えるため 1 件ずつ・自動で消える） */
export function AiNotice() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onAiNotice((m) => {
      setMessage(m);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(null), 7000);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);
  if (!message) return null;
  return (
    <div className="ai-notice" role="status" onClick={() => setMessage(null)}>
      {message}
    </div>
  );
}
