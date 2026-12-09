import { StoreProvider, useStore } from '@/store/store';
import { useRoute } from '@/lib/router';
import { Sidebar } from '@/components/Sidebar';
import { QuickCapture } from '@/components/QuickCapture';
import { ReadingAutofill } from '@/components/ReadingAutofill';
import { Icon } from '@/components/Icon';
import { HomeScreen } from '@/screens/HomeScreen';
import { NotesScreen } from '@/screens/NotesScreen';
import { GraphScreen } from '@/screens/GraphScreen';
import { AnalyzeScreen } from '@/screens/AnalyzeScreen';
import { LyricsScreen } from '@/screens/LyricsScreen';
import { OcrScreen } from '@/screens/OcrScreen';
import { CommunityScreen } from '@/screens/CommunityScreen';
import type { RouteKey } from '@/types/domain';
import { FEATURES } from '@/config';
import { ComingSoon } from '@/components/ComingSoon';
import { AiConsentDialog } from '@/components/AiConsentDialog';
import { AiNotice } from '@/components/AiNotice';
import { AdminScreen } from '@/screens/AdminScreen';

const SCREENS: Record<RouteKey, () => JSX.Element> = {
  home: HomeScreen,
  notes: NotesScreen,
  graph: GraphScreen,
  analyze: AnalyzeScreen,
  lyrics: LyricsScreen,
  ocr: () =>
    FEATURES.ocr ? (
      <OcrScreen />
    ) : (
      <ComingSoon icon="ocr" title="手書き取り込み" lead="ノート・付箋・ホワイトボードを撮るだけで、文字にしてメモへ。"
        plans={['写真から手書き文字を読み取ってメモにする', '読み取った文章からキーワードを見つけて、つながりに加える', '読み間違いはその場で直してから保存']} />
    ),
  community: () =>
    FEATURES.community ? (
      <CommunityScreen />
    ) : (
      <ComingSoon icon="community" title="コミュニティ" lead="好きな言葉とリリックを分かち合う場所。"
        plans={['好きな言葉・リリック・質問を投稿して、ほかの人と共有する', '気に入った言葉を自分のリリック集に保存する', '日本語から公開し、英語・中国語は後日']} />
    ),
  admin: AdminScreen,
};

function Shell() {
  const route = useRoute();
  const { state, dispatch } = useStore();
  const Screen = SCREENS[route];
  return (
    <div className={`app ${state.focusMode ? 'focus' : ''}`}>
      {!state.focusMode && <Sidebar route={route} />}
      <main className="main">
        {state.focusMode && (
          <button className="focus-exit" onClick={() => dispatch({ type: 'ui/focus', value: false })}>
            <Icon name="focus" size={14} /> 集中モード中 — 解除
          </button>
        )}
        <Screen />
      </main>
      <QuickCapture />
      <ReadingAutofill />
      <AiConsentDialog />
      <AiNotice />
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  );
}
