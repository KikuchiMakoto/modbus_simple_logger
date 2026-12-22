# AGENTS.md

このリポジトリで作業するエージェント向けの簡易ガイドです。

## プロジェクト概要

- **React 19 + TypeScript 7 + Vite 8 + Tailwind CSS 4 + shadcn/ui** で構成された Modbus RTU ロガー SPA
- 通信は **Web Serial API**（非対応環境と Android では自前の WebUSB CDC-ACM 実装 `src/modbus/webusbSerial.ts`）。**選択は機能と OS で決め、画面幅やタッチ有無で決めないこと**（`src/modbus/transport.ts` の `selectTransport()`。切断イベントの「どのポートか」判定 `isDisconnectOf()` も同ファイルで、どちらも `tests/transport.test.ts` が検査。旧判定の「タッチ＋幅 768px 以下」は Windows のタッチ PC を WebUSB に落とし、usbser.sys が掴んでいるデバイスを claim できず Connect が失敗していた）
- AI 16ch（HX711 × 8 + ADS1115 × 8）/ AO 8ch（GP8403）のポーリングと制御
- 計測中のプレビューはメモリ上の TypedArray バッファ、保存データは TSV（File System Access API ストリーミング）で扱う
- 自前のゼロ依存プロッタ `src/modbus_simple_plotter/`（WebGL2 インスタンス描画 ＋ Canvas2D フォールバック、M4 間引き・Origami 内包）によるリアルタイムチャート表示
- Web Worker + SharedArrayBuffer による ScriptRunner 機能（**Python**（Pyodide）のみ）
- PWA: Service Worker によるキャッシュとオフラインフォールバック
- Wake Lock API による計測中の画面スリープ抑止

## 主要コマンド

```bash
bun install
bun run dev
bun run build            # typecheck -> vite build
bun run typecheck        # アプリ（src/）
bun run typecheck:launcher   # launcher/ + scripts/ + vite.config.ts（generate-embed の実行後でないと通らない）
bun run test             # tests/（bun:test。純粋関数・偽ポートでの transport 検証）
```

- **`bun run build` は `tsc --noEmit` を先に通す**。vite は型を見ないので、これを外すと型エラーがそのままリリースまで乗る（実際 v7.0 時点で3件乗っていた）
- **tsconfig は2本**。`tsconfig.json` がブラウザ向けの `src/`、`tsconfig.launcher.json` が Bun 向けの `launcher/` / `scripts/` / `vite.config.ts`。グローバルも lib も別物なので分けてある。exe を作る当のコードが長く一度も型チェックされていなかった
- 両方 `noUnusedLocals` / `noUnusedParameters` 有効。未使用の import や変数はビルドを止める

## ディレクトリ構造

```
src/
├── App.tsx                          # UI・計測フロー・ポーリングの中枢（リファクタ済み・カスタムフック使用）
├── main.tsx                         # エントリポイント + SW 登録 + Error Boundary
├── index.css                        # Tailwind + カスタムクラス
├── types.ts                         # 型定義（AiChannel, AoChannel, DataPoint, SerialSettings 等）
├── types/
│   └── modules.d.ts                 # 型定義を持たない依存の宣言
├── constants.ts                     # 一元化された定数（AI_CHANNELS, MAX_POINTS_* 等）
├── modbus/
│   ├── webserialClient.ts           # Web Serial トランスポート + Modbus RTU フレーム送受信
│   ├── frameScan.ts                 # 応答フレーミングの純粋関数（scanModbusFrame）＋ ModbusExceptionError。slaveId/fc/CRC 検証と例外フレーム判定
│   └── transport.ts                 # トランスポート選択（selectTransport: Web Serial / Android と非対応は WebUSB。画面幅で決めない）と切断イベントのポート判定（isDisconnectOf: event.target で判定）
├── modbus_simple_plotter/           # ゼロ依存リアルタイムプロッタ（WebGL2 インスタンス描画 + Canvas2D 軸/フォールバック + M4 間引き/Origami）
│   ├── index.ts                     # 公開エントリポイント
│   ├── plotterRenderer.ts           # ModbusSimplePlotter（WebGL2/Canvas2D 描画・ソフトウェア3D自動回避・軸キャッシュ）
│   ├── axisTicks.ts                 # Linear / Timestamp 軸目盛り生成・paddedRange
│   ├── chartBuffer.ts               # Float64→Float32 ピクセル空間変換・GAP_SENTINEL
│   ├── columnCache.ts               # AxisColumnCache: 表示中の2軸を Float64 列で保持し、追記分だけ差分で埋める（間引きの全走査を DataPoint 経由にしない）
│   └── decimation.ts                # 2D M4 間引き（decimateColumnsM4 が本体、decimate2DM4 は DataPoint 版ラッパ）と Origami 折り畳み（foldDataBufferHalf）
├── pyodideWorker.ts                 # Python(Pyodide) 実行 Worker
├── tsvWriterWorker.ts               # TSV 整形・バッファ・書込み用 Web Worker
├── timerWorker.ts                   # タイマー抑制回避用 Worker（setTimeout/setInterval をワーカースレッドで保持）
├── hooks/
│   ├── useTheme.ts                  # テーマ管理（localStorage 永続化）
│   ├── useChartAxes.ts              # チャート軸設定（8枚ぶんの配列・localStorage 永続化。保存形は `{ chart1..chart8 }`）
│   ├── useScriptRunner.ts           # Pyodide Worker 管理（生成後は保持）+ SAB 先行確保 + タブ永続化
│   ├── useSystemLog.ts              # System Log の購読（useSyncExternalStore）。**App では購読しないこと**（チャートが 10Hz で再描画される）。表示するコンポーネントだけが購読する
│   └── useKeepAwake.ts              # ランチャーへのスリープ抑制要求（exe 限定）。ページ可視時のみ効く Screen Wake Lock を、最小化中も補う
├── components/
│   ├── ChartPanel.tsx               # リアルタイムチャート（X/Y 軸切替、空状態表示、ModbusSimplePlotter ラッパ）。App.tsx が8枚描画（横幅が広いと4列×2段。2段目は既定で Y=`----`）。**Y=`----` ＝折りたたみ**（ヘッダー行だけになり PlotCanvas を作らない＝WebGL コンテキストも持たない）。8枚共通の規則で、別の折りたたみボタン・状態は持たない
│   ├── FooterBar.tsx                # 画面下端固定の唯一のバー（ScriptRunner 状態 → System Log 最新1行のロール表示 → 右端＝実測ポーリング周期）。常設なので h-6/h-8 スペーサを持つ。**2段目を足さないこと**（旧 AppStatusBar は廃止し System Log へ統合済み）
│   ├── SystemLogBody.tsx            # ログ行本体＋レベル絞り込みプルダウン＋Copy。ウィンドウ・フッターの2面で共有（行は memo 済み）
│   ├── SystemLogPanel.tsx           # System Log ウィンドウ（UI 名: System Log）
│   ├── ScriptRunnerPanel.tsx        # ScriptRunner のエディタ（タブ切替）／実行・停止・Import/Export・API 一覧（UI 名: Script Runner。言語は Python 固定でセレクタ無し）
│   ├── ParamEditorPanel.tsx         # Param Editor: ラベル(表示のみ) + 値 + Set の 16ch 行 ＋ 最下部の値全消去スライダ。UI 名: Param Editor。`scriptRunner.scriptRunning` 中はロック
│   ├── CodeEditor.tsx               # ScriptRunnerPanel のエディタ本体。react-simple-code-editor＋Prism（行番号ガター・言語別ハイライト・Tab インデント）
│   ├── ManualPanel.tsx              # コネクタ配線マニュアル（UI 名: Connector Manual）。6言語
│   ├── TutorialPanel.tsx            # 使い方の手順（UI 名: Tutorial）。6言語
│   ├── DocLanguageSelect.tsx        # Tutorial / Connector Manual 共通の言語プルダウン
│   ├── AppInfoPanel.tsx             # バージョン・依存ライブラリ・描画バックエンド表示＋更新確認ボタン（UI 名: Application Info）
│   ├── ThemeToggle.tsx              # ライト/ダーク切替スイッチ。置き場所は Menu パネルのヘッダー
│   ├── UiScaleControl.tsx           # UI 拡大率の [-] [100%] [+]。Menu パネルのヘッダー
│   ├── CalibrationPanel.tsx         # Input Calib Value ウィンドウ（a·x²+b·x+c 直接編集・Tare・Save/Load）
│   ├── InputCalibratorPanel.tsx     # Input Calibrator（実測最小二乗 / スペック計算）。CH00-15 を1ウィンドウで扱い、HX711/ADS1115 の別は ch 番号から決まる
│   ├── InputConfigPanel.tsx         # Input Config = AI レンジ／表示モード設定（チャネルタイプ別フィルタ）
│   ├── OutputTesterPanel.tsx        # Output Setter = AO(GP8403) の手動出力（UI 名: Output Setter。プリセット即出力＋手入力 Apply）
│   ├── UpdateBadge.tsx              # ヘッダーの「Update vX」バッジ（waiting 中の新版を押下で適用。接続中・スクリプト実行中は非表示。ストアを自分で購読）
│   ├── HamburgerMenu.tsx            # スライドインメニュー
│   ├── SlideToConfirm.tsx            # スワイプ確定コントロール。誤クリックで起きては困る操作（Disconnect / Output Setter の全ch 0V / ScriptRunner の Clear）専用。ジェスチャ完了が確認そのもので、ダイアログは出さない
│   ├── SlidePanel.tsx               # 共通スライドインパネル（HamburgerMenu 専用・backdrop アニメーション付き）
│   ├── FloatingWindow.tsx           # 共通フローティングウィンドウ（react-rnd・ドラッグ/リサイズ/前面化）
│   └── ui/                          # shadcn/ui コンポーネント（button / card / input / textarea / native-select / checkbox / switch / toggle-group / alert / badge）。下記「UI コンポーネント（shadcn/ui）」参照
├── lib/
│   └── utils.ts                     # shadcn/ui の `cn()`（clsx + tailwind-merge）
└── utils/
    ├── calibration.ts               # キャリブレーション計算（HX711 mV/V・μɛ, ADS1115 V, スペック→a/b/c, 最小二乗フィット）
    ├── calibrationExport.ts         # キャリブレーションの JSON 入出力
    ├── systemLog.ts                 # アプリ唯一のログのモジュールレベルストア（log4j 6段階・同一文言の畳み込み・100ms コアレス発火・2000行/2000文字）
    ├── tsvExport.ts                 # TSV ライターの主スレッド側（ファイルピッカー + Worker プロキシ）
    ├── opfsRecoveryShared.ts        # OPFS ミラーの命名規約（Worker と主スレッドで共有）
    ├── opfsRecovery.ts              # 起動時の残存ミラー検出・ダウンロード・削除（主スレッド側）
    ├── tsvFormat.ts                 # TSV ヘッダー／行整形の純粋関数（Worker が使用）。`createTsvMetaHeader` は `# START_HEADER` ブロック
    ├── tsvEnvironment.ts            # TSV ヘッダーの環境情報（Platform・Browser・UserAgent・Transport・ビルド版）の収集
    ├── tsvWorkerProtocol.ts         # TSV Worker とのメッセージ型定義
    ├── renderBackend.ts             # 描画バックエンド情報（WebGL2 GPU / Canvas2D CPU フォールバック）の共有ストア。ModbusSimplePlotter が報告し、Application Info の「Chart Renderer」行と App の再描画間隔制御が使用
    ├── backgroundTimer.ts           # timerWorker の主スレッド側（setBackgroundTimeout / Interval / clearBackgroundTimer）
    ├── appMode.ts                   # 実行形態の判定（web / launcher）。launcher が index.html へ差し込む meta マーカーが唯一の根拠
    ├── swUpdate.ts                   # SW 登録＋更新チェック＋「更新あり」ストア（UpdateBadge が購読・押下時のみ適用）＋忙しい窓のリロード保留。main.tsx が起動時に、AppInfoPanel がボタンで呼ぶ
    ├── versionNotice.ts             # 前回起動した版との比較 → System Log に `Updated` / `Downgraded` を1行（main.tsx が描画前に呼ぶ）
    ├── cookies.ts                   # 設定の永続化（localStorage 本体・Cookie は旧値の読込移行とフォールバックのみ）
    ├── uiScale.ts                   # UI 拡大率（#root の CSS zoom）。localStorage 永続・共有ストア。UiScaleControl が操作し FloatingWindow が座標補正に使う
    ├── docLanguage.ts               # Tutorial / Connector Manual の表示言語（en / ja / zh-CN / zh-TW / es / ko）。両窓で共有・localStorage 永続の共有ストア
    ├── floatFormat.ts               # float32 を「読み戻して同じ値になる最短の10進文字列」で表示する（Param Editor のセル）
    └── crc16.ts                     # 純粋 CRC16 実装（Modbus RTU 用）
public/
├── sw.js                            # Service Worker（COOP/COEP ヘッダー注入付き）
├── manifest.json                    # PWA マニフェスト
├── icon.svg                         # アプリアイコン（ベクター SVG。500x500 viewBox、モダンブラウザのファビコン・PWA 用）
└── icon.png                         # アプリアイコン（512x512 PNG。SVG からラスタライズ。Apple Touch Icon やレガシーフォールバック用）
scripts/
├── deploy-gh-pages.ts               # `bun run deploy`。手元の dist/ を gh-pages ブランチへ orphan commit で force push
└── precacheManifest.ts              # SW プリキャッシュの生成規則（3キャッシュへの振り分け・各キャッシュの版・sw.js プレースホルダ置換）。vite.config.ts の precache-manifest プラグインが使い、tests/precacheManifest.test.ts が検査
```

## アーキテクチャ上の重要点

### UI コンポーネント（shadcn/ui）
- **shadcn/ui の流儀で導入**（`components.json`・`@/` エイリアス＝`tsconfig.json` の `paths` と `vite.config.ts` の `resolve.alias`・`src/lib/utils.ts` の `cn()`・`src/components/ui/`）。コンポーネントはリポジトリが所有するコードであり、npm パッケージではない。追加は `bunx shadcn@latest add <name>` でも手書きでもよいが、**下記の制約に合わせて書き換えてから**入れること
- **配色はトークン経由**（`index.css` の `:root` / `.dark` → `@theme inline`）。値は shadcn 既定のニュートラルではなく**アプリの配色ルール（emerald / slate）そのもの**。`--primary` = emerald-500、`--primary-hover` = emerald-400、`--primary-text` = emerald-600/400、`--input` = slate-300/700 等。トークンは**パレット変数への参照**（`var(--color-emerald-500)` 等）で持つ。Tailwind は CSS から `var()` で参照されたテーマ変数を出力するので、ユーティリティで使っていない色でも解決する。値をコピーしないので Tailwind のパレット更新とずれない
- **Button のバリアントは「見た目」ではなく「意味」**: `default`（その場の「進む」操作）/ `outline`（通常）/ `destructive`（作業を消す・ローズ枠）/ `recording`（計測中の停止ボタン・赤パルス）/ `accent`（緑枠・Grab）/ `ghost`。サイズは `default` / `touch`（ヘッダーの Connect・Start Save）/ `sm` / `xs` / `2xs` / `icon` / `icon-lg`。**disabled でも pointer-events を殺さない**（上流 shadcn と違う）— 「なぜ無効か」を `title` で出しているボタンがあるため。代わりに**ホバー系はすべて `enabled:hover:` で書く**（disabled のボタンはどのテーマでもホバーに反応しない）。呼び出し側でホバー色を変えるときも `enabled:hover:` / `dark:enabled:hover:` を使うこと — 素の `hover:` だと tailwind-merge が別グループと見なしてバリアント側の規則が残り、詳細度で負ける。`disabled:hover:` で色を戻す書き方は、ダークモード側を戻し忘れて点灯する事故を実際に起こしたので使わない
- **ポータルを使う Radix 系（Select / Dialog / Popover / Tooltip / DropdownMenu 等）は導入しないこと**。ポータルは `<body>` 直下へ描画され、`#root` の CSS `zoom`（UI 拡大率）の外に出る — トリガーだけ拡大されてポップアップが等倍のまま、位置も別座標系で計算されてずれる。選択肢は **`NativeSelect`**（ブラウザ描画のネイティブポップアップなので問題が無い）、ツールチップは既存の `group-hover` の absolute ボックスで書く。Checkbox（Radix）はポータルを持たないので可
- アイコンは lucide-react を入れず**インライン SVG**（Checkbox のチェックも同様）。プリキャッシュされ exe に焼かれるバンドルに、1〜2個のグリフのためにアイコンパッケージを載せない
- 対応表: 切替スイッチ = `Switch`（`ThemeToggle`）、二択〜数択のモード切替 = `SegmentedControl`（`ui/toggle-group.tsx`。選択解除できない単一選択。`InputCalibratorPanel` の Measured/Spec 等）、パネル内の常設注記 = `Alert`（`neutral` = ロック・未接続などの状態、`warning` = 損をしうる注意。**起きたエラーは System Log へ**出すので赤の Alert は無い）、小さなラベル = `Badge`（`neutral` / `success` / `warning`）
- 意図的に shadcn 化していないもの: `SlideToConfirm` / `HoldToConfirm`（ジェスチャ自体が仕様）、`ScriptRunnerPanel` のエディタタブ（改名・閉じる・実行中表示を持つ独自のタブ列）、`HamburgerMenu` の行、`SlidePanel` / `FloatingWindow`（shadcn の Sheet / Dialog はポータル系）、`main.tsx` の Error Boundary のフォールバック（壊れたときの画面は依存を最小にする）。`HoldToConfirm` に見た目を合わせるときは `buttonVariants({ variant, size })` の文字列を `className` に渡す

