/* ===== guide.js —— 嗷嗷（AI 小向导）：咪嗷机玩法指引 + 气泡 CSS 生成器
   · 完全依赖设置里的接口：所有回答都走 window.AI.generateNoteReply（独立 System Prompt，
     绝不组装主聊天的人设/记忆/世界书，避免向导被角色扮演污染）
   · 接口没设置就一条都不回答：直接说明缺什么，并给出“去接口设置”的入口
   · 两种模式：玩法指引（内置咪嗷机玩法手册 + 最近聊天记录摘要）/ 气泡 CSS（本地先出一版，
     再让 AI 按描述改写，用户可一键复制）
   · 对话记录存 localStorage 键 miaoGuide_v1，最多 60 条，刷新不丢
*/
(function () {
  "use strict";

  const LS_KEY = "miaoGuide_v1";
  const MAX_MSGS = 60;          // 对话上限，超出删最旧
  const KEEP_TURNS = 6;         // 每次只把最近 6 轮带给接口，省 token
  const MAX_INPUT = 300;        // 单次输入上限

  function A() { return window.App; }
  function esc(s) { return A().esc(s); }
  function toast(msg) { if (A() && A().toast) A().toast(msg); }
  function personaName() {
    const s = A().state || {};
    return (s.persona && s.persona.name) || "TA";
  }

  /* ---------- 定时器登记：退出页面统一清理 ---------- */
  const timers = new Set();
  function later(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
    return id;
  }
  function clearTimers() { timers.forEach(id => clearTimeout(id)); timers.clear(); }

  /* ============================================================
     玩法手册：嗷嗷回答“怎么玩”时的事实依据（与代码实际功能一致）
     ============================================================ */
  const MANUAL = [
    {
      key: "chat", name: "聊天（响应制）", icon: "i-chat",
      points: [
        "聊天是“响应制”：你先发一条，再点输入框右边的“响应”，TA 才会开口。",
        "点聊天页右上角“＋”可以新建联系人（人设），每个会话有自己的历史和背景图。",
        "长按气泡能复制、引用、收藏、删除；“＋”里还能发语音、表情包、红包、转账、位置、通话。",
        "说“记住：……”会被写进长期记忆，在桌面“记忆”里能查看和删除。"
      ]
    },
    {
      key: "pet", name: "电子宠物", icon: "i-pet",
      points: [
        "第一次进去先选一种宠物（12 种），种类一旦定下来就不能换。",
        "喂食 / 洗澡 / 玩具要花亲密币；聊天时 AI 有概率顺手摸宠物，也会结算亲密币。",
        "桌面“电子宠物”组件能直接摸；超过 72 小时不管它，它会离家出走，要等 7 天才能再领养。"
      ]
    },
    {
      key: "heartnotes", name: "心纸条", icon: "i-heartnote",
      points: [
        "在课桌上写纸条传给 TA，纸飞机会自己飞过去，回来时要手动拆开。",
        "打字停下来一会儿，“老师靠近”会闪红警告；纸条可能被没收，要在 3 秒内连点 5 次抢回来。",
        "拆纸条有概率掉出盲盒彩蛋；右上角能一次撕毁全部纸条。"
      ]
    },
    {
      key: "express", name: "咪嗷物流", icon: "i-express",
      points: [
        "第一次进去要登记 4 位数驿站尾号，你的号不能和 TA 的号相同。",
        "TA 的件要先问 TA 要尾号，报对号才能帮 TA 代取；你寄的件要把你的号告诉 TA。",
        "已签收的包裹点“拆开看看”，AI 生成的回话会直接进主聊天。"
      ]
    },
    {
      key: "catscratch", name: "猫爪盲刮", icon: "i-scratch",
      points: [
        "每天一次，用手指在卡片上刮掉涂层，刮开一半自动揭晓。",
        "奖励有亲密度、小鱼干，以及三张特权券（强制顺毛 / 无理取闹豁免 / 专属哄睡）。",
        "刮出特权券后要“收下奖励”，之后能在主聊天里对 TA 用。"
      ]
    },
    {
      key: "diary", name: "共享日记", icon: "i-diary",
      points: [
        "你写今天的一篇，AI 会在下面批注一段 TA 的视角，只发这一篇正文，不会带上历史。",
        "可以配一张图（自动压到 800px 宽），存在本机，最多 50 篇。"
      ]
    },
    {
      key: "persona", name: "人设卡 / 世界书", icon: "i-persona",
      points: [
        "人设卡是 TA 的性格剧本，世界书是设定资料；都能导入 txt / docx，导入后需要“学习”到 100%。",
        "人设卡页分成“他的角色人设”与“关于你”两栏：后者填你自己的称呼、性格、喜恶与雷区，TA 每次回复都会带上。",
        "联系人可以绑定指定的卡与书，绑定的会无条件带上，其余按关键词命中。"
      ]
    },
    {
      key: "api", name: "接口（AI 的开关）", icon: "i-api",
      points: [
        "所有 AI 功能都只走“接口”里设置的那一个通道：接口地址 + 模型名 + 钥匙三项必填，不填密钥用不了。",
        "只填域名会自动补成 /v1/chat/completions；点“拉取”能列出可用模型，但必须先填好密钥。",
        "没设置好之前，点“响应”不会有任何回复，嗷嗷也不会回答。",
        "接口就是网页里的一个设置项，在页面里填字就行，不需要任何硬件操作。"
      ]
    },
    {
      key: "widgets", name: "桌面与组件", icon: "i-widget",
      points: [
        "桌面可以左右滑，点翻页圆点后的“＋”加一屏，长按“＋”减一屏。",
        "组件库里有贴图、吧唧、时钟、倒数日、留言贴、快捷聊天、今日心情、电子宠物，可显隐、可拖拽缩放。",
        "想往桌面贴图：组件库点“桌面贴图”选一张图，或在相册点图片左上角的图钉；贴上去后按住它拖到想要的位置，右下角小手柄调大小，长按可换图、加拍立得相纸或删掉。",
        "组件不再只限第一屏：长按组件选“移到其他屏”，或直接按住组件拖到新位置（拖到屏顶部热区就能换屏）。",
        "设置里能换主题、改人设卡、导出备份 JSON（换浏览器前先备份）。"
      ]
    }
  ];

  function manualText(keys) {
    const want = Array.isArray(keys) && keys.length ? MANUAL.filter(m => keys.indexOf(m.key) >= 0) : MANUAL;
    return want.map(m =>
      "【" + m.name + "】\n" + m.points.map(p => "- " + p).join("\n")
    ).join("\n\n");
  }

  /* ---------- 新手开场白（本地固定话术，点第一个快捷按钮时直接回这段大白话） ---------- */
  const WELCOME_ANSWER =
    "欢迎来到咪嗷机！我是咪嗷机的向导嗷嗷^^，可以为你解答咪嗷机的问题哦～" +
    "咪嗷机是虚拟伴侣陪伴系统，希望你能在咪嗷机和属于你的TA过得开心幸福哟～当然！嗷嗷也随时在的！";

  /* ---------- 快捷提问（新手最常问的几件事；全是网页里的操作，没有任何硬件步骤） ---------- */
  const QUICK_GUIDE = [
    { label: "我刚拿到咪嗷机，先干嘛", local: WELCOME_ANSWER },
    { label: "怎么让TA回我消息", local:
      "想让TA回你消息，分两步就好～\n" +
      "第一步：去“接口”里把接口地址、模型名和密钥填好，这是TA能不能开口的开关。\n" +
      "第二步：回到聊天，先给TA发一句话，再点输入框右边的“响应”，TA就会回你啦。\n" +
      "要是点了没反应，多半是接口那一步还没填对，回去检查一下就好，嗷嗷陪你一起看～" },
    { label: "接口怎么填", local:
      "接口就是让TA会说话的那把钥匙，在“接口”页面把三样都填上：\n" +
      "1. 接口地址：填到 /v1/chat/completions 最完整，只填域名也会自动帮你补上。\n" +
      "2. 钥匙 / API Key：必须填，不填密钥既拉不到模型也用不了。\n" +
      "3. 模型名：填好密钥后点“拉取”列出可用模型，挑一个就行。\n" +
      "缺任何一项点“响应”都不会有回复，嗷嗷也会安静不说话，回去改对就满血复活～" },
    { label: "宠物怎么养", q: "电子宠物怎么玩？亲密币怎么赚，它会不会跑掉？" },
    { label: "心纸条怎么玩", q: "心纸条是什么玩法？老师警告和抢回是怎么回事？" },
    { label: "咪嗷物流怎么取件", q: "咪嗷物流里的驿站尾号是干什么用的？怎么帮TA代取件？" },
    { label: "盲刮的券有什么用", q: "猫爪盲刮刮出来的特权券要怎么用？" },
    { label: "怎么加桌面组件", q: "怎么在桌面加组件、加一屏？" }
  ];
  // 向导页不再放猫预设按钮：猫猫气泡已经搬到「主题与壁纸 → 猫猫气泡」一键切换，这里只留一个提示。
  const QUICK_CSS = [
    { label: "🐾 猫猫气泡去主题页挑", style: "主题与壁纸 → 猫猫气泡：猫耳、爪印、猫脸、黑猫等六款，点一下直接生效" },
    { label: "奶油软糖白", style: "奶油软糖：奶白底、深咖啡字、很圆的圆角、柔和米色投影、有小尾巴", preset: "cream" },
    { label: "樱花粉渐变", style: "樱花粉：粉色到淡紫的渐变底、深粉字、大圆角、粉色发光投影", preset: "sakura" },
    { label: "薄荷气泡水", style: "薄荷：清爽薄荷绿渐变、深绿字、白色细描边、轻盈投影", preset: "mint" },
    { label: "星空紫霓虹", style: "星空：深紫到深蓝渐变、浅色字、霓虹紫描边和外发光、科技感", preset: "neon" },
    { label: "复古信纸", style: "复古信纸：米黄纸底、深棕字、细虚线描边、小圆角、纸质感", preset: "paper" },
    { label: "玻璃拟态", style: "玻璃拟态：半透明白、背景模糊、白色细高光描边、柔和阴影", preset: "glass" }
  ];

  /* ============================================================
     气泡 CSS：本地模板（先秒出一版，再让 AI 按描述改写）
     ============================================================ */
  const CSS_PRESETS = {
    cream: {
      main: "background: linear-gradient(160deg, #fffdf6 0%, #fff3e2 100%);\n  color: #5a4630;\n  border: 1px solid rgba(214, 178, 130, .34);",
      shadow: "0 6px 16px rgba(214, 170, 120, .26)",
      radius: "20px 20px 6px 20px",
      tail: "#fff3e2"
    },
    sakura: {
      main: "background: linear-gradient(135deg, #ffd9e8 0%, #f3c8ff 100%);\n  color: #6a2f52;\n  border: 1px solid rgba(255, 255, 255, .7);",
      shadow: "0 8px 20px rgba(240, 150, 200, .38)",
      radius: "22px 22px 8px 22px",
      tail: "#f3c8ff"
    },
    mint: {
      main: "background: linear-gradient(150deg, #e8fff5 0%, #c9f5e2 100%);\n  color: #1f6b52;\n  border: 1px solid rgba(255, 255, 255, .8);",
      shadow: "0 6px 18px rgba(90, 200, 160, .28)",
      radius: "20px 20px 20px 6px",
      tail: "#c9f5e2"
    },
    neon: {
      main: "background: linear-gradient(140deg, #2b1d5e 0%, #16205a 100%);\n  color: #eaf0ff;\n  border: 1px solid rgba(150, 120, 255, .6);",
      shadow: "0 0 18px rgba(140, 100, 255, .55), 0 8px 20px rgba(20, 10, 60, .4)",
      radius: "18px 18px 4px 18px",
      tail: "#2b1d5e"
    },
    paper: {
      main: "background: #fbf3dd;\n  color: #4a3a24;\n  border: 1px dashed rgba(150, 118, 70, .55);",
      shadow: "0 4px 12px rgba(140, 110, 60, .22)",
      radius: "10px 10px 10px 3px",
      tail: "#fbf3dd"
    },
    glass: {
      main: "background: rgba(255, 255, 255, .55);\n  backdrop-filter: blur(12px);\n  -webkit-backdrop-filter: blur(12px);\n  color: #2f3550;\n  border: 1px solid rgba(255, 255, 255, .8);",
      shadow: "0 8px 24px rgba(70, 80, 130, .18)",
      radius: "22px 22px 8px 22px",
      tail: "rgba(255, 255, 255, .6)"
    },

    /* ---------- 猫猫系列：耳朵 / 爪印 / 猫脸，全部纯 CSS，不依赖图片 ---------- */
    earcream: {
      main: "background: linear-gradient(165deg, #fffdf7 0%, #fff1dd 100%);\n  color: #5c4630;\n  border: 1px solid rgba(222, 186, 138, .4);",
      shadow: "0 8px 20px rgba(214, 170, 120, .3)",
      radius: "24px 24px 24px 8px",
      tail: "#fff1dd",
      deco: "ear",
      ear: ["#fff3e0", "#ffc7d6"],
      pad: "#f4c9a3",
      note: "猫耳用 ::before 的两个三角拼成，内耳是粉色；::after 是右下小尾巴"
    },
    paworange: {
      main: "background: linear-gradient(150deg, #fff0dc 0%, #ffd9ac 100%);\n  color: #6b4423;\n  border: 1px solid rgba(233, 165, 100, .45);",
      shadow: "0 8px 22px rgba(235, 155, 90, .34)",
      radius: "22px 22px 22px 8px",
      tail: "#ffd9ac",
      deco: "paw",
      pad: "#e79f63",
      note: "::after 是右下角的猫爪印（一颗肉垫 + 三颗小豆），::before 是左上小爪印"
    },
    catface: {
      main: "background: linear-gradient(165deg, #fffafc 0%, #ffe9f1 100%);\n  color: #7a3f5c;\n  border: 1px solid rgba(255, 190, 210, .7);",
      shadow: "0 10px 24px rgba(240, 160, 190, .32)",
      radius: "26px 26px 26px 26px",
      tail: "#ffe9f1",
      deco: "face",
      ear: ["#ffeef4", "#ffbcd0"],
      pad: "#ff9fbe",
      note: "整颗猫头：::before 两只尖耳朵，::after 底部小圆尾巴"
    },
    blackcat: {
      main: "background: linear-gradient(150deg, #2a2140 0%, #171528 100%);\n  color: #ffe9a8;\n  border: 1px solid rgba(180, 140, 255, .5);",
      shadow: "0 0 18px rgba(150, 110, 255, .5), 0 8px 22px rgba(15, 10, 40, .45)",
      radius: "22px 22px 22px 6px",
      tail: "#2a2140",
      deco: "ear",
      ear: ["#2a2140", "#7d5cc4"],
      pad: "#c9a6ff",
      note: "黑猫剪影耳朵 + 紫色霓虹发光，字色用猫瞳金"
    },
    mintpaw: {
      main: "background: linear-gradient(150deg, #ecfff6 0%, #c4f2df 100%);\n  color: #1f6b52;\n  border: 1px solid rgba(255, 255, 255, .85);",
      shadow: "0 8px 20px rgba(90, 200, 160, .3)",
      radius: "22px 22px 22px 8px",
      tail: "#c4f2df",
      deco: "paw",
      pad: "#7fd8b4",
      note: "薄荷底 + 两颗小爪印，清爽挂的猫猫气泡"
    },
    sakuracat: {
      main: "background: linear-gradient(140deg, #ffdaea 0%, #e9c9ff 100%);\n  color: #6c2f57;\n  border: 1px solid rgba(255, 255, 255, .75);",
      shadow: "0 0 16px rgba(255, 150, 200, .45), 0 8px 20px rgba(220, 140, 220, .3)",
      radius: "24px 24px 24px 8px",
      tail: "#e9c9ff",
      deco: "bell",
      ear: ["#ffd9e8", "#ff9cc4"],
      pad: "#ffd166",
      note: "猫耳 + 一颗小铃铛，粉紫渐变带发光"
    }
  };

  function presetName(desc) {
    const t = String(desc || "").toLowerCase();
    // 猫猫系列优先命中，避免被“粉/绿/黑”这类颜色词抢走
    if (/猫脸|猫头|整只|猫咪脸|大头/.test(t)) return "catface";
    if (/铃铛|樱花猫|粉猫|猫耳.*粉/.test(t)) return "sakuracat";
    if (/黑猫|暗夜|夜话|猫瞳|金瞳/.test(t)) return "blackcat";
    if ((/爪|肉垫|踩奶/.test(t) && /绿|薄荷|清凉/.test(t)) || /薄荷猫/.test(t)) return "mintpaw";
    if (/爪|肉垫|踩奶|橘猫|橘色|橙猫/.test(t)) return "paworange";
    if (/猫/.test(t)) return "earcream";
    if (/奶油|奶白|软糖|米白|奶黄/.test(t)) return "cream";
    if (/粉|樱|桃|浪漫/.test(t)) return "sakura";
    if (/薄荷|绿|清凉|抹茶/.test(t)) return "mint";
    if (/星|紫|霓虹|赛博|科技|暗|黑/.test(t)) return "neon";
    if (/复古|信纸|纸|旧|棕|牛皮/.test(t)) return "paper";
    if (/玻璃|透明|模糊|磨砂|拟态/.test(t)) return "glass";
    return "";
  }

  /* ---------- 猫猫装饰：纯 CSS 的耳朵 / 爪印 / 猫脸，不依赖任何图片 ---------- */
  // 三角形（猫耳）：靠对角渐变裁出一半
  function tri(x, y, size, color, dir) {
    return "linear-gradient(" + dir + ", " + color + " 50%, rgba(0,0,0,0) 50%) " +
      x + "px " + y + "px / " + size + "px " + size + "px no-repeat";
  }
  // 圆点（爪豆 / 铃铛）
  function dot(x, y, size, color) {
    return "radial-gradient(circle, " + color + " 0 48%, rgba(0,0,0,0) 50%) " +
      x + "px " + y + "px / " + size + "px " + size + "px no-repeat";
  }
  // 椭圆（肉垫 / 胡须）
  function ellipse(x, y, w, h, color) {
    return "radial-gradient(circle, " + color + " 0 48%, rgba(0,0,0,0) 50%) " +
      x + "px " + y + "px / " + w + "px " + h + "px no-repeat";
  }

  // 返回 { before, after }：background 的多段简写（不带分号）；没有装饰的那层给空字符串
  // 耳朵统一画在 y=0 的盒子里（朝正上方），探出气泡顶部由装饰层的 top:-Npx 负责，
  // 不再用负 y —— 负 y 会被盒子上边界裁掉，耳朵就“长”到气泡中间去了。
  function catDeco(p) {
    const outer = (p.ear && p.ear[0]) || "#fff3e0";
    const inner = (p.ear && p.ear[1]) || "#ffc7d6";
    const pad = p.pad || "#f4c9a3";
    const BL = "to bottom left", BR = "to bottom right";
    if (p.deco === "ear" || p.deco === "bell") {
      // 两只三角猫耳：外耳底边贴盒子底，内耳坐在外耳里，整体朝正上方
      const ears = [tri(13, 0, 22, outer, BL), tri(18, 4, 12, inner, BL), tri(43, 0, 22, outer, BR), tri(38, 4, 12, inner, BR)];
      if (p.deco === "bell") {
        // 铃铛挂在左下角：一颗金圆 + 一条小缝
        return { before: ears.join(",\n  "), after: [dot(8, 26, 15, pad), ellipse(11, 33, 9, 2, "rgba(110,70,10,.5)")].join(",\n  ") };
      }
      return { before: ears.join(",\n  "), after: "" };
    }
    if (p.deco === "paw") {
      // ::before 左上小爪印，::after 右下大爪印（一颗大肉垫 + 三颗小豆）
      const small = [ellipse(12, 12, 15, 12, pad), dot(9, 3, 6, pad), dot(17, 0, 6, pad), dot(25, 3, 6, pad)];
      const big = [ellipse(10, 14, 24, 19, pad), dot(6, 2, 9, pad), dot(18, -2, 9, pad), dot(30, 2, 9, pad)];
      return { before: small.join(",\n  "), after: big.join(",\n  ") };
    }
    if (p.deco === "face") {
      // 整颗猫头：尖耳朵 + 左侧胡须；::after 放小圆尾巴 + 右侧胡须
      const top = [tri(11, 0, 24, outer, BL), tri(16, 5, 13, inner, BL), tri(45, 0, 24, outer, BR), tri(40, 5, 13, inner, BR),
        ellipse(-8, 16, 13, 2, pad), ellipse(-8, 23, 13, 2, pad)];
      const tail = [dot(24, 30, 14, outer), ellipse(34, 33, 13, 2, pad), ellipse(34, 40, 13, 2, pad)];
      return { before: top.join(",\n  "), after: tail.join(",\n  ") };
    }
    return null;
  }

  // 装饰层的尺寸：耳朵款探出气泡顶部（earTop 就是伪元素的 top），爪印款待在气泡内部
  const DECO_BOX = {
    ear: { w: 78, h: 24, top: -15, left: 0 },
    bell: { w: 78, h: 46, top: -15, left: 0 },
    face: { w: 80, h: 36, top: -15, left: 0 },
    paw: { w: 40, h: 28, top: 0, left: 0 }
  };

  function decoLayer(sel, box, bg, extra) {
    return [
      sel + " {",
      "  content: \"\";",
      "  position: absolute;",
      "  top: " + box.top + "px;",
      "  left: " + box.left + "px;",
      "  width: " + box.w + "px;",
      "  height: " + box.h + "px;",
      "  pointer-events: none;",
      "  background: " + bg + ",\n    linear-gradient(rgba(0,0,0,0) 0 0);",
      "}"]
      .concat(extra || [])
      .join("\n");
  }

  // 本地模板：不联网也能立刻看到东西，AI 只是锦上添花
  function localCSS(desc) {
    const key = presetName(desc) || "cream";
    const p = CSS_PRESETS[key];
    const cat = p.deco ? catDeco(p) : null;
    const box = DECO_BOX[p.deco] || DECO_BOX.ear;
    const head = [
      "/* 嗷嗷给你的气泡样式（" + key + "）——贴进你自己的 CSS 就能用 */",
      ".bubble {",
      "  position: relative;",
      "  max-width: 74%;",
      "  padding: " + (cat ? "12px 15px" : "10px 14px") + ";",
      // 有耳朵的款要给头顶留出空间，不然耳朵会被上一条消息切掉
      "  margin-top: " + (p.deco === "ear" || p.deco === "bell" || p.deco === "face" ? "13px" : "0") + ";",
      "  border-radius: " + p.radius + ";",
      "  font-size: 15px;",
      "  line-height: 1.55;",
      "  word-break: break-word;",
      "  " + p.main.replace(/\n/g, "\n  "),
      "  box-shadow: " + p.shadow + ";",
      "}"
    ];

    if (!cat) {
      return head.concat([
        "/* 小尾巴：不需要可以整段删掉 */",
        ".bubble::after {",
        "  content: \"\";",
        "  position: absolute;",
        "  right: -6px;",
        "  bottom: 2px;",
        "  width: 12px;",
        "  height: 12px;",
        "  background: " + p.tail + ";",
        "  border-top-right-radius: 4px;",
        "  transform: rotate(28deg);",
        "}",
        "/* 对方（左侧）气泡：反过来用 */",
        ".bubble.theirs {",
        "  border-radius: " + flipRadius(p.radius) + ";",
        "}",
        ".bubble.theirs::after {",
        "  right: auto;",
        "  left: -6px;",
        "  transform: rotate(-28deg);",
        "  border-top-right-radius: 0;",
        "  border-top-left-radius: 4px;",
        "}"
      ]).join("\n");
    }

    const lines = head.concat([
      "/* " + (p.note || "猫猫装饰") + " */",
      decoLayer(".bubble::before", box, cat.before)
    ]);
    if (p.deco === "paw") {
      // 爪印款：::after 直接当右下大爪印，不需要小尾巴
      lines.push(decoLayer(".bubble::after", { w: 42, h: 36, top: "auto", left: "auto" }, cat.after,
        ["  right: 2px;", "  bottom: 2px;"]));
    } else if (cat.after) {
      // 铃铛 / 猫脸款：::after 另起一个装饰层，和小尾巴互不干扰
      lines.push(decoLayer(".bubble::after", { w: 46, h: 46, top: "auto", left: "auto" }, cat.after,
        ["  right: 4px;", "  bottom: 0;"]));
    } else {
      lines.push(
        "/* 小尾巴：不需要可以整段删掉 */",
        ".bubble::after {",
        "  content: \"\";",
        "  position: absolute;",
        "  right: -6px;",
        "  bottom: 2px;",
        "  width: 12px;",
        "  height: 12px;",
        "  background: " + p.tail + ";",
        "  border-top-right-radius: 4px;",
        "  transform: rotate(28deg);",
        "}"
      );
    }
    lines.push(
      "/* 对方（左侧）气泡：镜像一下就好 */",
      ".bubble.theirs {",
      "  border-radius: " + flipRadius(p.radius) + ";",
      "}",
      ".bubble.theirs::before {",
      "  left: auto;",
      "  right: 0;",
      "  transform: scaleX(-1);",
      "}"
    );
    if (p.deco === "paw" || cat.after) {
      // 右下装饰层（大爪印 / 铃铛 / 小尾巴）：换到左边并程度镜像
      lines.push(
        ".bubble.theirs::after {",
        "  left: " + (p.deco === "paw" ? "2px" : "4px") + ";",
        "  right: auto;",
        "  transform: scaleX(-1);",
        "}"
      );
    } else {
      lines.push(
        ".bubble.theirs::after {",
        "  left: -6px;",
        "  right: auto;",
        "  transform: rotate(-28deg);",
        "  border-top-right-radius: 0;",
        "  border-top-left-radius: 4px;",
        "}"
      );
    }
    return lines.join("\n");
  }

  /* ---------- 从接口回复里抠出纯 CSS ---------- */
  function extractCSS(text) {
    let s = String(text || "").replace(/\r\n/g, "\n").trim();
    if (!s) return "";
    // 1) ``` 代码块
    const fence = s.match(/```(?:css|less|scss|html)?\s*\n?([\s\S]*?)```/i);
    if (fence && fence[1].trim()) s = fence[1].trim();
    // 2) 只保留 <style> 里的内容
    const style = s.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
    if (style && style[1].trim()) s = style[1].trim();
    // 3) 从第一个 { 开始，到最后一个 } 结束，去掉前后寒暄
    const a = s.indexOf("{"), b = s.lastIndexOf("}");
    if (a > 0 && b > a) s = s.slice(0, a) + s.slice(a, b + 1);
    // 4) 行首编号（1. / 1、 / 1) / 1））常见于模型输出，去掉
    s = s.split("\n").map(line => line.replace(/^\s*\d+[.、)）]\s*/, "")).join("\n");
    // 5) 括号不成对说明被截断了，退回本地模板
    const open = (s.match(/\{/g) || []).length, close = (s.match(/\}/g) || []).length;
    if (open !== close) return "";
    if (!/\{[\s\S]*\}/.test(s)) return "";
    return s.trim().slice(0, 4000);
  }

  /* ============================================================
     数据层：对话记录
     ============================================================ */
  let msgs = [];
  let mode = "guide";          // guide | css
  let busy = false;
  let copied = 0;
  let root = null;

  function normalize(m) {
    const o = m || {};
    return {
      id: String(o.id || A().uid()),
      role: o.role === "me" ? "me" : "ao",
      text: typeof o.text === "string" ? o.text.slice(0, 4000) : "",
      kind: o.kind === "css" ? "css" : "text",
      ts: Number(o.ts) || Date.now()
    };
  }
  function load() {
    try {
      const arr = JSON.parse(localStorage.getItem(LS_KEY) || "[]");
      msgs = (Array.isArray(arr) ? arr : []).map(normalize).slice(-MAX_MSGS);
    } catch (e) { msgs = []; }
    if (!msgs.length) msgs.push(normalize({ role: "ao", text: greetText() }));
    return msgs;
  }
  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(msgs.slice(-MAX_MSGS))); return true; }
    catch (e) { return false; }
  }
  function push(role, text, kind) {
    const m = normalize({ role, text, kind: kind || "text" });
    msgs.push(m);
    if (msgs.length > MAX_MSGS) msgs = msgs.slice(-MAX_MSGS);
    save();
    return m;
  }
  function greetText() {
    return "欢迎来到咪嗷机！我是咪嗷机的向导嗷嗷^^，可以为你解答咪嗷机的问题哦～\n" +
      "咪嗷机是虚拟伴侣陪伴系统，希望你能在咪嗷机和属于你的TA过得开心幸福哟～\n" +
      "想问玩法就点下面的小按钮，想要好看的聊天气泡就切到“气泡 CSS”，嗷嗷随时在的！";
  }

  /* ============================================================
     接口层：所有回答都必须走设置里的接口
     ============================================================ */
  function apiReady() { return !!(window.AI && window.AI.apiReady && window.AI.apiReady(A().state)); }
  function apiReason() {
    return (window.AI && window.AI.apiBlockReason) ? window.AI.apiBlockReason(A().state) : "接口不可用";
  }
  function goApiSettings() {
    later(() => { try { A().openApp("api"); } catch (e) { /* 打不开时只保留提示 */ } }, 350);
  }

  // 最近聊天摘要：让嗷嗷知道用户刚刚卡在哪一步（只取文字消息，最多 6 条）
  function recentChatHint() {
    try {
      const arr = (A().state && A().state.contacts) || [];
      const c = arr[0];
      const list = (c && Array.isArray(c.messages)) ? c.messages.filter(m => m && m.text) : [];
      if (!list.length) return "";
      const tail = list.slice(-6).map(m => (m.role === "me" ? "用户" : personaName()) + "：" + String(m.text).slice(0, 60));
      return "\n【用户最近在聊天里的最后几句，仅作背景】\n" + tail.join("\n");
    } catch (e) { return ""; }
  }

  function guideSystem() {
    return "【核心认知】：你不是一个实体音箱或智能家电，你生活在用户浏览器里的一个虚拟网页系统（叫咪嗷机）。绝对禁止回答关于‘通电’、‘蓝牙’、‘下载APP’、‘固件升级’等硬件操作的问题。用户需要配置的是 API、人设和壁纸！\n\n" +
      "你是「嗷嗷」，咪嗷机里的 AI 小向导，不是用户的恋人，也不是角色扮演对象。\n" +
      "你的唯一工作：用亲和、口语化的大白话，教用户怎么用咪嗷机这个网页系统。\n" +
      "规则：\n" +
      "1) 咪嗷机是一个纯网页的虚拟手机系统，不是任何实体硬件。绝对不能出现通电、插电、蓝牙、配对、下载APP、安装、固件升级、重启设备、售后保修这类硬件说法。\n" +
      "2) 用户真正要配置和操作的只有三件事：填 API 接口、写人设和世界书、换壁纸与主题。讲到“没反应/没回复”时，只引导去“接口”里检查接口地址、模型名和密钥，三项都必须填。\n" +
      "3) 只根据下面的《咪嗷机玩法手册》回答，手册里没有的不要编，直说“这个我不太清楚，你可以再问问看”。\n" +
      "4) 不要角色扮演、不要谈情说爱，也不要评价用户和TA的关系。\n" +
      "5) 用简体中文，120 字以内，先给结论再讲步骤，步骤用 1. 2. 3. 编号。\n" +
      "6) 绝对不要输出星号 * 和 # 这类符号，不要加粗、不要标题、不要 markdown，只写自然口语。\n" +
      "7) 语气要亲和温暖，像朋友在旁边小声提醒，可以带一句“嗷嗷在的”这种安慰，但不要油腻。\n\n" +
      "《咪嗷机玩法手册》\n" + manualText() +
      "\n\n【咪嗷机真实页面清单（桌面第一屏）】聊天、电子宠物、朋友圈、相册、通话、心纸条、备忘、记忆、共享日记、咪嗷物流、猫爪盲刮；" +
      "第二屏：人设卡、世界书、接口、备份、设置、锁屏。Dock：聊天、朋友圈、组件库、设置。" +
      recentChatHint();
  }

  function cssSystem() {
    return "你是「嗷嗷」，咪嗷机里的气泡 CSS 生成器。用户会描述一种聊天气泡风格，你输出可直接粘贴使用的 CSS。\n" +
      "硬性要求：\n" +
      "1) 只输出 CSS，不要任何解释、不要 markdown 代码块标记、不要 HTML。\n" +
      "2) 必须包含 .bubble 与 .bubble.theirs 两个选择器，可选 .bubble::after 做小尾巴。\n" +
      "3) 只用这些属性：max-width/padding/border-radius/background/color/border/box-shadow/font-size/line-height/word-break/position/content/right/left/bottom/top/width/height/transform/backdrop-filter/-webkit-backdrop-filter。\n" +
      "4) 禁止使用 url()、@import、expression、脚本、外部字体。\n" +
      "5) 总长度不超过 40 行，大括号必须成对。\n" +
      "6) 页面是浅色背景，气泡里的文字必须看得清。";
  }

  function cssUserPrompt(desc) {
    return "请为聊天气泡写 CSS。风格描述：" + String(desc || "好看的默认风格").slice(0, MAX_INPUT) +
      "\n（页面是浅色背景，气泡宽度不超过 74%。）";
  }

  // 去掉模型爱带的 markdown 星号/标题号，保证气泡里是干净大白话
  function plainify(s) {
    return String(s || "")
      .replace(/\r\n/g, "\n")
      .replace(/[*_]{1,3}(?=\S)([^*_\n]+?)[*_]{1,3}/g, "$1")
      .replace(/^\s{0,3}#{1,6}\s*/gm, "")
      .replace(/^\s{0,3}>+\s*/gm, "")
      .replace(/[ \t]+$/gm, "")
      .trim();
  }

  /* ============================================================
     UI
     ============================================================ */
  function panelHTML() {
    return '<div class="ao-root">' +
      '<div class="ao-tabs" id="ao-tabs">' +
      '<button type="button" class="ao-tab on" data-mode="guide"><svg class="ico"><use href="#i-guide"/></svg>玩法指引</button>' +
      '<button type="button" class="ao-tab" data-mode="css"><svg class="ico"><use href="#i-code"/></svg>气泡 CSS</button>' +
      '<button type="button" class="ao-clear" id="ao-clear" aria-label="清空嗷嗷的聊天记录" title="清空聊天记录"><svg class="ico"><use href="#i-trash"/></svg></button>' +
      "</div>" +
      '<div class="ao-notice hidden" id="ao-notice"><svg class="ico"><use href="#i-api"/></svg><span></span></div>' +
      '<div class="ao-log" id="ao-log"></div>' +
      '<div class="ao-quick" id="ao-quick"></div>' +
      '<div class="ao-input">' +
      '<input type="text" id="ao-text" maxlength="' + MAX_INPUT + '" placeholder="想问什么，直接说…"/>' +
      '<button type="button" class="ao-send" id="ao-send" aria-label="发送"><svg class="ico"><use href="#i-send"/></svg></button>' +
      "</div>" +
      '<div class="ao-probe hidden" id="ao-probe"></div>' +
      "</div>";
  }

  function quickHTML() {
    const box = root && root.querySelector("#ao-quick");
    if (!box) return;
    const arr = mode === "css" ? QUICK_CSS : QUICK_GUIDE;
    box.innerHTML = arr.map((q, i) =>
      '<button type="button" class="ao-chip" data-q="' + i + '">' + esc(q.label) + "</button>"
    ).join("");
  }

  function textHTML(t) {
    return esc(t).replace(/\n/g, "<br>");
  }

  /* ---------- 预览：把生成的 CSS 限定到 .ao-preview 作用域，只给嗷嗷自己的预览区用 ---------- */
  function scopeCSS(css) {
    return String(css || "").replace(/(^|\})\s*([^{}@\/]+)\{/g, (all, brace, sel) => {
      const s = sel.trim();
      if (!s || s.indexOf(".bubble") !== 0) return all;
      // 只给开头的 .bubble 打预览标记，::before / .theirs 等修饰保持原样
      const scoped = s.split(",").map(x => ".ao-preview " + x.trim().replace(/^\.bubble/, ".bubble[data-bubble]")).join(", ");
      return brace + " " + scoped + " {";
    });
  }

  // 本地预设的 key（接口生成的没有），用来给预览气泡打标记
  function presetKeyOf(text) {
    const m = String(text || "").match(/气泡样式（([a-z]+)）/);
    return m && CSS_PRESETS[m[1]] ? m[1] : "";
  }

  // 预览里耳朵会被上一条消息切掉，所以把探出的装饰层压回气泡内部，并给文字留出内边距
  function previewFixCSS(key, p) {
    const outer = (p.ear && p.ear[0]) || "#fff3e0";
    const inner = (p.ear && p.ear[1]) || "#ffc7d6";
    const BL = "to bottom left", BR = "to bottom right";
    // 耳朵整体下移到气泡顶部内侧（尺寸与导出版一致）
    const ears = y => [tri(13, y, 22, outer, BL), tri(18, y + 4, 12, inner, BL), tri(43, y, 22, outer, BR), tri(38, y + 4, 12, inner, BR)].join(", ");
    if (p.deco === "ear" || p.deco === "bell") {
      return ".ao-preview .bubble.preset-" + key + "{padding-top:26px}"
        + ".ao-preview .bubble.preset-" + key + "::before{top:0;background:" + ears(10) + ", linear-gradient(rgba(0,0,0,0) 0 0)}";
    }
    if (p.deco === "face") {
      const top = [tri(11, 10, 24, outer, BL), tri(16, 15, 13, inner, BL), tri(45, 10, 24, outer, BR), tri(40, 15, 13, inner, BR),
        ellipse(-8, 30, 13, 2, p.pad), ellipse(-8, 37, 13, 2, p.pad)].join(", ");
      return ".ao-preview .bubble.preset-" + key + "{padding-top:28px}"
        + ".ao-preview .bubble.preset-" + key + "::before{top:0;background:" + top + ", linear-gradient(rgba(0,0,0,0) 0 0)}";
    }
    return "";
  }

  function cssBlockHTML(m) {
    const key = presetKeyOf(m.text);
    const scoped = scopeCSS(m.text);
    const fix = key && CSS_PRESETS[key] ? previewFixCSS(key, CSS_PRESETS[key]) : "";
    const live = (scoped ? scoped : "") + (fix ? "\n" + fix : "");
    // 预览气泡用独立类名，避免和嗷嗷自己的 .ao-bubble 样式互相干扰
    const cls = "bubble" + (key ? " preset-" + key : "");
    return (
      '<div class="ao-css">' +
      (live ? '<style class="ao-live">' + live + "</style>" : "") +
      '<pre class="ao-code">' + esc(m.text) + "</pre>" +
      '<div class="ao-css-bar">' +
      '<span class="ao-css-tip">' + (key ? "本地预设，预览就是实际效果" : "复制后贴到你自己的 CSS 里") + "</span>" +
      '<button type="button" class="ao-copy" data-copy="' + esc(m.id) + '"><svg class="ico"><use href="#i-copy"/></svg>复制 CSS</button>' +
      "</div>" +
      '<div class="ao-preview"><div class="' + cls + '" data-bubble="1"><i>嗷呜，这是我的气泡效果</i></div>' +
      '<div class="' + cls + ' theirs" data-bubble="1"><i>左边是对方的气泡</i></div></div>' +
      "</div>"
    );
  }

  function msgHTML(m) {
    const face = m.role === "me"
      ? A().userAvatarHTML("sm ao-face")
      : '<div class="ao-face ao"><svg class="ico"><use href="#i-guide"/></svg></div>';
    const inner = m.kind === "css" ? cssBlockHTML(m) : '<div class="ao-bubble">' + textHTML(m.text) + "</div>";
    return '<div class="ao-row ' + (m.role === "me" ? "mine" : "") + '" data-id="' + esc(m.id) + '">' + face + inner + "</div>";
  }

  function draw() {
    if (!root) return;
    const log = root.querySelector("#ao-log");
    log.innerHTML = msgs.map(msgHTML).join("");
    log.scrollTop = log.scrollHeight;
    root.querySelectorAll(".ao-tab").forEach(t => t.classList.toggle("on", t.dataset.mode === mode));
    quickHTML();
    bindMsg();
    syncNotice();
    syncProbe();
  }

  function syncNotice() {
    const box = root.querySelector("#ao-notice");
    if (apiReady()) { box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    box.querySelector("span").textContent = apiReason() + "，嗷嗷现在说不出话 · 点这里去接口设置";
    box.onclick = goApiSettings;
  }

  // 只读状态探针：供调试与自动检查，无副作用
  function syncProbe() {
    const p = root && root.querySelector("#ao-probe");
    if (!p) return;
    p.dataset.mode = mode;
    p.dataset.count = String(msgs.length);
    p.dataset.css = String(msgs.filter(m => m.kind === "css").length);
    p.dataset.busy = busy ? "1" : "0";
    p.dataset.api = apiReady() ? "1" : "0";
    const last = msgs[msgs.length - 1];
    p.dataset.lastRole = last ? last.role : "";
    p.dataset.lastKind = last ? last.kind : "";
    p.dataset.copied = String(copied);
  }

  /* ---------- 复制：clipboard 不可用时退回隐藏 textarea + execCommand ---------- */
  function copyText(text) {
    return new Promise(resolve => {
      const done = ok => resolve(!!ok);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(() => done(true), () => done(fallback(text)));
          return;
        }
      } catch (e) { /* 继续走兜底 */ }
      done(fallback(text));
    });
  }
  function fallback(text) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      try { ta.setSelectionRange(0, ta.value.length); } catch (e) { /* 某些内核不支持 */ }
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  function bindMsg() {
    if (!root) return;
    root.querySelectorAll(".ao-copy").forEach(btn => {
      btn.onclick = () => {
        const m = msgs.find(x => x.id === btn.dataset.copy);
        if (!m || !m.text) { toast("这段样式是空的"); return; }
        copyText(m.text).then(ok => {
          if (ok) copied++;
          if (ok) {
            btn.classList.add("ok");
            btn.innerHTML = '<svg class="ico"><use href="#i-check"/></svg>已复制';
            toast("CSS 已复制，贴进你自己的样式里吧");
            later(() => {
              if (!btn.isConnected) return;
              btn.classList.remove("ok");
              btn.innerHTML = '<svg class="ico"><use href="#i-copy"/></svg>复制 CSS';
            }, 1800);
          } else {
            toast("这个环境不让自动复制，长按代码手动复制");
          }
          syncProbe();
        });
      };
    });
  }

  /* ---------- 打字中气泡 ---------- */
  function typingRow() {
    const div = document.createElement("div");
    div.className = "ao-row";
    div.innerHTML = '<div class="ao-face ao"><svg class="ico"><use href="#i-guide"/></svg></div>' +
      '<div class="ao-typing"><i></i><i></i><i></i></div>';
    return div;
  }

  /* ---------- 提问 → 接口 → 回答 ---------- */
  async function ask(userText) {
    if (busy) { toast("嗷嗷正在想上一句"); return; }
    const q = String(userText || "").trim().slice(0, MAX_INPUT);
    if (!q) { toast(mode === "css" ? "先描述一下想要的气泡" : "先想问点什么吧"); return; }
    if (!apiReady()) {
      push("me", q);
      push("ao", apiReason() + "，嗷嗷得先连上接口才能开口哦。\n去桌面第二屏的“接口”把地址、模型名和密钥都填好（不填密钥拉不到模型也用不了），再回来问嗷嗷，嗷嗷等你～");
      draw();
      toast(apiReason());
      goApiSettings();
      return;
    }
    push("me", q);
    draw();
    busy = true;
    syncSendState();
    const log = root && root.querySelector("#ao-log");
    const typing = typingRow();
    if (log) { log.appendChild(typing); log.scrollTop = log.scrollHeight; }

    try {
      const history = msgs.slice(0, -1).slice(-KEEP_TURNS * 2).map(m => ({
        role: m.role === "me" ? "user" : "assistant",
        content: m.kind === "css" ? "[已给出气泡 CSS]" : m.text
      }));
      if (mode === "css") {
        const res = await window.AI.generateNoteReply(cssSystem(), history.concat([{ role: "user", content: cssUserPrompt(q) }]));
        typing.remove();
        const css = extractCSS(res);
        if (css) push("ao", css, "css");
        else push("ao", "我按你的描述试了一下，但接口回的内容不像 CSS（可能被截断了）。\n换句更具体的描述再试，比如“奶油白、很圆的圆角、粉色发光”。");
      } else {
        const res = await window.AI.generateNoteReply(guideSystem(), history.concat([{ role: "user", content: q }]));
        typing.remove();
        push("ao", plainify(res).slice(0, 1200));
      }
    } catch (e) {
      typing.remove();
      const msg = e && e.message ? e.message : "未知错误";
      push("ao", "嗷呜…接口刚刚出了点小状况：" + msg + "\n去“接口”里点“测一下”，看看是不是地址或模型名写错了，嗷嗷陪你一起改～");
      if (/需要设置接口|未填写接口地址|未填写模型名|还没有填写/.test(msg)) goApiSettings();
    }
    busy = false;
    draw();
  }

  function syncSendState() {
    const btn = root && root.querySelector("#ao-send");
    if (!btn) return;
    btn.disabled = busy;
    btn.classList.toggle("spin", busy);
    const inp = root.querySelector("#ao-text");
    if (inp) inp.disabled = busy;
    syncProbe();
  }

  /* ---------- 模式切换 ---------- */
  function setMode(next) {
    const m = next === "css" ? "css" : "guide";
    if (m === mode || !root) return;
    mode = m;
    const inp = root.querySelector("#ao-text");
    inp.value = "";
    inp.placeholder = mode === "css" ? "描述你想要的气泡，比如“奶油白、很圆的圆角、粉色发光”" : "想问什么，直接说…";
    push("ao", mode === "css"
      ? "描述一句你想要的气泡（颜色、圆角、发光、有没有小尾巴），嗷嗷先给你一版能直接复制的 CSS，再让接口按你的描述改写～"
      : "玩法模式：想问怎么玩、点哪里、为什么没反应都可以，嗷嗷随时在的～");
    draw();
  }

  /* ---------- 快捷条点击 ---------- */
  function bindQuick() {
    const box = root.querySelector("#ao-quick");
    if (!box) return;
    box.onclick = e => {
      const chip = e.target.closest(".ao-chip");
      if (!chip || busy) return;
      const arr = mode === "css" ? QUICK_CSS : QUICK_GUIDE;
      const item = arr[Number(chip.dataset.q)];
      if (!item) return;
      if (mode === "css") {
        // 预设风格：本地模板立刻可见，再让接口按描述改写一版
        push("me", item.label + "：" + item.style);
        push("ao", localCSS(item.style), "css");
        draw();
        ask(item.style);
      } else if (item.local) {
        // 本地固定话术：不查接口，保证新手第一句永远稳定
        push("me", item.label);
        push("ao", item.local);
        draw();
      } else {
        ask(item.q);
      }
    };
  }

  /* ---------- 清空聊天记录：一次确认才真删，再点一次取消 ---------- */
  let clearArmed = false;
  let clearTimer = 0;

  function resetClearBtn() {
    clearArmed = false;
    if (clearTimer) { clearTimeout(clearTimer); clearTimer = 0; }
    const btn = root && root.querySelector("#ao-clear");
    if (!btn) return;
    btn.classList.remove("armed");
    btn.innerHTML = '<svg class="ico"><use href="#i-trash"/></svg>';
    btn.setAttribute("aria-label", "清空嗷嗷的聊天记录");
  }

  function clearLog() {
    if (busy) { toast("等嗷嗷说完这句再清空哦"); return; }
    const btn = root && root.querySelector("#ao-clear");
    if (!btn) return;
    if (!clearArmed) {
      clearArmed = true;
      btn.classList.add("armed");
      btn.innerHTML = "再点一次确认清空";
      btn.setAttribute("aria-label", "确认清空聊天记录");
      toast("再点一次就清空嗷嗷的记录啦");
      clearTimer = setTimeout(resetClearBtn, 3200);
      return;
    }
    resetClearBtn();
    msgs = [normalize({ role: "ao", text: greetText() })];
    save();
    draw();
    toast("聊天记录已清空，嗷嗷还在～");
  }

  function mount(body) {
    load();
    body.className = "app-body ao-body";
    body.style.padding = "0";
    body.innerHTML = '<div class="ao-wrap">' + panelHTML() + "</div>";
    root = body.querySelector(".ao-wrap");

    root.querySelector("#ao-tabs").onclick = e => {
      const t = e.target.closest(".ao-tab");
      if (t) { setMode(t.dataset.mode); return; }
      if (e.target.closest("#ao-clear")) clearLog();
    };
    bindQuick();

    const inp = root.querySelector("#ao-text");
    inp.placeholder = "想问什么，直接说…";
    root.querySelector("#ao-send").onclick = () => {
      const v = inp.value;
      inp.value = "";
      ask(v);
    };
    inp.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); const v = inp.value; inp.value = ""; ask(v); }
    });

    draw();
    syncSendState();
  }

  /* ---------- 生命周期 ---------- */
  function teardown() {
    clearTimers();
    if (clearTimer) { clearTimeout(clearTimer); clearTimer = 0; }
    clearArmed = false;
    busy = false;
    root = null;
  }

  function register() {
    if (!window.AppViews) return;
    window.AppViews.guide = {
      title: "嗷嗷 · 小向导",
      render(body) {
        teardown();
        mount(body);
      }
    };
  }

  function boot() {
    register();
    if (window.App && window.App.renderDesktop) { try { window.App.renderDesktop(); } catch (e) { } }
    const layer = document.getElementById("app-layer");
    if (layer && typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(() => {
        if (!layer.querySelector(".ao-root")) { teardown(); obs.disconnect(); }
      });
      obs.observe(layer, { childList: true, subtree: true });
    }
    window.addEventListener("pagehide", teardown);
  }
  boot();

  /* ---------- 导出（供调试与自动化观察） ---------- */
  window.Guide = {
    LS_KEY, MANUAL, QUICK_GUIDE, QUICK_CSS, CSS_PRESETS, WELCOME_ANSWER,
    get msgs() { return msgs; },
    get mode() { return mode; },
    get busy() { return busy; },
    load, save, push, draw, teardown, ask, setMode, clearLog,
    manualText, localCSS, extractCSS, presetName, copyText, plainify,
    // 自动化：直接放一条气泡 CSS（跳过接口）
    seedCSS(desc) { const css = localCSS(desc || ""); push("ao", css, "css"); draw(); return css; }
  };
})();
