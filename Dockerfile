FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:22-alpine AS build
WORKDIR /app

ARG VITE_API_BASE=/api
ARG VITE_LLM_BASE=/api
ENV VITE_API_BASE=$VITE_API_BASE
ENV VITE_LLM_BASE=$VITE_LLM_BASE

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4173

# 课表 CSV/XLSX/XLS/ICS/TXT 解析沿用小程序端的 Python 解析器
RUN apk add --no-cache python3 py3-openpyxl py3-xlrd

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server ./server

EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:4173/api/health >/dev/null || exit 1

# 启动前先建表/导入快照/创建管理员（需要 DB_DRIVER=mysql）；失败就重启等数据库就绪
CMD ["sh", "-c", "node server/mysql-db.cjs && node server/index.cjs"]
