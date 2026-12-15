/* TA的卡包 · 浅色实体皮革卡包（自包含：CSS 注入 + innerHTML + 交互 + AI 生成卡面）
   所有样式类名锁定 ta-card-* 前缀，不污染全局；
   卡片数据由 window.AI.generateNoteReply 按当前 Char 人设生成，失败时回退到 FALLBACK 假卡。 */
(function () {
  "use strict";

  var P = "ta-card-";
  var STYLE_ID = "ta-card-style";

  /* ---------- 兜底数据：仅在接口失败 / JSON 解析报错时使用 ----------
     结构与 AI 返回的完整 JSON 完全一致：stats / cards / special / timeline / easterEggs */
  var FALLBACK = {
    stats: { total: 6, oldestYear: "2019", location: "重庆" },
    cards: [
      {
        id: "canteen", type: "food", name: "食堂会员卡", last4: "8321", chip: "¥",
        balance: "128.50", holder: "LIN Y. M.", issuer: "第三食堂 · 会员储值",
        since: "2023-09-01", exp: "09/28",
        reason: "他几乎每天都在第三食堂吃饭，办这张卡是因为打饭窗口刷卡打九折。",
        note: "卡面有点磨白了，但他一直没换。",
        theme: "blue", color: "#dbeafe"
      },
      {
        id: "cake", type: "food", name: "甜品蛋糕卡", last4: "4407", chip: "¥",
        balance: "86.00", holder: "LIN Y. M.", issuer: "半糖烘焙 · 储值",
        since: "2024-02-14", exp: "02/29",
        reason: "你说想吃草莓蛋糕的那天，他默默去楼下办了这张储值卡。",
        note: "余额只够一个六寸的，他打算攒够再叫你。",
        theme: "pink", color: "#ffe3ec"
      },
      {
        id: "vinyl", type: "movie", name: "黑胶唱片店会员卡", last4: "7118", chip: "M",
        balance: "312.00", holder: "LIN Y. M.", issuer: "旧声唱片 · 会员",
        since: "2021-05-20", exp: "05/31",
        reason: "老板允许他每周去试听一次，久而久之成了固定去处。",
        note: "里面存着他准备送你那张唱片的钱。",
        theme: "blue", color: "#e5e0f5"
      },
      {
        id: "gym", type: "fitness", name: "健身房年卡", last4: "2066", chip: "G",
        balance: "0.00", holder: "LIN Y. M.", issuer: "铁与汗 · 年卡",
        since: "2023-01-02", exp: "01/01",
        reason: "新年第一天立的誓，办完卡去了两次。",
        note: "他一直说等忙完这阵就去。",
        theme: "gray", color: "#e6ece6"
      },
      {
        id: "bus", type: "bank", name: "公交联名卡", last4: "0312", chip: "B",
        balance: "42.50", holder: "LIN Y. M.", issuer: "城市通 · 联名",
        since: "2019-09-09", exp: "12/30",
        reason: "大一入学时学校统一办的，一直没注销。",
        note: "刷卡记录里全是去你那边的线路。",
        theme: "blue", color: "#dbeafe"
      },
      {
        id: "odd", type: "weird", name: "奇怪的卡", last4: "0000", chip: "??",
        balance: "0.00", holder: "UNKNOWN", issuer: "?? · 无发行记录",
        since: "未知", exp: "--/--",
        reason: "这张卡出现在他钱包最深处，没有办卡理由，也没有人知道来源。",
        note: "卡号末四位是 0000，系统里查不到任何记录。",
        theme: "gray", color: "#e9eaec"
      }
    ],
    special: [
      { title: "余额最多", name: "黑胶唱片店会员卡", desc: "攒了三年没舍得花，因为要买的那张唱片一直没等到合适的时机。" },
      { title: "最旧的一张", name: "公交联名卡", desc: "2019 年入学办的，早就用不上了，但卡面上还有当时的照片。" },
      { title: "停用没扔", name: "健身房年卡", desc: "过期两年了还夹在钱包里，他说留着当个提醒。" }
    ],
    timeline: [
      { year: "2024", event: "办了甜品蛋糕卡", note: "你说想吃草莓蛋糕的第二天。" },
      { year: "2023", event: "办了健身房年卡", note: "新年第一天立的誓，去了两次。" },
      { year: "2023", event: "食堂会员卡续了第三次", note: "打饭阿姨都认识他了。" },
      { year: "2021", event: "办黑胶唱片店会员", note: "老板允许他每周去试听一次。" },
      { year: "2019", event: "学校统一办公交联名卡", note: "卡面照片是他最不想被人看到的一张。" }
    ],
    easterEggs: [
      "夹层里有一张正面朝下的卡，看不清卡面。",
      "公交卡背面用铅笔记着一串数字，像是某个门牌号。",
      "健身房合同的签名处，多写了一个人的名字缩写。"
    ]
  };

  /* 当前展示的数据：AI 生成成功后整体替换，失败时保持兜底数据 */
  var DATA = FALLBACK;
  var loading = false;
  var reqSeq = 0;

  /* ---------- CSS 注入字符串 ---------- */
  var CSS = [
    "." + P + "body{padding:0 !important;overflow:hidden;}",
    "." + P + "wrap{position:absolute;inset:0;display:flex;flex-direction:column;overflow:hidden;",
    "background:radial-gradient(120% 90% at 50% 0%,#faf6ef 0%,#f1e9dc 55%,#e7dccb 100%);",
    "font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;-webkit-tap-highlight-color:transparent;}",
    "." + P + "head{flex:0 0 auto;display:flex;align-items:center;gap:10px;",
    /* 避让宿主模拟状态栏 + 灵动岛（.status-bar 绝对定位覆盖在页面层上方，约 safe-area + 40px） */
    "padding:calc(env(safe-area-inset-top) + 56px) 16px 6px !important;}",
    "." + P + "back{flex:0 0 auto;display:flex;align-items:center;justify-content:center;",
    "width:30px;height:30px;margin-left:-4px;padding:0;border:0;border-radius:50%;",
    "background:rgba(255,255,255,.55);box-shadow:inset 0 1px 2px rgba(140,115,80,.22);",
    "color:#6b543a;cursor:pointer;-webkit-tap-highlight-color:transparent;}",
    "." + P + "back:active{transform:scale(.9);}",
    "." + P + "back svg{width:17px;height:17px;display:block;}",
    "." + P + "title{font-size:17px;font-weight:700;color:#5a4a38;letter-spacing:1px;}",
    "." + P + "hint{font-size:12px;color:#a08a70;margin-left:auto;}",
    /* 顶部概览条：极简毛玻璃统计栏 */
    "." + P + "stats{flex:0 0 auto;display:flex;gap:8px;padding:2px 16px 4px;}",
    "." + P + "stat{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;gap:2px;",
    "padding:7px 4px;border-radius:12px;background:rgba(255,255,255,.5);",
    "box-shadow:inset 0 1px 2px rgba(255,255,255,.8),0 3px 8px rgba(140,115,80,.10);}",
    "." + P + "stat b{font-size:13px;font-weight:800;color:#5a4a38;letter-spacing:.5px;",
    "max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;}",
    "." + P + "stat i{font-style:normal;font-size:9px;letter-spacing:1px;color:#a08a70;}",
    "." + P + "flow{flex:1 1 auto;display:flex;flex-direction:column;min-height:0;",
    "overflow-y:auto;overflow-x:hidden;scrollbar-width:none;-webkit-overflow-scrolling:touch;}",
    "." + P + "flow::-webkit-scrollbar{display:none;}",
    /* 舞台：闭合态居中占位；展开态改为自然高度，不再与下方信息流重叠 */
    "." + P + "stage{flex:0 0 auto;position:relative;display:flex;align-items:center;justify-content:center;",
    "padding:10px 16px;min-height:0;}",
    "." + P + "wrap.open ." + P + "stage{flex:0 0 auto;align-items:flex-start;padding:6px 16px 2px;}",
    /* 闭合态：皮革钱包（宽度用 % 基准，避免 flex 压扁后仍按 vw 撑高溢出） */
    "." + P + "wallet{position:relative;width:min(78%,320px);aspect-ratio:1.55/1;border:0;",
    "border-radius:20px;cursor:pointer;transform-style:preserve-3d;}",
    "." + P + "wallet::before{content:'';position:absolute;inset:0;border-radius:20px;",
    "background:linear-gradient(155deg,#e8d9bd 0%,#dcc9a6 42%,#cdb88f 100%);",
    "box-shadow:0 18px 34px rgba(96,72,44,.32),inset 0 2px 3px rgba(255,255,255,.75),inset 0 -8px 16px rgba(120,92,58,.28);}",
    /* 微鼓弧度 */
    "." + P + "wallet::after{content:'';position:absolute;left:6%;right:6%;top:8%;height:34%;border-radius:50%;",
    "background:linear-gradient(180deg,rgba(255,255,255,.5),rgba(255,255,255,0));pointer-events:none;}",
    /* 白色缝线 */
    "." + P + "stitch{position:absolute;inset:9px;border:2px dashed rgba(255,255,255,.85);border-radius:14px;",
    "pointer-events:none;}",
    /* 极简搭扣 */
    "." + P + "clasp{position:absolute;right:-6px;top:50%;transform:translateY(-50%);width:34px;height:52px;",
    "border-radius:10px 14px 14px 10px;background:linear-gradient(160deg,#f3e7cf,#d9c49c);",
    "box-shadow:0 4px 10px rgba(90,68,40,.35),inset 0 1px 2px rgba(255,255,255,.8);pointer-events:none;}",
    "." + P + "clasp::after{content:'';position:absolute;left:9px;top:50%;transform:translateY(-50%);",
    "width:12px;height:12px;border-radius:50%;background:#b9a179;box-shadow:inset 0 1px 2px rgba(0,0,0,.3);}",
    "." + P + "walletlabel{position:absolute;left:22px;bottom:18px;font-size:12px;letter-spacing:3px;",
    "color:rgba(105,80,52,.7);font-weight:600;pointer-events:none;}",
    /* 翻开后的钱包（书本式左右展开）：自然高度，不再用百分比高度依赖父容器 */
    "." + P + "wallet.open{width:min(94%,560px);aspect-ratio:auto;height:clamp(300px,46vh,420px);cursor:default;}",
    "." + P + "wallet.open::after{display:none;}",
    "." + P + "wallet.open ." + P + "clasp{opacity:0;transition:opacity .2s;}",
    "." + P + "wallet.open ." + P + "walletlabel{opacity:0;transition:opacity .2s;}",
    /* 封面页（翻开后向左折过去） */
    "." + P + "cover{position:absolute;inset:0;border-radius:20px;transform-origin:left center;",
    "transition:transform .4s cubic-bezier(.4,.1,.2,1),opacity .4s;backface-visibility:hidden;",
    "background:linear-gradient(155deg,#e8d9bd 0%,#dcc9a6 42%,#cdb88f 100%);",
    "box-shadow:0 18px 34px rgba(96,72,44,.32),inset 0 2px 3px rgba(255,255,255,.75);}",
    "." + P + "wallet.open ." + P + "cover{transform:rotateY(-158deg);opacity:.96;}",
    "." + P + "wallet.open ." + P + "stitch{opacity:0;transition:opacity .25s;}",
    /* 内衬 */
    "." + P + "inner{position:absolute;inset:0;border-radius:20px;overflow:hidden;",
    "background:linear-gradient(170deg,#efeae2 0%,#e2ddd4 60%,#d8d2c8 100%);",
    "box-shadow:inset 0 3px 10px rgba(110,100,86,.35),inset 0 -6px 14px rgba(110,100,86,.2);}",
    "." + P + "inner::before{content:'';position:absolute;left:50%;top:6%;bottom:6%;width:2px;",
    "transform:translateX(-50%);background:linear-gradient(180deg,rgba(150,138,120,.05),rgba(150,138,120,.35),rgba(150,138,120,.05));}",
    /* 卡槽：卡片数量由 AI 决定，这里用通用层叠规则；卡片多时允许上下滑动 */
    "." + P + "slots{position:absolute;inset:12px 16px 54px;display:flex;align-items:flex-end;",
    "justify-content:center;gap:0;overflow-y:auto;overflow-x:hidden;",
    "scrollbar-width:none;-webkit-overflow-scrolling:touch;}",
    "." + P + "slots::-webkit-scrollbar{display:none;}",
    "." + P + "slot{position:relative;width:64%;max-width:300px;flex:0 0 auto;}",
    "." + P + "slot:nth-child(n+2){margin-left:-14%;margin-top:-16%;}",
    /* 卡片 */
    "." + P + "card{position:relative;width:100%;aspect-ratio:1.62/1;border-radius:14px;cursor:pointer;",
    "transform:translateY(26%) rotate(-1.2deg);transition:transform .38s cubic-bezier(.34,1.3,.5,1),box-shadow .3s;",
    "box-shadow:0 8px 18px rgba(80,70,55,.28),inset 0 1px 2px rgba(255,255,255,.8);",
    "padding:12px 14px;box-sizing:border-box;color:#4a4034;overflow:hidden;}",
    "." + P + "slot:nth-child(2) ." + P + "card{transform:translateY(14%) rotate(1.4deg);}",
    "." + P + "slot:nth-child(3) ." + P + "card{transform:translateY(9%) rotate(-.6deg);}",
    "." + P + "slot:nth-child(n+4) ." + P + "card{transform:translateY(6%) rotate(1deg);}",
    "." + P + "card.pulled{transform:translateY(-58%) rotate(-3deg) scale(1.06);z-index:6;",
    "box-shadow:0 22px 44px rgba(70,58,42,.42);}",
    /* 三种兜底浅色卡面（AI 卡走内联 color） */
    "." + P + "card.t-blue{background:linear-gradient(140deg,#dbeafe 0%,#bcd7f5 55%,#a5c8ee 100%);}",
    "." + P + "card.t-pink{background:linear-gradient(140deg,#ffe3ec 0%,#f8c8d8 55%,#f0b4c8 100%);}",
    "." + P + "card.t-gray{background:linear-gradient(140deg,#e9eaec 0%,#d3d6da 55%,#c2c6cb 100%);}",
    /* 卡面元素 */
    /* 卡面顶部行：首字母色块 + 卡名（露出的上半截就能看清） */
    "." + P + "ctop{position:absolute;left:14px;right:12px;top:12px;display:flex;align-items:center;gap:9px;}",
    "." + P + "clogo{flex:0 0 auto;width:30px;height:30px;border-radius:9px;background:rgba(255,255,255,.75);",
    "display:flex;align-items:center;justify-content:center;font-weight:800;font-size:14px;color:#6b5a44;",
    "box-shadow:inset 0 1px 2px rgba(0,0,0,.12);}",
    "." + P + "cname{flex:1 1 auto;min-width:0;font-size:13px;font-weight:700;letter-spacing:.5px;line-height:1.3;",
    "overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;}",
    "." + P + "cchip{position:absolute;left:14px;bottom:34px;width:30px;height:22px;border-radius:5px;",
    "background:linear-gradient(140deg,#f2df9a,#d8bd6e);box-shadow:inset 0 0 0 1px rgba(140,110,50,.4);}",
    "." + P + "cchip::after{content:'';position:absolute;inset:5px 8px;",
    "border-left:1px solid rgba(140,110,50,.45);border-right:1px solid rgba(140,110,50,.45);}",
    "." + P + "clast4{position:absolute;right:14px;bottom:32px;font-size:16px;font-weight:700;",
    "letter-spacing:3px;font-family:'Courier New',monospace;}",
    "." + P + "cfoot{position:absolute;left:56px;bottom:12px;font-size:9px;letter-spacing:1px;",
    "color:rgba(74,64,52,.65);max-width:70%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;}",
    /* 卡面背景色由 AI 的 color 字段内联给出，这里只保留通用高光 */
    "." + P + "card::before{content:'';position:absolute;inset:0;border-radius:14px;",
    "background:linear-gradient(140deg,rgba(255,255,255,.55),rgba(255,255,255,0) 52%);pointer-events:none;}",
    /* 加载中 / 空卡槽提示 */
    "." + P + "loading{position:absolute;left:16px;right:16px;top:50%;transform:translateY(-50%);",
    "text-align:center;font-size:12px;letter-spacing:1px;color:rgba(110,95,75,.7);}",
    "." + P + "loading i{display:inline-block;width:7px;height:7px;margin:0 3px;border-radius:50%;",
    "background:rgba(140,118,86,.55);animation:" + P + "blink 1.1s infinite ease-in-out;}",
    "." + P + "loading i:nth-child(2){animation-delay:.18s;}",
    "." + P + "loading i:nth-child(3){animation-delay:.36s;}",
    "@keyframes " + P + "blink{0%,80%,100%{opacity:.25}40%{opacity:1}}",
    /* 详情面板：贴在卡包下方，不遮挡信息流 */
    "." + P + "detail{position:absolute;left:12px;right:12px;top:calc(100% + 6px);padding:14px 16px;border-radius:16px;",
    "background:rgba(255,253,248,.94);box-shadow:0 12px 30px rgba(90,74,54,.25);",
    "border:1px solid rgba(190,170,140,.4);opacity:0;transform:translateY(14px);pointer-events:none;",
    "transition:opacity .3s,transform .3s;}",
    "." + P + "detail.show{opacity:1;transform:translateY(0);pointer-events:auto;}",
    "." + P + "drow{display:flex;justify-content:space-between;gap:12px;font-size:12px;color:#7a6a55;padding:3px 0;}",
    "." + P + "drow span{flex:0 0 auto;}",
    "." + P + "drow b{color:#4a3c2c;font-weight:600;text-align:right;word-break:break-word;}",
    "." + P + "dname{font-size:15px;font-weight:800;color:#4a3826;margin-bottom:6px;}",
    "." + P + "dreason{font-size:12px;line-height:1.6;color:#6f5f4b;margin-top:8px;padding-top:8px;",
    "border-top:1px dashed rgba(170,150,120,.5);}",
    /* 底部按钮 */
    "." + P + "foot{flex:0 0 auto;display:flex;justify-content:center;padding:10px 16px 18px;}",
    "." + P + "closebtn{border:0;border-radius:22px;padding:11px 30px;font-size:14px;font-weight:700;",
    "letter-spacing:2px;color:#6b543a;background:linear-gradient(160deg,#f0e4cc,#dcc79f);",
    "box-shadow:0 6px 14px rgba(110,86,56,.3),inset 0 1px 2px rgba(255,255,255,.8);cursor:pointer;}",
    "." + P + "closebtn:active{transform:scale(.96);}",
    "." + P + "closebtn[disabled]{opacity:.45;pointer-events:none;}",
    /* 底部信息流：普通文档流，展开态与卡包之间留出详情面板的空间 */
    "." + P + "feed{flex:0 0 auto;display:flex;flex-direction:column;gap:8px;padding:2px 16px 6px;}",
    "." + P + "wrap.open ." + P + "feed{margin-top:196px;}",
    "." + P + "panel{background:rgba(255,253,248,.6);border:1px solid rgba(190,170,140,.35);border-radius:14px;",
    "padding:10px 12px;box-shadow:0 4px 12px rgba(120,96,64,.10),inset 0 1px 2px rgba(255,255,255,.7);}",
    "." + P + "ptitle{font-size:11px;font-weight:800;letter-spacing:2px;color:#9a8365;margin-bottom:7px;}",
    /* 模块 A：特别榜单 */
    "." + P + "rank{display:flex;gap:8px;}",
    "." + P + "ritem{flex:1 1 0;min-width:0;padding:8px;border-radius:11px;background:rgba(255,255,255,.55);",
    "box-shadow:inset 0 1px 2px rgba(255,255,255,.8);}",
    "." + P + "rtag{display:inline-block;font-size:9px;font-weight:700;letter-spacing:1px;color:#8a6f4d;",
    "padding:2px 7px;border-radius:8px;background:rgba(214,190,150,.4);}",
    "." + P + "rname{font-size:11px;font-weight:800;color:#54432f;margin:5px 0 3px;",
    "overflow:hidden;white-space:nowrap;text-overflow:ellipsis;}",
    "." + P + "rdesc{font-size:9px;line-height:1.5;color:#8d7a61;display:-webkit-box;",
    "-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;}",
    /* 模块 B：办卡时间线 */
    "." + P + "tl{position:relative;padding-left:15px;max-height:118px;overflow-y:auto;",
    "scrollbar-width:none;-webkit-overflow-scrolling:touch;}",
    "." + P + "tl::-webkit-scrollbar{display:none;}",
    "." + P + "tl::before{content:'';position:absolute;left:4px;top:6px;bottom:6px;width:1.5px;",
    "background:linear-gradient(180deg,rgba(170,145,110,.1),rgba(170,145,110,.5),rgba(170,145,110,.1));}",
    "." + P + "tli{position:relative;padding:3px 0;}",
    "." + P + "tli::before{content:'';position:absolute;left:-14px;top:9px;width:6px;height:6px;border-radius:50%;",
    "background:#c8b18d;box-shadow:0 0 0 2px rgba(255,253,248,.9);}",
    "." + P + "tlyear{font-size:10px;font-weight:800;color:#a2854f;letter-spacing:1px;font-family:'Courier New',monospace;}",
    "." + P + "tlev{font-size:11px;font-weight:700;color:#54432f;margin-left:6px;}",
    "." + P + "tlnote{display:block;font-size:9px;color:#93805f;margin-top:1px;line-height:1.5;}",
    /* 模块 C：夹层彩蛋（虚线框） */
    "." + P + "egg{border:1.5px dashed rgba(160,135,100,.55);border-radius:14px;background:rgba(255,255,255,.3);}",
    "." + P + "egg li{list-style:none;font-size:10px;line-height:1.6;color:#93815f;padding:3px 0 3px 16px;position:relative;}",
    "." + P + "egg li::before{content:'·';position:absolute;left:4px;color:#b39a72;font-weight:800;}",
    "." + P + "egg ul{margin:0;padding:0;}",
    /* 小屏：上下展开 */
    "@media (max-width:520px){." + P + "wallet.open ." + P + "cover{transform:rotateX(158deg);}",
    "." + P + "cover{transform-origin:top center;}",
    "." + P + "slots{flex-direction:column;align-items:center;justify-content:flex-start;gap:0;}",
    "." + P + "slot{width:70%;max-width:none;}",
    "." + P + "slot:nth-child(n+2){margin-left:0;margin-top:-24%;margin-bottom:0;}}",
    /* 矮屏：压缩底部信息流 */
    "@media (max-height:740px){." + P + "tl{max-height:74px;}." + P + "rdesc{-webkit-line-clamp:2;}"
    + "." + P + "feed{gap:6px;padding-bottom:4px;}." + P + "panel{padding:8px 10px;}"
    + "." + P + "wallet.open{height:clamp(260px,40vh,340px);}." + P + "wrap.open ." + P + "feed{margin-top:172px;}}",
    /* 极小高度时压缩（仍保留状态栏避让） */
    "@media (max-height:560px){." + P + "head{padding-top:calc(env(safe-area-inset-top) + 46px) !important;}}"
  ].join("");

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  /* ---------- HTML 结构字符串 ---------- */
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  // 只允许安全颜色字面量进入内联 style，拦住 AI 返回里的引号 / expression
  function safeColor(v) {
    var s = String(v == null ? "" : v).trim();
    return /^(#[0-9a-fA-F]{3,8}|rgba?\([^)]{1,40}\)|hsla?\([^)]{1,40}\)|[a-zA-Z]{3,20})$/.test(s) ? s : "";
  }

  function hexLum(hex) {
    var h = String(hex).replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length < 6) return 1;
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    if (isNaN(r) || isNaN(g) || isNaN(b)) return 1;
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  var TYPE_LABEL = { bank: "银行卡", food: "餐饮卡", fitness: "健身卡", movie: "观影卡", supermarket: "超市卡", weird: "奇怪的卡" };
  var TYPE_GLYPH = { bank: "B", food: "F", fitness: "G", movie: "M", supermarket: "S", weird: "?" };

  // 把 AI 返回的一张卡归一化成卡面 / 详情需要的字段，任何字段缺失都不会抛错
  function normalizeCard(raw, i) {
    var o = (raw && typeof raw === "object") ? raw : {};
    var type = String(o.type || "").trim().toLowerCase();
    if (!TYPE_LABEL[type]) type = "weird";
    var color = safeColor(o.color);
    var last4 = String(o.last4 == null ? "" : o.last4).replace(/[^0-9A-Za-z]/g, "").slice(-4) || "0000";
    var name = String(o.name == null ? "" : o.name).trim().slice(0, 18) || "未命名卡";
    var issuer = String(o.issuer == null ? "" : o.issuer).trim().slice(0, 24) || TYPE_LABEL[type];
    var reason = String(o.reason == null ? "" : o.reason).trim().slice(0, 40);
    var note = String(o.charNote == null ? o.note == null ? "" : o.note : o.charNote).trim().slice(0, 60);
    var lum = color && color.charAt(0) === "#" ? hexLum(color) : 1;
    return {
      id: "ai" + i + "-" + last4,
      type: type, name: name, issuer: issuer, last4: last4,
      color: color, dark: lum < 0.55,
      chip: TYPE_GLYPH[type],
      typeLabel: TYPE_LABEL[type],
      balance: String(o.balance == null ? "" : o.balance).trim().slice(0, 16) || "—",
      holder: String(o.holder == null ? "" : o.holder).trim().slice(0, 20) || "—",
      since: String(o.since == null ? "" : o.since).trim().slice(0, 16) || "—",
      exp: String(o.exp == null ? "" : o.exp).trim().slice(0, 8) || "--/--",
      reason: reason || "这张卡没有留下办卡理由。",
      note: note
    };
  }

  function cardHTML(c, i) {
    var style = c.color ? ' style="background:' + c.color + ';color:' + (c.dark ? "#f4efe6" : "#4a4034") + '"' : "";
    return '<div class="' + P + 'slot">' +
      '<div class="' + P + 'card' + (c.theme ? " t-" + c.theme : "") + '" data-idx="' + i + '" role="button" tabindex="0" aria-label="' + esc(c.name) + '"' + style + '>' +
      '<div class="' + P + 'ctop"><div class="' + P + 'clogo">' + esc(c.chip) + '</div>' +
      '<div class="' + P + 'cname">' + esc(c.name) + '</div></div>' +
      '<div class="' + P + 'cchip"></div>' +
      '<div class="' + P + 'clast4">' + esc(c.last4) + '</div>' +
      '<div class="' + P + 'cfoot">' + esc(c.issuer) + '</div>' +
      '</div></div>';
  }

  function slotsHTML() {
    if (loading) {
      return '<div class="' + P + 'loading"><i></i><i></i><i></i><br>TA 正在往钱包里塞卡…</div>';
    }
    return DATA.cards.map(cardHTML).join("");
  }

  function paintSlots() {
    var box = root ? root.querySelector("." + P + "slots") : null;
    if (box) box.innerHTML = slotsHTML();
  }

  /* ---------- 顶部概览 / 底部信息流（纯展示，不参与卡包交互） ---------- */
  function statsHTML() {
    var st = DATA.stats || {};
    var total = st.total != null ? st.total : DATA.cards.length;
    var items = [
      ["共 " + esc(total) + " 张", "总卡片数"],
      ["始于 " + esc(st.oldestYear || "—"), "最旧年份"],
      [esc(st.location || "—"), "常驻地"]
    ];
    return items.map(function (it) {
      return '<div class="' + P + 'stat"><b>' + it[0] + '</b><i>' + it[1] + '</i></div>';
    }).join("");
  }

  function specialHTML() {
    var list = Array.isArray(DATA.special) ? DATA.special : [];
    if (!list.length) return "";
    return '<div class="' + P + 'panel"><div class="' + P + 'ptitle">特别榜单</div><div class="' + P + 'rank">' +
      list.slice(0, 3).map(function (s) {
        return '<div class="' + P + 'ritem"><span class="' + P + 'rtag">' + esc(s.title) + '</span>' +
          '<div class="' + P + 'rname">' + esc(s.name) + '</div>' +
          '<div class="' + P + 'rdesc">' + esc(s.desc) + '</div></div>';
      }).join("") + '</div></div>';
  }

  function timelineHTML() {
    var list = Array.isArray(DATA.timeline) ? DATA.timeline : [];
    if (!list.length) return "";
    return '<div class="' + P + 'panel"><div class="' + P + 'ptitle">办卡时间线</div><div class="' + P + 'tl">' +
      list.map(function (t) {
        return '<div class="' + P + 'tli"><span class="' + P + 'tlyear">' + esc(t.year) + '</span>' +
          '<span class="' + P + 'tlev">' + esc(t.event) + '</span>' +
          (t.note ? '<span class="' + P + 'tlnote">' + esc(t.note) + '</span>' : "") + '</div>';
      }).join("") + '</div></div>';
  }

  function eggsHTML() {
    var list = Array.isArray(DATA.easterEggs) ? DATA.easterEggs.filter(function (t) { return t; }) : [];
    if (!list.length) return "";
    return '<div class="' + P + 'panel ' + P + 'egg"><div class="' + P + 'ptitle">夹层彩蛋</div><ul>' +
      list.slice(0, 4).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join("") + '</ul></div>';
  }

  function feedHTML() {
    return specialHTML() + timelineHTML() + eggsHTML();
  }

  function paintFeed() {
    var box = root ? root.querySelector("." + P + "feed") : null;
    if (box) box.innerHTML = feedHTML();
    var bar = root ? root.querySelector("." + P + "stats") : null;
    if (bar) bar.innerHTML = statsHTML();
  }

  function detailHTML(c) {
    return '<div class="' + P + 'dname">' + esc(c.name) + '</div>' +
      '<div class="' + P + 'drow"><span>卡号</span><b>**** **** **** ' + esc(c.last4) + '</b></div>' +
      '<div class="' + P + 'drow"><span>类型</span><b>' + esc(c.typeLabel) + ' · ' + esc(c.issuer) + '</b></div>' +
      '<div class="' + P + 'drow"><span>余额</span><b>' + esc(c.balance) + '</b></div>' +
      '<div class="' + P + 'drow"><span>办卡理由</span><b>' + esc(c.reason) + '</b></div>' +
      (c.note ? '<div class="' + P + 'dreason">TA 的备注：' + esc(c.note) + '</div>' : "");
  }

  var BACK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';

  function shellHTML() {
    return '<div class="' + P + 'head">' +
      '<button class="' + P + 'back" id="taCardBack" type="button" aria-label="返回主桌面">' + BACK_SVG + '</button>' +
      '<span class="' + P + 'title">TA的卡包</span>' +
      '<span class="' + P + 'hint" id="taCardHint">点击卡包翻开</span></div>' +
      '<div class="' + P + 'stats">' + statsHTML() + '</div>' +
      '<div class="' + P + 'flow">' +
      '<div class="' + P + 'stage" id="taCardStage">' +
      '<div class="' + P + 'wallet" id="taCardWallet" role="button" tabindex="0" aria-label="打开卡包">' +
      '<div class="' + P + 'inner"><div class="' + P + 'slots">' + slotsHTML() + '</div></div>' +
      '<div class="' + P + 'cover"><div class="' + P + 'stitch"></div></div>' +
      '<div class="' + P + 'clasp"></div>' +
      '<div class="' + P + 'walletlabel">CARD CASE</div>' +
      '</div>' +
      '<div class="' + P + 'detail" id="taCardDetail"></div>' +
      '</div>' +
      '<div class="' + P + 'feed">' + feedHTML() + '</div>' +
      '</div>' +
      '<div class="' + P + 'foot"><button class="' + P + 'closebtn" id="taCardClose" disabled>合上卡包</button></div>';
  }

  /* ---------- 交互状态机 ---------- */
  var root = null, wallet = null, detail = null, hint = null, closeBtn = null, backBtn = null;
  var stage = "closed";
  var pulled = -1;
  var closeAppFn = null;

  function find(id) { return root ? root.querySelector("#" + id) : null; }

  function openCase() {
    if (stage !== "closed" || !wallet) return;
    stage = "open";
    wallet.classList.add("open");
    // 展开态标记：让钱包外壳归位到自然文档流，不再悬浮遮挡下方信息流
    root.classList.add("open");
    closeBtn.disabled = false;
    hint.textContent = loading ? "TA 正在放卡…" : "点击卡片抽出";
    // 展开后把信息流滚到视野内，避免长页面里榜单/时间线还在屏幕外
    var flow = root.querySelector("." + P + "flow");
    if (flow && typeof flow.scrollIntoView === "function") {
      try { flow.scrollIntoView({ block: "start" }); } catch (e) { /* 旧内核不支持选项对象，忽略 */ }
    }
    // 翻开时拉一次 AI 卡片（只拉一次，失败不重试，直接用兜底假卡）
    loadCards();
  }

  function pullCard(idx) {
    var c = DATA.cards[idx];
    if (!c) return;
    pulled = idx;
    var cards = root.querySelectorAll("." + P + "card");
    for (var j = 0; j < cards.length; j++) {
      cards[j].classList.toggle("pulled", Number(cards[j].getAttribute("data-idx")) === idx);
    }
    detail.innerHTML = detailHTML(c);
    detail.classList.add("show");
    hint.textContent = "再点卡片或点空白处插回";
  }

  function insertCard() {
    if (pulled < 0) return;
    pulled = -1;
    var cards = root.querySelectorAll("." + P + "card");
    for (var j = 0; j < cards.length; j++) cards[j].classList.remove("pulled");
    detail.classList.remove("show");
    hint.textContent = "点击卡片抽出";
  }

  function closeCase() {
    if (stage !== "open") return;
    insertCard();
    stage = "closed";
    wallet.classList.remove("open");
    root.classList.remove("open");
    closeBtn.disabled = true;
    hint.textContent = "点击卡包翻开";
    var f = root.querySelector("." + P + "flow");
    if (f) f.scrollTop = 0;
  }

  // 左上角返回：直接关掉整个卡包页面，回到主桌面
  function backToDesktop() {
    if (typeof closeAppFn === "function") {
      try { closeAppFn(); return; } catch (e) { /* 落到全局 closeApp */ }
    }
    if (window.App && typeof window.App.closeApp === "function") {
      try { window.App.closeApp(); return; } catch (e) { /* 兜底：只合上卡包 */ }
    }
    closeCase();
  }

  function onStageTap(ev) {
    var cardEl = ev.target.closest ? ev.target.closest("." + P + "card") : null;
    if (cardEl) {
      var idx = Number(cardEl.getAttribute("data-idx"));
      if (pulled === idx) insertCard(); else pullCard(idx);
      return;
    }
    if (detail.contains(ev.target)) return;
    if (pulled >= 0) { insertCard(); return; }
    if (stage === "closed" && ev.target.closest && ev.target.closest("." + P + "wallet")) openCase();
  }

  function onKey(ev) {
    if (ev.key === "Escape") { if (pulled >= 0) insertCard(); return; }
    if (ev.key === "Enter" && stage === "closed" && ev.target === wallet) openCase();
  }

  /* ---------- AI 生成卡片：失败一律回退到兜底假卡，绝不白屏 ---------- */
  function stateOf() { return (window.App && window.App.state) || {}; }

  function whoName() {
    var s = stateOf();
    var arr = Array.isArray(s.contacts) ? s.contacts.filter(function (c) { return c && (c.id || c.name); }) : [];
    var c = arr.length ? arr.slice().sort(function (a, b) { return (Number(b.lastTs) || 0) - (Number(a.lastTs) || 0); })[0] : null;
    if (c && window.App && typeof window.App.contactName === "function") return window.App.contactName(c);
    return (c && c.name) || (s.persona && s.persona.name) || "TA";
  }

  function cardPrompt() {
    return "你现在是【" + whoName() + "】。请结合你的人设和世界观，构思你钱包里的卡片与相关故事。严禁使用常见示例词汇。请严格返回纯 JSON，不要任何 markdown 标记：\n" +
      '{\n  "stats": {"total": 8, "oldestYear": "2019", "location": "常驻地城市"},\n' +
      '  "cards": [\n    {"id": 1, "type": "bank|food|fitness|movie|supermarket|weird", "name": "卡片名称", "issuer": "虚构发卡方", "last4": "1234", "color": "#e0e0e0", "balance": "128.50", "since": "2023-09-01", "reason": "办卡理由(<=18字)", "charNote": "Char的备注(<=16字，至少一张提及User)"}\n  ],\n' +
      '  "special": [\n    {"title": "余额最多", "name": "卡名", "desc": "为什么留着(<=24字)"},    {"title": "最旧的一张", "name": "卡名", "desc": "为什么带着(<=24字)"},    {"title": "停用没扔", "name": "卡名", "desc": "辩解理由(<=24字)"},\n' +
      '  "timeline": [\n    {"year": "2023", "event": "办了健身卡", "note": "备注(<=14字)"}\n  ],\n' +
      '  "easterEggs": ["夹层里有一张正面朝下的卡", "某张卡背面有她的字迹"]\n}\n' +
      "cards 在 5-8 张之间，数量与类型由你自己决定；color 必须是浅色系十六进制色值。\n" +
      "special 必须恰好 3 条，标题固定为：余额最多 / 最旧的一张 / 停用没扔。\n" +
      "timeline 按年份倒序给出 4-5 条办卡记录；easterEggs 给 3 条藏在钱包夹层里的小细节。";
  }

  // 从模型回复里抠出合法 JSON：先试整段（去 Markdown 围栏），再试第一个 {...} 片段
  function parseCardsJson(raw) {
    var s = String(raw == null ? "" : raw);
    var candidates = [s.replace(/^\s*```[a-z]*\s*/i, "").replace(/\s*```\s*$/, "")];
    var m = s.match(/\{[\s\S]*\}/);
    if (m) candidates.push(m[0]);
    for (var i = 0; i < candidates.length; i++) {
      try {
        var obj = JSON.parse(String(candidates[i]).trim());
        if (obj && Array.isArray(obj.cards)) return obj;
      } catch (e) { /* 不是合法 JSON：换下一个候选 */ }
    }
    throw new Error("AI 返回的不是合法卡片 JSON");
  }

  // 把 AI 返回的整包数据归一化：任何字段缺失都回退到安全默认，绝不抛错
  function normalizeData(obj) {
    var st = (obj.stats && typeof obj.stats === "object") ? obj.stats : {};
    var cards = obj.cards.map(normalizeCard).slice(0, 8);
    var oldest = String(st.oldestYear == null ? "" : st.oldestYear).trim().slice(0, 8);
    if (!oldest) {
      var years = cards.map(function (c) { return String(c.since).slice(0, 4); })
        .filter(function (y) { return /^\d{4}$/.test(y); });
      oldest = years.length ? years.slice().sort()[0] : "—";
    }
    return {
      stats: {
        total: cards.length,
        oldestYear: oldest,
        location: String(st.location == null ? "" : st.location).trim().slice(0, 10) || "—"
      },
      cards: cards,
      special: (Array.isArray(obj.special) ? obj.special : []).slice(0, 3).map(function (s) {
        var o = (s && typeof s === "object") ? s : {};
        return {
          title: String(o.title == null ? "" : o.title).trim().slice(0, 8) || "特别",
          name: String(o.name == null ? "" : o.name).trim().slice(0, 16) || "—",
          desc: String(o.desc == null ? "" : o.desc).trim().slice(0, 48)
        };
      }),
      timeline: (Array.isArray(obj.timeline) ? obj.timeline : []).slice(0, 6).map(function (t) {
        var o = (t && typeof t === "object") ? t : {};
        return {
          year: String(o.year == null ? "" : o.year).trim().slice(0, 8) || "—",
          event: String(o.event == null ? "" : o.event).trim().slice(0, 20) || "办了一张卡",
          note: String(o.note == null ? "" : o.note).trim().slice(0, 30)
        };
      }),
      easterEggs: (Array.isArray(obj.easterEggs) ? obj.easterEggs : []).slice(0, 4).map(function (t) {
        return String(t == null ? "" : t).trim().slice(0, 44);
      }).filter(function (t) { return t; })
    };
  }

  var loaded = false;

  function loadCards() {
    if (loaded || loading) return;
    var s = stateOf();
    if (!window.AI || typeof window.AI.generateNoteReply !== "function" ||
      (typeof window.AI.apiReady === "function" && !window.AI.apiReady(s))) {
      // 没接接口：直接保留兜底假卡，不报错
      loaded = true;
      return;
    }
    loaded = true;
    loading = true;
    var seq = ++reqSeq;
    paintSlots();
    if (hint) hint.textContent = "TA 正在放卡…";
    window.AI.generateNoteReply(cardPrompt(), [
      { role: "system", content: cardPrompt() },
      { role: "user", content: "打开我的钱包，看看里面有哪些卡。" }
    ]).then(function (text) {
      if (seq !== reqSeq) return;
      var obj = parseCardsJson(text);
      if (!Array.isArray(obj.cards) || !obj.cards.length) throw new Error("cards 为空");
      DATA = normalizeData(obj);
    }).catch(function (e) {
      if (seq !== reqSeq) return;
      DATA = FALLBACK;
      if (window.console) console.warn("[ta-card] AI 卡片生成失败，已用兜底假卡", e);
      if (window.App && typeof window.App.toast === "function") {
        try { window.App.toast("接口没通，先看看 TA 钱包里的几张旧卡"); } catch (_) { }
      }
    }).then(function () {
      if (seq !== reqSeq) return;
      loading = false;
      pulled = -1;
      if (detail) { detail.classList.remove("show"); detail.innerHTML = ""; }
      paintSlots();
      paintFeed();
      if (hint) hint.textContent = stage === "open" ? "点击卡片抽出" : "点击卡包翻开";
    });
  }

  function render(body, api) {
    injectStyle();
    closeAppFn = (api && typeof api.closeApp === "function") ? api.closeApp : null;
    if (root && root.parentNode) root.parentNode.removeChild(root);
    loading = false;
    loaded = false;
    reqSeq++;
    DATA = FALLBACK;
    stage = "closed";
    pulled = -1;
    root = document.createElement("div");
    root.className = P + "wrap";
    root.id = "page-card-case";
    root.innerHTML = shellHTML();
    body.innerHTML = "";
    body.classList.add(P + "body");
    body.appendChild(root);

    wallet = find("taCardWallet");
    detail = find("taCardDetail");
    hint = find("taCardHint");
    closeBtn = find("taCardClose");
    backBtn = find("taCardBack");

    root.addEventListener("click", onStageTap);
    closeBtn.addEventListener("click", closeCase);
    backBtn.addEventListener("click", backToDesktop);
    document.addEventListener("keydown", onKey);
  }

  function unmount() {
    document.removeEventListener("keydown", onKey);
    reqSeq++; // 作废未回来的 AI 请求，防止卸载后回写 DOM
    loading = false;
    loaded = false;
    closeAppFn = null;
    if (root && root.parentNode) root.parentNode.removeChild(root);
    root = wallet = detail = hint = closeBtn = backBtn = null;
    stage = "closed";
    pulled = -1;
  }

  window.AppViews = window.AppViews || {};
  // 宿主 app.js 调用 view.render(body, api)；同时保留 mount 别名兼容旧调用
  window.AppViews["card-case"] = {
    title: "TA的卡包",
    render: render,
    mount: render,
    unmount: unmount,
    teardown: unmount
  };
})();
