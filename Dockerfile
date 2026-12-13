FROM ubuntu:22.04

# 添加镜像元数据
LABEL org.opencontainers.image.title="OnPush"
LABEL org.opencontainers.image.description="基于 Next.js 与 Cloudflare Workers 的多渠道消息推送服务"
LABEL org.opencontainers.image.source="https://github.com/oxisii/onpush"
LABEL org.opencontainers.image.licenses="MIT"
LABEL org.opencontainers.image.version="latest"

# 设置时区
ENV TZ=Asia/Shanghai
RUN ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone

# 安装基础工具
RUN apt-get update && apt-get install -y \
    ca-certificates \
    curl \
    git \
    gnupg \
    && rm -rf /var/lib/apt/lists/*

# 安装 Node.js（NodeSource 官方仓库，不经外部脚本管道）
RUN mkdir -p /etc/apt/keyrings \
    && curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg \
    && echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_23.x nodistro main" > /etc/apt/sources.list.d/nodesource.list \
    && apt-get update \
    && apt-get install -y nodejs \
    && npm install -g pnpm@9.15.9 \
    && rm -rf /var/lib/apt/lists/*

# 设置工作目录
WORKDIR /app

# 复制项目文件
COPY . .

# 安装依赖
RUN pnpm install --frozen-lockfile

# 复制 wrangler 配置（Docker 使用本地 D1）
RUN cp wrangler.example.jsonc wrangler.jsonc

# 构建项目
RUN pnpm run build

# 暴露端口
EXPOSE 3000

# 设置环境变量
ENV AUTH_TRUST_HOST true
ENV AUTH_SECRET ""
ENV AUTH_GITHUB_ID ""
ENV AUTH_GITHUB_SECRET ""
ENV DISABLE_REGISTER false

# 创建启动脚本
RUN echo '#!/bin/sh\n\
# 创建 .env 文件\n\
umask 077\n\
echo "AUTH_TRUST_HOST=true" > .env\n\
if [ ! -z "$AUTH_SECRET" ]; then\n\
  echo "AUTH_SECRET=$AUTH_SECRET" >> .env\n\
fi\n\
if [ ! -z "$AUTH_GITHUB_ID" ]; then\n\
  echo "AUTH_GITHUB_ID=$AUTH_GITHUB_ID" >> .env\n\
fi\n\
if [ ! -z "$AUTH_GITHUB_SECRET" ]; then\n\
  echo "AUTH_GITHUB_SECRET=$AUTH_GITHUB_SECRET" >> .env\n\
fi\n\
if [ ! -z "$DISABLE_REGISTER" ]; then\n\
  echo "DISABLE_REGISTER=$DISABLE_REGISTER" >> .env\n\
fi\n\
\n\
# 初始化或者更新数据库\n\
pnpm wrangler d1 migrations apply onpush --local\n\
# 确保目录权限正确\n\
chmod -R 700 .wrangler\n\
# 启动应用\n\
pnpm run start\n\
' > /app/start.sh && chmod 700 /app/start.sh

# 非 root 运行
RUN useradd --create-home --uid 10001 onpush \
    && mkdir -p /app/.wrangler \
    && chown -R onpush:onpush /app
USER onpush

# 定义卷
VOLUME ["/app/.wrangler"]

# 设置启动命令
CMD ["/app/start.sh"]
