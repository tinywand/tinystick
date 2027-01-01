# Cloudflare Workers + D1（SQLite） 1からの導入手順書

この手順書では、Cloudflare を初めて触る方向けに **D1 データベース作成 → SQL実行 → Workers デプロイ → 掲示板接続** までを順番に解説します。

> **SQL についての注意**
> - SQL ファイルは `bbs/worker/schema.sql` にだけ保存しており、公開掲示板の画面には一切表示していません。
> - `schema.sql` にはパスワードや秘密鍵は一切含まれていません。秘密情報はすべて手順 4 の **Secrets（暗号化環境変数）** で設定します。

---

## 手順 1：Cloudflare アカウントを作成する（無料）

1. https://dash.cloudflare.com/sign-up を開き、メールアドレスとパスワードでアカウントを作成します（クレジットカード登録不要の Free プランでOKです）。
2. 登録メールの認証リンクをクリックして、管理画面（ダッシュボード）に入ります。

---

## 手順 2：D1 データベースを作成する

### 画面（ブラウザ）で作る方法（初心者におすすめ）
1. 左メニューから **Storage & Databases**（または **Workers & Pages**）→ **D1 SQL Database** を開きます。
2. **Create**（作成）ボタンをクリックします。
3. データベース名に `tinywand-bbs-db` と入力し、リージョンは **Automatic**（または **Asia-Pacific (APAC)**）を選んで **Create** を押します。
4. 作成されたデータベース画面の上部にある **Database ID**（英数字とハイフンのUUID）をコピーしておきます。

---

## 手順 3：D1 に SQL（テーブルと初期板）を実行する

Cloudflare D1 は **SQLite** ベースのデータベースです。次の **方法A（ブラウザ）** か **方法B（コマンド）** のどちらか一方を実行します。

### 方法 A：ブラウザの D1 Console から実行する（一番簡単）
1. 手順 2 で作成した `tinywand-bbs-db` の管理画面を開き、上部の **Console** タブをクリックします。
2. リポジトリ内の `bbs/worker/schema.sql` をエディタで開き、中身をすべてコピーして Console に貼り付けます。
3. **Execute**（実行）ボタンを押します。
   - ※ `CREATE TABLE IF NOT EXISTS` と `INSERT OR IGNORE` を使っているため、万が一2回実行しても既存データは消えず、エラーにもなりません。
4. 確認のため、Console で以下を実行して6つの初期板が表示されれば成功です！
   ```sql
   SELECT slug, category, title, default_name FROM boards ORDER BY sort_order;
   ```
   - `livejupiter`（なんでも実況J）
   - `news4vip`（VIP）
   - `kiriban`（キリバン報告）
   - `request`（要望）
   - `bugreport`（エラー報告）
   - `errorlog`（ログ）

### 方法 B：手元のターミナル（Wrangler CLI）から実行する
```bash
cd bbs/worker
npm install
npx wrangler login
npx wrangler d1 execute tinywand-bbs-db --remote --file=./schema.sql
```

---

## 手順 4：Worker の設定とデプロイ

1. `bbs/worker/wrangler.toml` を開き、`database_id` を手順 2 でコピーした ID に書き換えます：
   ```toml
   [[d1_databases]]
   binding = "DB"
   database_name = "tinywand-bbs-db"
   database_id = "ここにあなたのDatabase IDを貼る"
   ```
   本番運用時は `ALLOWED_ORIGINS` もあなたの公開ドメイン（例: `"https://tinywand.github.io"`）に絞っておくとより安全です。

2. ターミナルで `bbs/worker` に移動して依存ツールを入れ、Cloudflare にログインします：
   ```bash
   cd bbs/worker
   npm install
   npx wrangler login
   ```
   ブラウザが開くので **Allow** を押して認証します。

3. **秘密情報（Secrets）を3つ登録します**（Git には保存されず、Cloudflare 側に暗号化保存されます）：
   ```bash
   # ① 管理画面（bbs/admin.html）のログインパスワード（自分で好きな強いパスワードを入力）
   npx wrangler secret put ADMIN_PASSWORD

   # ② 日替わりIDとIPハッシュ生成用の秘密文字列（ランダムな長い英数字を入力）
   npx wrangler secret put ID_SECRET

   # ③ 名前欄「#キー」で「管理人 ★」を出すためのキャップキー（任意・好きな秘密文字列）
   npx wrangler secret put ADMIN_CAP_KEY
   ```

4. デプロイします：
   ```bash
   npm run deploy
   ```
   成功すると、以下のような URL が表示されます：
   ```text
   https://tinywand-bbs-worker.あなたのサブドメイン.workers.dev
   ```

5. ブラウザで `https://tinywand-bbs-worker.あなたのサブドメイン.workers.dev/api/health` を開き、
   `{"ok":true,"service":"tinywand-bbs",...}` が返ってくればバックエンド完成です！

---

## 手順 5：フロントエンド（`bbs/`）と接続する

1. `bbs/js/config.js` を開き、`API_BASE_URL` に手順 4 の URL を設定します：
   ```js
   API_BASE_URL: "https://tinywand-bbs-worker.あなたのサブドメイン.workers.dev",
   ```
2. 変更をコミット・プッシュ（または静的サーバーで確認）して、`bbs/` を開きます。
3. 左メニュー（BBSMENU）に6つの板が表示されれば完了です！

---

## よく使う D1 操作コマンド（チートシート）

- **ローカル環境だけでテスト起動する**（本番DBを汚さずに確認）：
  ```bash
  cd bbs/worker
  npm run db:local
  npm run dev
  ```
- **本番D1の中身を少し確認する**：
  ```bash
  npx wrangler d1 execute tinywand-bbs-db --remote --command "SELECT id, board_slug, title, res_count FROM threads ORDER BY id DESC LIMIT 10;"
  ```
- **管理人パネルを開く**：
  `bbs/admin.html` にアクセスし、手順 4 で設定した `ADMIN_PASSWORD` でログインします。
  - 板の追加・編集
  - レスの「あぼーん」「透明あぼーん」「復元」
  - スレのロック・dat落ち・削除
  - NGワード登録・IPアク禁・キャップ発行

---

## 他ページから「ログ」板へエラーを自動送信したい場合（任意）

他ページ（例: `transfer/` など）で発生したエラーも自動で `ログ` 板に記録したい場合だけ、対象ページの `<head>` や `</body>` 前に以下を1行追加してください（不要なら追加不要です）：

```html
<script src="/bbs/error-reporter.js" data-source="transfer" data-api="https://tinywand-bbs-worker.あなたのサブドメイン.workers.dev" defer></script>
```

---

## 将来 `bbs/` を切り離す方法

1. `bbs/` フォルダを丸ごと移動または削除する
2. `index.html` の `bbs/` へのリンクを削除する
（他のフォルダに依存コードは一切置いていないため、これだけで完全に分離できます。）
