# Multi-stage build for AI-BOS BFF Standalone Server (Production Optimized)
FROM node:20-alpine AS deps
WORKDIR /app

# Install security updates and required tools
RUN apk update && apk upgrade && apk add --no-cache dumb-init

# Enable pnpm
RUN corepack enable

# Copy package files for dependency resolution
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/bff-standalone/package.json ./packages/bff-standalone/
COPY packages/bff-core/package.json ./packages/bff-core/
COPY packages/bff-types/package.json ./packages/bff-types/

# Install production dependencies only
RUN pnpm install --frozen-lockfile --prod

FROM node:20-alpine AS build
WORKDIR /app

# Enable pnpm
RUN corepack enable

# Copy all files for build
COPY . .

# Install all dependencies (including dev) and build
RUN pnpm install --frozen-lockfile
RUN pnpm build

# Production runtime stage
FROM node:20-alpine AS runtime
WORKDIR /srv

# Install security updates and dumb-init
RUN apk update && apk upgrade && apk add --no-cache dumb-init \
    && addgroup -g 1001 -S nodejs \
    && adduser -S bff -u 1001 -G nodejs

# Copy production dependencies
COPY --from=deps /app/node_modules ./node_modules

# Copy built application
COPY --from=build /app/packages/bff-standalone/dist ./dist
COPY --from=build /app/packages/bff-core/dist ./node_modules/@aibos/bff-core/dist
COPY --from=build /app/packages/bff-types/dist ./node_modules/@aibos/bff-types/dist

# Copy production environment template
COPY env.production.example ./env.production.example

# Set ownership
RUN chown -R bff:nodejs /srv

# Switch to non-root user
USER bff

# Environment variables
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

# Performance optimizations
ENV NODE_OPTIONS="--max-old-space-size=512 --gc-interval=100"

# Security headers
ENV FORCE_COLOR=0
ENV NPM_CONFIG_AUDIT=false

# Health check (production-ready)
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e " \
    const http = require('http'); \
    const options = { hostname: 'localhost', port: process.env.PORT || 3000, path: '/api/health', timeout: 3000 }; \
    const req = http.get(options, (res) => { \
    process.exit(res.statusCode === 200 ? 0 : 1); \
    }); \
    req.on('error', () => process.exit(1)); \
    req.on('timeout', () => { req.destroy(); process.exit(1); }); \
    "

# Expose port
EXPOSE 3000

# Use dumb-init to handle signals properly
ENTRYPOINT ["dumb-init", "--"]

# Start server with graceful shutdown handling
CMD ["node", "dist/server.js"]