### Modbus 通信（`webserialClient.ts`）
- `AsyncMutex` で転送の排他制御
- CRC16 検証（純粋関数 `utils/crc16.ts`、`buffer`/`modbus-serial` 依存なし）
- 最小メッセージ間隔 = `max(10ms, 5文字時間)`（5文字時間はボーレート・データビット・パリティ・ストップビットから算出。10ms は固定の基準値）
- 転送エラー後の受信バッファフラッシュ（`flushReceiveBuffer`）
- タイムアウト時の Reader リカバリ（cancel → releaseLock → reacquire）
- サポート Function Code: 1, 3, 4, 5, 6, 15, 16

### USB転送間隔制約（重要）

USB Serial変換IC（CH340, FT232等）経由で UART→ModbusRTU を受信するデバイスでは、
USBパケット遅延・詰まりによる通信エラーを防ぐため、**Modbus RTU フレーム送信間に
最低10msの間隔が必須**。

- `webserialClient.ts` の `transfer()` 内の `minMessageIntervalMs` がこれを担保（`calculateMinInterval()` = 基準値 10ms と 5文字時間の大きい方）
- **この制約をアプリケーション層で再実装してはならない**（`transfer()` が単一責任）
- `constants.ts` に追加の Wait 定数を定義しないこと（`transfer()` の待機と二重になる）
- AO書込みを非ブロック化する場合も、`transfer()` の `AsyncMutex` により AI/AO 送信間の最低間隔が自動保証される
- **「出力直後の InputRegisters 読みを少し遅らせる」も `transfer()` が既に担保している**。参照実装（`DigitShowModbusDoc.cpp`）の `sleep_time_after_cmd_ms`（非 usb_cdc_direct で 10ms / direct で 0）に対応するのが `minMessageIntervalMs`（固定 10ms）。**アプリ側に「書込み後ウェイト」を足さないこと** — 二重待機になるだけで、片方だけ直すと必ず食い違う

### AO 出力（`App.tsx` の `doAoWriteAsync`）
- **AO の変更は即時送信**。`applyAoRawValues`（`SetAo` の唯一の着地点）が `requestAoWriteRef.current()` で書込みを起こす。ポーリング周期末尾まで待たせていた頃は、制御ループが1コマンドあたり最大1周期（既定 200ms、遅いサンプリングでは数分）の死に時間を払っていた — 実際の転送は数 ms なのに
- **待たない・間隔を計らない**。フレーム間隔も AI 読取りとの排他も `transfer()` の責任（`AsyncMutex` + `minMessageIntervalMs`）。ここで待つと二重待機になる
- **再入は落とさず畳む**。書込み中に来た変更は `aoWriteRequestedRef` を立て、転送完了後にもう1周だけ回す（参照実装の `evt_cmd_send` と同じレベルトリガ）。**`return` で捨ててはならない** — 捨てられるのは定義上いちばん新しい値であり、制御ループが自分の周期で出力を動かすと黙って取りこぼす
- ループを回す条件は「**直前の転送中に**新しい変更が来たこと」だけにすること。失敗した書込みは値が「変更済み」のまま残るため、これを条件にすると死んだデバイスへ延々と再送する
- `pollOnce` 末尾の `doAoWriteAsync()` は**取りこぼしの拾い直し**（リトライ制限に当たっていた変更）であって主経路ではない

### AI レジスタマップ（接続時に自動判定・`src/modbus/aiPrecision.ts`）
- 2通り: **`i16t`**（Input Registers `AI_START_REGISTER`=0 から int16 × 16ch。全デバイス）と **`f32t`**（`AI_FLOAT_START_REGISTER`=5000 から float32 ABCD × 16ch＝32 レジスタ。対応ファームのみ）。**ユーザーが選ぶものではない**
- 判定は `App.tsx` の `probeFloatRegisterMap()`。**接続ごとに1回、AO 同期の後**（リンクが生きていることを先に証明する。先に probe すると「ケーブルが死んでいる」と「f32t が無い」が同じ沈黙になる）。**ポーリング中に再判定しないこと**（記録中にレジスタマップが変わる）
- **判定は i16t 側へ倒す**: 例外応答（`ModbusExceptionError`）は即「無し」、タイムアウトは `PRECISION_PROBE_ATTEMPTS`(3) 回まで再試行、値は全て有限であること（未実装ブロックの 0xFFFF 埋めは NaN になる）。誤って i16t に落ちても従来と同じ読み方になるだけだが、誤って f32t に上がると別物を float として記録してしまうため
- `aiPrecisionRef` は `setAcquiring(true)` より前に確定させる（古い判定でポーリングが走らないように）
- 表示名は `Integer 16 bit` / `Float 32 bit`（`AI_PRECISION_LABEL`）。接続ステータスと Application Info の `AI Precision` 行（`Chart Renderer` の直前）に出す
- **フレーム間隔は f32t でも 10ms のまま**。旧 Extended モードは基準値を 1ms に下げていたが、USB 転送間隔制約（上記）に反するので復活させていない

### ポーリング（`App.tsx`）
- **通信レートと記録レートは独立した2つの設定**。**この2つを1つのレートに統合しないこと**
  - **Polling Rate**＝線上のポーリング周期。**固定 100ms**（`App.tsx` の `DEFAULT_POLLING_RATE_MS` 定数）。`setBackgroundTimeout` 再帰スケジュール。ループのスケジュール・読取りタイムアウト・リトライ予算はすべてここから導かれ、記録締切が乗るサンプルグリッド自体もここに乗る
  - **Save Rate**（Start Save の横、`SAVE_RATE_OPTIONS` = **200ms〜30分**、既定 1s）＝ **TSV へ書く周期だけ**。次の記録時刻 `nextRecordAtRef` で判定する。**接続中・保存中も変更可**（締切を張り直すだけで済む）
  - **チャート入力は保存周期ではなくポーリング側**。ただし**入力レートは `CHART_INPUT_INTERVAL_MS`(100ms) 固定**で、ポーリング回数のストライド（`plotStrideRef`）で落とす。Polling Rate は 100ms 固定なので、両方が同じ 100ms でストライドは常に1（毎回）
    - 保存周期に合わせない理由：30分周期のログで画面が30分に1点しか動かなければ計測を見ていられない
    - ポーリングに追従させない理由：**チャートの入力レートが固定なら、負荷も軸も間引き計算も1つの前提の上に乗る**。入力 10Hz に対し再描画の最小間隔は通常 200ms（5fps）、制約のある環境で 500ms（2fps）。各描画では複数の入力点をまとめて扱う。入力レートを再描画レートまで落とさないのは、チャートが**間引き前の点列**を持っていることに意味があるため（軸を Raw/Phy/Parameter に切り替えても再取得が要らない）。ポーリングを制御ループのために上げても表示コストが付いてこない、という性質がここで効く
    - **ストライドは締切ではなく単純なカウンタ**。読取り失敗で1回飛んでも 10Hz のトレースの位相が 100ms ずれるだけで、TSV の1行欠落とは重みが違う
  - （履歴）Polling Rate がまだ選択肢だった頃、20ms は実機で保たなかったため候補は 25ms が最速だった（v4.1 の実測）。1 サイクルの下限が「フレーム時間 + `minMessageIntervalMs`(最低 10ms)」で、38400bps・AI 16ch の i16 読みなら 11.7ms + 10ms ≒ 22ms のため。**固定 100ms の現行構成ではこの余裕は問題にならない** — 25/50ms の速い側の選択肢を再び足す場合はこの制約が再び効く
  - **理由は FB 制御**。AO を叩くスクリプトは polling が更新した AI 値を読む。ここを保存周期に縛ると、「ディスクには1分に1点で十分だが制御は速く回したい」という真っ当な要求が「1分に1回しか入力が更新されない制御ループ」になる。ファイルサイズと制御品質は別の関心事
  - **Save Rate の下限 200ms はポーリングレートと無関係の固定値**。これ以上速く書いても読み返す人はおらず、行あたりのコストだけが計測ループの真ん中に落ちる。**この下限が最も速いポーリング周期より遅いことが、2つのリストを互いに独立にしている** — 200ms より遅いポーリングを足すならクランプが要る。**置き場所は Start Save の隣のまま** — ポーリングはデバイスに対して一度決めるもの、保存周期は計測ごとに選ぶもの
  - **記録の判定はポーリング回数のカウンタではなく「次に記録すべき時刻」(`nextRecordAtRef`)**。読み取り失敗やファイルピッカー中はポーリング自体が飛ぶため、カウンタ方式だと以降の全行の位相がずれ、失敗した回がたまたま N 回目だと**その行が丸ごと落ちる**。時刻締切なら遅れは最大1ポーリング周期で、位相は自動的に復帰する。判定は締切の半ポーリング周期手前から（締切に一番近いポーリングを選ぶため。1周期未満なので連続2回が同時に due になることはない）
  - 締切を **0 へリセット**（＝「次のポーリングを即記録」）するのは **計測開始時・切断時・保存開始/停止時・Save Rate 変更時**の4系統だけ
    - **`scheduleImmediatePoll` でリセットしてはならない**。これは `visibilitychange` からも呼ばれるため、30分保存中にユーザーが10回タブを切り替えると10行の余計な行が中途半端な位置に入る。締切は絶対時刻なので**凍結明けは放っておけば「期限切れ」として catch-up 節が張り直す** — 手当ては要らない（v4.1 で混入し修正）
    - **保存開始のリセットは `tsvWriterRef.current = writer` の直前に置く**。ファイルピッカーなどの非同期処理より前に移すと、その間のポーリングがリセットを消費して締切を1保存周期ぶん進め、writer が無いため最初の行を落としうる
  - 保存周期がポーリング周期の整数倍でない組み合わせでは、連続行が目標の前後へ1ポーリングぶん交互にずれる。**タイムスタンプは実測値なので嘘は無い**。なお**現行の選択肢では起こらない** — ポーリングは固定 100ms、保存は下限 200ms でどれも全ポーリング周期の整数倍になっている。Save Rate に整数倍でない値を足すときに効いてくる話として残してある
  - 読取りタイムアウト・リトライ可否（`canRetry`）は**ポーリング周期**基準。固定 100ms ではリトライは常に無効になるが、1フレーム落ちの代償は「1回のポーリング」であって「1行の記録」ではないので、締切方式と合わせて実害はない
  - 表示は**フッター右端**の `Polling: 実測ms` = **線上のレート**（未計測は `-`）。公称値を併記しないのは、隣に出しても選択肢を読み上げるだけだから。保存側の進捗はヘッダーの点数カウンタが示す
    - **sticky ヘッダーから外した**（v4.x）。sticky ヘッダーの幅は全セッションぶんチャンネルグリッドから引かれる一方、この値を見るのは限られた場面。フッターなら削るのは元から truncate 済みのログ行だけで済む
    - **ブレークポイントで隠さないこと**。この値はアプリ内の他のどこにも出ておらず、幅が最も無い構成（スマホ + WebUSB。Script Runner も開けない）がまさに他に答えるものが無い場面。実測 52px、横スクロールは 320px でも発生しない
- **`pollOnce` は AI 読取りのみをブロック** — AO 書込みは `doAoWriteAsync` で非ブロック実行（起動は変更時の即時、上記参照）
- AI 読取り / AO 書込みそれぞれ独立のリトライレート制限（60s ウィンドウ）
  - **AI 側の上限はポーリング回数に比例させる**（`INPUT_READ_MAX_FAILURE_RATIO` = 10%、下限 `INPUT_READ_MAX_FAILURES_PER_WINDOW` = 10回）。固定10回はポーリング周期が保存周期に縛られていた時代の設計で、遅い設定なら10回貯まるのに数分かかった。10Hz 固定（現行の Polling Rate = 100ms）になった今では**完全に死んだデバイスで1秒**で発火し、以後ウィンドウから失敗が抜けるまで全読取りをスキップする＝最大1分の空白、200ms 保存なら300行の欠落。**「応答しない」は回数ではなく割合**である。10% / 100ms なら 60回 ＝ 完全断で6秒後にバックオフ、数%のフレーム落ちでは発火しない（v4.1 で顕在化し修正）
- **チャート表示は描画点数を抑制**（保存行は Save Rate に従い TSV へ書き、チャート側の間引きとは独立）:
  - 非保存時: 直近 `NON_SAVING_CHART_PREVIEW_POINTS`(600) 点のスライディングプレビュー（間引き無し・全点描画）。チャート入力レートが 100ms 固定なので **600 点 = 約60秒**であり、時間窓と同義。**点数で持つのは時刻窓より素直だから** — 切り捨てが splice 1回で済み、時計も走査も要らない。さらにフィードが止まったとき、時刻窓は勝手に空になって「最後にいくつだったか」すら消えるが、点数窓は次のデータが押し出すまで直近60秒を保持する
  - 保存時: 保存開始〜現在の全期間を Origami バッファへ取り込む。バッファが `SAVE_BUFFER_MAX_POINTS` に達したら既存点の `[0,2,4,...]` だけを残し、`saveDecimationStrideRef` を2倍にする。以後の受け入れ頻度も1/2になり、バッファ密度を一定に保つ。TSV は Save Rate に従って記録する
  - **再間引きで `chartEpoch`（purge + remount）を bump しないこと**。計測中に4枚を作り直すのは v3.1 で廃止した定期パージと同じ悪手で、しきい値を下げた分だけ発生頻度が上がる。purge が必要なのは WebGL コンテキスト蓄積の抑制だけなので、**接続時（チャートが空でタイミングが問題にならない唯一の瞬間）に1回だけ**行う
  - チャート再描画の最小間隔は保存中・非保存時共通。通常 `CHART_REDRAW_INTERVAL_MS`(200ms)、CPU 描画または論理コア数4以下では `CHART_REDRAW_INTERVAL_CONSTRAINED_MS`(500ms)。計測中の主スレッド負荷を抑えるため、転送中の描画は遅延させる
  - **再描画は「バッファに点が増えたフラッシュ」だけがタイマーを張る**（`bufferChanged`）。間引きストライドは保存が伸びるほど倍々になるので、新しい点は stride 1 なら 100ms 毎だが stride 64 では 6.4 秒毎になる — 一方フラッシュ自体は終始 10 回/秒で回る。無条件に張っていた頃は、計測後半で**1回の変化あたり十数回**、前回と同一のトレースを4枚描き直しており、その無駄は計測時間に比例して増え続けた。しかもそのコストは Modbus 転送の合間の主スレッドに落ちる。上の間隔は**周期ではなく下限**として残す（stride 1 の序盤は実際に 10 点/秒来るため）。結果として再描画レートは「点のレート」と「この下限」の**遅い方**になり、どちらの端でも空打ちが出ない
  - 保存時のバッファ上限は `SAVE_BUFFER_MAX_POINTS`(65536)。描画は WebGL2 GPU 時 `CHART_RENDER_TARGET_POINTS_GPU`(8192)、Canvas2D フォールバック時 `CHART_RENDER_TARGET_POINTS_CPU`(1024) を目標に `ModbusSimplePlotter` 内で M4 間引きする
