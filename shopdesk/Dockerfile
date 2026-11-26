# Stage 1: build the React PWA
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
ARG VITE_API_URL=/api/v1
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build

# Stage 2: FastAPI + PostgreSQL driver, serving the API and the built PWA
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000
WORKDIR /shopdesk/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/app ./app
COPY backend/alembic ./alembic
COPY backend/alembic.ini ./
COPY backend/entrypoint.sh ./
COPY --from=web /web/dist /shopdesk/frontend/dist
# The entrypoint applies `alembic upgrade head` before uvicorn starts.
ENV RUN_MIGRATIONS=true
EXPOSE 8000
CMD ["sh", "entrypoint.sh"]
