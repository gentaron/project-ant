# RELAY チャット

`/chat.html` で話す。無料のレーンを順に使い、混雑・制限・遅延・切断のときは、同じ返事の続きを次のレーンが書く。

## レーンの順番

1. Google（gemini-4-hydrogen → gemini-3.8-flash。考えてから答えるので、出だしまで1分ほどかかることがある。無料枠は1日20回ほど）
2. OpenRouter の GLM 5.3（無料版は2027年1月7日まで）、次に INTELLECT-4（無料版）。提供が終わったものは1日休ませて飛ばす
3. Groq（qwen3.8-27b → gpt-oss-120b → gpt-oss-20b。枠はモデルごと）
4. Cloudflare Workers AI（gemma-4-26b）
5. OpenRouter（openrouter/free）
6. 自分のCPU（GSQ → Neutrino-2）

短いあいさつは gpt-oss-20b から。計算の読み取りと結果の解説は Groq から始め、Google と GLM の回数を質問のために残す。

設定したレーンだけが並ぶ。「自分のCPUだけ」を選ぶと、会話は外部に出ない。

## 切り替えのきまり

- 残り枠を応答ヘッダーで見て、断られる前に次へ移る。429 は `retry-after` のあいだ休ませる。
- 最初の応答か途中の応答が止まったら、時間で見切って次へ移る。
- 途中で切れたら、書けたところまでを次のモデルに渡し、重なりを削ってつなぐ。最初から書き直してきたら置き換える。
- 全レーンが休憩中でも、25秒以内に戻るなら1回だけ待つ。
- 休憩の記録はサーバーの1インスタンス内だけ。消えても、断られる要求が1回増えるだけ。

## お金の歯止め

- Groq: 1日の上限ヘッダーが100を超えるか、ないとき、課金ありとみなして全Groqレーンを24時間止める（最初の1要求は送られる）。支払い方法を登録しないこと。
- Google: 課金を設定していないプロジェクトのキーだけを使う。課金ありかどうかは応答から見分けられないので、課金を付けたら `GEMINI_FREE_ONLY` を消す。
- Cloudflare: Workers Free のアカウントだけで使う。枠を超えた要求はエラーになる。Workers Paid では超過分が課金されるので、`CLOUDFLARE_FREE_ONLY` を設定しない。
- OpenRouter: 上限0・使用0のキーであることを確かめてから送り、価格上限0を付ける。
- `RELAY_INFERENCE_ENABLED` を消して再デプロイすると、外部レーンは全部止まる。

`/api/inference` の台帳方式とは別の仕組みで、このチャットの利用は台帳に載らない。同じキーを使うと枠を分け合う。

## 安全

- トークンを入れるのは最初の1回だけ。以後は HttpOnly・Secure・SameSite=Strict の署名付きCookie（30日）。`RELAY_INFERENCE_TOKEN` を変えると全端末がログアウトする。
- 書き込み要求は同一オリジンだけ。プレビュー環境では動かない。
- 秘密鍵やAPIキーらしい文字列を含む会話は外部に送らない（形で見分けるので、すべては見つけられない）。
- Google の無料枠に送った会話は、Google の製品改善に使われ、人が読むこともある。私的な話は「自分のCPUだけ」で。
- 返事は文字としてだけ描画する。上流のエラー本文と会話はサーバーに記録しない。
- 会話はブラウザの localStorage に平文で残る。共用の端末では「会話をすべて消す」を使う。

## 設定（Vercel の Production 環境変数）

| 変数 | 内容 |
|---|---|
| `RELAY_INFERENCE_TOKEN` | ログイン用。無作為の32文字以上 |
| `RELAY_INFERENCE_ENABLED` | `true` |
| `GEMINI_API_KEY`, `GEMINI_FREE_ONLY` | 課金なしのプロジェクトで作ったキーと `true` |
| `GROQ_API_KEY`, `GROQ_FREE_ONLY` | キーと `true` |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN`, `CLOUDFLARE_FREE_ONLY` | Workers AI のテンプレートで作ったトークン（Read と Edit）と `true` |
| `OPENROUTER_API_KEY` | 上限0のキー。`RELAY_OPENROUTER_ALLOW_LOGGING=true` で、入力を保存しうる提供元も許す |
| `RELAY_GSQ_URL` / `_TOKEN` / `_FREE_ONLY`、`RELAY_NEUTRINO_…` | 自分のCPU。HTTPS のオリジン、32文字以上のトークン、`true` |

## 手元で動かす

Node 22 以上で `node relay-chat.js` → <http://127.0.0.1:8787/chat.html>。1人用で、8787番を外に公開しない。
モデルも一緒に起動するなら、`RELAY_D1_FILE`・`RELAY_GSQ_FILE`・`RELAY_NEUTRINO_FILE` に重みの絶対パスを入れて `node cpu-pool.js`（llama-server と fermion-research が必要。Relay は重みをダウンロードしない）。
