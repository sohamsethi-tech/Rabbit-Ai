FROM node:20-alpine AS builder
WORKDIR /app
ARG VITE_API_URL=http://localhost:4000
ARG VITE_MCP_URL=http://localhost:4001
ENV VITE_API_URL=$VITE_API_URL
ENV VITE_MCP_URL=$VITE_MCP_URL

COPY package.json package-lock.json* ./
COPY backend/package.json backend/package.json
COPY mcp-server/package.json mcp-server/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci --workspace=frontend --include-workspace-root

COPY frontend frontend
RUN npm --workspace=frontend run build

FROM nginx:alpine
COPY --from=builder /app/frontend/dist /usr/share/nginx/html
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
