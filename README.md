# ㄌㄌ照護日誌 V8

V8.0.2（2026-12-14）。正式本機資料沿用 LiliReportV8Live_Working / LiliReportV8Live_History 與原有暫存，不遷入 RC 資料。正式 HTTPS 網址限定 `/lili-pet-report-v8/`。Google OAuth 使用既有日誌專用公開 Client ID、drive.file 權限、指定保姆帳號、正式專用根資料夾。使用者需按「連接 Google Drive」授權，連接期間 App 開啟且網路正常時自動同步；授權到期需重連，不儲存 token，不聲稱背景同步。綠色代表該紀錄已完成雲端版本驗證；橘色仍需處理，紅色需確認，本機不刪除。版本衝突保留雙方資料。正式網址 OAuth、正式根資料夾及隔離測試根上傳/讀回已驗證，首筆實際家庭紀錄仍待手機本人授權後確認。GitHub 僅存程式與品牌資產。

完整開發紀錄：https://github.com/PetSitterLili/lili-pet-report-next/blob/dev/v8-history/docs/2.1-development.md
