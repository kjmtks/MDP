# MDP の日本語の UI — 訳語と書き方

`src/i18n/locales/ja/*.json` を書くときの決まり．キーは英語の原文（そのまま），値が日本語．

## 書き方

- 句読点は「，」「．」（作者の書き方）．「、」「。」は使わない．
- 文（説明，ヒント，メッセージ）は「です・ます」で終え，「．」を付ける．英語の原文が文でない（見出し，ボタン，項目名）ときは「．」を付けない．
- ボタンとメニューは動詞の終止形か名詞: Save → 保存，Open → 開く，Add comment… → コメントを追加…（ダイアログを開く項目の「…」は残す）．
- 和文と英数字（語，数，記号，`{placeholder}`）の間には半角の空白を入れる: 「PDF を書き出す」「{n} 枚のスライド」「AI の作業」．ただし括弧と句読点の隣には入れない．
- 括弧は全角の（）．引用は「」（英語の “…” や "…" も「」に）．コロンは全角の「：」．
- ダッシュ（ — ）は使わず，文を分けるか「：」「（）」で言い換える．
- `{name}` などの差し込みは一字も変えずにすべて残す（順序は日本語に合わせて動かしてよい）．`<0>…</0>`，`<1/>` のタグも同じ数だけ残し，中の語は訳してよい（コードや指示の名前は訳さない）．
- キーボードのキー（Ctrl+S，Esc，Shift），ファイルの名前と拡張子，指示（`@script`，`[[look: …]]`），MCP のツール名（`add_review`），`claude -p`，製品名（MDP，KaTeX，Markdown，Claude Code，VS Code，VOICEVOX，Irodori-TTS，OpenAI，Web Speech）は訳さない．
- 直訳調にしない．英語の構文（"A, not B" や長い修飾）をなぞらず，日本語として自然な順に組み直す．同じ意味なら短い方を選ぶ．
- 長音: サーバー，ユーザー，フォルダ，パラメータ，コンピュータ，ブラウザ，エディタ，ヘッダー，フッター，マーカー，プレーヤー，ビューア，カテゴリ，ライブラリ，ディレクトリ，メモリ，エントリ，フィルタ，レイヤー，スライダー，モニター．

## 訳語

