// PM2 托管：pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'wenmai-worker',
      script: './apps/worker/dist/main.js',
      cwd: __dirname,
      env: {
        WENMAI_DATA: './data',
        WENMAI_PORT: '4319',
        // ANTHROPIC_API_KEY / WENMAI_MODEL / WENMAI_SUMMARY_MODEL 由外部环境注入
      },
      autorestart: true,
      max_restarts: 5,
    },
    {
      name: 'wenmai-feishu-bridge',
      script: './apps/feishu-bridge/dist/main.js',
      cwd: __dirname,
      env: {
        WENMAI_WORKER_URL: 'http://localhost:4319',
        // 必填(由外部环境注入)：WENMAI_FEISHU_APP_ID / WENMAI_FEISHU_APP_SECRET
        // 可选：WENMAI_FEISHU_CHAT_ID（事件推送的默认对话；不填则推给最近来消息的对话）
      },
      autorestart: true,
      max_restarts: 5,
    },
  ],
};
