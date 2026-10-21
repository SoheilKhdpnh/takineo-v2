# Optional full-stack app image (docker compose --profile full).
# Prefer host `npm run dev` + `docker compose up -d postgres livekit` when disk is tight.

FROM node:24-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev=false

FROM node:24-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ENV PRISMA_DATABASE_ADAPTER=pg
# Prisma generate does not need a live database.
ENV DATABASE_URL=postgresql://takineo:takineo@127.0.0.1:5432/takineo
ENV DIRECT_URL=postgresql://takineo:takineo@127.0.0.1:5432/takineo
# Placeholders so page-data collection can import server env. Real values are
# injected when the container starts.
ENV BETTER_AUTH_URL=http://127.0.0.1:3000
ENV BETTER_AUTH_SECRET=build-time-placeholder-secret-32chars
RUN npx prisma generate && npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nextjs
COPY --from=builder /app/package.json ./
COPY --from=builder /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/lib/generated ./lib/generated
COPY --from=builder /app/next.config.ts ./
COPY --from=builder /app/tsconfig.json ./
COPY --from=builder /app/i18n ./i18n
COPY --from=builder /app/lib/security/browser-security-headers.ts ./lib/security/browser-security-headers.ts
COPY --from=builder /app/messages ./messages
COPY --from=builder /app/content ./content
USER nextjs
EXPOSE 3000
CMD ["npm", "run", "start"]
