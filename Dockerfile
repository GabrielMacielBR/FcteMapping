# 1) Frontend: Vite + TypeScript + React -> frontend/dist
FROM node:24-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# 2) Backend: FastAPI, que entrega a API e o frontend na mesma origem
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DATA_DIR=/app/data
WORKDIR /app
COPY requirements.lock.txt ./
RUN pip install --no-cache-dir -r requirements.lock.txt \
    && useradd --create-home --uid 10001 collector \
    && mkdir -p /app/data && chown collector:collector /app/data
COPY --chown=collector:collector backend ./backend
COPY --chown=collector:collector config ./config
# Só o que o servidor lê: o build e os dados/ícones de public/ (config/plantas aponta para lá).
COPY --chown=collector:collector frontend/public ./frontend/public
COPY --from=frontend --chown=collector:collector /app/frontend/dist ./frontend/dist
USER collector
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--proxy-headers", "--forwarded-allow-ips", "*"]
