# BTC SMC · 3-Indicator Live Dashboard

Bảng điều khiển phân tích kỹ thuật 4 khung theo phong cách TradingView, kết hợp 2 thư viện mã nguồn mở:
- **Backend**: [`smart-money-concepts`](https://github.com/joshyattridge/smart-money-concepts) (Python) + FastAPI + WebSocket + dữ liệu trực tiếp OKX (`BTC-USDT`, `ETH-USDT`, `SOL-USDT`).
- **Frontend**: [`lightweight-charts`](https://github.com/tradingview/lightweight-charts) (TypeScript / Vite) chính chủ từ TradingView.

## 4 Khung chức năng
1. **HMS · Holographic Microstructure (`1D`)**: Nến + 3 đường sóng EMA (9/21/50) + điểm Swing High/Low, BOS, CHoCH + HUD (`Flow`, `Struct`, `Smart$`, `Liquid`, `Diverg`).
2. **Liq Contour Map (`5m`)**: Nến + vùng thanh khoản (Live vs Swept pools) + phân nhóm theo khoảng cách ATR (`<1 ATR`, `1-3 ATR`, `3-5 ATR`).
3. **Market Waves Pro (`1h`)**: Nến + dải sóng ATR + mốc `TP1`/`SL` tự động + HUD (`Volatility`, `Consolidation`, `Wave Rating`, `TrendScore`, `Pressure`) + bảng **MTF Screener** (`5m`, `15m`, `1h`, `4h`, `1D`).
4. **Signal Engine & Confluence**: Nhật ký tín hiệu theo thời gian thực (`SWEEP`, `POOL`, `SCAN`, `STRUCT`, `ALERT`) và cảnh báo tự động khi **cả 3 chỉ báo cùng đồng thuận**.

## Cách cài và chạy nhanh trên máy của bạn

### Yêu cầu
- Python 3.10+
- Node.js 18+ (`pnpm` hoặc `npm`)

### Chạy 1 lệnh (macOS / Linux / Termux)
```bash
git clone https://github.com/toancva-hub/btc-smc-dashboard.git
cd btc-smc-dashboard
chmod +x start.sh && ./start.sh
```
Sau đó mở trình duyệt tại `http://localhost:8000`.

### Hoặc chạy thủ công từng bước (Windows / macOS / Linux)

**1. Build Frontend:**
```bash
cd frontend
npm install
npm run build
```

**2. Cài và chạy Backend (tự phục vụ luôn giao diện đã build):**
```bash
cd ../backend
python3 -m venv .venv
# Linux/macOS:
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000

# Windows (PowerShell):
# .venv\Scripts\pip install -r requirements.txt
# .venv\Scripts\uvicorn main:app --host 0.0.0.0 --port 8000
```
Mở trình duyệt tại `http://localhost:8000`.
