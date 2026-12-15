#!/usr/bin/env python3
"""安全回归测试：验证同步服务（server/server.js）的加固项。

用法：python3 tests/security.py
不依赖浏览器，纯接口层断言，几秒钟跑完。
"""
import json
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
SERVER = ROOT / "server" / "server.js"

INVITE = "inv-123"
TEAM = "team-456"

failures: list[str] = []


def check(cond: bool, msg: str) -> None:
    print(("  PASS  " if cond else "  FAIL  ") + msg)
    if not cond:
        failures.append(msg)


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def wait_health(port: int, timeout: float = 15) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1) as r:
                if json.load(r).get("ok"):
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def main() -> int:
    scf = "--scf" in sys.argv
    port = free_port()
    tmp = tempfile.TemporaryDirectory()
    data_file = str(pathlib.Path(tmp.name) / "data.json")
    env = {**os.environ, "DATA_FILE": data_file, "PORT": str(port),
           "INVITE_CODE": INVITE, "TEAM_CODE": TEAM}
    if scf:
        # 腾讯云 SCF 版：用本地文件假 COS 跑同一套断言
        env["LC_FILE_STORE"] = data_file
        env["COS_BUCKET"] = "test-bucket"
        server = ROOT / "server-scf" / "web.js"
    else:
        server = SERVER
    proc = subprocess.Popen(["node", str(server)], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = f"http://127.0.0.1:{port}"

    def call(method, path, body=None, token=None, raw_auth=None):
        data = None if body is None else json.dumps(body).encode()
        h = {"Content-Type": "application/json"}
        if token:
            h["Authorization"] = "Bearer " + token
        if raw_auth is not None:
            h["Authorization"] = raw_auth
        req = urllib.request.Request(base + path, data=data, headers=h, method=method)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read().decode() or "{}")
            except Exception:
                return e.code, {}

    try:
        check(wait_health(port), "服务启动")

        # ---- 健康检查不再暴露用户数/记录数
        code, health = call("GET", "/api/health")
        check(code == 200 and health.get("ok") is True, "健康检查正常")
        check("users" not in health and "records" not in health, "健康检查不暴露用户数/记录数")

        # ---- 公开配置只给开关，不泄露码本身
        code, cfg = call("GET", "/api/config")
        txt = json.dumps(cfg)
        check(code == 200 and cfg.get("inviteRequired") is True and cfg.get("reportEnabled") is True, "配置接口返回邀请码/上报开关")
        check(INVITE not in txt and TEAM not in txt, "配置接口不泄露邀请码和团队口令")

        # ---- 注册必须带邀请码
        code, _ = call("POST", "/api/register", {"username": "nope1", "password": "abc123456", "name": "陌生人"})
        check(code == 403, "不带邀请码注册被拒（403）")
        code, _ = call("POST", "/api/register", {"username": "nope2", "password": "abc123456", "name": "陌生人", "invite": "wrong"})
        check(code == 403, "邀请码错误被拒（403）")
        code, r_admin = call("POST", "/api/register", {"username": "boss", "password": "abc123456", "name": "刘茂森", "invite": INVITE, "device": "BOSS-PHONE"})
        check(code == 201 and r_admin["user"]["role"] == "admin", "管理员用邀请码注册成功")
        code, r_mem = call("POST", "/api/register", {"username": "zhang", "password": "abc123456", "name": "张师傅", "invite": INVITE, "device": "ZHANG-PHONE"})
        check(code == 201 and r_mem["user"]["role"] == "member", "同事用邀请码注册成功（普通成员）")
        admin_tok = r_admin["token"]
        mem_tok = r_mem["token"]
        admin_id = r_admin["user"]["id"]
        mem_id = r_mem["user"]["id"]

        # ---- 密码过长被拒
        code, _ = call("POST", "/api/register", {"username": "longpwd", "password": "a" * 500, "name": "长密码", "invite": INVITE})
        check(code == 400, "超长密码注册被拒（400）")

        # ---- 令牌校验：伪造 / 原型链键一律 401
        for bad in ["__proto__", "constructor", "prototype", "a" * 64, "", "deadbeef"]:
            code, _ = call("GET", "/api/me", token=bad)
            check(code == 401, f"伪造令牌「{bad[:12]}」被拒（401）")
        code, _ = call("GET", "/api/me", raw_auth="Bearer __proto__")
        check(code == 401, "__proto__ 当令牌被拒（401）")
        code, me = call("GET", "/api/me", token=mem_tok)
        check(code == 200 and me["user"]["id"] == mem_id, "正常令牌可用")

        # ---- 写入字段白名单：多塞的字段不落库，超长字段截断
        now = int(time.time() * 1000)
        code, res = call("POST", "/api/sync", {
            "since": 0,
            "records": [{
                "id": "m-1", "name": "张师傅的记录" + "长" * 80, "result": 8.48, "unit": "%", "time": "10:00",
                "updated_at": now, "visibility": "team",
                "user_id": admin_id, "role": "admin", "evil": "x" * 5000, "params": [["样品质量", "0.4096"]],
            }],
            "formulas": [],
        }, token=mem_tok)
        check(code == 200, "成员同步成功")
        own = [r for r in res.get("records", []) if r.get("id") == "m-1"]
        check(len(own) == 1, "成员能拉回自己刚写的记录")
        if own:
            rec = own[0]
            check(rec.get("user_id") == mem_id, "伪造的 user_id 被忽略，归属仍是真实用户")
            check("evil" not in rec and "role" not in rec, "多余字段不落库")
            check(len(rec.get("name", "")) <= 40, "超长字段被截断")
        check("stats" not in res, "同步响应不再暴露统计数")

        # ---- 管理员写一条团队记录
        code, _ = call("POST", "/api/sync", {
            "since": 0,
            "records": [{"id": "a-1", "name": "管理员的记录", "result": "9.99", "unit": "%", "time": "10:05",
                         "updated_at": now + 1, "visibility": "team"}],
        }, token=admin_tok)
        check(code == 200, "管理员同步成功")

        # ---- 成员拉不到别人的团队记录
        code, res = call("POST", "/api/sync", {"since": 0}, token=mem_tok)
        ids = [r.get("id") for r in res.get("records", [])]
        check("a-1" not in ids, "普通成员拉不到管理员的团队记录")
        check("m-1" in ids, "普通成员能拉到自己的记录")
        code, team = call("GET", "/api/team", token=mem_tok)
        tids = [r.get("id") for r in team.get("records", [])]
        check("a-1" not in tids, "普通成员团队记录接口看不到别人")
        check(team.get("members") == [], "普通成员看不到成员清单")

        # ---- 管理员能看到全组
        code, res = call("POST", "/api/sync", {"since": 0}, token=admin_tok)
        ids = [r.get("id") for r in res.get("records", [])]
        check("a-1" in ids and "m-1" in ids, "管理员能看到全组团队记录")
        code, team = call("GET", "/api/team", token=admin_tok)
        check(any(m.get("name") == "张师傅" for m in team.get("members", [])), "管理员能看到成员清单")
        check(any(r.get("id") == "m-1" for r in team.get("records", [])), "管理员团队记录里有同事记录")

        # ---- 聊天频控 + 去重
        code, _ = call("POST", "/api/chat", {"text": "   "}, token=mem_tok)
        check(code == 400, "空消息被拒（400）")
        code, _ = call("POST", "/api/chat", {"text": "没登录"})
        check(code == 401, "未登录不能发消息（401）")
        code, _ = call("POST", "/api/chat", {"text": "第一句"}, token=mem_tok)
        check(code == 200, "发第一句成功")
        code, d = call("POST", "/api/chat", {"text": "第一句"}, token=mem_tok)
        check(code == 200 and d.get("dup") is True, "5 秒内重复同样内容当作误触（dup）")
        code, _ = call("POST", "/api/chat", {"text": "第二句刷屏"}, token=mem_tok)
        check(code == 429, "1.2 秒内连发不同内容被限速（429）")
        time.sleep(1.4)
        code, _ = call("POST", "/api/chat", {"text": "第二句刷屏"}, token=mem_tok)
        check(code == 200, "间隔够了可以正常发")

        # ---- 登录失败锁定（按账号+IP）
        code, _ = call("POST", "/api/register", {"username": "locky", "password": "abc123456", "name": "锁定测试", "invite": INVITE})
        check(code == 201, "注册锁定测试账号")
        codes = []
        for i in range(5):
            code, _ = call("POST", "/api/login", {"username": "locky", "password": "wrongpass"})
            codes.append(code)
        check(codes == [401] * 5, "连续 5 次密码错误都返回 401")
        code, _ = call("POST", "/api/login", {"username": "locky", "password": "abc123456"})
        check(code == 429, "第 6 次即使密码正确也被暂时锁住（429）")

        # ---- 团队口令上报：正确可用，错误会累计锁定
        code, rep = call("POST", "/api/report", {"code": TEAM, "name": "王强", "since": 0,
                                                  "records": [{"id": "g-1", "name": "上报记录", "result": "7.7", "unit": "%",
                                                               "time": "10:10", "updated_at": now}]})
        check(code == 200 and any(r.get("id") == "g-1" for r in rep.get("records", [])), "团队口令正确可上报")
        bad_codes = []
        for i in range(9):
            code, _ = call("POST", "/api/report", {"code": "wrong", "name": "猜口令"})
            bad_codes.append(code)
        check(bad_codes[:8] == [403] * 8 and bad_codes[8] == 429, "口令连错 8 次后被限速（429）")

        # ---- 不存在的接口 & 坏 JSON 错误提示不外泄内部信息
        code, e = call("GET", "/api/nope", token=mem_tok)
        check(code == 404 and "error" in e, "未知接口返回 404")
        req = urllib.request.Request(base + "/api/login", data=b"{bad json", headers={"Content-Type": "application/json"}, method="POST")
        try:
            urllib.request.urlopen(req, timeout=5)
            bad_json_code = 200
        except urllib.error.HTTPError as e2:
            bad_json_code = e2.code
            bad_body = e2.read().decode()
        check(bad_json_code == 400 and "SyntaxError" not in bad_body and "JSON" in bad_body, "坏 JSON 返回 400 且不带内部异常")

        check(not failures, "全部安全断言通过")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        tmp.cleanup()

    print("\n安全测试 " + ("全部通过" if not failures else f"失败 {len(failures)} 项"))
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())