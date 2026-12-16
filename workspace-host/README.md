# Yisle 工作区：局域网测试
第一版只允许测试连接和读取所选 Git 仓库的当前分支。不提供 Shell、不写仓库、不推代码。手机发起后，电脑端逐条确认。手机和电脑需要同一个可信 Wi-Fi，不要对外映射端口。

## Windows
准备 Node.js 22 或更新版本与 Git for Windows。先在 Wi-Fi 设置确认电脑的私有 IPv4，以下以 `192.168.1.20` 为例。把证书、私钥和状态存在你自己的私有目录，别放进 Git 仓库或同步文件夹。Git for Windows 附带的 OpenSSL 可从 Git Bash 使用：

```sh
mkdir -p ~/.yisle-workspace
cd ~/.yisle-workspace
openssl req -x509 -newkey rsa:2048 -sha256 -nodes -days 30 -subj "/CN=Yisle Workspace" -addext "subjectAltName=IP:192.168.1.20" -keyout key.pem -out cert.pem
node "C:/你的项目路径/workspace-host/start.mjs" 192.168.1.20 7849 cert.pem key.pem "C:/你明确授权的仓库" state
```

如 Windows 弹出防火墙询问，只允许专用网络；不要开放公共网络。电脑显示指纹，在 Yisle 的工作区逐字核对后输入。电脑键入 `pair` 获取一次性配对码，再到手机完成配对。手机发任务后，电脑输入 `list` 查看，确认该任务的设备、项目、操作后，输入 `approve <任务ID>`。用 `revoke <设备ID>` 撤销该设备。电脑重启不自动续跑任务，但已完成记录可查看。手机主动断开会清除本机凭证；长期撤销还应在电脑执行 revoke。

电脑 IP 变动后需要生成包含新 IP 的证书，核对新指纹后重新配对。若上次进程异常结束、报 `running.lock` 已存在，先确认没有工作区进程，再删除状态目录下的该锁文件。不要删除其他状态文件。

本地测试：`node --test workspace-host/*.test.mjs`。荣耀真机与 Windows 的首次防火墙/局域网联调须另外验证。
