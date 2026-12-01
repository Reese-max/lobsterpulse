# Issue #12 · Provider-native OTel 與 Claude attention hooks

查核日期 2026-12-02（Asia/Taipei）。基準為 `origin/main` `78f5a69bf0fd4ec18d4749804180642a17352d3f`，與查閱當日 GitHub 的 `main` 一致。Refs #12

## 決策

**`RECOMMEND_DROP` · 研究出口 `NARROW`。** 擱置以 Claude 原生 OTel 取代即時 attention hooks 的提案。保留 `PermissionRequest`、`Stop`、`SessionEnd` 等現有訊號。原生 OTel 可作為獨立的用量、工作階段關聯與事後診斷候選。只有擁有者確認能淘汰一條重複用量資料路徑時，才值得先做一次本機 A/B 擷取。現階段的最小變更是這份證據紀錄。

截至查核日，#12 仍開啟。2026-09-16 的留言已得到 `NARROW`，並記錄合成試驗與雜湊。後續合併的 PR #10 交付 #9 合成注意力佇列研究。PR #33 與後續 `6b674f6` 將產品預設收斂到額度模式，降低近期替換 attention hooks 的價值。查核全部 PR、主分支歷史及兩條接收路徑後，沒有找到 #12 的實際 provider-native OTLP 對照收據。 [Issue #12](https://github.com/Reese-max/lobsterpulse/issues/12) · [既有研究留言](https://github.com/Reese-max/lobsterpulse/issues/12#issuecomment-5689472164) · [PR #10](https://github.com/Reese-max/lobsterpulse/pull/10) · [PR #33](https://github.com/Reese-max/lobsterpulse/pull/33)

## 官方契約與現況

