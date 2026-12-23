# 用共通條件反推盤面，再找最短拖曳

[同盤比較與逐例結果](comparison.md) · [各題原盤、放手盤面與最短路徑](minimums.json) · [共通語言與規則](../README.md)

本目錄是獨立的 Node 原型。求解指令只用本目錄、上一層的共通條件模組與 Node 內建功能。對照與測試才會讀取現有 Web 核心或專案的獨立驗證器。沒有模型、訓練步驟或新套件。

## 跑一盤

從儲存庫根目錄執行，測試使用 Node 24。依序輸入 JSON 路徑、步數上限與節點預算，命令列數值優先於檔案。省略參數會用七組範例、30 步及 50,000 節點。

```powershell
node prototypes/unified/routes/cli.mjs prototypes/unified/example.json 30 50000
node prototypes/unified/routes/cli.mjs prototypes/unified/example.dsl.json 80 50000
node prototypes/unified/routes/cli.mjs --prove prototypes/unified/routes/triple-23-6.json 30 50000
```

只看最後一條全達成路徑與盤面，可將指令輸出交給 PowerShell。

```powershell
$result = node prototypes/unified/routes/cli.mjs --prove prototypes/unified/routes/triple-23-6.json 30 50000 | ConvertFrom-Json
$result.route | ConvertTo-Json -Depth 10
```

| 欄位 | 用途 |
|---|---|
| `route` | 含額外驗證在內找到的最短全達成解。包含 `path`、放手時的 `goal`、逐批 `groups`、首消＋疊消和 `shortestProven`。若無全達成解則為 null |
| `bounds` | 首批與總 Combo 上界、首消粒數下界、已知矛盾 |
| `targets.boards` | 反推選出的目標盤面。依賴路徑的條件會延後到實際移動時檢查 |
| `exact` | 多目標 A* 到選定盤面集合的最短解。若節點用完，狀態為 `budget` |
| `outcome` | 固定預算內的狀態。`witness` 有全達成解，`impossible` 是預檢矛盾，`none-within-limit` 是窮舉後無解，`unknown` 是預算不足 |
| `best`、`top10` | 固定預算以共通順位比較的首選與各分組代表。可以含部分達成解 |
| `shortest`、`shortestProven` | 固定預算內滿足所有要求的最短已知路徑，以及是否排除了所有更短路徑 |
| `optimalRankProven` | 首選同時達到全達成的總 Combo 上界和最短步數，足以證明首位最優 |
| `supplement` | 只在 `--prove` 啟用時出現。另計節點，可能改進 `route`，保留上述固定預算結果 |

`path` 以 [row, col] 表示，從零起算。第一點是起點，步數是點數減一。row0 在第一列，符石數字 0 至 5 依序是水、火、木、光、暗、心。狀態編碼與斜轉比例沿用上一層原型。每一條路徑至少移動一步。

## 為什麼要保留未指定的格子

[三盾範例](triple-23-6.json) 要求首消 23 顆、6 組，火五顆一組、水三顆兩組，另有火十字和水火連擊相等。把它改寫成共通語言後，火十字和火五顆可以是同一組。水有兩組使火也必須有兩組。三消底線令六組至少需要 18 顆，指定火五顆又多占兩顆。這些限制都能從 group 的筆數、大小、顏色與形狀推得。

```json
["and",
  ["=", ["sum", "group", "size", {"wave":0}], 23],
  ["=", ["count", "group", {"wave":0}], 6],
  ["=", ["count", "group", {"wave":0,"orb":0}],
        ["count", "group", {"wave":0,"orb":1}]],
  [">=", ["count", "group", {"wave":0,"orb":1,"size":5,"pattern":[8642]}], 1]
]
```

上面只摘出部分條件。完整的共通輸入可從 [七組 DSL 範例](../example.dsl.json) 把最後一項目標改成 6。位元圖 8642 代表十字。盤面條件可先依消除事件 `group` 評估，移動歷程 `visit` 則留到實際拖曳。新增只用現有事件欄位的條件可沿用驗證、排序和搜尋。反推器若無法直接推導某個運算式，只把它交給完整條件檢查，搜尋效率可能下降。

