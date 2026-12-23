# ComboAuto

目前訓練與測試入口使用 [正式 V11 獨立版](prototypes/v11formal/README.md)。以 `train.cmd` 持續訓練，停訓後執行 `test.cmd`。Web 保留 R132，歷史資料及 [V11 Research](prototypes/v11/README.md) 獨立保存。

## 歷史版本

[獨立 V10 原型與分階段測試](prototypes/v10/README.md) 的進度獨立保存於 training_runs/v10。

## V10 比較

舊版 V10 正式比較沿用 64 盤，新增 16 盤，各測 30、80 步，每次 3 秒，四組共 640 次。

- 如需舊版可使用 `py -3.9 prototypes/v10/train.py` 和 `node prototypes/v10/performance.mjs`。
- `reports/performance/v10/latest.json` 指向預設測試目錄。各階段開始時讀取最近完成評估的候選，包含未晉升輪次。請保持訓練暫停以比較同一輪。[V9 歷史說明](prototypes/v9/README.md)

## 開啟本機 Web

在專案根目錄執行下列指令。首次安裝依賴時先執行 `npm ci`。

```powershell
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

開啟 [AutoCombo](http://127.0.0.1:5173/AutoCombo/)。若服務已在執行，直接開啟連結即可。

「基本設定」的求解器只有「舊版」和「V11」，預設使用 V11。Web 採用 V11 Dynamic（F 組），以固定的 [R132 策略與短期價值權重](src/solver/v64-r132.json) 引導搜尋，結合共通條件反推、結構評分、動態分配搜尋時間及冗步簡化。Web 不執行自主訓練，也不讀取新晉升的模型。

V11 的 Lv1 至 Lv5 搜尋預算依序為 3、5、8、13、20 秒，包含模型推論，另計模型載入及收尾。實際搜尋量隨機器負載改變。

「步數限制」開啟後可輸入 30 或 80。求解時可按「停止搜尋」中止新版背景工作。

兩種模式均先比符石需求、解盾需求，再比已開啟的首消目標。首消優先精確達標，未達標時差距越小越好，且不影響解答紅綠。步數模式先比最少步數，同步數取最高總 Combo。消除模式先比最高總 Combo，同分取最少步數。關閉首消目標會保留所選模式。Top 10 按首消＋疊消分組，預設選取第一名。點選其他組可查看路徑和步數。限時或限節點搜尋無法保證全域最高 Combo。

「解盾設定」提供三個欄位。點選欄位選擇盾種，第二行可調整參數。拖曳左側編號或聚焦後按上下鍵可交換兩列及各自參數，放開後自動重算。拖到欄位外或按 Esc 取消。優先滿足較多盾，數量相同時依新順序比較。

如需舊的四引擎測試，可執行 `node prototypes/v51/performance.mjs`。

演算法與範例見 [共通反推說明](prototypes/unified/routes/README.md)。建置使用 `npm run build`，Web 整合測試使用 `node --test tools/test_unified_web.mjs`。

共通反推的斜轉選單按無、低、中、高分組，百分比是放手時斜步占全部移動的上限。例如果選 20%，走 9 步時最多斜走 1 步。角色符石展開後，各色庫存上限共用一次換色機會，不能把每個顏色的上限相加。庫存預檢不代表一定有合法路徑。

「步數」會增加短路徑搜尋與縮步預算，「消除」保留更多高 Combo 盤面。Lv1 至 Lv5 同時調整節點數、盤面提案、候選數、搜尋寬度、A* 比例與縮步額度。加強驗證另計節點。詳見 [30／80 步比較](reports/unified-web/comparison.md)。在根目錄執行 `node tools/compare_unified_web.mjs` 會使用此次舊版快照重測新版。

## React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