| 來源（均於 2026-12-02 重查） | 可核對的訊號與限制 |
| --- | --- |
| Claude Code | `tool_decision` 於權限決定後記錄。`blocked_on_user` span 有等待時間、結果與來源，產生 trace 須 opt in。標準 span processor 在 span 結束後才交給 exporter，批次可能再延後。這兩個訊號無法保證在互動式權限提示仍開著時送達。 [Tool decision](https://code.claude.com/docs/en/monitoring-usage#tool-decision-event) · [Traces](https://code.claude.com/docs/en/monitoring-usage#traces-beta) · [OTel Trace SDK](https://opentelemetry.io/docs/specs/otel/trace/sdk/#built-in-span-processors) |
| Claude Code 契約變動 | 查閱到的 `safety_event` 有一段限版本的歷史契約。v2.1.307–v2.1.311 仍可能依 feature flag 送出，且有提示類型缺口；v2.1.312 起已停止送出。`permission_mode_changed` 描述模式切換。2026 年 9 月留言之後的頁面也列出可把 `tool_decision` 與帶 `tool_use_id` 的 hook 記錄對上的欄位。`PermissionRequest` 本身依 hooks 文件少了 `tool_use_id`，測試時須以 session、單一在途呼叫和時間對照。 [Safety event](https://code.claude.com/docs/en/monitoring-usage#safety-event) · [Permission mode](https://code.claude.com/docs/en/monitoring-usage#permission-mode-changed-event) · [PermissionRequest](https://code.claude.com/docs/en/hooks#permissionrequest) |
| Codex | 舊網址轉至官方 ChatGPT Learn 頁面。`[otel]` 可 opt in OTLP HTTP/gRPC，含 API、SSE、prompt 與工具決定／結果；`log_user_prompt=false` 為文件中的預設。專案層 `.codex/config.toml` 的 `otel` 會被忽略，須在使用者層設定。文件不足以驗收等待邊界或設定減量。 [原網址](https://developers.openai.com/codex/config-file/config-advanced/) · [目前文件](https://learn.chatgpt.com/docs/config-file/config-advanced#observability-and-telemetry) |
| Gemini CLI | issue 的舊頁仍可讀；目前官方文件另列 `telemetry.traces`（`GEMINI_TELEMETRY_TRACES_ENABLED`，預設 `false`）。本機檔案或 collector 可輸出工具事件與 token metrics。`logPrompts` 預設 `true`，須明確關閉；工具參數及共用 `user.email` 仍須檢查並過濾。固定版本輸出與即時等待語意仍未驗證。 [舊文件](https://google-gemini.github.io/gemini-cli/docs/cli/telemetry.html) · [目前文件](https://geminicli.com/docs/cli/telemetry/) |
| Agent Watch | 目前官網說明 hook 驅動 live status，Claude 與 Gemini 的遙測供 token usage，仍列 7 天試用、Basic US$7／月、Annual US$50／年。9 月雷達列出的逐 provider ingress（Claude hooks／Codex events／Gemini OTLP）在目前首頁無法逐一確認。可確認的混合訊號是產品自述。 [Agent Watch](https://agent-watch.com/) · [原始外部雷達](https://github.com/Reese-max/autodev-ng/blob/main/docs/competitive-intelligence/2026-09-15T200024Z-external-radar.md#a2-direct-competitor--agent-watch-uses-hybrid-ingestion-rather-than-one-universal-adapter) |
| GitHub Copilot CLI | v1.0.83（2026-09-04）發布紀錄仍列 Windows 11 工作列的工作階段即時狀態卡。它支持同 provider 一瞥狀態的需求，未提供 Claude 或跨 provider OTLP 接收契約。 [v1.0.83](https://github.com/github/copilot-cli/releases/tag/v1.0.83) |

另有 `claude_code.hook_execution_start` 於一個以上相符的 hook 開始執行時記錄，可供診斷已有 hook。如果用它追蹤 `PermissionRequest`，仍需有對應的 hook。文件未證明移除 hook 後仍會有等待開始事件。 [Hook execution start](https://code.claude.com/docs/en/monitoring-usage#hook-execution-start-event)

## 最低狀態契約

現行 `src-tauri/src/telemetry.rs:192–242`建立向外送出的 OTLP trace exporter，`src-tauri/src/session.rs:849–866` 等處從已處理的事件發出 span。`src-tauri/src/lib.rs:63,4527–4538` 顯示額度模式預設略過 exporter 自動初始化，hook server 仍會接收並交給 session manager（`src-tauri/src/lib.rs:4553–4565`）。因此同一台 collector 若收到 LobsterPulse 自身的 span，必須將其排除於 provider-native A/B 讀回。

| 欄位 | 目前 LobsterPulse hooks（原始碼） | Claude native OTel（官方契約） |
| --- | --- | --- |
| Session identity | 正規化 `session_id` 別名。空值會落入 `<provider>-default`，該彙整值不能當作具名 session 證據（`src-tauri/src/hook_event.rs:54–63`、`src-tauri/src/hook_server.rs:385–388`）。 | 文件支持 `session.id`，`/clear` 會換 ID。可用 `tool_use_id` 對照支援該欄位的工具 hook。跨程序重啟、resume 與同時開啟兩個 session 要實測。 [Standard attributes](https://code.claude.com/docs/en/monitoring-usage#standard-attributes) · [Tool decision](https://code.claude.com/docs/en/monitoring-usage#tool-decision-event) |
| `WORKING` | `SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`／`PostToolUseFailure` 設 `Working`（`src-tauri/src/session.rs:90–138`）。 | prompt/API/tool 提供活動線索。span 以結束後輸出為主，無法等同持續 `WORKING`。 [Events](https://code.claude.com/docs/en/monitoring-usage#events) |
| `WAITING` | `PermissionRequest` → `WaitingForUser`，manager 可產生 `StartedWaiting`。長時間未收到事件可被 aging 設成 `Idle` 或 `Stale`（`src-tauri/src/session.rs:175–180,937–942,1109–1142`）。 | 等待結束後有診斷證據。未找到當前版本在提示開啟且仍未決定時的穩定匯出契約，這段標為 `UNKNOWN`。 |
| `COMPLETED`／ended | `Stop` 設 `Idle`，從 `Working` 轉入時會產生 `Completed`。`SessionEnd` 依 ID 移除 session；有移除到 session 時也回傳 `Completed`（`src-tauri/src/session.rs:175–181,812–815,870–873,912–942`）。 | `assistant_response` 可在一輪內出現多次，`interaction` span 表示互動結束。二者均不足以當作 `SessionEnd` 證據；未觀測到的結束保持 `UNKNOWN`。 [Assistant response](https://code.claude.com/docs/en/monitoring-usage#assistant-response-event) · [Span hierarchy](https://code.claude.com/docs/en/monitoring-usage#span-hierarchy) |
| Freshness | Hook handler 以接收端時間更新 `last_event_time`，aging 有獨立門檻（`src-tauri/src/session.rs:90–93,1109–1149`）。 | 可記錄事件時間、span start/end 與 collector 收到時間。批次延遲、丟失、靜默或重啟期間一律保留 `UNKNOWN`，以 A/B 量測區分。 [Common variables](https://code.claude.com/docs/en/monitoring-usage#common-configuration-variables) |
| Usage | token 欄位可正規化，但只有 `TokenUpdate` 累加這份 session 計數，Claude 的安裝清單未列 `TokenUpdate`。現有 app 另掃 Claude 本機用量來源（`src-tauri/src/hook_event.rs:110–133`、`src-tauri/src/session.rs:144–173`、`src-tauri/src/hooks_configurator.rs:353–362`、`src-tauri/src/lib.rs:4462–4479`）。 | 文件支持 `claude_code.token.usage`、`claude_code.cost.usage`；成本是估計值。需驗證版本固定時的 per-session coverage、聚合語意與重啟後重複計數。 [Token counter](https://code.claude.com/docs/en/monitoring-usage#token-counter) · [Cost counter](https://code.claude.com/docs/en/monitoring-usage#cost-counter) |

## 離線重播

Windows、Python 3.12.13。執行 `python -X utf8 -B docs/research/issue12_wait_replay.py`（結束碼 `0`）。[腳本](issue12_wait_replay.py) 與 [原始 JSON 輸出](issue12_wait_replay.json) 同目錄。JSON 以 UTF-8／LF 保存，SHA-256 為 `fa4d453bc182570c3e93e18e162d3736ba3952c6795086c609e4c84d7ccfc0a9`。

三條合成時間線是允許、拒絕、無提示的活動。本實驗只建模文件列出的最小共同事件及 wait-specific 訊號。前兩條的 hook 在 `t=2s` 收到 `PermissionRequest`；`t=2/3/4s` 時三條原生串流的可見前綴相同。`t=5s` 的決定與完成 span 才區分兩條已發生等待的路徑，所以在等待期間保持 `UNKNOWN`，事後才有 `HISTORICAL` 證據。腳本以訊號一旦可輸出便立刻收到的有利假設，隔離事件可用時間與傳輸延遲。3 秒是 fixture 等待長度；腳本沒有啟動 CLI、認證、socket、collector 或讀取 provider 檔案。這是文件契約的反例，未量測真實 export 延遲或聲稱枚舉所有 runtime 事件。

## 真實 A/B 收據與擁有者決策

擁有者或指定測試者若決定追查用量來源，應在一次獨立的 Windows 測試中，以 disposable Windows profile／Claude 設定目錄與相同的乾淨 fixture 分別跑原生和 hooks。先確認可用的本機 backend 或另行授權測試帳號。測試只採 Claude 互動式 CLI，先記錄 `claude --version`、LobsterPulse SHA／套件雜湊、OS、sink 版本，以及 Codex／Gemini `not exercised`。用無內容的專案、合成文字及一個無外部作用的工具；走 prompt → tool → 權限提示 → 一次允許或拒絕 → turn 完成 → 正常退出。另走無提示對照並重啟 sink／CLI 後重做。用明確的一次性選項避免新增持久權限。若日後驗收 `WAITING` 替換，至少讓 accept/reject 各一次停留 15 秒；用畫面提示出現／消失時間作 ground truth。現有 hook 的 age-out 與非同步順序也要記錄。

| 路徑 | 預期設定與檔案差異，實測請交付 before／after 清單 |
| --- | --- |
| 共同 | Disposable profile、fixture 專案與合成輸入，使用相同 CLI 設定與工具權限；列出 CLI 建立的設定、識別、transcript／log、權限快取與 app 狀態檔路徑及雜湊。測試帳號若必要，只記憑證來源類型及是否有變更。 |
| Hooks | 檢查有效 user settings path（預設 `~/.claude/settings.json`），啟用時寫入 8 個 async command hooks，需套件 sidecar。記錄 app provider 設定、port 檔 `~/.lobsterpulse/port`、loopback `/hook/claude`、設定寫入與還原差異。既有安裝先移除同產品的 hooks 再寫入（`src-tauri/src/hooks_configurator.rs:279–326,341–385,1536–1538`、`src-tauri/src/bin/lobster-pulse-hook.rs:155–175`）。 |
| 原生 OTel | 在原生臂移除 fixture 的 LobsterPulse hooks，啟動 CLI 子程序時設定 `CLAUDE_CODE_ENABLE_TELEMETRY=1`、`OTEL_METRICS_EXPORTER=otlp`、`OTEL_LOGS_EXPORTER=otlp`、`OTEL_TRACES_EXPORTER=otlp`、`CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1`、`OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`、`OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318`。用現成 collector，僅綁 loopback，輸出經過濾的 fixture。記錄 export intervals、sink 設定和捕獲檔，排除繼承的每訊號 endpoint／headers、自訂 headers helper、managed 設定覆蓋及 detailed beta endpoint。 [Claude configuration](https://code.claude.com/docs/en/monitoring-usage#configuration-details) |

**隱私驗收。** 關閉 `OTEL_LOG_USER_PROMPTS`、`OTEL_LOG_ASSISTANT_RESPONSES`、`OTEL_LOG_TOOL_DETAILS`、`OTEL_LOG_TOOL_CONTENT`、`OTEL_LOG_RAW_API_BODIES`；設 `OTEL_METRICS_INCLUDE_ACCOUNT_UUID=false`、`OTEL_METRICS_INCLUDE_REPOSITORY=false`，保留 `session.id`。`user.email`、`organization.id`、`user.id` 與資源／主機欄位仍可能出現，先在 loopback sink 暫存記憶體檢查，再以欄位白名單輸出；共享收據只留測試代號、事件名與必要欄位。用合成 prompt／tool 內容標記查 payload，留欄位名、存在／缺席、命中數與遮罩紀錄。Hook sidecar 一般直接轉送 stdin，連大封包的瘦身欄位都含 `prompt`，也須套用相同的敏感內容檢查（`src-tauri/src/bin/lobster-pulse-hook.rs:27–68,87–111`）。記錄實際連線目的證明 OTLP 只達 loopback。模型推論的任何外部連線另由擁有者核准並記錄；loopback OTLP 設定不會把 CLI 推論改為離線。 [Claude privacy](https://code.claude.com/docs/en/monitoring-usage#security-and-privacy) · [Standard attributes](https://code.claude.com/docs/en/monitoring-usage#standard-attributes)

**交付收據。** 請交付兩條去識別 JSONL，逐筆含 run ID、版本、signal、session 代號、`tool_use_id`（若有）、provider event／span end 時間、接收時間及相對 GUI 時間。附六欄 coverage、錯序／重複／缺漏、重啟前後 ID 配對、age-out、設定差異、OTLP 目的地、及用量與現有來源對帳。如果只能用單一在途工具配對 `PermissionRequest`，明記相關性限制。先由擁有者訂可接受延遲；提案門檻為每次提示出現後 2 秒內、使用者決定前都能看到正確的 live `WAITING`，無提示對照零誤報，正常結束與不明中斷可區分。這是供決策的草案，尚無 runtime 量測。

**重新評估門檻。** 若未來版本出現可在等待中送達的穩定訊號，且六欄、隱私、延遲與移除至少一類 hook/config mutation 均有 A/B 收據，才可另提 `BUILD`，限單 provider 的 opt-in 薄 adapter。若只證實 usage／session correlation，維持 `NARROW`，須證明可替換既有重複用量路徑，並驗收無重複計數及缺漏。若原生臂仍需等量設定、增添資料暴露或不能維持狀態語意，對該替換維持擱置。

實機 CLI 版本、實際 OTLP 與 hook 捕獲、延遲、重啟行為及敏感欄位缺席仍待上述收據。本次完成文件契約查核與離線反例，足以擱置目前的即時替換提案。
