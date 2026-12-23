# ComboAuto 共通條件原型

這裡把一次拖曳記成兩張表。每經過一格就記一筆 `visit`，每一批每一組消除就記一筆 `group`。需求只讀取這些紀錄，用整數運算、比較及布林邏輯表達。未來要加入「首消兩種指定顏色各一組，或第二批消心」之類的需求，可以只改 JSON。

求解、檢查上界和匯出 CNF 都能在 Node 單獨執行。Web 的「共通反推」也透過背景工作載入這裡的求解模組。原型本身不依賴 Web、模型或新套件。只有對照工具和測試會讀取專案現有資料與驗證器。

長路徑實驗請見 [反推盤面與最短路徑原型](routes/README.md)、[30 與 80 步同盤比較](routes/comparison.md) 和 [可重播的最短路徑](routes/minimums.json)。下方指令保留短路徑完整枚舉的用途。

## 先試同一盤

在儲存庫根目錄執行。測試環境為 Node 24。

```powershell
node prototypes/unified/cli.mjs
node prototypes/unified/cli.mjs prototypes/unified/example.dsl.json
node prototypes/unified/cli.mjs --plan
node prototypes/unified/cli.mjs --bounds
node prototypes/unified/cli.mjs --events
node prototypes/unified/cli.mjs --cnf | Set-Content -Encoding ascii -LiteralPath prototypes/unified/example.cnf
node --test prototypes/unified/unified.test.mjs
node prototypes/unified/compare.mjs
```

最後一條會在原型目錄重新產生 [同盤報告](comparison.md) 和 [原始紀錄](comparison.json)。每次計時會有波動。

[一般設定](example.json) 和 [直接寫條件](example.dsl.json) 會編譯成相同計畫。所有模式都可在最後一個引數指定自己的 JSON。預設使用一般設定。複製範例後修改首消顆數與首消組數，結果如下。

| 首消顆數 | 首消組數 | 全需求解 | 代表路徑，以 (row,col) 表示 |
|---:|---:|---|---|
| 23 | 7 | 7+1，1 步 | (4,2) → (4,3) |
| 20 | 6 | 6+2，2 步 | (4,2) → (5,2) → (4,3) |
| 21 | 7 | 可證明不可能 | 一組火 5 加上其餘六組各至少 3 顆，至少 23 顆 |
| 23 | 6 | 兩步內找不到 | 仍保留較高優先需求的部分解 |

前兩列的總 Combo 都達到該盤庫存上界 8。條件包含正數的水火等組、火十字、火 5 顆一組及水 3 顆兩組。水火相等推得火至少要兩組，所以水至少需要 6 顆、火至少需要 8 顆。火十字可以同時滿足五顆一組。

## 共通語言

[plan.mjs](plan.mjs) 轉換 Web 欄位，並把路徑、消除、分組與排序條件放入可序列化的計畫。[language.mjs](language.mjs) 負責型別檢查與編譯。輸入只接受資料，不會執行使用者提供的 JavaScript。

- `["count", 表名, 篩選]` 計算符合條件的列數。`["sum", 表名, 欄位, 篩選]` 加總欄位值。
- 同一列必須符合所有指定欄位。單一欄位若給陣列則代表其中任一值，空物件選取所有列。
- 非負安全整數可用二元 `+` 或 `*` 組合。比較支援 `=`、`!=`、`>`、`>=`、`<`、`<=`。算式和中間結果須在 JavaScript 安全整數範圍。
- `and` 與 `or` 接受一個以上布林值，`not` 反轉，`flag` 將布林值轉為 0 或 1。內部物理與排序公式可用 `["field", 欄位]` 讀取當前紀錄。
- `goals.hard` 為必須成立的陣列。任一失敗即排除。依序滿足的 `goals.requirements`、最多三個 `goals.shields` 及單一 `goals.target` 會影響排序及成功判定。未全滿足時可保留最佳部分解。舊格式與直接條件可合併，符石需求及盾會依序附加，首消目標只能指定一次。

| 表 | 可篩選的數值欄位 |
|---|---|
| visit | id、r、c、first、last、diagonal、adjacent、empty、x、start、end、top、fromTop、originTop |
| group | wave、cascade、orb、size、width、height、mask、pattern |

旗標為 0 或 1。首消 `wave=0`，第一次落珠後 `wave=1`，所有後續批次 `cascade=1`。顏色 0～5 依序為水、火、木、光、暗、心。省略 orb 代表任意。group 另附消除座標 cells 供檢查。visit 包含起點，步數只計 first=0 的列。

舉例來說，以下兩條使用相同運算，分別表示不可碰 X1，以及首消不能消心。

```json
[
  ["=", ["count", "visit", {"x": 1}], 0],
  ["=", ["count", "group", {"wave": 0, "orb": 5}], 0]
]
```

以下可直接放入 `goals.shields` 當成一個新盾。首消火的組數恰為水的兩倍且有消水，或第二批消到至少五顆心。

```json
["or",
  ["and",
    [">", ["count", "group", {"wave": 0, "orb": 0}], 0],
    ["=", ["count", "group", {"wave": 0, "orb": 1}],
      ["*", 2, ["count", "group", {"wave": 0, "orb": 0}]]]
  ],
  [">=", ["sum", "group", "size", {"wave": 1, "orb": 5}], 5]
]
```

