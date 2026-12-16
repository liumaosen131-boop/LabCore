/**
 * 云端同步配置
 *
 * apiBase 是「出厂默认地址」：装好 App 就自动连上，同事只要填名字。
 * 用户仍可在 App 的「设置 → 云端」改成别的地址（比如自建服务器）。
 *
 * 留空 = 纯离线模式，界面上不出现任何云端入口。
 * 注意：Android 9 以后禁止明文 HTTP，正式环境必须用 HTTPS。
 */
window.LC_CONFIG = {
  apiBase: 'https://1302377633-k5a65stue1.ap-guangzhou.tencentscf.com'
};