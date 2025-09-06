# Multi-stage build for AI-BOS BFF Next.js Frontend
FROM node:20-slim AS deps
WORKDIR /app

# Enable pnpm
RUN corepack enable

# Copy package files
COPY package.json pnpm-lock.yaml ./
COPY apps/frontend/package.json ./apps/frontend/
COPY packages/bff-next/package.json ./packages/bff-next/
COPY packages/bff-core/package.json ./packages/bff-core/
COPY packages/bff-types/package.json ./packages/bff-types/

# Install dependencies
RUN pnpm fetch

FROM deps AS build
WORKDIR /app

# Copy source code
COPY . .

# Install dependencies and build
RUN pnpm install --prefer-offline --frozen-lockfile
RUN pnpm build

# Production stage
FROM node:20-slim AS runtime
WORKDIR /app

# Enable pnpm
RUN corepack enable

# Copy built application
COPY --from=build /app/apps/frontend/.next/standalone ./
COPY --from=build /app/apps/frontend/.next/static ./apps/frontend/.next/static
COPY --from=build /app/apps/frontend/public ./apps/frontend/public

# Environment
ENV NODE_ENV=production
ENV PORT=3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD node -e "fetch('http://localhost:3000/api/health').then(r => r.ok ? process.exit(0) : process.exit(1)).catch(() => process.exit(1))"

# Expose port
EXPOSE 3000

# Start server
CMD ["node", "apps/frontend/server.js"]