- ペンドデータポイントのバッチフラッシュ（5件 or 100ms ごと、表示バッファを更新）
- **タイムスタンプは AI 読取り完了時刻（`lastAiReadCompletedAtRef`）を1つだけ使い、チャート・TSV・レート表示すべてに同じ値を渡す**。`updateDataHistory` は Promise チェーンの継続として走るため、**その中で `Date.now()` を読んではならない** — 表示キューが捌けた時刻が記録され、レンダリング遅延が時間軸に混入する
- **表示系の state 更新には予算を設ける**（`READOUT_PUBLISH_INTERVAL_MS` = 実測レートと保存点数）。値そのものは ref で正確に持ち、React へ渡す頻度だけを絞る。1サンプルごとに setState すると **40枚のカードの再レンダリングが Modbus 転送の合間に挟まり、描画コストがそのままポーリングジッタになる**。AI カードは poll 完了時に直接 publish するが、**値が変わったチャネルだけ新オブジェクトにし、全チャネル不変なら `prev` を返して render ごと省く**（カードは primitive props の `memo`）。旧 `CHANNEL_CARD_MIN_INTERVAL_MS` は Polling 100ms 固定で何も絞らなくなったため撤去した — 速いポーリングを戻す場合はカードの絞りも戻すこと。**記録すると決めたサンプルのデータ経路（`updateDataHistory` 以降）は絞らないこと**
- `pageshow` / `visibilitychange` による復帰時即時ポーリング（`acquiring` 状態を ref で確認）
- USB 物理抜けの `disconnect` イベント自動検知
- **キャリブレーション変更時もポーリングは継続**（`aiCalibrationRef` で最新値を参照）
- **ステータス更新は ref 経由で直接 DOM を更新**（不要な React 再レンダリングを抑制）

### バックグラウンド時のタイマー抑制回避（`timerWorker.ts` + `utils/backgroundTimer.ts`）
- **計測経路のタイマーは必ず `setBackgroundTimeout` / `setBackgroundInterval` を使う**（ポーリングループ、`batchUpdateTimer`、TSV の `flushTimerRef`、`waitMs` のリトライ待ち、**`webserialClient.ts` のフレーム間隔待ちと受信タイムアウト**）。特に後者2つは `transfer()` のミューテックス内なので、抑制されると 10ms の最小間隔が最大1分の停止に化け、ポーリングだけ Worker 化しても意味がなくなる。Chromium は非表示ウィンドウのタイマーを 1Hz へ、さらに数分後には intensive throttling で **1分に1回**へ落とすため、`window.setTimeout` のままでは最小化した瞬間に 200ms 周期が「1分の欠測」に化ける
- 逆に**画面表示だけのタイマーは `window.setTimeout` のままにする**（保存経過時間、コピー完了表示、チャート再描画デバウンス、パネルの開閉アニメ）。見ていない画面の時計が止まっても誰も困らず、Worker 往復を足す意味がない
- **判定基準は「見ていない間に走りうるか」であって「計測ループの一部か」ではない**（v4.1 の棚卸しで2件漏れが見つかった）:
  - `webserialClient.ts` の `settleWithin()`（切断手順の各ステップ 1.5s ガード）。切断はユーザーがボタンを押すものだけではない — **ケーブルを抜けば `disconnect` イベントで走り**、それは最小化中にも起きる。`window` タイマーのままだと 1.5s が抑制後の1分に化ける
  - 残す判断をしたもの: `tsvExport.ts` の close タイムアウト（ハングした worker に対する最後の安全網であり、延びても壊れるものが無い）
- 仕組みはタイマーの**スケジュールだけ**を専用 Worker が持つ形（Worker のタイマーは抑制対象外）。コールバックは従来どおり主スレッドで走る。**ブラウザにページごと凍結された場合は救えない** — そこはスリープ抑制（下記）と Wake Lock の担当
- **バックエンドは可視状態で切り替える**（`pageVisible()`）。表示中は `window` タイマー（そもそも抑制されないので Worker 往復は純粋な損）、非表示になったら Worker。**この分岐を「常に Worker」に単純化しないこと** — `readChunk()` はフレーム1本につき USB チャンク数だけタイマーを取り直すため、20Hz では毎秒 60〜120 往復になり、実測で 20Hz が 16Hz まで落ちた（v3.17 の回帰）。非表示へ遷移した時点で生存中の `window` タイマーは Worker へ移し替える（delay は振り直しになるので、遷移1回につき最大1周期ぶん遅れる）
- Worker が落ちた場合は全 live タイマーを `window` タイマーへ張り直す（`fallBackToWindowTimers`）。残り時間は分からないので**元の delay で再スタート**する。1回遅れる方が、ループが二度と回らないより遥かにマシという判断
- id は自前カウンタで、ブラウザのタイマーハンドルとは別空間。**`window.clearTimeout` に渡さないこと**（必ず `clearBackgroundTimer`）
- exe 版はさらにブラウザ起動フラグ（`launcher/browser.ts`）で抑制自体を無効化している。**フラグと Worker は独立した対策で、片方だけでは全ケースを覆えない**ため両方残すこと

### UI 拡大率（`utils/uiScale.ts`）
- **OS のスケーリング倍率はブラウザから取得できない**。唯一の候補である `devicePixelRatio` は「OS のスケーリング」「ブラウザ自身のズーム」「パネルの物理 DPI」の3つを掛けた値であり、1.25 が Windows 125% なのか Chrome 125% なのか 1.25x パネルなのか区別できない。**ここから自動で拡大率を決めてはならない** — ブラウザが既に OS スケーリングを反映している環境（＝ほぼ全て）で二重適用になる。倍率はユーザーが選ぶ（**Menu パネルのヘッダー**の `[-] [100%] [+]`、50〜200% の 11 段）
- **置き場所は Menu のヘッダー**（v4.1〜。以前は Application Info の中）。テーマトグルと並ぶ。理由は2つ — 「見ながら合わせる」設定なのに、開くとページが隠れるパネルの奥にあっては使えない。もう1つは Menu の行はすべて「パネルを開く」動作なので、その場で値を変える操作は行ではなくヘッダーに置くのが筋。ヘッダーには説明を置く余地が無いが、`[-] [%] [+]` は説明不要で、押せば結果がその場で見える
- 実装は **`#root` への CSS `zoom`**（`index.css`、値は `<html>` の `--ui-scale`）。`transform: scale()` ではない: `zoom` はレイアウトに参加するので拡大後のサイズで再フローしスクロール範囲も正しくなるが、transform は同じレイアウトを大きく描くだけで右端が画面外に出たまま届かなくなる。アプリの対象環境は README のブラウザ要件を参照
- **ページ背景と全画面ボックスは `<body>` に置く**（`index.css`）。`#root` の内側で `min-h-screen` を書くと 100vh が**ズーム後の座標系**で解決され、125% では画面より 1/4 高い箱になって空のページにスクロールバーが出る
- **ズーム内側の座標を扱うコードは補正が要る**。`window.innerWidth/Height` は非ズームの CSS px、`FloatingWindow` のジオメトリはズーム内側の px なので、クランプ側で `getUiScale()` で割る。ドラッグ量も同様にずれるため `Rnd` に `scale` を渡す
- **`PlotCanvas` はコンテナを `ResizeObserver` で監視し、`useUiScalePercent` を購読する**。拡大率変更やレイアウト幅変化で `effectiveDpr` に `uiScale` を掛け合わせて再描画するため、`setUiScalePercent` から人工的な `window.resize` を投げない（データ更新が止まった状態でも拡大率変更後にキャンバス寸法と画素密度が追従する）
- 拡大率は **`writeLocalPreference`** で保存し、`main.tsx` が **React の描画前**に `initUiScale()` で適用する（mount 後に戻すと 100% の1フレームが見えてページ全体が再フローする）

### ScriptRunner（`pyodideWorker.ts`）

ScriptRunner が実行するのは Python (Pyodide) のみ。以下は言語が増えても崩れない設計:

- **メッセージ契約は `utils/scriptWorkerProtocol.ts` の1ファイル**。実行系が増えても契約だけ揃えれば `useScriptRunner` は同一に扱える、という前提で作られている（共有バッファを受け取り、文字列を実行し、結果を報告し、Worker にできない副作用をメインスレッドへ依頼する）
  - **両端から必ず import すること**。BASIC/Lua を落とした後、このファイルは誰からも import されないまま残り、`pyodideWorker.ts` と `useScriptRunner.ts` がそれぞれ同じ union を手書きし、割込みバイトも生の `2` を各自書いていた（v7.0 で復旧）。片方だけ直せばズレる、という状態そのものがこのファイルの存在理由
  - 割込みバイトは `INTERRUPT_NONE` / `INTERRUPT_PENDING` を使う。数値リテラルを直接書かない
- **読み取りは同期（SAB 直読み）・書き込みはメッセージ**。Modbus の転送ミューテックスと最小フレーム間隔がメインスレッドにあるため、ここを迂回させない。結果として `SetAo` 直後の `GetAo` は前の値を返す
- **計測 API の名前は PascalCase**（`GetAiRaw` `GetAiPhy` `GetAo` `GetParam` `SetAo` `SetParam` `SetParamLabel` `SetAiTare` `Elapsed`）。**Python の snake_case 慣習にはあえて従っていない**（これらは計器の呼び出しであって Python ライブラリの呼び出しではない、という判断）。なお `{ type: 'set_ao' }` 等の**Worker メッセージ型名は別物**で、スクリプトからは見えないので変更しない
- **`SetParamLabel(ch, text)` は Param ch の自由テキストラベルを書き換える**。値そのもの（`SetParam`）と同じ非同期メッセージ経路（`set_param_label` → `App.tsx` の `handleParamFreeLabelChange`）で、SAB ではなく `paramFreeLabels` state（Cookie 永続化）を書く。**専用の clear 呼び出しは無い** — `SetParamLabel(ch, "")` が消去を兼ねる。Copy for AI の API 一覧にもその旨を明記。**実行中にラベルを変えられるのはこの API だけ**（UI 側のラベル入力＝Parameter グリッドは run 中ロック。Param Editor は表示専用。Param Editor の項を参照）
- **言語メタデータは `utils/scriptLanguages.ts` の表**（ラベル・既定スクリプト・API 一覧・AI プロンプト）。1エントリの Record になっているが、`ScriptLanguageId` を型として保つのは `scriptTabs.ts` の永続化コードが `isScriptLanguageId` で古い `'basic'`/`'lua'` の保存値を弾くため。ただし **Worker の生成だけは `useScriptRunner` に置く** — `new Worker(new URL(...))` は静的リテラルでないとバンドラが Worker を発見・出力できないため、パスを表から引くことはできない
- **Import / Export はヘッダーの左端、`@md`（≒窓幅 470px）未満で消える**。タブのコードはこのアプリの中にしか無い（ファイルの裏付けは無く、`localStorage` だけが持っている）ので、Export はそこからの唯一の出口 — **1タブ1ファイル**（`scriptFileName` でタブ名を安全なファイル名にし、拡張子は `scriptLanguages` の `fileExtension`）。Import は**必ず新しいタブ**を作る（開いているスクリプトを黙って上書きするのは、このパネルで唯一ジェスチャ無しの破壊操作になってしまう）。ファイル名は `tabNameFromFileName` で拡張子を落として 24 文字へ切り、衝突したら `uniqueTabName` が `-2` を付けて改名する（拒否ではなく改名 — 同じファイルを編集して入れ直すのは普通の使い方）。上限 `SCRIPT_IMPORT_MAX_BYTES`(256KB) はストレージ制限ではなく**エディタが打鍵ごとに全文をハイライトし直す**ため
  - **どちらも実行中は不許可**（Export も含む）。読むだけの Export は無害だが、この2つは「スクリプトをディスクとやり取りする」1つの機能であり、実行中のコードと食い違うファイルが出ていくのは実行中タブを読み取り専用にしているのと同じ理由で避ける
  - ヘッダーが幅で落とせるのは **`FloatingWindow` のヘッダーが `@container` だから**。窓は 280px までリサイズでき、そのサイズを記憶する。**タイトルと Run/Stop は消さないこと** — 消えてよいのはこの2つだけ
  - ピッカーは**隠し `<input type="file">`**。`showOpenFilePicker()` にしないのは、非セキュアコンテキスト（他の端末から平文 HTTP で開いた dev サーバー等）でも動かすため（そこには File System Access API が無い）。launcher 自体は 127.0.0.1 のみで、セキュアコンテキストである。同じファイルを連続で選ぶと change が飛ばないので、`onChange` で `value` を空にしてから読む
