FROM oven/bun:1.4.5-debian AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM oven/bun:1.4.5-debian
WORKDIR /app
ENV NODE_ENV=production
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY --from=build /app/dist/web dist/web
COPY server server
COPY shared shared
COPY scripts/check-avif.ts scripts/check-avif.ts
RUN bun run check:avif
EXPOSE 3000
CMD ["bun", "run", "start"]
