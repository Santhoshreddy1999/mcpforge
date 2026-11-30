FROM python:3.12-slim

RUN groupadd -r runtime && useradd -r -g runtime -d /app runtime

WORKDIR /app

COPY pyproject.toml .
COPY src/ src/

RUN pip install --no-cache-dir .

USER runtime

EXPOSE 8092

ENV PORT=8092

CMD ["mcpforge-runtime"]