- **`apiDocs` の `desc` は「パネル用の1行」、`promptDesc` は「プロンプト用の長い方」**。パネルの API Reference は左端の呼び出し名を縦に舐めて探すものなので、説明が折り返すと次の名前が画面外へ押し出され、表ではなく散文に見える。幅720の既定サイズで名前チップの右に1行で収まる長さに揃えること（長短が混ざると、長い方が重要に見えてしまう＝長さが測っていないものを測ってしまう）。float32 の丸めなど「試せば分かる人」には要らないが「一度読むだけの相手」には要る注意は `promptDesc` へ逃がす。**`await asyncio.sleep(s)` はリスト先頭**（他は対象物順だが、これだけは全スクリプトに必ず要り、抜けるとブラウザが固まる）
- **「Copy AI Prompt」のプロンプトは3段構成**（`buildAiPrompt`）。`promptRules` は**破ると壊れる、または壊れているのに気づけないもの**（フリーズ・起動失敗・NameError に加え、極性を確認せずに書いたコードやラベル/キャリブレーション未確認のチャンネルが実機を誤った方向へ動かす類）、`RUNNER_GUIDELINES` は**後で効いてくるもの**（Stop→Start の再開性・Param 濫用の抑制・ログ量・出力の後始末、モータ／EP は `SetMotorSpeed(mm_per_min)` `SetEpKpa(kpa)` のような命名済みヘルパ経由でしか動かさない＝チャンネル番号・極性・校正係数・クランプの置き場を1箇所に決める）。混ぜて1つの箇条書きにしないこと — 助言側は平坦なリストを渡されると「守らなかったルール」と「省いた推奨」を同じ重さで扱う。またガイドライン側は**言語ではなくランナーの制約**なので、言語が増えても各言語エントリで共有する。3段目の `CALIBRATION_PREREQUISITES` は**スクリプトではなく実機の話**で、言語エントリを経由せず `buildAiPrompt` が直接持つ — 唯一「頼まれたスクリプトをまだ書くな（先に校正スクリプトを出せ）」が正解になりうる節。冒頭で**プランモードでの実行を強く推奨**し、チャンネル・センサ・単位・極性・対象・安全限界を根掘り葉掘り聞き切るまで実装に入るなと要求する（間違いがまだテキストで済む唯一の段階だから）。続いてアクチュエータ（モータ／空圧・油圧）× 制御量（速度・力／圧力・変位）の組み合わせごとに前提を並べ、**校正が前提にしているハードウェア設定は固定・変更したら再校正**（モータ側はギア比とドライバ設定、空圧・油圧側は元圧とバルブ設定）を両系統に持たせ、加えて**校正値を紙に残せ**（Input Calib Value の a/b/c、PID/MPC ゲイン、V→mm/min・kPa・N、固定したハードウェア設定）を毎回押す。係数がこの PC のブラウザストレージにしか無く、消えたときに過去データの前提を復元できないため。**結果の戻り経路は System Log の Copy ボタン**であることも明記してある — 校正スクリプトを書く→ユーザーが走らせる→数値が返る、というループはこれが無いと閉じない。**Copy は画面のレベル閾値に関係なく全レベルを全文コピーする**という点まで書くこと（フィルタされると思い込んだ助言側は「先にレベルを下げてください」と余計な手順を要求するか、生き残ると踏んだレベルで print してしまう）。**チャンネルラベルはコピー時点のスナップショット**なので、ラベル付け・校正などでユーザーをアプリへ戻したら「戻ったら Copy AI Prompt を押し直して貼れ」と言わせる — 会話の中からは古さを検知できず、直す手段がボタン再押下しか無い（ラベルの JSON ブロック自体にも同じ断り書きを付けてある）。**制御方式の選び方も同節**：既定は PID（利用者が自分で再調整できる）、精度・超低速・プロファイル追従を求める相手には MPC を提案（校正定数がモデルなので、それが揃ってから）、LQR 等の最適制御は提案はしてよいがユーザー判断、**バンバン制御は禁止**（ループが約 5Hz ＝ 0.2s なので全開指令が 200ms 無補正で残る）。ただし **AO を DO 代わりに使う場合（Enable / DIR / 開閉弁）は可** — 中間を持たない離散2値の電圧出力で、その2値が何 V かは機器側の都合（0/5V も 0/10V もある）なので決め打ちせずユーザーに聞かせる
- **多言語なのは Tutorial と Connector Manual の2窓だけ**（`utils/docLanguage.ts`。en / ja / zh-CN / zh-TW / es / ko）。他の UI は英語のまま（ブラウザのページ翻訳に任せてよい）だが、この2窓は配線・安全手順を含む長文で、機械翻訳された配線手順は便利さではなく危険なので、レビュー済みの訳文を持つ。言語は**両窓で1つを共有し localStorage に保存**する（片方を中文にした人がもう片方で英語に出会わないように）。**`<UiRef>` の中身は訳さない**（英語 UI の画面上の名前と一致していることが目的）。チップ名・信号略号・API 名・単位も訳さない。文面を足すときは全言語の `TEXT` に入れること — `Record<DocLang, …>` なので欠けると型エラーになる
- **データを表示する要素には `translate="no"` を付ける**。UI 全体は英語のままで、Chrome のページ翻訳に**かけてよい**（むしろ日本語話者には利益）。ただし翻訳されると壊れるものが混ざっている: **数値**（`1.5` → `1,5` にされた欄をアプリが数値としてパースし直す＝校正値の静かな書き換え）、**スクリプト本文**（識別子も文字列リテラルも書き換わり、走らないスクリプトが「あなたが書いたもの」として表示される）、**System Log / フッターのログ行**（print 出力と Python のトレースバック。翻訳されたトレースバックは存在しない行を指す。しかもユーザーはこれを助言側に貼り戻す）、**ユーザー自身のラベル・タブ名・Device Memo**、**バージョン/ライセンス/パッケージ名/ファイル名**。属性は**継承する**ので、原則カード・行・コンテナ単位で1つ付ければ中身は全部守れる（葉ノードに撒かない）。`PlotCanvas` もラッパー div に付ける（Canvas 描画のため現在は DOM `<text>` を持たないが、将来のオーバーレイ追加にも備えて保護）。逆に**散文（説明文・エラーの案内文・空状態のメッセージ）には付けないこと**、そこは翻訳されて困らない
- **Device Memo（Menu → Device Memo, `utils/deviceMemo.ts` + `components/DeviceMemoPanel.tsx`）は「ただのメモ帳」であることが仕様**。項目もバリデーションもスキーマも持たせないこと — 機械が何か、どのシリンダが付いているか、モータがどちら向きか、いつ誰が校正したかは**アプリがモデル化も推論もできない事実**で、構造化した瞬間に「欄に無いこと」が書けなくなる。存在理由は `buildAiPrompt` の末尾に**そのまま**入ること（ラベルは1チャンネル1行しか無く、助言側が聞きたいことの大半はそこに入らない）。プロンプト側では**Memo が上位**と明言してある（人間が自分の機械について書いたものなので）。**run 中もロックしない** — 他の編集パネルのロックは「実行中のスクリプトが読む値が変わるから」であって、この文字列はランナーから見えない。むしろメモを書きたくなる瞬間は実機で妙なことが起きた瞬間＝run 中。永続化は `readJsonStorage`/`writeJsonStorage`（Cookie 経由ではない。新キーで移行対象が無く、メモは cookie の ~4KB を普通に超える）。**AO の校正値はアプリのどこにも保存されない**ので、V→mm/min・kPa・N はここが唯一の置き場。**「どの言語でもよい」を、プレースホルダとサブタイトルの2箇所で明示している**。文言は `Any language — 日本語 / 中文 / English / …` の形を保つこと: **規則は「any language」のほうで、後ろの表記は「本当にそうだ」という証拠にすぎない**。特定言語を名指しして終わると、それは「入るべきリスト」になり、自分の言語が載っていない読者は規則ではなくリストを読む。一方で英語だけの一文では、結局「英語で書け」と言っている箱にしかならないので、**英語だけにも見えない**必要がある。UI 全体は英語のままでよいが、ここだけは中身がユーザー自身の言葉なので例外（第二言語の丁寧なメモより第一言語の雑なメモ、さらに言えば「メモ無し」よりは遥かにマシ）。プロンプト側にも「貼る行はユーザーが使っている言語で渡せ、翻訳や清書を要求するな」と入れてある。Export/Import は**素の UTF-8 .txt**（機械の隣の PC で Notepad で開けて、印刷して試験データと一緒に綴じられることが要件。パースが要る形式ではその用途が死ぬ）。ファイル名は校正 TSV と同じ先頭タイムスタンプで、同じフォルダで並ぶようにしてある
- **`promptRules` は「素の Python を素直に書け」も含む**。`await asyncio.sleep(s)` を持つ普通のループ1本が並行性の全てで、`create_task` / `gather` / `TaskGroup` / `Queue` / threading / `run_in_executor` 等は禁止（既にイベントループ内で走っており、本流の外に出たものは Stop 後も生き残るか、Stop が頼っているループを覆い隠す）。**明示要求が無い限り `while True:` に break 無しも禁止** — Stop はいつでも効くが、Stop でしか終われないループは「完走したのか中断されたのか」を言えない。**`defaultScript` もこの規則に従わせること**（規則の文面より、コピーされる実例のほうが強い規範）
- **Run と応答は runId で対応付ける**（`scriptWorkerProtocol.ts`）。`run` メッセージが `runId` を持ち、`done` / `interrupted` / `error` がそれを返す。`useScriptRunner` は**現在実行中の run の id と一致する応答だけ**で run を終わらせる（Run → Stop → Run で前の run の遅れた `interrupted` が今の run を「停止」扱いにし、出力を動かしている run から Stop ボタンを奪っていた）。Pyodide 起動待ちの run の取消は**メッセージではなく共有メモリの active-run セル**（`runSab`、`Atomics`）で伝える — `interrupt` メッセージは起動処理の後ろに積まれたまま、起動完了直後のマイクロタスクで run が先に走りうるため。**Worker 側で割込みバイトを再度 PENDING にしないこと**（メインスレッドが次の Run のために NONE へ戻した後に書くことになり、新しい run の方を止める）
- **副作用メッセージ（`set_ao` / `set_ai_tare` / `set_param_label`）も runId と `cleanup` を持ち、`acceptsSideEffect()` を通ったものだけ適用する**。待ち無しで SetAo を連発すると、投函時点では正当だったメッセージが数万件キューに残り、Stop の後に（あるいは次の run に混ざって）適用されて出力が動いていた。一方 `finally: SetAo(0, 0)` のような**停止後の後始末は通す**こと — 「Stop 後は全部捨てる」に単純化すると装置を安全側へ戻す指令が消える。後始末かどうかは Worker が `stopLanded`（例外がスクリプト自身の task に届いた瞬間に SIGINT ハンドラ／`_runner_stop` が立てる）で判定する。**割込みバイトで代用しないこと** — Pyodide はバイトを消してから数バイトコード後に例外を投げるので、その隙間の SetAo が1回漏れる。副作用を足すときも同じ経路に載せる。`tests/scriptRunnerStop.test.ts` が実物の Worker と Pyodide で検査
- **Worker は生成後、保持し続ける**。Pyodide は起動に数秒かかるので、都度破棄すると次に開いたときに壊れて見える
- **Python のグローバル名前空間は run をまたいで残る**（`eval_code_async(code, globals=globals())` ＋ Worker 保持）。前回実行の変数が生きているため、初期化漏れのスクリプトが「動いてしまい」リロード後に壊れる。プロンプト側で「読む変数は冒頭で必ず代入」「状態は Param に置く」を要求しているのはこのため
- **Stop は「いつでも効く」ことが要件**。出口の無いループの中でもスクリプト側の配慮なしに止まること
- **待ちの単位は「秒」**（`asyncio.sleep`）。ミリ秒での取り違えは静かに Modbus リンクを叩き続ける事故になるので、単位はここで固定してある

**Python（`pyodideWorker.ts`）
- Pyodide v314（Python 3.14）を**セルフホスト**でロード（Web Worker 内・CDN 非依存）
  - `vite.config.ts` の `pyodide-assets` プラグインが npm パッケージから必要ファイル（`PYODIDE_FILES`）を `dist/pyodide/` へコピー。`precache-manifest` より前（`writeBundle`）に走るためプリキャッシュへ自動的に含まれ、**完全オフライン動作**する。dev では同プラグインの middleware が `/pyodide/` を node_modules から直接配信
  - バージョンは **`package.json` の `pyodide` 依存（現在 `^314.0.8`）が一次情報源**。アセットは `node_modules` の実インストール版からコピーされるためバージョンずれは構造的に起きない。URL 直書き・他ファイルへのバージョン直書きは禁止。`AppInfoPanel.tsx` の表示は `VITE_PYODIDE_VERSION`（vite.config.ts の define で注入）経由で自動同期。更新時は README のみ手動同期
  - v314.0 以降は **module worker 必須**（classic worker 非対応）。本 Worker は `{ type: 'module' }` で生成済み
- `SharedArrayBuffer` 経由で AI データを Worker と共有（**Float32Array**）
- **SAB は Worker 生成と切り離して mount 時に先行確保する**（`useScriptRunner` の `ensureShares()`）。SAB は Worker 専用のデータ経路ではなく、ポーリングループが毎周期書き込み、Worker が同じメモリを読み書きするため。Worker（重い方）の遅延生成は維持
- `SetAo()` でメインスレッドへ AO 制御命令を postMessage
- `SharedArrayBuffer` による割込み停止（`interruptBuffer[0] = 2`）
- **COOP/COEP ヘッダー必須**（`SharedArrayBuffer` 利用のため）
- Worker init 失敗時は `initPromise` をリセットし再試行可能。メインスレッドは `init` を Worker 生成時に1度しか送らないため、Worker 側は `initArgs` を保持して `run` 受信時に**自力で再 init する**
- **stdout/stderr は `pyodide.setStdout/setStderr`（batched）でメインスレッドへ転送する**（`{ type: 'output' }`）。Worker のコンソールはページの devtools に既定では出ないため。エラー時は `{ type: 'error', message, traceback }` で**要約1行と完全なトレースバックの両方**を送る（ステータス表示は要約、ログはトレースバック）
- **実行結果は `useScriptRunner` の `scriptRun`（`ScriptRunInfo`）と System Log（`utils/systemLog.ts`）に記録する**。`scriptRun` は **ref にもミラーする**（Worker のメッセージハンドラは React のレンダリング外で走るため、state だけでは直前の失敗を取り逃す）。ログ側は元々モジュールレベルなので同じ問題を持たない
- **ログは実行開始時にクリアしない**。同じログにリンク断や保存失敗が入っており、Run がそれを消してよい理由はない。代わりに `Run started (<言語>)` の行を出して区切る
- **`pyodide.setInterruptBuffer()` は init の最後に呼ぶこと**。Pyodide は `runPython()` のたびに割込みバッファを見るため、Pyodide ロード中に Stop された状態（`interruptBuffer[0] === 2`）で先に arm すると `RUNNER_SETUP` 実行時に KeyboardInterrupt が飛び、**init 自体が失敗して Worker が再起動まで使えなくなる**

### Param Editor（`ParamEditorPanel.tsx` + `utils/floatFormat.ts`）

- **1行 = `CH` ＋ 自由テキストラベル（表示のみ）＋ 値 ＋ `Set`**。ラベルはメインページの Parameter グリッドと同じ store（`paramFreeLabels`）を読むだけで、**このパネルからは編集できない**（v6.9〜）。同じ1つのフィールドに編集口が3つ（Parameter グリッド・この窓・`SetParamLabel`）あるのは多すぎで、フローティング窓での改名は誰も見ていない所で名前が変わる操作になる。**改名は Parameter グリッド1箇所**、この窓は値のための窓
- **Default 列は廃止した**（旧 `utils/paramStartup.ts` / `param_startup_values_v1`）。Parameter は走っている実験のつまみであって、**リロードしないと効かない値**は同じ16スロットに2つ目の意味を持たせるだけだった。空いた場所にはラベルを置いてある — セッションをまたいで持ち越す価値があるのは値ではなくラベルの方（来週見た `3` は何も語らないが `preload_N` は語る）。**「起動時に SAB を seed する」経路そのものが無くなった**ので、App.tsx に空 deps の seed effect を復活させないこと
- **値は即時反映しない。`Set`（または Enter）が唯一の書込み**。Escape で破棄、**blur は何もしない**。Input Calib は「確定＝適用」だが、あちらが書くのは localStorage の係数で、こちらが書くのは**実行中のスクリプトが装置を動かしている SAB** である。半端に入力したセルから離れたクリックが書込みになるのは、ここでは事故の形をしている
  - 未確定のドラフトは**値が下から動いても消さない**（スクリプトが 200ms ごとに同じ ch を書いていても、打ちかけの数字はユーザーの唯一のコピー）。確定・破棄で live 値のミラーへ戻る。未確定は amber、パースできない入力は rose
- **表示は `formatFloat32`（`utils/floatFormat.ts`）＝ 読み戻して同じ float32 になる最短の10進文字列**。Parameter は `Float32Array`（SAB）なので `0.3` は `0.30000001192092896` として出てくる。**`toFixed(3)` で丸めて隠さないこと** — 桁を固定すると 2.5e-5 も 120000.5 も嘘の値で表示され、「書き戻すのと違う値を見せるエディタ」になる。最短往復表記なら `0.3` は `0.3`、本当に9桁要る値は9桁出る（JS が double に対してやっているのと同じ規則を1段下で適用しているだけ）
  - **Parameter の値が出る場所は全部このルール**（v6.9〜）: Param Editor のセル・**メインページの Parameter カード**（`App.tsx`）・**TSV の `par_*` 列**（`tsvFormat.ts`）。以前カードと TSV だけ `toFixed(3)` だったため、**同じ ch が窓では `0.000025`、カードと保存ファイルでは `0`** という状態になっていた。AI 側の `toFixed(physicalPrecision)` を Parameter に流用しないこと — あちらは分解能の宣言された物理量、こちらはスクリプトが勝手にスケールを決める無単位の値で、3桁に根拠が無い
  - カードは幅が固定なので `truncate` + `title` で溢れを処理する（**カードを広げない**。16枚が横一列に並ぶレイアウトが崩れる）。全桁を見る場所は Param Editor
