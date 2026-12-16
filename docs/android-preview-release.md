# 安卓预览版：源码与安装包用同一条线

日常开发从 `codex/yisle-android-preview` 的最新提交开始，验证后推回该分支。不要从旧 APK、
旧 Release 的源码压缩包或分散的测试分支接力。两边都有修改时，先合并最新的远端变更，不强推，
不覆盖另一边的提交。交接时给出分支与提交号；如果发了 APK，Release 要写明它对应的提交号。

GitHub Actions 打包需要仓库的加密密钥 `FIREBASE_GOOGLE_SERVICES_JSON`，内容是
Firebase Android 客户端 `com.yanping.qidao` 的 `google-services.json`，不是 Worker
服务账号私钥。不要把该文件、Worker 凭据或 API key 提交到源码或写入日志。

发布检查拒绝缺配置、包名不匹配，或者实际 APK 未编进并启用 Google 推送原生模块的构建。
现有 APK 不会自动补进缺少的原生模块。Google 能否实际把通知送达手机，仍要用设备实测。
