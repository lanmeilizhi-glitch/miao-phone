/* ===== chat.js —— 微信风聊天：会话列表 + 人设（姓名/备注/角色设定/世界书绑定）+ 响应按钮 + “+”功能栏 =====
   · 会话列表：右上角“＋”创建人设；点条目进入聊天；有未响应的消息时列表显示红点
   · 聊天页：气泡 + 头像 + 时间分隔；输入框左边依次是“＋”功能栏与“响应”按钮
   · 响应按钮：发消息后角色不会自动回复，必须点“响应”才开始回复
   · 功能栏：发语音（模拟：点击后向下弹出语音内容，点气泡播放时长动画）
             表情包（玩家自导入，支持批量/任意格式文件，自动识别文件名并填入名字）
*/
(function () {
  "use strict";

  const A = () => window.App;
  const S = () => window.App.state;
  const esc = s => window.App.esc(s);

  /* ---------- 定时器登记：退出页面统一清理，防止泄漏 ---------- */
  const timers = { timeouts: new Set(), intervals: new Set() };
  function later(fn, ms) {
    const id = setTimeout(() => { timers.timeouts.delete(id); fn(); }, ms);
    timers.timeouts.add(id);
    return id;
  }
  function every(fn, ms) { const id = setInterval(fn, ms); timers.intervals.add(id); return id; }
  function stop(id) {
    if (id == null) return;
    if (timers.timeouts.has(id)) { clearTimeout(id); timers.timeouts.delete(id); }
    if (timers.intervals.has(id)) { clearInterval(id); timers.intervals.delete(id); }
  }
  // 语音播放状态（模拟播放：只走时长动画，不产生真实音频）
  const voicePlayer = { timer: null, el: null };
  // 双语补译的会话级开关：聊天页在屏上时为 true，退出后不再把译文写回已销毁的界面
  // 必须放在模块作用域：会话列表与 closeApp 都要把它置 false，写在 renderChatPage 里会报 alive is not defined
  let alive = false;
  function clearAll() {
    timers.timeouts.forEach(id => clearTimeout(id));
    timers.intervals.forEach(id => clearInterval(id));
    timers.timeouts.clear();
    timers.intervals.clear();
    if (voicePlayer.timer) { clearInterval(voicePlayer.timer); voicePlayer.timer = null; }
    voicePlayer.el = null;
    // 退出页面时结束未完成的模拟录音，避免遗留遮罩与 mouseup 监听
    if (typeof stopRec === "function") stopRec();
    document.querySelectorAll(".wx-voice-layer").forEach(el => el.remove());
    // 退出聊天页时停掉 TTS 播放并释放 ObjectURL，避免后台默默响着和内存泄漏
    if (window.TTS && typeof window.TTS.stop === "function") { try { window.TTS.stop(); } catch (e) { } }
  }

  /* ---------- 聊天头像形状：圆角方形（默认）/ 圆形 ----------
     状态是轻量字符串，直接存 localStorage 的 chat_avatar_shape，刷新后保持。
     圆形时给聊天根节点加 avatar-circle，由 style.css 强制双方头像 border-radius:50%；
     圆角方形时移除该类，恢复原有方圆样式。 */
  const AVATAR_SHAPE_KEY = "chat_avatar_shape";
  function avatarShape() {
    try {
      return localStorage.getItem(AVATAR_SHAPE_KEY) === "circle" ? "circle" : "rounded";
    } catch (e) { return "rounded"; }
  }
  function setAvatarShape(v) {
    const val = v === "circle" ? "circle" : "rounded";
    try { localStorage.setItem(AVATAR_SHAPE_KEY, val); } catch (e) { /* 隐私模式写不进时只在本次会话生效 */ }
    return val;
  }
  // 把当前形状同步到聊天根节点：#screen-chat 存在时挂它，否则退回聊天页 body
  function applyAvatarShape() {
    const round = avatarShape() === "circle";
    const root = document.getElementById("screen-chat") || document.querySelector(".wx-chat-body");
    if (root) root.classList.toggle("avatar-circle", round);
    return round;
  }

  /* ---------- 旧版单线聊天迁移：把 state.messages 变成第一个联系人 ---------- */
  function migrateLegacyChat() {
    const st = S();
    if (st.chatMigrated) return;
    st.chatMigrated = true;
    if (!Array.isArray(st.contacts)) st.contacts = [];
    const msgs = Array.isArray(st.messages) ? st.messages : [];
    if (!st.contacts.length) {
      const p = st.persona || {};
      st.contacts.push({
        id: A().uid(), name: p.name || "TA", remark: "", role: "",
        avatarKey: "", worldbookIds: [], cardIds: [],
        pending: false, lastTs: msgs.length ? (msgs[msgs.length - 1].ts || Date.now()) : Date.now(),
        messages: msgs.slice(-200)
      });
    }
    // 旧的全局消息交给联系人保管，避免两处重复保存
    st.messages = [];
    A().save();
  }

  /* ---------- 联系人工具 ---------- */
  function contacts() {
    if (!Array.isArray(S().contacts)) S().contacts = [];
    return S().contacts;
  }
  function lastMsg(c) { return (c.messages && c.messages.length) ? c.messages[c.messages.length - 1] : null; }
  // 红包 / 礼物 / 转账的展示与描述配置（气泡、会话列表预览、AI 上下文共用）
  const MONEY_META = {
    packet: { cls: "wm-packet", icon: "i-redpacket", tip: "恭喜发财", title: m => "微信红包  " + moneyText(m) },
    gift: { cls: "wm-gift", icon: "i-gift", tip: "一点心意", title: m => (m.gift || "礼物") + "  " + moneyText(m) },
    transfer: { cls: "wm-transfer", icon: "i-transfer", tip: "转给你", title: m => "转账 " + moneyText(m) }
  };
  function moneyText(m) { return (m && m.amount ? Number(m.amount).toFixed(2) : "0.00") + " 元"; }
  function callText(m) {
    if (m && m.missed) return (m.video ? "视频通话" : "语音通话") + " 未接听";
    const s = (m && m.secs) || 0;
    return (m && m.video ? "视频通话  " : "语音通话  ") + pad(Math.floor(s / 60)) + ":" + pad(s % 60);
  }
  // 把任意类型的消息转成一句可读文字（会话列表预览与 AI 上下文共用）
  function describeMsg(m) {
    if (!m) return "";
    if (m.kind === "voice") return "[语音 " + (m.secs || 1) + "″] " + (m.text || "");
    if (m.kind === "sticker") return "[表情包] " + (m.name || "");
    if (m.kind === "image") return "[图片]";
    if (m.kind === "location") return "[位置] " + (m.place || "") + (m.addr ? " " + m.addr : "");
    if (m.kind === "packet") return "[红包] " + moneyText(m) + (m.bless ? " " + m.bless : "");
    if (m.kind === "gift") return "[礼物] " + (m.gift || "礼物") + " " + moneyText(m);
    if (m.kind === "transfer") return "[转账] " + moneyText(m);
    if (m.kind === "fav") return "[收藏] " + (m.text || "");
    if (m.kind === "express") return "[物流卡片] " + (m.goods || "包裹") + "（" + (m.company || "快递") + "）";
    if (m.kind === "call") return "[" + callText(m) + "]";
    // 引用回复：会话列表预览里带上被引用的内容
    if (m.quote && m.quote.text) return "[引用] " + m.quote.text + " → " + (m.text || "");
    return m.text || "";
  }
  function previewText(m) {
    if (!m) return "还没有聊天记录";
    const d = describeMsg(m);
    // 列表预览与气泡保持一致：括号旁白与泄漏的时间不上屏
    if (m.role === "ta" && m.kind !== "image" && m.kind !== "sticker" && window.AI && window.AI.cleanForBubble) {
      return window.AI.cleanForBubble(d);
    }
    return d || "";
  }
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function agoText(ts) {
    if (!ts) return "";
    const d = new Date(ts), now = new Date();
    const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return hm;
    const y = new Date(now.getTime() - 86400000);
    if (d.toDateString() === y.toDateString()) return "昨天 " + hm;
    return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + hm;
  }
  function dividerText(ts) {
    const d = new Date(ts), now = new Date();
    const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());
    if (d.toDateString() === now.toDateString()) return hm;
    const y = new Date(now.getTime() - 86400000);
    if (d.toDateString() === y.toDateString()) return "昨天 " + hm;
    return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + hm;
  }
  // 头像 HTML：联系人自己的头像，没有则用名字首字（微信风灰底方块）
  const avatarCache = {};
  function contactAvatarHTML(c) {
    const name = A().contactName(c);
    if (c.avatarKey && avatarCache[c.avatarKey]) {
      return '<img src="' + avatarCache[c.avatarKey] + '" alt=""/>';
    }
    return '<span class="ca-txt">' + esc(String(name).slice(0, 1)) + "</span>";
  }
  async function loadContactAvatar(c) {
    if (!c || !c.avatarKey || avatarCache[c.avatarKey]) return;
    try {
      const blob = await A().mediaGet(c.avatarKey);
      if (blob) avatarCache[c.avatarKey] = await A().blobToDataURL(blob);
    } catch (e) { /* 头像读不到时用首字兜底 */ }
  }

  // 从文件名推出表情包名字：去后缀 / 去开头序号 / 去括号噪声
  function nameFromFile(file) {
    let base = String((file && file.name) || "").replace(/\.[^.]+$/, "");
    base = base.replace(/^\s*(?:[A-Za-z]{0,4}[-_ ])?\d{1,4}\s*[-_.]?\s*/, "");
    base = base.replace(/[（(][^（()）]*[)）]/g, "");
    base = base.replace(/_+/g, " ").replace(/\s+/g, " ").trim();
    if (!base) base = "表情";
    return base.slice(0, 16);
  }
  // 取文件后缀（优先文件名，其次 MIME），用于导入列表上展示格式
  function extOf(file) {
    const m = String((file && file.name) || "").match(/\.([A-Za-z0-9]{1,5})$/);
    if (m) return m[1].toLowerCase();
    const t = String((file && file.type) || "").split("/")[1];
    return (t || "img").toLowerCase();
  }
  /* ---------- 人设编辑（新建 / 编辑：姓名、备注、角色设定、世界书绑定） ---------- */
  function bookOptions() {
    const st = S();
    const wb = (st.worldbook || []).map(w => ({ id: w.id, title: w.title || "设定", book: !!w.book }));
    const cards = (st.personaCards || []).map(c => ({ id: c.id, title: c.title || "人设卡", book: false }));
    return { wb, cards };
  }
  function pickerHTML(kind, list, selected) {
    const sel = selected || [];
    if (!list.length) return '<div class="pk-empty">还没有' + (kind === "wb" ? "世界书" : "人设卡") + "，先去对应 App 里添加</div>";
    return '<div class="pk-list" data-kind="' + kind + '">' + list.map(b =>
      '<button type="button" class="pk-item' + (sel.indexOf(b.id) >= 0 ? " on" : "") + '" data-id="' + esc(b.id) + '">' +
      '<svg class="ico"><use href="#' + (b.book ? "i-worldbook" : "i-persona") + '"/></svg>' +
      '<span class="pk-title">' + esc(b.title) + '</span><i class="pk-mark"></i></button>'
    ).join("") + "</div>";
  }
  function bindPicker(root) {
    root.querySelectorAll(".pk-item").forEach(b => {
      b.onclick = () => { b.classList.toggle("on"); };
    });
  }
  function pickedIds(root, kind) {
    return Array.from(root.querySelectorAll('.pk-list[data-kind="' + kind + '"] .pk-item.on')).map(b => b.dataset.id);
  }

  // 人设表单的弹层容器：复用 sheet 样式，但自带保存逻辑
  function makeSheet(inner) {
    const mask = document.createElement("div");
    mask.className = "sheet-mask wide";
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.innerHTML = inner;
    mask.appendChild(sheet);
    return mask;
  }

  // 打开人设表单（新建：姓名 / 备注 / 角色设定 / 世界书绑定）
  function openPersonaForm(onSaved) {
    const opts = bookOptions();
    const mask = makeSheet(
      '<h3 id="pf-title">创建人设</h3>' +
      '<div class="sheet-fields">' +
      '<div class="field"><label>姓名（角色叫什么）</label><input name="name" maxlength="20" placeholder="例如：苏晚"/></div>' +
      '<div class="field"><label>备注（你自己看的名字，留空则用姓名）</label><input name="remark" maxlength="20" placeholder="例如：女朋友 · 高三同桌"/></div>' +
      '<div class="field"><label>角色设定（性格 / 说话方式 / 关系 / 口癖…）</label><textarea name="role" style="min-height:130px" placeholder="她嘴硬心软，喜欢用“哼”开头，从不主动说想你…"></textarea></div>' +
      '<div class="field"><label>头像（可选）</label><input type="file" name="avatar" accept="image/*"/></div>' +
      '<div class="field"><label>世界书绑定（选中的每次都带上）</label>' + pickerHTML("wb", opts.wb, []) + "</div>" +
      '<div class="field"><label>人设卡绑定（可选）</label>' + pickerHTML("card", opts.cards, []) + "</div>" +
      "</div>" +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button><button class="btn" data-act="save">保存</button></div>'
    );
    document.body.appendChild(mask);
    bindPicker(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelector('[data-act="save"]').onclick = async () => {
      const name = mask.querySelector('[name="name"]').value.trim();
      if (!name) { A().toast("先给角色起个姓名"); return; }
      const c = {
        id: A().uid(), name,
        remark: mask.querySelector('[name="remark"]').value.trim(),
        role: mask.querySelector('[name="role"]').value.trim(),
        avatarKey: "", worldbookIds: pickedIds(mask, "wb"), cardIds: pickedIds(mask, "card"),
        pending: false, lastTs: Date.now(), messages: []
      };
      const file = mask.querySelector('[name="avatar"]').files[0];
      if (file) {
        try {
          const dataURL = await readImageAsDataURL(file);
          const key = "cavatar_" + c.id;
          await A().mediaPut(key, A().dataURLToBlob(dataURL));
          c.avatarKey = key;
          avatarCache[key] = dataURL;
        } catch (e) { A().toast("头像读取失败，已先保存人设"); }
      }
      contacts().unshift(c);
      A().save();
      close();
      A().toast("已创建「" + A().contactName(c) + "」");
      onSaved && onSaved(c);
    };
  }
  // 聊天页右上角“···”菜单：TA 的形象 / 说话方式 / 人设书与世界书绑定 / 聊天外观与记录
  function openChatRecordMenu(c, body) {
    const total = (c.messages || []).length;
    const wbOn = (c.worldbookIds || []).length;
    const cardOn = (c.cardIds || []).length;
    // 绑定我的设定：全局生效，存 localStorage，所有 AI 请求都会带上
    const meIds = (window.AI && window.AI.boundUserCardIds) ? window.AI.boundUserCardIds() : [];
    const meCards = (S().userCards || []).filter(x => x && meIds.indexOf(x.id) >= 0);
    const meSub = meIds.length
      ? "已绑定 " + meIds.length + " 份：" + (meCards.map(x => x.title || "未命名").join("、") || "已选设定").slice(0, 24)
      : "选一份“关于你”的卡，让 TA 知道自己在跟谁说话";
    const talk = talkModeOf(c);
    const blang = bilingualLangOf(c);
    // 菜单行：图标 + 标题 + 当前状态 + 箭头，状态直接写在行里
    const row = (act, icon, title, sub, cls) =>
      '<button type="button" class="wx-menu-item' + (cls ? " " + cls : "") + '" data-act="' + act + '">' +
      '<span class="wmi-ico"><svg class="ico"><use href="#' + icon + '"/></svg></span>' +
      '<span class="wmi-main"><span class="wmi-title">' + esc(title) + "</span>" +
      (sub ? '<span class="wmi-sub">' + esc(sub) + "</span>" : "") + "</span>" +
      '<svg class="ico wmi-arrow"><use href="#i-chevron"/></svg></button>';
    const group = (label, rows) =>
      '<div class="wx-menu-group"><div class="wx-menu-label">' + esc(label) + "</div>" +
      '<div class="wx-menu-box">' + rows + "</div></div>";
    const mask = makeSheet(
      '<div class="wx-menu-head">' +
      '<div class="wx-avatar wx-menu-avatar">' + contactAvatarHTML(c) + "</div>" +
      '<div class="wx-menu-headmain"><h3>' + esc(A().contactName(c)) + "</h3>" +
      '<p class="wx-rec-count">共 ' + total + " 条记录 · 已绑定 " + (cardOn + wbOn) + " 本书</p></div>" +
      '<button type="button" class="wx-menu-x" data-act="cancel" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button>' +
      "</div>" +
      group("TA 的形象", [
        row("avatar", "i-avatar-edit", "更换头像", c.avatarKey ? "已有头像，选一张新的" : "还没有头像，现在用名字首字"),
        row("face-ref", "i-image", "标准照（锁脸）", (window.ImageGen && window.ImageGen.hasFace(c.id)) ? "已上传，TA 发的图会保持这张脸" : "上传一张正面照，TA 自拍不会每次换脸"),
        row("remark", "i-edit", "更改备注", c.remark ? "当前备注：" + c.remark : "给自己看的名字，留空则用姓名「" + (c.name || "TA") + "」")
      ]) +
      group("TA 的说话方式", [
        row("talk", "i-chat-talk", "话多 / 话少", TALK_MODES[talk].label + "·" + TALK_MODES[talk].blurb, ""),
        row("bilingual", "i-translate", "双语翻译", c.bilingual ? "已开启，TA 用「" + blang + "」说话，下面附中文（一次接口）" : "已关闭，只发中文原文")
      ]) +
      group("TA 读过的书", [
        row("cards", "i-persona", "绑定人设卡", cardOn ? "已绑定 " + cardOn + " 本，回复必须贴合" : "还没绑定，点进去挑"),
        row("books", "i-worldbook", "绑定世界书", wbOn ? "已绑定 " + wbOn + " 本，回复必须贴合" : "还没绑定，点进去挑"),
        row("my-persona", "i-persona", "绑定我的设定 (User Persona)", meSub)
      ]) +
      group("聊天外观与记录", [
        row("bg", "i-image", c.bgKey ? "更换聊天背景图" : "设置聊天背景图", c.bgKey ? "当前用自定义背景" : "默认微信灰底"),
        row("auto-draw", "i-image", "TA 主动发图", c.autoDraw ? "已开启，TA 会按聊天内容画图画给你" : "已关闭，图只能你自己在“＋→生图”里发"),
        row("avatar-shape", "i-avatar-edit", "头像形状", avatarShape() === "circle" ? "当前：圆形" : "当前：圆角方形（默认）"),
        row("reset", "i-refresh", "重新开始话题", total ? "只清掉 TA 的记忆范围，气泡记录仍然保留" : "TA 目前只带着人设开场"),
        row("find", "i-search", "查找聊天记录", total ? "共 " + total + " 条" : "还没有记录"),
        row("clear", "i-trash", "清空聊天记录", "清空后不可恢复", "danger")
      ])
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    mask.querySelector('[data-act="avatar"]').onclick = () => { close(); openContactAvatarPicker(c, body); };
    mask.querySelector('[data-act="face-ref"]').onclick = () => { close(); openFaceRefPicker(c, body); };
    mask.querySelector('[data-act="remark"]').onclick = () => { close(); openContactRemark(c, body); };
    mask.querySelector('[data-act="cards"]').onclick = () => { close(); openContactBookBind(c, body, "card"); };
    mask.querySelector('[data-act="books"]').onclick = () => { close(); openContactBookBind(c, body, "wb"); };
    mask.querySelector('[data-act="my-persona"]').onclick = () => { close(); openUserPersonaBind(body); };
    mask.querySelector('[data-act="talk"]').onclick = () => { close(); openTalkModePicker(c, body); };
    mask.querySelector('[data-act="bilingual"]').onclick = () => { close(); openBilingualPicker(c, body); };
    mask.querySelector('[data-act="find"]').onclick = () => { close(); openChatSearch(c, body); };
    mask.querySelector('[data-act="bg"]').onclick = () => { close(); pickChatBackground(c, body); };
    mask.querySelector('[data-act="avatar-shape"]').onclick = () => { close(); openAvatarShapePicker(body); };
    mask.querySelector('[data-act="auto-draw"]').onclick = () => { close(); openAutoDrawPicker(c, body); };
    // 重新开始话题：TA 陷入“你就是在复读”这类循环时，只把上下文游标推到最新一条，
    // 下一条消息就只带人设不带旧记录；气泡记录与界面完全不动
    mask.querySelector('[data-act="reset"]').onclick = () => {
      const list = c.messages || [];
      const from = list.length ? (list[list.length - 1].id || "") : "";
      if (c.contextFrom === from) { close(); A().toast("已经是新话题了，发一句试试"); return; }
      c.contextFrom = from;
      c.pending = false;
      A().save();
      close();
      A().toast("已重新开始话题，TA 不再参考旧记录");
      renderChatPage(body, c);
    };
    mask.querySelector('[data-act="clear"]').onclick = () => {
      if (!total) { close(); A().toast("还没有聊天记录"); return; }
      close();
      A().confirmDialog("确定清空与「" + A().contactName(c) + "」的全部 " + total + " 条聊天记录？此操作不可恢复。", () => {
        c.messages = [];
        c.pending = false;
        c.lastTs = Date.now();
        A().save();
        A().toast("聊天记录已清空");
        renderChatPage(body, c);
      });
    };
  }

  /* ---------- “···”菜单子面板：更换头像 ---------- */
  function openContactAvatarPicker(c, body) {
    const mask = makeSheet(
      '<h3>更换头像</h3>' +
      '<p class="wx-rec-count">只影响与「' + esc(A().contactName(c)) + '」有关的头像显示</p>' +
      '<div class="wx-av-pick">' +
      '<div class="wx-av-stage" id="wx-av-stage"><div class="wx-avatar">' + contactAvatarHTML(c) + "</div>" +
      '<div class="wx-av-tip" id="wx-av-tip">当前头像</div></div>' +
      '<div class="wx-av-side">' +
      '<button type="button" class="btn" data-act="pick">从相册选图</button>' +
      (c.avatarKey ? '<button type="button" class="btn ghost" data-act="remove">移除头像</button>' : "") +
      "</div></div>" +
      '<p class="wx-av-note">选图后会自动裁成正方形，不会覆盖原图</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const stage = mask.querySelector("#wx-av-stage");
    const tip = mask.querySelector("#wx-av-tip");
    const fi = document.createElement("input");
    fi.type = "file";
    fi.accept = "image/*";
    fi.onchange = async () => {
      const file = (fi.files || [])[0];
      if (!file) return;
      tip.textContent = "处理中…";
      let dataURL = "";
      try { dataURL = await shrinkImage(file, 512); }
      catch (e) { tip.textContent = "图片读取失败，换一张试试"; return; }
      const oldKey = c.avatarKey;
      const key = "cavatar_" + c.id;
      const btn = mask.querySelector('[data-act="pick"]');
      btn.disabled = true;
      btn.textContent = "保存中…";
      try {
        let blob;
        try { blob = A().dataURLToBlob(dataURL); }
        catch (e) { blob = file; }
        await A().mediaPut(key, blob);
        c.avatarKey = key;
        avatarCache[key] = dataURL;
        // 新头像存好后再清旧图，失败时旧头像仍然可用
        if (oldKey && oldKey !== key) { try { await A().mediaDel(oldKey); } catch (e) { /* 旧图删除失败不影响新头像 */ } }
        A().save();
        stage.innerHTML = '<div class="wx-avatar"><img src="' + dataURL + '" alt=""/></div>';
        tip.textContent = "已换上新的头像";
        A().toast("头像已更新");
        renderChatPage(body, c);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "从相册选图";
        const reason = (err && err.name === "QuotaExceededError") ? "存储空间不足，请清理后重试"
          : (err && err.message ? err.message : "未知错误");
        tip.textContent = "保存失败：" + reason;
      }
      fi.value = "";
    };
    mask.querySelector('[data-act="pick"]').onclick = () => fi.click();
    const rm = mask.querySelector('[data-act="remove"]');
    if (rm) rm.onclick = async () => {
      rm.disabled = true;
      if (c.avatarKey) { try { await A().mediaDel(c.avatarKey); } catch (e) { /* 旧图删除失败不阻断恢复首字 */ } }
      delete c.avatarKey;
      A().save();
      A().toast("已恢复名字头像");
      close();
      renderChatPage(body, c);
    };
  }

  /* ---------- “···”菜单子面板：更改备注 ---------- */
  // 备注只影响界面上的显示名（contactName 优先取 remark），不写入人设，也不影响 AI 对 TA 的称呼
  function openContactRemark(c, body) {
    const cur = String(c.remark || "");
    const mask = makeSheet(
      "<h3>更改备注</h3>" +
      '<p class="wx-rec-count">只有你自己看得到；留空则用姓名「' + esc(c.name || "TA") + "」</p>" +
      '<div class="sheet-fields">' +
      '<div class="field"><label>备注（例如：女朋友 · 高三同桌）</label>' +
      '<input id="wx-rk-input" maxlength="20" placeholder="留空则用姓名" value="' + esc(cur) + '"/></div>' +
      "</div>" +
      '<p class="wx-av-note">备注只改列表和标题里的显示名，不会改变 TA 自己的名字与设定。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="save">保存</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const input = mask.querySelector("#wx-rk-input");
    mask.querySelector('[data-act="save"]').onclick = () => {
      const val = (input.value || "").trim();
      if (val === cur) { close(); return; }
      if (val) c.remark = val; else delete c.remark;
      A().save();
      close();
      A().toast(val ? "备注已改为「" + val + "」" : "已清除备注，改用姓名");
      // 会话列表与聊天页标题都用 contactName；从聊天页打开时只重绘本页，
      // 避免 renderConversationList 把 body 改成列表容器却停在聊天页
      if (body.querySelector("#wx-list")) renderConversationList(body);
      else renderChatPage(body, c);
    };
  }

  /* ---------- “···”菜单子面板：绑定人设卡 / 世界书 ---------- */
  function openContactBookBind(c, body, kind) {
    const isCard = kind === "card";
    const opts = bookOptions();
    const list = isCard ? opts.cards : opts.wb;
    const field = isCard ? "cardIds" : "worldbookIds";
    const selected = (c[field] || []).slice();
    const title = isCard ? "绑定人设卡" : "绑定世界书";
    const note = isCard
      ? "选中的卡会作为 TA 的人设依据，每次都随聊天带上。"
      : "选中的世界书无条件带上；未绑定的书仍按关键词命中生效。";
    const mask = makeSheet(
      '<h3>' + title + "</h3>" +
      '<p class="wx-rec-count">' + esc(A().contactName(c)) + " · 已选 <b id=\"wx-bind-n\">" + selected.length + "</b> 本</p>" +
      '<p class="wx-av-note">' + note + "</p>" +
      '<div class="wx-bind-list">' + pickerHTML(kind, list, selected) + "</div>" +
      '<div class="sheet-actions">' +
      '<button class="btn ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="save">保存绑定</button></div>'
    );
    document.body.appendChild(mask);
    bindPicker(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    const nEl = mask.querySelector("#wx-bind-n");
    mask.querySelectorAll(".pk-item").forEach(b => {
      const old = b.onclick;
      b.onclick = () => { if (old) old(); nEl.textContent = mask.querySelectorAll(".pk-item.on").length; };
    });
    mask.querySelector('[data-act="save"]').onclick = () => {
      c[field] = pickedIds(mask, kind);
      A().save();
      close();
      A().toast("已绑定 " + c[field].length + " 本" + (isCard ? "人设卡" : "世界书"));
      renderChatPage(body, c);
    };
  }

  /* ---------- “···”菜单子面板：绑定我的设定（User Persona） ----------
     选中的卡 id 存 localStorage（ai.js 的 bound_user_persona），主聊天、朋友圈、主动消息全部共用 */
  function openUserPersonaBind(body) {
    const cards = Array.isArray(S().userCards) ? S().userCards : [];
    const sel = (window.AI && window.AI.boundUserCardIds) ? window.AI.boundUserCardIds() : [];
    const info = c => {
      const len = (c.content || "").length;
      const state = c.learned ? "TA 已记住" : "理解中 " + Math.round(c.progress || 0) + "%";
      // 超长卡给出注入提示，避免用户以为 4800 字会全量塞进 Prompt
      const note = len > 2000 ? "已自动提炼核心设定（不全量注入）" : "完整注入";
      return state + " · " + len + " 字 · " + note;
    };
    const mask = makeSheet(
      '<h3>绑定我的设定 (User Persona)</h3>' +
      '<p class="wx-rec-count">已选 <b id="up-bind-n">' + sel.length + '</b> 份 · 全局生效，以后聊天默认带上</p>' +
      '<p class="wx-av-note">TA 会按这份设定里的喜好、性格和避雷点与你互动；超过 2000 字的长文会自动提炼核心段落，不会全量塞进 Prompt。不选任何一份就是解除绑定。</p>' +
      '<div class="wx-bind-list">' +
      (cards.length
        ? '<div class="pk-list" data-kind="usercard">' + cards.map(x =>
          '<button type="button" class="pk-item' + (sel.indexOf(x.id) >= 0 ? " on" : "") + '" data-id="' + esc(x.id) + '">' +
          '<svg class="ico"><use href="#i-persona"/></svg>' +
          '<span class="pk-title">' + esc(x.title || "未命名") + "</span>" +
          '<span class="up-meta">' + esc(info(x)) + "</span><i class=\"pk-mark\"></i></button>").join("") + "</div>"
        : '<div class="pk-empty">还没有关于你的卡，先去「人设卡 → 关于你」导入文件或粘贴文本</div>') +
      "</div>" +
      '<div class="sheet-actions">' +
      '<button class="btn ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="save">保存绑定</button></div>'
    );
    document.body.appendChild(mask);
    bindPicker(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    const nEl = mask.querySelector("#up-bind-n");
    mask.querySelectorAll(".pk-item").forEach(b => {
      const old = b.onclick;
      b.onclick = () => { if (old) old(); nEl.textContent = mask.querySelectorAll(".pk-item.on").length; };
    });
    const apply = ids => {
      if (!window.AI || !window.AI.setBoundUserCardIds || !window.AI.setBoundUserCardIds(ids)) {
        A().toast("保存失败，存储空间可能不足");
        return;
      }
      close();
      A().toast(ids.length ? "已绑定我的设定，全局聊天都会带上" : "已解除绑定");
      // 绑定是全局设置，不重建当前会话页，避免白白重绘聊天记录与气泡
    };
    mask.querySelector('[data-act="save"]').onclick = () => apply(pickedIds(mask, "usercard"));
  }

  /* ---------- “···”菜单子面板：话多 / 话少 ---------- */
  // rule 只作为菜单里的说明；真正下发给模型的说话量指令在 ai.js 的 TALK_RULES（带情绪例外）
  const TALK_MODES = {
    chatty: { label: "话多", blurb: "说得开，一次多讲几句", rule: "【说话方式：话多】你这次可以多说一点：每回 2～4 句，可以主动补充细节、反问一句或开个话题，但仍然是一句人话，不写长段落、不分点、不列清单。" },
    normal: { label: "适中", blurb: "微信平时的长度", rule: "【说话方式：适中】每回 1～2 句，像微信平时聊天那样短。" },
    // 简练（极短）模式：字数限制只管平时，用户有负面情绪时必须放开，避免被压成复读机
    quiet: { label: "简练（极短模式）", blurb: "平时很短；你心情不好时会放开字数安慰你", rule: "【说话方式：简练（极短模式）】平时每回只说 1 句，不超过 15 个字；但用户表达负面情绪时自动放开字数，必须写出一句完整的、有温度的安慰。" }
  };
  const TALK_MODE_ORDER = ["chatty", "normal", "quiet"];
  function talkModeOf(c) {
    const v = c && c.talkMode;
    return TALK_MODES[v] ? v : "normal";
  }
  // 双语回复的目标语言（气泡上面用这门语言说话，下面附中文）
  const BILINGUAL_LANGS = [
    { id: "English", name: "英语", hint: "English" },
    { id: "日本語", name: "日语", hint: "日本語" },
    { id: "한국어", name: "韩语", hint: "한국어" },
    { id: "Español", name: "西班牙语", hint: "Español" },
    { id: "Français", name: "法语", hint: "Français" },
    { id: "Deutsch", name: "德语", hint: "Deutsch" },
    { id: "Русский", name: "俄语", hint: "Русский" }
  ];
  function bilingualLangOf(c) {
    const hit = BILINGUAL_LANGS.filter(l => l.id === (c && c.bilingualLang))[0];
    return hit ? hit.id : "English";
  }
  function bilingualLangName(c) {
    const hit = BILINGUAL_LANGS.filter(l => l.id === bilingualLangOf(c))[0];
    return hit ? hit.name : "英语";
  }

  function openTalkModePicker(c, body) {
    const cur = talkModeOf(c);
    const mask = makeSheet(
      '<h3>话多 / 话少</h3>' +
      '<p class="wx-rec-count">只作用于与「' + esc(A().contactName(c)) + '」的聊天</p>' +
      '<div class="wx-seg" role="group">' + TALK_MODE_ORDER.map(k =>
        '<button type="button" class="wx-seg-btn' + (k === cur ? " on" : "") + '" data-mode="' + k + '" aria-pressed="' + (k === cur ? "true" : "false") + '">' +
        TALK_MODES[k].label + "</button>").join("") + "</div>" +
      '<div class="wx-mode-cards">' + TALK_MODE_ORDER.map(k =>
        '<div class="wx-mode-card' + (k === cur ? " on" : "") + '" data-card="' + k + '">' +
        '<b>' + TALK_MODES[k].label + "</b><span>" + esc(TALK_MODES[k].blurb) + "</span></div>").join("") + "</div>" +
      '<p class="wx-av-note">这个选择会直接写进 TA 的提示词，下一句回复就生效。选“简练（极短模式）”也不会把 TA 逼成复读机：你抱怨累、加班、心情不好时，TA 会放开字数限制，先安慰你。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    mask.querySelectorAll(".wx-seg-btn").forEach(b => {
      b.onclick = () => {
        const k = b.dataset.mode;
        if (!TALK_MODES[k]) return;
        c.talkMode = k;
        A().save();
        mask.querySelectorAll(".wx-seg-btn").forEach(x => {
          const on = x.dataset.mode === k;
          x.classList.toggle("on", on);
          x.setAttribute("aria-pressed", on ? "true" : "false");
        });
        mask.querySelectorAll(".wx-mode-card").forEach(x => x.classList.toggle("on", x.dataset.card === k));
        A().toast("TA 现在是“" + TALK_MODES[k].label + "”模式");
      };
    });
  }

  /* ---------- “···”菜单子面板：双语翻译 ---------- */
  function openBilingualPicker(c, body) {
    const curLang = bilingualLangOf(c);
    const mask = makeSheet(
      '<h3>双语翻译</h3>' +
      '<p class="wx-rec-count">开启后，TA 会用你选的语言说话</p>' +
      '<button type="button" class="wx-switch-row' + (c.bilingual ? " on" : "") + '" data-act="toggle" aria-pressed="' + (c.bilingual ? "true" : "false") + '">' +
      '<span class="wsw-main"><b>开启双语回复</b><span class="wsw-sub">气泡里上面是外文，下面是中文</span></span>' +
      '<span class="wsw-track"><i class="wsw-knob"></i></span></button>' +
      '<div class="wx-lang-label">TA 说话的语言</div>' +
      '<div class="wx-lang-list">' + BILINGUAL_LANGS.map(l =>
        '<button type="button" class="wx-lang' + (l.id === curLang ? " on" : "") + '" data-lang="' + esc(l.id) + '">' +
        '<span class="wl-name">' + esc(l.name) + '</span><span class="wl-hint">' + esc(l.hint) + '</span><i class="pk-mark"></i></button>').join("") + "</div>" +
      '<p class="wx-av-note">外文与中文由同一次回复一起返回，气泡里同时出现，不会多调一次接口。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const toggle = mask.querySelector('[data-act="toggle"]');
    toggle.onclick = () => {
      c.bilingual = !c.bilingual;
      if (c.bilingual) c.bilingualLang = curLang;
      A().save();
      toggle.classList.toggle("on", !!c.bilingual);
      toggle.setAttribute("aria-pressed", c.bilingual ? "true" : "false");
      A().toast(c.bilingual ? "已开启双语回复" : "已关闭双语回复");
    };
    mask.querySelectorAll(".wx-lang").forEach(b => {
      b.onclick = () => {
        c.bilingualLang = b.dataset.lang;
        c.bilingual = true;
        A().save();
        mask.querySelectorAll(".wx-lang").forEach(x => x.classList.toggle("on", x === b));
        toggle.classList.add("on");
        toggle.setAttribute("aria-pressed", "true");
        A().toast("说话语言：" + bilingualLangName(c));
      };
    });
  }

  /* ---------- “···”菜单子面板：TA 主动发图 ----------
     开关存在联系人上；开启后提示词里允许 TA 带 [生成图片：描述] 暗号，
     响应时由 chat.js 调生图接口把图作为 TA 的消息发出来 */
  function openAutoDrawPicker(c, body) {
    const hasApi = !!(window.ImageGen && window.ImageGen.activeApi && window.ImageGen.activeApi());
    const on = !!c.autoDraw;
    const mask = makeSheet(
      "<h3>TA 主动发图</h3>" +
      '<p class="wx-rec-count">开启后，TA 聊到想给你画点什么时，会真的画一张图发过来</p>' +
      '<button type="button" class="wx-switch-row' + (on ? " on" : "") + '" data-act="toggle" aria-pressed="' + (on ? "true" : "false") + '">' +
      '<span class="wsw-main"><b>让 TA 能主动发图</b><span class="wsw-sub">' + (hasApi ? "用你在设置里选好的生图接口" : "还没配生图接口，去“设置→生图 API”添加") + "</span></span>" +
      '<span class="wsw-track"><i class="wsw-knob"></i></span></button>' +
      '<p class="wx-av-note">TA 想在聊天里画图时会发暗号，系统按描述调生图接口，图以 TA 的身份出现在会话里；每画一张都会消耗一次生图接口额度，不用时建议关掉。生图失败不影响文字回复。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const toggle = mask.querySelector('[data-act="toggle"]');
    toggle.onclick = () => {
      c.autoDraw = !c.autoDraw;
      A().save();
      toggle.classList.toggle("on", !!c.autoDraw);
      toggle.setAttribute("aria-pressed", c.autoDraw ? "true" : "false");
      A().toast(c.autoDraw ? "已开启，TA 可以画图画给你了" : "已关闭 TA 主动发图");
    };
  }

  /* ---------- “···”菜单子面板：标准照（参考图锁脸） ----------
     图片用 Canvas 居中裁剪后转 Blob 存 IndexedDB（ImageGen.setFace），
     状态只存一个键名引用；绝不把 Base64 塑进 localStorage */
  function openFaceRefPicker(c, body) {
    const IG = window.ImageGen;
    if (!IG || !IG.setFace) { A().toast("生图模块未加载"); return; }
    const has = IG.hasFace(c.id);
    const mask = makeSheet(
      "<h3>标准照（锁脸）</h3>" +
      '<p class="wx-rec-count">上传一张 TA 的正面照，以后 TA 发的图都会按这张脸画</p>' +
      '<div class="fr-preview" id="fr-prev"></div>' +
      '<button class="btn" type="button" data-act="pick" style="width:100%">' + (has ? "换一张标准照" : "从相册选一张正面照") + "</button>" +
      (has ? '<button class="btn ghost" type="button" data-act="clear" style="width:100%;margin-top:8px">恢复默认（不锁脸）</button>' : "") +
      '<p class="wx-av-note">照片只存在这台手机的本地数据库（自动压成 512 方图），不会上传。生图接口支持参考图时（如 gpt-image-1）会自动带上；不支持的接口（如 dall-e-3）仍只能靠文字描述锁长相。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const prev = mask.querySelector("#fr-prev");
    let objUrl = "";
    const showPrev = async () => {
      if (!has) { prev.innerHTML = '<span class="fr-empty">还没上传</span>'; return; }
      const blob = await IG.faceBlob(c.id);
      if (!blob) { prev.innerHTML = '<span class="fr-empty">读不出照片，建议重传</span>'; return; }
      objUrl = URL.createObjectURL(blob);
      prev.innerHTML = '<img src="' + A().esc(objUrl) + '" alt="标准照"/>';
    };
    showPrev();
    mask.querySelector('[data-act="pick"]').onclick = () => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.onchange = async () => {
        const f = input.files && input.files[0];
        if (!f) return;
        A().toast("处理图片中…");
        try {
          await IG.setFace(c.id, f);
          if (objUrl) { try { URL.revokeObjectURL(objUrl); } catch (e) { } objUrl = ""; }
          A().toast("已锁住这张脸");
          close();
          later(() => openFaceRefPicker(c, body), 60);
        } catch (e) {
          A().toast("存不下：" + (e && e.message ? e.message : "图片处理失败"));
        }
      };
      input.click();
    };
    const clearBtn = mask.querySelector('[data-act="clear"]');
    if (clearBtn) clearBtn.onclick = () => {
      A().confirmDialog("不再锁这张脸？", async () => {
        await IG.clearFace(c.id);
        A().toast("已恢复默认");
        close();
      });
    };
  }

  /* ---------- “···”菜单子面板：头像形状（圆角方形 / 圆形） ----------
     全局设置：存 localStorage，聊天页双方头像统一受控，切换后立即生效 */
  function openAvatarShapePicker(body) {
    const SHAPES = [
      { id: "rounded", label: "圆角方形（默认）", blurb: "微信同款方圆头像，保持原有样式" },
      { id: "circle", label: "圆形", blurb: "双方头像外框和图片都变成正圆" }
    ];
    const cur = avatarShape();
    const mask = makeSheet(
      "<h3>头像形状</h3>" +
      '<p class="wx-rec-count">聊天页双方头像统一使用这个形状，刷新后保持</p>' +
      '<div class="wx-seg" role="group">' + SHAPES.map(s =>
        '<button type="button" class="wx-seg-btn' + (s.id === cur ? " on" : "") + '" data-shape="' + s.id + '" aria-pressed="' + (s.id === cur ? "true" : "false") + '">' + s.label + "</button>").join("") + "</div>" +
      '<div class="wx-mode-cards">' + SHAPES.map(s =>
        '<div class="wx-mode-card' + (s.id === cur ? " on" : "") + '" data-card="' + s.id + '">' +
        "<b>" + s.label + "</b><span>" + esc(s.blurb) + "</span></div>").join("") + "</div>" +
      '<p class="wx-av-note">选圆形时头像强制裁成正圆（图片自动居中裁切）；选圆角方形时恢复原有方圆样式。</p>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelectorAll('[data-act="cancel"]').forEach(b => { b.onclick = close; });
    const pick = k => {
      if (avatarShape() === k) return;
      setAvatarShape(k);
      applyAvatarShape();
      mask.querySelectorAll(".wx-seg-btn").forEach(x => {
        const on = x.dataset.shape === k;
        x.classList.toggle("on", on);
        x.setAttribute("aria-pressed", on ? "true" : "false");
      });
      mask.querySelectorAll(".wx-mode-card").forEach(x => x.classList.toggle("on", x.dataset.card === k));
      A().toast(k === "circle" ? "头像已改为圆形" : "头像已恢复圆角方形");
    };
    mask.querySelectorAll(".wx-seg-btn").forEach(b => { b.onclick = () => pick(b.dataset.shape); });
    mask.querySelectorAll(".wx-mode-card").forEach(card => { card.onclick = () => pick(card.dataset.card); });
  }

  // 选图并预览，确认后作为该联系人的专属聊天背景
  function pickChatBackground(c, body) {
    const fi = document.createElement("input");
    fi.type = "file";
    fi.accept = "image/*";
    fi.onchange = async () => {
      const file = (fi.files || [])[0];
      if (!file) return;
      let dataURL = "";
      try { dataURL = await shrinkImage(file, 1280); }
      catch (e) { A().toast("图片读取失败，换一张试试"); return; }
      // 同一联系人只保留一张背景：先清掉旧图，避免反复换图把存储占满
      const oldKey = c.bgKey;
      const key = "chatbg_" + c.id;
      const mask = makeSheet(
        "<h3>聊天背景预览</h3>" +
        '<img class="wx-bg-preview" src="' + dataURL + '" alt="背景预览"/>' +
        '<p class="wx-rec-count">只作用于与「' + esc(A().contactName(c)) + '」的聊天页</p>' +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
        '<button class="btn" data-act="save">使用这张</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      mask.querySelector('[data-act="save"]').onclick = async () => {
        const btn = mask.querySelector('[data-act="save"]');
        btn.disabled = true;
        btn.textContent = "保存中…";
        try {
          let blob;
          try { blob = A().dataURLToBlob(dataURL); }
          catch (e) { blob = file; /* 转换异常时直接存原始文件 */ }
          await A().mediaPut(key, blob);
          // 新图写入成功后再删旧图，失败时旧背景仍然可用
          if (oldKey && oldKey !== key) { try { await A().mediaDel(oldKey); } catch (e) { /* 旧图删除失败不影响新背景 */ } }
          c.bgKey = key;
          bgCache[c.id] = dataURL;
          A().save();
          close();
          A().toast("聊天背景已设置");
          renderChatPage(body, c);
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "使用这张";
          // 背景已经存成功时，重绘失败不能当成保存失败
          if (c.bgKey === key) {
            bgCache[c.id] = dataURL;
            close();
            A().toast("聊天背景已设置");
            return;
          }
          const reason = (err && err.name === "QuotaExceededError") ? "存储空间不足，请清理表情包或相册后重试"
            : (err && err.message ? err.message : "未知错误");
          A().toast("背景保存失败：" + reason);
        }
      };
    };
    fi.click();
  }

  // 编辑已有联系人：字段与新建一致，另外可换头像 / 删除
  function openContactEditor(c, after) {
    const opts = bookOptions();
    const mask = makeSheet(
      '<h3>编辑人设</h3>' +
      '<div class="sheet-fields">' +
      '<div class="field"><label>姓名</label><input name="name" maxlength="20" value="' + esc(c.name) + '"/></div>' +
      '<div class="field"><label>备注</label><input name="remark" maxlength="20" value="' + esc(c.remark || "") + '"/></div>' +
      '<div class="field"><label>角色设定</label><textarea name="role" style="min-height:130px">' + esc(c.role || "") + "</textarea></div>" +
      '<div class="field"><label>换头像</label><input type="file" name="avatar" accept="image/*"/></div>' +
      '<div class="field"><label>世界书绑定</label>' + pickerHTML("wb", opts.wb, c.worldbookIds || []) + "</div>" +
      '<div class="field"><label>人设卡绑定</label>' + pickerHTML("card", opts.cards, c.cardIds || []) + "</div>" +
      "</div>" +
      '<div class="sheet-actions">' +
      '<button class="btn danger" data-act="del">删除</button>' +
      '<button class="btn ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="save">保存</button></div>'
    );
    document.body.appendChild(mask);
    bindPicker(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelector('[data-act="del"]').onclick = () => {
      close();
      A().confirmDialog("删除「" + A().contactName(c) + "」和你们的聊天记录？", async () => {
        if (c.avatarKey) await A().mediaDel(c.avatarKey);
        S().contacts = contacts().filter(x => x.id !== c.id);
        A().save();
        A().toast("已删除");
        after && after();
      });
    };
    mask.querySelector('[data-act="save"]').onclick = async () => {
      const name = mask.querySelector('[name="name"]').value.trim();
      if (!name) { A().toast("姓名不能为空"); return; }
      c.name = name;
      c.remark = mask.querySelector('[name="remark"]').value.trim();
      c.role = mask.querySelector('[name="role"]').value.trim();
      c.worldbookIds = pickedIds(mask, "wb");
      c.cardIds = pickedIds(mask, "card");
      const file = mask.querySelector('[name="avatar"]').files[0];
      if (file) {
        try {
          const dataURL = await readImageAsDataURL(file);
          if (c.avatarKey) await A().mediaDel(c.avatarKey);
          const key = "cavatar_" + c.id;
          await A().mediaPut(key, A().dataURLToBlob(dataURL));
          c.avatarKey = key;
          avatarCache[key] = dataURL;
        } catch (e) { A().toast("头像读取失败"); }
      }
      A().save();
      close();
      A().toast("已保存");
      after && after();
    };
  }

  // 查找聊天记录：匹配文字 / 语音内容 / 表情包名，点结果跳到对应气泡
  function openChatSearch(c, body) {
    const mask = makeSheet(
      '<h3>查找聊天记录</h3>' +
      '<div class="wx-search-bar"><svg class="ico"><use href="#i-search"/></svg>' +
      '<input type="search" id="wx-q" maxlength="50" placeholder="搜索与「' + esc(A().contactName(c)) + '」的记录"/></div>' +
      '<div class="wx-results" id="wx-results"><div class="wx-results-hint">输入关键词开始查找</div></div>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">关闭</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;

    const input = mask.querySelector("#wx-q");
    const box = mask.querySelector("#wx-results");
    const msgText = m => (m.kind === "sticker" ? (m.name || "") : (m.text || ""));

    function renderHits(kw) {
      const list = c.messages || [];
      const q = kw.trim().toLowerCase();
      if (!q) { box.innerHTML = '<div class="wx-results-hint">输入关键词开始查找</div>'; return; }
      const hits = [];
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (msgText(m).toLowerCase().includes(q)) hits.push({ idx: i, m });
      }
      if (!hits.length) { box.innerHTML = '<div class="wx-results-hint">没有找到“' + esc(kw.trim()) + '”</div>'; return; }
      box.innerHTML = '<div class="wx-results-hint">找到 ' + hits.length + " 条</div>" + hits.slice(0, 80).map(h => {
        const who = h.m.role === "me" ? "我" : (h.m.role === "sys" ? "系统" : A().contactName(c));
        const tag = h.m.kind === "voice" ? "[语音] " : (h.m.kind === "sticker" ? "[表情包] " : "");
        return '<button type="button" class="wx-hit" data-idx="' + h.idx + '">' +
          '<span class="wx-hit-who">' + esc(who) + " · " + esc(agoText(h.m.ts)) + "</span>" +
          '<span class="wx-hit-txt">' + esc(tag) + highlight(msgText(h.m), q) + "</span></button>";
      }).join("");
      box.querySelectorAll(".wx-hit").forEach(b => {
        b.onclick = () => { close(); jumpToMessage(body, c, Number(b.dataset.idx)); };
      });
    }
    let timer = null;
    input.oninput = () => { clearTimeout(timer); timer = setTimeout(() => renderHits(input.value), 200); };
    input.onkeydown = e => { if (e.key === "Enter") { clearTimeout(timer); renderHits(input.value); } };
    setTimeout(() => input.focus(), 60);
  }

  // 关键词高亮（先转义再包裹，避免注入）
  function highlight(text, q) {
    const src = String(text || "");
    const out = [];
    let i = 0;
    const low = src.toLowerCase(), key = q.toLowerCase();
    while (i < src.length) {
      const at = low.indexOf(key, i);
      if (at < 0) { out.push(esc(src.slice(i))); break; }
      out.push(esc(src.slice(i, at)), "<em>", esc(src.slice(at, at + key.length)), "</em>");
      i = at + key.length;
    }
    return out.join("");
  }

  // 从查找结果跳到聊天页对应消息：重新进入聊天页并滚动 / 闪烁目标气泡
  function jumpToMessage(body, c, idx) {
    renderChatPage(body, c);
    setTimeout(() => {
      const msgs = body.querySelector("#wx-msgs");
      if (!msgs) return;
      const rows = msgs.querySelectorAll(".wx-row");
      const target = rows[idx];
      if (!target) return;
      target.scrollIntoView({ block: "center", behavior: "smooth" });
      target.classList.add("wx-flash");
      setTimeout(() => target.classList.remove("wx-flash"), 1600);
    }, 80);
  }

  // 图片文件 → dataURL（任意图片格式都走浏览器解码）
  function readImageAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error("图片读取失败"));
      r.readAsDataURL(file);
    });
  }

  /* ================= 视图 1：会话列表 ================= */
  function renderConversationList(body) {
    clearAll();
    // 离开聊天页：停掉未完成的中文回译写回
    alive = false;
    cleanHeader("聊天");
    migrateLegacyChat();
    body.className = "app-body wx-list-body";
    body.style.padding = "0";
    body.innerHTML = '<div class="wx-list" id="wx-list"></div>';
    const list = body.querySelector("#wx-list");

    const draw = () => {
      const arr = contacts().slice().sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0));
      if (!arr.length) {
        list.innerHTML = '<div class="empty"><svg class="ico"><use href="#i-chat"/></svg><div>还没有联系人<br/>点右上角“＋”创建一个 TA 的人设</div></div>';
        return;
      }
      list.innerHTML = arr.map(c => {
        const m = lastMsg(c);
        return '<div class="wx-item" data-id="' + c.id + '">' +
          '<div class="wx-avatar">' + contactAvatarHTML(c) + "</div>" +
          '<div class="wx-main"><div class="wx-top"><span class="wx-name">' + esc(A().contactName(c)) + "</span>" +
          '<span class="wx-time">' + esc(agoText(c.lastTs)) + "</span></div>" +
          '<div class="wx-sub">' + esc(previewText(m)) + "</div></div>" +
          (c.pending ? '<i class="wx-dot" aria-label="等待响应"></i>' : "") +
          "</div>";
      }).join("");
      arr.forEach(c => { loadContactAvatar(c).then(() => {
        // 已经离开会话列表（进入聊天页/退出软件）时不再重绘，避免覆盖聊天内容
        if (!list.isConnected) return;
        const box = list.querySelector('.wx-item[data-id="' + c.id + '"] .wx-avatar');
        if (box && c.avatarKey && avatarCache[c.avatarKey]) box.innerHTML = '<img src="' + avatarCache[c.avatarKey] + '" alt=""/>';
      }); });
      list.querySelectorAll(".wx-item").forEach(el => {
        el.onclick = () => {
          // 长按刚触发过就忽略这次点击，避免编辑人设后又被当成进入聊天页
          if (el._holdFired) { el._holdFired = false; return; }
          const c = A().contact(el.dataset.id);
          if (c) renderChatPage(body, c);
        };
        // 长按会话：编辑 / 删除人设（计时器必须走 later/stop，否则进入聊天页后仍会重绘会话列表）
        let hold = null;
        el._holdFired = false;
        const clearHold = () => { if (hold != null) { stop(hold); hold = null; } };
        el.oncontextmenu = e => { e.preventDefault(); };
        el.ontouchstart = () => {
          clearHold();
          hold = later(() => {
            hold = null;
            el._holdFired = true;
            const c = A().contact(el.dataset.id);
            if (c) openContactEditor(c, () => renderConversationList(body));
          }, 550);
        };
        el.ontouchend = clearHold;
        el.ontouchmove = clearHold;
        el.ontouchcancel = clearHold;
      });
    };
    draw();

    // 右上角“＋”：创建人设（姓名 / 备注 / 角色设定 / 世界书绑定）
    const header = document.getElementById("app-layer").querySelector(".app-header");
    if (header && !header.querySelector(".wx-add")) {
      const btn = document.createElement("button");
      btn.className = "wx-add";
      btn.type = "button";
      btn.setAttribute("aria-label", "创建人设");
      btn.innerHTML = '<svg class="ico"><use href="#i-plus"/></svg>';
      btn.onclick = () => openPersonaForm(() => { draw(); });
      header.appendChild(btn);
    }
  }

  /* ================= 聊天背景（每个联系人一张图） ================= */
  const bgCache = {};
  async function loadChatBg(c) {
    if (!c || !c.bgKey) return "";
    if (bgCache[c.id]) return bgCache[c.id];
    try {
      const blob = await A().mediaGet(c.bgKey);
      if (!blob) return "";
      bgCache[c.id] = await A().blobToDataURL(blob);
      return bgCache[c.id];
    } catch (e) { return ""; }
  }
  // 背景图缩到最长边 1280，避免原图太大影响加载
  function shrinkImage(file, maxSide) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onerror = () => reject(new Error("图片读取失败"));
      r.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("图片解析失败"));
        img.onload = () => {
          const side = Math.max(img.width, img.height) || 1;
          const k = side > maxSide ? maxSide / side : 1;
          const cv = document.createElement("canvas");
          cv.width = Math.max(1, Math.round(img.width * k));
          cv.height = Math.max(1, Math.round(img.height * k));
          const ctx = cv.getContext("2d");
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, cv.width, cv.height);
          ctx.drawImage(img, 0, 0, cv.width, cv.height);
          // gif 等画不出帧时退回原图
          try { resolve(cv.toDataURL("image/jpeg", 0.85)); } catch (e) { resolve(String(r.result)); }
        };
        img.src = String(r.result);
      };
      r.readAsDataURL(file);
    });
  }

  // 聊天页录音清理句柄（由 renderChatPage 内部赋值，退出/重绘时调用）
  // 必须是函数：首次进入聊天页时 renderChatPage 会先调它，写成 null 会抛 TypeError 导致输入框渲染不出来
  let stopRec = function () { };

  /* ================= 视图 2：聊天页 ================= */
  function renderChatPage(body, c) {
    clearAll();
    // 新一次进入聊天页：重新允许双语回译写回界面
    alive = true;
    const header = document.getElementById("app-layer").querySelector(".app-header");
    if (header) {
      const old = header.querySelector(".wx-add");
      if (old) old.remove();
      // 标题：只显示名字，水平居中，不再带副标题小字
      const title = header.querySelector("h2");
      if (title) title.textContent = A().contactName(c);
      // 聊天页右上角：只做聊天记录查找与删除，不在这里改人设
      if (!header.querySelector(".wx-more")) {
        const more = document.createElement("button");
        more.className = "wx-more";
        more.type = "button";
        more.setAttribute("aria-label", "聊天记录");
        more.innerHTML = '<svg class="ico"><use href="#i-more"/></svg>';
        header.appendChild(more);
        more.onclick = () => openChatRecordMenu(c, body);
      } else {
        header.querySelector(".wx-more").onclick = () => openChatRecordMenu(c, body);
      }
      header.querySelector(".app-back").onclick = () => {
        cleanHeader("聊天");
        renderConversationList(body);
      };
    }

    body.innerHTML = '';
    // 先结束上一份页面留下的录音状态，再清空内容（顺序不能反）
    if (typeof stopRec === "function") stopRec();
    body.className = "app-body wx-chat-body";
    if (header) header.classList.add("wx-header");
    // 头像形状：进入聊天页时按 localStorage 里的设置立即生效
    applyAvatarShape();
    // 告知生图面板当前会话：从“＋→生图”发出的图默认发到这个会话，而不是第一个联系人
    if (window.ImageGen && window.ImageGen.setCurrentContact) { try { window.ImageGen.setCurrentContact(c.id); } catch (e) { /* 生图模块未加载时忽略 */ } }
    body.style.padding = "0";
    body.style.display = "flex";
    body.style.flexDirection = "column";
    // 自定义聊天背景（右上角“···”里设置）
    loadChatBg(c).then(url => {
      if (!url || !body.isConnected) return;
      body.style.setProperty("--wx-bg", 'url("' + url + '")');
      body.classList.add("has-bg");
    });
    body.innerHTML =
      '<div class="chat-body wx-msgs" id="wx-msgs"></div>' +
      '<div class="chat-input wx-input">' +
      '<div class="wx-quote-bar hidden"><span class="wq-tag">引用</span><span class="wq-text"></span><button type="button" class="wq-close" aria-label="取消引用">×</button></div>' +
      '<button type="button" class="wx-voice-toggle" id="wx-voice-toggle" aria-label="语音输入"><svg class="ico"><use href="#i-voice"/></svg></button>' +
      '<input type="text" id="wx-text" placeholder="说点什么…" maxlength="500"/>' +
      '<button type="button" class="wx-hold hidden" id="wx-hold">按住 说话</button>' +
      '<button type="button" class="wx-plus" id="wx-plus" aria-label="功能栏"><svg class="ico"><use href="#i-plus"/></svg></button>' +
      '<button type="button" class="wx-respond" id="wx-respond" disabled>响应</button>' +
      '<button type="button" class="send-btn" id="wx-send" aria-label="发送"><svg class="ico"><use href="#i-send"/></svg></button>' +
      "</div>" +
      // 功能栏 / 表情包面板放在输入框下方，点“＋”后向下展开，不遮住聊天内容
      '<div class="wx-panel hidden" id="wx-panel"></div>' +
      '<div class="wx-sticker hidden" id="wx-sticker"></div>';

    const msgs = body.querySelector("#wx-msgs");
    const inp = body.querySelector("#wx-text");
    const respondBtn = body.querySelector("#wx-respond");
    const panel = body.querySelector("#wx-panel");
    const holdBtn = body.querySelector("#wx-hold");
    const voiceToggle = body.querySelector("#wx-voice-toggle");
    const stickerBox = body.querySelector("#wx-sticker");

    /* ---------- 消息渲染 ---------- */
    function draw() {
      const list = c.messages || (c.messages = []);
      let html = "", lastTs = 0;
      for (const m of list) {
        if (m.ts && m.ts - lastTs > 5 * 60000) {
          html += '<div class="wx-time-div">' + esc(dividerText(m.ts)) + "</div>";
          lastTs = m.ts;
        }
        html += msgHTML(m);
      }
      if (!list.length) {
        html = '<div class="wx-hint">还没有聊天。发条消息，然后点“响应”让 ' + esc(A().contactName(c)) + " 开口。</div>";
      }
      msgs.innerHTML = html;
      // 语音 / 图片 / 表情包的异步内容绑定，以及长按菜单
      bindMsgEvents();
      bindMsgLongPress();
      msgs.scrollTop = msgs.scrollHeight;
      respondBtn.disabled = !c.pending;
      respondBtn.classList.toggle("armed", !!c.pending);
      respondBtn.textContent = c.pending ? "响应" : "待你发言";
      // 接口未设置时给出可见提醒（点响应也会再次提醒并跳转设置）
      const noApi = window.AI && window.AI.apiReady && !window.AI.apiReady(S());
      respondBtn.classList.toggle("need-api", !!noApi);
      respondBtn.title = noApi ? window.AI.apiBlockReason(S()) + "，点一下设置接口" : "点一下让 TA 回复";
      syncProbe();
    }
    // 只读状态探针：把会话状态写成 data-* 属性，方便调试与自动检查（无副作用）
    // 探针节点由聊天页固定持有，不会被消息重绘清掉
    const probe = document.createElement("div");
    probe.className = "wx-probe hidden";
    body.appendChild(probe);
    function syncProbe() {
      const p = probe;
      const list = c.messages || [];
      p.dataset.name = c.name || "";
      p.dataset.remark = c.remark || "";
      p.dataset.role = c.role ? "1" : "";
      p.dataset.pending = c.pending ? "1" : "0";
      p.dataset.respondDisabled = respondBtn.disabled ? "1" : "0";
      p.dataset.ta = String(list.filter(m => m.role === "ta" && m.text).length);
      p.dataset.voice = String(list.filter(m => m.kind === "voice").length);
      p.dataset.sticker = String(list.filter(m => m.kind === "sticker").length);
      p.dataset.stickers = String((S().stickers || []).length);
      p.dataset.hold = rec.active ? "rec" : (document.querySelector("#vp-text") ? "sheet" : (voiceMode ? "voice" : "text"));
      p.dataset.bg = c.bgKey ? "1" : "0";
    }
    function msgHTML(m) {
      if (m.role === "sys") return '<div class="msg sys">' + esc(m.text) + "</div>";
      const mine = m.role === "me";
      // 译文只在文字气泡分支里赋值；非文字消息（图片/表情/语音等）统一为空
      let transText = "";
      const who = mine ? "" : '<div class="wx-avatar sm' + (A().avatarShape && A().avatarShape() === "circle" ? " avatar-round" : "") + '">' + contactAvatarHTML(c) + "</div>";
      // “我”这一侧必须用关于我里设的头像（userAvatarHTML）；avatarHTML 是 TA 的头像，用错了就会“换了没反应”
      const tail = mine ? A().userAvatarHTML("sm") : "";
      let bubble;
      if (m.kind === "voice") {
        const w = Math.min(190, 60 + (m.secs || 1) * 3);
        bubble = '<div class="msg wx-voice' + (mine ? " me" : " ta") + '" data-voice="' + esc(m.id) + '" style="width:' + w + 'px">' +
          '<span class="wv-icon"><svg class="ico"><use href="#i-voice"/></svg></span>' +
          '<span class="wv-wave"><i></i><i></i><i></i><i></i></span>' +
          '<span class="wv-secs">' + (m.secs || 1) + "″</span></div>";
      } else if (m.kind === "sticker") {
        bubble = '<div class="msg wx-stk' + (mine ? " me" : " ta") + '" data-sticker="' + esc(m.id) + '">' +
          (m.key ? '<img class="stk-img" data-key="' + esc(m.key) + '" alt="' + esc(m.name || "表情包") + '"/>' : '<span class="stk-miss">表情包已丢失</span>') +
          '<span class="stk-name">' + esc(m.name || "表情包") + "</span></div>";
      } else if (m.kind === "image") {
        bubble = '<div class="msg wx-imgwrap' + (mine ? " me" : " ta") + '">' +
          '<img class="wx-img" data-key="' + esc(m.key || "") + '" alt="图片"/>' +
          '<span class="wx-img-tip">图片加载中…</span></div>';
      } else if (m.kind === "location") {
        bubble = '<div class="msg wx-loc' + (mine ? " me" : " ta") + '">' +
          '<div class="wl-head"><b>' + esc(m.place || "位置") + "</b></div>" +
          '<div class="wl-addr">' + esc(m.addr || "详细地址未填写") + "</div>" +
          '<div class="wl-map"><span class="wl-grid"></span><span class="wl-road"></span><span class="wl-road v"></span>' +
          '<svg class="ico wl-pin"><use href="#i-pin"/></svg>' +
          '<svg class="ico wl-corner"><use href="#i-pin"/></svg></div></div>';
      } else if (m.kind === "packet" || m.kind === "gift" || m.kind === "transfer") {
        const cfg = MONEY_META[m.kind] || MONEY_META.packet;
        bubble = '<div class="msg wx-money ' + cfg.cls + (mine ? " me" : " ta") + '">' +
          '<span class="wm-ico"><svg class="ico"><use href="#' + cfg.icon + '"/></svg></span>' +
          '<span class="wm-main"><b>' + esc(cfg.title(m)) + "</b><span>" + esc(m.bless || cfg.tip) + "</span></span></div>";
      } else if (m.kind === "fav") {
        bubble = '<div class="msg wx-favmsg' + (mine ? " me" : " ta") + '">' +
          '<div class="wfv">' + esc(m.text) + "</div>" +
          '<div class="wft"><svg class="ico"><use href="#i-star"/></svg><span>' + esc(m.title || "收藏") + "</span></div></div>";
      } else if (m.kind === "express") {
        // 咪嗷物流：用户反向寄件时生成的物流卡片（虚拟单号，不接真实接口）
        bubble = '<div class="msg wx-express' + (mine ? " me" : " ta") + '">' +
          '<div class="we-head"><span class="we-ico"><svg class="ico"><use href="#i-express"/></svg></span>' +
          '<b>' + esc(m.goods || "包裹") + "</b><span class=\"we-tag\">" + esc(m.company || "快递") + "</span></div>" +
          '<div class="we-rows">' +
          '<span>运单号</span><i>' + esc(m.waybill || "—") + "</i>" +
          '<span>取件码</span><i>' + esc(m.code || "—") + "</i>" +
          "</div>" +
          (m.note ? '<div class="we-note">' + esc(m.note) + "</div>" : "") +
          '<div class="we-foot">咪嗷物流 · 已寄出</div></div>';
      } else if (m.kind === "call") {
        bubble = '<div class="msg wx-callmsg' + (mine ? " me" : " ta") + '">' +
          '<span>' + esc(callText(m)) + "</span>" +
          '<span class="wc-ico"><svg class="ico"><use href="#' + (m.video ? "i-video" : "i-call") + '"/></svg></span></div>';
      } else {
        // 上屏前再清洗一次：分隔符本身绝不进 innerHTML，原文只放主气泡，译文只放下方小字
        const clean = (window.AI && window.AI.sanitizeReply) ? window.AI.sanitizeReply(m.text) : { text: String(m.text == null ? "" : m.text), trans: "" };
        const bodyText = clean.text || "";
        transText = m.trans || clean.trans || "";
        // 原文单独包在 .msg-original 里：TTS 只读这块纯外语原文，绝不把中文翻译传进去
        bubble = '<div class="msg ' + (mine ? "me" : "ta") + '">' + '<div class="msg-original">' + esc(bodyText) + "</div>" +
          // 对方文字气泡：纯 SVG 播放三角形，点一下朗读这条消息（不使用任何 Emoji 字符）
          (mine ? "" : '<button type="button" class="tts-play" data-tts="' + esc(m.id) + '" aria-label="播放语音">' +
            '<svg class="tts-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2 19 12 8 18.8z"/></svg>' +
            "</button>") +
          "</div>";
        // 清洗顺带拆出了中文译文，而消息上还没写回时，补一份到消息数据里，保证一条回复只有一个气泡
        if (!mine && !m.trans && clean.trans) { m.trans = clean.trans; m.transLang = "中文"; }
        // 旧存档里可能存着带标记的原文：就地洗成干净文本写回，下次不再重复拆，也不会再被误判成多条
        if (!mine && bodyText !== String(m.text == null ? "" : m.text)) { m.text = bodyText; A().save(); }
        // 只有双语会话才需要中文译文；纯中文回复不开“补译”按钮
        if (!mine && c.bilingual && !m.trans && !clean.trans && !m.transPending) m.transFailed = true;
      }
      // 双语回复：虚线分隔后附斜体中文，不改变 .wx-row 的子节点结构
      if (!mine && m.kind !== "image" && m.kind !== "sticker") {
        const tr = (typeof transText === "string" ? transText : "") || m.trans || "";
        if (tr) {
          bubble = bubble.replace(/<\/div>\s*$/, '<span class="wx-trans msg-translation"><span class="wt-line"></span><span class="wt-text">' + esc(tr) + "</span></span></div>");
        } else if (m.transPending) {
          // 正在回译：先给出可见占位，避免用户以为双语没生效
          bubble = bubble.replace(/<\/div>\s*$/, '<span class="wx-trans msg-translation"><span class="wt-line"></span><span class="wt-text wt-wait">中文翻译中…</span></span></div>');
        } else if (m.transFailed) {
          // 模型这次没按格式带中文：只留虚线分隔，不再摆橙色“补译”块，避免破坏气泡观感
          bubble = bubble.replace(/<\/div>\s*$/, '<span class="wx-trans msg-translation"><span class="wt-line"></span><button type="button" class="wt-retry" data-retry-trans="' + esc(m.id) + '" hidden>补译</button></span></div>');
        }
      }
      // 引用块作为气泡的子节点，不改变 .wx-row 的子节点结构（避免影响语音展开与查找定位）
      if (m.quote) {
        bubble = bubble.replace(/<\/div>\s*$/, '<div class="wx-quote">' +
          '<span class="wq-who">' + esc(m.quote.who || "TA") + "</span>" +
          '<span class="wq-txt">' + esc(m.quote.text || "") + "</span></div></div>");
      }
      return '<div class="wx-row' + (mine ? " mine" : "") + '">' + who + bubble + tail + "</div>";
    }
    // 语音 / 表情包的异步内容绑定
    function bindMsgEvents() {
      // 语音：点击播放时长动画，并向下展开显示语音内容
      msgs.querySelectorAll(".wx-voice").forEach(el => {
        el.onclick = () => {
          const m = c.messages.find(x => x.id === el.dataset.voice);
          if (!m) return;
          playVoice(el, m);
        };
      });
      // 双语补译：只有模型没自带中文的气泡才会出现这个按钮
      msgs.querySelectorAll("[data-retry-trans]").forEach(btn => {
        btn.onclick = ev => { ev.stopPropagation(); translateMsg(btn.dataset.retryTrans); };
      });
      // 语音合成：只把气泡里 .msg-original 的纯外语原文交给 TTS，绝不把中文翻译传进去
      msgs.querySelectorAll("[data-tts]").forEach(btn => {
        btn.onclick = ev => {
          ev.stopPropagation();
          const bubble = btn.closest(".msg");
          const orig = bubble ? bubble.querySelector(".msg-original") : null;
          // 防错：旧消息或异常结构下 .msg-original 可能不存在，回退到消息数据里的原文（仍不含译文）
          let txt = orig ? (orig.textContent || "").trim() : "";
          if (!txt) {
            const m = c.messages.find(x => x.id === btn.dataset.tts);
            txt = m ? String(m.text || "").trim() : "";
          }
          // 结果写成 data-* 探针：toast 几秒就消失，不能依赖它判断是否真的调用过
          btn.dataset.ttsText = txt;
          try {
            const r = window.TTS.playTTS(txt, btn);
            if (r && r.catch) r.then(ok => { btn.dataset.ttsResult = ok ? "ok" : "fail"; }).catch(() => { btn.dataset.ttsResult = "fail"; });
          } catch (e) { console.error("[TTS] 播放按钮异常", e); btn.dataset.ttsResult = "error"; }
        };
      });
      // 表情包图片从 IndexedDB 取回
      msgs.querySelectorAll(".stk-img").forEach(img => {
        if (img.dataset.loaded) return;
        img.dataset.loaded = "1";
        A().mediaGet(img.dataset.key).then(blob => {
          if (blob) return A().blobToDataURL(blob);
        }).then(url => { if (url) img.src = url; }).catch(() => {});
      });
      // 图片消息：取回内容 + 点击放大
      fillChatImg(msgs, imgCache);
      msgs.querySelectorAll(".wx-imgwrap").forEach(el => {
        const tip = el.querySelector(".wx-img-tip");
        const img = el.querySelector(".wx-img");
        if (!tip || !img) return;
        const done = () => { tip.classList.add("hidden"); img.classList.add("ready"); };
        if (img.getAttribute("src")) done();
        else {
          img.onload = done;
          img.onerror = () => { tip.textContent = "图片已丢失"; };
        }
      });
      bindImageZoom(msgs);
    }

    /* ---------- 模拟语音播放 ---------- */
    function playVoice(el, m) {
      if (voicePlayer.timer) { clearInterval(voicePlayer.timer); voicePlayer.timer = null; }
      if (voicePlayer.el && voicePlayer.el !== el) voicePlayer.el.classList.remove("playing");
      el.classList.add("playing");
      voicePlayer.el = el;
      const secs = Math.max(1, Math.min(60, m.secs || 1));
      showVoiceContent(m);
      const t0 = Date.now();
      voicePlayer.timer = setInterval(() => {
        if (Date.now() - t0 >= secs * 1000) {
          clearInterval(voicePlayer.timer); voicePlayer.timer = null;
          el.classList.remove("playing");
          if (voicePlayer.el === el) voicePlayer.el = null;
        }
      }, 120);
    }
    // 语音内容：在语音气泡下方展开一条小字（模拟“转成文字”）
    function showVoiceContent(m) {
      const row = m && m.id ? msgs.querySelector('[data-voice="' + m.id + '"]') : null;
      const wrap = row ? row.closest(".wx-row") : null;
      if (!wrap) return;
      const old = wrap.parentNode.querySelector('.wv-caption[data-for="' + m.id + '"]');
      if (old) { old.remove(); return; }
      const cap = document.createElement("div");
      cap.className = "wv-caption";
      cap.dataset.for = m.id;
      cap.innerHTML = '<span class="wv-cap-tag">语音内容</span>' + esc(m.text || "（没有内容）");
      wrap.parentNode.insertBefore(cap, wrap.nextSibling);
    }

    /* ---------- 长按消息：复制 / 引用 / 收藏 / 删除 ---------- */
    function msgCopyable(m) {
      if (!m) return "";
      if (m.kind === "voice" || m.kind === "text" || m.kind === "fav") return m.text || "";
      if (m.kind === "sticker") return "[表情包] " + (m.name || "");
      return describeMsg(m);
    }
    function bindMsgLongPress() {
      // 自己的和 TA 的消息都支持长按（引用/删除对双方都有效，复制/收藏只对有内容的消息开放）
      msgs.querySelectorAll(".wx-row .msg").forEach(bubble => {
        if (bubble.dataset.lped) return;
        if (bubble.classList.contains("sys")) return;
        bubble.dataset.lped = "1";
        let lp = null;
        const start = () => { lp = later(() => { lp = null; openMsgMenu(bubble); }, 500); };
        const cancel = () => { if (lp) { stop(lp); lp = null; } };
        bubble.addEventListener("touchstart", start, { passive: true });
        bubble.addEventListener("touchmove", cancel);
        bubble.addEventListener("touchend", cancel);
        bubble.addEventListener("touchcancel", cancel);
        bubble.addEventListener("contextmenu", e => { e.preventDefault(); cancel(); openMsgMenu(bubble); });
        // 无触屏环境（桌面预览/自动检查）：鼠标按住 500ms 也算长按
        bubble.addEventListener("mousedown", start);
        bubble.addEventListener("mouseup", cancel);
        bubble.addEventListener("mouseleave", cancel);
      });
    }
    // 找到气泡对应的消息对象与它在数组里的下标（时间分隔行也占子节点位置，只数 .wx-row）
    function locateMsg(bubble) {
      const row = bubble.closest(".wx-row");
      if (!row) return { m: null, idx: -1 };
      const list = c.messages || [];
      let m = null, idx = -1, seen = -1;
      for (const child of msgs.children) {
        if (!child.classList || !child.classList.contains("wx-row")) continue;
        seen++;
        if (child === row) { idx = seen; m = list[seen] || null; break; }
      }
      return { m, idx };
    }
    function openMsgMenu(bubble) {
      const found = locateMsg(bubble);
      const m = found.m;
      if (!m) return;
      const mine = m.role === "me";
      const text = msgCopyable(m);
      const mask = makeSheet(
        '<div class="wx-msg-menu">' +
        (text ? '<button type="button" data-act="copy">复制</button>' : "") +
        '<button type="button" data-act="quote">引用</button>' +
        (mine && text ? '<button type="button" data-act="fav">收藏</button>' : "") +
        '<button type="button" class="danger" data-act="del">删除</button>' +
        "</div>"
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      const copyBtn = mask.querySelector('[data-act="copy"]');
      if (copyBtn) copyBtn.onclick = () => {
        close();
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
          A().toast("已复制");
        } catch (e) { A().toast("复制失败"); }
      };
      const quoteBtn = mask.querySelector('[data-act="quote"]');
      if (quoteBtn) quoteBtn.onclick = () => { close(); startQuote(m); };
      const favBtn = mask.querySelector('[data-act="fav"]');
      if (favBtn) favBtn.onclick = () => {
        close();
        A().toast(addFavorite(text, m.kind === "fav" ? m.title : "聊天记录") ? "已收藏，可在“+”→收藏里发出" : "这条消息没内容");
      };
      const delBtn = mask.querySelector('[data-act="del"]');
      if (delBtn) delBtn.onclick = () => {
        close();
        A().confirmDialog("删除这条消息？删除后无法恢复", () => deleteMessage(found.idx));
      };
    }

    /* ---------- 引用：输入框上方显示被引用内容，发出的消息带上引用块 ---------- */
    let quoting = null;
    const quoteBar = body.querySelector(".wx-quote-bar");
    const quoteText = quoteBar.querySelector(".wq-text");
    function quotePreview(m) {
      const who = m.role === "me" ? "我" : A().contactName(c);
      const body0 = describeMsg(m) || "（空消息）";
      return who + "：" + String(body0).slice(0, 60);
    }
    function startQuote(m) {
      quoting = { who: m.role === "me" ? "我" : A().contactName(c), text: String(describeMsg(m) || "（空消息）").slice(0, 60) };
      quoteText.textContent = quotePreview(m);
      quoteBar.classList.remove("hidden");
      setVoiceMode(false);
      try { inp.focus(); } catch (e) { /* 某些 WebView 不允许自动聚焦，忽略 */ }
    }
    function clearQuote() {
      quoting = null;
      quoteText.textContent = "";
      quoteBar.classList.add("hidden");
    }
    quoteBar.querySelector(".wq-close").onclick = clearQuote;

    /* ---------- 删除单条消息 ---------- */
    function deleteMessage(idx) {
      const list = c.messages || [];
      if (idx < 0 || idx >= list.length) { A().toast("这条消息已经不存在了"); return; }
      const m = list[idx];
      // 图片/表情包文件不再被引用时顺手清掉，避免占用空间
      if ((m.kind === "image" || m.kind === "sticker") && m.key) {
        const still = list.some((x, i) => i !== idx && x.key === m.key);
        if (!still) { try { A().mediaDel(m.key); } catch (e) { /* 删不掉不影响消息删除 */ } }
        delete imgCache[m.key];
      }
      list.splice(idx, 1);
      const rest = list.filter(x => x.role === "me" || x.role === "ta");
      c.pending = rest.length > 0 && rest[rest.length - 1].role === "me";
      c.lastTs = list.length ? (list[list.length - 1].ts || c.lastTs || Date.now()) : (c.lastTs || Date.now());
      if (quoting) clearQuote();
      A().save();
      draw();
      A().toast("已删除");
    }

    /* ---------- 发消息（不会自动触发回复） ---------- */
    function pushMsg(obj) {
      if (!Array.isArray(c.messages)) c.messages = [];
      obj.id = A().uid();
      obj.ts = Date.now();
      c.messages.push(obj);
      c.lastTs = obj.ts;
      c.pending = true;   // 等用户点“响应”
      A().save();
      draw();
      syncProbe();
    }
    // 发送前清空输入框（引用消息也适用），抽出来方便引用逻辑复用
    function clearInput() { try { inp.value = ""; } catch (e) { /* 输入框不在时忽略 */ } }
    function sendText() {
      const text = inp.value.trim();
      if (!text) { A().toast("先说点什么吧"); return; }
      // 输入框内容就是消息本身，引用只附在消息上，不能把引用文本拼进正文（否则引用会无限套娃）
      const quote = quoting ? { who: quoting.who, text: quoting.text } : null;
      clearQuote();
      clearInput();
      pushMsg({ role: "me", text, kind: "text", quote });
      // 发送后不再弹“已发送，点‘响应’让 TA 回复”的黑色提示条；底部“响应”按钮与回复逻辑不变
    }

    /* ---------- 响应：只有点它角色才开始回复（必须先设置接口，否则不运行） ---------- */
    let responding = false;
    // 接口未就绪：提示并直接打开接口设置，不产生任何回复
    function needApi() {
      const reason = (window.AI && window.AI.apiBlockReason) ? window.AI.apiBlockReason(A().state) : "接口不可用";
      if (window.AI && window.AI.apiReady && window.AI.apiReady(A().state)) return false;
      A().toast(reason + "，去接口设置");
      later(() => { try { A().openApp("api"); } catch (e) { /* 打开失败时仅保留提示 */ } }, 400);
      return true;
    }
    // 会话级开关：聊天页在屏上时为 true，退出后不再把未完成的补译写回已销毁的界面
    alive = true;
    // 系统小字：只在会话里留一条 sys 消息并重绘（生图失败等附加流程共用）
    function pushSys(text) {
      c.messages.push({ id: A().uid(), role: "sys", text, ts: Date.now() });
      A().save();
      draw();
    }
    /* ---------- 双语补译：正常情况一次调用就带回中文；只有模型没自带中文时才走这里 ---------- */
    // 正在补译的消息 id，避免重复点击叠加发请求
    const translating = new Set();
    async function translateMsg(id) {
      const m = (c.messages || []).filter(x => x.id === id)[0];
      if (!alive || !m || !m.text || m.trans) return;
      if (translating.has(id)) return;
      translating.add(id);
      m.transPending = true;
      m.transFailed = false;
      draw();
      try {
        const tr = await window.AI.translateText(m.text, "中文（简体）");
        const clean = String(tr || "").trim();
        if (!clean) throw new Error("接口返回的译文为空");
        if (!alive || c.messages.indexOf(m) < 0) return;
        m.trans = clean.slice(0, 600);
        m.transLang = "中文";
        m.transPending = false;
        m.transFailed = false;
        A().save();
        draw();
      } catch (e) {
        translating.delete(id);
        if (!alive) return;
        // 手动补译失败时不自动重发（避免背对背重复调接口），只恢复成可再点一次
        if (c.messages.indexOf(m) >= 0) {
          m.transPending = false;
          m.transFailed = true;
          A().save();
          draw();
        }
        A().toast("补译失败，再点一次试试");
      }
      translating.delete(id);
    }
    /* ---------- TA 主动发图：回复末尾的 [生成图片：描述] 暗号 → 调生图接口发图 ----------
       暗号在清洗前从原文里剖出来，气泡只留文字；图作为 TA 的图片消息追加，失败只留系统小字 */
    const DRAW_RE = /\[\s*(?:生成图片|生成图像|画图|拍照|自拍)\s*[:：]\s*([^\[\]\n]{1,80}?)\s*\]/;
    function extractDrawPrompt(raw) {
      const src = String(raw == null ? "" : raw);
      let m = src.match(DRAW_RE);
      // 容错：模型只写了 [生成图片] 没带描述时，用整段回复当画面描述
      if (!m && /\[\s*(?:生成图片|生成图像|画图|拍照|自拍)\s*\]/.test(src)) {
        return { text: src.replace(/\[\s*(?:生成图片|生成图像|画图|拍照|自拍)\s*\]/g, "").trim(), prompt: "TA 视角下的日常场景，温暖真实的生活感，第一人称或自拍视角" };
      }
      if (!m) return { text: src, prompt: "" };
      return { text: src.replace(m[0], "").trim(), prompt: m[1].trim() };
    }
    async function sendDrawnImage(prompt, taId, contactId) {
      if (!alive || !window.ImageGen || !window.ImageGen.activeApi) return;
      const cfg = window.ImageGen.activeApi();
      if (!cfg) { pushSys("TA 想给你画一张图，但还没有配生图接口（设置→生图 API）"); return; }
      // 参考图锁脸：TA 传过标准照就自动带上，保证“自拍”每次都是同一张脸
      const cid = contactId || (c && c.id) || "";
      let ref = null;
      if (cid && window.ImageGen.hasFace && window.ImageGen.hasFace(cid)) {
        ref = await window.ImageGen.faceBlob(cid);
      }
      try {
        const r = await window.ImageGen.generate(cfg, prompt, "api", { faceBlob: ref });
        if (!alive) return;
        // 图只能接在当轮那条 TA 消息还在的时候发，避免会话被清空/切换后乱插
        if (taId && !c.messages.some(x => x.id === taId)) return;
        c.messages.push({ id: A().uid(), role: "ta", kind: "image", key: r.key, text: "", ts: Date.now() });
        c.lastTs = Date.now();
        A().save();
        draw();
      } catch (e) {
        if (!alive) return;
        pushSys("TA 想给你画一张图，但生图失败了：" + (e && e.message ? e.message : "未知错误"));
      }
    }
    async function respond() {
      if (responding) return;
      if (!c.pending) { A().toast("还没有需要回应的新消息"); return; }
      if (needApi()) return;
      const list = c.messages || [];
      // 取最近一条用户消息作为本轮输入（非文字消息转成文字描述）
      let userText = "";
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (m.role !== "me") continue;
        userText = describeMsg(m) || m.text || "";
        if (m.kind === "image") userText = "（我发了一张图片给你）";
        break;
      }
      if (!userText) { c.pending = false; A().save(); draw(); return; }
      responding = true;
      respondBtn.disabled = true;
      respondBtn.classList.remove("armed");
      respondBtn.textContent = "正在响应…";
      const typing = document.createElement("div");
      typing.className = "wx-row";
      typing.innerHTML = '<div class="wx-avatar sm">' + contactAvatarHTML(c) + '</div><div class="typing"><i></i><i></i><i></i></div>';
      msgs.appendChild(typing);
      msgs.scrollTop = msgs.scrollHeight;
      try {
        const res = await window.AI.generateReply(userText, { contact: c, messages: c.messages });
        typing.remove();
        // TA 主动发图：先清洗前从原文剖出 [生成图片：描述] 暗号，气泡只留文字，图随后追加
        const drawn = extractDrawPrompt(res.text);
        // 双语回复：同一次接口返回里就带“外文 + 中文”，用正则把标记整段删掉，只留纯原文与纯中文
        const bi = (window.AI && window.AI.sanitizeReply) ? window.AI.sanitizeReply(drawn.text) : window.AI.splitBilingual(drawn.text);
        // 一条回复只生成一个消息对象：原文进气泡主体，中文进下方小字，绝不拆成上下两个气泡
        const taMsg = { id: A().uid(), role: "ta", text: bi.text || "", kind: "text", ts: Date.now() };
        if (bi.trans) { taMsg.trans = bi.trans; taMsg.transLang = "中文"; }
        c.messages.push(taMsg);
        c.lastTs = Date.now();
        c.pending = false;
        A().save();
        // Ta 在对话里报了四位数字密码 → 查手机的锁屏密码以 Ta 说的为准，不写死
        // 按会话同步：扫本联系人最近的消息（含双语译文），并且只改这个 Ta 的手机
        if (window.PhoneCheck && window.PhoneCheck.syncPasscodeFor) {
          try { window.PhoneCheck.syncPasscodeFor(c.id); } catch (e) { /* 没提到密码就保持原样 */ }
        }
        responding = false;
        draw();
        // 模型没按格式带中文时，才退回“点一下补译”（只补这一句，不影响已上屏的外文）
        // 中文回复本来就不需要译文，不开补译按钮，避免气泡里多出一个可点项
        if (c.bilingual && !bi.trans && taMsg.text) {
          taMsg.transFailed = true;
          A().save();
          draw();
        }
        // 暗号里带了画面描述：后台调生图接口，画好后作为 TA 的图片消息发出来
        // 必须把当轮 TA 消息的 id 传进去；之前写成引用未定义的 taMsg，抛 ReferenceError 导致图永远发不出来
        if (drawn.prompt) sendDrawnImage(drawn.prompt, taMsg.id, c.id);
      } catch (e) {
        typing.remove();
        responding = false;
        const msg = e && e.message ? e.message : "未知错误";
        c.messages.push({ id: A().uid(), role: "sys", text: "响应失败：" + msg, ts: Date.now() });
        A().save();
        A().toast("响应失败，请检查接口设置");
        if (/需要设置接口|未填写接口地址|未填写模型名|还没有填写/.test(msg)) {
          later(() => { try { A().openApp("api"); } catch (_) { /* 忽略 */ } }, 400);
        }
        draw();
        return;
      }
    }

    /* ---------- “+”功能栏：微信同款常用功能，每一项都能真实发出消息 ---------- */
    const PANEL_ITEMS = [
      { act: "imagegen", icon: "i-image", label: "生图" },
      { act: "sticker", icon: "i-sticker", label: "表情包" },
      { act: "album", icon: "i-image", label: "相册" },
      { act: "camera", icon: "i-camera", label: "拍摄" },
      { act: "video", icon: "i-video", label: "视频通话" },
      { act: "loc", icon: "i-pin", label: "位置" },
      { act: "packet", icon: "i-redpacket", label: "红包" },
      { act: "gift", icon: "i-gift", label: "礼物" },
      { act: "transfer", icon: "i-transfer", label: "转账" },
      { act: "fav", icon: "i-star", label: "收藏" }
    ];
    function drawPanel() {
      panel.innerHTML = PANEL_ITEMS.map(it =>
        '<button type="button" class="wp-item" data-act="' + it.act + '">' +
        '<span class="wp-ico"><svg class="ico"><use href="#' + it.icon + '"/></svg></span><span>' + it.label + "</span></button>"
      ).join("");
      panel.querySelectorAll(".wp-item").forEach(b => {
        b.onclick = () => { panel.classList.add("hidden"); runPanelAction(b.dataset.act); };
      });
    }
    function closePanels() {
      panel.classList.add("hidden");
      stickerBox.classList.add("hidden");
      syncInputSafeArea();
    }
    // 面板在底栏下方展开：面板可见时安全区交给面板，避免底栏与面板双重留白
    function syncInputSafeArea() {
      const open = !panel.classList.contains("hidden") || !stickerBox.classList.contains("hidden");
      body.querySelector(".wx-input").classList.toggle("has-panel", open);
    }
    // 功能栏入口：按项分发到具体功能（push 统一走 pushMsg，保证红点与“响应”同步）
    function runPanelAction(act) {
      if (act === "imagegen") { if (window.ImageGen) window.ImageGen.openPanel(); else A().toast("生图模块未加载"); return; }
      if (act === "sticker") { drawStickerPanel(); stickerBox.classList.remove("hidden"); syncInputSafeArea(); return; }
      if (act === "album") { sendFromAlbum(pushMsg, imgCache); return; }
      if (act === "camera") { pickImageFile(pushMsg, imgCache, "camera"); return; }
      if (act === "video") { startVideoCall(c, pushMsg); return; }
      if (act === "loc") { sendLocation(pushMsg); return; }
      if (act === "packet") { openMoneySheet("packet", pushMsg); return; }
      if (act === "gift") { openMoneySheet("gift", pushMsg); return; }
      if (act === "transfer") { openMoneySheet("transfer", pushMsg); return; }
      if (act === "fav") { openFavoritePicker(pushMsg); }
    }
    body.querySelector("#wx-plus").onclick = () => {
      const willOpen = panel.classList.contains("hidden");
      closePanels();
      if (willOpen) { drawPanel(); panel.classList.remove("hidden"); }
      syncInputSafeArea();
    };
    body.querySelector("#wx-respond").onclick = respond;
    body.querySelector("#wx-send").onclick = sendText;
    inp.addEventListener("keydown", e => { if (e.key === "Enter") sendText(); });

    /* ---------- 微信同款语音模式：点按钮切换键盘/语音，按住说话松手发送 ---------- */
    let voiceMode = false;
    function setVoiceMode(on) {
      voiceMode = !!on;
      holdBtn.classList.toggle("hidden", !voiceMode);
      inp.classList.toggle("hidden", voiceMode);
      voiceToggle.innerHTML = '<svg class="ico"><use href="' + (voiceMode ? "#i-keyboard" : "#i-voice") + '"/></svg>';
      voiceToggle.setAttribute("aria-label", voiceMode ? "切换到键盘输入" : "切换到语音输入");
      if (voiceMode) inp.blur();
    }
    voiceToggle.onclick = () => setVoiceMode(!voiceMode);

    // 模拟录音：不采麦，只计时；松手后补上“说”的内容再发送
    const rec = { active: false, t0: 0, timer: null, layer: null, secs: 0, cancel: false };
    function stopRecTimer() {
      if (rec.timer) { clearInterval(rec.timer); rec.timer = null; }
      if (rec.layer) { rec.layer.remove(); rec.layer = null; }
      holdBtn.classList.remove("rec");
      holdBtn.textContent = "按住 说话";
    }
    // 本次页面的录音清理实现，同时暴露给 clearAll / 重绘使用
    stopRec = function () {
      rec.active = false;
      rec.cancel = false;
      stopRecTimer();
      document.removeEventListener("mouseup", finishRec);
    };
    function startRec(e) {
      if (e && e.cancelable) e.preventDefault();
      if (rec.active) return;
      rec.active = true;
      rec.cancel = false;
      rec.t0 = Date.now();
      rec.secs = 0;
      holdBtn.classList.add("rec");
      holdBtn.textContent = "松开发送 · 上滑取消";
      const layer = document.createElement("div");
      layer.className = "wx-voice-layer";
      // data-secs 让录音时长可被外部读取（调试 / 自动检查）
      layer.innerHTML = '<div class="wx-voice-bubble" id="wvb" data-secs="0">' +
        '<span class="wvb-wave"><i></i><i></i><i></i><i></i><i></i></span>' +
        '<span class="wvb-secs">0″</span><span class="wvb-tip">松开发送，手指上滑取消发送</span></div>';
      body.appendChild(layer);
      rec.layer = layer;
      rec.timer = every(() => {
        rec.secs = Math.min(60, Math.floor((Date.now() - rec.t0) / 1000));
        const secs = rec.layer && rec.layer.querySelector(".wvb-secs");
        if (secs) secs.textContent = rec.secs + "″";
        const bub = rec.layer && rec.layer.querySelector("#wvb");
        if (bub) { bub.classList.toggle("cancel", rec.cancel); bub.dataset.secs = String(rec.secs); }
        if (rec.secs >= 60) finishRec();
      }, 150);
    }
    function moveRec(e) {
      if (!rec.active || !rec.layer) return;
      const pt = (e.touches && e.touches[0]) || e;
      const r = holdBtn.getBoundingClientRect();
      // 手指上滑超过 70px 视为取消（微信同款手势）
      rec.cancel = pt.clientY < r.top - 70;
    }
    function finishRec(e) {
      // 点击“按住 说话”以外的地方不算松手发送（避免页面其他点击误触发）
      if (e && e.type === "mouseup" && rec.active && e.target !== holdBtn) return;
      if (!rec.active) return;
      const secs = Math.max(1, Math.min(60, rec.secs || Math.floor((Date.now() - rec.t0) / 1000) || 1));
      const cancelled = rec.cancel;
      rec.active = false;
      stopRecTimer();
      if (cancelled) { A().toast("已取消语音"); return; }
      openVoiceContentSheet(secs);
    }
    holdBtn.addEventListener("touchstart", startRec, { passive: false });
    holdBtn.addEventListener("touchmove", moveRec, { passive: true });
    holdBtn.addEventListener("touchend", finishRec);
    holdBtn.addEventListener("touchcancel", () => { rec.active = false; stopRecTimer(); });
    holdBtn.addEventListener("mousedown", startRec);
    holdBtn.addEventListener("mousemove", moveRec);
    document.addEventListener("mouseup", finishRec);
    holdBtn.addEventListener("contextmenu", e => e.preventDefault());

    // 模拟录音结果：只补文字内容，时长用按住的时间
    function openVoiceContentSheet(secs) {
      const mask = makeSheet(
        "<h3>发送语音</h3>" +
        '<div class="vp-inline"><textarea id="vp-text" maxlength="200" placeholder="说出这条语音的内容（模拟发送，不会真的录音）…"></textarea>' +
        '<div class="vp-meta"><span>时长 <b id="vp-secs">' + secs + '</b>″</span>' +
        '<input id="vp-range" type="range" min="1" max="60" value="' + secs + '"/></div></div>' +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
        '<button class="btn" data-act="send">发送语音</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      const range = mask.querySelector("#vp-range");
      const secsLabel = mask.querySelector("#vp-secs");
      range.oninput = () => { secsLabel.textContent = range.value; };
      const ta = mask.querySelector("#vp-text");
      later(() => ta.focus(), 60);
      mask.querySelector('[data-act="send"]').onclick = () => {
        const text = ta.value.trim();
        if (!text) { A().toast("语音总得说点什么"); return; }
        const s = Math.max(1, Math.min(60, parseInt(range.value, 10) || secs));
        close();
        pushMsg({ role: "me", kind: "voice", text, secs: s });
        syncProbe();
        A().toast("语音已发出，点“响应”让 TA 听");
      };
    }

    /* ---------- 表情包：导入 / 批量导入 / 自动识别名字 ---------- */
    function drawStickerPanel() {
      const arr = Array.isArray(S().stickers) ? S().stickers : (S().stickers = []);
      stickerBox.innerHTML =
        '<div class="stk-bar">' +
        '<button type="button" class="btn sm" id="stk-import">导入表情包</button>' +
        '<button type="button" class="btn ghost sm" id="stk-import-multi">批量导入</button>' +
        '<span class="stk-count">共 ' + arr.length + " 个</span>" +
        "</div>" +
        (arr.length
          ? '<div class="stk-grid">' + arr.map(s =>
            '<div class="stk-cell" data-id="' + s.id + '" title="' + esc(s.name) + '">' +
            '<img class="stk-img" data-key="' + esc(s.key) + '" alt="' + esc(s.name) + '"/>' +
            '<span class="stk-label">' + esc(s.name) + "</span>" +
            '<button type="button" class="stk-cell-del" data-del="' + s.id + '" aria-label="删除"><svg class="ico"><use href="#i-close"/></svg></button>' +
            "</div>").join("") + "</div>"
          : '<div class="stk-empty">还没有表情包。支持一次选多个文件、任意格式（png / jpg / gif / webp / bmp…），名字会自动按文件名填好，可以改。</div>');
      // 异步填图
      stickerBox.querySelectorAll(".stk-img").forEach(img => {
        A().mediaGet(img.dataset.key).then(blob => {
          if (blob) return A().blobToDataURL(blob);
        }).then(url => { if (url) img.src = url; }).catch(() => {});
      });
      stickerBox.querySelectorAll(".stk-cell").forEach(cell => {
        cell.onclick = e => {
          if (e.target.closest(".stk-cell-del")) return;
          const s = S().stickers.find(x => x.id === cell.dataset.id);
          if (!s) return;
          pushMsg({ role: "me", kind: "sticker", key: s.key, name: s.name, text: "" });
          stickerBox.classList.add("hidden");
          A().toast("已发送表情包，点“响应”");
        };
      });
      stickerBox.querySelectorAll(".stk-cell-del").forEach(b => {
        b.onclick = e => {
          e.stopPropagation();
          A().confirmDialog("删除这个表情包？", async () => {
            const s = S().stickers.find(x => x.id === b.dataset.del);
            if (s) await A().mediaDel(s.key);
            S().stickers = S().stickers.filter(x => x.id !== b.dataset.del);
            A().save();
            drawStickerPanel();
          });
        };
      });
      stickerBox.querySelector("#stk-import").onclick = () => pickStickerFiles(false);
      stickerBox.querySelector("#stk-import-multi").onclick = () => pickStickerFiles(true);
    }
    // 名字识别与后缀函数已提到模块顶层（nameFromFile / extOf）
    function pickStickerFiles(multi) {
      const fi = document.createElement("input");
      fi.type = "file";
      // 任意格式都能选（非图片导入时会提示失败）
      fi.accept = "*/*";
      fi.multiple = !!multi;
      fi.onchange = () => {
        const files = Array.from(fi.files || []);
        if (!files.length) return;
        openStickerNameSheet(files);
      };
      fi.click();
    }
    // 批量导入：每个文件一行，名字已按文件名自动填好，可逐条修改
    function openStickerNameSheet(files) {
      const mask = makeSheet(
        "<h3>导入表情包（" + files.length + " 个）</h3>" +
        '<p class="stk-tip">名字已按文件名自动填好，可以直接改；gif 等格式原样保留。</p>' +
        '<div class="stk-name-list">' + files.map((f, i) =>
          '<div class="sn-row" data-i="' + i + '">' +
          '<span class="sn-ext">' + esc(extOf(f)) + "</span>" +
          '<input class="sn-name" name="n' + i + '" maxlength="16" value="' + esc(nameFromFile(f)) + '"/>' +
          '<span class="sn-file">' + esc(f.name) + "</span></div>"
        ).join("") + "</div>" +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button><button class="btn" data-act="save">导入</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      mask.querySelector('[data-act="save"]').onclick = async () => {
        const btn = mask.querySelector('[data-act="save"]');
        btn.disabled = true;
        btn.textContent = "导入中…";
        if (!Array.isArray(S().stickers)) S().stickers = [];
        let ok = 0, fail = 0;
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const nameEl = mask.querySelector('[name="n' + i + '"]');
          const name = (nameEl && nameEl.value.trim()) || nameFromFile(f);
          try {
            const dataURL = await readImageAsDataURL(f);
            const key = "sticker_" + A().uid();
            // 原样存原始字节，gif 动图不掉帧
            const blob = /\.gif$/i.test(f.name) || f.type === "image/gif" ? f : A().dataURLToBlob(dataURL);
            await A().mediaPut(key, blob);
            S().stickers.unshift({ id: A().uid(), name, key, mime: f.type || "", ext: extOf(f), ts: Date.now() });
            ok++;
          } catch (e) { fail++; }
        }
        if (S().stickers.length > 400) S().stickers = S().stickers.slice(0, 400);
        A().save();
        close();
        drawStickerPanel();
        A().toast(fail ? "已导入 " + ok + " 个，" + fail + " 个失败" : "已导入 " + ok + " 个表情包");
      };
    }

    loadContactAvatar(c).then(() => { if (msgs.isConnected) draw(); });
    draw();
  }

  // 图片消息的 dataURL 缓存（模块级，避免每次重绘都读 IndexedDB）
  const imgCache = {};
  // 图片气泡内容从 IndexedDB 异步取回（带缓存，避免重绘时反复读库）
  function fillChatImg(root, cache) {
    (root || document).querySelectorAll(".wx-img[data-key]").forEach(img => {
      if (img.dataset.loaded) return;
      img.dataset.loaded = "1";
      const key = img.dataset.key;
      if (cache[key]) { img.src = cache[key]; return; }
      A().mediaGet(key).then(blob => blob ? A().blobToDataURL(blob) : "").then(url => {
        if (!url) { if (img.isConnected) img.classList.add("miss"); return; }
        cache[key] = url;
        if (img.isConnected) img.src = url;
      }).catch(() => { if (img.isConnected) img.classList.add("miss"); });
    });
  }
  // 点击气泡里的图片放大查看（复用相册页 lightbox 样式）
  function bindImageZoom(msgs) {
    msgs.querySelectorAll(".wx-img").forEach(el => {
      el.onclick = () => {
        const src = el.getAttribute("src");
        if (!src) { A().toast("图片已丢失"); return; }
        const lb = document.createElement("div");
        lb.className = "lightbox";
        lb.innerHTML = '<img src="' + src + '"/><button class="lb-close" aria-label="关闭"><svg class="ico"><use href="#i-close"/></svg></button>';
        lb.onclick = () => lb.remove();
        document.body.appendChild(lb);
      };
    });
  }
  // 选一张图发出：mode=camera 时优先调用相机，缩图后写入 IndexedDB
  function pickImageFile(push, cache, mode) {
    const fi = document.createElement("input");
    fi.type = "file";
    fi.accept = "image/*";
    if (mode === "camera") fi.capture = "environment";
    fi.onchange = async () => {
      const file = (fi.files || [])[0];
      if (!file) return;
      let dataURL = "";
      try { dataURL = await shrinkImage(file, 1080); }
      catch (e) { A().toast("图片读取失败，换一张试试"); return; }
      try {
        const key = "chatimg_" + A().uid();
        await A().mediaPut(key, A().dataURLToBlob(dataURL));
        cache[key] = dataURL;
        push({ role: "me", kind: "image", key, text: "" });
        A().toast("图片已发送，点“响应”让 TA 看");
      } catch (e) {
        A().toast(e && e.name === "QuotaExceededError" ? "存储空间不足，发送失败" : "图片保存失败");
      }
    };
    fi.click();
  }
  // 从相册选一张已有照片发出（直接引用相册的 key，不重复占用存储）
  function sendFromAlbum(push, cache) {
    const photos = Array.isArray(S().photos) ? S().photos : [];
    if (!photos.length) {
      const mask = makeSheet(
        "<h3>相册里还没有照片</h3>" +
        '<p class="wx-rec-count">先去相册导入几张图，再回来发送。</p>' +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
        '<button class="btn" data-act="go">去相册导入</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      mask.querySelector('[data-act="go"]').onclick = () => {
        close();
        try { A().openApp("album"); } catch (e) { A().toast("打不开相册"); }
      };
      return;
    }
    const list = photos.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 60);
    const mask = makeSheet(
      "<h3>选择照片发送</h3>" +
      '<p class="wx-rec-count">共 ' + photos.length + " 张，显示最近 " + list.length + " 张</p>" +
      '<div class="wx-photo-grid">' + list.map(p =>
        '<button type="button" class="wx-photo" data-id="' + esc(p.id) + '"><span class="wxp-loading"></span></button>'
      ).join("") + "</div>" +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelectorAll(".wx-photo").forEach(async btn => {
      const p = list.find(x => x.id === btn.dataset.id);
      if (!p) return;
      try {
        const blob = await A().mediaGet(p.key);
        if (!blob) return;
        const url = await A().blobToDataURL(blob);
        if (!btn.isConnected) return;
        const img = document.createElement("img");
        img.src = url;
        img.alt = "照片";
        btn.insertBefore(img, btn.firstChild);
      } catch (e) { /* 单张取不到时保留占位 */ }
    });
    mask.querySelectorAll(".wx-photo").forEach(btn => {
      btn.onclick = () => {
        const p = list.find(x => x.id === btn.dataset.id);
        if (!p) return;
        close();
        push({ role: "me", kind: "image", key: p.key, text: "" });
        A().toast("照片已发送，点“响应”让 TA 看");
      };
    });
  }
  // 发送位置：常用地点 + 可选详细地址，真实发出 location 消息
  function sendLocation(push) {
    const PLACES = ["家", "学校", "公司", "咖啡厅", "电影院", "公园", "地铁站", "餐厅", "健身房", "机场"];
    const mask = makeSheet(
      "<h3>发送位置</h3>" +
      '<div class="wx-place-grid">' + PLACES.map(p =>
        '<button type="button" class="wx-place" data-place="' + esc(p) + '"><svg class="ico"><use href="#i-pin"/></svg><span>' + esc(p) + "</span></button>"
      ).join("") + "</div>" +
      '<div class="field"><label>详细地址（可选）</label><input name="addr" maxlength="40" placeholder="例如：天街 3 楼靠窗"/></div>' +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelectorAll(".wx-place").forEach(b => {
      b.onclick = () => {
        const addr = mask.querySelector('[name="addr"]').value.trim();
        close();
        push({ role: "me", kind: "location", place: b.dataset.place, addr, text: "" });
        A().toast("位置已发送");
      };
    });
  }
  // 红包 / 礼物 / 转账：共用一个金额弹层，只是标题、图标与字段不同
  function openMoneySheet(kind, push) {
    const CFG = {
      packet: { title: "发红包", label: "红包金额", tip: "发出去后 TA 一点开就能看到", send: "塞进红包", bless: "恭喜发财，大吉大利", noun: "红包" },
      gift: { title: "送礼物", label: "礼物价值", tip: "挑一句想说的话，TA 拆礼物时会看到", send: "送出礼物", bless: "给你点的奶茶，趁热喝", noun: "礼物" },
      transfer: { title: "转账", label: "转账金额", tip: "转账说明会一起发出去", send: "确认转账", bless: "拿去买好吃的", noun: "转账" }
    };
    const GIFTS = ["奶茶", "鲜花", "电影票", "蛋糕", "口红", "游戏", "演唱会门票", "拥抱"];
    const cfg = CFG[kind] || CFG.packet;
    const giftRow = kind === "gift"
      ? '<div class="field"><label>礼物名称</label><input name="gname" maxlength="16" placeholder="例如：一杯奶茶"/>' +
      '<div class="wx-chips">' + GIFTS.map(g => '<button type="button" class="wx-chip" data-gift="' + esc(g) + '">' + esc(g) + "</button>").join("") + "</div></div>"
      : "";
    const mask = makeSheet(
      "<h3>" + cfg.title + "</h3>" + giftRow +
      '<div class="field"><label>' + cfg.label + "（元）</label>" +
      '<input name="amt" type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="例如：52.00"/></div>' +
      '<div class="field"><label>' + (kind === "gift" ? "想说的话" : "祝福语 / 说明") + "</label>" +
      '<input name="bless" maxlength="40" placeholder="' + cfg.bless + '"/></div>' +
      '<p class="wx-rec-count">' + cfg.tip + "</p>" +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button>' +
      '<button class="btn" data-act="send">' + cfg.send + "</button></div>"
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelectorAll(".wx-chip").forEach(ch => {
      ch.onclick = () => {
        const g = mask.querySelector('[name="gname"]');
        if (g) g.value = ch.dataset.gift;
        mask.querySelectorAll(".wx-chip").forEach(x => x.classList.toggle("on", x === ch));
      };
    });
    mask.querySelector('[data-act="send"]').onclick = () => {
      const amt = parseFloat(mask.querySelector('[name="amt"]').value);
      if (!(amt > 0)) { A().toast("金额要大于 0"); return; }
      if (amt > 999999) { A().toast("金额太大了"); return; }
      const bless = mask.querySelector('[name="bless"]').value.trim();
      const gname = kind === "gift" ? (mask.querySelector('[name="gname"]').value.trim() || "小礼物") : "";
      close();
      push({ role: "me", kind, amount: Math.round(amt * 100) / 100, gift: gname, bless, text: "" });
      A().toast(cfg.noun + "已发出");
    };
  }
  // 收藏：把已有收藏作为消息发出；没有收藏时告诉用户怎么收藏
  function openFavoritePicker(push) {
    const favs = Array.isArray(S().favorites) ? S().favorites : [];
    if (!favs.length) {
      const mask = makeSheet(
        "<h3>还没有收藏</h3>" +
        '<p class="wx-rec-count">在聊天页点自己的消息可以收藏，之后随时发回给 TA。</p>' +
        '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">知道了</button></div>'
      );
      document.body.appendChild(mask);
      const close = () => mask.remove();
      mask.addEventListener("click", e => { if (e.target === mask) close(); });
      mask.querySelector('[data-act="cancel"]').onclick = close;
      return;
    }
    const list = favs.slice().reverse().slice(0, 80);
    const mask = makeSheet(
      "<h3>收藏</h3>" +
      '<p class="wx-rec-count">共 ' + favs.length + " 条，点一条发出去</p>" +
      '<div class="wx-fav-list">' + list.map(f =>
        '<button type="button" class="wx-fav" data-id="' + esc(f.id) + '"><span class="wfv">' + esc(f.text) + "</span>" +
        '<span class="wft">' + esc(A().fmtTime(f.ts)) + "</span></button>"
      ).join("") + "</div>" +
      '<div class="sheet-actions"><button class="btn ghost" data-act="cancel">取消</button></div>'
    );
    document.body.appendChild(mask);
    const close = () => mask.remove();
    mask.addEventListener("click", e => { if (e.target === mask) close(); });
    mask.querySelector('[data-act="cancel"]').onclick = close;
    mask.querySelectorAll(".wx-fav").forEach(b => {
      b.onclick = () => {
        const f = favs.find(x => x.id === b.dataset.id);
        if (!f) return;
        close();
        push({ role: "me", kind: "fav", text: f.text, title: f.title || "收藏" });
        A().toast("收藏已发送");
      };
    });
  }
  // 收藏一条文字（供消息长按菜单与“收藏”功能共用）
  function addFavorite(text, title) {
    const t = String(text || "").trim();
    if (!t) return false;
    if (!Array.isArray(S().favorites)) S().favorites = [];
    S().favorites.push({ id: A().uid(), text: t.slice(0, 500), title: title || "收藏", ts: Date.now() });
    if (S().favorites.length > 300) S().favorites = S().favorites.slice(-300);
    A().save();
    return true;
  }
  // 视频通话：全屏呼叫层，接听后计时，挂断后在会话里留下通话记录
  function startVideoCall(c, push) {
    const mask = document.createElement("div");
    mask.className = "wx-call-layer";
    let timer = null, secs = 0, connected = false;
    const fmt = s => pad(Math.floor(s / 60)) + ":" + pad(s % 60);
    mask.innerHTML =
      '<div class="wx-call-inner">' +
      '<div class="wx-call-avatar">' + contactAvatarHTML(c) + "</div>" +
      '<div class="wx-call-name">' + esc(A().contactName(c)) + "</div>" +
      '<div class="wx-call-state" id="wc-state">正在等待对方接听…</div>' +
      '<div class="wx-call-btns">' +
      '<button type="button" class="wcb on" id="wc-on" aria-label="接听"><svg class="ico"><use href="#i-phone-on"/></svg><span>接听</span></button>' +
      '<button type="button" class="wcb off" id="wc-off" aria-label="挂断"><svg class="ico"><use href="#i-phone-off"/></svg><span>挂断</span></button>' +
      "</div></div>";
    document.body.appendChild(mask);
    function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
    function hangup() {
      stopTimer();
      mask.remove();
      push({ role: "me", kind: "call", video: true, secs: connected ? secs : 0, missed: !connected, text: "" });
      try {
        if (!Array.isArray(S().calls)) S().calls = [];
        S().calls.push({ id: A().uid(), dir: "out", ts: Date.now(), secs: connected ? secs : 0 });
        A().save();
      } catch (e) { /* 通话记录写不进去不影响会话 */ }
      A().toast(connected ? "视频通话已结束" : "已取消通话");
    }
    mask.querySelector("#wc-on").onclick = () => {
      if (connected) return;
      connected = true;
      secs = 0;
      const st = mask.querySelector("#wc-state");
      if (st) st.textContent = fmt(0);
      timer = every(() => {
        secs++;
        const el = mask.querySelector("#wc-state");
        if (!el) { stopTimer(); return; }
        el.textContent = fmt(secs);
        if (secs >= 3600) hangup();
      }, 1000);
    };
    mask.querySelector("#wc-off").onclick = hangup;
  }
  /* ---------- 对外投递：其他模块（如咪嗷物流）往指定联系人发一条消息 ----------
     · 正在看这个会话时直接重绘聊天页；否则只写入会话并保存，下次进入自然可见
     · 返回联系人对象，方便调用方拿到名字 会话 id */
  function pushToContact(contactId, msg) {
    migrateLegacyChat();
    const arr = contacts();
    const c = arr.find(x => x && x.id === contactId) || arr[0];
    if (!c) return null;
    if (!Array.isArray(c.messages)) c.messages = [];
    const obj = Object.assign({}, msg || {});
    obj.id = A().uid();
    obj.ts = Date.now();
    c.messages.push(obj);
    c.lastTs = obj.ts;
    if (obj.role === "me") c.pending = true;
    A().save();
    // 当前正停在这个会话的聊天页时，直接重绘，消息立刻出现在屏幕上
    const body = document.querySelector("#app-layer .app-body");
    if (body && body.querySelector("#wx-msgs") && body.classList.contains("wx-chat-body")) {
      try { renderChatPage(body, c); } catch (e) { /* 重绘失败不影响消息已保存 */ }
    }
    return c;
  }

  /* ---------- 注册视图：聊天（Dock 与桌面入口都用它） ---------- */
  // 兼容两种时序：features.js 已建好 AppViews 则直接挂；若本文件先执行，
  // 则等 DOMContentLoaded（所有 script 同步执行完）再补挂，避免点图标时 AppViews.chat 不存在而报“功能开发中”
  function registerChatView() {
    if (!window.AppViews) return false;
    window.AppViews.chat = {
      title: "聊天",
      render(body) { renderConversationList(body); }
    };
    return true;
  }
  if (!registerChatView()) {
    document.addEventListener("DOMContentLoaded", function () {
      if (!registerChatView()) console.error("[chat] AppViews 未初始化，聊天视图无法注册");
    });
  }

  /* ---------- 头部清理：离开聊天时去掉“＋”/设置与副标题 ---------- */
  function cleanHeader(fullTitle) {
    const header = document.getElementById("app-layer") && document.getElementById("app-layer").querySelector(".app-header");
    if (!header) return;
    // 离开聊天页：清掉生图面板记住的当前会话，避免以后发的图落到已退出的会话
    if (window.ImageGen && window.ImageGen.setCurrentContact) { try { window.ImageGen.setCurrentContact(""); } catch (e) { /* 忽略 */ } }
    [".wx-add", ".wx-more"].forEach(sel => {
      const el = header.querySelector(sel);
      if (el) el.remove();
    });
    const title = header.querySelector("h2");
    if (title) title.textContent = fullTitle || "聊天";
    // 会话列表里名字靠左，去掉聊天页的绝对居中样式
    header.classList.remove("wx-header");
    const back = header.querySelector(".app-back");
    if (back) back.onclick = () => window.App.closeApp();
  }

  /* ---------- 退出聊天页时清理定时器、播放状态与头部按钮 ---------- */
  const origClose = window.App && window.App.closeApp;
  if (origClose && !window.App.__chatPatched) {
    window.App.closeApp = function () {
      alive = false;
      clearAll();
      cleanHeader("聊天");
      return origClose.apply(this, arguments);
    };
    window.App.__chatPatched = true;
  }

  window.ChatKit = {
    openPersonaForm, openContactEditor, renderConversationList, renderChatPage,
    nameFromFile, migrateLegacyChat, pushToContact, teardown: clearAll
  };
})();