此例首批只有 23 格要消除。反向驗證保留另外 7 格為未指定，避免硬選一種填法而拉長路線。這七格仍可能使實際 Combo 變化，最後須以原盤完整重播。把同一盤改成首消 21 顆、7 組則能直接排除，因為一組火五顆加六組最低三顆共需 23 顆。

## 搜尋與證明範圍

1. [庫存和下界](../bounds.mjs) 對必須同時成立的條件傳遞最小組數，再計算顏色庫存及 Combo 上界。一消顏色所有本批可消的珠子都要計入。只有已證明矛盾才略過全達成搜尋，仍保留部分解排名。
2. [目標生成](targets.mjs) 利用共通條件中的組數、粒數、形狀與可用顏色，嘗試分配位置並以局部交換補足其餘格。每張候選皆實際消除與落珠，最多選十張。這是有限候選集，不保證包含所有可達盤面。
3. [移動](moves.mjs) 與 [多目標 A*](shortest.mjs) 從原盤各合法起點出發。一次交換只移動一顆未持有的珠子一格。對未持有珠各自求到目標同值格的最近距離，相加再對目標取最小，得到不高估的剩餘步數下界。允許共用目的格可放寬限制。手持珠可能在 row0 改色，故不計入。等價狀態須保留游標、起手區域、斜轉比例所需資訊，以及自訂需求所讀的經過歷程。
4. [主搜尋](search.mjs) 另以廣度優先搜尋檢查所有短路徑。Beam 同時參考反推盤面距離、條件差距及 Combo，嘗試補到 END 和刪減冗路。評分只用於決定探索順序，最終依符石需求、解盾、首消目標、總 Combo 及步數逐項比較。每個首消與疊消組合保留一個代表，相同優先條件取較短者。
5. [補充驗證](proof.mjs) 對未確定最短的案例，利用 [逐層搜尋](deepen.mjs) 排除較短解。若仍缺全達成路徑，先嘗試 [逐張盤面搜尋](focus.mjs) 和 [反向搜尋](reverse.mjs)。後者從符合條件的局部盤面反推，對各顏色未持有的必填位置計算到原盤的最小一對一搬運距離，超過剩餘步數即可停止。最終只接受正向重播通過的解。

反向窮舉目前限無標記、六色均直橫三消、指定首批組數與粒數、斜轉比例為 0 或 100%、沒有額外歷程條件，且候選分組大小至多六顆。分組或位置列舉超限就回到通用搜尋。額外搜尋也有上限，無法排除更短路徑時會保留未證明狀態。這些限制只影響反向窮舉，其他模式仍能跑主搜尋。

## 重現同盤比較

[固定輸入](../comparison.json) 包含前次測試的盤面、規則、種子和搜尋提示。只取輸入，沒有讀取先前路徑來引導搜尋。35 張不同盤面組成 38 組條件，各測 30、80 步，兩個演算法共 152 次正式求解。相同節點設定不保證相同工作量。為降低互相干擾，建議依序執行。

```powershell
node prototypes/unified/routes/baseline.mjs
node prototypes/unified/routes/run.mjs
node prototypes/unified/routes/certificates.mjs
node prototypes/unified/routes/report.mjs
node --test prototypes/unified/unified.test.mjs prototypes/unified/routes/routes.test.mjs
```

前四條指令重建此目錄內的比較檔案。保存的報告是 Web 整合前的測試，`baseline.mjs` 一律量測舊版 beamSolve。只有 Web 原始碼雜湊與保存紀錄相同時，才可單獨執行 `report.mjs`。整合後請先重新產生基準結果。腳本也會核對盤面雜湊、步數配對，以及最短路徑的重播。逐層排除紀錄需重跑對應搜尋才能再次驗證。每個設定只計時一次，不能據此推估所有裝置的速度。

- [Web 回傳池](web-results.json) 與 [原型候選、目標和路徑](prototype-results.json) 保存固定預算結果。
- [逐例差異](summary.json) 包含排名、同品質配對、耗時及節點數。
- [額外搜尋](certificates.json) 保存逐層統計與路徑。補充驗證不回填固定預算的成績。
- [最短解索引](minimums.json) 每題列出原盤與放手盤面，或列出已證明的矛盾。最短解可有多條，這裡各取一條。
