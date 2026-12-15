/* 翻TA的包（自包含：CSS 注入 + innerHTML + 显隐切换 + AI 生成包内物品）
   红线：1) 包包与图标全部 CSS/SVG 绘制，零外部图片；2) 所有类名锁定 ta-bag-* 前缀，不污染全局；
   3) AI 请求与 JSON 解析全部 try-catch，任何失败退回写死的 4 个假物品，绝不白屏。 */
(function () {
  "use strict";

  var P = "ta-bag-";
  var STYLE_ID = "ta-bag-style";
  var BAG_LS_KEY = "taBag_data_v1";  // 包数据缓存，刷新时清除

  /* ---------- 极简线条图标库：按 AI 返回的 icon 字段取用，取不到用问号 ---------- */
  var SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">';
  var ICONS = {
    phone: '<rect x="6.5" y="2.6" width="11" height="18.8" rx="2.8"/><path d="M10.6 5.2h2.8"/><path d="M11 18.6h2"/>',
    book: '<rect x="5" y="3.5" width="14" height="17" rx="2.4"/><path d="M8.6 3.5v17"/><path d="M11.6 8.4h4.4M11.6 12h4.4"/>',
    key: '<circle cx="8.4" cy="8.4" r="3.6"/><path d="M11 11l8 8"/><path d="M15.4 15.4l2 2"/><path d="M17.6 13.2l2 2"/>',
    game: '<rect x="2.6" y="8" width="18.8" height="9.4" rx="4.6"/><path d="M7.4 11.4v2.6M6.1 12.7h2.6"/><circle cx="16" cy="12" r=".9"/><circle cx="18.4" cy="14" r=".9"/>',
    food: '<path d="M4.6 11.4h14.8a7.4 7.4 0 0 1-14.8 0z"/><path d="M3.4 20h17.2"/><path d="M9.4 8.2c0-1.5 1.2-1.6 1.2-3"/><path d="M13.6 8.2c0-1.5 1.2-1.6 1.2-3"/>',
    potion: '<path d="M10 3h4"/><path d="M10.8 3v4.2L6.4 17.4A2.6 2.6 0 0 0 8.8 21h6.4a2.6 2.6 0 0 0 2.4-3.6L13.2 7.2V3"/><path d="M8.2 14.4h7.6"/>',
    glasses: '<circle cx="6.4" cy="14" r="3.3"/><circle cx="17.6" cy="14" r="3.3"/><path d="M9.7 13.4c1.4-1 3.2-1 4.6 0"/><path d="M3.1 12 5.6 8h2"/><path d="M20.9 12 18.4 8h-2"/>',
    weapon: '<path d="M5.4 18.6 16.6 7.4"/><path d="M14.6 5.4h4v4"/><path d="M6.6 15.2l2.2 2.2"/><path d="M4 20l1.4-1.4"/>',
    card: '<rect x="3.4" y="5.6" width="17.2" height="12.8" rx="2.4"/><path d="M3.4 9.6h17.2"/><path d="M6.6 14.4h4"/>',
    other: '<circle cx="12" cy="12" r="8.6"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.4c-.7.3-1 .9-1 1.7"/><path d="M12 17h.01"/>'
  };

  function iconSVG(key) {
    var body = ICONS[String(key || "").toLowerCase()] || ICONS.other;
    return SVG_OPEN + body + "</svg>";
  }

  /* ---------- 分类标签：AI 返回 work|romance|weird，认不出归为 other ---------- */
  var CATS = {
    work: { label: "工作", fg: "#5C7488", bg: "rgba(92,116,136,.12)" },
    romance: { label: "私密", fg: "#A65F6F", bg: "rgba(166,95,111,.14)" },
    weird: { label: "奇怪", fg: "#6E5A8C", bg: "rgba(110,90,140,.13)" },
    other: { label: "随身", fg: "#8A7452", bg: "rgba(138,116,82,.13)" }
  };

  function catOf(key) {
    var k = String(key || "").trim().toLowerCase();
    return CATS[k] ? k : "other";
  }

  /* ---------- 兜底数据：AI 不可用 / 解析失败时整包退回这里 ----------
     结构与 AI 返回的完整 JSON 一致：bag{name,years,oldest,quote} + items + secret ---------- */
  var FALLBACK = {
    bag: {
      name: "一只洗得发白的燕麦色托特包",
 	 years: "陪了他 3年",
      oldest: "一张对折过很多次的旧车票",
 	 quote: "这里面装的，属于他和她。"
    },
    items: [
      { icon: "phone", name: "屏幕裂了的手机", note: "备忘录第一条是你的名字", category: "work", status: "常带", time: "每天早上出门前" },
      { icon: "book", name: "黑色皮面记事本", note: "第一页写着你的名字", category: "romance", status: "常带", time: "去年冬天" },
      { icon: "key", name: "一把贴着胶布的钥匙", note: "胶布上写着你名字缩写", category: "romance", status: "备用", time: "你走那天" },
      { icon: "other", name: "半盒过期的喉糖", note: "你说他讲话太吵", category: "weird", status: "常带", time: "上个月" },
      { icon: "card", name: "一张对折起来的电影票", note: "第一次约你看的电影", category: "romance", status: "常带", time: "不知道多久" },
      { icon: "potion", name: "一小瓶速溶咖啡", note: "熬夜改方案专用", category: "work", status: "常带", time: "这周补的" },
      { icon: "glasses", name: "镜腿缠线的旧眼镜", note: "配镜单上写的是你的生日", category: "weird", status: "备用", time: "三年前" },
      { icon: "food", name: "压扁的蛋糕盒", note: "你说想吃的那家", category: "romance", status: "紧急情况用", time: "昨天" }
    ],
    secret: [
      "夹层里有一张不知道哪年的电影票根，字都磨没了。",
      "包底有一张揉皱的收据，买的是你最喜欢的蛋糕。",
      "内袋里有一包过期了没舍得扔的纸巾。"
    ]
  };

  // 当前展示的整包数据：AI 成功后整体替换；失败时保持兜底
  var DATA = FALLBACK;
  var ITEMS = DATA.items;
  var aiData = null;      // 已成功取得的整包数据，同一角色只拉一次
  var aiLoading = false;  // 防重入

  /* ---------- CSS：全部 ta-bag-* 前缀 ---------- */
  var CSS = [
    /* 宿主容器：只去掉内边距，不建立 flex，也不限制高度 */
    "." + P + "body{padding:0 !important;background:#f4ede1;}",
    /* 最外层：固定满屏 + 自身就是滚动容器，不依赖父级高度链 */
    "." + P + "wrap{position:relative;width:100%;height:100vh;overflow-y:auto;",
    "-webkit-overflow-scrolling:touch;overscroll-behavior:contain;box-sizing:border-box;",
    "background:radial-gradient(130% 90% at 50% 0%,#fbf7f0 0%,#f3ebdd 52%,#e8dcc8 100%);",
    "background-attachment:fixed;",
    "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#5a4a38;",
    "-webkit-tap-highlight-color:transparent;}",
    /* ===== 顶部固定工具条：只放一个极简刷新按钮，不遮挡内容 ===== */
    /* 避开手机状态栏 / 灵动岛：安全区 + 15px，并保留旧 WebKit 的 fallback */
    "." + P + "tools{position:fixed;right:14px;top:76px;top:calc(env(safe-area-inset-top) + 46px);z-index:40;}",
    "." + P + "refresh{display:flex;align-items:center;justify-content:center;width:42px;height:42px;",
    "padding:0;border:1px solid rgba(255,255,255,.9);border-radius:50%;cursor:pointer;color:#6B5236;",
    "background:rgba(255,255,255,.72);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);",
    "box-shadow:0 6px 16px rgba(96,78,54,.16),inset 0 1px 1px rgba(255,255,255,.9);}",
    "." + P + "refresh:active{transform:scale(.94);}",
    "." + P + "refresh svg{width:21px;height:21px;display:block;}",
    "." + P + "refresh.busy{pointer-events:none;opacity:.72;}",
    "." + P + "refresh.busy svg{animation:" + P + "spin .9s linear infinite;}",
    /* ===== 1) 闭合的包包：占满一屏并居中（只用 display 切换）===== */
    "." + P + "closed{display:flex;flex-direction:column;align-items:center;justify-content:center;",
    "width:100%;min-height:100vh;padding:10px 16px 8px;box-sizing:border-box;cursor:pointer;}",
    /* 提手：纯 CSS 半圆环（border 上三边 + 顶部大圆角），颜色加深 + 投影，立在桌面上 */
    "." + P + "handle{width:96px;height:60px;box-sizing:border-box;margin-bottom:-12px;z-index:2;",
    "border:9px solid #C9B49A;border-bottom:0;border-radius:60px 60px 0 0;",
    "box-shadow:0 10px 18px rgba(96,76,52,.26),inset 0 2px 3px rgba(255,255,255,.65);}",
    /* 包身：浅燕麦渐变 + 内阴影，做出软皮袋的厚度与内陷 */
    "." + P + "case{position:relative;display:flex;align-items:center;justify-content:center;",
    "width:min(78%,282px);height:min(44vh,326px);box-sizing:border-box;",
    "border-radius:34px 34px 26px 26px;",
    "background:linear-gradient(168deg,#F3EEE6 0%,#EAE5DE 48%,#DED5C6 100%);",
    "box-shadow:0 18px 30px rgba(96,76,52,.22),0 3px 8px rgba(96,76,52,.14),",
    "inset 0 3px 4px rgba(255,255,255,.9),inset 0 -18px 28px rgba(160,142,114,.34),",
    "inset 0 0 0 1px rgba(180,164,138,.3);}",
    /* 横向封口线（拉链）：贯穿的虚线，暗示包是闭合的 */
    "." + P + "zipline{position:absolute;left:0;right:0;top:24px;height:13px;border-radius:999px;",
    "background:linear-gradient(180deg,#DCD1BC,#C1B197);",
    "box-shadow:inset 0 1px 2px rgba(255,255,255,.7),inset 0 -2px 3px rgba(120,100,72,.3),0 3px 6px rgba(110,92,64,.26);}",
    "." + P + "zipline::after{content:'';position:absolute;left:14px;right:14px;top:50%;height:0;margin-top:-1px;",
    "border-top:2px dashed rgba(96,78,52,.5);}",
    /* 拉头 */
    "." + P + "puller{position:absolute;right:20%;top:25px;width:11px;height:11px;border-radius:50%;z-index:3;",
    "background:linear-gradient(160deg,#C9B48C,#8F7750);",
    "box-shadow:0 2px 4px rgba(70,52,30,.36),inset 0 1px 2px rgba(255,255,255,.6);}",
    /* 搭扣：金属牌 + 按钉 */
    "." + P + "clasp{position:absolute;left:50%;top:12px;transform:translateX(-50%);width:42px;height:56px;z-index:4;",
    "border-radius:13px;background:linear-gradient(160deg,#B89A6C,#8A7048);",
    "box-shadow:0 6px 13px rgba(80,60,34,.4),inset 0 1px 2px rgba(255,255,255,.55),inset 0 -3px 6px rgba(60,44,22,.4);}",
    "." + P + "clasp::after{content:'';position:absolute;left:50%;bottom:9px;transform:translateX(-50%);",
    "width:13px;height:13px;border-radius:50%;background:#EFE6D3;box-shadow:inset 0 2px 3px rgba(70,52,30,.5);}",
    /* 提示文案 */
    "." + P + "tip{position:relative;z-index:5;margin-top:46px;font-size:13px;color:#9A8F7E;letter-spacing:1px;}",
    /* ===== 2) 展开的物品：初始 display:none；展开就是普通文档流，自然往下排 ===== */
    /* 不再本身做滚动容器（滚动交给 wrap），也不写固定高度与 flex 约束 */
    "." + P + "opened{display:none;width:100%;",
    "padding:14px 16px calc(env(safe-area-inset-bottom) + 100px);box-sizing:border-box;}",
    /* 内容列：完全自适应高度，不写 min-height / height */
    "." + P + "stage{box-sizing:border-box;padding-top:2px;}",
    "." + P + "sub{text-align:center;margin:0 0 12px;color:#8B7E6C;font-size:13px;letter-spacing:1px;}",
    /* 包内衬：浅灰底 + 内圆角 + 内阴影，把物品“装”在包里 */
    "." + P + "lining{position:relative;box-sizing:border-box;padding:18px 14px 20px;border-radius:26px;",
    "border:1px solid rgba(255,255,255,.7);",
    "background:linear-gradient(168deg,#EDE9E2 0%,#E4DFD6 58%,#DAD3C6 100%);",
    "box-shadow:inset 0 2px 3px rgba(255,255,255,.85),inset 0 -16px 26px rgba(150,134,108,.34),",
    "inset 0 0 0 1px rgba(170,156,132,.24),0 10px 24px rgba(96,76,52,.16);}",
    /* 内衬顶部的包口弧线，强化“俯视包内”的感觉 */
    "." + P + "lining::before{content:'';position:absolute;left:12px;right:12px;top:0;height:16px;border-radius:0 0 40% 40%;",
    "background:linear-gradient(180deg,rgba(150,132,104,.3),rgba(150,132,104,0));}",
    "." + P + "grid{position:relative;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px;}",
    /* 毛玻璃小卡片：半透 + 模糊 + 悬浮阴影；两列 minmax(0,1fr) 保证不超出屏宽 */
    ".ta-bag-card{position:relative;display:flex;flex-direction:column;align-items:center;text-align:center;",
    "min-width:0;box-sizing:border-box;padding:18px 12px 15px;border-radius:18px;cursor:pointer;color:#4F4131;",
    "border:1px solid rgba(255,255,255,.8);background:rgba(255,255,255,.6);",
    "-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);",
    "box-shadow:0 6px 16px rgba(96,78,54,.12),inset 0 1px 1px rgba(255,255,255,.9);",
    "transition:transform .18s ease,box-shadow .18s ease;-webkit-tap-highlight-color:transparent;}",
    ".ta-bag-card:active{transform:scale(.97);}",
    ".ta-bag-card.picked{transform:scale(1.06);z-index:5;",
    "box-shadow:0 16px 30px rgba(84,66,42,.28),inset 0 1px 1px rgba(255,255,255,.9);}",
    ".ta-bag-card .ta-bag-ico{width:46px;height:46px;margin:9px 0 8px;color:#5A4632;}",
    ".ta-bag-card .ta-bag-ico svg{width:100%;height:100%;display:block;}",
    ".ta-bag-card b{display:block;width:100%;font-size:13px;font-weight:700;line-height:1.4;color:#3A2F24;",
    "word-break:break-word;}",
    ".ta-bag-card small{display:block;width:100%;margin-top:5px;font-size:11px;line-height:1.55;color:#8B8073;",
    "word-break:break-word;}",
    /* 卡片左上角：极小的分类标签 */
    ".ta-bag-card .ta-bag-tag{position:absolute;left:9px;top:9px;padding:2px 7px;border-radius:999px;",
    "font-size:9px;font-weight:700;letter-spacing:.5px;line-height:1.5;",
    "background:rgba(138,116,82,.13);color:#8A7452;}",
    ".ta-bag-card .ta-bag-tag.work{background:rgba(92,116,136,.13);color:#5C7488;}",
    ".ta-bag-card .ta-bag-tag.romance{background:rgba(166,95,111,.15);color:#A65F6F;}",
    ".ta-bag-card .ta-bag-tag.weird{background:rgba(110,90,140,.14);color:#6E5A8C;}",
    /* ===== 包包概览：毛玻璃小卡片，展开后放在物品上方 ===== */
    "." + P + "overview{position:relative;box-sizing:border-box;margin:0 0 14px;padding:14px 15px 15px;",
    "border-radius:20px;border:1px solid rgba(255,255,255,.85);background:rgba(255,255,255,.6);",
    "-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);",
    "box-shadow:0 6px 16px rgba(96,78,54,.12),inset 0 1px 1px rgba(255,255,255,.9);}",
    "." + P + "ovhead{display:flex;align-items:center;gap:9px;}",
    "." + P + "ovico{flex:0 0 auto;width:34px;height:34px;border-radius:11px;display:flex;",
    "align-items:center;justify-content:center;color:#6B5236;background:rgba(196,170,132,.24);}",
    "." + P + "ovico svg{width:21px;height:21px;display:block;}",
    "." + P + "ovname{margin:0;font-size:14px;font-weight:800;line-height:1.45;color:#3F3226;",
    "word-break:break-word;}",
    "." + P + "ovmeta{display:flex;flex-wrap:wrap;gap:6px;margin-top:11px;}",
    "." + P + "ovchip{max-width:100%;box-sizing:border-box;padding:5px 10px;border-radius:10px;",
    "font-size:11px;line-height:1.5;color:#6E5F4C;background:rgba(255,255,255,.72);",
    "border:1px solid rgba(255,255,255,.9);word-break:break-word;}",
    "." + P + "ovchip b{font-weight:700;color:#8A7452;margin-right:4px;}",
    /* “最旧”内容：强制自然换行，绝不截断 */
    "." + P + "ovchip ." + P + "ovtxt{display:inline;max-width:100%;white-space:normal !important;",
    "word-break:break-word !important;overflow-wrap:anywhere !important;line-height:1.4 !important;}",
    "." + P + "ovquote{margin:11px 0 0;padding-top:10px;border-top:1px dashed rgba(150,132,104,.34);",
    "font-size:12px;line-height:1.7;color:#7A6A56;font-style:italic;word-break:break-word;}",
    /* ===== 夹层暗格：虚线信封，彩蛋区 ===== */
    "." + P + "secret{position:relative;box-sizing:border-box;margin-top:14px;padding:14px 15px 15px;",
    "border:1.5px dashed rgba(150,130,100,.55);border-radius:16px;",
    "background:rgba(255,252,246,.5);",
    "-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);}",
    "." + P + "secrethead{display:flex;align-items:center;gap:7px;margin:0 0 9px;",
    "font-size:12px;font-weight:800;letter-spacing:1px;color:#8A7452;}",
    "." + P + "secrethead svg{width:16px;height:16px;display:block;}",
    "." + P + "secret li{list-style:none;position:relative;margin:0 0 7px;padding-left:14px;",
    "font-size:11px;line-height:1.7;color:#93877A;word-break:break-word;}",
    "." + P + "secret li:last-child{margin-bottom:0;}",
    "." + P + "secret li::before{content:'';position:absolute;left:2px;top:7px;width:4px;height:4px;",
    "border-radius:50%;background:rgba(150,130,100,.6);}",
    "." + P + "secret ul{margin:0;padding:0;}",
    /* Loading：正在翻包… */
    "." + P + "loading{display:flex;flex-direction:column;align-items:center;justify-content:center;",
    "gap:14px;min-height:34vh;text-align:center;color:#8B7E6C;font-size:13px;letter-spacing:1px;}",
    "." + P + "spin{width:34px;height:34px;border-radius:50%;",
    "border:3px solid rgba(120,100,72,.18);border-top-color:#A98F68;",
    "animation:" + P + "spin .9s linear infinite;}",
    "@keyframes " + P + "spin{to{transform:rotate(360deg);}}",
    /* 底部：拉上包链 */
    "." + P + "zipbtn{display:block;width:100%;margin-top:18px;padding:15px;border:0;border-radius:20px;",
    "font-size:14px;font-weight:700;letter-spacing:2px;color:#555;cursor:pointer;",
    "background:linear-gradient(160deg,#EFE8DC,#E2D8C7);box-shadow:0 4px 12px rgba(96,76,52,.14);}",
    "." + P + "zipbtn:active{transform:scale(.98);}",
    /* ===== 物品详情面板：点空白处关闭 ===== */
    "." + P + "detail{position:fixed;left:0;right:0;top:0;bottom:0;display:none;align-items:flex-end;",
    "justify-content:center;padding:0 18px calc(env(safe-area-inset-bottom) + 34px);",
    "background:rgba(90,74,56,.34);z-index:60;}",
    "." + P + "detail.show{display:flex;}",
    "." + P + "panel{width:min(100%,340px);box-sizing:border-box;padding:18px;border-radius:20px;text-align:left;",
    "background:rgba(255,252,246,.96);box-shadow:0 22px 46px rgba(70,55,36,.32);}",
    "." + P + "panelhead{display:flex;align-items:center;gap:12px;}",
    "." + P + "panelico{flex:0 0 auto;width:46px;height:46px;border-radius:14px;display:flex;",
    "align-items:center;justify-content:center;color:#5A4632;background:#F2ECE1;}",
    "." + P + "panelico svg{width:28px;height:28px;display:block;}",
    "." + P + "panelname{margin:0;font-size:16px;font-weight:700;line-height:1.4;color:#4F4131;word-break:break-word;}",
    "." + P + "panelrule{height:1px;margin:14px 0 12px;background:#EDE6DA;}",
    "." + P + "panelnote{margin:0;font-size:13px;line-height:1.75;color:#6B5A44;word-break:break-word;}",
    /* 详情里的附加字段：物品状态 / 放进去的时间 */
    "." + P + "panelmeta{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;}",
    "." + P + "panelchip{box-sizing:border-box;padding:5px 10px;border-radius:10px;font-size:11px;",
    "line-height:1.5;color:#6E5F4C;background:#F4EEE3;word-break:break-word;}",
    "." + P + "panelchip b{font-weight:700;color:#9A8258;margin-right:4px;}"
  ].join("\n");

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- 页面骨架：只要这两个并排的 div ---------- */
  function shellHTML() {
    return (
      '<div class="' + P + 'wrap">' +

      // 0. 右上角：重新翻包（刷新）
      '<div class="' + P + 'tools"><button type="button" class="' + P + 'refresh" id="taBagRefresh" aria-label="重新翻包">' + REFRESH_SVG + "</button></div>" +

      // 1. 闭合的包包（初始显示）
      '<div class="' + P + 'closed" id="ta-bag-closed">' +
      '<div class="' + P + 'handle"></div>' +
      '<div class="' + P + 'case">' +
      '<span class="' + P + 'zipline"></span>' +
      '<span class="' + P + 'puller"></span>' +
      '<span class="' + P + 'clasp"></span>' +
      '<span class="' + P + 'tip">点击包包打开</span>' +
      "</div></div>" +

      // 2. 展开的物品（初始隐藏）：stage 居中 + lining 包内衬
      '<div class="' + P + 'opened" id="ta-bag-opened">' +
      '<div class="' + P + 'stage">' +
      '<div class="' + P + 'overview" id="taBagOverview"></div>' +
      '<p class="' + P + 'sub">包包里的东西</p>' +
      '<div class="' + P + 'lining"><div class="' + P + 'grid" id="taBagGrid"></div></div>' +
      '<div class="' + P + 'secret" id="taBagSecret"></div>' +
      "</div>" +
      '<button type="button" class="' + P + 'zipbtn" id="taBagZip">拉上包链</button>' +
      "</div>" +

      // 详情面板（默认隐藏，点空白处关闭）
      '<div class="' + P + 'detail" id="taBagDetail"></div>' +
      "</div>"
    );
  }

  /* ---------- 包包概览：款式 / 年限 / 最旧物品 / 一句感慨 ---------- */
  var BAG_SVG = SVG_OPEN +
    '<path d="M4.4 8.6h15.2l-1.2 11.2a1.8 1.8 0 0 1-1.8 1.6H7.4a1.8 1.8 0 0 1-1.8-1.6z"/>' +
    '<path d="M8.8 8.6V6.8a3.2 3.2 0 0 1 6.4 0v1.8"/>' + "</svg>";
  var MAIL_SVG = SVG_OPEN +
    '<rect x="3.2" y="5.6" width="17.6" height="12.8" rx="2.2"/>' +
    '<path d="M3.6 6.6 12 13l8.4-6.4"/>' + "</svg>";
  /* 刷新图标：极简线条圆弧 + 箭头 */
  var REFRESH_SVG = SVG_OPEN +
    '<path d="M20 12a8 8 0 1 1-2.6-5.9"/>' +
    '<path d="M20.4 4.2v4.4h-4.4"/>' + "</svg>";

  function renderOverview() {
    var el = find("taBagOverview");
    if (!el) return;
    var b = (DATA && DATA.bag) || {};
    var chips = [];
    if (b.years) chips.push('<span class="' + P + 'ovchip"><b>用了</b>' + esc(b.years) + "</span>");
    if (b.oldest) chips.push('<span class="' + P + 'ovchip"><b>最旧</b><span class="' + P + 'ovtxt">' + esc(b.oldest) + "</span></span>");
    chips.push('<span class="' + P + 'ovchip"><b>物品</b>' + ITEMS.length + " 件</span>");
    el.innerHTML =
      '<div class="' + P + 'ovhead"><span class="' + P + 'ovico">' + BAG_SVG + "</span>" +
      '<p class="' + P + 'ovname">' + esc(b.name || "一只说不上名字的旧包") + "</p></div>" +
      '<div class="' + P + 'ovmeta">' + chips.join("") + "</div>" +
      (b.quote ? '<p class="' + P + 'ovquote">“' + esc(b.quote) + '”</p>' : "");
  }

  /* ---------- 夹层暗格：虚线信封 + 灰色小字彩蛋 ---------- */
  function renderSecret() {
    var el = find("taBagSecret");
    if (!el) return;
    var list = (DATA && Array.isArray(DATA.secret)) ? DATA.secret.filter(function (t) { return t; }) : [];
    if (!list.length) { el.style.display = "none"; el.innerHTML = ""; return; }
    el.style.display = "block";
    // 夹层彩蛋：用可换行的 span 包裹，避免长句被截断
    el.innerHTML =
      '<p class="' + P + 'secrethead">' + MAIL_SVG + "包的夹层</p><ul>" +
      list.map(function (t) { return "<li><span class=\"" + P + "ovtxt\">" + esc(t) + "</span></li>"; }).join("") + "</ul>";
  }

  /* ---------- 渲染整包：概览 + 物品 + 夹层 ---------- */
  function renderAll() {
    ITEMS = (DATA && Array.isArray(DATA.items) && DATA.items.length) ? DATA.items : FALLBACK.items;
    renderOverview();
    renderItems(ITEMS);
    renderSecret();
  }

  /* ---------- 渲染物品卡片（两列网格，文字允许换行，绝不截断）---------- */
  function renderItems(list) {
    var grid = find("taBagGrid");
    if (!grid) return;
    grid.innerHTML = list.map(function (it, i) {
      var c = catOf(it.category);
      return '<div class="ta-bag-card" data-idx="' + i + '">' +
        '<span class="ta-bag-tag ' + c + '">' + CATS[c].label + "</span>" +
        '<span class="ta-bag-ico">' + iconSVG(it.icon) + "</span>" +
        "<b>" + esc(it.name) + "</b>" +
        "<small>" + esc(it.note) + "</small></div>";
    }).join("");
  }

  function renderLoading() {
    var grid = find("taBagGrid");
    if (!grid) return;
    grid.innerHTML = '<div class="' + P + 'loading" style="grid-column:1/-1">' +
      '<span class="' + P + 'spin"></span>正在翻包…</div>';
  }

  var root = null, closedEl = null, openedEl = null, detail = null, zip = null, refreshBtn = null;
  var picked = -1;      // 当前放大的物品下标，-1 表示没有

  function find(id) { return document.getElementById(id); }

  /* ---------- 极简逻辑：只切 display，不用 opacity / transform 动画 ---------- */
  function openTaBag() {
    if (!closedEl || !openedEl) return;
    closedEl.style.display = "none";
    openedEl.style.display = "block";
    ensureItems();
  }

  function closeTaBag() {
    hideDetail();
    picked = -1;
    markPicked();
    if (!closedEl || !openedEl) return;
    closedEl.style.display = "flex";
    openedEl.style.display = "none";
  }

  // 全局函数（内联 onclick 也能用）
  window.openTaBag = openTaBag;
  window.closeTaBag = closeTaBag;

  /* ================= AI 生成包内物品 =================
     任何环节出错（未配接口 / 网络 / 格式）都退回 FALLBACK 整包数据，绝不白屏。 */

  function appState() {
    try { return (window.App && window.App.state) || null; } catch (e) { return null; }
  }

  // 当前角儿：优先最近聊过的联系人，没有再退回全局人设名
  function charName() {
    var s = appState();
    if (!s) return "TA";
    try {
      var arr = Array.isArray(s.contacts) ? s.contacts.filter(function (c) { return c && (c.id || c.name); }) : [];
      if (arr.length) {
        var c = arr.slice().sort(function (a, b) { return (Number(b.lastTs) || 0) - (Number(a.lastTs) || 0); })[0];
        if (window.App && window.App.contactName) return window.App.contactName(c);
        if (c.name) return c.name;
      }
    } catch (e) { }
    return (s.persona && s.persona.name) || "TA";
  }

  // 把角色相关的人设资料拼成一段背景（人设卡 + 世界观 + 用户称呼）
  function charContext() {
    var s = appState();
    if (!s) return "";
    var parts = [];
    try {
      var cards = Array.isArray(s.personaCards) ? s.personaCards : [];
      cards.slice(0, 4).forEach(function (c) {
        var t = String((c && c.title) || "") + "：" + String((c && c.content) || "");
        if (t.replace(/^：/, "").trim()) parts.push(t.slice(0, 400));
      });
      var wb = Array.isArray(s.worldbook) ? s.worldbook.filter(function (w) { return w && w.content; }) : [];
      wb.slice(0, 3).forEach(function (w) { parts.push(String(w.title || "") + "：" + String(w.content).slice(0, 300)); });
      var callUser = (s.persona && s.persona.callUser) || "";
      if (callUser) parts.push("用户（我）平时被叫作：“" + callUser + "”");
    } catch (e) { }
    return parts.join("\n").slice(0, 2400);
  }

  /* 用户（User）人设：优先复用全局 AI.userPersonaBlock（含绑定的“关于你”卡），没加载时退回本地字段 */
  function userContext() {
    var s = appState();
    if (!s) return "";
    var out = "";
    try {
      if (window.AI && typeof window.AI.userPersonaBlock === "function") out = String(window.AI.userPersonaBlock(s) || "");
    } catch (e) { }
    if (!out) {
      var u = s.userProfile || {};
      var labels = [["name", "名字"], ["nickname", "他对你的昵称"], ["gender", "性别"], ["age", "年龄"],
        ["occupation", "上学/工作"], ["personality", "性格"], ["likes", "喜欢"],
        ["dislikes", "讨厌"], ["taboos", "要避开的话题/雷区"], ["extra", "补充设定"]];
      out = labels.map(function (x) {
        var v = String(u[x[0]] || "").trim();
        return v ? "- " + x[1] + "：" + v : "";
      }).filter(Boolean).join("\n").slice(0, 1200);
    }
    return String(out || "").slice(0, 2000);
  }

  /* AI 内容质量红线：阶层/身份必须一致，且严禁特工、病娇、犯罪类物品 */
  var PROMPT_RULES =
    "【极端重要的双重底线约束（违反即失败）】：\n" +
    "1. **贴合身份**：包里的物品必须100%符合你的【身份、地位、财富阶层和职业】。比如，如果你是豪门少爷、霸总或高阶级人士，包里绝不可能出现“公司配的破旧电脑”、“廉价U盘”、“打工人的打卡机”等掉价或违和的物品！\n" +
    "2. **用户避雷（绝对红线）**：你非常爱用户，所以你包里带的东西**绝对不能出现用户讨厌、反感或过敏的任何物品**！比如用户讨厌水蜜桃，你就绝对不能生成带有水蜜桃味道、水蜜桃图案的东西！如果物品和用户有关，必须是用户极其喜欢的。\n" +
    "3. 物品应体现你的阶层品味，或与用户的特殊羁绊（如：定制的特殊物件、某次高级场合的门票、你用来哄用户的小玩意）。\n" +
    "4. 严禁生成任何犯罪、病娇、偷窥、特工、违法或危险物品（绝对不能出现窃听器、战术刀、镇静剂、锁芯、门禁卡、追踪器、录音笔等）。你是一个正常的人类伴侣！\n" +
    "5. 备注（note）必须像你本人在说话，简短（15字左右），温暖、接地气，不要像说明书，最好能体现出你对用户喜好的在意，绝对不要写“进行安防布控”、“物理排除潜在威胁”这种生硬的词。\n" +
    "6. “奇怪”(weird) 的分类里，请写真实人类会有的小瘾好（比如：一个没用的旧盲盒、一张不知道哪年的电影票根）。\n" +
    "7. 夹层彩蛋（secretCompartment）必须是真实的、甚至有点好笑的日常小物件（比如：一只找不到另一只的耳钉、一包过期了没舍得扔的纸巾、你随手画的丑小猫）。严禁写偷拍照片、监控、备用钥匙、定位器！\n\n";

  /* 正确范例：告诉模型什么才是真正的高级感 */
  var PROMPT_EXAMPLE =
    "【正确范例（参考这种语气，不要拄袭内容）】：\n" +
    "{\n  \"items\": [\n" +
    "    {\"category\": \"work\", \"name\": \"降噪耳机\", \"note\": \"地铁上太吵，习惯戴着，其实没放音乐。\"},\n" +
    "    {\"category\": \"romance\", \"name\": \"草莓味润唇膏\", \"note\": \"你上次说喜欢这个味道，我就一直买。\"},\n" +
    "    {\"category\": \"weird\", \"name\": \"一张旧电影票\", \"note\": \"第一次约你看的电影，字都磨没了。\"}\n" +
    "  ]\n}\n\n";

  function buildPrompt(name) {
    var ctx = charContext();
    var up = userContext();
    var head = "你现在是【" + name + "】。你的核心人设是：" + (ctx || "（未提供人设资料，按普通人类伴侣处理）") + "。\n"
      + "现在用户正在翻你的包。用户的人设是：" + (up || "（未提供用户人设，只避开常见雷区）") + "。\n"
      + "请结合你们两个人的设定，生成你包里会带的物品（5-8 件，必须同时涵盖工作 work、与用户相关的私密 romance、奇怪的小东西 weird）。\n"
      + "严禁使用口红、车钥匙等通用词汇（除非极其符合人设）。\n\n"
      + PROMPT_RULES
      + PROMPT_EXAMPLE
      + "【输出格式】请严格返回纯 JSON（不要 markdown 标记）：\n"
      + "{\n  \"bagName\": \"包包的款式（符合你的阶层，如：某高奢定制托特包）\",\n  \"bagYears\": \"用了多久\",\n  \"bagQuote\": \"一句符合你人设的感慨\",\n"
      + "  \"oldestItem\": \"包里最旧的一件东西是什么（完整描述，简短）\",\n  \"items\": [\n"
      + "    {\"icon\": \"phone|book|key|game|food|potion|glasses|weapon|card|other\", \"name\": \"物品名称\","
      + " \"note\": \"备注，最好能体现出你对用户喜好的在意\", \"category\": \"work|romance|weird\","
      + " \"status\": \"常带|备用|紧急情况用\", \"time\": \"什么时候放进去的\"}\n  ],\n"
      + "  \"secretCompartment\": [\"夹层里的秘密物件1\", \"夹层里的秘密物件2\"]\n}";
    return head;
  }

  // 洗一道模型输出：剥 markdown 围栏，取第一个 { 到最后一个 }
  function extractJSON(text) {
    var s = String(text || "").replace(/```(?:json)?/gi, "").replace(/```/g, "").trim();
    var a = s.indexOf("{"), b = s.lastIndexOf("}");
    if (a < 0 || b <= a) throw new Error("没找到 JSON");
    return s.slice(a, b + 1);
  }

  // 解析 + 归一化：任何字段缺失都用安全默认，绝不抛错；物品不足 2 件视为失败
  function parseBag(raw) {
    var obj = JSON.parse(extractJSON(raw));
    var list = Array.isArray(obj && obj.items) ? obj.items : (Array.isArray(obj) ? obj : []);
    var items = [];
    for (var i = 0; i < list.length && items.length < 10; i++) {
      var it = list[i];
      if (!it || typeof it !== "object") continue;
      var name = String(it.name || "").trim();
      if (!name) continue;
      items.push({
        icon: String(it.icon || "other").trim().toLowerCase(),
        name: name.slice(0, 24),
        note: String(it.note || "").trim().slice(0, 40),
        category: catOf(it.category),
        status: String(it.status || "").trim().slice(0, 10),
        time: String(it.time || "").trim().slice(0, 16)
      });
    }
    if (items.length < 2) throw new Error("物品数量不足");

    var b = (obj.bag && typeof obj.bag === "object") ? obj.bag : {};
    var oldest = firstText(obj.oldestItem, b.oldest, obj.oldest, b.oldestItem);
    return {
      bag: {
        name: firstText(obj.bagName, b.name).slice(0, 30),
        years: firstText(obj.bagYears, b.years).slice(0, 16),
        oldest: oldest.slice(0, 20),
        quote: firstText(obj.bagQuote, b.quote).slice(0, 40)
      },
      items: items,
      secret: (Array.isArray(obj.secretCompartment) ? obj.secretCompartment :
        (Array.isArray(obj.secret) ? obj.secret : [])).slice(0, 5).map(function (t) {
          return String(t == null ? "" : t).trim().slice(0, 60);
        }).filter(function (t) { return t; })
    };
  }

  function firstText() {
    for (var i = 0; i < arguments.length; i++) {
      var t = String(arguments[i] == null ? "" : arguments[i]).trim();
      if (t) return t;
    }
    return "";
  }

  // 自己发一次 OpenAI 兼容请求（复用宿主接口配置），失败抛错由调用方兑底
  function requestItems(prompt) {
    var s = appState();
    var api = (s && s.api) || {};
    var endpoint = String(api.endpoint || "").trim();
    var model = String(api.model || "").trim();
    var key = String(api.key || "").trim();
    if (!endpoint || !model || !key) return Promise.reject(new Error("接口未配置"));
    if (window.AI && window.AI.normalizeEndpoint) endpoint = window.AI.normalizeEndpoint(endpoint);

    var body = {
      model: model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.9
    };
    var ctrl = null, timer = null;
    try { ctrl = new AbortController(); timer = setTimeout(function () { ctrl.abort(); }, 45000); } catch (e) { }

    return fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (!res.ok) return res.text().then(function (t) { throw new Error("接口返回 " + res.status); });
      return res.json();
    }).then(function (data) {
      var choice = data && data.choices && data.choices[0];
      var text = (choice && choice.message && choice.message.content) || (choice && choice.text) ||
        (data && data.message && data.message.content) || "";
      if (!String(text).trim()) throw new Error("接口返回内容为空");
      return text;
    }).then(function (text) {
      if (timer) clearTimeout(timer);
      return parseBag(text);
    }, function (e) {
      if (timer) clearTimeout(timer);
      throw e;
    });
  }

  /* ---------- 重新翻包：清空已有包数据，立刻重新拉一次 AI ---------- */
  function setBusy(on) {
    var btn = root && find("taBagRefresh");
    if (!btn) return;
    if (on) btn.classList.add("busy");
    else btn.classList.remove("busy");
  }

  function refreshBag() {
    if (aiLoading) return;
    // 1) 清空当前生成的包内容与缓存（模块变量 + 可能存在的 localStorage 残留）
    aiData = null;
    DATA = FALLBACK;
    ITEMS = FALLBACK.items;
    picked = -1;
    try { localStorage.removeItem(BAG_LS_KEY); } catch (e) { }
    hideDetail();
    // 2) 处于闭合态时直接翻开，保证能看到新内容
    if (closedEl && openedEl) {
      if (closedEl.style.display !== "none") { closedEl.style.display = "none"; openedEl.style.display = "block"; }
    }
    // 3) 立刻重新调用大模型，重新渲染
    setBusy(true);
    ensureItems();
  }

  /* ---------- 点开包包时拉一次 AI；已有数据直接渲染 ---------- */
  function ensureItems() {
    if (aiData) { DATA = aiData; renderAll(); setBusy(false); return; }
    if (aiLoading) return;
    var name = charName();
    // 没配接口：不转圈，直接上兜底数据
    var api = ((appState() || {}).api) || {};
    if (!api.endpoint || !api.model || !api.key) {
      aiLoading = false;
      DATA = FALLBACK; renderAll(); setBusy(false); return;
    }

    aiLoading = true;
    renderLoading();
    requestItems(buildPrompt(name)).then(function (data) {
      aiLoading = false;
      setBusy(false);
      aiData = data;
      DATA = data;
      try { localStorage.setItem(BAG_LS_KEY, JSON.stringify(data)); } catch (e) { }
      if (openedEl && openedEl.style.display !== "none") { picked = -1; renderAll(); }
    }).catch(function (err) {
      aiLoading = false;
      setBusy(false);
      try { console.warn("[ta-bag] AI 生成失败，退回默认包包数据", err); } catch (e) { }
      DATA = FALLBACK;
      if (openedEl && openedEl.style.display !== "none") { picked = -1; renderAll(); }
    });
  }

  /* ---------- 物品详情：名称 / 备注 / 状态 / 放进去的时间 ---------- */
  function showDetail(idx) {
    if (!detail) return;
    var it = ITEMS[idx];
    if (!it) return;
    picked = idx;
    var chips = [];
    var c = catOf(it.category);
    chips.push('<span class="' + P + 'panelchip"><b>分类</b>' + CATS[c].label + "</span>");
    if (it.status) chips.push('<span class="' + P + 'panelchip"><b>状态</b>' + esc(it.status) + "</span>");
    if (it.time) chips.push('<span class="' + P + 'panelchip"><b>存放</b>' + esc(it.time) + "</span>");
    detail.innerHTML =
      '<div class="' + P + 'panel">' +
      '<div class="' + P + 'panelhead">' +
      '<span class="' + P + 'panelico">' + iconSVG(it.icon) + "</span>" +
      '<p class="' + P + 'panelname">' + esc(it.name) + "</p></div>" +
      '<div class="' + P + 'panelrule"></div>' +
      '<p class="' + P + 'panelnote">' + esc(it.note) + "</p>" +
      '<div class="' + P + 'panelmeta">' + chips.join("") + "</div>" +
      "</div>";
    detail.classList.add("show");
    markPicked();
  }

  function hideDetail() {
    if (!detail) return;
    detail.classList.remove("show");
    detail.innerHTML = "";
  }

  function markPicked() {
    if (!root) return;
    var nodes = root.querySelectorAll(".ta-bag-card");
    for (var i = 0; i < nodes.length; i++) {
      if (i === picked) nodes[i].classList.add("picked");
      else nodes[i].classList.remove("picked");
    }
  }

  /* ---------- 事件 ---------- */
  function onTap(ev) {
    // 详情面板：点卡片以外的空白处关闭
    if (detail && detail.classList.contains("show")) {
      var panel = ev.target && ev.target.closest ? ev.target.closest("." + P + "panel") : null;
      if (!panel) { picked = -1; hideDetail(); markPicked(); }
      return;
    }
    // 点物品卡片：放大 + 弹详情
    var card = ev.target && ev.target.closest ? ev.target.closest(".ta-bag-card") : null;
    if (card) { showDetail(Number(card.getAttribute("data-idx"))); return; }
    // 点闭合的包包：翻开
    if (closedEl && closedEl.style.display !== "none" && closedEl.contains(ev.target)) openTaBag();
  }

  function render(body, api) {
    injectStyle();
    root = document.createElement("div");
    root.innerHTML = shellHTML();
    body.innerHTML = "";
    body.classList.add(P + "body");
    body.appendChild(root);

    closedEl = find("ta-bag-closed");
    openedEl = find("ta-bag-opened");
    detail = find("taBagDetail");
    zip = find("taBagZip");
    refreshBtn = find("taBagRefresh");
    picked = -1;

    // 已有 AI 数据直接摆好；否则先放兜底数据，保证展开瞬间不空屏
    if (aiData) { DATA = aiData; }
    else { DATA = FALLBACK; }
    renderAll();

    // 双保险：内联 onclick 与 addEventListener 都绑上，避免“点了没反应”
    if (closedEl) closedEl.onclick = openTaBag;
    if (zip) zip.onclick = function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); closeTaBag(); };
    if (refreshBtn) refreshBtn.onclick = function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); refreshBag(); };
    root.addEventListener("click", onTap);

    // 自动化验证入口：直接渲染本模块
    window.TaBag = {
      open: function () { render(body, api); return true; },
      openBag: openTaBag,
      closeBag: closeTaBag,
      showDetail: showDetail,
      hideDetail: hideDetail,
      reload: function () { aiData = null; aiLoading = false; return true; }
    };
  }

  function unmount() {
    window.TaBag = null;
    window.openTaBag = null;
    window.closeTaBag = null;
    if (root && root.parentNode) root.parentNode.removeChild(root);
    root = closedEl = openedEl = detail = zip = refreshBtn = null;
    picked = -1;
  }

  window.AppViews = window.AppViews || {};
  window.AppViews["ta-bag"] = {
    title: "翻TA的包",
    render: render,
    mount: render,
    unmount: unmount,
    teardown: unmount
  };
})();
