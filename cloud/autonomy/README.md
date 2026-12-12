# Yisle 云端自主活动

个人使用的 Cloudflare Worker。Yisle 同步当前普通会话的近期文字、人设、摘要和选中的自定义 API，Worker 约每两小时尝试生成一条主动消息。会话里的文字和上游密钥加密存放在 SQLite Durable Object。锁屏通知只显示有新消息，正文由 App 取回。使用 ChatGPT 计划或无痕会话时，云端任务暂停。

## 待办

- [ ] 接通并实机验收云端主动消息推送。验证 Yisle 进程未运行或手机锁屏时能收到系统通知，遵循手机的声音设置，点通知打开对应会话。

## 开通荣耀推送

在[荣耀开发者服务平台](https://developer.honor.com/cn/docs/11002/guides/agreement-signed)完成开发者认证，创建 Android 应用。包名为 `com.yanping.qidao`，证书指纹使用**实际要安装的 APK**的签名证书。进入「管理中心 → 生态服务 → 应用服务 → 推送服务」为该应用开通服务。

从应用详情下载 `mcs-services.json`。本地构建时放入 `android/app/`，或将文件完整内容存入 GitHub Actions Secret `HONOR_MCS_SERVICES_JSON`。推送 App ID、Client ID、Client Secret 在下节配置。仓库当前的默认签名文件是公开的，只适合本地测试场景。正式同步真实密钥前，建议为发布包使用自己保管的签名。签名变化会影响原 APK 的覆盖安装，先验证数据备份和恢复。

## 部署新的 Worker

在 `cloud/autonomy/` 目录操作。默认 Worker 名称为 `yisle-autonomy`，部署前在配置中确认选择的是预期的服务。

```sh
npx wrangler login
npx wrangler deploy
npx wrangler secret put SYNC_KEY
npx wrangler secret put STORAGE_KEY
npx wrangler secret put HONOR_APP_ID
npx wrangler secret put HONOR_CLIENT_ID
npx wrangler secret put HONOR_CLIENT_SECRET
```

`SYNC_KEY` 和 `STORAGE_KEY` 分别用不同的 `openssl rand -hex 32` 结果。`SYNC_KEY` 是手机里的连接口令。`STORAGE_KEY` 用来解密云端配置和收件箱，请妥善备份。荣耀 Client Secret 仅用于 Worker。部署使用 SQLite Durable Object，无需另建数据库。

## 手机上验证

1. 安装包含 `mcs-services.json` 的版本，允许 Yisle 发通知。打开一个普通会话，选好一个能从 Cloudflare 访问的 HTTPS OpenAI 兼容上游。
2. 在「我的 → 主动与通知 → 连接云端自主活动」输入 Worker 的 HTTPS 根地址和 `SYNC_KEY`，连接并开启云端自主活动。
3. 确认页面显示荣耀推送设备已登记，点「生成一条测试消息」，锁屏后看是否收到通知。点通知应打开原本的会话并看到主动消息。再换一个 API 上游重复测试，确认下一轮使用了新上游。

本地回归检查可在仓库根目录运行 `node --test cloud/autonomy/worker.test.mjs`。测试使用模拟的中转站和荣耀接口，实机能否收到仍须用已开通的推送配置验收。
