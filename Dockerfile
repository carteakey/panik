FROM oven/bun:1-alpine

WORKDIR /app

COPY package.json bun.lock* ./
RUN bun install --production

COPY src ./src
COPY assets ./assets
COPY skills ./skills

ENV PORT=4911
ENV HOST=0.0.0.0
ENV DB_PATH=/data/panik.db

EXPOSE 4911

CMD ["bun", "src/server.ts"]
