FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
COPY backend/package.json backend/package.json
COPY mcp-server/package.json mcp-server/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci --workspace=mcp-server --include-workspace-root

COPY mcp-server mcp-server
RUN npm --workspace=mcp-server run build

EXPOSE 4001
CMD ["npm", "--workspace=mcp-server", "run", "start"]
