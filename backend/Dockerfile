FROM node:24-bookworm-slim AS web
WORKDIR /project
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
COPY index.html vite.config.ts tsconfig.json postcss.config.js tailwind.config.ts ./
RUN VITE_TRACKING=0 ./node_modules/.bin/vite build

FROM ghcr.io/astral-sh/uv:0.11.6 AS uv
FROM python:3.12-slim-bookworm AS runtime
COPY --from=uv /uv /usr/local/bin/uv
COPY --from=web /usr/local/bin/node /usr/local/bin/node
WORKDIR /project/backend
ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never PYTHONDONTWRITEBYTECODE=1 \
    PATH="/project/backend/.venv/bin:$PATH" ASO_IN_CONTAINER=1 LANGGRAPH_STRICT_MSGPACK=true \
    UV_NO_PROGRESS=1 LANGSMITH_TRACING=false OPENBLAS_NUM_THREADS=1
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --locked --no-dev --no-cache && node --version \
    && useradd --uid 10001 --create-home --shell /usr/sbin/nologin spectra \
    && mkdir -p /var/lib/autospectra && chown spectra /var/lib/autospectra
COPY --from=web /project/dist /project/dist
COPY package.json /project/package.json
COPY server /project/server
COPY src/engine/intent.ts /project/src/engine/intent.ts
COPY src/types/analysis.ts src/types/planning.ts /project/src/types/
COPY backend/app ./app
COPY backend/migrations ./migrations
COPY backend/alembic.ini ./
USER spectra
CMD ["python", "-m", "app.main"]
