FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
COPY alembic ./alembic
COPY alembic.ini ./
COPY entrypoint.sh ./
# The entrypoint applies `alembic upgrade head` before uvicorn starts.
ENV RUN_MIGRATIONS=true
EXPOSE 8000
CMD ["sh", "entrypoint.sh"]
