FROM oven/bun:1.1.38 AS build
WORKDIR /app
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile || bun install
COPY . .
RUN bun run build

FROM oven/bun:1.1.38
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=10000
ENV SALEO_DATABASE_PATH=/app/data/saleo.sqlite
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/server ./server
COPY --from=build /app/client ./client
RUN mkdir -p /app/data
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||10000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["bun","server/src/index.ts"]
