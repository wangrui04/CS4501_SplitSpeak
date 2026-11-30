# Build React frontend
FROM node:22-bookworm-slim AS frontend

WORKDIR /frontend

COPY src/frontend/package*.json ./
RUN npm ci

COPY src/frontend/ ./
RUN npm run build

# Build Python backend
FROM python:3.13-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY src/backend ./src/backend
COPY deploy.py .

COPY --from=frontend /frontend/dist ./dist

ENV PYTHONPATH=/app/src
ENV PYTHONUNBUFFERED=1

EXPOSE 10000

CMD ["sh", "-c", "uvicorn deploy:app --host 0.0.0.0 --port ${PORT:-10000}"]