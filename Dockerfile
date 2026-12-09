FROM oven/bun:1.1.38
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=10000
ENV SALEO_DATABASE_PATH=/app/data/saleo.sqlite

COPY package.json ./
RUN bun install

COPY . .
RUN bun run build
RUN mkdir -p /app/data
RUN chmod +x /app/scripts/container-start.sh

EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||10000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["/app/scripts/container-start.sh"]
