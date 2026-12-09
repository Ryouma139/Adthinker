# Cloudflare で公開する（GitHub に push すると自動で公開）

## 構成

```text
GitHub（main に push）──▶ Cloudflare Workers Builds（npm run build → wrangler deploy）
                                   │
https://adthinker.<あなたのサブドメイン>.workers.dev
 ├ /api/ai/*  → Worker（worker/index.ts → server/handler.ts）：Claude を呼ぶ・上限を確かめる・使用量を記録
 └ それ以外    → 画面（dist/）
```

- 1 つの Cloudflare Worker で、画面と AI の窓口の両方を配る（同じドメインなので CORS の設定は不要）
- 本番では Claude のキーと上限の確認が**両方そろっていないと AI を止める**（上限なしで公開されないように）

### 2 種類の変数（置き場所が違う）

| 種類 | 名前 | 入れる場所 | 性質 |
|---|---|---|---|
| ビルド用の変数 | `VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY` | Worker → Settings → **Build** → Variables and secrets | ビルドのときに画面の JS に埋め込まれる。公開して構わない値 |
| 実行時のシークレット | `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、`ANTHROPIC_API_KEY` | Worker → Settings → **Variables and Secrets**（種類は Secret） | Worker が動くときだけ渡る。ビルド成果物にもリポジトリにも入らない |

ビルド用の変数を変えたら、もう一度ビルドが必要（push するか、ダッシュボードから再デプロイ）。シークレットは変えるとすぐ反映される。

## 初回の手順（Cloudflare のダッシュボード）

### 1. リポジトリをつなぐ

1. https://dash.cloudflare.com → **Workers & Pages** → **Create** → **Import a repository**
2. GitHub を連携し、`Ryouma139/Adthinker` を選ぶ
3. 設定

   | 項目 | 値 |
   |---|---|
   | Project name | `adthinker`（`wrangler.jsonc` の `name` と同じにする） |
   | Production branch | `main` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |
   | Root directory | （空のまま） |

4. 同じ画面の **Build variables**（または作成後の Settings → Build → Variables and secrets）に追加
   - `VITE_SUPABASE_URL` = Supabase の Project URL
   - `VITE_SUPABASE_ANON_KEY` = Supabase の公開用キー（`sb_publishable_…`）
5. **Deploy** を押す。終わると公開 URL（`https://adthinker.….workers.dev`）が表示される

### 2. 実行時のシークレットを入れる

Worker → **Settings** → **Variables and Secrets** → **Add**（Type は **Secret**）

| 名前 | 値 |
|---|---|
| `SUPABASE_URL` | `VITE_SUPABASE_URL` と同じ |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase の secret キー（`sb_secret_…`） |
| `ANTHROPIC_API_KEY` | Claude の API キー（https://platform.claude.com/settings/keys で作成）。本番では `ant auth login` は使えない |

手元から入れる場合は `npx wrangler secret put <名前>` でもよい（値は聞かれたときに貼り付ける）。

### 3. Supabase にその URL を登録する

Supabase の **Authentication → URL Configuration**:

- **Site URL**: 公開 URL（メールのリンクの戻り先になる）
- **Redirect URLs**: 公開 URL と `http://localhost:5173`（開発用）の両方

## 管理サイト（一般向けとは別のサイト）

管理画面は一般向けのアプリに含めず、別の Worker（`adthinker-admin`）として公開する。

```text
https://adthinker-admin.<あなたのサブドメイン>.workers.dev   ← Cloudflare Access（許可したメールの人だけ）
 └ 管理画面（admin/ → dist-admin/）：Supabase に直接つなぐ。AI の窓口は持たない
```

- 一般向けのアプリには、管理画面のプログラム（通報の対応・利用停止・AI の集計など）は入らない
- 管理サイトは匿名ログインをしない。登録済みのメールアドレスに届くリンクでだけ入れる
- 守りは 3 段: ① Cloudflare Access（入口）② ロールの確認（画面）③ Supabase の RLS（データ。これが本当の守り）

### 初回の手順

1. **Workers & Pages → Create → Import a repository** で、同じ `Ryouma139/Adthinker` をもう一度選ぶ

   | 項目 | 値 |
   |---|---|
   | Project name | `adthinker-admin`（`wrangler.admin.jsonc` の `name` と同じにする） |
   | Production branch | `main` |
   | Build command | `npm run build:admin` |
   | Deploy command | `npx wrangler deploy -c wrangler.admin.jsonc` |
   | Root directory | `/` |

2. **ビルド用の変数**に `VITE_SUPABASE_URL` と `VITE_SUPABASE_ANON_KEY` を入れる（一般向けと同じ値）。実行時のシークレットは不要
3. **Cloudflare Access を付ける**: Worker → **Settings → Domains & Routes** → `workers.dev` の行の **Enable Cloudflare Access** を押し、表示されるポリシーの設定で、許可するメールアドレス（管理者・モデレーター）だけを入れる
4. **Supabase の Redirect URLs** に `https://adthinker-admin.<サブドメイン>.workers.dev/**` を追加する（ログインのリンクの戻り先）

### 手元で動かす

```powershell
npm run dev:admin   # http://localhost:5174
```

Supabase の Redirect URLs に `http://localhost:5174/**` も入れておく。

## 2 回目以降

`main` に push するだけ。ビルドの様子とログは Worker → **Deployments** で見られる。

- ビルドが失敗したら、その push は公開されない（前の版が動き続ける）
- 手元で確かめるだけなら `npm run deploy:check`（ビルドして、アップロードせずに止まる）
- 手元から直接公開する場合は `npm run deploy`（`.env.local` の値でビルドされる）

## 公開する前に確かめること

- [ ] 管理画面の AI の上限が意図した値になっている（全員の合計の上限が最後の歯止め）
- [ ] Claude Console で、組織の月の利用上限（spend limit）も設定しておく（アプリの上限とは別の、二重の歯止め）
- [ ] 利用規約・プライバシーポリシー（クラウド保存・AI への送信・コミュニティの公開について）

## 公開後に検討すること

- **匿名ログインの悪用対策**: 誰でも匿名アカウントを作れるので、Supabase の CAPTCHA（Cloudflare Turnstile に対応）を有効にする。Supabase 側にも IP ごとの回数制限がある
- **独自ドメイン**: Worker → Settings → Domains & Routes で付けられる。付けたら Supabase の URL 設定も変える
- **プレビュー**: main 以外のブランチに push すると、別の URL でプレビューを作れる（Settings → Build → Branch control）
