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
      },
      autorestart: true,
      max_restarts: 5,
    },
  ],
};
