# Stage 1: Build React + TypeScript + Vite console
FROM node:20-alpine AS frontend-builder

WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Non-root Python 3.12 FastAPI runtime
FROM python:3.12-slim AS runtime

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

RUN useradd -m -u 1000 user \
    && mkdir -p /app/data \
    && chown -R user:user /app

COPY --chown=user:user backend ./backend
COPY --from=frontend-builder --chown=user:user /app/frontend/dist ./frontend/dist

ENV PUBLIC_DEMO_MODE=true \
    SEED_DEMO_DATA=true \
    GATEWAY_DB_PATH=/app/data/gateway.db \
    PORT=7860

USER user

EXPOSE 7860

CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
