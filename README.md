# LabCore 化验室计算

化验室离线计算工具（公式管理 / 正算 / 反算 / 批量录入 / 记录导出），前端是一份离线 HTML，外面套了一层原生 WebView 壳。

- 版本：1.1.0（versionCode 2）
- 体积：debug 894 KB，release（R8 压缩）103 KB
- 依赖：无第三方库，纯 Android Framework + Kotlin 标准库
- 权限：无（不联网、不读存储，导出走系统「另存为」）

## 目录结构

```
app/src/main/assets/index.html      整个应用界面与计算逻辑
app/src/main/assets/manifest.webmanifest   PWA 清单（网页版可安装）
app/src/main/assets/sw.js           网页版离线缓存
app/src/main/java/.../MainActivity.kt     WebView 壳、保存/选文件桥接、返回键、全面屏适配
app/src/main/res/                   图标、主题、备份规则
.github/workflows/build-apk.yml      云端自动编译
```

## 本地编译

```bash
./gradlew assembleDebug       # 产物 app/build/outputs/apk/debug/app-debug.apk
./gradlew assembleRelease     # 产物 app/build/outputs/apk/release/
```

需要 JDK 17。Gradle 版本由 `gradle/wrapper` 锁定为 8.7，无需本地安装。

## 云端编译

推到 `main` 分支即自动触发，产物在 Actions 的 `LabCore-apk` artifact 里，保留 30 天。

## 签名 release（可选）

未配置密钥时只产出 debug 包和未签名 release 包。要做正式签名包，在仓库 Settings → Secrets 里加四项：

| Secret | 说明 |
| --- | --- |
| `KEYSTORE_BASE64` | 签名库的 base64：`base64 -w0 release.jks` |
| `KEYSTORE_PASSWORD` | 签名库密码 |
| `KEY_ALIAS` | 密钥别名 |
| `KEY_PASSWORD` | 密钥密码 |

生成签名库：

```bash
keytool -genkeypair -v -keystore release.jks -alias labcore \
  -keyalg RSA -keysize 2048 -validity 10000
```

## 测试

```bash
pip install playwright && python -m playwright install chromium
python3 tests/smoke.py
```

冒烟测试覆盖：360px / 390px 两个宽度下 6 个页面无横向溢出、无 JS 报错、正向计算出结果、备份与记录能导出、批量录入可用。push 后 CI 会自动跑一遍。

## 签名文件

`release.jks`（别名 `labcore`）不在仓库里，单独保管，丢了就无法给已安装用户推送升级包。

## 数据说明

公式与记录存在 WebView 的 localStorage，卸载或清缓存会丢，请定期用「导出备份」留一份 JSON。
