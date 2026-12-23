# 研究記憶與證據索引

V 為檔案或數字已核，I 為推論，U 為待驗。保留可改變決策的結果。後續追加機制、資料角色、反例和重開條件。詳細重算見 [演算法審查](ALGORITHM_REVIEW.md)。

## 本機來源

路徑相對於專案。指紋為 SHA-256 或其前綴。日期字串沿用資料夾 ID。若檔案未隨版本庫分發，勿以同名新結果代替。

|代號|路徑|核對範圍|
|---|---|---|
|F|reports/performance/v11formal/full/2026-12-21T23-06-51-772Z/results.json|65b1f6468db6，5,200 筆，130 盤 × 2 重複 × 2 步限 × 10 組|
|K|reports/performance/v11formal/known/2026-12-21T22-49-12-744Z/results.json|ebcad0678616，700 筆，30 步 60 題及 80 步 40 題，各七組，已知可行|
|R|reports/performance/v11/2026-12-20T02-41-10-756Z/|進度記錄 31,723／31,723，使用 summary.json 與工作清冊，未逐項重播|
|N|reports/node-curve/full/2026-12-22T02-44-27-055Z/|config.json、boards.json、summary.json。審查截面每組 205／260，摘要 ef9e8ac07289bf534ac10083603957ea0dfcf3dc376ce6d5677fb9fe19578837，可能繼續更新|
|基準|src/solver/v64-r132.json|7d7318f443e20b36c096af9a296580a816cb77630a866d9bdab7f971f177d8f4，查 src/solver/v11.js 的載入方式|

## 避免重走的路

- V　以含 row0 的格值 % 10 比對底色，F 與 R 第 2 階段重合 130 盤，與 reports/performance/v10/2026-12-20T01-55-33-169Z/results.json 重合 80。F 與 K、R 第 6 階段排除 test 和 known 後的 200 盤各重合 0。這只檢查底色，不能還原 R132 訓練來源。R 的 480 盤清冊與現行 prototypes/v11/boards.mjs 的 sealed 定義需分開看。U　未見盤泛化。舊 reports/performance/v7/2026-12-19T13-56-05-230Z/parts 僅見 102／448，不作完整結論。
- V　R 的 prototypes/v11/summary.mjs 在階段 2、3 合併 history、general、compound、hard。階段 2 限時 noReverse 對 r132 在 30、80 步勝平負分別為 18/62/180、44/43/173，達標差 −13、−15。noRepair 分別為 11/166/83、38/135/87，達標差 −2、−3。I　整段移除風險高。U　末段 extra 的獨立效果。
- V　R 階段 3 在 24,000 嘗試下，已知後綴的理想引導相對 plain 留存勝平負為 97/23/0、98/22/0，命中增加 19、31。p1 只有 34/59/27、38/53/29。I　未來資訊有價值。U　實際前綴能否低成本預測，及當前步數模式是否同樣流失。
- V　training_runs/v11formal/history 的 30 份數字輪次 JSON 無 promoted=true。F 的 dynamic 優於 r132 的配對多於落敗，K 的 80 步結果相反。額外模型 v11 未穩定勝 dynamic。I　保留固定基準。U　各元件獨立貢獻及未來學習上限。
- V　N 的 search、timed、solve、unifiedSearch、node_curve 五個來源指紋於審查時吻合。tools/node_plot.mjs 未納入這五項，審查版 afe03abff26b。N 取代較早的中途讀數，僅供形成假說。完整後按 [計時規範](BENCHMARK_PROTOCOL.md) 重核區塊與退步。不得把不同進度的快照相加。

重開順序見 [決策 D06](DECISION_LOG.md)。若有反例，記錄原盤、參數、合法見證及最早分歧位置，保留負結果。

## N 完整結果｜取代中途截面

V　同目錄最終 summary.json 指紋 3154c3d1d418eefe9ed2db2144b4f79c174a50f89a2a519d51852d3d33704a6c。22,880 筆排程與檔案逐筆相符，五項來源、模型及盤面指紋吻合。依儲存欄位重算第一名，未重跑搜尋。見 [配對表](reports/node-curve/paired-2026-12-22.md) 與 [原圖](reports/node-curve/full/2026-12-22T02-44-27-055Z/plot.html)。

- 步數模式無指定需求的 37 盤各兩次，兩步限在 200 ms 已各達下界 134 步。全體 5 筆無合法見證均為步數 80 的 100 或 200 ms。有要求時不可直接套用。固定 3 秒，145k 相對 50k 在步數 80 只新增 1 筆達標卻失去 6 筆。
- 消除 80 從 13 秒增至 20 秒仍有 52 勝 203 平 5 負，共同達標 240 筆合計增加 10C，同 C 的 230 筆合計省 244 步。步數 80 同樣加時卻有 1 筆失去達標，共同達標 238 筆合計多走 6 步。
- I　R01 先驗短解與前十組，另可追查延時後失去的見證。U　20 秒後的曲線、其他寬度、節點與時間交互作用、端到端延遲與全池品質。保留 D00、D04。
