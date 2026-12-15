/**
 * 云端同步配置
 *
 * apiBase 留空 = 纯离线模式，界面上不出现任何云端入口（默认）。
 * 部署好 server 之后填上地址，例如：
 *   window.LC_CONFIG = { apiBase: 'https://lab.yourcompany.com' };
 *
 * 注意：Android 9 以后禁止明文 HTTP，正式环境必须用 HTTPS。
 */
window.LC_CONFIG = {
  apiBase: ''
};
