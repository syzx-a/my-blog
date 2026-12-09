/* 清源精舍 · 安装引导
   按设备与浏览器环境显示对应步骤。关键约束：
   - 微信 / QQ / 钉钉等 App 内置 WebView 完全没有安装能力，必须先引导「在浏览器打开」。
   - beforeinstallprompt 只有 Chromium 系独立浏览器会触发；国产浏览器一律给手动菜单步骤兜底。
   - 不能用 /QQBrowser/ 判断内置浏览器：独立版 QQ 浏览器的 UA 是 MQQBrowser，会被误伤。
   - iPhone 只有 Safari 能「添加到主屏幕」；iPadOS 桌面模式 UA 伪装成 Macintosh，需靠 platform + maxTouchPoints。
   检测函数挂在 window.__qyInstallDetect，供 tools/smoke_install.js 做 UA 矩阵回归。 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const SITE_URL = 'https://syzx.space/install/';

  function detectEnv(userAgent, platform, maxTouchPoints, standalone) {
    const u = String(userAgent || '');
    if (standalone) return { key: 'installed', label: '已经装好了', inApp: false };

    const ios = /iPad|iPhone|iPod/.test(u) ||
      (platform === 'MacIntel' && (Number(maxTouchPoints) || 0) > 1);
    // 只匹配 App 内置 WebView 的特征；MQQBrowser（独立 QQ 浏览器）不在此列
    const inApp = /MicroMessenger|QQ\/|Weibo|DingTalk|AlipayClient|WeWork|Feishu|Lark/i.test(u);
    const android = /Android|HarmonyOS|Adr/i.test(u) && !ios;
    const safari = /Safari/i.test(u) &&
      !/CriOS|FxiOS|EdgiOS|MicroMessenger|MQQBrowser|UCBrowser|Quark|Chrome|EdgA|Edg\//i.test(u);

    if (inApp) {
      return {
        key: 'inapp',
        label: /MicroMessenger/i.test(u) ? '微信内置浏览器' : 'App 内置浏览器',
        inApp: true
      };
    }
    if (ios) {
      return {
        key: safari ? 'ios-safari' : 'ios-other',
        label: safari ? 'iPhone / iPad · Safari' : 'iPhone / iPad · 非 Safari',
        inApp: false
      };
    }
    if (android) return { key: 'android', label: '安卓手机', inApp: false };
    return { key: 'desktop', label: '电脑浏览器', inApp: false };
  }

  function isStandalone() {
    let ok = false;
    try { ok = !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); } catch (e) { /* noop */ }
    try { ok = ok || navigator.standalone === true; } catch (e) { /* noop */ }
    return ok;
  }

  // 仅供交付预览：/install/?env=android 可强制查看任意系统的话术，正常访问不受影响
  const LABELS = {
    inapp: '微信内置浏览器', android: '安卓手机', 'ios-safari': 'iPhone / iPad · Safari',
    'ios-other': 'iPhone / iPad · 非 Safari', installed: '已经装好了', desktop: '电脑浏览器'
  };
  function forcedEnv() {
    try {
      const m = String(location.search || '').match(/[?&]env=([a-z-]+)/);
      return m && Object.prototype.hasOwnProperty.call(LABELS, m[1]) ? m[1] : null;
    } catch (e) { return null; }
  }

  function siteUrl() {
    try {
      if (/(^|\.)syzx\.space$/.test(location.hostname)) return location.origin + '/install/';
    } catch (e) { /* noop */ }
    return SITE_URL;
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-on'), 2200);
  }

  function show(key) {
    document.querySelectorAll('.guide').forEach((el) => {
      el.hidden = el.dataset.env !== key;
    });
  }

  async function copyUrl() {
    const url = siteUrl();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        toast('网址已复制，粘到浏览器打开');
        return;
      }
      throw new Error('no clipboard');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { /* noop */ }
      ta.remove();
      toast(ok ? '网址已复制，粘到浏览器打开' : '请长按上面的网址手动复制');
    }
  }

  let deferred = null;

  function init() {
    const ua = (navigator && navigator.userAgent) || '';
    const forced = forcedEnv();
    const env = forced
      ? { key: forced, label: LABELS[forced] + '（预览）', inApp: forced === 'inapp' }
      : detectEnv(ua, navigator.platform, navigator.maxTouchPoints, isStandalone());

    const badge = $('envBadge');
    if (badge) badge.textContent = env.label;
    show(env.key);

    const url = siteUrl();
    ['siteUrl', 'siteUrl2'].forEach((id) => {
      const el = $(id);
      if (el) el.textContent = url;
    });
    ['btnCopyUrl', 'btnCopyUrl2', 'btnCopyUrl3'].forEach((id) => {
      const btn = $(id);
      if (btn) btn.addEventListener('click', copyUrl);
    });

    if (window.addEventListener) {
      window.addEventListener('beforeinstallprompt', (e) => {
        if (e.preventDefault) e.preventDefault();
        deferred = e;
        const block = $('oneKeyBlock');
        if (block) block.hidden = false;
      });
      window.addEventListener('appinstalled', () => {
        deferred = null;
        show('installed');
        if (badge) badge.textContent = '已经装好了';
      });
    }

    const btn = $('btnInstall');
    if (btn) {
      btn.addEventListener('click', async () => {
        if (!deferred) { toast('请用浏览器菜单里的「安装应用」'); return; }
        deferred.prompt();
        try {
          const r = await deferred.userChoice;
          if (r && r.outcome === 'accepted') {
            show('installed');
            if (badge) badge.textContent = '已经装好了';
          }
        } catch (e) { /* noop */ }
        deferred = null;
      });
    }
  }

  window.__qyInstallDetect = detectEnv;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
