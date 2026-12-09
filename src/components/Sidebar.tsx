import type { RouteKey } from '@/types/domain';
import { useStore } from '@/store/store';
import { navigate } from '@/lib/router';
import { Icon, type IconName } from './Icon';
import { FEATURES } from '@/config';
import { SettingsDialog } from './SettingsDialog';
import { useState } from 'react';

const NAV: { key: RouteKey; label: string; icon: IconName; hint: string }[] = [
  { key: 'home', label: 'ホーム', icon: 'home', hint: '今日の頭の中' },
  { key: 'notes', label: 'メモ', icon: 'note', hint: 'メモを可視化' },
  { key: 'graph', label: 'つながり', icon: 'graph', hint: 'キーワードのノード' },
  { key: 'analyze', label: '書き出し分析', icon: 'analyze', hint: '文章からキーワード' },
  { key: 'lyrics', label: 'リリック集', icon: 'lyrics', hint: '自分だけの単語帳' },
  { key: 'ocr', label: '手書き取り込み', icon: 'ocr', hint: '紙からOCR' },
  { key: 'community', label: 'コミュニティ', icon: 'community', hint: '言葉を分かち合う' },
];

export function Sidebar({ route }: { route: RouteKey }) {
  const { state, dispatch, sync } = useStore();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const inbox = state.notes.filter((n) => n.inbox).length;
  const tags = [...new Set(state.notes.flatMap((n) => n.tags))].slice(0, 8);

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark" />
        <div>
          <div className="brand-name">ADThinker</div>
          <div className="brand-sub">思考を、見える形に</div>
        </div>
      </div>

      <button className="capture-btn" onClick={() => dispatch({ type: 'ui/capture', value: true })}>
        <Icon name="plus" />
        <span>思いついたら放り込む</span>
        <kbd>Ctrl K</kbd>
      </button>

      <nav className="nav">
        {NAV.map((n) => (
          <button
            key={n.key}
            className={`nav-item ${route === n.key ? 'active' : ''}`}
            onClick={() => navigate(n.key)}
            title={n.hint}
          >
            <Icon name={n.icon} />
            <span>{n.label}</span>
            {n.key === 'notes' && inbox > 0 && <span className="badge">{inbox}</span>}
            {((n.key === 'ocr' && !FEATURES.ocr) || (n.key === 'community' && !FEATURES.community)) && <span className="soon">準備中</span>}
          </button>
        ))}
      </nav>

      <div className="side-section">
        <div className="side-title">タグ</div>
        <div className="chip-wrap">
          {tags.map((t) => (
            <span key={t} className={`chip chip-${tagHue(t)}`}>#{t}</span>
          ))}
        </div>
      </div>

      <div className="side-foot">
        {sync.role && (
          <button className={`ghost ${route === 'admin' ? 'on' : ''}`} onClick={() => navigate('admin')}>
            <Icon name="shield" /> 管理
          </button>
        )}
        <button className="ghost" onClick={() => setSettingsOpen(true)}>
          <Icon name="inbox" /> データと設定
        </button>
        <button className={`ghost ${state.focusMode ? 'on' : ''}`} onClick={() => dispatch({ type: 'ui/focus' })}>
          <Icon name="focus" /> 集中モード
        </button>
      </div>
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
    </aside>
  );
}

const HUES = ['green', 'orange', 'pink', 'blue', 'violet'] as const;
export function tagHue(tag: string): (typeof HUES)[number] {
  let h = 0;
  for (const c of tag) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}
