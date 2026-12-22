# Build context MUST be the repository root: `docker build -f packages/agent-service/Dockerfile .`
FROM python:3.12-slim
WORKDIR /app

COPY packages/agent-service/pyproject.toml packages/agent-service/README.md ./
COPY packages/agent-service/src ./src
COPY packages/agent-service/skills ./skills
COPY packages/agent-service/profiles ./profiles
COPY packages/agent-service/plugins ./plugins
COPY packages/agent-service/models ./models
# Production DATABASE_URL points sslrootcert at this file. asyncpg opens it
# from the process cwd, which is /app.
COPY certs ./certs
RUN pip install --no-cache-dir .

ENV PYTHONUNBUFFERED=1
# The installed package lives in site-packages, so the repo-relative defaults
# in config.py would miss; point them at the copied trees.
ENV ASCENT_SKILLS_DIR=/app/skills
ENV ASCENT_PROFILES_DIR=/app/profiles
ENV ASCENT_PLUGINS_DIR=/app/plugins
# Installed into site-packages, so the source-tree default next to this
# package is not where the image keeps the file.
ENV CREATOR_SCORE_MODEL=/app/models/creator-score.joblib
# Writable in the container; Prisma on the web app is the durable board copy.
ENV MARKET_RESEARCH_DIR=/tmp/ascent/market-research
ENV MARKETING_KITS_DIR=/tmp/ascent/marketing-kits
EXPOSE 8790
# Railway injects PORT; fall back to the ascent default for local runs.
CMD ["sh", "-c", "mkdir -p \"$MARKET_RESEARCH_DIR\" \"$MARKETING_KITS_DIR\" && ASCENT_HTTP_PORT=${PORT:-8790} python -m ascent"]
