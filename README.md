# RELAY — 計算資源コントロール

無料枠の計算資源をまとめて見て、大きな計算を何台にも分けて流すためのリポジトリ。画面は <https://relay-compute-gtn.vercel.app>。

## リレードッツに用事を任せる

`/dots.html` はリレードッツ。クラウドの専用パソコンで本物のブラウザを動かし、調べものや入力を代わりにやる。危ない操作の前には必ず聞く。→ [DOTS.md](DOTS.md)

## チャットから計算を頼む

`/chat.html` で「毎月3万円を20年積み立てたら？」「予算10万円で一番いい組合せは？」「この作業を3人に分けて」のように頼む。読み取った数字を確認して押すと計算が始まり、検算に通った答えだけが返る。


- すぐ計算: Relay のサーバーで数秒。18台で計算: 下の分散計算へ送る。どちらも同じ計算ファイルを使う。
- できる計算は `fabric/jobs/optimize.py`（組合せ・割り振り）と `simulate.py`（積立・資産の試算）。最適化には量子向けの Ising 式が付くが、量子の実機には送らない。
- 分散計算を使うには、このリポジトリだけを対象にした GitHub の fine-grained token（Actions: Read and write）を、Vercel の Production 環境変数 `RELAY_GITHUB_TOKEN` に入れる。
- 実行の記録は公開される。送るのは数字だけで、項目の名前と会話は送らない。

## 構成

- `lib/compute.js`、`api/compute.js`: 依頼を計算の入力に直し、値を検査し、分散計算へ送って結果を受け取る。
- `api/quick.py`: 小さい計算をその場で行う。
- `fabric/` と `.github/workflows/fabric.yml`: 分散計算。1つの計算を最大18台（公開リポジトリの標準ランナーで72 vCPU）に分け、検査してから1つの結果に戻す。
- `public/index.html`: 接続監視、使用履歴、経路計画の画面。経路計画はCIの振り分け案を作るだけで、何も送信しない。
- `public/map.html`: 公開リポジトリ全体と、このリポジトリの中身を立体で見る地図。つながりは手で確かめたもの。変えたら同じファイルの表を直す。非公開のものは載せない。
- `api/health.js`、`api/activity.js`: 接続状態と実行履歴の読み取り。
- `api/inference.js`: 無料枠だけの推論。既定で停止。[INFERENCE.md](INFERENCE.md) を参照。
- `commerce.json`: 有料で売るための確認台帳。いまは全部停止。Vercel Hobby と GitHub Actions は販売に使えない。
- `AGENTS.md`: AIに作業させるときの規約。

## 分散計算を使う

Actions の [RELAY fabric](https://github.com/gentaron/project-ant/actions/workflows/fabric.yml) で **Run workflow** を押し、計算ファイル、大きさ、台数を選ぶ。

計算ファイルは Python 1個。標準ライブラリと C コンパイラが使える。

```python
def units(n):                  # 独立に計算できる単位と、重さの目安
    return [{"id": str(i), "cost": 1.0} for i in range(n)]

def run(unit, n, workdir):     # 1単位を計算する。毎回同じ JSON を返すこと
    return int(unit) ** 2

def merge(results, n):         # 全単位をまとめる。ok が True のときだけ成功になる
    return {"ok": len(results) == n, "sum": sum(results.values())}
```

入力が要る計算には `configure(params)` を足す。`params` は `--params` に渡した JSON。ビルドが必要なら `prepare(workdir)` を足す。同じ名前の別拡張子のファイル（`polygon.py` と `polygon.c`）は一緒に扱う。

ほかの公開リポジトリからは次のように呼ぶ。計算はそのリポジトリの実行として記録される。`COMMIT` には、このリポジトリの確認済みコミットを40桁で入れる。

```yaml
jobs:
  compute:
    permissions: { contents: read, id-token: write, attestations: write }
    uses: gentaron/project-ant/.github/workflows/fabric.yml@COMMIT
    with: { job: research/jobs/example.py, size: 12, engine_ref: COMMIT }
```

手元や別のクラウドでも同じエンジンが動く。`python fabric/engine.py run JOB.py --size N --shards S --shard I --out DIR` を台数分実行し、出力を1か所に集めて `merge` する。

## 結果を受け入れる条件

- 全分割と全単位が1回ずつそろい、コード・大きさ・台数から作った計画の指紋が一致する。
- 計算が全部終わってから無作為に選んだ最大8単位を、別のマシンで計算し直して一致する。
- 計算ファイル自身の `merge` が合格を返す。

合格した `report.json` には、どのワークフローのどのコミットで作られたかの署名を付ける。`gh attestation verify report.json --repo gentaron/project-ant` で確かめられる。無作為検査は一部だけなので、計算ファイル側にも検算を入れること。

`fabric/jobs/polygon.py` は、答えが公式で分かっている計算でエンジンを試す受け入れ試験。チャットからは使わない。

## 安全

- 計算コードは、外部通信なし、トークンなし、管理者権限なしの隔離した環境で動く。コードは書き換えられない。
- 使う Action はすべてコミットで固定。権限はジョブごとに必要な分だけ。
- 画面は、配信するスクリプトのハッシュだけを許可する。スクリプトを変えたら `vercel.json` のハッシュも更新する（テストが検出する）。
- 有料の計算資源には切り替わらない。

## 限界

- 1台の制限時間は既定60分、最長350分（`minutes` で指定）。同時20台の枠は自分の全リポジトリで共有するので、2台分を残している。
- [GitHub Actions の追加規約](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features)は、リポジトリのソフトウェアと関係のない用途を禁じている。計算は、そのコードがあるリポジトリの開発・検証として流す。
- GPU は未対応。

## テスト

```sh
node --test test/*.test.js
python3 test/jobs.test.py
```