| 英語 | 日本語 |
|---|---|
| deck | デッキ |
| slide / page (printed number) | スライド / ページ（p.3 は「p.3」のまま） |
| cover | 表紙 |
| hidden (slide) | 非表示（のスライド） |
| slideshow | スライドショー |
| presenter view | 発表者ツール |
| output window | 出力ウィンドウ |
| script (`@script`) | 台本 |
| notes (`@note`) | ノート |
| narration / narrated auto-play | 読み上げ / 読み上げの自動再生 |
| auto-play | 自動再生 |
| narrator / voice | 読み上げ（の声） / 声 |
| TTS server | 読み上げサーバー |
| subtitles / captions | 字幕 |
| focus cue | 注目の指示 |
| ink | インク |
| build (in-slide step) | ビルド |
| transition | トランジション |
| effect | 効果 |
| module | モジュール |
| theme | テーマ |
| template / snippet | テンプレート / スニペット |
| export | 書き出す / 書き出し |
| import | 読み込む |
| workspace | ワークスペース |
| link (`.mdplink`) | リンク |
| bookmark | ブックマーク |
| Explorer / Thumbnails / Preview | エクスプローラー / サムネイル / プレビュー |
| editor | エディタ |
| settings / appearance / shortcut | 設定 / 外観 / ショートカット |
| author profile | 作者のプロフィール |
| assets / official assets | アセット / 公式アセット |
| glossary / reading / ruby | 用語集 / 読み / ルビ |
| rehearsal | リハーサル |
| recording | 録画（音声だけなら録音） |
| timer | タイマー |
| review / finding / comment | レビュー / 指摘 / コメント |
| reviewer / reviser (AI agents) | 査読役 / 改訂役 |
| snapshot / changes / put back | スナップショット / 変更 / 元に戻す |
| persona / audience persona / presenter persona | ペルソナ / 聴衆ペルソナ / 発表者ペルソナ |
| target (expected satisfaction) | 期待値（above target → 期待を上回る，below target → 期待に届かない） |
| satisfaction / comfort / mastery | 満足度 / 話しやすさ / 習熟度 |
| briefing | ブリーフィング |
| story / story graph / main line / node | ストーリー / ストーリーグラフ / 本筋 / ノード |
| step (of a story's route: one node, numbered in the deck's order) / route / story sheet / side path / branch (slides off the route) | ステップ / 道筋 / 筋書き / 枝 / 脇道 |
| beat (the story's old form, before steps) | 段（古い形を言うときだけ） |
| the phases of making a deck (knowledge graph, tagging, route, slide plan, slides, trial and error) | 名前（知識グラフ / タグ付け / 道筋 / スライド計画 / スライド / 試行錯誤）で言う．道筋の「ステップ」と呼ばない |
| tag (what a deck does with a node) / its kinds goal, include, review, known / a kind of the deck's own | タグ / ゴール，含める，おさらい，既知 / デッキ独自の種類（"Review" は文脈 `tag kind` で「おさらい」．パネルの Review は「レビュー」） |
| keywords (a graph node's own `tags` field) | キーワード（デッキのタグと区別する） |
| a step's plan / care (light, normal, careful) / additions / the deck's time | 計画 / 丁寧さ（軽く，ふつう，丁寧） / 追加 / デッキの時間 |
| tag check / plan check / the lectures before | タグのチェック / 計画のチェック / 前の回 |
| knowledge graph / relation (an edge, named in free words) / level (1 = the trunk) / line / head | 知識グラフ / 関係 / 階層（1 が幹） / 線 / 矢じり |
| strategy | ストラテジ |
| paradigm / slide paradigm | パラダイム / スライドパラダイム |
| skill / slide skill | スキル / スライドスキル |
| Slide Plan (panel) | スライド計画 |
| Checks (panel) / check | チェック |
| AI Jobs (panel) / job | AI の作業 / 作業 |
| queued / running / done / failed / cancelled | 待機中 / 実行中 / 完了 / 失敗 / 取り消し |
| run (a strategy, claude -p) | 実行 |
| effort (claude -p) | 推論の強さ |
| thinking | 思考 |
| transcript | やり取りの記録 |
| subscription | サブスクリプション |
| turns / tokens | ターン / トークン |
| answers (`@answer`) / handout | 解答 / 配付資料 |
| remote / connect / channel / token | リモート / 接続 / チャネル / トークン |
| edit layout (mode) | レイアウト編集 |
| pen / eraser / highlighter / laser pointer | ペン / 消しゴム / 蛍光ペン / レーザーポインター |
| font | フォント |
| image alias | 画像の別名 |
| library | ライブラリ |
| SSH bastion / host key / fingerprint | SSH の踏み台 / ホスト鍵 / フィンガープリント |
| password / passphrase | パスワード / パスフレーズ |
| offline cache | オフラインのキャッシュ |
| Cancel / OK / Close | キャンセル / OK / 閉じる |
| Save / Delete / Remove (from a list) | 保存 / 削除 / 外す |
| Rename / Revert / Undo / Redo | 名前を変更 / 元に戻す / 元に戻す / やり直す |
| Copy / Copied / Paste | コピー / コピーしました / 貼り付け |
| Add / Edit / New / Open | 追加 / 編集 / 新規（New skill → 新しいスキル） / 開く |
| Show / Hide | 表示 / 隠す |
| Browse… / Loading… / Saving… | 参照… / 読み込み中… / 保存中… |
| Error / Warning | エラー / 警告 |
| Try again / Not now / Keep / Discard | もう一度試す / 今はしない / 残す / 破棄 |
