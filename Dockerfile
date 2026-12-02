# The browser bundle is portable. Build it natively when targeting another CPU.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5-debian AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY tsconfig.json vite.config.ts ./
COPY shared shared
COPY web web
RUN bun run build

FROM oven/bun:1.4.5-debian
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 DATA_DIR=/data
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY --from=build /app/dist/web dist/web
COPY server server
COPY shared shared
COPY scripts/check-avif.ts scripts/check-avif.ts
RUN bun run check:avif && mkdir /data && chown bun:bun /data
USER bun
EXPOSE 3000
CMD ["bun", "server/index.ts"]
