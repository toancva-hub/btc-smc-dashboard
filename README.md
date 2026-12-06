# BTC SMC Pro · AI & Quant Intelligence Dashboard (v2.0)

Bảng điều khiển phân tích kỹ thuật 4 khung theo phong cách TradingView Premium, kết hợp:
- **Backend**: [`smart-money-concepts`](https://github.com/joshyattridge/smart-money-concepts) (Python) + FastAPI + WebSocket + SQLite + dữ liệu Spot & Futures trực tiếp từ OKX.
- **Frontend**: [`lightweight-charts`](https://github.com/tradingview/lightweight-charts) (TypeScript / Vite) chính chủ từ TradingView (đã build sẵn vào `backend/static/` để chạy ngay trên Windows không cần Node.js).

## 5 Nâng cấp trí tuệ v2.0
1. **SMC Pro + Dòng tiền Derivatives**: Tự động vẽ vùng **Order Block (OB)** & **Fair Value Gap (FVG)** chưa lấp trên khung 1D, kéo **Funding Rate / Open Interest / Long-Short Ratio**, chấm điểm hợp lưu **0–100 có trọng số** + sinh **Trade Plan (`Entry / SL / TP1 / TP2 / R:R / Grade`)**.
2. **🤖 AI Copilot đọc kèo tiếng Việt**: Bấm 1 nút để AI phân tích bối cảnh, kịch bản, điểm vào và điều kiện hủy kèo (chạy miễn phí ngay với Quant Copilot tích hợp, hoặc cắm thêm key **Gemini / OpenAI** trong mục ⚙️ Settings).
3. **📊 Backtest 300 nến tự động**: Mô phỏng lịch sử 300 nến gần nhất (đã trừ phí 0.08%), tính **Winrate, Profit Factor, Net PnL, Max Drawdown**.
4. **🔎 Quét Top 8 Coin + Bắn Telegram / Discord**: Quét `BTC`, `ETH`, `SOL`, `BNB`, `XRP`, `DOGE`, `SUI`, `AVAX`, xếp hạng theo điểm hợp lưu và tự động bắn tin nhắn Telegram/Discord khi xuất hiện kèo ≥ 72 điểm.
5. **📒 SQLite Signal Tracker**: Tự lưu kèo đã phát và đối chiếu với giá thực tế (`PENDING` → `HIT_TP1` / `HIT_TP2` / `HIT_SL`) để thống kê Winrate thật.

## Cách chạy nhanh trên Windows
1. Tải ZIP: https://github.com/toancva-hub/btc-smc-dashboard/archive/refs/heads/main.zip → Giải nén.
2. **Chạy bản đầy đủ v2.0 (chỉ cần Python 3.10+, không cần Node.js)**: Nhấp đúp `start.bat` (tự cài thư viện lần đầu và tự mở `http://localhost:8000`).
3. **Xem nhanh không cần cài gì cả**: Nhấp đúp `standalone.html` để mở thẳng bằng Chrome/Edge.

## Cách chạy trên macOS / Linux / Termux
```bash
git clone https://github.com/toancva-hub/btc-smc-dashboard.git
cd btc-smc-dashboard
./start.sh
```
