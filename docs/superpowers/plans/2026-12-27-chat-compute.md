# チャット計算の実装計画

設計: `docs/superpowers/specs/2026-12-27-chat-compute-design.md`

共通の制約: 依存パッケージを足さない。Python は標準ライブラリだけ。使う Action はコミットで固定。有料の資源に切り替えない。

- [x] **1. エンジンに入力値を渡す** — `fabric/engine.py`: `--params JSON` を計算ファイルの `configure(params)` に渡し、計画の指紋と報告書に含める。`solve` は1台で最後まで計算する。試験: 入力が違う分割を混ぜると拒否する。
- [x] **2. 計算ファイル** — `fabric/jobs/optimize.py`、`simulate.py`。試験: 総当たりの答えと一致、割れない問題、証明が終わらない問題、変動0の積立が公式と一致、Ising の最小解が最良の組合せと一致。
- [x] **3. ワークフロー** — `fabric.yml` に `params` と `request` を足す。`request` は実行を見つけるための番号で、実行名に入れる。
- [x] **4. 計画と送信** — `lib/compute.js`（依頼文→札、値の検査、GitHub への送信・状況・中止・結果）、`api/compute.js`、`api/quick.py`。試験: AIの答えを信用しない検査、名前が送信内容に出ない、二重実行の拒否、検算落ちの扱い。
- [x] **5. 画面** — `public/chat.html`: 札、進み具合、閉じた後の再開、18台への切り替え、Ising のコピー。
- [ ] **6. 部品の委任** — agent-runner に Ising→OpenQASM 変換を依頼する。許可リストの反映が前提。

確かめること: AI が JSON 以外を返す、数字に小数やマイナスが混じる、GitHub の鍵がない、実行中に画面を閉じる、すぐ計算が使えない。
