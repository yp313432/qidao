"""Release checks for the Firebase Android client. Never print configuration values."""
import json
import os
import pathlib
import re
import subprocess
import sys
import zipfile

PACKAGE = "com.yanping.qidao"
CONFIG = pathlib.Path("android/app/google-services.json")


def fail(message):
    raise SystemExit(f"::error::{message}")


def configure():
    raw = os.getenv("FIREBASE_GOOGLE_SERVICES_JSON", "")
    if not raw.strip():
        fail("缺少仓库的 FIREBASE_GOOGLE_SERVICES_JSON。停止打包，避免发布没有 Google 推送的 APK。")
    try:
        data = json.loads(raw)
        project = data["project_info"]
        clients = [c for c in data["client"]
                   if c["client_info"]["android_client_info"]["package_name"] == PACKAGE]
        valid = (data.keys() <= {"project_info", "client", "configuration_version"}
                 and project.get("project_number") and project.get("project_id")
                 and len(clients) == 1 and clients[0]["client_info"].get("mobilesdk_app_id")
                 and any(x.get("current_key") for x in clients[0]["api_key"]))
    except (KeyError, TypeError, ValueError, AttributeError):
        valid = False
    if not valid:
        fail("Firebase 安卓配置无效，必须包含 Yisle 的 com.yanping.qidao 客户端；不能提供服务账号私钥。")
    tmp = CONFIG.with_suffix(".json.tmp")
    with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as out:
        out.write(raw)
    tmp.replace(CONFIG)
    print("Firebase Android client configuration verified.")


def verify(aapt, apk):
    expected = [b"Lcom/yanping/qidao/YisleFcmPlugin;", b"Lcom/yanping/qidao/YisleFcmService;"]
    with zipfile.ZipFile(apk) as archive:
        dex = [archive.read(n) for n in archive.namelist() if re.fullmatch(r"classes[0-9]*\.dex", n)]
        if not all(any(marker in binary for binary in dex) for marker in expected):
            fail("APK 缺少 Google 推送模块，不发布。")
    dump = subprocess.check_output([aapt, "dump", "xmltree", apk, "AndroidManifest.xml"], text=True)
    lines = dump.splitlines()
    for i, line in enumerate(lines):
        if ".YisleFcmService" not in line:
            continue
        service = "\n".join(lines[max(0, i-3):i+5])
        if re.search(r"android:enabled[^\n]*0xffffffff", service) and re.search(r"android:exported[^\n]*0x0\b", service):
            print("APK Google Push plugin and enabled, non-exported service verified.")
            return
    fail("APK 的 Google 推送服务未启用或被公开，不发布。")


if len(sys.argv) == 2 and sys.argv[1] == "configure":
    configure()
elif len(sys.argv) == 4 and sys.argv[1] == "verify":
    verify(sys.argv[2], sys.argv[3])
else:
    fail("用法：android-fcm-build.py configure | verify <aapt> <apk>")
