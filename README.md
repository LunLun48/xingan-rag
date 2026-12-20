# 刑案匯覽問答（xingan-rag）

以《刑案匯覽》六十卷為語料的檢索增強生成（RAG）問答網頁。用現代中文提問，程式改寫成清代刑案用語去檢索，把檢得的原案交給語言模型作答，每項論斷附案件編號，點編號即可對讀原文。

整個網站是靜態檔案，放在 GitHub Pages 就能用，不需要伺服器或資料庫。

## 一、先在自己的電腦上試

在 Finder 雙擊 `index.html`。不設金鑰也能用「只檢索」與「依律目瀏覽」；要生成回答，按右上角「設定」貼上 API 金鑰再按「儲存」，模型會自動選。預設使用 Gemini，金鑰記在這個瀏覽器。

## 二、放上 GitHub

### 網頁操作（不用指令）

1. 登入 GitHub，右上角 **＋ → New repository**。名稱填 `xingan-rag`，選 Public，勾選（打開）**Add README**，按 **Create repository**。
2. 在 repo 首頁、檔案清單上方點 **Add file → Upload files**。若 repo 是空的、看不到這個按鈕，先點 **creating a new file** 或 **README** 建一個檔案並 Commit，按鈕就會出現。
3. 打開本資料夾，全選**裡面的內容**（`index.html`、`app.js`、`data`、`tools`……）拖進網頁，等上傳完，按 **Commit changes**。拖的是內容，不是 `xingan-rag` 資料夾本身；`index.html` 必須在最外層。
4. 到 **Settings → Pages**，Source 選 **Deploy from a branch**，Branch 選 **main**、資料夾選 **/ (root)**，按 **Save**。
5. 等幾分鐘，網址是 `https://你的帳號.github.io/xingan-rag/`。

### 指令操作

先在 GitHub 建好空的 `xingan-rag`，再執行：

```bash
cd ~/Downloads/刑案匯覽/xingan-rag
git init -b main
git add .
git commit -m "刑案匯覽問答"
git remote add origin https://github.com/LunLun48/xingan-rag.git
git push -u origin main
```

接著做上面的第 4 步。

### 公開之前

- `data/cases.js` 含全書文字。repo 設為 Public，或用 Pages 發布，等於公開全文。請先確認這份電子文本能否公開散布；不能的話就只在本機使用，或放 Private repo 而不開 Pages。
- 免費帳號的 Pages 只支援 Public repo；Private repo 要 GitHub Pro。即使 repo 是 Private，個人帳號的 Pages 網站仍然任何人都看得到。
- **不要把 API 金鑰寫進任何檔案。** 金鑰由每位使用者在「設定」自行輸入，只存在他自己的瀏覽器。

## 三、運作方式

| 步驟 | 做什麼 | 在哪裡執行 | 檔案 |
|---|---|---|---|
| 切案 | 依《刑案匯覽全編》總目的案題逐一定位斷案，析出律目、出處、年份、來文衙門、頁碼 | 事先在電腦上跑一次 | `tools/titles.tsv`＋`tools/build_corpus.py` → `data/cases.js` |
| 擬詞 | 把問題改寫成 3–6 組清代用語，並判斷相關律目 | 檢索模型 | `prompts.js` 的 `PLAN` |
| 檢索 | 折疊異體字後以二字詞 BM25 比對，多組結果合併排名 | 瀏覽器 | `search.js` |
| 選案 | 從前 40 件候選挑出要細讀的，必要時補檢一次 | 檢索模型 | `prompts.js` 的 `SELECT` |
| 作答 | 只依所附原案作答，標明編號 | 作答模型 | `prompts.js` 的 `ANSWER` |
| 核對 | 檢查編號是否在所附案件內、六字以上引文是否真見於原案，查無者標紅 | 瀏覽器 | `app.js` 的 `verify` |

不用向量資料庫的原因：語料約 127 萬字，瀏覽器一秒內就能編完索引；現代語與文言的落差由「擬詞」處理，檢索詞會顯示在回答下方，可以檢查也可以自己改下。

## 四、修改與更新

- **改作答方式**：編輯 `prompts.js`。
- **校改原文**：改 docx 後重跑切案程式，再把新的 `data/cases.js` 上傳覆蓋：

  ```bash
  python3 tools/build_corpus.py ~/Downloads/刑案匯覽
  ```

  程式只用 Python 內建模組，不必安裝套件。案件編號是「卷-目錄題次」，重跑不會變動。案題有誤時改 `tools/titles.tsv`。
- **換模型**：在「設定」選擇。支援 Claude、Gemini，以及 OpenAI 相容介面（OpenRouter、本機 Ollama 等）。

## 五、使用時要留意的

- 案題表 `tools/titles.tsv` 依法律出版社《刑案匯覽全編》總目與分卷目錄辨識整理，共 3,993 題，罕用字可能有誤。
- 現有電子文本缺 425 題的正文，網站標為「缺全文」，只列案題與《全編》頁碼；AI 作答時不會採用這些案件。
- 另有 59 題與鄰題同為一案（一案並列數題，或由眉批立題），全文只歸一題，其餘標明同案編號。
- 底本頁碼由 docx 每頁末尾殘留的倒序數字還原；標「約」者由前後頁推定。引用前請核對紙本。
- 電子文本有簡繁轉換痕跡。「系／係」「諮／咨」「奸／姦」「複／復」已在檢索時視為同字，畫面仍顯示原樣。另有軟體自動換詞造成的誤字，如「監內存有」變成「監記憶體有」、「隨聲接口」變成「隨聲介面」、「因子」變成「因數」。
- 文中 `?`、`■`、`*` 多為缺字，也有部分 `?` 是問號。
- 引文核對只能確認「這句話見於原案」，不能保證解讀正確。論文引用請回到原案與底本。
- 回答只根據檢得的十餘案，不能用來推算全書的數量或比例。