- **ラベルは Accept Risk でも解放しない**。`locked`（＝`scriptRunner.scriptRunning`）中はメインページのラベル入力が編集不可（Param Editor 側はそもそも表示専用）。理由は値と違って競合ではなく記録の方 — スクリプト自身が `SetParamLabel` で改名しうるし、その名前で System Log と TSV ヘッダーが書かれる。途中で名前が変わった run は後から突き合わせられない。**AI/AO のラベルにも同じロックを掛けてある**（あちらにスクリプト経路は無いが、「ラベルはこの run が何だったかの記録」を全ページで1つの規則にするため。`App.tsx` の `LABEL_LOCKED_TITLE`。見た目は `ui/input.tsx` の disabled スタイル）
- **ヘッダーの `Accept Risk` チェックボックスは値だけの実行中ロック解除**。既定では ScriptRunner 実行中はラベルも値も編集不可（`locked`）だが、チェックを入れると `valuesLocked = locked && !acceptRisk` で**値だけ**を解放する。**ロックが再度かかる（新しい Run が始まる）たびに自動でオフへ戻す**（前回の Run で受け入れたリスクを次の Run に持ち越させない）。有効時は amber の注記に切り替え、無効時（ロック中・未チェック）は既存の slate 注記のまま
- **最下部の全消去は `SlideToConfirm`**（16ch の値を 0 に。**ラベルには触らない** — 表示しかしていないパネルが名前を消すのはおかしい）。**スクロール領域の外**に置くこと — 中に入れると「一番下までスクロールしたときだけ現れる操作」になり、スクロールの延長で手が届いてしまう。実行中（`locked`）は Accept Risk に関係なく無効（全消去は狙ったセルへの編集ではない）

### アセット埋め込みと配信（`launcher/generate-embed.ts` + `launcher/server.ts`）
- **dist/ の各ファイルを `import … with { type: 'file' }` で exe に焼く**。アーカイブ／展開ステップは持たない
- **圧縮して得のあるものは gzip 済みで埋め込み、`Content-Encoding: gzip` を付けて返す**（`COMPRESSED` セット）。exe はこのバイト列を永久に持ち歩くうえ、ブラウザ側はどのみち展開するため。現状 19.5MB → 11.0MB（大半は `pyodide.asm.wasm` 9.6→3.6MB と Plotly の vendor チャンク 1.45→0.49MB）。**woff2 / png / `python_stdlib.zip` のような既圧縮形式は 2% しか縮まないので対象外**（`MIN_GAIN`）
- **`index.html` だけは非圧縮**。実行時に `stampRuntimeMarker` で書き換えるため。裏を返すと `loadAssets()` がメモリに載せるのはこの1ファイルだけでよく、**残りは `Bun.file()` をそのまま Response のボディに渡す**（起動時に dist 全体 19MB をメモリへ展開していたのをやめた。ScriptRunner を開くとは限らないユーザーにも Pyodide の展開コストを、しかもブラウザ起動より前に払わせていた）
- gzip を受け付けないクライアントには展開して返す経路を残してある。Edge/Chrome しか相手にしないので実際には通らないが、通らなかった場合に出るのは「バイナリが画面に表示される」であって切り分けが難しい
- **`launcher/embedded-gz/` は毎回作り直す**。dist のファイル名は毎デプロイでハッシュが変わるので、消さないと古いファイルが埋め込まれ続ける
- **HTTP サーバーは固定ポート 8376 で bind する**（`PREFERRED_PORT`。8376 = ASCII('S')+ASCII('L') = Simple Logger）。**localStorage / OPFS は scheme+host+port 単位のオリジンで隔離される**ため、旧実装の `port: 0`（起動ごとにポート変わり＝オリジン変わり）では **Calibration・軸選択・ラベル・スクリプトタブ等の全設定が exe 再起動のたびに消滅していた**（v7.1.8 まで存在したバグ）。8376 は well-known 帯外・Windows エフェメラル範囲(49152+)外・主要ソフトの既定値不在、の3条件で選んだ（8080/8888 は占有ソフト多すぎ）
- **bind するのは 127.0.0.1 のみ。LAN への公開（0.0.0.0 / 192.168.x.x）は検討して見送った**（v7.3.5）。他の PC から `http://<IP>:8376` で開いたページは平文 HTTP＝非セキュアコンテキストなので、Web Serial / WebUSB・SharedArrayBuffer（Script Runner）・File System Access（TSV 保存）・Service Worker がすべて使えず、しかも計測データはホスト側ブラウザの中にあって見えない＝得るものがほぼ無い。公開するなら最低限、(1) ホスト側の窓は今まで通り `127.0.0.1:8376` で開く（特定 IP だけに bind するとオリジンが変わり設定が消える）、(2) `__feed`（スリープ抑制 WebSocket）をループバック以外から拒否する（LAN の誰かが先に繋ぐと「先着1名」で乗っ取られる）、の2点が要る。ホストの計測を他端末で見たいなら、それは bind 設定ではなくライブデータを中継する別機能になる
- bind 失敗時は `port: 0` へフォールバックし、index.html へ `<meta name="msl-origin" content="ephemeral">` をスタンプする（`stampOriginMarker`）。ページ側は `appMode.ts` の `isOriginEphemeral()` で読み、`main.tsx` が起動時に System Log へ WARN を出す（「そのセッションだけ設定が保存されない」ことを告知。アプリ自体は動くので落とさない）

### 多重起動抑制・スリープ抑制（`launcher/singleInstance.ts` + `launcher/keepAwake.ts`）
- **多重起動抑制はループバックポート（8764）の bind**。ロックファイルにしないのは、プロセスが死ねば OS が必ず解放するため（クラッシュや強制終了で「起動できない exe」が残らない）。2つ目のインスタンスはメッセージボックスを出して **exit(0)** で終わる（ユーザーが欲しかったアプリは動いているのだから失敗ではない）
- ポートが埋まっていても**それが自分たちのロックか確認してから諦める**（`LOCK_MARKER` を返すかどうか）。無関係なソフトが 8764 を握っているだけで起動不能になる方が、二重起動より重大な障害のため
- ロックは**他の一切より先に取る**（サーバー bind もブラウザ起動もしない状態で判定する）
- **スリープ抑制は launcher プロセスの `SetThreadExecutionState`（`bun:ffi` で kernel32 を直接呼ぶ）**。`ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED` を立て、解除は `ES_CONTINUOUS` 単体。実行状態はスレッド単位なので、**プロセスが生きている限り生きている launcher の主スレッドから呼ぶこと**
- **要求を出すのはページ**（`__feed` の `keepawake` フレーム、`hooks/useKeepAwake.ts` 経由。`acquiring || scriptRunning` で判定）。launcher 側の常時 ON にしないこと — アプリを開いているだけのノート PC を一晩中起こしておくことになる。ページが切れたら `keepAwakeFeed.detach` で必ず解除し、再接続時はページが状態を送り直す（`keepAwakeRef`）
- ページ側の Wake Lock（`requestWakeLock`）は**表示中しか効かない**（非表示になるとブラウザが解放し、戻しても自動復帰しない）ため、`visibilitychange` で取り直している。最小化状態を守れるのは exe 版の OS 要求だけ、という役割分担
- Windows 専用。Linux の抑制はセッションのインヒビタ（logind / GNOME / KDE）依存になるため実装しない（exe は Windows 成果物）

### データ保存
- **表示バッファ**: `App.tsx` の `dataBufferRef` に `Float32Array` を含む `DataPoint[]` を保持。非保存時は直近600点、保存時は Origami 折り畳みで上限65536点。リロードで消える
  - `DataPoint` に `seq` 連番を付与（テスト検証・データ整合性）
- **TSV**: File System Access API（`showSaveFilePicker`）でストリーミング書き出し。**整形・バッファ・`join()`・`write()` は `tsvWriterWorker.ts`（Web Worker）が担当**し、主スレッドには `showSaveFilePicker()` のユーザージェスチャだけを残す（高サンプリング時のフラッシュヒッチ回避）
  - **列名行の上にメタデータブロックを書く**（`createTsvMetaHeader`。DigitShowModbus と同じ `# START_HEADER` … `# END_HEADER` / `# key<TAB>値…` 形式で、各行のセル数は値の数だけ＝空セルで埋めない。ファイル先頭は UTF-8 BOM — 日本語ラベルを Excel で化けさせないため）。**ブロックはマーカー込みで16行固定**（`TSV_META_ROWS`。増減すると throw。足すなら何かを退役させる）。順序: ModbusSimpleLogger（版）→ Platform（OS・版・arch）→ Browser → UserAgent → Transport（WebSerial / WebUSB）→ TypeScript → React → Vite → Bun → Pyodide → AI.Cal.a → b → c → label。機械側は外側から内側へ、ビルド側は DigitShow の C++ / Qt / Compiler と同じ「言語 → フレームワーク → バンドラ → ランタイム」順。Host・User はページから取れないので Platform / Browser / UserAgent で機体を識別する（`utils/tsvEnvironment.ts`。取れない値は空セルで、Start Save を失敗させないこと。UA-CH の `getHighEntropyValues` は**マウント時に1回だけ**解決しておく — Start Save でピッカーより前に await すると user activation が切れうる）。版はビルド時注入の実インストール版（`VITE_DEP_VERSIONS`）。Bun の版は vite.config.ts が `npm_config_user_agent`（`bun run` が子プロセスへ渡す）から読む — vite 本体は shebang で Node 上で走るので `process.versions.bun` は通常無い。**`# label` 行は `timestamp` を除くデータ列と1対1**（キーを含めて列名行と同じ73セル。raw / phy / vlt は ch の1つのラベルを共有）、書式は `NN:名前`、空は `NN:none`。**保存開始時点のスナップショット**であり、保存中の校正・ラベルの変更は反映されない（raw 列が常にあるので phy は再計算できる）。係数は `toFixed` で丸めず `String()` で書くこと — 丸めると phy 列を再現できない。セル内のタブ/改行は空白へ置換する
  - 列順は `timestamp` / `ai_raw_*` / `ai_phy_*` / `ai_vlt_*` / `ao_raw_*` / `par_*`（AI 系3ブロックが隣接）。**`seq` 列は無い**（`seq` はインメモリの `DataPoint` 専用）
  - フラッシュは `TSV_FLUSH_MAX_ROWS`(500行) と `TSV_FLUSH_INTERVAL_MS`(60s) の**早い方**
  - `ai_phy_*` / `ai_vlt_*` は `parseFloat(v.toFixed(physicalPrecision))` で丸め＋末尾ゼロ除去（ファイルサイズ削減）。`ai_raw_*` は `formatFloat32`（i16t では整数がそのまま出てバイト同一、f32t では最短の正確な小数）、`ao_raw_*` は `toString()` の整数（整数 mV なので）。**`par_*` だけは `formatFloat32`**（`physicalPrecision` を掛けない。理由は Param Editor の項）
  - `Float32Array` / `number[]` の両方を受け付ける
- **OPFS クラッシュリカバリ**（`utils/opfsRecoveryShared.ts` + `opfsRecovery.ts` + `tsvWriterWorker.ts`）: ピッカーで選んだファイルは `FileSystemWritableFileStream` がスワップファイルへ溜め、`close()` で初めて実体へ swing する。つまり **Stop Save まで対象ファイルは 0 バイト**で、途中でクラッシュすると全損する。そこで全行を OPFS へも同期追記する（`createSyncAccessHandle()` は OPFS 限定・Worker 限定・スワップ無し・追記可能）
  - **ダーティビットは「ミラーファイルが存在すること」そのもの**。別フラグは持たない — クラッシュとは2つの書込みが食い違いうる瞬間そのものであり、この機能が絶対に許容できないのは「別の run の名前や時刻を持つ復旧ファイル」だから。メタデータ（元ファイル名・開始時刻）も**ミラー自身のファイル名にエンコードする**（サイドカーや localStorage にしない）。正常な Stop Save が消すので、起動時に残っているものは定義上「終わらなかった run」
  - ミラーは**ストリームとは別のバッファ・別のタイマー**（`TSV_MIRROR_FLUSH_INTERVAL_MS` = 1s / `TSV_MIRROR_FLUSH_MAX_ROWS` = 100行）。ストリーム側の 60s に相乗りすると**毎 run の最初の1分間ミラーが空**になり、クラッシュリカバリが最も評価される窓がまさに穴になる
  - ヘッダーは最初の1行が来るまで保留する（`mirrorPendingHeader`）。0行の run は 0 バイトのまま残り、起動時に無言で掃除される
  - **ミラーの失敗は絶対に致命傷にしてはならない**。worker → main の `'error'` は init ハンドシェイクを reject して worker を terminate するため、ミラー関連は必ず **`'warning'`** で送ること。`'error'` で送っていた頃は、OPFS が使えない環境で**保存そのものが開始できなかった**（守るはずのデータを守るために失わせていた）
  - **復旧は起動時の `confirm()` → ダウンロード**。`showSaveFilePicker()` は使えない（起動時に transient user activation が無く、confirm の解除でも付与されない）
  - **1回の起動で提示するのは1件だけ**。activation の無い `<a download>.click()` は2件目から Chromium の「複数ファイルの自動ダウンロード」ブロックに掛かるため、ループで回すと2件目以降が黙って落ちたまま「ダウンロードしました」と表示して削除を促すことになる。残りは次回起動で提示する
  - **ダウンロード完了は観測できない**（`<a download>` は完了イベントを持たない）。したがって削除確認は「送信しました」と断定せず、**ユーザーがファイルを確認してから OK** を押す文言にすること。click() 直後はまだ OPFS から読み出し中であり、そこで `removeEntry()` すると救出中のファイル自身を切り落とす
- **復旧ファイル名は `<stem>_recovered<ext>`**（`recoveredDownloadName()`、v4.1〜）。元の名前のまま返してはならない — 復旧ファイルは「その run が本来出すはずだったファイル」ではなく**クラッシュが残した残骸**であり、ページが死んだ時点でバッファに載っていた行を欠いている可能性がある。元の名前でダウンロードフォルダに置くと正常な保存と見分けが付かず、**そもそも run が失敗したこと自体に気付けない**。OPFS 側のエントリ名は `buildRecoveryName()` のまま（あちらはパースされる名前、こちらは人間だけが読む名前）
- **2つの `confirm()` で Cancel の意味は逆**（v4.1〜）。1つ目（提示）の Cancel は**ミラーを削除する** — 名前・開始時刻・サイズを見た上で「要らない」と答えたのだから、起動の度に同じ死んだ run を出し続けるのはデータ保護ではなく催促である。2つ目（削除確認）の Cancel は**保持する** — こちらの Cancel は「ダウンロードが届いていない」の意であり、消せば救出対象そのものを壊す。**この非対称を「一貫性」を理由に揃えてはならない**。どちらもダイアログ本文に Cancel の挙動を明記すること
- **設定永続化**: **localStorage** に JSON 保存。`utils/cookies.ts` の `readJsonStorage` / `writeJsonStorage` / `writeLocalPreference` が唯一の出入口。キー一覧は `theme_preference_v1`・`ui_scale_v1`・`chart_axes_v1`・キャリブレーション・`voltage_config_v1`・`ai_free_labels_v1` / `ao_free_labels_v1` / `param_free_labels_v1`・`scriptRunnerCode`（Python。旧 `scriptRunnerCodeBasic` / `scriptRunnerCodeLua` / `scriptRunnerLanguage` / `notificationsEnabled` / `param_startup_values_v1` は BASIC/Lua・通知機能・Param Editor の Default 列の撤去で書込みが無くなった死んだキーとして残置）・`scriptRunnerTabs`・`ai_collapsed` / `ao_collapsed` / `param_collapsed`・`doc_language_v1`・`last_run_version_v1`（前回起動した版。更新後の `Updated vX → vY` ログ用）
  - **Cookie は書き込みのフォールバック兼旧値の移行元**。`localStorage.setItem` が投げる環境（オリジンのサイトデータをブロックした Chrome、Safari プライベートのクォータ超過）では**素のキー**の Cookie へ退避する。したがって**読み側も必ず Cookie を見ること** — `readJsonStorage` が localStorage しか読んでいなかった頃は、この退避が書き込み専用になり、フォールバックが存在する理由そのものの状況で UI 拡大率・スクリプトのコード・折りたたみ状態が毎回消えていた（v4.5 で修正）
  - Cookie からの自動移行機能付き（読込時に localStorage へ移行し Cookie を削除）。**削除は移行が成功したときだけ**行うこと — localStorage 不通時は Cookie 自身がフォールバック先なので、無条件に消すと設定が消える
  - Cookie は**書込み不能時のフォールバック**でもある（localStorage が throw した場合のみ・3.5KB 未満のみ）。常時ミラーはしない: launcher の HTTP サーバーへ毎リクエスト送出されることになるため

