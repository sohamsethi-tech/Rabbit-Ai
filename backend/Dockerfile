FROM node:20-alpine AS base
WORKDIR /app
COPY package.json package-lock.json* ./
COPY backend/package.json backend/package.json
COPY mcp-server/package.json mcp-server/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci --workspace=backend --include-workspace-root

COPY backend backend
COPY sample-data sample-data
COPY scripts scripts

RUN npm --workspace=backend run prisma:generate
RUN npm --workspace=backend run build

EXPOSE 4000
CMD ["sh", "-c", "npx --workspace=backend prisma db push --skip-generate && npm --workspace=backend run start"]
