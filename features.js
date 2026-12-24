/* ===== features.js —— 各 App 页面渲染与交互 ===== */
(function () {
  "use strict";
  const A = () => window.App;
  const S = () => window.App.state;
  const esc = s => window.App.esc(s);
  const VIEWS = {};

  // 通用：空状态
  function emptyHTML(icon, text) {
    return '<div class="empty"><svg class="ico"><use href="#' + icon + '"/></svg><div>' + esc(text) + "</div></div>";
  }

  /* ============ 聊天：已迁移到 chat.js（微信风多联系人） ============ */

  /* ============ 朋友圈 ============ */
  VIEWS.moments = {
    title: "朋友圈",
    render(body) {
      const draw = () => {
        if (!S().moments.length) { body.innerHTML = emptyHTML("i-moments", "还没有动态，点右下角发一条"); return; }
        body.innerHTML = S().moments.slice().reverse().map(m =>
          '<div class="moment"><div class="m-head"><div class="m-avatar">' + A().userAvatarHTML() + "</div>" +
          '<div class="m-headmain"><div class="m-name">' + esc(S().persona.name) + '</div><div class="m-time">' + A().fmtTime(m.ts) + "</div></div>" +
          '<button class="m-del" data-del="' + m.id + '" title="删除"><svg class="ico"><use href="#i-trash"/></svg></button></div>' +
          (m.text ? '<div class="m-text">' + esc(m.text) + "</div>" : "") +
          (m.img ? '<img class="m-img" src="' + m.img + '"/>' : "") +
          '<div class="m-foot"><button class="m-like ' + (m.liked ? "liked" : "") + '" data-id="' + m.id + '"><svg class="ico ' + (m.liked ? "fill" : "") + '"><use href="#i-heart"/></svg><span>' + (m.liked ? 1 : 0) + "</span></button></div></div>"
        ).join("");
        body.querySelectorAll(".m-like").forEach(b => b.onclick = () => {
          const m = S().moments.find(x => x.id === b.dataset.id);
          if (m) { m.liked = !m.liked; A().save(); draw(); }
        });
        body.querySelectorAll(".m-del").forEach(b => b.onclick = () => {
          A().confirmDialog("删除这条动态？删除后无法恢复。", () => {
            S().moments = S().moments.filter(x => x.id !== b.dataset.del);
            A().save(); A().toast("已删除"); draw();
          });
        });
      };
      draw();
      addFab(body, () => {
        A().openSheet("发一条动态",
          '<div class="field"><label>文字</label><textarea name="text" placeholder="此刻的心情…"></textarea></div>' +
          '<div class="field"><label>图片（可选）</label><input type="file" name="img" accept="image/*"/></div>',
          (get, close) => {
            const text = get("text").trim();
            const file = document.querySelector('.sheet input[name="img"]').files[0];
            const done = img => { S().moments.push({ id: A().uid(), text, img: img || "", ts: Date.now(), liked: false }); A().save(); A().toast("已发布"); draw(); };
            if (file) { readImage(file, done, () => A().toast("图片读取失败")); } else { done(""); }
            close();
          });
      });
    }
  };

  /* ============ 相册 ============ */
  VIEWS.album = {
    title: "相册",
    async render(body) {
      // 照片 blob 存于 IndexedDB，列表只存 key；渲染时异步取回
      const draw = async () => {
        if (!S().photos.length) { body.innerHTML = emptyHTML("i-album", "还没有照片，点右下角导入"); return; }
        body.innerHTML = '<div class="album-grid">' + S().photos.map(p =>
          '<div class="ph" data-id="' + p.id + '" data-key="' + p.key + '"><div class="ph-load"></div>' +
          '<button class="ph-pin" data-pin="' + p.id + '" aria-label="贴到桌面"><svg class="ico"><use href="#i-pin"/></svg></button>' +
          '<button class="ph-del" data-del="' + p.id + '"><svg class="ico"><use href="#i-close"/></svg></button></div>'
        ).join("") + "</div>";
        // 异步加载每张图
        for (const ph of body.querySelectorAll(".ph")) {
          try {
            const blob = await A().mediaGet(ph.dataset.key);
            if (blob) { const url = await A().blobToDataURL(blob); const img = document.createElement("img"); img.src = url; ph.insertBefore(img, ph.firstChild); }
          } catch (e) {}
        }
        body.querySelectorAll(".ph").forEach(ph => ph.addEventListener("click", e => {
          if (e.target.closest(".ph-del") || e.target.closest(".ph-pin")) return;
          const img = ph.querySelector("img"); if (!img) return;
          const lb = document.createElement("div");
          lb.className = "lightbox";
          lb.innerHTML = '<img src="' + img.src + '"/><button class="lb-close"><svg class="ico"><use href="#i-close"/></svg></button>';
          lb.onclick = () => lb.remove();
          document.body.appendChild(lb);
        }));
        // 贴到桌面：把这张图作为“桌面贴图”放到当前屏，位置之后在桌面上自己拖
        body.querySelectorAll(".ph-pin").forEach(b => b.onclick = async e => {
          e.stopPropagation();
          const p = S().photos.find(x => x.id === b.dataset.pin);
          if (!p) return;
          if (!window.Widgets || !window.Widgets.add) { A().toast("组件系统未加载"); return; }
          try {
            const blob = await A().mediaGet(p.key);
            if (!blob) { A().toast("这张照片已丢失，请重新导入"); return; }
            const url = await A().blobToDataURL(blob);
            const ratio = await imgRatio(url);
            const scr = (window.Widgets.currentScreen) ? window.Widgets.currentScreen() : 0;
            if (window.Widgets.place) window.Widgets.place({ img: url, ratio: ratio, screen: scr });
            else window.Widgets.add("photo", { img: url, ratio: ratio });
            A().closeApp();
            A().toast("已贴到桌面，按住它拖到想要的位置");
          } catch (err) { A().toast("贴图失败：" + (err && err.message ? err.message : "图片读取失败")); }
        });
        body.querySelectorAll(".ph-del").forEach(b => b.onclick = async e => {
          e.stopPropagation();
          A().confirmDialog("删除这张照片？", async () => {
            const p = S().photos.find(x => x.id === b.dataset.del);
            if (p) await A().mediaDel(p.key);
            S().photos = S().photos.filter(x => x.id !== b.dataset.del); A().save(); draw();
          });
        });
      };
      draw();
      addFab(body, () => {
        const inp = document.createElement("input");
        inp.type = "file"; inp.accept = "image/*"; inp.multiple = true;
        inp.onchange = () => {
          const files = [...inp.files]; if (!files.length) return;
          A().toast("导入中…");
          let n = 0, fail = 0;
          const finish = () => {
            if (n + fail < files.length) return;
            A().save(); draw();
            A().toast(fail ? (n ? "已导入 " + n + " 张，" + fail + " 张失败" : "导入失败，请重试或换一张图") : "已导入 " + n + " 张");
          };
          files.forEach(f => readImage(f, async dataURL => {
            const key = "photo_" + A().uid();
            try {
              await A().mediaPut(key, A().dataURLToBlob(dataURL));
              S().photos.push({ id: A().uid(), key, ts: Date.now() });
              n++;
            } catch (e) { fail++; console.warn("照片存储失败", e); }
            finish();
          }, () => { fail++; finish(); }));
        };
        inp.click();
      });
    }
  };

  /* ============ 通话 ============ */
  VIEWS.call = {
    title: "通话",
    render(body) {
      let timer = null, secs = 0, connected = false;
      const fmt = s => String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
      const draw = () => {
        body.innerHTML =
          '<div class="call-screen"><div class="c-avatar">' + A().userAvatarHTML() + "</div>" +
          '<div class="c-name">' + esc(S().persona.name) + "</div>" +
          '<div class="c-timer" id="c-timer">' + (connected ? fmt(secs) : "未接通") + "</div>" +
          '<div class="call-actions">' +
          '<button class="ca-btn ca-on" id="c-on"><svg class="ico"><use href="#i-phone-on"/></svg></button>' +
          '<button class="ca-btn ca-off" id="c-off"><svg class="ico"><use href="#i-phone-off"/></svg></button></div></div>' +
          '<h3 style="margin:20px 4px 8px;font-size:15px">通话记录</h3>' +
          (S().calls.length ? S().calls.slice().reverse().map(c =>
            '<div class="list-item"><svg class="ico" style="color:var(--accent)"><use href="#i-call"/></svg><div class="li-main"><div class="li-title">' + esc(S().persona.name) + '</div><div class="li-sub">' + A().fmtTime(c.ts) + " · " + fmt(c.secs) + "</div></div></div>"
          ).join("") : '<div class="empty">暂无通话记录</div>');

        body.querySelector("#c-on").onclick = () => {
          if (connected) return;
          connected = true; secs = 0;
          timer = setInterval(() => { secs++; const t = body.querySelector("#c-timer"); if (t) t.textContent = fmt(secs); }, 1000);
          body.querySelector("#c-timer").textContent = fmt(0);
        };
        body.querySelector("#c-off").onclick = () => {
          if (connected) { clearInterval(timer); connected = false; S().calls.push({ id: A().uid(), dir: "out", ts: Date.now(), secs }); A().save(); }
          draw();
        };
      };
      draw();
    }
  };

  /* ============ 备忘（iOS 风） ============ */
  VIEWS.notes = {
    title: "备忘",
    render(body) {
      const draw = () => {
        if (!S().notes.length) { body.innerHTML = '<div class="notes-empty">还没有备忘</div>'; return; }
        body.innerHTML = '<div class="notes-list">' + S().notes.slice().reverse().map(n => {
          const first = (n.text.split("\n")[0] || "").trim() || "无标题";
          const preview = (n.text.split("\n").slice(1).join(" ") || "").trim();
          return '<div class="note-card" data-id="' + n.id + '"><div class="nc-title">' + esc(first) + "</div>" +
            (preview ? '<div class="nc-preview">' + esc(preview) + "</div>" : "") +
            '<div class="nc-time">' + A().fmtTime(n.ts) + "</div></div>";
        }).join("") + "</div>";
        body.querySelectorAll(".note-card").forEach(card => card.onclick = () => openEditor(card.dataset.id));
      };
      const openEditor = id => {
        const isNew = !id;
        const n = isNew ? { id: A().uid(), text: "", ts: Date.now() } : S().notes.find(x => x.id === id);
        const ed = document.createElement("div");
        ed.className = "note-editor";
        ed.innerHTML =
          '<div class="ne-bar"><button data-act="del"><svg class="ico"><use href="#i-trash"/></svg>删除</button>' +
          '<span style="font-size:12px;color:#b6ac95">' + A().fmtTime(n.ts) + "</span>" +
          '<button data-act="done"><b><b>完成</b></button></div>' +
          '<textarea placeholder="开始输入…"></textarea>';
        const ta = ed.querySelector("textarea"); ta.value = n.text;
        document.body.appendChild(ed);
        setTimeout(() => ta.focus(), 60);
        const close = () => { ed.remove(); draw(); };
        ed.querySelector('[data-act="done"]').onclick = () => {
          const t = ta.value.trim();
          if (t) { if (isNew) { n.text = t; n.ts = Date.now(); S().notes.push(n); } else { n.text = t; n.ts = Date.now(); } }
          else if (!isNew) { S().notes = S().notes.filter(x => x.id !== id); }
          A().save(); close();
        };
        ed.querySelector('[data-act="del"]').onclick = () => {
          if (!isNew) A().confirmDialog("删除这条备忘？", () => { S().notes = S().notes.filter(x => x.id !== id); A().save(); close(); });
          else close();
        };
      };
      draw();
      addFab(body, () => openEditor(null));
    }
  };

  /* ============ 记忆 ============ */
  VIEWS.memory = {
    title: "记忆",
    render(body) {
      const draw = () => {
        const cfg = S().memoryCfg;
        const head =
          '<div class="card"><div class="sg-title" style="margin:0 0 8px;color:var(--text-soft);font-size:13px">它要一直记得的事（共 ' + S().memories.length + " 条）</div></div>";
        const list = S().memories.length ? S().memories.slice().reverse().map(m =>
          '<div class="mem-item"><div class="mi-text">' + esc(m.text) + '</div><div class="mi-meta"><span class="mi-time">' + A().fmtTime(m.ts) + "</span>" +
          '<button class="icon-btn" data-edit="' + m.id + '"><svg class="ico"><use href="#i-edit"/></svg></button>' +
          '<button class="icon-btn danger" data-del="' + m.id + '"><svg class="ico"><use href="#i-trash"/></svg></button></div></div>'
        ).join("") : emptyHTML("i-memory", "还没有记忆。聊天时说“记住……”会自动存进来。");
        body.innerHTML = head + list;
        body.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => {
          const m = S().memories.find(x => x.id === b.dataset.edit);
          A().openSheet("编辑记忆", fld("text", "内容", m.text), get => { m.text = get("text").trim() || m.text; A().save(); draw(); });
        });
        body.querySelectorAll("[data-del]").forEach(b => b.onclick = () => A().confirmDialog("删除这条记忆？", () => { S().memories = S().memories.filter(x => x.id !== b.dataset.del); A().save(); draw(); }));
      };
      draw();
      addFab(body, () => A().openSheet("新建记忆", fld("text", "要记住的事", ""), get => { const t = get("text").trim(); if (t) { S().memories.push({ id: A().uid(), text: t, ts: Date.now() }); if (S().memories.length > S().memoryCfg.maxMemories) S().memories = S().memories.slice(-S().memoryCfg.maxMemories); A().save(); draw(); } }));
    }
  };

  /* ============ 关于我（设置 → 伴侣 第一项） ============
     头像 + 称呼 + 补充设定：头像存 IndexedDB，补充设定跟结构化字段一起进 user_persona */
  const ABOUT_EXTRA_MAX = 2000;

  // 设置行那行小字：有名字报名字，没名字提一句能做什么
  function aboutMeSummary(s) {
    const u = (s && s.userProfile) || {};
    const nm = String(u.nickname || u.name || "").trim();
    const bits = [];
    bits.push(nm || "还没填称呼");
    bits.push(u.avatarKey ? "已有头像" : "未设头像");
    bits.push(String(u.extra || "").trim() ? "已写补充设定" : "可加补充设定");
    return bits.join(" · ");
  }

  VIEWS.aboutme = {
    title: "关于我",
    async render(body) {
      if (!S().userProfile) S().userProfile = {};
      const up = () => S().userProfile;
      // 头像可能还没缓存到（首次进入 / 刚导完备份），先补一次再画
      if (!A().userAvatarURL() && up().avatarKey) { try { await A().loadUserAvatar(); } catch (e) { /* 读不到图就退回首字占位 */ } }

      const draw = () => {
        const u = up();
        const extra = String(u.extra || "");
        body.innerHTML =
          '<div class="card me-card">' +
          '<div class="me-avatar-row">' +
          '<button type="button" class="me-avatar-btn" id="me-av" aria-label="更换我的头像">' + A().userAvatarHTML() +
          '<span class="me-avatar-cam"><svg class="ico"><use href="#i-camera"/></svg></span></button>' +
          '<div class="me-avatar-main"><div class="me-name">' + esc(String(u.nickname || u.name || "我").trim() || "我") + "</div>" +
          '<div class="me-sub" id="me-sub">' + esc(u.avatarKey ? "已有头像，点这里换一张" : "还没有头像，现在用名字首字") + "</div>" +
          (u.avatarKey ? '<button type="button" class="btn ghost sm" id="me-av-del">移除头像</button>' : "") +
          "</div></div></div>" +
          '<div class="shelf-title">怎么称呼你</div>' +
          fld("a-name", "你叫什么", u.name || "") +
          fld("a-nick", "他平时怎么叫你", u.nickname || "") +
          '<div class="shelf-title" style="margin-top:16px">补充设定</div>' +
          '<p class="me-tip">想让他多知道什么都可以写在这里：习惯、说话方式、相处规矩、你们之间的约定…写一次，他每次回复都会带上。</p>' +
          '<div class="field"><label>补充设定（最多 ' + ABOUT_EXTRA_MAX + ' 字）</label>' +
          '<textarea name="a-extra" maxlength="' + ABOUT_EXTRA_MAX + '" style="min-height:150px" placeholder="例如：我习惯晚上聊天，白天回得慢不是不想理你；吵架了别讲道理，先抱一下。">' + esc(extra) + "</textarea></div>" +
          '<div class="row" style="gap:10px;margin-bottom:8px"><button class="btn" id="me-save" style="flex:1">保存</button>' +
          '<button class="btn ghost" id="me-more" style="flex:1">更多资料</button></div>' +
          '<input type="file" id="me-file" accept="image/*" style="display:none"/>';

        // 头像：选图 → 缩到 320 → 存 IndexedDB，state 里只留 key
        const fi = body.querySelector("#me-file");
        body.querySelector("#me-av").onclick = () => fi.click();
        fi.onchange = async () => {
          const file = (fi.files || [])[0];
          if (!file) return;
          const sub = body.querySelector("#me-sub");
          if (sub) sub.textContent = "处理中…";
          try {
            const dataURL = await readAvatarImage(file);
            await A().setUserAvatarFromDataURL(dataURL);
            A().toast("头像已更新");
          } catch (e) {
            if (sub) sub.textContent = "换图失败：" + (e && e.message ? e.message : "图片读取失败");
            return;
          } finally { fi.value = ""; }
          draw();
        };
        const del = body.querySelector("#me-av-del");
        if (del) del.onclick = async () => {
          del.disabled = true;
          await A().clearUserAvatar();
          A().toast("已恢复名字头像");
          draw();
        };

        body.querySelector("#me-save").onclick = () => {
          const g = n => { const el = body.querySelector('[name="' + n + '"]'); return el ? el.value : ""; };
          up().name = g("a-name").trim();
          up().nickname = g("a-nick").trim();
          up().extra = g("a-extra").trim().slice(0, ABOUT_EXTRA_MAX);
          A().save();
          A().toast("已保存，他马上就能认出你");
          draw();
        };
        // 性别 / 喜恶 / 雷区这些结构化资料仍在人设卡的“关于你”那一栏
        body.querySelector("#me-more").onclick = () => { S().personaTab = "user"; A().save(); A().openApp("persona"); };
      };
      draw();
    }
  };

  // 头像专用压缩：320px 足够显示，也不会把原图撑大 localStorage / IndexedDB
  function readAvatarImage(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type || "")) { reject(new Error("请选择图片文件")); return; }
      const r = new FileReader();
      r.onerror = () => reject(new Error("图片读取失败"));
      r.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("图片解码失败"));
        img.onload = () => {
          try {
            const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
            if (!w0 || !h0) { reject(new Error("图片尺寸异常")); return; }
            const MAX = 320;
            const k = Math.max(w0, h0) > MAX ? MAX / Math.max(w0, h0) : 1;
            const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
            const cv = document.createElement("canvas");
            cv.width = w; cv.height = h;
            const ctx = cv.getContext("2d");
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            try { resolve(cv.toDataURL("image/jpeg", 0.86)); } catch (e) { resolve(String(r.result)); }
          } catch (e) { reject(new Error("图片处理失败")); }
        };
        img.src = String(r.result);
      };
      r.readAsDataURL(file);
    });
  }

  /* ============ 人设卡：分“他”与“关于你”两栏 ============ */
  // 用户人设的结构化字段：[key, 标签, 占位提示]
  const USER_FIELDS = [
    ["name", "你叫什么", "例如：小可"],
    ["nickname", "他平时怎么叫你", "例如：宝宝 / 阿可"],
    ["gender", "性别", "例如：女"],
    ["age", "年龄 / 年级", "例如：19 岁 · 大二"],
    ["birthday", "生日", "例如：3 月 2 日"],
    ["occupation", "上学 / 工作", "例如：在读，学设计"],
    ["location", "常在的地方", "例如：杭州"],
    ["personality", "你的性格", "例如：嘴硬心软，熟人面前很吵"],
    ["likes", "你喜欢什么", "例如：奶茶、猫、深夜聊天"],
    ["dislikes", "你讨厌什么", "例如：被催、香菜、已读不回"],
    ["taboos", "他该避开什么", "例如：别开家里的玩笑，别提考试"],
    ["note", "其他想让 TA 知道的", "例如：最近加班多，回得慢不是不想理你"]
  ];

  // “关于你”的自动理解：后台慢慢读，进度只能自己涨，用户手调不了
  const USER_LEARN_TICK = 3200;
  const userTimers = new Map();
  function userUnderstandPct(card) {
    const len = (card.content || "").length;
    // 越长读得越久：短的约一分多钟，长的十几分钟
    const ms = 70000 + Math.min(700000, Math.round(len / 1000 * 90000));
    const raw = (Date.now() - (card.ts || Date.now())) / ms * 100;
    return Math.max(0, Math.min(100, Math.floor(raw)));
  }
  function userLearnTick(card) {
    const pct = userUnderstandPct(card);
    if (pct > (card.progress || 0)) { card.progress = pct; A().save(); }
    if (pct >= 100 && !card.learned) {
      card.learned = true; card.progress = 100;
      card.keywords = extractKeywords(card.content);
      A().save();
      A().toast("TA 已经读完关于你的《" + card.title + "》");
      return true;
    }
    return false;
  }
  // 后台自动理解：不依赖人设卡页开着，学完自动停表（同一张卡只允许一个计时器）
  function ensureUserLearners(onChange) {
    (S().userCards || []).forEach(card => {
      if (!card || card.learned || userTimers.has(card.id)) return;
      const tick = () => {
        const done = userLearnTick(card);
        const ring = document.querySelector('.book-card[data-id="' + card.id + '"] .bk-ring');
        if (ring) ring.outerHTML = ringHTML(card.progress || 0);
        const sub = document.querySelector('.book-card[data-id="' + card.id + '"] .bk-sub');
        if (sub) sub.textContent = userSubText(card);
        const page = document.querySelector(".book-page[data-id=\"" + card.id + "\"]");
        if (page) {
          const r = page.querySelector(".bp-ring"); if (r) r.innerHTML = ringHTML(card.progress || 0);
          const s2 = page.querySelector(".bp-sub"); if (s2) s2.textContent = userSubText(card);
        }
        if (done) { clearInterval(userTimers.get(card.id)); userTimers.delete(card.id); }
        onChange && onChange();
      };
      // 页面开着时跟着走；没开着时只静默存进度，不重绘
      userTimers.set(card.id, setInterval(tick, USER_LEARN_TICK));
    });
  }
  // 书架上那行小字：只说 TA 自己理解到哪了
  function userSubText(card) {
    return (card.learned ? "TA 已经记住了 · " : "TA 在慢慢了解你… ") + Math.round(card.progress || 0) + "% · " + (card.content || "").length + " 字 · " + A().fmtTime(card.ts);
  }

  VIEWS.persona = {
    title: "人设卡",
    render(body) {
      const p = S().persona;
      if (!S().personaCards) S().personaCards = [];
      if (!S().userProfile) S().userProfile = {};
      if (!S().userCards) S().userCards = [];
      if (S().personaTab !== "user") S().personaTab = "char";
      // 先按时间补一次进度（后台没跑也能接上），再启动自动理解
      (S().userCards || []).forEach(c => {
        if (!c || c.learned) return;
        const pct = userUnderstandPct(c);
        if (pct >= 100) { c.progress = 100; userLearnTick(c); }
        else if (pct > (c.progress || 0)) { c.progress = pct; }
      });
      ensureUserLearners();

      const up = () => S().userProfile;
      // 已填了几项，用来在标签上给个小提示
      const filled = () => USER_FIELDS.filter(f => String(up()[f[0]] || "").trim()).length;

      body.innerHTML =
        '<div class="p-tabs" id="p-tabs">' +
        '<button type="button" class="p-tab" data-tab="char">他的角色人设</button>' +
        '<button type="button" class="p-tab" data-tab="user">关于你<span class="p-tab-n"></span></button></div>' +
        '<div id="p-pane"></div>';

      const pane = body.querySelector("#p-pane");
      const tabs = body.querySelector("#p-tabs");
      const syncTabs = () => {
        tabs.querySelectorAll(".p-tab").forEach(b => b.classList.toggle("on", b.dataset.tab === S().personaTab));
        tabs.querySelector(".p-tab-n").textContent = filled() ? " " + filled() + "/" + USER_FIELDS.length : "";
      };
      tabs.querySelectorAll(".p-tab").forEach(b => b.onclick = () => {
        if (S().personaTab === b.dataset.tab) return;
        S().personaTab = b.dataset.tab; A().save(); drawTab();
      });

      const drawTab = () => {
        if (S().personaTab === "user") drawUserPane(); else drawCharPane();
        syncTabs();
      };

      /* ---------- 栏一：他（原来的角色人设） ---------- */
      const drawCharPane = () => {
        pane.innerHTML =
          fld("name", "他叫什么", p.name) + fld("callUser", "他怎么称呼你", p.callUser) +
          '<div class="row" style="gap:10px;margin-bottom:14px"><button class="btn" id="p-save" style="flex:1">保存</button>' +
          '<button class="btn ghost" id="p-import" style="flex:1">导入文件</button>' +
          '<button class="btn ghost" id="p-paste" style="flex:1">粘贴文本</button></div>' +
          '<input type="file" id="p-file" accept=".json,.txt,.doc,.docx,application/json,text/plain" style="display:none"/>' +
          '<div class="shelf-title">他读过的人设卡</div><div id="p-shelf"></div>';
        body.querySelector("#p-save").onclick = () => {
          const g = n => body.querySelector('[name="' + n + '"]').value;
          S().persona.name = g("name").trim() || p.name;
          S().persona.callUser = g("callUser");
          A().save(); A().renderDesktop(); A().toast("已保存，立即生效");
        };

        // 书架：一本一张卡片，带学习进度环
        const drawShelf = () => {
          const shelf = body.querySelector("#p-shelf");
          if (!shelf) return;
          const cards = S().personaCards;
          if (!cards.length) { shelf.innerHTML = emptyHTML("i-worldbook", "还没有人设卡，点“导入文件”或“粘贴文本”添加"); return; }
          shelf.innerHTML = cards.map(c => {
            const pct = Math.max(0, Math.min(100, Math.round(c.progress || 0)));
            return '<div class="book-card" data-id="' + c.id + '">' +
              '<div class="bk-cover"><svg class="ico"><use href="#i-worldbook"/></svg></div>' +
              '<div class="bk-main"><div class="bk-title">' + esc(c.title) + "</div>" +
              '<div class="bk-meta">' + (c.keywords || []).slice(0, 4).map(k => '<span class="tag">' + esc(k) + "</span>").join("") + "</div>" +
              '<div class="bk-sub">' + (c.learned ? "已学完 · " : "学习中… ") + pct + "% · " + (c.content || "").length + " 字 · " + A().fmtTime(c.ts) + "</div></div>" +
              '<div class="bk-ring-wrap">' + ringHTML(pct) + "</div>" +
              '<button class="icon-btn danger bk-del" data-del="' + c.id + '"><svg class="ico"><use href="#i-trash"/></svg></button></div>';
          }).join("");
          shelf.querySelectorAll(".book-card").forEach(el => el.onclick = e => {
            if (e.target.closest(".bk-del")) return;
            openBook(S().personaCards.find(x => x.id === el.dataset.id), "人设卡", drawShelf);
          });
          shelf.querySelectorAll(".bk-del").forEach(b => b.onclick = e => {
            e.stopPropagation();
            A().confirmDialog("删除这本“书”？", () => {
              S().personaCards = S().personaCards.filter(x => x.id !== b.dataset.del);
              A().save(); drawShelf(); syncTabs();
            });
          });
        };
        drawShelf();

        const file = body.querySelector("#p-file");
        body.querySelector("#p-import").onclick = () => file.click();
        file.onchange = async () => {
          const f = file.files[0]; if (!f) return;
          file.value = "";
          try {
            const text = await readDocText(f);
            if (!text || !text.trim()) { A().toast("没读到内容，换一个文件试试"); return; }
            addPersonaCard(f.name.replace(/\.[^.]+$/, "") || "人设卡", text);
          } catch (e) { A().toast("导入失败：" + (e && e.message ? e.message : "文件无法读取")); }
        };
        // 直接粘贴文本也能成为人设卡
        body.querySelector("#p-paste").onclick = () => {
          A().openSheet("粘贴人设文本", '<div class="field"><label>标题（可留空）</label><input name="t" placeholder="例如：小喵完整人设"/></div>' +
            '<div class="field"><label>正文</label><textarea name="c" style="min-height:160px" placeholder="把整段人设粘进来…"></textarea></div>',
            get => {
              const c = get("c").trim();
              if (!c) { A().toast("粘贴的内容是空的"); return false; }
              addPersonaCard(get("t").trim() || firstLineOf(c), c);
            }, { saveText: "添加" });
        };
      };

      /* ---------- 栏二：关于你（user 人设） ---------- */
      const drawUserPane = () => {
        const u = up();
        pane.innerHTML =
          USER_FIELDS.map(f => {
            const v = u[f[0]] || "";
            return String(v).indexOf("\n") >= 0
              ? '<div class="field"><label>' + esc(f[1]) + '</label><textarea name="u-' + f[0] + '">' + esc(v) + "</textarea></div>"
              : fld("u-" + f[0], f[1], v);
          }).join("") +
          '<div class="row" style="gap:10px;margin-bottom:6px"><button class="btn" id="u-save" style="flex:1">保存</button>' +
          '<button class="btn ghost" id="u-clear" style="flex:1">清空这一栏</button></div>' +
          '<div class="shelf-title" style="margin-top:16px">关于你的长文（可选）</div>' +
          '<div class="row" style="gap:10px;margin-bottom:12px"><button class="btn ghost" id="u-import" style="flex:1">导入文件</button>' +
          '<button class="btn ghost" id="u-paste" style="flex:1">粘贴文本</button></div>' +
          '<input type="file" id="u-file" accept=".json,.txt,.doc,.docx,application/json,text/plain" style="display:none"/>' +
          '<div id="u-shelf"></div>';

        body.querySelector("#u-save").onclick = () => {
          USER_FIELDS.forEach(f => { const el = body.querySelector('[name="u-' + f[0] + '"]'); if (el) up()[f[0]] = el.value.trim(); });
          A().save(); A().toast("已保存，TA 马上就能认出你"); syncTabs();
        };
        body.querySelector("#u-clear").onclick = () => {
          A().confirmDialog("清空“关于你”里的资料？长文卡不会被删。", () => {
            USER_FIELDS.forEach(f => { up()[f[0]] = ""; });
            A().save(); drawTab(); A().toast("已清空");
          });
        };

        const drawUShelf = () => {
          const shelf = body.querySelector("#u-shelf");
          if (!shelf) return;
          const cards = S().userCards;
          if (!cards.length) { shelf.innerHTML = emptyHTML("i-persona", "还没有关于你的卡，可以粘一段“我的经历 / 我们的故事”"); return; }
          shelf.innerHTML = cards.map(c => {
            const pct = Math.max(0, Math.min(100, Math.round(c.progress || 0)));
            return '<div class="book-card" data-id="' + c.id + '">' +
              '<div class="bk-cover user"><svg class="ico"><use href="#i-persona"/></svg></div>' +
              '<div class="bk-main"><div class="bk-title">' + esc(c.title) + "</div>" +
              '<div class="bk-meta">' + (c.keywords || []).slice(0, 4).map(k => '<span class="tag">' + esc(k) + "</span>").join("") + "</div>" +
              '<div class="bk-sub">' + userSubText(c) + "</div></div>" +
              '<div class="bk-ring-wrap">' + ringHTML(pct) + "</div>" +
              '<button class="icon-btn danger bk-del" data-del="' + c.id + '"><svg class="ico"><use href="#i-trash"/></svg></button></div>';
          }).join("");
          shelf.querySelectorAll(".book-card").forEach(el => el.onclick = e => {
            if (e.target.closest(".bk-del")) return;
            // 只读：TA 自己理解，不提供“重新学习”
            openBook(S().userCards.find(x => x.id === el.dataset.id), "关于你的卡", drawUShelf, { list: "userCards", auto: true });
          });
          shelf.querySelectorAll(".bk-del").forEach(b => b.onclick = e => {
            e.stopPropagation();
            A().confirmDialog("删除这张“关于你”的卡？", () => {
              S().userCards = S().userCards.filter(x => x.id !== b.dataset.del);
              A().save(); drawUShelf();
            });
          });
        };
        drawUShelf();

        const ufile = body.querySelector("#u-file");
        body.querySelector("#u-import").onclick = () => ufile.click();
        ufile.onchange = async () => {
          const f = ufile.files[0]; if (!f) return;
          ufile.value = "";
          try {
            const text = await readDocText(f);
            if (!text || !text.trim()) { A().toast("没读到内容，换一个文件试试"); return; }
            addUserCard(f.name.replace(/\.[^.]+$/, "") || "关于我", text);
          } catch (e) { A().toast("导入失败：" + (e && e.message ? e.message : "文件无法读取")); }
        };
        body.querySelector("#u-paste").onclick = () => {
          A().openSheet("粘贴“关于你”的文本", '<div class="field"><label>标题（可留空）</label><input name="t" placeholder="例如：我的成长经历"/></div>' +
            '<div class="field"><label>正文</label><textarea name="c" style="min-height:160px" placeholder="写你自己，或写你们之间的故事…"></textarea></div>',
            get => {
              const c = get("c").trim();
              if (!c) { A().toast("粘贴的内容是空的"); return false; }
              addUserCard(get("t").trim() || firstLineOf(c), c);
            }, { saveText: "添加" });
        };
      };

      drawTab();
    }
  };

  // 新增一张“关于你”的卡，同样走本地渐进式学习
  function addUserCard(title, content) {
    if (!S().userCards) S().userCards = [];
    const card = {
      id: A().uid(), title: String(title || firstLineOf(content)).slice(0, 30),
      content: String(content).slice(0, 20000), keywords: [], progress: 0, learned: false, ts: Date.now()
    };
    S().userCards.unshift(card);
    A().save();
    // 先按时间算一次，避免新卡刚进来时显示 0%
    card.progress = userUnderstandPct(card);
    const layer = document.getElementById("app-layer");
    const body = layer && layer.querySelector(".app-body");
    if (body && body.querySelector("#u-shelf")) window.AppViews.persona.render(body);
    A().toast("已收到，TA 会自己慢慢看完");
    ensureUserLearners(() => {
      const shelf = document.querySelector("#u-shelf");
      if (shelf) window.AppViews.persona.render(document.getElementById("app-layer").querySelector(".app-body"));
    });
    return card;
  }

  // 进度环（SVG 圆环，纯本地计算）
  function ringHTML(pct) {
    const r = 17, C = 2 * Math.PI * r, off = C * (1 - pct / 100);
    return '<svg class="bk-ring" viewBox="0 0 40 40" aria-hidden="true">' +
      '<circle class="bg" cx="20" cy="20" r="' + r + '"/>' +
      '<circle class="fg" cx="20" cy="20" r="' + r + '" stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '"/>' +
      "<text x=\"20\" y=\"24\" text-anchor=\"middle\">" + pct + "</text></svg>";
  }
  function firstLineOf(text) {
    const l = String(text).split("\n").map(s => s.trim()).filter(Boolean)[0] || "设定";
    return l.replace(/^[#\-*\u3010\[]+/, "").replace(/[\u3011\]]+$/, "").slice(0, 24) || "设定";
  }
  // 从正文里自动提取关键词（中文二元 + 英文单词，按频次取前 12）
  function extractKeywords(text) {
    const stop = "的了是在和有没有我就是不他她它们这那个人时候东西一下什么怎么自己因为所以但是如果然后现在知道喜欢可以一";
    const freq = new Map();
    const add = (w, wgt) => {
      if (!w || stop.indexOf(w) >= 0) return;
      freq.set(w, (freq.get(w) || 0) + wgt);
    };
    (String(text).match(/[A-Za-z][A-Za-z0-9_]{2,}/g) || []).forEach(w => add(w.toLowerCase(), 2));
    const zh = String(text).match(/[\u4e00-\u9fa5]{2,}/g) || [];
    zh.forEach(seg => {
      for (let n = 2; n <= Math.min(4, seg.length); n++) {
        for (let i = 0; i + n <= seg.length; i++) add(seg.substr(i, n), n * n);
      }
    });
    return Array.from(freq.entries())
      .filter(([w, c]) => c >= 4)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([w]) => w);
  }
  // 新增一本“人设卡书”，并启动本地渐进式学习
  function addPersonaCard(title, content) {
    const card = {
      id: A().uid(), title: String(title || firstLineOf(content)).slice(0, 30),
      content: String(content).slice(0, 20000), keywords: [], progress: 0, learned: false, ts: Date.now()
    };
    S().personaCards.unshift(card);
    A().save();
    const view = document.getElementById("app-layer");
    if (view && view.querySelector("#p-shelf")) window.AppViews.persona.render(view.querySelector(".app-body"));
    A().toast("已收到，开始学习这本“书”");
    learnCard(card, () => {
      const shelf = document.querySelector("#p-shelf");
      if (shelf) window.AppViews.persona.render(document.getElementById("app-layer").querySelector(".app-body"));
    });
    return card;
  }
  // 本地“学习”：分阶段提高进度，学完时提取关键词
  function learnCard(card, onDone) {
    if (card.learned) { onDone && onDone(); return; }
    const total = Math.max(6, Math.min(24, Math.ceil((card.content || "").length / 400)));
    let step = 0;
    const timer = setInterval(() => {
      step++;
      card.progress = Math.min(100, Math.round(step / total * 100));
      A().save();
      const ring = document.querySelector('.book-card[data-id="' + card.id + '"] .bk-ring');
      if (ring) ring.outerHTML = ringHTML(card.progress);
      const sub = document.querySelector('.book-card[data-id="' + card.id + '"] .bk-sub');
      if (sub) sub.textContent = (card.progress >= 100 ? "已学完 · " : "学习中… ") + card.progress + "% · " + (card.content || "").length + " 字";
      if (step >= total) {
        clearInterval(timer);
        card.progress = 100; card.learned = true;
        card.keywords = extractKeywords(card.content);
        A().save();
        onDone && onDone();
        A().toast("已学完《" + card.title + "》");
        // 学完后自动请 AI 把整本书消化成“设定要点卡”（仅世界书整本；接口未配则静默跳过）
        if (card.book) digestInto(card, onDone);
      }
    }, 420);
  }
  // 请 AI 把一本书消化成要点卡，存回 card.essence；失败不影响已学完状态
  function digestInto(card, onDone) {
    if (!window.AI || !window.AI.digestBook) return;
    if (window.AI.apiBlockReason && window.AI.apiBlockReason(window.App.state)) return;
    if (card.digesting) return;
    card.digesting = true;
    const setSub = txt => {
      const sub = document.querySelector('.book-card[data-id="' + card.id + '"] .bk-sub');
      if (sub) sub.textContent = txt;
    };
    setSub("TA 正在精读划重点…");
    window.AI.digestBook(card).then(ess => {
      card.digesting = false;
      card.essence = String(ess || "").trim();
      A().save();
      A().toast("TA 已划好《" + card.title + "》的重点");
    }).catch(() => {
      card.digesting = false;
      A().save();
      A().toast("精读没成功，可以进书里手动重试");
    }).finally(() => {
      onDone && onDone();
    });
  }
  // 书本内页：看全文 + 关键词 + 进度。opts.list 决定从哪个书架删除；opts.auto 表示进度只能自动涨（关于你）
  function openBook(book, title, after, opts) {
    if (!book) return;
    opts = typeof opts === "string" ? { list: opts } : (opts || {});
    const auto = !!opts.auto;
    const list = opts.list || "personaCards";
    const layer = document.getElementById("app-layer");
    const body = layer && layer.querySelector(".app-body");
    if (!body) return;
    const pct = Math.max(0, Math.min(100, Math.round(book.progress || 0)));
    const sub = auto
      ? (book.learned ? "TA 已经记住了" : "TA 在慢慢了解你 " + pct + "%") + " · " + (book.content || "").length + " 字"
      : (book.learned ? "已学完" : "学习中 " + pct + "%") + " · " + (book.content || "").length + " 字";
    body.innerHTML =
      '<div class="book-page' + (auto ? " auto" : "") + '" data-id="' + esc(book.id) + '">' +
      '<div class="bp-head"><div class="bp-ring">' + ringHTML(pct) + "</div>" +
      '<div class="bp-headmain"><div class="bp-title">' + esc(book.title) + "</div>" +
      '<div class="bp-sub">' + sub + "</div></div></div>" +
      ((book.keywords || []).length ? '<div class="bp-kw">' + book.keywords.map(k => '<span class="tag">' + esc(k) + "</span>").join("") + "</div>" : '<div class="bp-kw"><span class="tag">' + (auto ? "TA 读完会自己划重点" : "关键词待学习完成") + "</span></div>") +
      (book.essence ? '<div class="bp-essence"><div class="bp-essence-title">TA 划的重点（聊天时会优先看这份）</div><div class="bp-essence-text">' + esc(book.essence) + "</div></div>" : "") +
      '<div class="bp-text">' + esc(book.content) + "</div>" +
      (auto ? '<p class="p-hint" style="margin-top:12px">这一栏的进度是 TA 自己在读，你按不了。读完会自己划重点，然后每次聊天都记得。</p>' : "") +
      '<div class="row" style="gap:10px;margin-top:14px"><button class="btn ghost" id="bp-back" style="flex:1">返回</button>' +
      (auto ? "" : '<button class="btn ghost" id="bp-learn" style="flex:1">重新学习</button>') +
      (auto || !book.book ? "" : '<button class="btn" id="bp-digest" style="flex:1">' + (book.essence ? "重新划重点" : "让 TA 精读") + "</button>") +
      '<button class="btn danger" id="bp-del" style="flex:1">删除</button></div></div>';
    body.scrollTop = 0;
    body.querySelector("#bp-back").onclick = () => { after ? after() : A().openApp("persona"); };
    const learnBtn = body.querySelector("#bp-learn");
    if (learnBtn) learnBtn.onclick = () => {
      book.progress = 0; book.learned = false; book.keywords = [];
      A().save(); openBook(book, title, after, opts);
      learnCard(book, () => { const b = document.getElementById("app-layer").querySelector(".app-body"); if (b && b.querySelector("#bp-back")) openBook(book, title, after, opts); });
    };
    const digestBtn = body.querySelector("#bp-digest");
    if (digestBtn) digestBtn.onclick = () => {
      if (book.digesting) { A().toast("TA 正在读，稍等一下…"); return; }
      if (window.AI && window.AI.apiBlockReason && window.AI.apiBlockReason(window.App.state)) { A().toast("要先设置接口才能精读"); return; }
      digestBtn.disabled = true; digestBtn.textContent = "精读中…";
      digestInto(book, () => {
        const b = document.getElementById("app-layer") && document.getElementById("app-layer").querySelector(".app-body");
        if (b && b.querySelector("#bp-back")) openBook(book, title, after, opts);
      });
    };
    body.querySelector("#bp-del").onclick = () => A().confirmDialog("删除这本“书”？", () => {
      S()[list] = (S()[list] || []).filter(x => x.id !== book.id);
      if (list !== "userCards") S().worldbook = (S().worldbook || []).filter(x => x.id !== book.id);
      A().save(); after ? after() : A().openApp("persona");
    });
  }

  /* ============ 世界书：整本为一本书 ============ */
  VIEWS.worldbook = {
    title: "世界书",
    render(body) {
      const redraw = () => window.AppViews.worldbook.render(document.getElementById("app-layer").querySelector(".app-body"));
      const draw = () => {
        const books = () => (S().worldbook || []).filter(e => e.book);
        const legacy = () => (S().worldbook || []).filter(e => !e.book);
        const bar = '<div class="row" style="gap:10px;margin-bottom:14px">' +
          '<button class="btn ghost" id="wb-import" style="flex:1">导入整本</button>' +
          '<button class="btn ghost" id="wb-paste" style="flex:1">粘贴文本</button>' +
          '<button class="btn ghost" id="wb-export" style="flex:1">导出 JSON</button></div>' +
          '<div class="shelf-title">他的设定书架</div><div id="wb-shelf"></div>';
        const list = books().concat(legacy());
        const shelf = list.length ? list.map(e => {
          const pct = Math.max(0, Math.min(100, Math.round(e.progress || 0)));
          const sub = e.book
            ? (e.learned ? "已学完 · " : "学习中… ") + pct + "% · " + (e.content || "").length + " 字"
            : "旧条目 · " + ((e.keywords || []).length ? e.keywords.join("、") : "无关键词");
          return '<div class="book-card" data-id="' + e.id + '">' +
            '<div class="bk-cover"><svg class="ico"><use href="#i-worldbook"/></svg></div>' +
            '<div class="bk-main"><div class="bk-title">' + esc(e.title || "设定") + "</div>" +
            '<div class="bk-meta">' + (e.keywords || []).slice(0, 4).map(k => '<span class="tag">' + esc(k) + "</span>").join("") + "</div>" +
            '<div class="bk-sub">' + sub + "</div></div>" +
            (e.book ? '<div class="bk-ring-wrap">' + ringHTML(pct) + "</div>" : "") +
            '<button class="icon-btn danger bk-del" data-del="' + e.id + '"><svg class="ico"><use href="#i-trash"/></svg></button></div>';
        }).join("") : emptyHTML("i-worldbook", "还没有设定，点“导入整本”或“粘贴文本”添加");
        body.innerHTML = bar + shelf;
        body.querySelectorAll(".book-card").forEach(el => el.onclick = ev => {
          if (ev.target.closest("[data-del]")) return;
          const e = (S().worldbook || []).find(x => x.id === el.dataset.id);
          if (!e) return;
          if (e.book) openBook(e, "世界书", redraw);
          else openWb(e, draw);
        });
        body.querySelectorAll("[data-del]").forEach(b => b.onclick = ev => {
          ev.stopPropagation();
          A().confirmDialog("删除这本“书”？", () => { S().worldbook = (S().worldbook || []).filter(x => x.id !== b.dataset.del); A().save(); draw(); });
        });
        body.querySelector("#wb-export").onclick = () => downloadJSON(S().worldbook, "worldbook.json");
        body.querySelector("#wb-paste").onclick = () => {
          A().openSheet("粘贴设定文本", '<div class="field"><label>书名（可留空）</label><input name="t" placeholder="例如：世界观设定"/></div>' +
            '<div class="field"><label>正文</label><textarea name="c" style="min-height:160px" placeholder="把整本设定粘进来…"></textarea></div>',
            get => {
              const c = get("c").trim();
              if (!c) { A().toast("粘贴的内容是空的"); return false; }
              addWorldBook(get("t").trim() || firstLineOf(c), c, draw);
            }, { saveText: "添加" });
        };
        const fi = document.createElement("input"); fi.type = "file"; fi.accept = ".json,.txt,.doc,.docx,application/json,text/plain";
        fi.onchange = async () => {
          const f = fi.files[0]; if (!f) return;
          fi.value = "";
          try {
            let title = (f.name || "").replace(/\.[^.]+$/, "") || "世界书", content = "";
            if (/\.json$/i.test(f.name)) {
              const obj = JSON.parse(await f.text());
              if (Array.isArray(obj)) {
                // 旧逐条 JSON：合并成一本书，不再拆开
                content = obj.map(w => ((w.title ? w.title + "\n" : "") + (w.content || "")).trim()).filter(Boolean).join("\n\n");
                title = "导入的设定集";
              } else if (obj && typeof obj === "object") {
                content = Object.keys(obj).map(k => k + "\n" + obj[k]).join("\n\n");
              }
            } else {
              content = await readDocText(f);
            }
            if (!content || !content.trim()) { A().toast("没读到内容，换一个文件试试"); return; }
            addWorldBook(title, content, draw);
          } catch (e) { A().toast("导入失败：" + (e && e.message ? e.message : "文件无法读取，请确认文件未损坏")); }
        };
        body.querySelector("#wb-import").onclick = () => fi.click();
      };
      draw();
    }
  };

  // 新增一本“世界书”，并启动本地渐进式学习
  function addWorldBook(title, content, after) {
    const book = {
      id: A().uid(), book: true, title: String(title || firstLineOf(content)).slice(0, 30),
      content: String(content).slice(0, 20000), keywords: [], progress: 0, learned: false, always: false, ts: Date.now()
    };
    if (!S().worldbook) S().worldbook = [];
    S().worldbook.unshift(book);
    A().save();
    A().toast("已收到，开始学习这本“书”");
    learnCard(book, () => {
      const layer = document.getElementById("app-layer");
      if (layer && layer.querySelector("#wb-shelf")) window.AppViews.worldbook.render(layer.querySelector(".app-body"));
      after && after();
    });
    return book;
  }
  function openWb(w, after) {
    const e = w || { title: "", keywords: [], content: "", always: false };
    const mask = A().openSheet(w ? "编辑设定" : "新建设定",
      fld("title", "标题", e.title) + fld("keywords", "关键词（逗号分隔）", (e.keywords || []).join(",")) +
      '<div class="field"><label>内容</label><textarea name="content">' + esc(e.content) + "</textarea></div>" +
      '<div class="row"><span class="grow">常驻（每次都带上）</span><label class="switch"><input type="checkbox" name="always" ' + (e.always ? "checked" : "") + '/><span class="slider"></span></label></div>',
      (get) => {
        const data = { title: get("title").trim(), keywords: get("keywords").split(/[,，]/).map(s => s.trim()).filter(Boolean), content: get("content"), always: document.querySelector('.sheet input[name="always"]').checked };
        if (w) Object.assign(w, data); else S().worldbook.push(Object.assign({ id: A().uid() }, data));
        A().save(); after && after();
      });
    return mask;
  }

  /* ============ 接口（所有 AI 能力的开关：不设置就不能运行） ============ */
  VIEWS.api = {
    title: "接口",
    render(body) {
      const a = S().api;
      body.innerHTML =
        '<div class="card" id="api-status" style="margin-bottom:14px"></div>' +
        fld("endpoint", "接口地址（只填域名会自动补路径）", a.endpoint) +
        '<div class="field"><label>模型名（必填）</label><div class="row" style="gap:8px"><input name="model" value="' + esc(a.model) + '" style="flex:1"/><button class="btn ghost sm" id="api-pull" type="button">拉取</button></div><div id="model-list" class="model-list" style="display:none"></div></div>' +
        fld("key", "钥匙 / API Key（必填，拉取模型与调用都要用）", a.key) +
        '<div class="field"><label>随机性（稳 → 热）：<span id="temp-val">' + a.temperature + "</span></label><input type=\"range\" name=\"temperature\" min=\"0\" max=\"2\" step=\"0.1\" value=\"" + a.temperature + '"/></div>' +
        '<div class="row" style="gap:10px"><button class="btn" id="api-save" style="flex:1">保存</button><button class="btn ghost" id="api-test" style="flex:1">测一下</button></div>' +
        '<div id="api-result" class="card" style="margin-top:14px;display:none"></div>' +
        '<div class="card" style="margin-top:14px;color:var(--text-soft);line-height:1.7">聊天、心纸条、日记批注、喵机联动等所有 AI 功能都只走这里设置的接口。接口地址、模型名、钥匙三项必填，缺一项点“响应”都不会有回复；“拉取”模型列表同样要先填密钥。</div>';
      // —— 语音合成 (MiniMax)：独立于聊天接口，纯文本输入，存 localStorage ——
      const ttsCfg = (window.TTS && window.TTS.readCfg) ? window.TTS.readCfg() : { key: "", voiceId: "male-qn-qingse" };
      // 语音语言：默认自动识别，选项与 MiniMax language_boost 白名单一致
      const ttsLang = (window.TTS && window.TTS.readLang) ? window.TTS.readLang() : "auto";
      const langOpts = [["auto", "自动识别"], ["zh", "中文 (zh)"], ["en", "英语 (en)"], ["ja", "日语 (ja)"]]
        .map(function (o) { return '<option value="' + o[0] + '"' + (ttsLang === o[0] ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("");
      body.insertAdjacentHTML("beforeend",
        '<div class="tts-box">' +
        '<p class="tts-title">语音合成 (MiniMax)</p>' +
        fld("tts-key", "MiniMax API Key（用于存储密钥）", ttsCfg.key) +
        fld("tts-voice", "语音 ID (Voice ID)", ttsCfg.voiceId) +
        '<div class="field"><label>语音语言</label><select name="tts-lang" style="width:100%">' + langOpts + "</select></div>" +
        '<div class="row" style="gap:10px"><button class="btn" id="tts-save" style="flex:1" type="button">保存语音配置</button><button class="btn ghost" id="tts-clear" style="flex:1" type="button">清除密钥</button></div>' +
        '<div id="tts-result" class="tts-result" style="display:none"></div>' +
        '<p class="tts-tip">填好后，聊天里对方气泡右下角会出现播放按钮，点一下就能听声音。密钥只存在这台手机本机。</p>' +
        "</div>");
      const ttsResult = body.querySelector("#tts-result");
      const showTts = (ok, msg) => { ttsResult.style.display = "block"; ttsResult.style.color = ok ? "#2f9e5f" : "#e05555"; ttsResult.textContent = msg; };
      body.querySelector("#tts-save").onclick = () => {
        const key = body.querySelector('[name="tts-key"]').value.trim();
        const voiceId = body.querySelector('[name="tts-voice"]').value.trim();
        const langSel = body.querySelector('[name="tts-lang"]');
        if (!window.TTS || !window.TTS.writeCfg) { showTts(false, "语音模块未加载"); return; }
        if (window.TTS.writeCfg({ key: key, voiceId: voiceId })) {
          // 语音语言单独存入 localStorage('tts_language')，供 TTS 请求体 language_boost 使用
          if (langSel && window.TTS.writeLang) window.TTS.writeLang(langSel.value);
          body.querySelector('[name="tts-voice"]').value = window.TTS.readCfg().voiceId;
          showTts(true, key ? "已保存，可以去聊天页点气泡播放了" : "已保存，但密钥为空，暂时还不能播放");
          A().toast("语音配置已保存");
        }
      };
      body.querySelector("#tts-clear").onclick = () => {
        if (!window.TTS || !window.TTS.writeCfg) return;
        window.TTS.writeCfg({ key: "", voiceId: body.querySelector('[name="tts-voice"]').value });
        body.querySelector('[name="tts-key"]').value = "";
        showTts(false, "已清除密钥，语音播放暂时不可用");
      };
      // 只读状态探针：把配置状态写成 data-*，不依赖 toast 这种几秒就自动消失的提示
      const probe = document.createElement("div");
      probe.className = "tts-probe hidden";
      probe.id = "tts-probe";
      const readVoiceInput = () => { const el = body.querySelector('[name="tts-voice"]'); return el ? el.value.trim() : ""; };
      const readKeyInput = () => { const el = body.querySelector('[name="tts-key"]'); return el ? el.value.trim() : ""; };
      probe.dataset.ready = readKeyInput() ? "1" : "0";
      probe.dataset.voice = readVoiceInput();
      body.appendChild(probe);
      // —— 生图 API：可存多个，选中项就是生图页用的接口（配置存 localStorage，图存 IndexedDB） ——
      // 外层卡片与语音合成同款（.tts-box + .tts-title/.tts-tip），标题先渲染，内部交给生图模块填；报错显式显示，绝不静默空白。
      const igBox = document.createElement("div");
      igBox.className = "tts-box ig-box";
      igBox.id = "ig-api-box";
      igBox.innerHTML = '<p class="tts-title">生图 API（可存多个，点一下选中当前用的）</p>' +
        '<p class="tts-tip">支持任何 OpenAI 兼容的画图接口（/v1/images/generations）。填好 Base URL、密钥和模型名就能用；密钥只存在这台手机本机。</p>';
      body.appendChild(igBox);
      const igFail = (msg) => {
        igBox.innerHTML = '<p class="tts-title">生图 API（可存多个，点一下选中当前用的）</p>' +
          '<p class="tts-tip" style="color:#e05555">' + (window.App ? window.App.esc(msg) : msg) + "</p>";
      };
      if (window.ImageGen && typeof window.ImageGen.renderBox === "function") {
        try { window.ImageGen.renderBox(igBox); }
        catch (e) { igFail("生图模块加载失败：" + (e && e.message ? e.message : String(e)) + "。请刷新页面重试。"); }
      } else if (window.ImageGen) {
        igFail("生图模块函数缺失（renderBox 不是函数），请刷新页面重试。");
      } else {
        igFail("生图模块（imagegen.js）未加载，请检查脚本引用后刷新页面。");
      }
      const syncProbe = () => {
        probe.dataset.ready = readKeyInput() ? "1" : "0";
        probe.dataset.voice = readVoiceInput();
      };
      body.querySelector('[name="tts-key"]').addEventListener("input", syncProbe);
      body.querySelector('[name="tts-voice"]').addEventListener("input", syncProbe);
      const temp = body.querySelector('[name="temperature"]');
      temp.oninput = () => body.querySelector("#temp-val").textContent = temp.value;
      const result = body.querySelector("#api-result");
      const show = (ok, msg) => { result.style.display = "block"; result.style.color = ok ? "#2f9e5f" : "#e05555"; result.textContent = msg; };
      // 就绪状态条：缺什么直接说出来
      const status = body.querySelector("#api-status");
      const drawStatus = () => {
        // window.AI 可能因为脚本加载顺序/缓存版本还没挂上，这里必须兜底，否则整个接口页会白屏
        const reason = (window.AI && typeof window.AI.apiBlockReason === "function") ? window.AI.apiBlockReason(S()) : "接口脚本未加载";
        status.style.color = reason ? "#e05555" : "#2f9e5f";
        status.textContent = reason ? "未就绪：" + reason + "（AI 功能已锁定）" : "已就绪：AI 功能可以调用接口";
      };
      drawStatus();
      const readForm = () => {
        a.endpoint = body.querySelector('[name="endpoint"]').value.trim();
        a.model = body.querySelector('[name="model"]').value.trim();
        a.key = body.querySelector('[name="key"]').value.trim();
        a.temperature = Number(temp.value);
      };
      body.querySelector("#api-save").onclick = () => {
        readForm();
        a.mode = "api";
        A().save();
        drawStatus();
        const reason = (window.AI && typeof window.AI.apiBlockReason === "function") ? window.AI.apiBlockReason(S()) : "接口脚本未加载";
        if (reason) { show(false, "已保存，但" + reason + "，AI 功能仍不能运行"); A().toast(reason); }
        else { show(true, "已保存，接口已就绪"); A().toast("已保存"); }
      };
      body.querySelector("#api-test").onclick = async () => {
        readForm(); a.mode = "api"; A().save();
        const reason = (window.AI && typeof window.AI.apiBlockReason === "function") ? window.AI.apiBlockReason(S()) : "接口脚本未加载";
        if (reason) { show(false, reason + "，先填好再测"); drawStatus(); return; }
        show(true, "测试中…");
        try { const t = await window.AI.testConnection(); show(true, "通了，回复：" + t); }
        catch (e) { show(false, "没通：" + e.message); }
      };
      // 拉取模型列表
      const modelInput = body.querySelector('[name="model"]');
      const modelList = body.querySelector("#model-list");
      body.querySelector("#api-pull").onclick = async () => {
        readForm();
        if (!a.endpoint) { modelList.style.display = "block"; modelList.innerHTML = '<div class="ml-tip" style="color:#e05555">先填接口地址再拉取</div>'; return; }
        if (!a.key) { modelList.style.display = "block"; modelList.innerHTML = '<div class="ml-tip" style="color:#e05555">先填钥匙 / API Key 再拉取，不填密钥接口不会返回模型</div>'; A().toast("先填密钥才能拉取模型"); return; }
        modelList.style.display = "block"; modelList.innerHTML = '<div class="ml-tip">拉取中…（最多等 20 秒）</div>';
        try {
          const list = await window.AI.listModels();
          if (!list.length) { modelList.innerHTML = '<div class="ml-tip">返回为空，请手动填写</div>'; return; }
          modelList.innerHTML = '<div class="ml-tip">共 ' + list.length + ' 个，点选填入：</div>' + list.map(m => '<button type="button" class="ml-item" data-m="' + esc(m) + '">' + esc(m) + "</button>").join("");
          modelList.querySelectorAll(".ml-item").forEach(b => b.onclick = () => { modelInput.value = b.dataset.m; modelList.style.display = "none"; A().toast("已选：" + b.dataset.m); });
        } catch (e) {
          const aborted = e && (e.name === "AbortError" || /aborted/i.test(String(e.message || "")));
          const tip = aborted ? "拉取超时：接口 20 秒内没有响应（地址不可达或被跨域拦截）" : esc(e.message || String(e));
          modelList.innerHTML = '<div class="ml-tip" style="color:#e05555">' + tip + "（仍可手动填写）</div>";
          A().toast(aborted ? "拉取超时" : "拉取失败");
        }
      };
    }
  };

  /* ============ 备份 ============ */
  VIEWS.backup = {
    title: "备份",
    render(body) {
      const draw = () => {
        const s = S();
        const bytes = new Blob([JSON.stringify(s)]).size;
        body.innerHTML =
          '<div class="card"><div class="row"><svg class="ico" style="color:var(--accent)"><use href="#i-cat"/></svg><div class="grow">现在存了多少</div></div>' +
          '<div class="li-sub" style="margin-top:8px;line-height:1.9">' +
          "消息 " + s.messages.length + " 条 · 记忆 " + s.memories.length + " 条 · 世界书 " + s.worldbook.length + " 条<br>" +
          "朋友圈 " + s.moments.length + " 条 · 备忘 " + s.notes.length + " 条 · 通话 " + s.calls.length + " 次<br>" +
          "图片 " + s.photos.length + " 张 · 约占 " + (bytes / 1024).toFixed(1) + " KB</div></div>" +
          '<button class="btn" id="bk-export" style="width:100%;margin-bottom:10px">导出备份（JSON）</button>' +
          '<button class="btn ghost" id="bk-import" style="width:100%;margin-bottom:10px">导入备份</button>' +
          '<button class="btn danger" id="bk-clear" style="width:100%">清空全部</button>' +
          '<input type="file" id="bk-file" accept=".json,application/json" style="display:none"/>' +
          '<p style="color:var(--text-soft);font-size:12px;margin-top:14px">清空只清除这台手机里保存的东西，不会动到别处。</p>';
        body.querySelector("#bk-export").onclick = () => exportBackup();
        const fi = body.querySelector("#bk-file");
        body.querySelector("#bk-import").onclick = () => fi.click();
        fi.onchange = () => { const f = fi.files[0]; if (!f) return; const r = new FileReader(); r.onload = async () => {
          try {
            const obj = JSON.parse(r.result);
            const res = await importBackup(obj);
            A().renderDesktop();
            A().toast(res && res.media ? ("已恢复（含 " + res.media + " 项图片）") : "已恢复");
            draw();
          } catch (e) { A().toast("导入失败：" + e.message); }
        }; r.readAsText(f); };
        body.querySelector("#bk-clear").onclick = () => A().confirmDialog("确定清空全部数据？此操作只影响本机，且无法撤销。", () => { A().resetState(); A().renderDesktop(); A().toast("已清空"); draw(); });
      };
      draw();
    }
  };

  /* ============ 备份导出 / 导入（含全局图片：头像/壁纸/表情包/桌面贴图） ============ */
  // 收集 state 里所有指向 IndexedDB 的图片 key：头像、用户头像、壁纸、表情包、
  // 桌面贴图/吧唧、照片、联系人头像与聊天图片/表情。导出时一并转成 dataURL，
  // 导入时再写回 IndexedDB，换手机/清缓存后不会只剩一堆空 key。
  async function exportBackup() {
    const A = window.App, s = A.state;
    A.toast("正在打包备份…");
    // 收集图片 key（含聊天里的图片/表情包）
    const keys = [];
    const seen = Object.create(null);
    const push = k => { if (typeof k === "string" && k && k !== "none" && !seen[k]) { seen[k] = 1; keys.push(k); } };
    push(s.avatarKey);
    if (s.userProfile) push(s.userProfile.avatarKey);
    if (s.desktop && s.desktop.wallpaper) push(s.desktop.wallpaper.key);
    (s.stickers || []).forEach(x => x && push(x.key));
    (s.widgets || []).forEach(w => w && push(w.imgKey));
    (s.photos || []).forEach(p => p && push(p.key));
    (s.contacts || []).forEach(c => {
      if (!c) return;
      push(c.avatarKey); push(c.bgKey);
      (c.messages || []).forEach(m => { if (m && (m.kind === "image" || m.kind === "sticker")) push(m.key); });
    });
    const media = {};
    let skipped = 0;
    for (const k of keys) {
      try {
        const blob = await A.mediaGet(k);
        if (blob) media[k] = await A.blobToDataURL(blob);
        else skipped++;
      } catch (e) { skipped++; }
    }
    const out = JSON.parse(JSON.stringify(s));
    out.exportedAt = Date.now();
    out.media = media;
    downloadJSON(out, "xiaoshouji-backup-" + new Date().toISOString().slice(0, 10) + ".json");
    A.toast("已导出 " + Object.keys(media).length + " 项图片" + (skipped ? "（" + skipped + " 项缺失）" : ""));
  }

  async function importBackup(obj) {
    const A = window.App;
    if (!obj || typeof obj !== "object") throw new Error("备份文件格式不对");
    const clone = JSON.parse(JSON.stringify(obj));
    const media = (clone.media && typeof clone.media === "object") ? clone.media : null;
    delete clone.media;
    delete clone.exportedAt;
    let restored = 0;
    if (media) {
      for (const k of Object.keys(media)) {
        const durl = media[k];
        if (typeof durl !== "string" || durl.indexOf("data:") !== 0) continue;
        try { await A.mediaPut(k, A.dataURLToBlob(durl)); restored++; }
        catch (e) { /* 单张写回失败不阻塞整体恢复 */ }
      }
    }
    A.replaceState(clone);
    return { media: restored };
  }

  /* ============ 桌面组件管理 ============ */
  VIEWS.widgets = {
    title: "桌面组件",
    render(body) {
      if (window.Widgets) window.Widgets.renderManager(body);
      else body.innerHTML = '<div class="empty">组件系统未加载</div>';
    }
  };

  /* ============ 设置 ============ */
  VIEWS.settings = {
    title: "设置",
    render(body) {
      const s = S();
      body.innerHTML =
        '<div class="settings-group"><p class="sg-title">伴侣</p>' +
        row("i-persona", "关于我", aboutMeSummary(s), "aboutme") +
        row("i-persona", "人设卡", "他的角色人设 / 关于你", "persona") +
        row("i-worldbook", "世界书", "整本设定 / 学习进度", "worldbook") + "</div>" +
        '<div class="settings-group"><p class="sg-title">桌面</p>' +
        row("i-album", "桌面组件", "贴图 / 显隐 / 吧唧 / 缩放", "widgets") +
        row("i-edit", "底部那行小字", s.desktop.tagline, "tagline") +
        row("i-settings", "配色主题", themeSummary(s), "theme") + "</div>" +
        '<div class="settings-group"><p class="sg-title">记忆</p>' +
        row("i-memory", "最近上下文带几条", s.memoryCfg.contextCount + " 条", "ctx") +
        row("i-memory", "把旧长聊压缩成摘要", s.memoryCfg.compress ? "已开启" : "已关闭", "compress") +
        row("i-memory", "记忆条数上限", s.memoryCfg.maxMemories + " 条", "maxmem") + "</div>" +
        '<div class="settings-group"><p class="sg-title">数据</p>' +
        row("i-api", "接口设置", window.AI && window.AI.apiReady ? (window.AI.apiReady(s) ? "已就绪，AI 可用" : "未就绪：" + window.AI.apiBlockReason(s)) : "未设置", "api") +
        row("i-backup", "备份与清空", "导出 / 导入 / 清空", "backup") + "</div>" +
        '<div class="settings-group"><p class="sg-title">账号</p>' +
        row("i-lock", "退出登录", "退出后需要重新登录才能使用", "signout") + "</div>";
      body.querySelectorAll(".settings-row").forEach(r => r.onclick = () => handle(r.dataset.go));

      function handle(go) {
        if (go === "signout") {
          const A2 = window.App;
          if (A2 && A2.confirmDialog) {
            A2.confirmDialog("确定要退出当前账号吗？本地数据不会丢失。", function () {
              if (window.MiaoAuth) window.MiaoAuth.signOut();
            });
          } else if (window.MiaoAuth) {
            window.MiaoAuth.signOut();
          }
          return;
        }
        if (go === "aboutme") { A().openApp("aboutme"); return; }
        if (go === "persona" || go === "api" || go === "backup" || go === "worldbook" || go === "widgets") { A().openApp(go); return; }
        if (go === "tagline") { A().openSheet("底部小字", fld("t", "桌面底部那行小字", s.desktop.tagline), get => { s.desktop.tagline = get("t"); A().save(); document.getElementById("lock-quote").textContent = s.desktop.tagline; A().renderDesktop(); A().toast("已保存"); }); return; }
        if (go === "theme") { A().openApp("theme"); return; }
        if (go === "ctx") { A().openSheet("最近上下文条数", numfld("n", "带最近几条聊天（1-30）", s.memoryCfg.contextCount), get => { s.memoryCfg.contextCount = clamp(get("n"), 1, 30); A().save(); A().toast("已保存"); VIEWS.settings.render(body); }); return; }
        if (go === "maxmem") { A().openSheet("记忆条数上限", numfld("n", "最多保留多少条（10-1000）", s.memoryCfg.maxMemories), get => { s.memoryCfg.maxMemories = clamp(get("n"), 10, 1000); A().save(); A().toast("已保存"); VIEWS.settings.render(body); }); return; }
        if (go === "compress") { s.memoryCfg.compress = !s.memoryCfg.compress; A().save(); VIEWS.settings.render(body); }
      }
    }
  };

  /* ============ 主题内页（系列 / 子配色 / 壁纸） ============ */
  // 设置行副标题：系列名 + 子配色名 + 壁纸状态
  function themeSummary(s) {
    const A = window.App;
    const t = A.THEMES[A.currentTheme()];
    const v = (t.variants.filter(x => x.key === (s.desktop.themeVariant || "default"))[0] || t.variants[0]).name;
    const w = s.desktop.wallpaper || { key: "none" };
    let wall = "无壁纸";
    if (w.key !== "none") {
      const b = BUILTIN_WALLS.filter(x => x.key === w.key)[0];
      wall = b ? b.name : "相册图";
    }
    return t.name + " · " + v + " · " + wall;
  }

  // 预览块用自己的固定颜色，不受当前主题影响，保证选之前就能看准效果
  const THEME_ICONS = { glass: "i-widget", morandi: "i-note", macaron: "i-heart", ins: "i-star" };
  // 内置渐变壁纸：直接用 CSS 渐变作为背景图，避开 canvas 体积与跨域问题
  const BUILTIN_WALLS = [
    { key: "w_aurora", name: "琉璃", css: "radial-gradient(120% 90% at 20% 0%, #cddcff 0%, rgba(205,220,255,0) 55%), radial-gradient(120% 90% at 85% 10%, #ffd9ee 0%, rgba(255,217,238,0) 52%), linear-gradient(180deg,#eef2ff,#dff3f0)" },
    { key: "w_sunset", name: "晚霞", css: "linear-gradient(165deg,#ffd6c9 0%,#ffb3c8 45%,#b7a6ff 100%)" },
    { key: "w_forest", name: "森林", css: "linear-gradient(170deg,#d8efdc 0%,#a8d5b8 50%,#6fa98c 100%)" },
    { key: "w_night", name: "深夜", css: "linear-gradient(180deg,#2b3350 0%,#1b2136 60%,#131829 100%)" },
    { key: "w_cream", name: "奶油", css: "linear-gradient(170deg,#fff6e8 0%,#ffe9d6 55%,#f7dcc6 100%)" },
    { key: "w_ocean", name: "海洋", css: "linear-gradient(170deg,#d9f0ff 0%,#a9d8f6 50%,#7fb6e8 100%)" }
  ];

  VIEWS.theme = {
    title: "主题与壁纸",
    render(body) {
      const A = window.App, s = S();
      const curTheme = A.currentTheme();
      const curVariant = s.desktop.themeVariant || "default";
      const wall = s.desktop.wallpaper || { key: "none" };

      // —— 系列卡：带迷你桌面预览，能看出 Dock 与图标质感差异 ——
      const series = Object.keys(A.THEMES).map(k => {
        const t = A.THEMES[k], ic = THEME_ICONS[k] || "i-star";
        return '<button class="tp-series-card' + (k === curTheme ? " on" : "") + '" type="button" data-series="' + k + '">'
          + '<span class="tp-mini tp-mini-' + k + '">'
          + '<span class="tm-row">'
          + '<span class="tm-tile"><svg class="ico"><use href="#' + ic + '"/></svg></span>'
          + '<span class="tm-tile"><svg class="ico"><use href="#i-chat"/></svg></span>'
          + '<span class="tm-tile"><svg class="ico"><use href="#i-album"/></svg></span>'
          + '</span>'
          + '<span class="tm-dock"><svg class="ico"><use href="#i-chat"/></svg><svg class="ico"><use href="#i-moments"/></svg><svg class="ico"><use href="#i-settings"/></svg></span>'
          + '</span>'
          + '<span class="tp-info"><span class="tp-name">' + A.esc(t.name) + '</span>'
          + '<span class="tp-desc">' + A.esc(t.sub) + (k === "glass" ? " · 图标线条会跟随壁纸变色" : " · 图标颜色不随壁纸变化") + '</span></span>'
          + '<span class="tp-check"><svg class="ico"><use href="#i-check"/></svg></span>'
          + '</button>';
      }).join("");

      // —— 当前系列的子配色 ——
      const variants = A.THEMES[curTheme].variants.map(v => '<button class="tp-swatch' + (v.key === curVariant ? " on" : "") + '" type="button" data-variant="' + v.key + '">'
        + '<span class="tp-dot" style="background:linear-gradient(150deg,' + v.dot[0] + ' 0 55%,' + v.dot[1] + ' 55% 100%)"></span>'
        + '<span class="tp-sn">' + A.esc(v.name) + '</span>'
        + '<span class="tp-sc"><svg class="ico"><use href="#i-check"/></svg></span>'
        + '</button>').join("");

      // —— 壁纸：不用 / 内置渐变 / 相册选图 ——
      const noneCard = '<button class="tp-wall tp-none' + (wall.key === "none" ? " on" : "") + '" type="button" data-wall="none">'
        + '<svg class="ico"><use href="#i-back"/></svg><span>不用壁纸</span></button>';
      const builtins = BUILTIN_WALLS.map(w => '<button class="tp-wall' + (wall.key === w.key ? " on" : "") + '" type="button" data-wall="' + w.key + '">'
        + '<span class="tw-fill" style="background:' + w.css + '"></span>'
        + '<span class="tw-tag">' + A.esc(w.name) + '</span></button>').join("");
      const custom = (s.photos || []).slice(-8).reverse().map(p => '<button class="tp-wall' + (wall.key === p.key ? " on" : "") + '" type="button" data-wall="' + A.esc(p.key) + '" data-custom="1">'
        + '<img src="" alt="" data-photo-key="' + A.esc(p.key) + '"/>'
        + '<span class="tw-tag">相册</span></button>').join("");
      const addCard = '<button class="tp-wall tw-add" type="button" data-wall="add">'
        + '<svg class="ico"><use href="#i-plus"/></svg><span>从相册选</span></button>';

      const shade = typeof s.desktop.wallShade === "number" ? s.desktop.wallShade : 26;
      body.innerHTML =
        '<p class="tp-sec">主题系列</p><div class="tp-series">' + series + '</div>'
        + '<p class="tp-sec">' + A.esc(A.THEMES[curTheme].name) + ' · 子配色</p><div class="tp-swatches">' + variants + '</div>'
        + '<p class="tp-sec">壁纸</p><div class="tp-walls">' + noneCard + builtins + custom + addCard + '</div>'
        + '<div class="tp-range-row"><span>遮罩</span><input class="tp-range" type="range" min="0" max="70" step="2" value="' + shade + '"/><span class="tp-shade-val">' + shade + '%</span></div>'
        + cssCards()
        + '<p class="tp-tip">壁纸只影响背屏与卡片。只有雾化玻璃主题会让图标 SVG 线条跟随壁纸取色，莫兰迪、马卡龙与 Ins 极简保持各自固定线条颜色。</p>';

      // 相册缩略图从 IndexedDB 异步取，取不到就隐藏那张卡
      body.querySelectorAll("img[data-photo-key]").forEach(img => {
        A.mediaGet(img.dataset.photoKey).then(blob => {
          if (blob && img.isConnected) img.src = URL.createObjectURL(blob);
          else if (img.isConnected) img.closest(".tp-wall").classList.add("hidden");
        }).catch(() => { if (img.isConnected) img.closest(".tp-wall").classList.add("hidden"); });
      });

      body.querySelectorAll("[data-series]").forEach(btn => {
        btn.onclick = () => { A.setTheme(btn.dataset.series); A.toast("已切换到" + A.themeName(btn.dataset.series)); VIEWS.theme.render(body); };
      });
      body.querySelectorAll("[data-variant]").forEach(btn => {
        btn.onclick = () => { A.setVariant(btn.dataset.variant); body.querySelectorAll("[data-variant]").forEach(b => b.classList.toggle("on", b === btn)); };
      });
      body.querySelectorAll("[data-wall]").forEach(btn => {
        btn.onclick = () => {
          const key = btn.dataset.wall;
          if (key === "none") { A.setWallpaper({ key: "none", accent: "" }); A.toast("已恢复渐变底"); VIEWS.theme.render(body); return; }
          if (key === "add") { pickPhoto(); return; }
          const builtin = BUILTIN_WALLS.filter(w => w.key === key)[0];
          if (builtin) { useBuiltin(builtin); return; }
          useCustom(key);
        };
      });
      const range = body.querySelector(".tp-range");
      if (range) range.oninput = () => {
        const p = A.setWallShade(range.value);
        const lab = body.querySelector(".tp-shade-val");
        if (lab) lab.textContent = p + "%";
      };

      // 自定义 CSS：主题 CSS 全局生效；气泡 CSS 自动同时挂到双方气泡
      function cssCards() {
        const st = A.customCssStatus("theme"), sb = A.customCssStatus("bubble");
        return '<p class="tp-sec">自定义 CSS</p><div class="tp-css">' + cssCard("theme", "主题 CSS", st,
            "直接写 CSS 规则，整机的背景、卡片、字体都能改。")
          + cssCard("bubble", "气泡 CSS", sb,
            "只改聊天气泡。用 <code>.msg</code> 写一条就能同时作用于双方气泡（气泡本身没有 <code>.bubble</code> 节点）。")
          + '</div>';
      }
      function cssCard(which, title, st, hint) {
        const state = st.len
          ? '<span class="tc-state on">已导入 ' + st.lines + ' 行 / ' + st.len + ' 字</span>'
          : '<span class="tc-state">未导入</span>';
        return '<div class="tp-css-card" data-css="' + which + '">'
          + '<div class="tc-head"><span class="tc-title">' + title + '</span>' + state + '</div>'
          + '<p class="tc-hint">' + hint + '</p>'
          + '<div class="tc-btns">'
          + '<button class="btn sm" type="button" data-css-act="paste">' + (st.len ? "编辑内容" : "粘贴 CSS") + '</button>'
          + '<button class="btn sm ghost" type="button" data-css-act="file">选 .css 文件</button>'
          + (st.len ? '<button class="btn sm ghost" type="button" data-css-act="clear">清除</button>' : '')
          + '</div></div>';
      }

      // 粘贴 / 编辑：复用底部弹层，textarea 里直接改；下面带一个实时预览，不用退出就能看出效果
      function openCssSheet(which, title) {
        const cur = A.customCssOf(which);
        const mask = A.openSheet(title, '<div class="field"><label>CSS 内容（留空并保存等于清除）</label>'
          + '<textarea name="css" class="tp-css-area" data-css="' + which + '" spellcheck="false" placeholder=".msg { border-radius: 22px; }">' + A.esc(cur) + '</textarea></div>'
          + (which === "bubble" ? '<p class="tp-tip">选择器请用 <code>.msg</code>（气泡本体），写一条就同时作用于双方，例如：<code>.msg { border-radius: 22px; background: #13ab5a; }</code>；内置样式带 <code>!important</code> 时，你的规则也要加 <code>!important</code> 才能盖住。</p>' + previewHTML()
            : '<p class="tp-tip">这里写的是全局 CSS，背景、卡片、字体都能改。</p>'),
          get => {
            const r = A.setCustomCss(which, get("css"));
            A.toast(r.msg);
            if (r.ok) VIEWS.theme.render(body);
            return r.ok;
          }, { wide: true, saveText: "应用", onClose: which === "bubble" ? () => { const l = document.getElementById("custom-bubble-preview"); if (l) l.remove(); } : null });
        if (which !== "bubble") return;
        const area = mask.querySelector('textarea[name="css"]');
        // 预览用临时 style 直接跟着输入走，不写进 state，关闭弹层时由 onClose 负清理
        const live = document.createElement("style");
        live.id = "custom-bubble-preview";
        document.head.appendChild(live);
        const sync = () => { live.textContent = A.previewBubbleCss(area.value); };
        area.oninput = sync;
        sync();
      }

      // 预览气泡：一个 me 一个 ta，正好验“两方都变”
      function previewHTML() {
        return '<p class="tp-sec">实时预览</p><div class="tp-preview">'
          + '<div class="msg ta">这是对方气泡</div><div class="msg me">这是我这边气泡</div></div>';
      }

      // 选文件：读文本后直接应用，不需要再确认一次
      function pickCssFile(which, title) {
        const inp = document.createElement("input");
        inp.type = "file"; inp.accept = ".css,text/css,text/plain";
        inp.onchange = () => {
          const f = inp.files && inp.files[0];
          if (!f) return;
          if (f.size > 200000) { A.toast("这个文件太大了，选一个 200KB 以内的 CSS"); return; }
          const r = new FileReader();
          r.onload = () => {
            const res = A.setCustomCss(which, String(r.result || ""));
            A.toast(res.msg);
            if (res.ok) VIEWS.theme.render(body);
          };
          r.onerror = () => A.toast("这个文件读失败了，换一份试试");
          r.readAsText(f);
        };
        inp.click();
      }

      body.querySelectorAll(".tp-css-card").forEach(card => {
        const which = card.dataset.css;
        const title = which === "bubble" ? "气泡 CSS" : "主题 CSS";
        card.querySelectorAll("[data-css-act]").forEach(btn => {
          const act = btn.dataset.cssAct;
          btn.onclick = () => {
            if (act === "paste") openCssSheet(which, title);
            else if (act === "file") pickCssFile(which, title);
            else if (act === "clear") {
              A.confirmDialog("清除" + title + "？清除后回到当前主题自带样式。", () => {
                A.setCustomCss(which, "");
                A.toast("已清除" + title);
                VIEWS.theme.render(body);
              });
            }
          };
        });
      });

      // 内置渐变：存进 state 后交给 applyWallpaper 统一应用（它会读 css 字段）
      function useBuiltin(w) {
        A.setWallpaper({ key: w.key, accent: "", css: w.css });
        A.toast("壁纸已切换");
        VIEWS.theme.render(body);
      }

      // 相册图：从 IndexedDB 读出 dataURL，取主色后应用
      function useCustom(key) {
        A.toast("读取中…");
        A.mediaGet(key).then(blob => {
          if (!blob) { A.toast("这张图读不到了，换一张试试"); return; }
          const r = new FileReader();
          r.onload = () => {
            const url = r.result;
            A.pickAccentFromImage(url, acc => {
              A.setWallpaper({ key: key, dataURL: url, accent: acc });
              A.toast("壁纸已应用");
              VIEWS.theme.render(body);
            });
          };
          r.onerror = () => A.toast("这张图读失败了");
          r.readAsDataURL(blob);
        }).catch(() => A.toast("这张图读不到了"));
      }

      // 从相册选新图：复用相册那条 readImage + mediaPut 链路
      // 注意：VIEWS.theme.render 内部有 const A = window.App（对象），会遮蔽文件顶部的 A = () => window.App，
      // 所以本作用域内必须写 A.xxx；写成 A() 会报“A is not a function”，用户只看到“处理中…”然后什么都没发生
      function pickPhoto() {
        // 入口先自检：依赖的方法缺一个就直接提示，不再默默卡在“处理中…”
        if (["uid", "mediaPut", "dataURLToBlob", "pickAccentFromImage", "setWallpaper"].some(k => typeof A[k] !== "function")) {
          A.toast("壁纸模块没加载完，退出重进再试");
          return;
        }
        const inp = document.createElement("input");
        inp.type = "file"; inp.accept = "image/*";
        inp.onchange = () => {
          const f = inp.files && inp.files[0]; if (!f) return;
          A.toast("处理中…");
          readImage(f, async dataURL => {
            const key = "wall_" + A.uid();
            try {
              // 先取主色再入库：取色失败不能影响壁纸本身
              A.pickAccentFromImage(dataURL, async acc => {
                try {
                  await A.mediaPut(key, A.dataURLToBlob(dataURL));
                } catch (err) {
                  // 存库失败不能卡住：本次会话先用 dataURL 上壁纸，并告知重启后可能不保留
                  A.setWallpaper({ key: "none", dataURL: dataURL, accent: acc });
                  A.toast("存图失败，本次仅临时显示（手机存储可能满了）");
                  VIEWS.theme.render(body);
                  return;
                }
                A.setWallpaper({ key: key, dataURL: dataURL, accent: acc });
                A.toast("壁纸已应用");
                VIEWS.theme.render(body);
              });
            } catch (err) {
              A.toast("这张图处理失败了，换一张试试");
            }
          }, () => A.toast("这张图读失败了，换一张试试"));
        };
        inp.click();
      }
    }
  };

  /* ============ 配色主题面板（设置页旧入口，保留为一键快选） ============ */
  function openThemePicker(hostBody) {
    const A = window.App, s = S();
    const cur = A.currentTheme();
    const keys = Object.keys(A.THEMES);
    const cards = keys.map(k => {
      const t = A.THEMES[k];
      return '<button class="theme-card' + (k === cur ? " on" : "") + '" type="button" data-theme-key="' + k + '">'
        + '<span class="tc-prev ' + k + '"><span class="tc-chip"><svg class="ico"><use href="#' + (THEME_ICONS[k] || "i-star") + '"/></svg></span></span>'
        + '<span class="tc-name">' + A.esc(t.name) + '</span>'
        + '<span class="tc-sub">' + A.esc(t.sub) + '</span>'
        + '<span class="tc-on"><svg class="ico"><use href="#i-check"/></svg></span>'
        + '</button>';
    }).join("");
    const mask = document.createElement("div");
    mask.className = "sheet-mask";
    mask.innerHTML = '<div class="sheet"><h3>配色主题</h3>'
      + '<div class="theme-grid">' + cards + '</div>'
      + '<p class="theme-note">主题会统一切换背景、卡片雾度与图标线条质感。以后新增的图标系列会自动跟着当前主题走。</p>'
      + '<div class="sheet-actions"><button class="btn" data-act="close" type="button">完成</button></div></div>';
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="close"]').onclick = close;
    mask.querySelectorAll(".theme-card").forEach(card => {
      card.onclick = () => {
        const key = card.dataset.themeKey;
        A.setTheme(key);
        mask.querySelectorAll(".theme-card").forEach(c => c.classList.toggle("on", c === card));
        A.toast("已切换到" + A.themeName(key));
        // 背面的设置列表同步成新的主题名（面板还盖在上面，只重画那一屏）
        if (hostBody && hostBody.isConnected) VIEWS.settings.render(hostBody);
      };
    });
  }

  /* ============ 小工具 ============ */
  function fld(name, label, val) { return '<div class="field"><label>' + esc(label) + '</label><input name="' + name + '" value="' + esc(val) + '"/></div>'; }
  function numfld(name, label, val) { return '<div class="field"><label>' + esc(label) + '</label><input type="number" name="' + name + '" value="' + esc(val) + '"/></div>'; }
  function row(icon, title, sub, go) { return '<div class="settings-row" data-go="' + go + '"><span class="sr-ico"><svg class="ico"><use href="#' + icon + '"/></svg></span><span class="sr-main"><div class="sr-title">' + esc(title) + '</div><div class="sr-sub">' + esc(sub) + '</div></span><svg class="ico chev"><use href="#i-back" style="transform:rotate(180deg)"/></svg></div>'; }
  function clamp(v, lo, hi) { v = parseInt(v, 10); if (isNaN(v)) return lo; return Math.max(lo, Math.min(hi, v)); }
  function addFab(body, onClick) {
    const fab = document.createElement("button");
    fab.className = "icon-btn"; fab.style.cssText = "position:fixed;right:20px;bottom:calc(env(safe-area-inset-bottom) + 24px);width:52px;height:52px;border-radius:50%;z-index:15;box-shadow:var(--shadow)";
    fab.innerHTML = '<svg class="ico" style="width:24px;height:24px"><use href="#i-plus"/></svg>';
    fab.onclick = onClick; body.appendChild(fab);
  }
  function imgRatio(url) {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => { res(img.naturalHeight && img.naturalWidth ? img.naturalWidth / img.naturalHeight : 0.75); };
      img.onerror = () => res(0.75);
      img.src = url;
    });
  }
  function readImage(file, cb, onErr) {
    const r = new FileReader();
    r.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const max = 1000; let { width: w, height: h } = img;
          if (w > max || h > max) { const k = max / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
          const c = document.createElement("canvas"); c.width = w; c.height = h;
          c.getContext("2d").drawImage(img, 0, 0, w, h);
          cb(c.toDataURL("image/jpeg", 0.82));
        } catch (e) { cb(r.result); }
      };
      img.onerror = () => { if (onErr) onErr(); else cb(r.result); };
      img.src = r.result;
    };
    r.onerror = () => { if (onErr) onErr(); };
    r.readAsDataURL(file);
  }
  function downloadJSON(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // 从 .docx（zip）中提取纯文本：以中央目录为准（兼容 data descriptor / Zip64），失败时回退可读文本抽取
  async function extractDocxText(file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    const td = new TextDecoder("utf-8");
    if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error("这个文件不是有效的 .docx（不是 zip 容器），请另存为 .docx 或 .txt 后重试");
    if (typeof DecompressionStream === "undefined") throw new Error("当前浏览器内核不支持解析 docx，请改用 .txt 或 .json");

    // 解压一段 deflate-raw 数据
    async function inflate(comp) {
      const stream = new Blob([comp]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).text();
    }
    // 反转义 xml 实体（&amp; 最后处理，避免二次解码）
    function unesc(s) {
      return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
    }
    // 从 document.xml 提取纯文本：只取 <w:t> 正文，段落/换行/制表符转成空白
    function xmlToText(xml) {
      const NL = String.fromCharCode(10);
      const t = xml
        .replace(/<w:tab[\s\/][^>]*>/g, " ")
        .replace(/<w:br[\s\/][^>]*>|<w:cr[\s\/][^>]*>/g, NL)
        .replace(/<\/w:p>/g, NL)
        .replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g, (m, s) => "\u0001" + unesc(s))
        .replace(/<[^>]+>/g, "")
        .replace(/\u0001/g, "");
      return t.replace(/[ \t]+/g, " ").replace(/\n{2,}/g, NL).trim();
    }
    const u32 = o => buf[o] | (buf[o + 1] << 8) | (buf[o + 2] << 16) | (buf[o + 3] << 24);
    const u16 = o => buf[o] | (buf[o + 1] << 8);
    // 本地文件头的数据区起点（长度以中央目录为准，忽略本地头里的 0）
    function localDataStart(lho) { return lho + 30 + u16(lho + 26) + u16(lho + 28); }
    // 扫描 Zip64 扩展字段，取 8 字节真实大小/偏移
    function zip64Extra(p, extraLen, need) {
      const end = p + 46 + extraLen;
      for (let q = p + 46; q + 4 <= end; ) {
        const id = u16(q), sz = u16(q + 2);
        if (id === 0x0001) {
          let r = q + 4, out = null;
          if (need === "size") { if (r + 8 <= end) out = u32(r) | (u32(r + 4) << 24) >>> 0; }
          else if (need === "offset") { r += 16; if (r + 8 <= end) out = u32(r) | (u32(r + 4) << 24) >>> 0; }
          if (out != null && out > 0 && out < buf.length) return out;
          return null;
        }
        if (sz === 0) break;
        q += 4 + sz;
      }
      return null;
    }
    // 定位 EOCD（普通或 Zip64 定位器）
    function findEOCD() {
      const lo = Math.max(0, buf.length - 66000);
      for (let k = buf.length - 22; k >= lo; k--) {
        if (u32(k) === 0x06054b50) return k;
        if (k + 20 <= buf.length && u32(k) === 0x07064b50) {
          const eocd64 = k + 20 + u32(k + 16);
          if (eocd64 + 56 <= buf.length && u32(eocd64) === 0x06064b50) return eocd64;
        }
      }
      return -1;
    }

    // 1) 中央目录：compSize / 偏移都以这里为准，因此不受 data descriptor（本地头长度为 0）影响
    const eocd = findEOCD();
    if (eocd >= 0) {
      const is64 = u32(eocd) === 0x06064b50;
      let cdCount, p;
      if (is64) { cdCount = u32(eocd + 32); p = u32(eocd + 48); }
      else { cdCount = u16(eocd + 10); p = u32(eocd + 16); }
      for (let n = 0; n < cdCount && p + 46 <= buf.length; n++) {
        if (u32(p) !== 0x02014b50) break;
        const method = u16(p + 10);
        let compSize = u32(p + 20);
        const nameLen = u16(p + 28), extraLen = u16(p + 30), commentLen = u16(p + 32);
        let lho = u32(p + 42);
        const name = td.decode(buf.subarray(p + 46, p + 46 + nameLen));
        if (compSize === 0xffffffff || compSize === 0) compSize = zip64Extra(p, extraLen, "size") || compSize;
        if (lho === 0xffffffff) lho = zip64Extra(p, extraLen, "offset") || lho;
        const next = p + 46 + nameLen + extraLen + commentLen;
        if (/^word\/document\d*\.xml$/i.test(name) && u32(lho) === 0x04034b50) {
          try {
            const dataStart = localDataStart(lho);
            const comp = buf.subarray(dataStart, dataStart + compSize);
            const txt = xmlToText(method === 0 ? td.decode(comp) : await inflate(comp));
            if (txt) return txt;
          } catch (e) { /* 交给后面的兜底 */ }
        }
        if (next <= p) break;
        p = next;
      }
    }

    // 2) 兜底：逐个解压 word/ 下的 xml（含 WPS 的 word/document2.xml 等），取正文最长的一份
    const texts = [];
    for (let i = 0; i < buf.length - 4; i++) {
      if (u32(i) !== 0x04034b50) continue;
      const method = u16(i + 8);
      let compSize = u32(i + 18);
      const nameLen = u16(i + 26), extraLen = u16(i + 28);
      const name = td.decode(buf.subarray(i + 30, i + 30 + nameLen));
      const dataStart = i + 30 + nameLen + extraLen;
      if (!/^word\/[^/]+\.xml$/i.test(name)) { i = Math.max(i + 3, dataStart + compSize - 1); continue; }
      // 本地头长度可能为 0（data descriptor）：用下一个本地头或中央目录位置推出真实数据长度
      if (!compSize) {
        let next = buf.length;
        for (let k = dataStart; k < buf.length - 4; k++) { if (u32(k) === 0x04034b50 || u32(k) === 0x02014b50) { next = k; break; } }
        compSize = Math.max(0, next - dataStart);
      }
      if (!compSize) continue;
      try {
        const comp = buf.subarray(dataStart, dataStart + compSize);
        const t = xmlToText(method === 0 ? td.decode(comp) : await inflate(comp));
        if (t) texts.push({ name, len: t.length, text: t });
      } catch (e) { /* 这个成员解不开，继续下一个 */ }
    }
    texts.sort((a, b) => (/document/i.test(b.name) ? 1 : 0) - (/document/i.test(a.name) ? 1 : 0) || b.len - a.len);
    if (texts.length) return texts[0].text;

    // 3) 最后兜底：在原始字节里抽取可读文本（覆盖加密头、结构严重异常的文件）
    const raw = extractLegacyDocText(td0Decode(buf));
    if (raw && raw.length >= 10) return raw;
    throw new Error("未能读取到文档内容，请在 Word/WPS 里另存为 .docx 或 .txt 后重试");
  }
  // 统一读文本：txt/json 直接读，doc/docx 解压；旧版 .doc 二进制无法解析时给出明确提示
  async function readDocText(file) {
    const isDocx = /\.docx$/i.test(file.name) || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    if (isDocx) return extractDocxText(file);
    // 非 docx：先嗅探是否为 zip（docx 改了后缀）
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (head[0] === 0x50 && head[1] === 0x4b) return extractDocxText(file);
    // 旧版 .doc（OLE 复合文档，D0 CF 11 E0）：尝试从二进制中抽取可读文本
    if (/\.doc$/i.test(file.name) || (head[0] === 0xD0 && head[1] === 0xCF && head[2] === 0x11 && head[3] === 0xE0)) {
      const raw = td0Decode(await file.arrayBuffer());
      const cleaned = extractLegacyDocText(raw);
      if (cleaned) return cleaned;
      throw new Error("旧版 .doc 无法解析，请在 Word 里另存为 .docx 或 .txt");
    }
    return file.text();
  }
  function td0Decode(input) {
    // 逐字节按 latin1 读，保留原始字节用于后续筛选（大文件分段避免调用栈溢出）
    const u = input instanceof Uint8Array ? input : new Uint8Array(input);
    const CH = 8192, parts = [];
    for (let i = 0; i < u.length; i += CH) parts.push(String.fromCharCode.apply(null, u.subarray(i, Math.min(i + CH, u.length))));
    return parts.join("");
  }
  // 从旧版 .doc 二进制里抽取连续可读文本（中文/常见标点），过滤控制字符
  function extractLegacyDocText(raw) {
    // 匹配连续 8 个以上的可读字符：中文、ASCII 可打印、常见中文标点
    const re = /[\u0020-\u007e\u4e00-\u9fa5\u3000-\u303f\uff01-\uff5e\u2014\u2026\u201c\u201d\u2018\u2019]{8,}/g;
    const chunks = raw.match(re) || [];
    const text = chunks.join("\n").trim();
    return text.length >= 10 ? text : "";
  }

  window.AppViews = VIEWS;
  // 供 chat.js 复用的文档读取工具（.txt/.json/.docx/旧 .doc）
  window.AppIO = { readDocText, extractDocxText, readImage, downloadJSON };
})();