### PWA / Service Worker（最重要・絶対条件）
- **ユーザーの99%がPWAとして利用する**ため、「**PWAで確実に動く、確実に更新できること**」が本アプリの絶対条件である
  - オフライン動作や更新過渡期における白画面・ロード失敗を構造的に防ぐため、主要機能・チャート描画の**遅延ロード（React.lazy / 動的 import）は原則禁止**。全アセットを静的バンドル・プリキャッシュし、初回オフライン訪問でも完全動作を保証する
- `sw.js` は全レスポンスに COOP/COEP ヘッダーを注入
- **プリキャッシュ（オフライン対応の要）**: install 時に**全ビルドアセット**（ハッシュ付き JS/CSS バンドル・Pyodide ワーカーチャンク・**Pyodide ランタイム一式（`pyodide/` 配下 約13MB）**・Iosevka woff2・`index.html`・`manifest.json`・`icon.svg`・`icon.png`）をキャッシュ。これによりオンライン初回訪問（＝SW install 完了）以降は ScriptRunner 含め完全オフライン動作。
  - **キャッシュは寿命で3本に分かれている**: `…-shell-<内容ハッシュ>`（アプリ本体 約0.7MB・毎リリース）／`…-pyodide-<pyodide の版>`（約13MB）／`…-fonts-<フォントファイル名のハッシュ>`（約3.8MB）。pyodide / fonts は版が同じ限り**リリースをまたいで同じキャッシュ名**なので、install は**中身を1件ずつ確認して欠けている物だけ取得**する（途中で殺された install の穴埋めも兼ねる）。shell も `assets/`（Vite のコンテンツハッシュ付き＝不変）は旧 shell キャッシュから**コピー**して流用する。結果、通常のリリースで実際にダウンロードされるのは `index.html` / `manifest.json` / アイコンと変わったチャンクだけ（実測：19.5MB → 数百 KB）
  - **install は all-or-nothing のまま**（1件でも失敗すれば install 失敗＝旧版が配信継続）。オフライン保証は分割前と同一
  - **install の最後にキャッシュを名前で開き直して全件を確認する**（`verifyCache`）。`fillCache` は1度開いた Cache オブジェクトへ put し続けるため、その間に**別ワーカーの activate がその名前を消す**と（待機中だった旧版がバッジや窓閉じで適用され、自分の知らないキャッシュを全部消す）、put は切り離されたキャッシュへ黙って成功し、install が「成功」したまま空のキャッシュで waiting → 適用後オフラインで 503、が次のリリースまで続く。確認で失敗させれば install 失敗＝60秒後の定期チェックで入れ直しになる。**この確認を外さないこと**
  - **Pyodide のファイル名はコンテンツハッシュを含まない**（`pyodide/pyodide.asm.wasm`）。キャッシュ名から版を外すと、版上げ時に古い wasm を掴み続ける
  - shell のハッシュは**ファイル名だけでなく中身**から取る。名前だけだと `manifest.json` やアイコンだけを変えたリリースで `sw.js` がバイト同一になり、ブラウザが更新を検知しない
  - キャッシュ照合は全て **`ignoreVary: true`**。プリキャッシュは URL 単位のキーであり、`Vary: Origin` を返すサーバー（vite preview がそう。GitHub Pages は Accept-Encoding のみ）ではモジュールスクリプト要求（Origin ヘッダー付き）が install 時のエントリに当たらず、オンラインでは毎回取得・オフラインでは 503 になる
  - 一覧とキャッシュ名は **`vite.config.ts` の `precache-manifest` プラグイン**（規則の本体は `scripts/precacheManifest.ts`。`tests/precacheManifest.test.ts` が振り分け・版・プレースホルダ欠落時の throw を検査）がビルド時に `dist/sw.js` へ注入（`PRECACHE_MANIFEST` / `PYODIDE_MANIFEST` / `FONT_MANIFEST` / `CACHE_VERSION` / `PYODIDE_CACHE_VERSION` / `FONT_CACHE_VERSION` / `APP_VERSION`）。手書き禁止。プレースホルダが見つからなければ**ビルドを失敗させる**（以前は黙って空のプリキャッシュを出荷しえた）
  - activate は「自分の prefix かつ現行3本のどれでもない」キャッシュを削除する
  - 未ビルドの `vite dev` ではプレースホルダのまま（空配列／`'dev'`）。dev は base が `/` で BASE_PATH 不一致のため SW は実質無効、問題なし
- **fetch は全て cache-first**（ナビゲーションも）。OS 再起動直後のネットワークが「成功も失敗もしない」半端な状態で、network-first だと PWA の窓が数分白いままになったため。鮮度は sw.js の更新サイクルだけが担う
  - ナビゲーションは**実行時にキャッシュしない**（`index.html` はハッシュ付きバンドルと一緒に install で原子的に入れる。新しい index と古いバンドルが組になるとオフラインで白画面）。キャッシュに無い in-scope ナビゲーションはプリキャッシュ済みの shell へフォールバック
  - ナビゲーション以外のキャッシュミスは取得して shell キャッシュへ保存する（install 完了前の要求など）
- `vite.config.ts` の `server.headers` / `preview.headers` でも COOP/COEP を設定
- **更新はヘッダーの Update バッジ**（`utils/swUpdate.ts` + `components/UpdateBadge.tsx`）。普通の PWA の「更新があります」表示と同じ形:
  - `sw.js` の install は `skipWaiting()` を呼ばず、新 SW は **waiting に留まる**（旧版が旧キャッシュのまま配信継続）。見つけたのが起動時チェック・60秒の定期チェック・Application Info のボタン・ブラウザ自身の更新ジョブのどれであっても、install が終わった waiting ワーカーを**モジュールレベルのストア**へ載せるだけ。ヘッダーの Connect の左に `Update v<新版>` が出て、**押したときだけ** `SKIP_WAITING` → activate（旧 shell 削除）→ `controllerchange` で無条件リロード
  - **モーダル（`window.confirm()`）は出さない**。以前は起動のたびに confirm を出していたが、(1) その間主スレッドが止まる＝ポーリングも止まる、(2) 辞退しても下記の理由で次回起動時に結局切り替わる＝「毎回聞かれるのに断っても意味が無い」だった。**確認ダイアログ型の更新経路を復活させないこと**
  - **辞退は「今は」であって「ずっと」ではない**: ブラウザは、アプリの窓が全部閉じた時点で waiting の SW を自動で activate する（SW の仕様）。つまり**次回起動時に新版になる**。これは普通の PWA の挙動として**意図的に受け入れている**（版のピン留めはしていない）。バッジは長時間開きっぱなしのセッションを早めに切り替える手段にすぎない
  - バッジは **接続中・ScriptRunner 実行中は描画しない**（リロード＝ポート切断／スクリプト停止）。`applyUpdate()` 自体も `checksSuspended` 中は何もしない
  - バッジは**自分でストアを購読する**（`useSyncExternalStore`）。App に購読させると publish のたびにページ全体（チャート8枚）が再描画される — `useSystemLog` と同じ規則
  - 版の表示（`vX → vY`）は waiting ワーカーへの `GET_VERSION` で取得（500ms タイムアウト。旧ビルドの SW は非応答のため版無しの `Update` 表示へフォールバック）。waiting ワーカーがより新しいビルドに追い越されて `redundant` になったらバッジを消す
  - **activate 後の controllerchange で確認してはならない**（その時点で旧キャッシュは削除済みのため、拒否すると未読込アセットの取得が壊れる）
  - **controllerchange のリロードは「この窓が忙しくない時」だけ**。忙しい＝接続処理中・接続中（`setUpdateChecksSuspended`）またはスクリプト実行中（`setUpdateScriptRunning`）。忙しい間に来たら System Log に INFO を出してリロードを保留し、**暇になった瞬間に**リロードする。controllerchange が忙しい窓に届く経路は2つ:
    - **初回インストール完了**（activate の `clients.claim()`）。初回表示は SW を通らず COOP/COEP が無いので、このリロードが Script Runner を有効にする — 消すのではなく保留する。初回の約19.5MB はモバイル回線で数十秒〜数分かかり、その間に Connect したユーザーをいきなり切断していた。ページが最初から分離済み（`crossOriginIsolated`。vite preview など）なら初回はリロード自体を省く。「管理下だったか」は**イベントごとに更新**すること（起動時に1度だけ記録すると、初回リロードを省いたページの以後の更新が全部「初回」扱いで無視される — 実際に一度そうなった）
    - **別の窓での Update**（activation は登録単位なので、窓ごとのバッジの `busy` では止まらない）。運用は1窓が原則なので窓間の調停はせず、この保留だけを保険にしている
  - 新版の初回起動時は System Log に INFO で `Updated vX → vY` を1行出す（`utils/versionNotice.ts`、localStorage `last_run_version_v1` と `VITE_APP_VERSION` を**数値として比較**。初回起動・同版は出さない。exe の差し替えでも出る。**古い版に戻った場合は WARN で `Downgraded`** — 新旧2つの exe を交互に起動すると、以前はどちら向きでも `Updated` と出ていた）。ダイアログ無しで版が変わるので、「何が起きたか」をここで残す
- **Connect 中は更新チェック自体を停止**: `App.tsx` が `connected` を `setUpdateChecksSuspended()` へ流し、定期チェック・明示チェックの**両方**が no-op になる（`checkForAppUpdate()` は `'suspended'` を返し、Application Info のボタンは disabled）。更新適用＝リロード＝ポート切断・計測停止のため、接続中は確認する意味がない。`setInterval` は `pagehide` でクリーンアップ
- Application Info の「Check for Updates」の結果（`UpdateCheckResult`）は同パネル内のテキスト表示のみ。見つかった版の適用はヘッダーのバッジに任せる（`available` = 「ヘッダーの Update を使え」、`downloading` = 「準備ができたらヘッダーに出る」）

### Float32 内部表現
- `DataPoint.aiRaw` / `aiPhysical` / `aiVoltage` は `Float32Array`
- Modbus ADC 最高精度 ≈ 22bit < Float32 仮数部 24bit → 精度ロスなし
- メモリ使用量: 65,536点時に約 **8MB 節約**（128B → 64B / チャネルセット）
- `ModbusSimplePlotter` は `Float32Array` 頂点バッファ（`Float64` 原点シフト後）で直接 GPU へ転送可能
- TSV 書き出しは `Float32Array` のまま Worker へ structured clone で渡す（**転送リストを使わない** — 呼び出し側の配列はチャート表示と共有されており neuter してはならない）。`Array.from()` 変換は行わない

## 検討済みの最適化と、その危険性（v7.1.0 時点の計測。実施済みのものは見出しに明記）

いずれも計測まで済ませてある。**数字と却下理由はここに書いてあるものが実測値**なので、
やり直す前にまず読むこと。当初案がそのまま危険だったものが2件ある。

### フォントのサブセット化（効果 −2.56MB ×3か所 / 条件付きで可）

`@fontsource/iosevka` の "latin" は名前に反して**Latin だけではない**。実測で
**5,706 コードポイント / 29,912 グリフ**、ギリシャ・キリル・数学記号・矢印・罫線・幾何図形・
点字・IPA・数学英数字まで入っている（CJK と `⚠`(U+26A0) は元から非収録＝既にフォールバック）。
1ウェイト約 965KB × 4 = 3.96MB がここから来ている。

- **「ASCII + Latin-1 で足りる」は誤り**。ラベル / Device Memo / スクリプトに `Ω` `μ` `→` `±` `─` を
  打った瞬間フォールバックし、**等幅が崩れて桁がずれる**（ログと TSV プレビューで効く）
- 手書きの範囲リストは静かに欠落する。実際、最初に書いた範囲表は**アプリ自身が使う
  `U+025B`(ɛ) と `U+23CE`(⏎) を落としていた**
- 技術UI向けブロック（Latin 拡張・IPA・ギリシャ・キリル・句読点・矢印・数学・罫線・図形・記号）＋
  **ソース全文字**で 3.96MB → **1.40MB**
- `subset-font`（harfbuzz-wasm）で **GSUB 162機能と GPOS が全て保持される**ことを確認済み
  （`calt` / `dlig` / `ccmp` / `locl` / `ss*`）。合字・字形・カーニングは無変化
- 出力は**バイト単位で決定的**。コンテンツハッシュが毎ビルド動く問題は起きない
- **実施するなら3点セットが必須**:
  1. 控えめな文字集合（上記ブロック）にする
  2. **`src/` に現れる全文字がサブセットに含まれることをビルド時にアサートし、欠けたら失敗させる**
  3. 結果をキャッシュする — **4ウェイトのサブセットに約45秒かかる**（現状のビルドは1.7秒）。
     `@fontsource/iosevka` のバージョンと文字集合のハッシュが変わった時だけ再生成すること
- 失敗時の挙動はフォールバック描画のみ。データには影響しない

### Service Worker のキャッシュを「寿命」で分ける（実施済み）

実装と現行の規則は上の「PWA / Service Worker」節を参照。ここには却下した代案だけを残す。

**「緊急度で2段階プリキャッシュ」は却下した。** SW は `event.waitUntil()` の外の処理を保証せず
（アイドルな SW は数十秒で終了させられる）、13.5MB の第2段は遅い回線で高確率に途中で殺される。
かといって waitUntil の中に入れれば何も分割していない。Pyodide を実行時キャッシュ任せにすると、
`activate` が旧キャッシュを消すので**アップデートのたびに**「更新直後にオフラインへ移ると
ScriptRunner が無い」が再発する。オフライン動作は PWA にしている理由そのものなので割に合わない。

- なお SW 登録は `window.addEventListener('load')` なので、**install の 19.5MB は初回描画を
  ブロックしていない**。ここを「初回表示が遅い」と誤診しないこと

### PWA ライブラリ（vite-plugin-pwa / Workbox）への移行（検討して見送り・v7.3.7 時点）

ファイル単位の差分更新は Workbox の主な利点だが、上の3分割＋不変アセットの流用で同等になった。
残る固有要件はどれもライブラリの外に残る: **全レスポンスへの COOP/COEP 注入**（GitHub Pages は
ヘッダーを設定できない。`generateSW` にはプリキャッシュ配信へ書き換えを差し込む口が無く、結局
`injectManifest` で SW を自前で書くことになる）、**接続中の更新停止とバッジ**（`registerType: 'prompt'`
でも表示部品は自分で書く）、launcher 形態での SW 登録解除。加えて既定の
`maximumFileSizeToCacheInBytes`（2MiB）を `pyodide.asm.wasm` が超え、Workbox 本体は 2024 年の移管後
更新が細く、vite-pwa 側は Workbox を fork した新パッケージへの移行を予告している。
得るものが小さく、近いうちに再移行が要る見込みが高いので見送った。

### チャートの遅延ロード（旧 Plotly 時代に検討し却下 — PWA 動作保証を優先）

`ChartPanel` の `Plot` を `React.lazy` で動的 import 化する案を検討・計測したが、**却下した**。
ユーザーの99%がPWA環境でオフライン利用するため、動的 import に伴う非同期チャンク分割は、
オフライン起動やキャッシュ更新時のネットワークフェッチ失敗によるグラフ描画不可・白画面リスクを抱える。
静的 import のまま全アセットを確実にプリキャッシュし、オフライン完全動作と更新信頼性を死守する。