遮罩 `mask` 用第 `(row-1)*6+col` 位表示消除區中的一格。`pattern` 是把群組平移到左上角後的遮罩。十字的值為 8642。要加入另一個完整形狀，使用以下命令將字串陣列轉成可貼入篩選的形狀資料。第二個參數為是否允許鏡射，預設允許，會列出可放進 5×6 的旋轉方向。矩形直接指定 width、height、size 等於面積，預設保留方向。

```powershell
node --input-type=module -e "import {variants} from './prototypes/unified/language.mjs'; console.log(JSON.stringify(variants(['110','011'],false)))"
```

## 物理規則與共用紀錄

[events.mjs](events.mjs) 實作交換、複製顏色、尋找直線和四連通群、重力。每色的門檻與消除模式編譯成作用在每格上的判斷式。終局消除一次後可用不同目標反覆評估。

- 盤面 6×6，沿用 `orb + X*10 + 起終點*100 + N*1000`。起終點取 1、2，空格為 -1。row0 不參加消除和落珠。關閉 useRow0 時忽略該列的起終點。
- row0 起手時複製顏色到下一格，保留目的珠標記。再次碰 row0 的合法記法為路徑停在 row1。一般起手碰 row0 則路徑包含該格並結束，顏色複製回上一格。斜碰時依實際經過的兩格處理。
- X1 禁止進入，X2 與 END 只能最後進入。N1 永不消，N2 在真正首消後才可消。直橫消標出達門檻的整段，再將相鄰同色已消格合併。相連消使用上下左右。允許重訪。疊消只有重力，沒有隨機補珠。
- 預設可用 row0、可斜轉、不疊消，最多 2 步。與 Web 的候選池一致，至少移動 1 步。`diagonalPercent` 可設 0～100 的整數，依放手時斜步數除以總步數檢查。亦可指定 `diagonal` 為 none、low、medium、high，後三者從輸入的 `diagonalLevels` 讀取對應百分比。本原型沒有替低、中、高指定固定比例。
- 可在輸入額外提供 `"paths": [[[4,2],[4,3]], [[4,2],[5,2],[4,3]]]`，供 --events 逐條驗證或 --cnf 限定候選池。一般求解仍依步數上限枚舉。
- 重用紀錄時，先用 `evaluator(makePlan(board, options)).observe(path)` 取得紀錄，再交給另一個 evaluator 的 `assess(facts)`。盤面或物理規則不同會拒絕共用。候選池若已被舊目標的硬限制篩選，改變限制後仍須補回先前被排除的路徑。

## 上界、排序與證明範圍

[bounds.mjs](bounds.mjs) 對首消及全部批次分別計算庫存上界，枚舉不改色及最多改一顆的寬鬆庫存。另依必須成立的聯立條件傳遞組數下限，估算必需材料與額外消耗。不同顏色或同色不同大小互斥，可相加。可能重疊的需求取較大下限。未證明必須成立的分支不預扣材料。

`initialUpper`、`totalUpper` 是無條件上界。`goalInitialUpper`、`goalTotalUpper` 只適用於滿足全部目標的路徑。例如 9 顆火、最低三消，指定火 5 一組後，火的組數上界從 3 降到 2。預檢還會檢查固定起終點距離及形狀是否符合直線門檻。區間推導會放寬部分幾何、移動和條件間的關聯，因此 `impossible=false` 只代表尚無矛盾證明。

[solver.mjs](solver.mjs) 按合法性、符石各項完成旗標、通過盾數與欄位順序、目標命中、總 Combo、較短步數比較。只在首消與疊消都相同時競爭同一代表，最多保留十組。不會因完整目標不可能而丟掉部分解。

| allGoals | 意義 |
|---|---|
| witness | 找到可重播的全需求路徑 |
| impossible | 庫存、幾何、條件或步數限制已證明全需求矛盾 |
| none_within_limit | 指定步數內完整枚舉後無全需求解 |
| unknown | 節點用盡且沒有找到全需求解，仍可能有解 |

`complete` 指枚舉有無跑完。上限預設 100,000 個節點，可用 maxNodes 修改。只有跑完才能據此主張指定步數範圍內的 Top 10 最佳性。完整枚舉成本隨步數快速增加，適合用來交叉檢查短路徑。所有實驗都未訓練模型。

## 如何讀取 3-CNF

[cnf.mjs](cnf.mjs) 以二進位選擇一條候選路徑，從這條路徑的紀錄取得 count 與 sum，再將整數加乘、比較、布林連接編成邏輯閘與等價子句。短子句用兩個輔助變數補到每句恰好三個不同變數。DIMACS 的 `c selector` 由低位到高位列出選擇變數，`c path` 列出候選編號與路徑格號（row*6+col）。未使用的編號一律排除。

這份公式回答「給定路徑集合內是否有一條同時通過所有條件」。若未提供 paths，程式會先完整枚舉，截斷時拒絕匯出。交換和消除在產生候選事件時已執行，未把任意長度的物理過程展成 SAT。排序與最短步數由共通計畫的 order 比較。新增目標若需要新的物理行為或未記錄的資訊，仍須擴充事件產生器。
