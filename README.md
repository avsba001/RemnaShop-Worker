# RemnaShop-Worker

[![部署到 Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/avsba001/RemnaShop-Worker)

当前为迁移测试版。请使用独立测试机器人、测试商户和测试面板。

在 Cloudflare 部署页授权 GitHub 并确认 Worker 和 D1 资源名称。部署后打开 `/health` 触发空库初始化；同一数据库重启或重复部署不会清空数据。这个检查不验证外部服务。

独立测试机器人需要配置 Worker Secret `TG_WEBHOOK_SECRET`，并注册路径 `/telegram/webhook` 的 Webhook，注册时使用相同的 secret_token。不要把凭据提交到 Git。

## ZPAY 续费联调

续费收款和面板交付默认关闭。隔离联调环境需要配置 `ZPAY_RENEWALS_ENABLED=1`、`ZPAY_PID`、Worker Secret `ZPAY_KEY` 和 `PAYMENT_PUBLIC_URL`（Worker 对外 HTTPS 源地址，可选 `ZPAY_CID` 指定通道）。`PANEL_URL` 和 `PANEL_TOKEN` 应指向隔离面板环境。

从「我的订阅」重新选择套餐后才会生成可付款续费订单。旧测试订单保留原样。回调 `/payments/zpay/notify` 验签并保存到账流水，Cron 每五分钟处理到账队列。浏览器返回页仅提示回 Telegram 查询状态。交付结果不明时，管理员可在「订单审计 → 待核对」查看到账流水并与面板记录核对。

## ZPAY 新购联调

新购由 `ZPAY_PURCHASES_ENABLED=1` 单独启用，默认关闭。复用 ZPAY 商户配置及付款回调。管理员在「套餐管理 → 开通参数」配置流量、重置周期与内部组 UUID。未配置的套餐不会出现在新购付款入口。买家可从「我的订单」打开已交付订单的订阅链接。面板建号结果不明时保留到账流水并转为待核对，不自动重发。

## 人工支付宝联调

默认关闭。管理员在机器人「收款设置 → 支付宝人工审核设置」上传并预览收款码，再确认开启，无需手填 `file_id`。未上传时，买家会看到联系客服的提示。此前的 `MANUAL_ALIPAY_ENABLED` 和 `MANUAL_ALIPAY_QR_FILE_ID` 在未保存相应设置时仍作回退。人工收款不依赖 ZPAY；需设置 `ADMIN_ID`、`PANEL_URL`、`PANEL_TOKEN`。新购套餐需配置开通参数，续费需通过归属校验。关闭开关只停止接新单，已有订单仍可提交凭证、审核和交付。

买家按订单提交截图或交易号。管理员在「收款设置 → 待审核订单」查看凭证，登录支付宝确认实际到账后录入交易号与实收金额。截图本身不作为到账依据。驳回后买家可补交原付款凭证，无需重复付款。