## 主要定数（`src/constants.ts`）

| 定数 | 値 | 説明 |
|------|------|------|
| `AI_CHANNELS` | 16 | AI チャネル数 |
| `AO_CHANNELS` | 8 | AO チャネル数（GP8403） |
| `PARAM_CHANNELS` | 16 | Parameter（スクラッチ値）チャネル数 |
| `AI_START_REGISTER` | 0 | AI Input Register 開始アドレス |
| `AO_START_REGISTER` | 0 | AO Holding Register 開始アドレス |
| `RETRY_DELAY_MS` | 10 | Modbus 通信リトライ前の待機時間 |
| `INPUT_READ_RETRY_WINDOW_MS` | 60000 | AI 読取りリトライ制限の評価ウィンドウ |
| `INPUT_READ_MAX_FAILURES_PER_WINDOW` | 10 | ウィンドウ内 AI 読取り最大失敗回数 |
| `OUTPUT_HOLDING_RETRY_WINDOW_MS` | 60000 | AO 書込みリトライ制限の評価ウィンドウ |
| `OUTPUT_HOLDING_MAX_FAILURES_PER_WINDOW` | 10 | ウィンドウ内 AO 書込み最大失敗回数 |
| `CHART_RENDER_TARGET_POINTS_GPU` | 8192 | WebGL2 GPU 描画時の Chart M4 描画点数目標（8192点以下は無間引き、最大 1.5×） |
| `CHART_RENDER_TARGET_POINTS_CPU` | 1024 | Canvas2D フォールバック時の Chart M4 描画点数目標（最大 1536点） |
| `SAVE_BUFFER_MAX_POINTS` | 65536 | 保存中キャプチャバッファの最大点数（達すると Origami 折り畳みで 1/2 に縮小） |
| `NON_SAVING_CHART_PREVIEW_POINTS` | 600 | 非保存時チャートのプレビュー点数（×100ms ≒ 60秒） |
| `BATCH_FLUSH_THRESHOLD` | 5 | バッチフラッシュのペンド件数閾値 |
| `BATCH_FLUSH_INTERVAL_MS` | 100 | バッチフラッシュの最大遅延 |
| `CHART_REDRAW_INTERVAL_MS` | 200 | チャート再描画の最小間隔（制約時は `CHART_REDRAW_INTERVAL_CONSTRAINED_MS` = 500ms） |
| `CHART_REDRAW_INTERVAL_CONSTRAINED_MS` | 500 | CPU 描画・低コア数時の再描画最小間隔 |
| `TSV_FLUSH_MAX_ROWS` | 500 | TSV フラッシュを起こすバッファ行数 |
| `TSV_FLUSH_INTERVAL_MS` | 60000 | TSV 定期フラッシュ間隔（低レート時の耐久性フォールバック） |
| `PROMISE_CHAIN_RESET_INTERVAL` | 100 | Promise チェーンをリセットする回数間隔 |
| `TSV_MAX_BUFFERED_ROWS` | 20000 | writer バッファの上限行数。書込みが成功するまで行を捨てないので、失敗し続けるストリームに対する歯止め。超過分は最古から破棄しデータ損失として報告する |
| `TSV_MIRROR_FLUSH_INTERVAL_MS` | 1000 | OPFS ミラーの追記間隔（ストリームとは独立。起動直後の空ミラーを避けるため） |
| `TSV_MIRROR_FLUSH_MAX_ROWS` | 100 | 同・行数キャップ |
| `CHART_INPUT_INTERVAL_MS` | 100 | チャートへの入力レート（固定。ポーリング回数のストライドで実現） |
| `READOUT_PUBLISH_INTERVAL_MS` | 250 | 実測レート・保存点数を React へ渡す間隔 |
| `INPUT_READ_MAX_FAILURE_RATIO` | 0.1 | AI 読取り失敗予算をポーリング頻度に比例させる係数（下限は `INPUT_READ_MAX_FAILURES_PER_WINDOW`） |

**UI の選択肢配列はこの表とファイルの対象外**: `DEFAULT_POLLING_RATE_MS`（固定値。選択肢は無い） / `SAVE_RATE_OPTIONS` / `DEFAULT_SAVE_RATE_MS` / `AO_FULL_SCALE_MV` は `App.tsx` にある。`constants.ts` は「挙動を決めるチューニング値」を持つ場所で、ドロップダウンの中身は UI の一部として使う側に置いてある。下の「定数の一元化」ルールはこの区別を前提にしている。

## 変更時の注意

- 通信方式は「Web Serial API」を基準に記述する（WebUSB は `src/modbus/webusbSerial.ts` のフォールバック）
- **WebUSB 側で「未完了の `transferIn` を溜める」実装は禁止**。`web-serial-polyfill` は `pull()` が転送を await せず、受信 1 バイトにつき 1 転送を宙に浮かせ、Android の pending URB メモリ上限を数十秒で埋めていた（Polling Rate を下げても比例して延びるだけで直らない）。`webusbSerial.ts` は `pull()` が必ず転送を await し、未完了本数を `BULK_IN_PIPELINE_DEPTH`（8）で構造的に抑える。この不変条件を壊さないこと
- ScriptRunner は COOP/COEP が必須。`sw.js` と `vite.config.ts` のヘッダー設定と整合させること
- **`ModbusSimplePlotter` は依存ゼロの WebGL2 + Canvas2D フォールバック構成**（`src/modbus_simple_plotter/`）。Plotly.js / react-plotly.js の重い SVG 軸再構築・`regl` オーバーヘッド・数 MB のバンドルを廃止し、`drawArraysInstanced` による 1.5px アンチエイリアス線（1 drawCall、非有限値ギャップ切断対応）＋ Canvas2D 軸レイヤーへ移行した
- **パラメトリック XY 描画モデルが絶対条件**。X 軸は `time` 以外に任意チャネル（`raw_*`/`phy_*`/`par_*`、計49種・`App.tsx` の `axisOptions`）を選べ、ひずみ-応力の繰り返しヒステリシスループのような **x が非単調・非一意のパラメトリック曲線 (x(t), y(t))** を描く。点を**配列順に結線**するためこれを表現できるが、一般的な line チャートは y = f(x) を前提に **x 昇順ソートを要求**する。チャートライブラリを差し替える場合、**パラメトリック描画モデルを持つことが絶対条件**であり、これを満たさない uPlot（x は数値・一意・昇順が必須）・dygraphs・TradingView Lightweight Charts・TimeChart は**どれだけ軽量でも採用不可**。詳細と比較は `docs/chart-library-comparison.md`
- **静的プロット（ホバー・ズーム無効）を前提に負荷を最小化**（`ChartPanel.tsx` / `plotterRenderer.ts`）。空間インデックスを構築せず、同一条件（サイズ・範囲・テーマ・`displayRevision`）の重複 `render()` や同一軸の `bgCanvas` 再描画をスキップする
- **WebGL2 コンテキスト管理と自動フォールバック**（`plotterRenderer.ts`）。`dispose()` 時に VBO/VAO/Program を破棄し `WEBGL_lose_context` で即座にコンテキストを返却する（`purgeEpoch` バンプ・`Y=----`・空データ・アンマウントすべてで解放される）。また、初期化時に `WEBGL_debug_renderer_info` でソフトウェアレンダラ（SwiftShader / llvmpipe 等）を検出した場合、WebGL2 非対応時、および実行時 `webglcontextlost` 発生時は自動的に `<canvas>` を差し替えて Canvas2D フォールバック（`accel: 'CPU'`、1,024点間引き）へ遷移する
- **チャート間引き（`src/modbus_simple_plotter/decimation.ts`）**: XY パラメトリックモードでは 1px ごとの min/max 間引きがループ形状（囲む面積＝散逸エネルギー）を壊すため、時系列・XY 共通で 2D M4 間引き（`decimate2DM4`）を用いる。WebGL2 GPU 時は目標 `8192` 点（以下は無間引き）、Canvas2D フォールバック時は目標 `1024` 点へ `ModbusSimplePlotter` 内部で自動間引きする。**不変条件：出力の連続する有限2点の間に、元データの無効点（X/Y いずれかが NaN）が存在しないこと** — `chartBuffer.ts` では非有限値を `GAP_SENTINEL` へ写像し、頂点シェーダと Canvas2D 双方で線分を切断する。`tests/m4Decimation.test.ts`・`tests/chartBuffer.test.ts`・`tests/plotterRenderer.test.ts` がこれらの不変条件を検査する。なお保存中の Origami バッファ折り畳み（`foldDataBufferHalf`）は別経路で、既存点の `[0,2,4,...]` 抽出と取り込み stride 倍化だけを行う
- **間引きは列（`AxisColumnCache`）の上で走らせる**（`plotterRenderer.ts` の `getDecimated`）。65,536 点の M4 全走査のコストは大半が「DataPoint をアクセサ経由で読む」部分で、Float64 列の走査にすると 1 回あたり約 2ms → 0.4ms（Bun 実測）。キャッシュは**同じ配列オブジェクトで、先頭と最後にキャッシュした要素が同一のときだけ追記**、それ以外（保存開始・接続・Origami fold＝配列の差し替え、プレビューの先頭 splice、軸変更）は全再読込。**DataPoint を生成後に書き換えないこと** — この不変条件が崩れるとキャッシュが黙って古い値を描く。バッファを in-place で並べ替え・置換する経路を足すなら、配列を差し替えるか `sync` の判定を見直すこと
- **間引き・描画の計算を主スレッドで重くしないこと。** 本アプリはデータロガーであり Modbus ポーリングも主スレッドで回るため、**描画側の負荷はポーリング周期のジッタ＝計測品質の劣化に直結する**。取り込み時の間引きは O(1)/点 を維持し、再描画時の走査が数 ms を超えるなら Worker へ移すこと（`tsvWriterWorker` / `pyodideWorker` に前例あり）
- **`renderBackend`（Application Info の「Chart Renderer」行。チャート毎の GPU/CPU バッジは利用者が行動できる情報ではないため撤去）**は、`ModbusSimplePlotter` が実際に使用しているパス（ハードウェア `WebGL2` = `GPU`、ソフトウェア 3D 回避やコンテキスト失敗/ロスト時の `Canvas2D` フォールバック = `CPU`）を反映する。`App.tsx` は `accel === 'CPU'` のとき再描画最小間隔を `CHART_REDRAW_INTERVAL_CONSTRAINED_MS`(500ms) へ自動で落とす
- **ビルドチャンク分割**（`vite.config.ts`）: 依存パッケージを `vendor` / React を `react-vendor` チャンクへ分離（PWA キャッシュ効率のため）。`build.target` は `es2022`（モダンブラウザ限定のため down-level 不要）
- **プリキャッシュ注入**（`vite.config.ts` の `precache-manifest` プラグイン）: ビルド時に `dist` の全アセットを走査し、shell / pyodide / fonts の3群に分けて `dist/sw.js` の `*_MANIFEST` / `*_CACHE_VERSION` / `CACHE_VERSION` / `APP_VERSION` を置換（詳細は「PWA / Service Worker」節）。`sw.js` 側のプレースホルダ（`const PRECACHE_MANIFEST = [];` / `const CACHE_VERSION = 'dev';` 等）の文字列を変更すると**ビルドが失敗する**（黙って空のプリキャッシュを出荷しないよう、プラグインが不一致で throw する）。アセット追加時は手書き不要（自動で含まれる。`pyodide/` 配下と `.woff2` はそれぞれ専用キャッシュへ振り分けられる）
- **`base` はコマンド分岐**（`vite.config.ts`）: `build` / `preview` は `/modbus_simple_logger/`（GitHub Pages）、`dev` は `/`（sub-path HMR/manifest の不具合回避）。`index.html` の `manifest.json` / `icon.svg` / `icon.png` と `manifest.json` 内の `start_url`/`scope`/`icons` は **base 相対**で記述すること（subdir 直書き禁止）。SW 登録は `import.meta.env.BASE_URL` 経由で base 追従
- **依存ライブラリのバージョン表示は自動生成**（`vite.config.ts` の `DEP_VERSIONS` → `VITE_DEP_VERSIONS`）: `package.json` の `dependencies`/`devDependencies` 全件について **`node_modules/<name>/package.json` の実インストール版**を JSON で注入する（`^19.2.8` のようなレンジではなく実際にバンドルされた版が出る）。`AppInfoPanel.tsx` の `LIBRARIES` は**表示名・パッケージ名・ライセンスのみ**を持ち、バージョンを直書きしないこと。ライブラリ追加時は 1 行足すだけでよく、バージョン更新時の同期作業は不要
- **Prism のグラマーは必要な分だけ個別 import すること**（`utils/prism.ts`、現在は `prism-python` のみ。`prismjs/components/` 一括は ~300 言語がバンドル・プリキャッシュ・exe に載る）。グラマーによっては他のグラマーへの依存があり、import 順を誤ると**モジュール評価時に throw してアプリ全体が起動しなくなる**ことがある（エディタだけの問題では済まない）。**言語を増やす際は依存する他のグラマーが無いか確認すること**。自動ハイライト（DOMContentLoaded 時の全文書走査）は `utils/prismManual.ts` の副作用で無効化しており、これは ES import の巻き上げのため別モジュールでなければならない
- **エディタの Tab/undo は react-simple-code-editor 側の実装を使う**（`components/CodeEditor.tsx`）。v5.0 まで App.tsx に自前の Tab インデント handler があったが、ライブラリ内蔵と同等（2スペース・選択範囲対応）でありながら**ライブラリの undo スタックを迂回して Ctrl+Z を壊す**ため削除した。外から `onKeyDown` で `preventDefault()` するとライブラリ側の処理が丸ごと止まる仕様なので、キー処理を足すときはこの点に注意
- **`global` シム**（`vite.config.ts` の `define: { global: 'globalThis' }`）: CommonJS 依存（`react-simple-code-editor` / `react-draggable` 等）の Node `global` 参照に備えて維持
- **CJS interop**: `utils/interopDefault.ts` の `interopDefault()` は `react-simple-code-editor` 等の CJS default を dev(esbuild)/prod(rolldown) 両対応で正規化する。これらの import を直接呼ばないこと
- ドキュメント更新時は README の技術スタック・ブラウザ要件と整合させる
- `RELEASE_NOTE.md` はタグ間のコミットを要約する。各版にタグ作成日（`YYYY-MM-DD`、軽量タグのみ対象コミットの日付）を記し、最低1行、目標5行、最大20行とする。変更量の少ない版は短く、重要な変更が多い版は項目を分けて記す。タグのない中間版は次のタグに含める
- **パネルの UI 表示名とコンポーネント名は一致しない**（v3.10 で表示名のみ変更）: `ManualPanel` = Connector Manual、`AppInfoPanel` = Application Info（`ScriptRunnerPanel` = Script Runner は v4.6 で名前を揃えた。Python 専用ではなくなったため、旧称 PyScriptRunner から改名した数少ないリネーム例）。ファイル名・`HamburgerMenu` の `key`・state 変数名は旧名のままで、**揃えるためのリネームは行わないこと** — 利得が無いのに import と、`HamburgerMenu` の `key` を読んでいる分岐すべてに波及する。（なお `FloatingWindow` のジオメトリはウィンドウ**タイトル**をキーにしたメモリ内 `Map` で storage には残らず、localStorage のキーも `theme_preference_v1` 等の意味的な名前なので、どちらもリネームの障害ではない。以前ここに挙げていたが誤り。）ドキュメントで UI を指すときは表示名、コードを指すときはコンポーネント名を使う
- **旧 `.card` / `.button-*` / `.input-*` の未レイヤー CSS クラスは撤去済み**（shadcn/ui 移行）。カード・ボタン・入力は `@/components/ui/*` を使い、サイズや余白の上書きは `className` で渡す（`cn()` の tailwind-merge が同種ユーティリティを置き換える。例: `<Card className="p-1">`）。**`index.css` に未レイヤーのコンポーネントクラスを新設しないこと** — Tailwind のユーティリティ（`@layer utilities`）に必ず勝ってしまい、`className` での上書きが効かなくなる。既存の意図的な例外は `.stop-save-pulse`（`recording` バリアントのアニメーション。休止色をユーティリティの背景色に勝たせるため未レイヤー。**点滅は `::before` の `opacity` だけを動かすこと** — `background-color` / `box-shadow` をキーフレームで動かすと保存中ずっと主スレッドで毎フレーム Paint が走り、実測で主スレッドの約6%をポーリングと取り合っていた）、FooterBar のログ行ロール `.script-log-roll-in/out`、CodeEditor の Prism `.token.*` 配色のみ。いずれも未レイヤーなので `className` のユーティリティでは上書きできない
- **`launcher/` は `.gitignore` 対象**。新規ファイルを追加したら `git add -f launcher/<file>` が必要（既存ファイルの更新は不要）。`launcher/bin/` は対象外のまま — exe バイナリは**コミットしない**
- **実行形態の判定に `location.hostname` を使わないこと**。判定は `utils/appMode.ts` の `isLauncherMode` / `isLauncherServed` のみを根拠とし、その実体は launcher が `index.html` の `<head>` へ差し込む `<meta name="msl-runtime">` である。hostname 判定（v3.12 以前）は「launcher だけがループバックを bind する」ことに依存していたため脆く、マーカーを差し込むのは `launcher/server.ts` の `stampRuntimeMarker` の1箇所で、`dist/` 自体は書き換えない（Pages 配信物とバイト同一を維持するため）
- 不要な大規模リファクタリングは避け、目的に対して最小差分で変更する
- `index.css` は `@import "tailwindcss"` + `@custom-variant dark` 構成（Tailwind CSS 4 記法）
- **挙動を決めるチューニング値**は `src/constants.ts` に一元化し、`App.tsx` 等で重複定義しないこと。**UI のドロップダウンの中身**（`SAVE_RATE_OPTIONS` 等）は例外で `App.tsx` にある — 上の定数表末尾の注記を参照
- `DataPoint` の `aiRaw`/`aiPhysical`/`aiVoltage` は `Float32Array` — 新規追加時も同様にすること
- **UI レイアウト**: AI Input カードの縦レベルメーターは `w-4`、AO カードにはレベルメーターを設けない。数値色は `getLevelColor()` で Raw/Phy はレベル連動、Voltage は固定青 (`text-sky-600`) を維持する
- **AI Raw のカード表示は f32t でも整数**（`Math.round`）。混乱を避けるため。小数は TSV・チャート・`GetAiRaw` には残る
- **配色ルール（重要）**: 基調は **緑（emerald）とグレー（slate）**。状態を伝える必要が無い新規 UI 要素は、この2色だけで組む。
  - 緑はライト/ダークで濃淡を変える: 塗り = `bg-emerald-500 text-emerald-950 hover:bg-emerald-400`（Button の `default` バリアント＝トークン `--primary` / `--primary-hover` と同一）、文字/枠 = `text-emerald-600 dark:text-emerald-400` / `hover:border-emerald-400`、選択タブなどの塗り = `bg-emerald-500 text-emerald-950`
  - UI 表示文言は英語で統一する（アプリ既存 UI に合わせる）
  - **状態色は許可されている**（v4.5 で明文化）。禁止されているのは「装飾として色を増やすこと」であって、状態を色で伝えること自体ではない:
    - **警告 = 黄／橙**（`amber` / `yellow`）。「このままだと困ったことになる」「取り戻せないデータがある」の類。文字/枠 = `text-amber-600 dark:text-amber-400`、塗り = `bg-amber-500`
    - **警戒・危険・エラー = 赤**（`red`）。実際に失敗した、または操作すると壊れるもの。ドット = `bg-red-500`、文字 = `text-red-600 dark:text-red-400`（`FooterBar` / `SystemLogBody` の ERROR 表示が基準トークン）
    - **成功・正常 = 緑**、**中立・ロック・無効 = グレー**
  - **色は意味に対して一意に保つこと**。同じ「エラー」を場所によって赤とグレーで出し分けない。逆に、中立的な説明文（ただのヘルプ、機能の解説）に警告色を使わない — **警告かどうかの区別はユーザーが付ける**（v3.18 の Save ボタン注記が amber の初出）
  - 上記4色の外（青/sky・紫・ピンク等）を**装飾目的で新規に持ち込まない**。既存の確立済みセマンティック色（レベルメーターの red/yellow、電圧表示の sky 等）は現状維持でよいが、これらを別の意味へ流用しない
