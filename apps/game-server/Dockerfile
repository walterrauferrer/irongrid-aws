# Multi-stage ARM64-ready Dockerfile for IronGrid Game Server
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/game-server/package.json apps/game-server/tsconfig.json ./apps/game-server/

RUN npm install --workspace=@irongrid/shared --workspace=@irongrid/game-server --include-workspace-root=false

COPY packages/shared/src ./packages/shared/src
COPY apps/game-server/src ./apps/game-server/src

RUN npm run build --workspace=@irongrid/shared && npm run build --workspace=@irongrid/game-server

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/game-server/package.json ./apps/game-server/
RUN npm install --omit=dev --workspace=@irongrid/shared --workspace=@irongrid/game-server --include-workspace-root=false

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/game-server/dist ./apps/game-server/dist

USER node
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/health || exit 1

CMD ["node", "apps/game-server/dist/index.js"]
