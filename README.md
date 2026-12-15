# LabCore 化验室计算

化验室离线计算工具（公式管理 / 正算 / 反算 / 批量录入 / 记录导出），前端是一份离线 HTML，外面套了一层原生 WebView 壳。

- 版本：1.2.1（versionCode 4）
- 体积：debug 约 900 KB，release（R8 压缩）约 110 KB
- 依赖：无第三方库，纯 Android Framework + Kotlin 标准库；同步服务端零 npm 依赖
- 权限：无（不读存储，导出走系统「另存为」；云同步按需访问单一地址）

## 目录结构

```
app/src/main/assets/index.html      整个应用界面与计算逻辑
app/src/main/assets/config.js       云端地址默认值（留空=纯离线）
app/src/main/assets/cloud.js        云同步、团队记录页、设置页云卡片
server/server.js                    团队同步服务 · Node 版（18+，无依赖，存 JSON）
server-cloudflare/                  团队同步服务 · Cloudflare Workers + D1 版（免费额度够用）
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

## 团队云同步（可选）

默认是纯离线版：不填服务器地址，App 只在本机存数据，界面上也不出现任何云端入口。想要「同事之间能看到彼此的计算结果」，先选一种部署方式，再在 App 里填地址。

### 方式一：Cloudflare 免费版（推荐，不用买服务器）

免费计划每天 10 万次请求、D1 5GB 存储，20 人低频用不到零头，而且没有休眠。

```bash
npm i -g wrangler
wrangler login
cd server-cloudflare
npm install
wrangler d1 create labcore        # 把返回的 database_id 填进 wrangler.toml
npm run init:remote               # 建表
wrangler deploy                   # 拿到 https://labcore-sync.xxx.workers.dev
```

要邀请码就再跑一句 `wrangler secret put INVITE_CODE`。

注意两点：默认的 `*.workers.dev` 域名在国内访问时常抽风，绑一个自己的域名（Cloudflare 控制台 → Workers → 自定义域）会稳很多；另外 Workers 免费计划每次请求只有 10ms CPU，所以口令哈希用的是 2 万次 PBKDF2 而不是更重的算法，别随手调大迭代次数。

### 方式二：公司内网 / 自有服务器（Node 版）

1 核 1G 足够，国内访问最快：

```bash
cd server
DATA_FILE=/var/lib/labcore/data.json PORT=8787 INVITE_CODE=选一个邀请码 node server.js
```

- `DATA_FILE`：数据文件位置，务必放在会被备份的目录，整个团队的数据就这一个 JSON。
- `INVITE_CODE`：设了就要求注册时填对邀请码，不设则任何人可注册（内网可留空）。
- 正式用请套一层 HTTPS 反代（Nginx/Caddy），Android 9 以后默认禁止明文 HTTP，用 `http://` 会连不上。
- 首个注册的账号自动是 admin（目前没有管理界面，只是字段标记）。
- 别用 Render 这类免费 PaaS：免费实例 15 分钟不用就休眠、文件系统还是临时的，一重启数据全没。

两版接口完全一致（`/api/health`、`/api/register`、`/api/login`、`/api/sync`、`/api/team`），前端不用改。

### 填地址（不用重新打包）

打开 App →「设置」→「团队服务器」→ 填 `https://你的域名` → 保存并连接。地址存在本机，同一批 APK 谁部署都能用。

登录后：

- 新记录默认「团队可见」，可在设置里改成「仅自己」；私密记录只同步到你自己的设备，同事看不到。
- 「团队记录」页（桌面在左侧「管理」组，手机在「记录」页右上角）列出全组可见的记录，支持按项目名/录入人筛选。
- 同步是手动的（点「立即同步」）＋ 登录后自动跑一次。计算本身永不等待网络，断网照常用。
- 每次只上传改动过的记录，没变化的不会重复推，省额度也更快。
- 冲突按 `updated_at` 后写胜，且只能改自己的记录（知道别人的 id 也改不动）；删除是软删除，会带墓碑同步到别人手机上。

## 测试

```bash
pip install playwright && python -m playwright install chromium
python3 tests/smoke.py     # 界面冒烟：布局 / 报错 / 计算 / 导出
python3 tests/cloud.py     # 云同步：自动起临时服务，两个账号验证可见性与删除
```

`tests/smoke.py` 覆盖 360px / 390px 两个宽度下 6 个页面无横向溢出、无 JS 报错、正向计算出结果、备份与记录能导出、批量录入可用。`tests/cloud.py` 覆盖注册登录、记录同步、团队可见、私密隔离、删除同步。push 后 CI 会自动跑这两个。

## 签名文件

`release.jks`（别名 `labcore`）不在仓库里，单独保管，丢了就无法给已安装用户推送升级包。

## 数据说明

公式与记录存在 WebView 的 localStorage，卸载或清缓存会丢，请定期用「导出备份」留一份 JSON。
