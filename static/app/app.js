/* 清源精舍 · PWA 工具层
   全部数据来自 /appdata.json，全部记录存在 localStorage，无账号、无后端、无第三方 SDK。
   约定：改 DOM 结构时同步更新 HTML 里的 id；改缓存策略时同步提升 sw.js 的 VERSION。 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const KEY = {
    data: 'qy.data',
    checkins: 'qy.checkins',
    read: 'qy.read',
    fav: 'qy.fav',
    notes: 'qy.notes',
    settings: 'qy.settings'
  };
  const RING = 603.2;

  function get(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function set(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch (e) { toast('本机存储空间不足，请先导出笔记'); return false; }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
  }
  function dayKey(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function today() { return dayKey(new Date()); }
  function shiftDay(key, n) {
    const p = key.split('-').map(Number);
    return dayKey(new Date(p[0], p[1] - 1, p[2] + n));
  }
  function stamp() {
    const d = new Date();
    return dayKey(d) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function seriesName(s) {
    if (Array.isArray(s)) return String(s[0] || '');
    return typeof s === 'string' ? s : '';
  }
  function tagList(v) { return Array.isArray(v) ? v : []; }

  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-on'), 2200);
  }

  let DB = { items: [] };
  function articles() {
    return (DB.items || []).filter((x) => x && x.isArticle && x.title);
  }
  async function loadData() {
    try {
      const res = await fetch('/appdata.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data || !Array.isArray(data.items)) throw new Error('bad payload');
      DB = data;
      set(KEY.data, data);
    } catch (e) {
      const cached = get(KEY.data, null);
      DB = cached && Array.isArray(cached.items) ? cached : { items: [] };
    }
  }

  /* ---------- Tab ---------- */
  function switchTab(name, silent) {
    const valid = ['daily', 'path', 'read', 'notes'];
    if (!valid.includes(name)) name = 'daily';
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('is-on', b.dataset.tab === name));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('is-active', p.id === 'panel-' + name));
    if (!silent) {
      try { history.replaceState(null, '', '#tab=' + name); } catch (e) { /* noop */ }
    }
  }

  /* ---------- 每日一句 ---------- */
  function firstSentence(text) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    const cut = s.search(/[。！？；]/);
    let out = cut >= 0 ? s.slice(0, cut + 1) : s;
    if (out.length > 64) out = out.slice(0, 64) + '…';
    return out;
  }
  function renderQuote() {
    const list = articles();
    if (!list.length) {
      $('dailyQuote').textContent = '以经典为根，以日用为归。';
      $('dailyQuoteSource').textContent = '— 清源精舍';
      return;
    }
    const n = Number(today().replace(/-/g, ''));
    const a = list[n % list.length];
    $('dailyQuote').textContent = firstSentence(a.summary) || a.title;
    $('dailyQuoteSource').textContent = '— ' + a.title;
    const link = $('dailyQuoteLink');
    link.href = a.url || a.permalink || '/';
    link.hidden = false;
  }

  /* ---------- 静坐计时 ---------- */
  const timer = { minutes: 10, remaining: 600, endAt: 0, state: 'idle', tick: null, ctx: null, lock: null };

  function fmt(sec) {
    const s = Math.max(0, Math.ceil(sec));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }
  function renderTimer() {
    $('timerTime').textContent = fmt(timer.remaining);
    const total = timer.minutes * 60;
    const ratio = total > 0 ? Math.max(0, Math.min(1, timer.remaining / total)) : 1;
    $('ringFg').style.strokeDashoffset = (RING * ratio).toFixed(1);
    const map = {
      idle: ['未开始', '选定时长后开始', '开始静坐'],
      running: ['静坐中', '把注意力放回呼吸', '暂停'],
      paused: ['已暂停', '随时可以继续', '继续'],
      done: ['已毕', '今日一坐，记下了', '再坐一坐']
    };
    const m = map[timer.state];
    $('timerState').textContent = m[0];
    $('timerHint').textContent = m[1];
    $('btnTimerStart').textContent = m[2];
  }
  function initAudio() {
    if (!timer.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) { try { timer.ctx = new Ctx(); } catch (e) { /* noop */ } }
    }
    if (timer.ctx && timer.ctx.state === 'suspended') timer.ctx.resume().catch(() => {});
  }
  function chime() {
    const ctx = timer.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    [880, 1320, 1760].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.16 / (i + 1), now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 2.7);
    });
  }
  async function requestWakeLock() {
    try { if ('wakeLock' in navigator) timer.lock = await navigator.wakeLock.request('screen'); }
    catch (e) { timer.lock = null; }
  }
  function releaseWakeLock() {
    try { if (timer.lock) timer.lock.release(); } catch (e) { /* noop */ }
    timer.lock = null;
  }
  function tick() {
    if (timer.state !== 'running') return;
    timer.remaining = Math.max(0, (timer.endAt - Date.now()) / 1000);
    if (timer.remaining <= 0) { finishTimer(); return; }
    renderTimer();
  }
  function startTimer() {
    initAudio();
    if (timer.state === 'done') { timer.remaining = timer.minutes * 60; }
    timer.endAt = Date.now() + timer.remaining * 1000;
    timer.state = 'running';
    clearInterval(timer.tick);
    timer.tick = setInterval(tick, 200);
    requestWakeLock();
    renderTimer();
  }
  function pauseTimer() {
    timer.remaining = Math.max(0, (timer.endAt - Date.now()) / 1000);
    timer.state = 'paused';
    clearInterval(timer.tick);
    releaseWakeLock();
    renderTimer();
  }
  function resetTimer() {
    clearInterval(timer.tick);
    timer.state = 'idle';
    timer.remaining = timer.minutes * 60;
    releaseWakeLock();
    renderTimer();
  }
  function finishTimer() {
    clearInterval(timer.tick);
    timer.remaining = 0;
    timer.state = 'done';
    releaseWakeLock();
    renderTimer();
    if (settings.chime) chime();
    if (navigator.vibrate) { try { navigator.vibrate([120, 80, 120]); } catch (e) { /* noop */ } }
    if (settings.autoCheck) { markCheckin(today(), true); renderCheckin(); }
    toast('一坐已毕');
  }
  function setMinutes(min) {
    if (timer.state === 'running' || timer.state === 'paused') { toast('请先重置再改时长'); return; }
    timer.minutes = min;
    timer.remaining = min * 60;
    timer.state = 'idle';
    renderTimer();
  }

  /* ---------- 日课打卡 ---------- */
  function getCheckins() { return get(KEY.checkins, []); }
  function markCheckin(day, on) {
    let arr = getCheckins();
    if (on) { if (!arr.includes(day)) arr.push(day); }
    else { arr = arr.filter((x) => x !== day); }
    set(KEY.checkins, arr.sort());
  }
  function calcStreak(arr) {
    const all = new Set(arr);
    let cur = today();
    if (!all.has(cur)) cur = shiftDay(cur, -1);
    let n = 0;
    while (all.has(cur) && n < 999) { n += 1; cur = shiftDay(cur, -1); }
    return n;
  }
  function renderCheckin() {
    const arr = getCheckins();
    const t = today();
    const done = arr.includes(t);
    $('btnCheckin').classList.toggle('is-done', done);
    $('checkinLabel').textContent = done ? '今日已记 · 点此取消' : '今日打卡';
    $('streakText').textContent = '连续 ' + calcStreak(arr) + ' 天';
    const wrap = $('heatmap');
    wrap.innerHTML = '';
    for (let i = 27; i >= 0; i -= 1) {
      const day = shiftDay(t, -i);
      const b = document.createElement('button');
      b.type = 'button';
      b.title = day;
      b.setAttribute('aria-label', day + (arr.includes(day) ? ' 已记' : ' 未记'));
      if (arr.includes(day)) b.classList.add('is-done');
      if (i === 0) b.classList.add('is-today');
      b.addEventListener('click', () => {
        const cur = getCheckins();
        markCheckin(day, !cur.includes(day));
        renderCheckin();
      });
      wrap.appendChild(b);
    }
  }

  /* ---------- 修学次第 ---------- */
  function getRead() { return get(KEY.read, []); }
  function toggleRead(url) {
    let arr = getRead();
    if (arr.includes(url)) arr = arr.filter((x) => x !== url);
    else arr.push(url);
    set(KEY.read, arr);
  }
  /* 本站 frontmatter 的 weight 全为 0，真正的次第藏在 URL 里：
     /posts/xxx/08-向外观天/ 与 /posts/yinfu-jieyao-part3/。
     依次回退到标题的「第N天 / 上中下」，最后才用日期。 */
  function seqOf(a) {
    const url = String(a.url || '');
    let m = url.match(/\/(\d{1,2})-/);
    if (m) return Number(m[1]);
    m = url.match(/part(\d+)/i);
    if (m) return Number(m[1]);
    const t = String(a.title || '');
    const cn = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    m = t.match(/第([一二三四五六七八九十]+)天/);
    if (m) return cn[m[1]] || 999;
    if (/[（(]上[）)]/.test(t)) return 1;
    if (/[（(]中[）)]/.test(t)) return 2;
    if (/[（(]下[）)]/.test(t)) return 3;
    const w = Number(a.weight) || 0;
    return w || 999;
  }
  function buildPaths() {
    const groups = new Map();
    articles().forEach((a) => {
      const name = seriesName(a.series);
      if (!name) return;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(a);
    });
    groups.forEach((list) => list.sort((x, y) => {
      const sx = seqOf(x);
      const sy = seqOf(y);
      if (sx !== sy) return sx - sy;
      return String(x.date).localeCompare(String(y.date));
    }));
    return groups;
  }
  function renderPath() {
    const groups = buildPaths();
    const listEl = $('pathList');
    if (!groups.size) {
      listEl.innerHTML = '<div class="empty">站内还没有带系列的文章。</div>';
      return;
    }
    const read = new Set(getRead());
    let html = '';
    groups.forEach((arts, name) => {
      const done = arts.filter((a) => read.has(a.url)).length;
      const pct = arts.length ? Math.round(done / arts.length * 100) : 0;
      html += '<div class="path-group">';
      html += '<button type="button" class="path-head" data-act="toggle">';
      html += '<span class="pg-title">' + esc(name) + '</span>';
      html += '<span class="pg-meta">' + done + ' / ' + arts.length + ' 篇</span></button>';
      html += '<div class="path-bar"><i style="width:' + pct + '%"></i></div>';
      html += '<div class="path-items">';
      arts.forEach((a, i) => {
        const isRead = read.has(a.url);
        html += '<div class="path-item' + (isRead ? ' is-read' : '') + '">';
        html += '<button type="button" class="pi-check' + (isRead ? ' is-done' : '') + '" data-act="read" data-url="' + esc(a.url) + '" aria-label="标记已读">' + (isRead ? '✓' : '') + '</button>';
        html += '<div class="pi-body"><div class="pi-title">' + esc(a.title) + '</div>';
        html += '<div class="pi-meta">第 ' + (i + 1) + ' 篇 · 约 ' + (Number(a.readingTime) || 1) + ' 分钟</div></div>';
        html += '<a class="pi-open" href="' + esc(a.url) + '">读</a></div>';
      });
      html += '</div></div>';
    });
    listEl.innerHTML = html;
  }

  /* ---------- 阅读 ---------- */
  let readFilter = 'all';
  let readQuery = '';
  function getFav() { return get(KEY.fav, []); }
  function toggleFav(url) {
    let arr = getFav();
    if (arr.includes(url)) arr = arr.filter((x) => x !== url);
    else arr.push(url);
    set(KEY.fav, arr);
  }
  function renderRead() {
    const fav = new Set(getFav());
    let list = articles().slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (readFilter === 'fav') list = list.filter((a) => fav.has(a.url));
    if (readQuery) {
      const q = readQuery.toLowerCase();
      list = list.filter((a) => (a.title + ' ' + (a.summary || '') + ' ' + tagList(a.tags).join(' ')).toLowerCase().indexOf(q) >= 0);
    }
    $('readCount').textContent = list.length + ' 篇';
    if (!list.length) {
      $('readList').innerHTML = '<div class="empty">' + (readQuery ? '没有找到匹配的文章。' : '这里还没有内容。') + '</div>';
      return;
    }
    $('readList').innerHTML = list.map((a) => {
      const on = fav.has(a.url);
      return '<article class="article-item" data-url="' + esc(a.url) + '">' +
        '<div class="ai-top"><div class="ai-title">' + esc(a.title) + '</div>' +
        '<button type="button" class="ai-fav' + (on ? ' is-on' : '') + '" data-act="fav" data-url="' + esc(a.url) + '" aria-label="收藏">' + (on ? '★' : '☆') + '</button></div>' +
        '<p class="ai-sum">' + esc(a.summary) + '</p>' +
        '<div class="ai-meta"><span>' + esc(a.date) + '</span><span>' + (Number(a.readingTime) || 1) + ' 分钟</span>' +
        (tagList(a.tags).length ? '<span>' + esc(tagList(a.tags).slice(0, 2).join(' · ')) + '</span>' : '') + '</div></article>';
    }).join('');
  }

  /* ---------- 笔记 ---------- */
  function getNotes() { return get(KEY.notes, []); }
  function noteMarkdown() {
    const arr = getNotes();
    const lines = ['---', 'title: 清源精舍修学笔记', 'date: ' + today(), 'tags: [清源精舍, 修学笔记]', '---', ''];
    if (!arr.length) lines.push('（暂无笔记）', '');
    arr.slice().reverse().forEach((n) => {
      lines.push('## ' + n.created, '', n.text);
      if (n.refTitle) lines.push('', '> 关联：' + n.refTitle);
      lines.push('');
    });
    return lines.join('\n');
  }
  function renderNotes() {
    const arr = getNotes();
    $('noteCount').textContent = arr.length + ' 则';
    if (!arr.length) {
      $('noteList').innerHTML = '<div class="empty">还没有笔记。写下第一则吧。</div>';
      return;
    }
    $('noteList').innerHTML = arr.slice().reverse().map((n) =>
      '<div class="note-item"><div class="ni-meta"><span>' + esc(n.created) + '</span></div>' +
      '<p class="ni-text">' + esc(n.text) + '</p>' +
      (n.refTitle ? '<div class="ni-ref">关联：' + esc(n.refTitle) + '</div>' : '') +
      '<div class="ni-actions"><button type="button" data-act="edit" data-id="' + esc(n.id) + '">取回编辑</button>' +
      '<button type="button" data-act="del" data-id="' + esc(n.id) + '">删除</button></div></div>'
    ).join('');
  }
  function fillNoteRef() {
    const sel = $('noteRef');
    articles().slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).forEach((a) => {
      const opt = document.createElement('option');
      opt.value = a.url;
      opt.textContent = a.title;
      sel.appendChild(opt);
    });
  }
  function downloadMd() {
    const blob = new Blob([noteMarkdown()], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '清源精舍-修学笔记-' + today() + '.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('已导出 Markdown');
  }
  async function copyMd() {
    const md = noteMarkdown();
    try {
      await navigator.clipboard.writeText(md);
      toast('已复制，可直接粘进 Obsidian');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = md;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      toast(ok ? '已复制，可直接粘进 Obsidian' : '复制失败，请改用导出');
    }
  }

  /* ---------- 设置 ---------- */
  let settings = Object.assign({ size: 'm', autoCheck: true, chime: true }, get(KEY.settings, {}));
  function applySettings() {
    document.documentElement.setAttribute('data-size', settings.size);
    document.querySelectorAll('#fontSeg button').forEach((b) => b.classList.toggle('is-on', b.dataset.size === settings.size));
    $('swAutoCheck').classList.toggle('is-on', !!settings.autoCheck);
    $('swChime').classList.toggle('is-on', !!settings.chime);
    set(KEY.settings, settings);
  }
  function toggleSheet(on) {
    $('settingsSheet').hidden = !on;
    $('sheetMask').hidden = !on;
  }

  /* ---------- 安装引导 ----------
     桌面图标打开（standalone）或已关闭过就不再打扰。
     Chromium 系浏览器会发 beforeinstallprompt，此时提示条直接变成「一键安装」；
     其余浏览器（含 iOS Safari 与国产安卓浏览器）一律跳 /install/ 看手动步骤。 */
  const INSTALL_HINT_KEY = 'qy.installHintClosed';
  let installPrompt = null;
  function isStandalone() {
    let ok = false;
    try { ok = !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); } catch (e) { /* noop */ }
    try { ok = ok || navigator.standalone === true; } catch (e) { /* noop */ }
    return ok;
  }
  function setupInstallHint() {
    const bar = $('installHint');
    const go = $('btnInstallGo');
    const close = $('btnInstallClose');
    const help = $('btnInstallHelp');
    if (help) help.addEventListener('click', () => { location.href = '/install/'; });
    if (!bar) return;
    if (isStandalone() || get(INSTALL_HINT_KEY, false)) { bar.hidden = true; return; }
    bar.hidden = false;

    if (window.addEventListener) {
      window.addEventListener('beforeinstallprompt', (e) => {
        if (e.preventDefault) e.preventDefault();
        installPrompt = e;
        if (go) go.textContent = '一键安装';
      });
      window.addEventListener('appinstalled', () => {
        installPrompt = null;
        bar.hidden = true;
        set(INSTALL_HINT_KEY, true);
      });
    }
    if (go) go.addEventListener('click', async () => {
      if (!installPrompt) { location.href = '/install/'; return; }
      installPrompt.prompt();
      try {
        const r = await installPrompt.userChoice;
        if (r && r.outcome === 'accepted') {
          bar.hidden = true;
          set(INSTALL_HINT_KEY, true);
        }
      } catch (e) { /* noop */ }
      installPrompt = null;
    });
    if (close) close.addEventListener('click', () => {
      bar.hidden = true;
      set(INSTALL_HINT_KEY, true);
    });
  }

  /* ---------- 事件 ---------- */
  function bindEvents() {
    document.querySelector('.tabbar').addEventListener('click', (e) => {
      const b = e.target.closest('.tab');
      if (b) switchTab(b.dataset.tab);
    });

    $('btnTimerStart').addEventListener('click', () => {
      if (timer.state === 'running') pauseTimer();
      else startTimer();
    });
    $('btnTimerReset').addEventListener('click', resetTimer);
    $('durationRow').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-min]');
      if (!chip) return;
      if (chip.dataset.min === 'custom') {
        $('customRow').hidden = !$('customRow').hidden;
        return;
      }
      $('customRow').hidden = true;
      document.querySelectorAll('#durationRow .chip').forEach((c) => c.classList.toggle('is-on', c === chip));
      setMinutes(Number(chip.dataset.min));
    });
    $('customApply').addEventListener('click', () => {
      const v = Math.min(180, Math.max(1, parseInt($('customMin').value, 10) || 10));
      $('customMin').value = v;
      document.querySelectorAll('#durationRow .chip').forEach((c) => c.classList.remove('is-on'));
      $('customRow').hidden = true;
      setMinutes(v);
      toast('已设为 ' + v + ' 分钟');
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && timer.state === 'running') { tick(); requestWakeLock(); }
    });

    $('btnCheckin').addEventListener('click', () => {
      const on = !getCheckins().includes(today());
      markCheckin(today(), on);
      renderCheckin();
      toast(on ? '今日日课已记下' : '已取消今日记录');
    });

    $('pathList').addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (!act) return;
      if (act.dataset.act === 'toggle') {
        act.closest('.path-group').classList.toggle('is-open');
      } else if (act.dataset.act === 'read') {
        toggleRead(act.dataset.url);
        renderPath();
      }
    });

    $('readSearch').addEventListener('input', (e) => { readQuery = e.target.value.trim(); renderRead(); });
    document.querySelector('.filter-row').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-filter]');
      if (!chip) return;
      readFilter = chip.dataset.filter;
      document.querySelectorAll('.filter-row .chip').forEach((c) => c.classList.toggle('is-on', c === chip));
      renderRead();
    });
    $('readList').addEventListener('click', (e) => {
      const fav = e.target.closest('[data-act="fav"]');
      if (fav) { toggleFav(fav.dataset.url); renderRead(); return; }
      const card = e.target.closest('[data-url]');
      if (card) location.href = card.dataset.url;
    });

    $('btnNoteSave').addEventListener('click', () => {
      const text = $('noteInput').value.trim();
      if (!text) { toast('先写点什么'); return; }
      const refUrl = $('noteRef').value;
      const ref = articles().find((a) => a.url === refUrl);
      const arr = getNotes();
      arr.push({
        id: String(Date.now()) + Math.random().toString(36).slice(2, 6),
        created: stamp(),
        text: text,
        refTitle: ref ? ref.title : ''
      });
      set(KEY.notes, arr);
      $('noteInput').value = '';
      renderNotes();
      toast('已记下');
    });
    $('noteList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const arr = getNotes();
      if (btn.dataset.act === 'del') {
        if (!window.confirm('删除这则笔记？不可恢复。')) return;
        set(KEY.notes, arr.filter((n) => n.id !== btn.dataset.id));
        renderNotes();
      } else if (btn.dataset.act === 'edit') {
        const n = arr.find((x) => x.id === btn.dataset.id);
        if (!n) return;
        $('noteInput').value = n.text;
        set(KEY.notes, arr.filter((x) => x.id !== btn.dataset.id));
        renderNotes();
        $('noteInput').focus();
        toast('已取回编辑，改完记得重新记下');
      }
    });
    $('btnNoteExport').addEventListener('click', downloadMd);
    $('btnNoteCopy').addEventListener('click', copyMd);

    $('btnSettings').addEventListener('click', () => toggleSheet(true));
    $('btnSheetClose').addEventListener('click', () => toggleSheet(false));
    $('sheetMask').addEventListener('click', () => toggleSheet(false));
    $('fontSeg').addEventListener('click', (e) => {
      const b = e.target.closest('[data-size]');
      if (!b) return;
      settings.size = b.dataset.size;
      applySettings();
    });
    $('swAutoCheck').addEventListener('click', () => { settings.autoCheck = !settings.autoCheck; applySettings(); });
    $('swChime').addEventListener('click', () => { settings.chime = !settings.chime; applySettings(); });
    $('btnClearData').addEventListener('click', () => {
      if (!window.confirm('清空本机的打卡、已读、收藏与笔记？此操作不可恢复。建议先导出笔记。')) return;
      [KEY.checkins, KEY.read, KEY.fav, KEY.notes, KEY.settings].forEach((k) => localStorage.removeItem(k));
      settings = { size: 'm', autoCheck: true, chime: true };
      applySettings();
      renderCheckin();
      renderPath();
      renderRead();
      renderNotes();
      toggleSheet(false);
      toast('本机记录已清空');
    });
  }

  /* ---------- 启动 ---------- */
  async function init() {
    const d = new Date();
    const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    $('todayLabel').textContent = d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 · 周' + week;
    applySettings();
    bindEvents();
    setupInstallHint();
    const m = location.hash.match(/tab=(\w+)/);
    switchTab(m ? m[1] : 'daily', true);
    renderTimer();
    renderCheckin();
    await loadData();
    renderQuote();
    renderPath();
    renderRead();
    fillNoteRef();
    renderNotes();
    if ('serviceWorker' in navigator && /(^|\.)syzx\.space$/.test(location.hostname)) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