- **ヘッダーの計測表示は `Total:` → `File:` の順で固定**。**幅が変わる項目を後ろに置く**のが理由 — ファイル名は保存開始の瞬間に `-` から実ファイル名へ幅が跳ねる唯一の項目で、先頭にあると隣の数値が毎回横へずれる。これらは位置で読むもの。同じ理由で REC ランプ（旧: `File:` と `Total:` の間）と実測ポーリング周期はフッターへ移した
- **保存していない間の `Total:` は `--:--:-- / # -`**。`00:00:00 / # 0` は読み値であり「保存が開いているのに1行も書けていない」という異常を意味してしまう。Stop Save 後もカウンタはライターと一緒にクリアされるので同じ表示になる。Iosevka ではダッシュが数字と同幅なので、時計が動き出しても行はずれない
- **ヘッダーリンク**: アプリタイトル `ModbusSimpleLogger` は `<a>` タグで GitHub リポジトリへリンクし、`target="_blank" rel="noopener noreferrer"` を付与する
- **キャリブレーションのロック**: ScriptRunner 実行中（`scriptRunner.scriptRunning`）は、スケール係数の書き換えを凍結する。`CalibrationPanel` は a・b セルと Load を無効化し、**オフセット c の直接編集と Tare は許可**（c調整は Tare と等価な原点調整のため）。`InputCalibratorPanel` は「適用」（a/b/c 一括上書き）のみ無効化し、プレビューまでは可能。スクリプトからのキャリブレーション書込み口は `SetAiTare`（c のみ）だけなので、Tare 系のみ通せば実行中の制御ループの Phy スケールが動く事故を防げる。Save 中はロックしない（TSV に raw も常時記録されるため phy は復元可能）
- **Input Calibrator の2方式**（`InputCalibratorPanel` + `utils/calibration.ts`）: HX711(CH00-07)・ADS1115(CH08-15) を**1ウィンドウ**で扱う。チャネル選択は CH00-15 の単一ドロップダウンで、どちらのフロントエンドかは ch 番号（AI マップの前半/後半）から決まる。チップ種別を先に選ばせるタブは置かない（ch の属性であって、ユーザーが選ぶモードではないため）。**既定タブは実測フィット**（仕様書が手元に無い前提。Measured を先頭・初期表示に）。
  - ①実測フィット = `fitCalibration()`（2点→直線 a=0 / 3点以上・3種以上のRaw→2次最小二乗 / Raw2種→直線最小二乗 / それ未満→null）。各行の Grab は タップ=瞬間Raw / 長押し=離すまでの平均Raw。UI は3ゾーン（上部固定=ch/タブ/XYプロット(自前SVG・X:Raw Y:Phy＋フィット曲線)/点数コントロール/列見出し「# Physical Raw」、中央=測定点行のみスクロール、下部固定=プレビュー/適用）で、点数が増えてもプロットと見出しが見え続ける。
  - ②スペック計算 = `specToCalibration(感度, slopePerRaw)` で `b = 感度 × slopePerRaw`, a=0, c=0。`slopePerRaw` は基準（分母）単位ごとに `getChannelInfo(ch).options` が供給する（チップ名・基準単位の見出し・既定単位も同じ1関数が ch から返す）: HX711 は μV/V・mV/V・με の固定傾き（`hx711SlopePerRaw`）、ADS1115 は V/mV のみ（`App.tsx` で `rawToVoltageValue(1, voltageConfig[ch])` から算出）。以前の Raw オプション（傾き1）は `b = 感度` の単なる上書きで意味がないため削除済み。
  - 物理量(Phy)側の単位ラベルは持たない（従来どおり単位なしの Phy 表記）。適用は当該chの a/b/c を丸ごと上書き。TSV エクスポートはウィンドウ名がチップを示さなくなったため、`Sensor` キーで HX711/ADS1115 を別途記録する。
- **Output Setter**（`OutputTesterPanel`）: AO(GP8403) の手動出力窓。UI 名: Output Setter。ch 選択 → 0/0.5/1V 刻みのプリセットは**押下即出力**、手入力欄のみ Apply（打ちかけの数値をハードウェアに送らないため）。物理量スケールは持たない（AI 側のキャリブレーションに相当するものが出力側には無く、扱うのは DAC 実寸の 0-10 V だけ）。未接続時と ScriptRunner 実行中（AO の所有者が二重になる）は出力を無効化する。

## package.json のバージョン更新の絶対的なルール

**バージョンを上げるのはリリース時だけ**。通常のコミットでは `package.json` を触らないこと。

- **修正・機能追加のたびにバージョンを上げない**。1つの作業が3コミットに分かれても、上げるのは
  push/リリースの直前に1回だけ。バージョンは「配布物の識別子」であって作業ログではない
  （PWA の Application Info と GitHub Release のタグが指すのは配布された成果物であり、
  中間コミットには対応する配布物が存在しない）
- したがって**バージョンを上げるのは明示的に「リリース」「Release」と指示されたときのみ**（下記）。
  単なるコミットや作業途中の `push` では絶対にバージョンを上げず、リリース操作も行わないこと
- 採番はリリース分をまとめて1回で判断する:
  - 小規模変更(主観でいいです)ではマイナーバージョンをインクリメント
  - マイナーバージョンが20になる場合は、メジャーバージョンを更新(Linux,Linus Torvaldsの思想)
  - 大規模変更(主観でいいです)ではメジャーバージョンをインクリメント
  - メジャーバージョンのインクリメント時は、マイナーをゼロに

### 桁数は Linux カーネルに合わせる（v7.0〜）

**セマンティックバージョニングではない**。数字が意味を持つのは「どちらが新しいか」だけで、
メジャーの繰り上がりは互換性の宣言ではなく「マイナーが大きくなりすぎた」以上のものではない
（Linus 本人がそう言っている通り）。この方針はユーザーの思想であり、
**"semver ではないので直すべき" という提案は不要**。

**v7 以降は Linux kernel stable version の数字の進みに追従する**。アプリとカーネルのリリースタイミングが異なるため、番号が飛ぶことがある。欠番を埋めるためだけのリリースや連番への付け直しはしない。

- **`7.0` は2桁**。`7.1` に上げた時点から**3桁に切り替える**（`7.1.0` → `7.1.1` → …）
- 3桁になったあとは:
  - **小さな修正 → 3桁目で採番**（`7.1.3`）。Linux の stable 系列に相当し、次の番号が連番とは限らない
  - **通常の機能追加 → マイナーをインクリメントして3桁目を 0 に**（`7.2.0`）。mainline に相当
  - **マイナーが 20 → メジャーを繰り上げてマイナー・パッチを 0 に**（`8.0.0`）
- タグも同じ形（`v7.1.3`）。`git tag --sort=-v:refname` は2桁と3桁が混在しても正しく並ぶ

**桁が増えてもリリース手順は変わらない。** 3桁目だけが動く更新でも、下記のフル手順
（ビルド検証 → exe 生成 → gh-pages 公開 → GitHub Release ＋ exe 添付）を最後まで通す。
「タグだけ打って push」で済ませる軽量経路は**無い** — 配布物が付いてこないバージョンは、
Application Info が名乗る版と Release ページからダウンロードできる版を食い違わせる。

## 「リリース」と言われたときの絶対的なルール

ユーザーが「リリース」「Release」「minor version update with tag and push」と明示的に指示した場合にのみ、
単なる `git push` ではなく**リリース操作**として以下を一括で実行する。
「push」や「commit and push」等の単なる git 操作指示でリリース操作を行ってはならない。

**手順の詳細・コマンド・落とし穴は `.claude/skills/release/SKILL.md` が一次情報源**（Claude Code なら
`/release` で読み込まれる）。exe 生成と GitHub Release 作成まで含めた完全な手順はそちらにある。
以下はその要約:

1. 上記ルールに従って `package.json` の `version` を更新（小規模変更ならマイナーをインクリメント）。
   バージョンはビルド時に `vite.config.ts` から `VITE_APP_VERSION` / `sw.js` の `APP_VERSION` へ
   注入されるため、**他のファイルを書き換える必要はない**
2. `bun run build` を通してから進める（壊れたリリースにタグを打たないため。exe も出すなら
   `bun run launcher:build` が build を兼ねる）
3. 変更とバージョン更新を同一コミットに含めてコミット
4. 注釈付きタグを作成: `git tag -a v3.4 -m "v3.4: <一行要約>"`（既存タグは
   `git tag --sort=-v:refname | head` で確認し、番号を採番する）
5. ブランチとタグの両方を push（`git push origin <branch>` + `git push origin v3.4`）
6. 作業がフィーチャーブランチ上なら、この流れの中で `main` へ**マージコミット付きでマージ**する
7. **`bun run deploy` で Web 版を公開する**（`dist/` を `gh-pages` ブランチへ force push）。
   **main への push では公開されない** — Pages の Source はブランチであり、CI は関与しない
8. `bun run launcher:build` で exe を生成する（成果物は `launcher/bin/modbus_simple_logger.exe`）
9. GitHub Release を作成し、その exe を **`modbus_simple_logger.exe` という名前で**添付する
   （`gh release create <tag> launcher/bin/modbus_simple_logger.exe --title <tag> --generate-notes
   --notes-start-tag <前バージョンタグ> --latest`）

バージョン更新とタグを伴わない push は、デプロイ済み PWA の Application Info が古いバージョンを表示し続ける
ため不可。また、タグだけ打って GitHub Release と exe が欠けた状態も未完了とみなす（v2.14 以降は
全バージョンに exe 付き Release が揃っている状態を維持する）。**`bun run deploy` を欠いた状態も同様に未完了**
（タグと Release だけ新しく、Web 版だけ旧バージョンのまま残る）。

### Web 版の公開（`scripts/deploy-gh-pages.ts`）

- **Pages の Source は `gh-pages` ブランチ / `(root)`**。GitHub Actions によるデプロイは**使っていない**
  （`.github/workflows/deploy.yml` は撤去済み）。公開されるのは**手元でビルドした `dist/`** で、exe と
  同じ「出す前に誰かが動かしたもの」を本番にする方針
  - 旧構成（`actions/deploy-pages`）を戻さないこと。artifact は attempt ではなく **run** に属するため、
    build と deploy が1ジョブだと**再実行の度に同名 artifact が増え**、`deploy-pages` は同名が2つ以上ある
    run を拒否する（v6.6 の run #251 が attempt 1 のデプロイタイムアウト後、この理由で2回続けて失敗した）
- **`git checkout` をしない**のが要点。使い捨ての `GIT_INDEX_FILE` に `dist/` を `add --force`（`dist` は
  `.gitignore` 済み）→ `write-tree` → 親なしの `commit-tree` → そのオブジェクトを直接 push する。HEAD も
  index も作業ツリーも触らないので、**作業中でも安全に実行できる**
- **毎回 orphan commit で force push**（`gh-pages` は常に1コミット）。Pyodide の 13MB がデプロイ毎に
  履歴へ積み上がるのを避けるため。内容が同じファイルは blob が再利用されるので再 push は安い
- **`.nojekyll` はスクリプトが書く**。ブランチ配信は Jekyll を通すため（artifact 配信では通らなかった）
- **`dist/sw.js` の `APP_VERSION` と `package.json` の不一致で中断する**。古い `dist/` を新バージョンの
  名前で公開する事故は、公開後に見分けが付かない
