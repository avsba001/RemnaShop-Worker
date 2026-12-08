# RemnaShop-Worker

[![部署到 Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/avsba001/RemnaShop-Worker)

当前为测试商店，不支持正式售卖；不要绑定正式机器人或支付商户。按钮须在本项目发布至公开仓库后使用。

在 Cloudflare 部署页授权 GitHub 并确认 Worker 和 D1 资源名称。部署后打开 `/health` 触发空库初始化；同一数据库重启或重复部署不会清空数据。这个检查不验证外部服务。

独立测试机器人需要配置 Worker Secret `TG_WEBHOOK_SECRET`，并注册路径 `/telegram/webhook` 的 Webhook，注册时使用相同的 secret_token。不要把凭据提交到 Git。
