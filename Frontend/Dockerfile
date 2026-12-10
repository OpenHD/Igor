# ===== Build =====
FROM node:26-alpine AS builder
WORKDIR /app

# Build metadata shown in the footer
ARG FRONTEND_BUILD_TIME
ARG FRONTEND_COMMIT
ARG BACKEND_BUILD_TIME
ARG BACKEND_COMMIT
ENV FRONTEND_BUILD_TIME=${FRONTEND_BUILD_TIME} \
    FRONTEND_COMMIT=${FRONTEND_COMMIT} \
    BACKEND_BUILD_TIME=${BACKEND_BUILD_TIME} \
    BACKEND_COMMIT=${BACKEND_COMMIT}

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Same pnpm version as in package.json ("packageManager")
RUN npm install -g "$(node -p "require('./package.json').packageManager")" \
    && pnpm install --frozen-lockfile

COPY . .
RUN pnpm run build

# ===== Runtime: the server bundle contains all its dependencies =====
FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=4000
COPY --from=builder /app/dist/open-hd-management-frontend ./dist
# Numeric, so Kubernetes can verify runAsNonRoot (1000 = node)
USER 1000
EXPOSE 4000
CMD ["node", "dist/server/server.mjs"]
