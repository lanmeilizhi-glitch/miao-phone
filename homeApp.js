/* =====================================================================
 * 《家》 · Home App
 * 第一步：户型导航图 + 房间切换（纯静态 UI）
 * 风格：浅色燕麦 + 极简毛玻璃；动效只用 transform / opacity，绝不卡顿。
 * 所有 DOM、CSS、图标均由本文件自包含注入，不依赖外部资源。
 * 对外接口：window.HomeApp.open() / window.HomeApp.close() / window.HomeApp.isOpen()
 * ===================================================================== */
(function () {
  'use strict';

  var APP_ID = 'home-app';
  var DESKTOP_ID = 'app-home';   // 桌面图标 id（在 app.js 的 ALL_APPS 中注册）
  var NS = 'ha-';
  var injected = false;
  var root = null;
  var currentRoom = null;   // null = 户型图；否则为房间 id
  var busy = false;         // 过渡期间锁，避免连点触发重排
  var code = '';            // 当前输入的 4 位密码
  var CODE_LEN = 4;
  var LS = {
    num: 'home_door_number', note: 'home_welcome_note', pwd: 'home_password',
    sign: 'door_sign', sticker: 'door_sticker', mat: 'door_mat',
    room: 'home_room_items_'   /* 房间物品缓存前缀，后面拼房间 id */
  };
  var DEFAULTS = { num: '0402', note: '欢迎回家', pwd: '0000', sign: 'Zaneの猫窝', sticker: '🐾', mat: 'Welcome' };
  var homePassword = DEFAULTS.pwd;   // 真实密码，仅存在本机 localStorage
  var toastTimer = 0;
  var longPressTimer = 0;
  var longPressFired = false;
  var modalPrompt = null;   // 当前自定义弹窗的回调与校验配置

  /* ---------- localStorage 读写（失败时退回默认值，不阻断 UI） ---------- */
  function lsGet(key, fallback) {
    try {
      var v = window.localStorage.getItem(key);
      return (v === null || v === '') ? fallback : v;
    } catch (err) { return fallback; }
  }

  function lsSet(key, value) {
    try { window.localStorage.setItem(key, value); return true; } catch (err) { return false; }
  }

  function loadDoorSettings() {
    homePassword = lsGet(LS.pwd, DEFAULTS.pwd);
  }

  /* ---------- 房间数据（静态） ---------- */
  var ROOMS = [
    { id: 'master',  name: '主卧',   icon: 'bed',    tint: '#EAD9C2', desc: '一张大床，一盏暖灯' },
    { id: 'second',  name: '次卧',   icon: 'bed2',   tint: '#E4DCCB', desc: '留给远道而来的你' },
    { id: 'kitchen', name: '厨房',   icon: 'pot',    tint: '#F0E1C8', desc: '烟火气都在这里' },
    { id: 'study',   name: '书房',   icon: 'book',   tint: '#E1E4D6', desc: '一本书，一下午' },
    { id: 'bath',    name: '浴室',   icon: 'bath',   tint: '#DDE6E6', desc: '热水已经放好了' },
    { id: 'pet',     name: '宠物房', icon: 'paw',    tint: '#F2E3D4', desc: '喵呜，欢迎光临' },
    { id: 'custom',  name: '自定义房间', icon: 'star', tint: '#EDE0E4', desc: '由你来定义' }
  ];

  /* ---------- 房间物品：本地写死兜底假数据（接口失败/解析失败时直接用） ---------- */
  var ROOM_FALLBACK = {
    master: {
      quote: '灯给你留着',
      items: [
        { icon: 'lamp', name: '暖灯', desc: '你怕黑，留的' },
        { icon: 'bed', name: '大枕头', desc: '上面有你的味道' },
        { icon: 'glass', name: '温水', desc: '床头柜上，怕你渴' },
        { icon: 'book', name: '没看完的书', desc: '书签停在你那页' },
        { icon: 'toy', name: '那只玩偶', desc: '你说它像我' }
      ]
    }
  };

  /* AI 的 icon 字段 → 真实图标名；未知值统一用 other（星形） */
  var ITEM_ICON = {
    bed: 'bed', lamp: 'lamp', book: 'book', glass: 'glass',
    toy: 'toy', clothes: 'clothes', other: 'star'
  };

  /* 当前房间物品（icon/name/desc 已清洗），点卡片时取 desc 弹详情 */
  var roomItems = [];
  var roomAiBusy = false;

  /* ---------- 极简 SVG 图标（24x24 线条，stroke 继承 currentColor） ---------- */
  var ICONS = {
    bed: '<path d="M3 18v-7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v7"/><path d="M3 15h18"/><path d="M3 18v2M21 18v2"/><path d="M7 9V7.5A1.5 1.5 0 0 1 8.5 6h7A1.5 1.5 0 0 1 17 7.5V9"/>',
    bed2: '<path d="M3 18v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6"/><path d="M3 15h18"/><path d="M3 18v2M21 18v2"/><rect x="6.5" y="7" width="4.5" height="3" rx="1.2"/><rect x="13" y="7" width="4.5" height="3" rx="1.2"/>',
    pot: '<path d="M4 10h16v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M4 12H2.5M20 12h1.5"/><path d="M8 6.5c0-1.2 1.4-1.2 1.4-2.4M12 6.5c0-1.2 1.4-1.2 1.4-2.4"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H19v3H6.5"/><path d="M9 7.5h6M9 11h4"/>',
    bath: '<path d="M4 12h16v2a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M6 12V6.5A2.5 2.5 0 0 1 8.5 4c1.2 0 2 .6 2.4 1.5"/><path d="M8.6 6.6 11 5"/><path d="M6 19l-1 2M18 19l1 2"/>',
    paw: '<ellipse cx="8" cy="8.5" rx="1.8" ry="2.4"/><ellipse cx="16" cy="8.5" rx="1.8" ry="2.4"/><ellipse cx="4.6" cy="13" rx="1.6" ry="2"/><ellipse cx="19.4" cy="13" rx="1.6" ry="2"/><path d="M12 12.2c2.6 0 5 2.1 5 4.4 0 1.9-1.6 3-3.4 2.6-.7-.2-1.3-.2-1.6-.2s-.9 0-1.6.2C8.6 19.6 7 18.5 7 16.6c0-2.3 2.4-4.4 5-4.4z"/>',
    star: '<path d="M12 4.2l2.4 4.9 5.4.8-3.9 3.8.9 5.3-4.8-2.5-4.8 2.5.9-5.3L4.2 9.9l5.4-.8z"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    home: '<path d="M4 11 12 4l8 7v8a1.5 1.5 0 0 1-1.5 1.5H14v-6h-4v6H5.5A1.5 1.5 0 0 1 4 19z"/>',
    plan: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M10 4.5v6.5M10 11h9.5M14.5 11v8.5"/>',
    door: '<path d="M6 20V5.5A1.5 1.5 0 0 1 7.5 4h9A1.5 1.5 0 0 1 18 5.5V20"/><path d="M4 20h16"/><circle cx="14.6" cy="12.4" r="1"/>',
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.6"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/><path d="M12 14.2v2.4"/>',
    /* 魔法棒：“让Ta布置”一键生成装饰 */
    wand: '<path d="M4 20 15.5 8.5"/><path d="M14 5.2l.9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9z"/><path d="M19 12.4l.6 1.3 1.3.6-1.3.6-.6 1.3-.6-1.3-1.3-.6 1.3-.6z"/><path d="M7.6 4.2l.5 1.1 1.1.5-1.1.5-.5 1.1-.5-1.1L6 6.3l1.1-.5z"/>',
    /* 房间物品图标（AI 的 icon 字段映射）：暖灯 / 水杯 / 玩偶 / 衣服 / 刷新 */
    lamp: '<path d="M9.5 4h5l2.6 7.5H6.9z"/><path d="M12 11.5V18"/><path d="M8.6 20.5h6.8"/>',
    glass: '<path d="M7 4h10l-1.2 14.2A2 2 0 0 1 13.8 20h-3.6a2 2 0 0 1-2-1.8z"/><path d="M7.6 10h8.8"/>',
    toy: '<circle cx="12" cy="14" r="5.2"/><circle cx="6.6" cy="6.6" r="2.3"/><circle cx="17.4" cy="6.6" r="2.3"/><path d="M10.4 13.2h.01M13.6 13.2h.01"/>',
    clothes: '<path d="M9 4 5 6.6l1.7 3.2L8.5 8.6V20h7V8.6l1.8 1.2L19 6.6 15 4a3 3 0 0 1-6 0z"/>',
    refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5"/><path d="M19.5 4v4h-4"/>'
  };

  function svg(name, cls) {
    return '<svg class="' + NS + 'ico ' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  /* ---------- 样式（燕麦 + 毛玻璃；动画只用 transform/opacity） ---------- */
  var CSS = [
    '#' + APP_ID + '{position:fixed;inset:0;z-index:9990;display:none;overflow:hidden;box-sizing:border-box;',
    'font-family:-apple-system,"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei",sans-serif;',
    'color:#5C5145;-webkit-tap-highlight-color:transparent;user-select:none;}',
    /* 顶部安全区：强制内边距避开状态栏/灵动岛；border-box 保证底部卡片不溢出屏幕 */
    '#' + APP_ID + '.is-open{display:block;padding-top:calc(env(safe-area-inset-top) + 20px) !important;',
    'height:100dvh;max-height:100dvh;}',
    /* 未打开时整层不参与命中测试，避免透明层盖住页面其他元素 */
    '#' + APP_ID + ':not(.is-open){pointer-events:none;}',
    /* 内嵌在主程序 App 层时填满 .app-body（App 层自带左上角“<”返回，因此隐藏自己的顶栏） */
    '.app-body #' + APP_ID + '{position:absolute;inset:0;z-index:1;height:auto;max-height:none;padding-top:0 !important;}',
    '.app-body #' + APP_ID + ' .ha-bar{display:none;}',
    /* 内嵌时状态栏与灵动岛直接盖在 App 层上，顶部必须让开：env + 46px，并兜底 76px */
    '.app-body #' + APP_ID + ' .ha-stage{padding:calc(16px + max(env(safe-area-inset-top) + 46px, 76px)) 16px calc(18px + env(safe-area-inset-bottom));}',
    /* 内嵌时门屏同样强制下移（上条规则已用 !important，这里再补一条同权重覆盖）*/
    '.app-body #' + APP_ID + ' #home-door-screen{padding-top:20vh !important;}',

    /* 燕麦底 + 两团柔光（纯装饰，静态不重绘） */
    '#' + APP_ID + ' .ha-bg{position:absolute;inset:0;background:linear-gradient(165deg,#F7F2E9 0%,#F2EADC 46%,#EDE2D2 100%);}',
    /* 背景与柔光纯装饰，不参与命中测试，避免盖住房间格 */
    '#' + APP_ID + ' .ha-bg,#' + APP_ID + ' .ha-blob{pointer-events:none;}',
    '#' + APP_ID + ' .ha-blob{position:absolute;border-radius:50%;filter:blur(48px);opacity:.55;}',
    '#' + APP_ID + ' .ha-blob.a{width:62%;aspect-ratio:1;left:-16%;top:-8%;background:#F3E2CB;}',
    '#' + APP_ID + ' .ha-blob.b{width:56%;aspect-ratio:1;right:-14%;bottom:-6%;background:#E4E7DA;}',

    /* 通用毛玻璃 */
    '#' + APP_ID + ' .ha-glass{background:rgba(255,252,246,.62);backdrop-filter:blur(18px) saturate(1.2);',
    '-webkit-backdrop-filter:blur(18px) saturate(1.2);border:1px solid rgba(255,255,255,.7);',
    'box-shadow:0 10px 30px rgba(122,105,82,.12);}',

    /* 顶栏：安全区取 env 与 26px 的较大值，部分 WebView 的 env(safe-area-inset-top) 为 0 */
    '#' + APP_ID + ' .ha-bar{position:absolute;left:14px;right:14px;top:calc(10px + max(env(safe-area-inset-top), 26px));',
    'height:52px;border-radius:20px;display:flex;align-items:center;padding:0 8px;z-index:5;}',
    '#' + APP_ID + ' .ha-btn{width:38px;height:38px;border:0;border-radius:14px;background:rgba(255,255,255,.55);',
    'color:#7A6A56;display:grid;place-items:center;cursor:pointer;transition:transform .18s ease;}',
    '#' + APP_ID + ' .ha-btn:active{transform:scale(.9);}',
    '#' + APP_ID + ' .ha-title{flex:1;text-align:center;font-size:17px;font-weight:600;letter-spacing:2px;color:#5F5346;}',
    '#' + APP_ID + ' .ha-title small{display:block;font-size:10px;font-weight:400;letter-spacing:3px;color:#A79884;margin-top:1px;}',

    /* 场景层：户型图 / 房间内部，绝对叠放，切换只动 transform/opacity；顶部让开安全区与顶栏 */
    '#' + APP_ID + ' .ha-stage{position:absolute;inset:0;padding:calc(76px + max(env(safe-area-inset-top), 26px)) 16px calc(20px + env(safe-area-inset-bottom));',
    'box-sizing:border-box;overflow:hidden;}',
    '#' + APP_ID + ' .ha-view{position:absolute;inset:0;padding:inherit;box-sizing:border-box;will-change:transform,opacity;}',
    '#' + APP_ID + ' .ha-view.plan{transform:none;opacity:1;transition:transform .42s cubic-bezier(.22,.8,.28,1),opacity .3s ease;}',
    '#' + APP_ID + ' .ha-view.room{transform:scale(1.06);opacity:0;visibility:hidden;pointer-events:none;',
    'transition:transform .42s cubic-bezier(.22,.8,.28,1),opacity .3s ease,visibility 0s linear .42s;}',
    '#' + APP_ID + '.in-room .ha-view.plan{transform:scale(.92);opacity:0;visibility:hidden;pointer-events:none;}',
    '#' + APP_ID + '.in-room .ha-view.room{transform:none;opacity:1;visibility:visible;pointer-events:auto;',
    'transition:transform .42s cubic-bezier(.22,.8,.28,1),opacity .3s ease,visibility 0s;}',

    /* 户型图：CSS Grid */
    /* 户型图：CSS Grid（行高用 fr + minmax(0,1fr)，保证整图收缩到安全区以下，不被状态栏遮住） */
    '#' + APP_ID + ' .ha-plan{display:grid;grid-template-columns:repeat(4,1fr);grid-template-rows:repeat(3,minmax(0,1fr)) minmax(0,28px);gap:10px;',
    'height:100%;padding:10px;border-radius:28px;box-sizing:border-box;}',
    '#' + APP_ID + ' .ha-room{position:relative;border:0;border-radius:22px;overflow:hidden;cursor:pointer;',
    'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:8px 4px;',
    'background:rgba(255,252,246,.66);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);',
    'border:1px solid rgba(255,255,255,.75);box-shadow:0 6px 18px rgba(122,105,82,.10);',
    'transition:transform .2s ease,box-shadow .2s ease;color:#6B5D4B;touch-action:manipulation;}',
    '#' + APP_ID + ' .ha-room:active{transform:scale(.955);box-shadow:0 3px 10px rgba(122,105,82,.16);}',
    '#' + APP_ID + ' .ha-room .ha-tint{position:absolute;left:8px;top:8px;width:26px;height:26px;border-radius:9px;',
    'opacity:.85;}',
    '#' + APP_ID + ' .ha-room .ha-ico{width:30px;height:30px;}',
    '#' + APP_ID + ' .ha-room .ha-rname{font-size:13px;font-weight:600;letter-spacing:1px;}',
    '#' + APP_ID + ' .ha-room .ha-reno{position:absolute;right:9px;bottom:7px;font-size:9px;color:#B4A690;letter-spacing:1px;}',
    /* 户型布局：主卧 / 次卧 / 厨房 / 书房 / 浴室 / 宠物房 / 自定义 */
    '#' + APP_ID + ' [data-cell="master"]{grid-column:1/3;grid-row:1/3;}',
    '#' + APP_ID + ' [data-cell="second"]{grid-column:3/5;grid-row:1/2;}',
    '#' + APP_ID + ' [data-cell="kitchen"]{grid-column:3/5;grid-row:2/3;}',
    '#' + APP_ID + ' [data-cell="study"]{grid-column:1/2;grid-row:3/4;}',
    '#' + APP_ID + ' [data-cell="bath"]{grid-column:2/3;grid-row:3/4;}',
    '#' + APP_ID + ' [data-cell="pet"]{grid-column:3/4;grid-row:3/4;}',
    '#' + APP_ID + ' [data-cell="custom"]{grid-column:4/5;grid-row:3/4;}',
    '#' + APP_ID + ' .ha-plan-cap{grid-column:1/5;grid-row:4/5;display:flex;align-items:center;justify-content:center;gap:8px;',
    'font-size:11px;color:#A79884;letter-spacing:2px;}',
    '#' + APP_ID + ' .ha-plan-cap .ha-ico{width:14px;height:14px;}',

    /* 房间内部：不透明实底（修“透底”）+ 极浅暖色渐变；顶部标题，中间物品网格，底部返回与刷新 */
    '#' + APP_ID + ' .ha-room-view{position:relative;height:100%;border-radius:28px;display:flex;flex-direction:column;',
    'align-items:stretch;box-sizing:border-box;padding:20px 16px 16px;text-align:center;overflow:hidden;',
    'background:#F5F3EC !important;border:1px solid rgba(255,255,255,.8);',
    'box-shadow:0 10px 30px rgba(122,105,82,.14);}',
    /* 房间头部：图标 + 房名 + AI 生成的感慨 */
    '#' + APP_ID + ' .ha-room-head{flex:0 0 auto;display:flex;flex-direction:column;align-items:center;gap:5px;}',
    '#' + APP_ID + ' .ha-room-badge{width:52px;height:52px;border-radius:19px;display:grid;place-items:center;',
    'background:rgba(255,255,255,.72);color:#8A7860;box-shadow:0 8px 20px rgba(122,105,82,.14);}',
    '#' + APP_ID + ' .ha-room-badge .ha-ico{width:26px;height:26px;}',
    '#' + APP_ID + ' .ha-room-title{margin:0;font-size:19px;font-weight:600;letter-spacing:4px;color:#5F5346;}',
    '#' + APP_ID + ' .ha-room-quote{margin:0;font-size:12px;font-weight:300;letter-spacing:1.5px;color:#A79884;',
    'max-width:92%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    /* 物品网格：毛玻璃白底圆角卡片，可滚动（只滚容器，不动整页） */
    '#' + APP_ID + ' .ha-items{flex:1 1 auto;min-height:0;margin:14px 0 0;display:grid;',
    'grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;align-content:start;',
    'overflow-y:auto;-webkit-overflow-scrolling:touch;padding:2px;}',
    '#' + APP_ID + ' .ha-item-list{grid-column:1/3;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));',
    'gap:10px;margin:0;padding:0;list-style:none;}',
    '#' + APP_ID + ' .ha-item{border:0;border-radius:20px;padding:14px 10px;box-sizing:border-box;text-align:left;',
    'display:flex;flex-direction:column;align-items:flex-start;gap:6px;cursor:pointer;',
    'font-family:inherit;color:#6B5D4B;background:rgba(255,252,246,.72);',
    'backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.8);',
    'box-shadow:0 6px 18px rgba(122,105,82,.1);touch-action:manipulation;',
    'transition:transform .18s ease,box-shadow .18s ease;}',
    /* 列表项不是卡片，不能拉成拉伸高度 */
    '#' + APP_ID + ' .ha-item-list>li{display:flex;}',
    '#' + APP_ID + ' .ha-item-list .ha-item{flex:1 1 auto;}',
    '#' + APP_ID + ' .ha-item:active{transform:scale(.955);box-shadow:0 3px 10px rgba(122,105,82,.18);}',
    '#' + APP_ID + ' .ha-item .ha-ico{width:24px;height:24px;color:#A38C6D;}',
    '#' + APP_ID + ' .ha-item-name{font-size:13px;font-weight:600;letter-spacing:1px;}',
    '#' + APP_ID + ' .ha-item-desc{font-size:10px;font-weight:300;line-height:1.45;letter-spacing:.5px;',
    'color:#A79884;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}',
    /* 加载中 / 空状态 */
    '#' + APP_ID + ' .ha-items-empty{grid-column:1/3;display:grid;place-items:center;min-height:120px;',
    'border:1.5px dashed rgba(150,132,106,.35);border-radius:20px;color:#B4A690;font-size:11px;letter-spacing:2px;}',
    /* 加载中：小圈旋转（只动 transform，不重排） */
    '#' + APP_ID + ' .ha-spin{width:18px;height:18px;border-radius:50%;border:2px solid rgba(150,132,106,.3);',
    'border-top-color:#B79C76;margin-right:9px;animation:' + APP_ID + '-spin .9s linear infinite;}',
    '@keyframes ' + APP_ID + '-spin{to{transform:rotate(360deg);}}',
    /* 底部两个按钮：回到户型图 + 让 Ta 重新整理 */
    '#' + APP_ID + ' .ha-room-acts{flex:0 0 auto;display:flex;justify-content:center;gap:10px;margin-top:12px;}',
    /* 按钮里的文案容器：整理中换成“Ta 正在整理…” */
    '#' + APP_ID + ' .ha-back-plan>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '#' + APP_ID + ' .ha-back-plan{border:0;border-radius:999px;padding:11px 18px;font-size:12px;letter-spacing:1.5px;',
    'font-family:inherit;color:#6B5D4B;background:rgba(255,255,255,.72);',
    'box-shadow:0 6px 16px rgba(122,105,82,.14);cursor:pointer;touch-action:manipulation;',
    'display:inline-flex;align-items:center;gap:7px;transition:transform .18s ease,opacity .2s ease;}',
    '#' + APP_ID + ' .ha-back-plan:active{transform:scale(.93);}',
    '#' + APP_ID + ' .ha-back-plan.busy{opacity:.55;pointer-events:none;}',
    '#' + APP_ID + ' .ha-back-plan.accent{color:#FBF7EF;background:linear-gradient(180deg,#B79C76,#9C8058);}',
    '#' + APP_ID + ' .ha-back-plan .ha-ico{width:16px;height:16px;}',
    /* 整理进度：卡在底部按钮上方，只在 .ha-room-view.busy 时显示；进度条只动 transform */
    '#' + APP_ID + ' .ha-progress{display:none;flex:0 0 auto;margin-top:12px;padding:11px 14px;box-sizing:border-box;',
    'border-radius:18px;background:rgba(255,252,246,.78);border:1px solid rgba(255,255,255,.85);',
    'box-shadow:0 6px 16px rgba(122,105,82,.1);text-align:left;}',
    '#' + APP_ID + ' .ha-room-view.busy .ha-progress{display:block;}',
    '#' + APP_ID + ' .ha-room-view.busy .ha-back-plan.accent{opacity:.55;pointer-events:none;}',
    '#' + APP_ID + ' .ha-progress-top{display:flex;align-items:center;justify-content:space-between;gap:10px;',
    'font-size:11px;font-weight:300;letter-spacing:1.5px;color:#8A7860;}',
    '#' + APP_ID + ' .ha-progress-pct{font-size:11px;letter-spacing:1px;color:#B79C76;font-variant-numeric:tabular-nums;}',
    '#' + APP_ID + ' .ha-progress-bar{position:relative;height:4px;margin-top:8px;border-radius:999px;overflow:hidden;',
    'background:rgba(150,132,106,.18);}',
    '#' + APP_ID + ' .ha-progress-bar i{position:absolute;left:0;top:0;bottom:0;width:100%;border-radius:999px;',
    'background:linear-gradient(90deg,#C9B08B,#9C8058);transform-origin:left center;',
    'transform:scaleX(var(--ha-p,0));transition:transform .45s ease;}',
    '#' + APP_ID + ' .ha-progress-tip{margin:7px 0 0;font-size:10px;font-weight:300;line-height:1.5;',
    'letter-spacing:.5px;color:#B4A690;}',
    /* 物品详情弹窗（复用 .ha-modal/.ha-card）：图标 + 名称 + 背后的故事 */
    '#' + APP_ID + ' .ha-detail-icon{width:56px;height:56px;margin:2px auto 10px;border-radius:20px;display:grid;',
    'place-items:center;color:#8A7860;background:rgba(255,255,255,.78);box-shadow:inset 0 1px 0 rgba(255,255,255,.9);}',
    '#' + APP_ID + ' .ha-detail-icon .ha-ico{width:28px;height:28px;}',
    '#' + APP_ID + ' .ha-detail-name{margin:0 0 8px;font-size:17px;font-weight:600;letter-spacing:2px;',
    'color:#5F5346;text-align:center;}',
    '#' + APP_ID + ' .ha-detail-desc{margin:0;font-size:13px;font-weight:300;line-height:1.7;letter-spacing:1px;',
    'color:#8A7860;text-align:center;word-break:break-word;}',

    /* ===== 入户门与密码锁（初始界面，纯 CSS 画门与键盘）===== */
    /* 门屏：整屏 flex 垂直居中；强制 padding-top:20vh !important 把门再往下推，避开状态栏/灵动岛；
       padding-bottom 额外 8vh 让门视觉居中偏下；box-sizing:border-box 保证键盘不溢出屏幕 */
    '#' + APP_ID + ' #home-door-screen{position:absolute;inset:0;z-index:8;display:flex;',
    'flex-direction:column;align-items:center;justify-content:center;',
    'gap:clamp(10px,2.4vh,20px);',
    'padding:20vh 22px calc(8vh + 20px + env(safe-area-inset-bottom)) !important;',
    'padding-top:20vh !important;',
    'box-sizing:border-box;overflow:hidden;',
    /* 燕麦墙面：渐变 + 极淡斜纹（background-blend 纯背景，不重绘） */
    'background:linear-gradient(168deg,#F8F3EA 0%,#F1E8D9 52%,#E9DDCA 100%),',
    'repeating-linear-gradient(115deg,rgba(255,255,255,.5) 0 2px,rgba(0,0,0,0) 2px 7px);',
    'background-blend-mode:soft-light;opacity:1;',
    'transition:opacity .42s ease,transform .42s cubic-bezier(.22,.8,.28,1);}',
    /* 开门：门屏淡出并上移，只动 opacity/transform，不重排 */
    '#' + APP_ID + '.door-open #home-door-screen{opacity:0;transform:translateY(-16px) scale(.98);pointer-events:none;}',
    /* 户型图容器初始隐藏，开门后淡入 */
    '#' + APP_ID + ' #home-layout-map{opacity:0;visibility:hidden;transition:opacity .42s ease,visibility 0s linear .42s;}',
    '#' + APP_ID + '.door-open #home-layout-map{opacity:1;visibility:visible;transition:opacity .42s ease,visibility 0s;}',
    /* 门上方小牌：展示门牌号 */
    '#' + APP_ID + ' .ha-door-plate{padding:6px 16px;border-radius:999px;font-size:11px;font-weight:500;',
    'letter-spacing:4px;color:#8A7860;background:rgba(255,252,246,.74);',
    'backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.75);',
    'box-shadow:0 4px 14px rgba(122,105,82,.12);}',
    /* 极淡提示：轻触门把手开门；点把手后淡出 */
    '#' + APP_ID + ' .ha-door-hint{margin:0;font-size:12px;font-weight:300;letter-spacing:3px;',
    'color:rgba(122,106,86,.55);text-align:center;transition:opacity .3s ease;}',
    '#' + APP_ID + '.pad-open .ha-door-hint{opacity:0;}',

    /* 门框：凹进墙里（inset 阴影），把门板包在里面制造厚度 */
    '#' + APP_ID + ' .ha-door-frame{position:relative;width:min(62vw,236px);aspect-ratio:3/4.1;border-radius:20px;',
    'padding:9px;box-sizing:border-box;background:linear-gradient(180deg,#DCCFB8,#C9B99E);',
    'box-shadow:inset 0 3px 8px rgba(96,80,60,.34),inset 0 -2px 4px rgba(96,80,60,.2),0 1px 0 rgba(255,255,255,.7);}',
    /* 门体：哑光燕麦木纹 + 深色边框 + 向内阴影；整块可点 */
    '#' + APP_ID + ' .ha-door{position:relative;width:100%;height:100%;border-radius:14px;cursor:pointer;',
    'background:linear-gradient(112deg,#F5EADA 0%,#EADCC5 22%,#F3E7D3 38%,#E6D6BB 58%,#F0E3CF 76%,#E8D9C1 100%);',
    'border:1px solid rgba(150,126,96,.55);touch-action:manipulation;transition:transform .18s ease;',
    'box-shadow:inset 0 2px 3px rgba(255,255,255,.7),inset 0 -3px 6px rgba(105,86,64,.24),',
    'inset 3px 0 6px rgba(105,86,64,.16),inset -3px 0 6px rgba(105,86,64,.16);}',
    '#' + APP_ID + ' .ha-door:active{transform:scale(.988);}',
    /* 极淡木纹丝（背景图，不重绘） */
    '#' + APP_ID + ' .ha-door::before{content:"";position:absolute;inset:0;border-radius:14px;pointer-events:none;',
    'background:repeating-linear-gradient(92deg,rgba(150,126,96,.09) 0 1px,rgba(0,0,0,0) 1px 9px);}',
    /* 门芯板：上下两块，带内阴影，增强厚度 */
    '#' + APP_ID + ' .ha-door-panel{position:absolute;left:12%;right:12%;border-radius:10px;pointer-events:none;',
    'background:linear-gradient(180deg,rgba(255,255,255,.32),rgba(160,138,110,.12));',
    'box-shadow:inset 0 1px 0 rgba(255,255,255,.5),inset 0 2px 3px rgba(105,86,64,.24),inset 0 -1px 0 rgba(255,255,255,.5);}',
    '#' + APP_ID + ' .ha-door-panel.top{top:11%;height:31%;}',
    '#' + APP_ID + ' .ha-door-panel.bottom{top:52%;height:33%;}',
    /* 门牌号小牌：贴在门正上方 */
    '#' + APP_ID + ' .ha-door-num{position:absolute;left:50%;top:4.5%;transform:translateX(-50%);',
    'min-width:46px;padding:4px 10px;border-radius:10px;font-size:12px;font-weight:600;letter-spacing:2px;',
    'color:#7C6A52;text-align:center;background:linear-gradient(180deg,#FFFCF6,#F2E7D6);',
    'border:1px solid rgba(255,255,255,.9);box-shadow:0 3px 8px rgba(122,105,82,.18),inset 0 1px 0 rgba(255,255,255,.9);}',
    /* 门牌号与挂牌可点（自定义）；pointer-events 让开把手与门板其他区域 */
    '#' + APP_ID + ' .ha-door-num,#' + APP_ID + ' .ha-tag{cursor:pointer;pointer-events:auto;touch-action:manipulation;}',
    /* 下压式金属把手：底板 + 手柄 + 反光 */
    '#' + APP_ID + ' .ha-knob{position:absolute;right:8%;top:46%;width:54px;height:40px;border:0;padding:0;',
    'background:transparent;cursor:pointer;touch-action:manipulation;display:block;}',
    '#' + APP_ID + ' .ha-knob-rose{position:absolute;right:0;top:50%;transform:translateY(-50%);',
    'width:20px;height:34px;border-radius:11px;',
    'background:linear-gradient(135deg,#F1E8D8 0%,#CDB896 45%,#A78F6D 100%);',
    'box-shadow:inset 0 1px 2px rgba(255,255,255,.85),inset 0 -2px 3px rgba(96,80,60,.35),0 3px 8px rgba(96,80,60,.26);}',
    '#' + APP_ID + ' .ha-knob-lever{position:absolute;right:12px;top:50%;transform:translateY(-50%);',
    'width:36px;height:13px;border-radius:8px 6px 6px 8px;transform-origin:right center;',
    'background:linear-gradient(180deg,#FBF6EC 0%,#DCC9A9 34%,#B79E7B 68%,#8F7857 100%);',
    'box-shadow:inset 0 1px 1px rgba(255,255,255,.95),inset 0 -2px 3px rgba(96,80,60,.4),0 4px 10px rgba(96,80,60,.3);',
    'transition:transform .22s cubic-bezier(.3,.7,.3,1);}',
    /* 把手上微弱的反光 */
    '#' + APP_ID + ' .ha-knob-lever::after{content:"";position:absolute;left:5px;top:2px;width:16px;height:3px;',
    'border-radius:3px;background:rgba(255,255,255,.82);filter:blur(.4px);}',
    '#' + APP_ID + ' .ha-knob:active .ha-knob-lever{transform:translateY(-50%) rotate(11deg);}',
    /* 把手上挂的极简小卡片：“欢迎回家” */
    '#' + APP_ID + ' .ha-tag{position:absolute;right:5%;top:calc(46% + 30px);width:52px;padding:7px 3px;',
    'border-radius:9px;font-size:9px;line-height:1.4;letter-spacing:1px;color:#8A7860;text-align:center;',
    'background:linear-gradient(180deg,#FFFDF8,#F1E5D2);border:1px solid rgba(160,138,110,.3);',
    'box-shadow:0 5px 12px rgba(96,80,60,.2);transform-origin:top center;',
    'animation:' + APP_ID + '-sway 5.4s ease-in-out infinite;}',
    '#' + APP_ID + ' .ha-tag::before{content:"";position:absolute;left:50%;top:-8px;transform:translateX(-50%);',
    'width:1px;height:9px;background:rgba(140,120,96,.55);}',
    '@keyframes ' + APP_ID + '-sway{0%,100%{transform:rotate(-2.4deg);}50%{transform:rotate(2.4deg);}}',
    /* 门微微震动：只动 transform，动画结束后移除 class */
    '#' + APP_ID + ' .ha-door.knock{animation:' + APP_ID + '-knock .42s cubic-bezier(.36,.07,.19,.97);}',
    '@keyframes ' + APP_ID + '-knock{0%,100%{transform:translateX(0);}18%{transform:translateX(-4px) rotate(-.5deg);}',
    '38%{transform:translateX(4px) rotate(.5deg);}58%{transform:translateX(-3px);}78%{transform:translateX(2px);}}',
    /* ===== 人设专属装饰：z-index 高于门板；可点（点击弹自定义弹窗），pointer-events:auto 确保真能点到 ===== */
    '#' + APP_ID + ' .ha-deco{position:absolute;z-index:10;pointer-events:auto;cursor:pointer;',
    'touch-action:manipulation;-webkit-tap-highlight-color:transparent;}',
    '#' + APP_ID + ' .ha-deco:active{transform:scale(.93);}',
    /* 脚垫靠 transform 居中，点下时不能丢掉 translateX，否则整块会跳到右边 */
    '#' + APP_ID + ' .ha-mat:active{transform:translateX(-50%) scale(.96);}',
    /* 左上角挂件：小挂绳 + 木牌，极慢摆动 */
    '#' + APP_ID + ' .ha-deco-pendant{left:5%;top:3.5%;display:flex;flex-direction:column;align-items:center;}',
    '#' + APP_ID + ' .ha-deco-pendant::before{content:"";width:1px;height:13px;background:rgba(140,120,96,.5);}',
    '#' + APP_ID + ' .ha-deco-pendant span{padding:5px 7px;border-radius:9px;font-size:9px;line-height:1.2;',
    'max-width:78px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    'letter-spacing:.5px;white-space:nowrap;color:#8A7860;',
    'background:linear-gradient(180deg,#FFFDF8,#F0E4D0);border:1px solid rgba(160,138,110,.3);',
    'box-shadow:0 4px 10px rgba(96,80,60,.18);transform-origin:top center;',
    'animation:' + APP_ID + '-sway 6.2s ease-in-out infinite;}',
    /* 右上角贴纸：猫爪印（或一个 Emoji），微旋转像贴歪了一点 */
    '#' + APP_ID + ' .ha-deco-paw{right:6%;top:12%;min-width:26px;height:26px;padding:0 4px;border-radius:9px;color:#B79C76;opacity:.9;',
    'display:grid;place-items:center;font-size:17px;line-height:1;transform:rotate(14deg);}',
    '#' + APP_ID + ' .ha-deco-paw .ha-ico{width:26px;height:26px;}',
    /* 贴纸是 Emoji/短文字时不撑破门板 */
    '#' + APP_ID + ' .ha-deco-paw.txt{max-width:64px;overflow:hidden;white-space:nowrap;}',
    /* 门底脚垫：落在门框下沿外侧，宽度 88% 不溢出屏幕 */
    '#' + APP_ID + ' .ha-mat{left:50%;bottom:-7%;transform:translateX(-50%);width:88%;height:11%;',
    'display:flex;align-items:center;justify-content:center;border-radius:7px;',
    'font-size:9px;font-weight:600;letter-spacing:3px;color:#EFE6D6;',
    'background:linear-gradient(180deg,#A9977B,#8E7C62);',
    /* 脚垫织纹（纯背景，不重绘） */
    'background-image:repeating-linear-gradient(90deg,rgba(255,255,255,.1) 0 2px,rgba(0,0,0,0) 2px 5px),',
    'linear-gradient(180deg,#A9977B,#8E7C62);',
    'box-shadow:inset 0 1px 0 rgba(255,255,255,.28),inset 0 -2px 4px rgba(70,56,40,.4),0 4px 10px rgba(96,80,60,.26);}',
    '#' + APP_ID + ' .ha-mat span{max-width:92%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',

    /* ===== 右上角“让Ta布置”：魔法棒小按钮，一点让大模型根据人设生成三个装饰 ===== */
    '#' + APP_ID + ' .ha-ai-btn{position:absolute;right:14px;top:calc(12px + max(env(safe-area-inset-top), 26px));',
    'z-index:11;height:34px;padding:0 12px;border:0;border-radius:17px;display:flex;align-items:center;gap:5px;',
    'font-family:inherit;font-size:11px;font-weight:500;letter-spacing:1.5px;color:#8A7860;',
    'background:rgba(255,252,246,.72);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);',
    'border:1px solid rgba(255,255,255,.8);box-shadow:0 6px 16px rgba(122,105,82,.14);',
    'cursor:pointer;touch-action:manipulation;transition:transform .18s ease,opacity .2s ease;}',
    '#' + APP_ID + ' .ha-ai-btn .ha-ico{width:15px;height:15px;}',
    '#' + APP_ID + ' .ha-ai-btn:active{transform:scale(.93);}',
    '#' + APP_ID + ' .ha-ai-btn.busy{opacity:.55;pointer-events:none;}',
    /* 内嵌宿主 App 层时顶栏隐藏，按钮下移到安全区与宿主顶栏下方 */
    '.app-body #' + APP_ID + ' .ha-ai-btn{top:calc(12px + max(env(safe-area-inset-top) + 46px, 76px));}',

    /* 全局返回键：左上角极简“<”，避让状态栏与灵动岛；内嵌 App 层时由宿主提供返回，隐藏自己 */
    '#' + APP_ID + ' .ha-back-home{position:absolute;left:14px;top:calc(12px + max(env(safe-area-inset-top), 30px));',    'z-index:9;width:38px;height:38px;padding:0;border:0;border-radius:14px;display:grid;place-items:center;',
    'color:#7A6A56;background:rgba(255,252,246,.72);',
    'backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.8);',
    'box-shadow:0 6px 16px rgba(122,105,82,.14);cursor:pointer;touch-action:manipulation;',
    'transition:transform .18s ease;}',
    '#' + APP_ID + ' .ha-back-home:active{transform:scale(.9);}',
    '#' + APP_ID + ' .ha-back-home .ha-ico{width:20px;height:20px;}',
    '.app-body #' + APP_ID + ' .ha-back-home{display:none;}',

    /* ===== 返回桌面键：id=btn-back-home，固定定位 + 最高层级，《家》可见时一定在左上角 ===== */
    '#btn-back-home{position:fixed !important;',
    /* 默认 top 不用 !important，便于内嵌 App 层时用行内样式下移避开宿主顶栏 */
    'top:calc(env(safe-area-inset-top) + 15px);',
    'left:15px !important;z-index:999999 !important;background:rgba(255,252,246,.72) !important;',
    'border:1px solid rgba(255,255,255,.8) !important;border-radius:14px !important;',
    'padding:10px !important;width:40px;height:40px;display:none;place-items:center;cursor:pointer;',
    'color:#5C5145;touch-action:manipulation;-webkit-tap-highlight-color:transparent;',
    'box-shadow:0 6px 16px rgba(122,105,82,.16);',
    'filter:drop-shadow(0 1px 3px rgba(255,255,255,.8));}',
    '#btn-back-home.is-visible{display:grid !important;}',
    '#btn-back-home:active{transform:scale(.88);}',
    '#btn-back-home svg{width:22px;height:22px;display:block;}',
    /* 内嵌在主程序 App 层时往下让开宿主顶栏，与自己的返回键共存不重叠 */

    /* 密码区（圆点 + 键盘）：初始隐藏，点把手后从下方滑出 */
    '#' + APP_ID + ' .ha-pad{display:flex;flex-direction:column;align-items:center;gap:clamp(10px,2.4vh,18px);',
    'width:100%;opacity:0;pointer-events:none;transform:translateY(20px);',
    'transition:opacity .38s ease,transform .38s cubic-bezier(.22,.8,.28,1);}',
    '#' + APP_ID + '.pad-open .ha-pad{opacity:1;pointer-events:auto;transform:translateY(0);}',
    /* 4 个空心密码圆点 */
    '#' + APP_ID + ' .ha-dots{display:flex;gap:16px;align-items:center;justify-content:center;}',
    '#' + APP_ID + ' .ha-dot{width:12px;height:12px;border-radius:50%;border:1.5px solid rgba(122,106,86,.45);',
    'background:transparent;transition:transform .18s ease,background-color .18s ease,border-color .18s ease;}',
    '#' + APP_ID + ' .ha-dot.on{background:#B79C76;border-color:#B79C76;transform:scale(1.12);}',
    /* 密码错误：圆点变红 + 抖动 */
    '#' + APP_ID + ' .ha-dots.err .ha-dot{border-color:#D98678;background:#D98678;}',
    '#' + APP_ID + ' .ha-dots.err{animation:' + APP_ID + '-shake .46s cubic-bezier(.36,.07,.19,.97);}',
    '@keyframes ' + APP_ID + '-shake{0%,100%{transform:translateX(0);}15%{transform:translateX(-9px);}',
    '30%{transform:translateX(8px);}45%{transform:translateX(-6px);}62%{transform:translateX(5px);}80%{transform:translateX(-3px);}}',
    /* 3x4 键盘：小按键、无边框、极浅底色 + 柔和阴影、细字体（苹果密码锁风） */
    '#' + APP_ID + ' .ha-keypad{display:flex;flex-wrap:wrap;gap:9px;width:100%;max-width:258px;',
    'justify-content:center;}',
    '#' + APP_ID + ' .ha-key{flex:0 0 calc((100% - 18px) / 3);height:clamp(40px,6.2vh,50px);border:0;border-radius:50%;',
    'font-size:18px;font-weight:300;letter-spacing:.5px;color:#6B5D4B;font-family:inherit;',
    'background:rgba(255,253,248,.5);backdrop-filter:blur(14px) saturate(1.15);',
    '-webkit-backdrop-filter:blur(14px) saturate(1.15);',
    'box-shadow:0 4px 12px rgba(122,105,82,.10);cursor:pointer;touch-action:manipulation;',
    'display:grid;place-items:center;transition:transform .16s ease,background-color .16s ease;}',
    '#' + APP_ID + ' .ha-key:active{transform:scale(.9);background:rgba(255,253,248,.85);}',
    '#' + APP_ID + ' .ha-key.util{font-size:13px;font-weight:400;letter-spacing:1px;color:#93826C;}',
    '#' + APP_ID + ' .ha-key.ok{color:#FBF7EF;background:linear-gradient(180deg,#3FA783,#1E8A6A);}',
    /* 键盘角落的极小文字入口：“修改门锁密码” */
    '#' + APP_ID + ' .ha-pwd-link{margin:0;border:0;background:transparent;padding:4px 10px;cursor:pointer;',
    'font-family:inherit;font-size:11px;font-weight:300;letter-spacing:2px;color:rgba(122,106,86,.5);',
    'transition:opacity .2s ease,transform .18s ease;}',
    '#' + APP_ID + ' .ha-pwd-link:active{transform:scale(.94);opacity:.7;}',
    /* 右上角门/锁图标：点一下模拟锁门退回入户门 */
    '#' + APP_ID + ' .ha-lock-btn{position:absolute;right:14px;top:calc(12px + max(env(safe-area-inset-top), 26px));',
    'width:38px;height:38px;z-index:6;border:0;border-radius:14px;display:grid;place-items:center;color:#7A6A56;',
    'background:rgba(255,252,246,.6);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);',
    'border:1px solid rgba(255,255,255,.7);box-shadow:0 6px 16px rgba(122,105,82,.12);cursor:pointer;',
    'opacity:0;pointer-events:none;transition:transform .18s ease,opacity .3s ease;}',
    '#' + APP_ID + ' .ha-lock-btn .ha-ico{width:18px;height:18px;}',
    '#' + APP_ID + ' .ha-lock-btn:active{transform:scale(.9);}',
    /* 内嵌宿主 App 层时顶栏隐藏，锁门按钮上移到安全区下方 */
    '.app-body #' + APP_ID + ' .ha-lock-btn{top:calc(12px + max(env(safe-area-inset-top) + 46px, 76px));}',
    /* 轻提示 Toast：毛玻璃胶囊，只动 opacity/transform */
    '#' + APP_ID + ' .ha-toast{position:absolute;left:50%;bottom:calc(56px + env(safe-area-inset-bottom));',
    'transform:translate(-50%,14px);max-width:78%;padding:11px 20px;border-radius:999px;z-index:9;',
    'font-size:13px;letter-spacing:1.5px;color:#6B5D4B;text-align:center;opacity:0;pointer-events:none;',
    'background:rgba(255,252,246,.78);backdrop-filter:blur(18px) saturate(1.2);',
    '-webkit-backdrop-filter:blur(18px) saturate(1.2);border:1px solid rgba(255,255,255,.8);',
    'box-shadow:0 10px 26px rgba(122,105,82,.18);',
    'transition:opacity .28s ease,transform .28s cubic-bezier(.22,.8,.28,1);}',
    '#' + APP_ID + ' .ha-toast.show{opacity:1;transform:translate(-50%,0);}',
    '#' + APP_ID + ' .ha-toast.err{color:#B4695C;}',

    /* ===== 自定义毛玻璃弹窗（取代原生 prompt）===== */
    /* 遮罩：全屏半透黑底；开合只动 opacity/transform，不重排 */
    '#' + APP_ID + ' .ha-modal{position:absolute;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;',
    'padding:24px;box-sizing:border-box;background:rgba(58,48,36,.42);',
    'backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);',
    'opacity:0;pointer-events:none;transition:opacity .26s ease;}',
    '#' + APP_ID + ' .ha-modal.show{opacity:1;pointer-events:auto;}',
    /* 卡片：燕麦白圆角 + 毛玻璃阴影 */
    '#' + APP_ID + ' .ha-card{width:100%;max-width:316px;padding:22px 20px 18px;border-radius:26px;box-sizing:border-box;',
    'background:linear-gradient(170deg,rgba(255,253,248,.94),rgba(245,238,226,.92));',
    'border:1px solid rgba(255,255,255,.9);',
    'box-shadow:0 24px 60px rgba(70,56,40,.28),0 2px 0 rgba(255,255,255,.7) inset;',
    'transform:translateY(18px) scale(.96);transition:transform .3s cubic-bezier(.22,.8,.28,1);}',
    '#' + APP_ID + ' .ha-modal.show .ha-card{transform:none;}',
    '#' + APP_ID + ' .ha-card-title{margin:0 0 4px;font-size:16px;font-weight:600;letter-spacing:2px;color:#5F5346;text-align:center;}',
    '#' + APP_ID + ' .ha-card-sub{margin:0 0 16px;font-size:11px;font-weight:300;letter-spacing:1.5px;color:#A79884;text-align:center;}',
    '#' + APP_ID + ' .ha-input{width:100%;height:48px;box-sizing:border-box;padding:0 16px;border-radius:16px;',
    'border:1px solid rgba(160,138,110,.28);background:rgba(255,255,255,.78);font-family:inherit;',
    'font-size:16px;font-weight:400;letter-spacing:2px;color:#5F5346;outline:none;',
    'transition:border-color .2s ease,box-shadow .2s ease;}',
    '#' + APP_ID + ' .ha-input:focus{border-color:rgba(183,156,118,.85);box-shadow:0 0 0 3px rgba(183,156,118,.18);}',
    '#' + APP_ID + ' .ha-card-err{min-height:16px;margin:8px 2px 0;font-size:11px;letter-spacing:1px;color:#B4695C;}',
    '#' + APP_ID + ' .ha-card-acts{display:flex;gap:12px;margin-top:16px;}',
    '#' + APP_ID + ' .ha-act{flex:1;height:46px;border:0;border-radius:18px;font-family:inherit;',
    'font-size:14px;font-weight:500;letter-spacing:3px;cursor:pointer;touch-action:manipulation;',
    'transition:transform .18s ease,background-color .18s ease;}',
    '#' + APP_ID + ' .ha-act:active{transform:scale(.95);}',
    '#' + APP_ID + ' .ha-act.cancel{color:#8A7860;background:rgba(255,255,255,.7);',
    'border:1px solid rgba(160,138,110,.22);}',
    '#' + APP_ID + ' .ha-act.confirm{color:#FBF7EF;background:linear-gradient(180deg,#B79C76,#9C8058);',
    'box-shadow:0 8px 18px rgba(140,113,78,.28);}',
    /* 弹窗内校验失败：卡片微抖，只动 transform */
    '#' + APP_ID + ' .ha-card.shake{animation:' + APP_ID + '-card-shake .42s cubic-bezier(.36,.07,.19,.97);}',
    '@keyframes ' + APP_ID + '-card-shake{0%,100%{transform:translateX(0);}20%{transform:translateX(-8px);}',
    '45%{transform:translateX(7px);}70%{transform:translateX(-4px);}88%{transform:translateX(2px);}}',
    /* 内嵌宿主 App 层时弹窗仍覆盖整屏 */
    '.app-body #' + APP_ID + ' .ha-modal{position:fixed;}',

    /* 减少动态效果偏好 */
    '@media (prefers-reduced-motion:reduce){#' + APP_ID + ' .ha-view,#' + APP_ID + ' .ha-room,#' + APP_ID + ' .ha-btn,#' + APP_ID + ' #home-door-screen,#' + APP_ID + ' #home-layout-map,#' + APP_ID + ' .ha-dot,#' + APP_ID + ' .ha-key,#' + APP_ID + ' .ha-pad,#' + APP_ID + ' .ha-tag,#' + APP_ID + ' .ha-knob-lever,#' + APP_ID + ' .ha-toast,#' + APP_ID + ' .ha-dots.err,#' + APP_ID + ' .ha-modal,#' + APP_ID + ' .ha-card,#' + APP_ID + ' .ha-card.shake,#' + APP_ID + ' .ha-act,#' + APP_ID + ' .ha-pwd-link,#' + APP_ID + ' .ha-deco-pendant span,#' + APP_ID + ' .ha-deco,#' + APP_ID + ' .ha-ai-btn,#' + APP_ID + ' .ha-back-home,#' + APP_ID + ' .ha-item,#' + APP_ID + ' .ha-back-plan,#' + APP_ID + ' .ha-progress-bar i,#' + APP_ID + ' .ha-spin{transition:none;animation:none;}}'
  ].join('\n');

  /* ---------- 结构生成 ---------- */
  function planGrid() {
    var cells = ROOMS.map(function (r, i) {
      return '<button type="button" class="' + NS + 'room" data-cell="' + r.id + '" data-room="' + r.id + '" aria-label="进入' + r.name + '">' +
        '<span class="' + NS + 'tint" style="background:' + r.tint + '"></span>' +
        svg(r.icon) +
        '<span class="' + NS + 'rname">' + r.name + '</span>' +
        '<span class="' + NS + 'reno">0' + (i + 1) + '</span>' +
        '</button>';
    }).join('');
    return '<div class="' + NS + 'plan ha-glass">' + cells +
      '<div class="' + NS + 'plan-cap">' + svg('plan') + '<span>点击房间 · 走进去看看</span></div>' +
      '</div>';
  }

  function roomView(r) {
    /* 不透明实底（.ha-room-view 的 background:#F5F3EC !important），只允许极淡的实色渐变，不再透明 */
    return '<div class="' + NS + 'room-view" style="background:linear-gradient(170deg,#FBF8F2 0%,#F5F3EC 46%,' + mixOpaque(r.tint, 0.35) + ' 100%)">' +
      '<div class="' + NS + 'room-head">' +
      '<span class="' + NS + 'room-badge">' + svg(r.icon) + '</span>' +
      '<h2 class="' + NS + 'room-title">' + r.name + '</h2>' +
      '<p class="' + NS + 'room-quote" id="' + APP_ID + '-room-quote">' + r.desc + '</p>' +
      '</div>' +
      /* 物品网格：进房先放骨架，AI 回来或失败兜底后重写 */
      '<div class="' + NS + 'items" id="' + APP_ID + '-room-items">' +
      '<div class="' + NS + 'items-empty"><i class="' + NS + 'spin"></i>Ta 正在整理房间…</div></div>' +
      /* 整理进度：只在 busy 时显示，文案 + 百分比 + 进度条，让用户知道 Ta 到底在不在动 */
      '<div class="' + NS + 'progress" id="' + APP_ID + '-room-progress" aria-live="polite">' +
      '<div class="' + NS + 'progress-top"><span id="' + APP_ID + '-progress-step">正在叫醒 Ta…</span>' +
      '<span class="' + NS + 'progress-pct" id="' + APP_ID + '-progress-pct">0%</span></div>' +
      '<div class="' + NS + 'progress-bar"><i id="' + APP_ID + '-progress-bar"></i></div>' +
      '<p class="' + NS + 'progress-tip" id="' + APP_ID + '-progress-tip">接口慢的时候可能要等十几秒，先别走开</p>' +
      '</div>' +
      '<div class="' + NS + 'room-acts">' +
      '<button type="button" class="' + NS + 'back-plan" data-action="to-plan">' + svg('plan') + '<span>回到户型图</span></button>' +
      '<button type="button" class="' + NS + 'back-plan accent" data-action="room-ai">' + svg('refresh') + '<span>让 Ta 重新整理</span></button>' +
      '</div>' +
      '</div>';
  }

  /* 把房间色与燕麦底混成不透明实色，避免房间页出现半透“透底” */
  function mixOpaque(hex, w) {
    var n = parseInt(hex.slice(1), 16);
    var base = [245, 243, 236];   /* #F5F3EC */
    var ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    var out = [];
    for (var i = 0; i < 3; i++) {
      out.push(Math.round(ch[i] * w + base[i] * (1 - w)));
    }
    return 'rgb(' + out[0] + ',' + out[1] + ',' + out[2] + ')';
  }

  /* ---------- 入户门与密码键盘（门牌号/挂牌可自定义，密码存 localStorage） ---------- */
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function doorScreen() {
    var keys = '';
    for (var n = 0; n <= 9; n++) {
      keys += '<button type="button" class="' + NS + 'key" data-key="' + n + '" aria-label="数字' + n + '">' + n + '</button>';
    }
    var dots = '';
    for (var d = 0; d < CODE_LEN; d++) {
      dots += '<span class="' + NS + 'dot" data-dot="' + d + '"></span>';
    }
    var num = esc(lsGet(LS.num, DEFAULTS.num));
    var note = esc(lsGet(LS.note, DEFAULTS.note));
    var sign = esc(lsGet(LS.sign, DEFAULTS.sign));
    var mat = esc(lsGet(LS.mat, DEFAULTS.mat));
    return '<div id="home-door-screen">' +
      /* 右上角：让大模型根据人设一键布置门上装饰 */
      '<button type="button" class="' + NS + 'ai-btn" data-action="ai-deco" aria-label="让Ta布置门上装饰">' +
      svg('wand') + '<span>让Ta布置</span></button>' +
      '<div class="' + NS + 'door-plate">HOME · ' + num + '</div>' +
      /* 门框（凹）包门板（凸），看起来嵌在墙里 */
      '<div class="' + NS + 'door-frame">' +
      '<div class="' + NS + 'door" id="' + APP_ID + '-door" data-door-zone="1" role="button" tabindex="0" aria-label="轻触门把手开门">' +
      /* 装饰层：可点修改（z-index 10，不会误触门把手的开门逻辑） */
      '<span class="' + NS + 'deco ' + NS + 'deco-pendant" data-action="edit-sign" role="button" tabindex="0" aria-label="左上角挂牌，点击修改"><span>' + sign + '</span></span>' +
      '<span class="' + NS + 'deco ' + NS + 'deco-paw" id="' + APP_ID + '-sticker" data-action="edit-sticker" role="button" tabindex="0" aria-label="门上贴纸，点击修改"></span>' +
      '<span class="' + NS + 'door-panel top"></span>' +
      '<span class="' + NS + 'door-panel bottom"></span>' +
      '<span class="' + NS + 'door-num" id="' + APP_ID + '-door-num" data-action="edit-num" role="button" tabindex="0" aria-label="门牌号，点击修改，长按修改密码">' + num + '</span>' +
      /* 把手：整块可点，带底板、手柄与反光 */
      '<span class="' + NS + 'knob" data-action="knock" role="button" aria-label="门把手，点击输密码">' +
      '<span class="' + NS + 'knob-rose"></span><span class="' + NS + 'knob-lever"></span></span>' +
      /* 把手上挂的小卡片：点一下改留言 */
      '<span class="' + NS + 'tag" id="' + APP_ID + '-tag" data-action="edit-note" role="button" tabindex="0" aria-label="挂牌留言，点击修改">' + note + '</span>' +
      /* 门底脚垫：绝对定位在门框下沿，z-index 高于门板，可点修改 */
      '<span class="' + NS + 'deco ' + NS + 'mat" id="' + APP_ID + '-mat" data-action="edit-mat" role="button" tabindex="0" aria-label="门口脚垫，点击修改"><span>' + mat + '</span></span>' +
      '</div>' +
      '</div>' +
      '<p class="' + NS + 'door-hint">轻触门把手开门</p>' +
      /* 密码区：初始隐藏，点把手后从下方滑出 */
      '<div class="' + NS + 'pad" id="' + APP_ID + '-pad">' +
      '<div class="' + NS + 'dots" id="' + APP_ID + '-dots">' + dots + '</div>' +
      '<div class="' + NS + 'keypad">' +
      keys +
      '<button type="button" class="' + NS + 'key util" data-key="clear" aria-label="清除">清除</button>' +
      '<button type="button" class="' + NS + 'key ok" data-key="enter" aria-label="确认">确认</button>' +
      '</div>' +
      /* 键盘角落：极小的“修改门锁密码”文字入口 */
      '<button type="button" class="' + NS + 'pwd-link" data-action="pwd" aria-label="修改门锁密码">修改门锁密码</button>' +
      '</div>' +
      '</div>';
  }

  /* 把 localStorage 里的门牌号 / 挂牌 / 三个装饰物刷新到 DOM */
  function renderDoorSettings() {
    if (!root) { return; }
    var num = lsGet(LS.num, DEFAULTS.num);
    var note = lsGet(LS.note, DEFAULTS.note);
    var numEl = document.getElementById(APP_ID + '-door-num');
    var tagEl = document.getElementById(APP_ID + '-tag');
    var plate = root.querySelector('.ha-door-plate');
    if (numEl) { numEl.textContent = num; }
    if (tagEl) { tagEl.textContent = note; }
    if (plate) { plate.textContent = 'HOME · ' + num; }
    renderDeco();
  }

  /* 三个装饰物（挂牌 / 贴纸 / 脚垫）：从 localStorage 读取，没存过就用默认值 */
  function renderDeco() {
    if (!root) { return; }
    var sign = lsGet(LS.sign, DEFAULTS.sign);
    var sticker = lsGet(LS.sticker, DEFAULTS.sticker);
    var mat = lsGet(LS.mat, DEFAULTS.mat);
    var signEl = root.querySelector('.ha-deco-pendant span');
    if (signEl) { signEl.textContent = sign; }
    var matEl = document.getElementById(APP_ID + '-mat');
    if (matEl) { matEl.textContent = mat; }
    var stEl = document.getElementById(APP_ID + '-sticker');
    if (stEl) {
      /* 单个 Emoji / 极短文字保持小贴纸尺寸；长文字加 .txt 限制宽度不溢出屏幕 */
      stEl.classList.toggle('txt', String(sticker).length > 2);
      stEl.textContent = sticker;
    }
  }

  function renderDots() {
    var wrap = document.getElementById(APP_ID + '-dots');
    if (!wrap) { return; }
    var dots = wrap.children;
    for (var i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('on', i < code.length);
    }
  }

  function pressKey(k) {
    if (k === 'clear') {
      /* 清空数字；再次点空白处或返回时键盘会收回（见 blank / lock） */
      code = '';
      clearErr();
      renderDots();
      return;
    }
    if (k === 'enter') { tryUnlock(); return; }
    /* 密码必须 4 位数字，超过 4 位不再接受 */
    if (/^[0-9]$/.test(k) && code.length < CODE_LEN) {
      clearErr();
      code += k;
      renderDots();
    }
  }

  function clearErr() {
    var wrap = document.getElementById(APP_ID + '-dots');
    if (wrap) { wrap.classList.remove('err'); }
  }

  /* 轻提示 Toast：只切 class，2 秒后自动收起 */
  function toast(msg, isErr) {
    if (!root) { return; }
    var el = root.querySelector('.ha-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = NS + 'toast';
      el.setAttribute('role', 'status');
      root.appendChild(el);
    }
    el.textContent = msg;
    el.classList.toggle('err', !!isErr);
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { el.classList.remove('show'); }, 2000);
  }

  /* ---------- 真实密码校验 ---------- */
  function tryUnlock() {
    if (!root || busy) { return; }
    if (code.length < CODE_LEN) { toast('请输入 4 位密码', true); return; }
    if (code === homePassword) {
      clearErr();
      openTheDoor();
      return;
    }
    /* 错误：圆点变红抖动，清空输入，弹 Toast */
    var wrap = document.getElementById(APP_ID + '-dots');
    if (wrap) {
      wrap.classList.remove('err');
      void wrap.offsetWidth;
      wrap.classList.add('err');
      window.setTimeout(function () { wrap.classList.remove('err'); }, 520);
    }
    code = '';
    renderDots();
    toast('密码错误', true);
  }

  /* ---------- 自定义毛玻璃弹窗（完全取代原生 prompt） ----------
   * showCustomPrompt(title, defaultValue, callback)
   * callback(value)：点“确认”且通过校验时调用；传回非空字符串。
   * opts.validate(value) -> 错误文案（空字符串/null 代过合法）。
   * 卡片只创建一次并复用，开合只切 .show 的 opacity/transform。 */
  function showCustomPrompt(title, defaultValue, callback, opts) {
    if (!root) { return; }
    opts = opts || {};
    var modal = document.getElementById(APP_ID + '-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = APP_ID + '-modal';
      modal.className = NS + 'modal';
      modal.innerHTML =
        '<div class="' + NS + 'card" role="dialog" aria-modal="true" aria-labelledby="' + APP_ID + '-m-title">' +
        '<h3 class="' + NS + 'card-title" id="' + APP_ID + '-m-title"></h3>' +
        '<p class="' + NS + 'card-sub"></p>' +
        '<input class="' + NS + 'input" id="' + APP_ID + '-m-input" type="text" autocomplete="off" ' +
        'autocapitalize="none" spellcheck="false" enterkeyhint="done">' +
        '<p class="' + NS + 'card-err" id="' + APP_ID + '-m-err"></p>' +
        '<div class="' + NS + 'card-acts">' +
        '<button type="button" class="' + NS + 'act cancel" data-modal="cancel">取消</button>' +
        '<button type="button" class="' + NS + 'act confirm" data-modal="ok">确认</button>' +
        '</div>' +
        '</div>';
      root.appendChild(modal);
      modal.addEventListener('click', function (e) {
        var hit = e.target.closest ? e.target.closest('[data-modal]') : null;
        if (!hit) {
          /* 点遮罩空白处 = 取消（点卡片内部不算） */
          if (e.target === modal) { closeModal(); }
          return;
        }
        if (hit.dataset.modal === 'cancel') { closeModal(); return; }
        confirmModal();
      });
      /* 软键盘上的“完成”也算确认 */
      modal.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); confirmModal(); }
        else if (e.key === 'Escape') { closeModal(); }
      });
    }
    var input = document.getElementById(APP_ID + '-m-input');
    var err = document.getElementById(APP_ID + '-m-err');
    modal.querySelector('.ha-card-title').textContent = title || '修改';
    modal.querySelector('.ha-card-sub').textContent = opts.subtitle || '';
    input.value = (defaultValue === undefined || defaultValue === null) ? '' : String(defaultValue);
    input.maxLength = opts.maxLength || 24;
    input.type = opts.numeric ? 'tel' : 'text';
    input.placeholder = opts.placeholder || '';
    err.textContent = '';
    modalPrompt = { callback: callback, validate: opts.validate || null, maxLength: input.maxLength };
    modal.classList.add('show');
    /* 自动聚焦弹软键盘；失败不影响弹窗可用 */
    window.setTimeout(function () {
      try { input.focus(); input.select(); } catch (err2) { /* 忽略 */ }
    }, 60);
  }

  function closeModal() {
    var modal = document.getElementById(APP_ID + '-modal');
    if (modal) { modal.classList.remove('show'); }
    /* 收场时收起软键盘 */
    var input = document.getElementById(APP_ID + '-m-input');
    if (input) { try { input.blur(); } catch (err) { /* 忽略 */ } }
    modalPrompt = null;
  }

  function confirmModal() {
    var p = modalPrompt;
    var input = document.getElementById(APP_ID + '-m-input');
    var err = document.getElementById(APP_ID + '-m-err');
    if (!p || !input) { return; }
    var v = input.value.trim();
    if (p.maxLength) { v = v.slice(0, p.maxLength); }
    var msg = '';
    if (!v) { msg = '内容不能为空'; }
    else if (p.validate) { msg = p.validate(v) || ''; }
    if (msg) {
      err.textContent = msg;
      /* 错误时卡片微抖：只动 transform */
      var card = document.querySelector('#' + APP_ID + '-modal .ha-card');
      if (card) {
        card.classList.remove('shake');
        void card.offsetWidth;
        card.classList.add('shake');
        window.setTimeout(function () { card.classList.remove('shake'); }, 480);
      }
      return;
    }
    closeModal();
    if (p.callback) { p.callback(v); }
  }

  /* ---------- 门牌号 / 挂牌 / 密码自定义（自定义弹窗） ---------- */
  function editDoorNumber() {
    showCustomPrompt('修改门牌号', lsGet(LS.num, DEFAULTS.num), function (v) {
      lsSet(LS.num, v);
      renderDoorSettings();
      toast('门牌号已更新');
    }, { subtitle: '会显示在门上方小牌上', maxLength: 8, placeholder: '例如 0402' });
  }

  function editWelcomeNote() {
    showCustomPrompt('修改挂牌留言', lsGet(LS.note, DEFAULTS.note), function (v) {
      lsSet(LS.note, v);
      renderDoorSettings();
      toast('留言已更新');
    }, { subtitle: '挂在门把手上的小卡片', maxLength: 12, placeholder: '例如 喵喵大王的家' });
  }

  /* ---------- 三个装饰物的点击修改（复用自定义毛玻璃弹窗） ---------- */
  var DECO = {
    'edit-sign': {
      key: 'sign', title: '修改左上角挂牌', def: 'sign', max: 8,
      sub: '挂在门上的小木牌', ph: '例如 Zaneの猫窝'
    },
    'edit-sticker': {
      key: 'sticker', title: '修改门上贴纸', def: 'sticker', max: 12,
      sub: '一个 Emoji 或极短文字最好看', ph: '例如 🐾'
    },
    'edit-mat': {
      key: 'mat', title: '修改门口脚垫', def: 'mat', max: 10,
      sub: '英文或短句，<=10 字', ph: '例如 Welcome'
    }
  };

  function editDeco(action) {
    var cfg = DECO[action];
    if (!cfg) { return; }
    showCustomPrompt(cfg.title, lsGet(LS[cfg.key], DEFAULTS[cfg.def]), function (v) {
      lsSet(LS[cfg.key], v);
      renderDeco();
      toast('装饰已更新');
    }, { subtitle: cfg.sub, maxLength: cfg.max, placeholder: cfg.ph });
  }

  /* ---------- “让Ta布置”：带上 char 与 user 人设请求大模型生成三个装饰 ----------
   * 只使用主程序已有的 window.AI.generateNoteReply 独立通道，不注入聊天上下文。
   * 任何失败（未配置接口/网络/解析）都只弹提示，绝不白屏。 */
  var aiBusy = false;

  function buildDecoPrompt(charName) {
    return '你现在是【' + charName + '】。请根据你和用户的人设关系，为你们的家门构思三个装饰物。'
      + '请严格返回纯 JSON 格式，不要 markdown 标记：\n'
      + '{\n'
      + '"sign": "门牌或挂牌上写的字（<=8字）",\n'
      + '"sticker": "门上贴的可爱贴纸（可以用一个 Emoji，或极简文字描述）",\n'
      + '"mat": "门口脚垫上的英文或短句（<=10字）"\n'
      + '}';
  }

  /* 从模型回复里抓出第一个 JSON 对象（容错 markdown 围栏与多余文字） */
  function parseDecoJSON(text) {
    var s = String(text || '').replace(/```[a-zA-Z]*|```/g, '');
    var start = s.indexOf('{');
    var end = s.lastIndexOf('}');
    if (start < 0 || end <= start) { return null; }
    var obj = null;
    try { obj = JSON.parse(s.slice(start, end + 1)); } catch (err) { return null; }
    if (!obj || typeof obj !== 'object') { return null; }
    var out = {};
    if (typeof obj.sign === 'string' && obj.sign.trim()) { out.sign = obj.sign.trim().slice(0, 8); }
    if (typeof obj.sticker === 'string' && obj.sticker.trim()) { out.sticker = obj.sticker.trim().slice(0, 12); }
    if (typeof obj.mat === 'string' && obj.mat.trim()) { out.mat = obj.mat.trim().slice(0, 10); }
    return (out.sign || out.sticker || out.mat) ? out : null;
  }

  async function askTaToDecorate(btn) {
    if (aiBusy) { return; }
    var AI = window.AI;
    var st = window.App && window.App.state;
    if (!AI || typeof AI.generateNoteReply !== 'function' || !st) {
      toast('还没接入 AI 接口，先手动改吧', true);
      return;
    }
    if (typeof AI.apiBlockReason === 'function' && AI.apiBlockReason(st)) {
      toast('先去设置里填好接口地址与钥匙', true);
      return;
    }
    var charName = (st.persona && st.persona.name) ? String(st.persona.name) : 'Ta';
    aiBusy = true;
    if (btn) { btn.classList.add('busy'); }
    toast(charName + ' 正在布置…');
    try {
      var msgs = [
        { role: 'system', content: '你是一个只能输出纯 JSON 对象的装饰助手，绝不输出解释与 markdown。' },
        { role: 'user', content: buildDecoPrompt(charName) }
      ];
      /* generateNoteReply 会自动挂上 <user_persona>，所以 user 人设一并进入 */
      var raw = await AI.generateNoteReply('', msgs);
      var data = parseDecoJSON(raw);
      if (!data) {
        toast('Ta 正在思考，先用默认的吧');
        return;
      }
      if (data.sign) { lsSet(LS.sign, data.sign); }
      if (data.sticker) { lsSet(LS.sticker, data.sticker); }
      if (data.mat) { lsSet(LS.mat, data.mat); }
      renderDeco();
      toast(charName + ' 布置好了');
    } catch (err) {
      /* 接口错误/超时/跨域：只提示，不白屏 */
      toast('Ta 正在思考，先用默认的吧');
    } finally {
      aiBusy = false;
      if (btn) { btn.classList.remove('busy'); }
    }
  }

  /* ---------- 房间物品：渲染、详情弹窗与 AI 生成（目前只做主卧） ---------- */
  function clipText(v, max) {
    var s = String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim();
    return s.slice(0, max);
  }

  /* 把任意模型输出清洗成 {quote, items:[{icon,name,desc}]}；不合法返回 null */
  function normalizeRoomData(obj) {
    if (!obj || typeof obj !== 'object') { return null; }
    var raw = (obj.items && obj.items.length) ? obj.items : obj;
    if (!Array.isArray(raw)) { return null; }
    var out = [];
    for (var i = 0; i < raw.length && out.length < 6; i++) {
      var it = raw[i];
      if (!it || typeof it !== 'object') { continue; }
      var name = clipText(it.name, 8);
      if (!name) { continue; }
      var icon = ITEM_ICON[clipText(it.icon, 12).toLowerCase()] || 'star';
      out.push({ icon: icon, name: name, desc: clipText(it.desc, 20) });
    }
    if (!out.length) { return null; }
    return { quote: clipText(obj.roomQuote, 15), items: out };
  }

  function fallbackRoomData(id) {
    var f = ROOM_FALLBACK[id];
    if (f) { return { quote: f.quote, items: f.items.slice(0, 6) }; }
    return { quote: '这里还没收拾好', items: [] };
  }

  function loadRoomItems(id) {
    var raw = lsGet(LS.room + id, '');
    if (!raw) { return null; }
    try { return normalizeRoomData(JSON.parse(raw)); } catch (err) { return null; }
  }

  function saveRoomItems(id, data) {
    try { window.localStorage.setItem(LS.room + id, JSON.stringify(data)); } catch (err) { /* 存不上不影响展示 */ }
  }

  /* 渲染物品网格：卡片里直接带一行小字 desc，点卡片再看完整详情 */
  function renderRoomItems(data) {
    var wrap = document.getElementById(APP_ID + '-room-items');
    var quote = document.getElementById(APP_ID + '-room-quote');
    if (!wrap) { return; }
    roomItems = data.items;
    if (quote) { quote.textContent = data.quote || ''; }
    if (!roomItems.length) {
      wrap.innerHTML = '<div class="' + NS + 'items-empty">' +
        (data.loading ? '<i class="' + NS + 'spin"></i>Ta 正在整理房间…' : '这里还空着') + '</div>';
      return;
    }
    var cards = roomItems.map(function (it, i) {
      return '<li><button type="button" class="' + NS + 'item" data-item="' + i + '" aria-label="' + esc(it.name) + '">' +
        svg(it.icon) +
        '<span class="' + NS + 'item-name">' + esc(it.name) + '</span>' +
        (it.desc ? '<span class="' + NS + 'item-desc">' + esc(it.desc) + '</span>' : '') +
        '</button></li>';
    }).join('');
    wrap.innerHTML = '<ul class="' + NS + 'item-list">' + cards + '</ul>';
  }

  /* 物品详情：复用同一层毛玻璃遮罩，但卡片结构不同，所以用独立节点，不与输入弹窗互拷 */
  function showItemDetail(idx) {
    var it = roomItems[idx];
    if (!it || !root) { return; }
    var modal = document.getElementById(APP_ID + '-detail');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = APP_ID + '-detail';
      modal.className = NS + 'modal';
      modal.innerHTML = '<div class="' + NS + 'card" role="dialog" aria-modal="true"></div>';
      root.appendChild(modal);
      modal.addEventListener('click', function (e) {
        if (e.target === modal || (e.target.closest && e.target.closest('[data-modal]'))) {
          modal.classList.remove('show');
        }
      });
    }
    modal.querySelector('.ha-card').innerHTML =
      '<div class="' + NS + 'detail-icon">' + svg(it.icon) + '</div>' +
      '<h3 class="' + NS + 'detail-name">' + esc(it.name) + '</h3>' +
      '<p class="' + NS + 'detail-desc">' + (it.desc ? esc(it.desc) : 'Ta 什么也没留下') + '</p>' +
      '<div class="' + NS + 'card-acts">' +
      '<button type="button" class="' + NS + 'act confirm" data-modal="close">知道了</button>' +
      '</div>';
    modal.classList.add('show');
  }

  /* 房间专属场景与禁用词：每个房间只允许本场景的物品，从源头避开“万金油”重复 */
  var ROOM_SCENE = {
    master: { focus: '睡觉、睡前与私密互动', examples: '双人枕头、被窝、睡衣、床头灯、眼罩、睡前水杯', forbid: '乐器、书籍、办公用品、厨具、宠物用品' },
    second: { focus: '客房/个人角落，暂时没人长住', examples: '备用被褥、行李箱、换季收纳箱、客房拖鞋、落灰的椅子', forbid: '乐器、茶具、宠物玩具、办公桌' },
    kitchen: { focus: '做饭、吃饭与厨房家务', examples: '专属马克杯、冰箱贴、菜谱、围裙、调味罐、洗碗布', forbid: '床品、乐器、书籍、办公用品、玩具' },
    study: { focus: '工作、学习与深夜长谈', examples: '键盘、台灯、专业书、便签、耳机、文件盒', forbid: '床品、厨具、茶具、玩具、宠物用品' },
    bath: { focus: '洗漱、洗澡与护理', examples: '毛巾、浴球、牙刷杯、吹风机、洗发水、浴袍', forbid: '书籍、乐器、办公用品、厨具、床品' },
    pet: { focus: '宠物的吃喝拉撒与玩具', examples: '猫砂盆、食盆、猫抓板、逗猫棒、宠物窝、梳子', forbid: '办公用品、厨具、书籍、床品' },
    custom: { focus: '你们俩自己定义用途的多功能房间', examples: '折叠椅、收纳柜、兴趣角落的器材', forbid: '无' }
  };

  function buildRoomPrompt(charName, roomName, roomId) {
    var scene = ROOM_SCENE[roomId] || ROOM_SCENE.custom;
    return '你现在是【' + charName + '】。这是你和用户的【' + roomName + '】，不是别人的房间。\n'
      + '请结合你们的人设，构思这个房间里 5 件具体的物品。\n\n'
      + '【绝对禁令】：严禁在所有房间中重复生成相同的物品（如毛绒玩具、茶杯、乐器、尤克里里、茉莉花茶、随笔这类“万金油”词汇）。'
      + '每个房间的物品必须符合该房间的特定场景！\n'
      + '本房间只能出现：' + scene.focus + '（例如：' + scene.examples + '）；'
      + '本房间不得出现：' + scene.forbid + '。\n\n'
      + '【物品构成必须包含，缺一不可】：\n'
      + '1. 1-2 件【' + charName + '】的私人物品：体现他自己的职业、爱好与习惯（例如黑客的专属键盘、霸总的袖扣、学生的复习资料），必须是他自己的东西，不能是用户的。\n'
      + '2. 1-2 件属于用户的物品：体现你对用户的照顾与羁绊。\n'
      + '3. 1-2 件两人共同使用的物品：体现同居感。\n'
      + '严禁 5 件全部围绕用户喜好生成，必须留下【' + charName + '】本人真实的生活痕迹。\n\n'
      + '请严格返回纯 JSON，不要 markdown 标记：\n'
      + '{\n'
      + '"roomQuote": "一句符合该房间气氛的感慨（<=15字）",\n'
      + '"items": [\n'
      + '{"icon": "bed|lamp|book|glass|toy|clothes|other", "name": "物品名(<=8字)", "desc": "背后的故事(<=20字)"}\n'
      + ']\n'
      + '}';
  }

  /* 从模型回复里抓出第一个 JSON 对象（容错 markdown 围栏与多余文字） */
  function parseRoomJSON(text) {
    var s = String(text || '').replace(/```[a-zA-Z]*|```/g, '');
    var start = s.indexOf('{');
    var end = s.lastIndexOf('}');
    if (start < 0 || end <= start) { return null; }
    try { return JSON.parse(s.slice(start, end + 1)); } catch (err) { return null; }
  }

  /* ---------- “让 Ta 重新整理”的进度反馈 ----------
     接口可能十几秒才回，所以用假进度：前 12 秒慢爬到 60%，之后每 4 秒只动 5%，最高 95%；
     真拿到结果才跳 100%。进度只在当前房间视图上显示，离开房间自动停。 */
  var progressTimer = 0;
  var progressPct = 0;
  var progressStep = '';
  var progressTip = '';

  function stopProgress() {
    if (progressTimer) { window.clearInterval(progressTimer); progressTimer = 0; }
  }

  function paintProgress() {
    if (!root) { return; }
    var view = root.querySelector('#' + APP_ID + '-room .' + NS + 'room-view');
    var bar = document.getElementById(APP_ID + '-progress-bar');
    var pct = document.getElementById(APP_ID + '-progress-pct');
    var step = document.getElementById(APP_ID + '-progress-step');
    var tip = document.getElementById(APP_ID + '-progress-tip');
    if (bar) { bar.style.setProperty('--ha-p', String(Math.max(0, Math.min(100, progressPct)) / 100)); }
    if (pct) { pct.textContent = Math.round(progressPct) + '%'; }
    if (step) { step.textContent = progressStep; }
    if (tip) { tip.textContent = progressTip; }
    if (view) { view.classList.toggle('busy', !!progressTimer); }
  }

  function startProgress(step, tip) {
    stopProgress();
    progressPct = 4;
    progressStep = step || '正在叫醒 Ta…';
    progressTip = tip || '接口慢的时候可能要等十几秒，先别走开';
    paintProgress();
    progressTimer = window.setInterval(function () {
      /* 假进度：前期快、后期慢，永远卡在 95% 等真结果，避免“看起来算完了却没变” */
      progressPct = progressPct >= 95 ? 95
        : Math.min(95, progressPct + (progressPct < 60 ? 2.6 : 1.1));
      if (progressPct >= 45 && progressStep.indexOf('正在摆') < 0) {
        progressStep = '正在摆东西…';
      }
      if (progressPct >= 80) { progressTip = '再等一下，快好了…'; }
      paintProgress();
    }, 400);
  }

  function finishProgress() {
    progressPct = 100;
    paintProgress();
    stopProgress();
  }

  /* 整理中把按钮文案换成“Ta 正在整理…”，结束后还原 */
  function setBusyLabel(btn, busy) {
    var span = btn && btn.querySelector ? btn.querySelector('span') : null;
    if (!span) { return; }
    if (busy) {
      if (!span.dataset.orig) { span.dataset.orig = span.textContent; }
      span.textContent = 'Ta 正在整理…';
    } else if (span.dataset.orig) {
      span.textContent = span.dataset.orig;
    }
    if (btn) { btn.classList.toggle('busy', !!busy); }
  }

  /* 进房与“让 Ta 重新整理”共用；任何失败都退回上次布置或本地假数据，绝不卡死 */
  async function requestRoomItems(btn, manual) {
    if (!currentRoom) { return; }
    var id = currentRoom;
    /* 重入保护：以前是静默 return，看起来就像“点了没反应”；现在告诉用户正在忙 */
    if (roomAiBusy) {
      if (manual) { toast('Ta 还在整理，稍等一下'); }
      return;
    }
    var AI = window.AI;
    var st = window.App && window.App.state;
    var room = null;
    for (var i = 0; i < ROOMS.length; i++) { if (ROOMS[i].id === id) { room = ROOMS[i]; break; } }
    if (!room) { return; }
    /* 没接入 AI：直接上本地假数据，不转圈也不报错 */
    if (!AI || typeof AI.generateNoteReply !== 'function' || !st ||
        (typeof AI.apiBlockReason === 'function' && AI.apiBlockReason(st))) {
      /* 有上次存下的布置就先给它看，不强制回到默认假数据 */
      renderRoomItems(loadRoomItems(id) || fallbackRoomData(id));
      toast('先去设置里填好接口地址与钥匙', true);
      return;
    }
    var charName = (st.persona && st.persona.name) ? String(st.persona.name) : 'Ta';
    roomAiBusy = true;
    startProgress('正在叫醒 ' + charName + '…', '接口慢的时候可能要等十几秒，先别走开');
    if (manual && btn) { setBusyLabel(btn, true); }
    /* 看门狗：接口挂住不返回时，45 秒后主动退回旧布置，不让进度条永远转圈 */
    var timedOut = false;
    var watchdog = window.setTimeout(function () {
      timedOut = true;
      if (currentRoom !== id) { return; }
      renderRoomItems(loadRoomItems(id) || fallbackRoomData(id));
      toast('这次太慢了，先给你看上次的布置');
    }, 45000);
    try {
      var msgs = [
        { role: 'system', content: '你是一个只能输出纯 JSON 对象的房间布置助手，绝不输出解释与 markdown。' },
        { role: 'user', content: buildRoomPrompt(charName, room.name, room.id) }
      ];
      /* generateNoteReply 会自动挂上 <user_persona>，所以 user 人设一并进入 */
      var raw = await AI.generateNoteReply('', msgs);
      /* 看门狗已经兑过底：这次迟到的结果不再往回写，也不重复弹提示 */
      if (timedOut) { return; }
      /* 等接口期间用户已经离开房间：丢弃这次结果，不往已回收的 DOM 里写 */
      if (currentRoom !== id) { return; }
      var data = normalizeRoomData(parseRoomJSON(raw));
      if (!data) {
        renderRoomItems(loadRoomItems(id) || fallbackRoomData(id));
        toast('Ta 正在思考，先用默认的吧');
        return;
      }
      saveRoomItems(id, data);
      finishProgress();
      renderRoomItems(data);
      if (manual) { toast('房间整理好了'); }
    } catch (err) {
      if (!timedOut && currentRoom === id) {
        renderRoomItems(loadRoomItems(id) || fallbackRoomData(id));
        toast('网络不太好，先用默认的吧');
      }
    } finally {
      window.clearTimeout(watchdog);
      stopProgress();
      roomAiBusy = false;
      if (btn) { setBusyLabel(btn, false); }
      /* 还在这个房间里才重画，避免动到已回收的 DOM */
      if (currentRoom === id) { paintProgress(); }
    }
  }

  /* 藏得较深：长按门牌号 2 秒触发；键盘角落与顶栏也有明确入口 */
  function changePassword() {
    showCustomPrompt('修改门锁密码', homePassword, function (v) {
      lsSet(LS.pwd, v);
      homePassword = v;
      code = '';
      renderDots();
      toast('密码已修改');
    }, {
      subtitle: '只能使用 4 位数字，仅存在本机',
      numeric: true,
      maxLength: CODE_LEN,
      placeholder: '4 位数字',
      validate: function (v) { return /^[0-9]{4}$/.test(v) ? '' : '密码必须是 4 位数字'; }
    });
  }

  function startLongPress() {
    window.clearTimeout(longPressTimer);
    longPressTimer = window.setTimeout(function () {
      longPressTimer = 0;
      longPressFired = true;
      changePassword();
    }, 2000);
  }

  function cancelLongPress() {
    if (longPressTimer) { window.clearTimeout(longPressTimer); longPressTimer = 0; }
  }

  /* 点把手：门微微震动一下，然后滑出密码圆点与键盘（只切 class） */
  function revealPad() {
    if (!root) { return; }
    var door = document.getElementById(APP_ID + '-door');
    if (door) {
      door.classList.remove('knock');
      /* 强制重新开始动画（只读一次布局，不改尺寸） */
      void door.offsetWidth;
      door.classList.add('knock');
      window.setTimeout(function () { door.classList.remove('knock'); }, 460);
    }
    root.classList.add('pad-open');
  }

  /* 收回键盘：清空数字并滑回下方 */
  function hidePad() {
    if (!root) { return; }
    code = '';
    clearErr();
    renderDots();
    root.classList.remove('pad-open');
  }

  /* ---------- 开门 / 锁门：只切 class 与 display，动画交给合成层 ---------- */
  function openTheDoor() {
    if (!root || busy) { return; }
    busy = true;
    root.classList.add('door-open');
    var lock = root.querySelector('.ha-lock-btn');
    if (lock) { lock.style.opacity = '1'; lock.style.pointerEvents = 'auto'; }
    code = '';
    renderDots();
    setTimeout(function () { busy = false; }, 460);
  }

  function lockTheDoor() {
    if (!root) { return; }
    root.classList.remove('door-open');
    /* 锁门后重新收起键盘与提示，回到“轻触门把手开门” */
    root.classList.remove('pad-open');
    var door = document.getElementById(APP_ID + '-door');
    if (door) { door.classList.remove('knock'); }
    var lock = root.querySelector('.ha-lock-btn');
    if (lock) { lock.style.opacity = ''; lock.style.pointerEvents = ''; }
    code = '';
    clearErr();
    renderDots();
    if (currentRoom) { currentRoom = null; root.classList.remove('in-room'); }
  }

  var backBtn = null;   /* body 最外层的 #btn-back-home 返回键 */

  function build() {
    if (injected) { return; }
    loadDoorSettings();
    var style = document.createElement('style');
    style.id = APP_ID + '-style';
    style.textContent = CSS;
    document.head.appendChild(style);

    root = document.createElement('div');
    root.id = APP_ID;
    root.setAttribute('aria-hidden', 'true');
    root.setAttribute('aria-label', '我们的家');

    root.innerHTML =
      '<div class="' + NS + 'bg" aria-hidden="true"><i class="' + NS + 'blob a"></i><i class="' + NS + 'blob b"></i></div>' +
      '<header class="' + NS + 'bar ha-glass">' +
      '<button type="button" class="' + NS + 'btn" data-action="close" aria-label="返回手机主页">' + svg('back') + '</button>' +
      '<h1 class="' + NS + 'title">我们的家<small>HOME · 户型导航</small></h1>' +
      '<button type="button" class="' + NS + 'btn" data-action="home" aria-label="回到手机主页">' + svg('home') + '</button>' +
      /* 顶栏右侧再藏一个修改密码入口（与长按门牌号 2 秒等效） */
      '<button type="button" class="' + NS + 'btn" data-action="pwd" aria-label="修改密码">' + svg('lock') + '</button>' +
      '</header>' +
      /* 全局返回键：隐藏《家》回到小手机主页（内嵌 App 层时隐藏，由宿主返回按钮接管）*/
      '<button type="button" class="' + NS + 'back-home" data-action="close" aria-label="返回手机主页">' + svg('back') + '</button>' +
      '<button type="button" class="' + NS + 'lock-btn" data-action="lock" aria-label="锁门，退回入户门">' + svg('lock') + '</button>' +
      '<div class="' + NS + 'stage">' +
      '<div class="' + NS + 'view plan" id="home-layout-map">' + planGrid() + '</div>' +
      '<div class="' + NS + 'view room" id="' + APP_ID + '-room"></div>' +
      '</div>' +
      doorScreen();

    /* 强制召唤返回键：放在 body 最外层（不在 #home-app 内），不受 overflow/transform 层叠上下文限制 */
    backBtn = document.createElement('button');
    backBtn.id = 'btn-back-home';
    backBtn.type = 'button';
    backBtn.setAttribute('aria-label', '返回手机主页');
    backBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
      + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
    backBtn.addEventListener('click', function () { api.close(); });
    document.body.appendChild(backBtn);

    document.body.appendChild(root);
    injected = true;

    /* 事件委托：一次绑定，避免为每个房间/按键挂监听 */
    root.addEventListener('click', function (e) {
      /* 弹窗打开时，事件由弹窗自己的监听处理，不泄漏到下层 */
      if (e.target.closest && e.target.closest('.ha-modal')) { return; }
      var t = e.target.closest ? e.target.closest('[data-room],[data-action],[data-key],[data-door-zone],[data-item]') : null;
      /* 长按已触发修改密码，吃掉这次 click */
      if (longPressFired) { longPressFired = false; return; }
      /* 门牌号 / 挂牌：优先于“点门板开键盘” */
      if (t && t.dataset.action === 'edit-num') { editDoorNumber(); return; }
      if (t && t.dataset.action === 'edit-note') { editWelcomeNote(); return; }
      /* 三个装饰物（挂牌/贴纸/脚垫）：点击弹弹窗，不会误触开门 */
      if (t && t.dataset.action && DECO[t.dataset.action]) { editDeco(t.dataset.action); return; }
      /* 右上角“让Ta布置”：调大模型生成装饰 */
      if (t && t.dataset.action === 'ai-deco') { askTaToDecorate(t); return; }
      /* 物品卡片：弹出“背后的故事”详情，不受过渡锁影响 */
      if (t && t.dataset.item !== undefined) { showItemDetail(Number(t.dataset.item)); return; }
      /* “让 Ta 重新整理”：重新请求房间物品 */
      if (t && t.dataset.action === 'room-ai') { requestRoomItems(t, true); return; }
      /* 键盘不受过渡锁影响，连点不会重排 */
      if (t && t.dataset.key) { pressKey(t.dataset.key); return; }
      /* 把手优先；点门板其他位置也算“轻触开门” */
      if (t && (t.dataset.action === 'knock' || t.dataset.doorZone)) { revealPad(); return; }
      /* 点空白处：弹窗优先关闭，否则收回键盘 */
      if (!t) {
        if (modalPrompt) { closeModal(); return; }
        if (root.classList.contains('pad-open')) { hidePad(); }
        return;
      }
      if (busy) { return; }
      if (t.dataset.action === 'lock') { lockTheDoor(); return; }
      if (t.dataset.action === 'pwd') { changePassword(); return; }
      if (t.dataset.room) { enterRoom(t.dataset.room); }
      else if (t.dataset.action === 'to-plan') { backToPlan(); }
      else if (t.dataset.action === 'close' || t.dataset.action === 'home') { api.close(); }
    });

    /* 长按门牌号 2 秒：修改密码（松手/离开则取消） */
    var numEl = document.getElementById(APP_ID + '-door-num');
    if (numEl) {
      numEl.addEventListener('touchstart', function () { startLongPress(); }, { passive: true });
      numEl.addEventListener('touchend', cancelLongPress);
      numEl.addEventListener('touchmove', cancelLongPress);
      numEl.addEventListener('touchcancel', cancelLongPress);
      numEl.addEventListener('mousedown', function () { startLongPress(); });
      numEl.addEventListener('mouseup', cancelLongPress);
      numEl.addEventListener('mouseleave', cancelLongPress);
    }
  }

  /* ---------- 过渡：只切 class，动画交给合成层 ---------- */
  function enterRoom(id) {
    var r = null;
    for (var i = 0; i < ROOMS.length; i++) { if (ROOMS[i].id === id) { r = ROOMS[i]; break; } }
    if (!r || busy) { return; }
    var slot = document.getElementById(APP_ID + '-room');
    slot.innerHTML = roomView(r);
    currentRoom = id;
    roomItems = [];
    busy = true;
    /* 进房间：只切 .in-room，动画结束后把底下的户型图 visibility:hidden（等效于不可见不可点，不占绘制） */
    root.classList.add('in-room');
    /* 先上本地缓存（没缓存就空着转圈），再请 Ta 重新生成，避免进房白屏 */
    var cached = loadRoomItems(id);
    if (cached) { renderRoomItems(cached); }
    else { renderRoomItems({ quote: r.desc, items: [], loading: true }); }
    requestRoomItems(null);
    setTimeout(function () { busy = false; }, 440);
  }

  function backToPlan() {
    if (busy || !currentRoom) { return; }
    currentRoom = null;
    roomItems = [];
    busy = true;
    root.classList.remove('in-room');
    setTimeout(function () { busy = false; }, 440);
  }

  /* ---------- 房间回收（避开主程序 closeApp 清空 App 层） ---------- */
  var HomeAppTeardown = { hold: function () { } };
  window.HomeAppTeardown = HomeAppTeardown;

  /* ---------- 对外 API：只能由用户主动调用（桌面图标），不存在任何自动打开 ---------- */
  var api = {
    open: function () {
      build();
      if (!root) { return; }
      /* 优先走主程序 App 层（自带左上角“<”返回）；主程序不在时退回自包全屏层 */
      if (window.App && typeof window.App.openApp === 'function' &&
          window.AppViews && window.AppViews[DESKTOP_ID]) {
        try { window.App.openApp(DESKTOP_ID); syncBackBtn(); return; } catch (err) { /* 退回自包层 */ }
      }
      root.classList.add('is-open');
      root.removeAttribute('aria-hidden');
      if (currentRoom) { backToPlan(); }
      lockTheDoor();
      syncBackBtn();
    },
    close: function () {
      /* 在主程序 App 层内时先请宿主关闭 App 层，回到桌面 */
      if (window.App && typeof window.App.closeApp === 'function') {
        try { window.App.closeApp(); } catch (err) { /* 忽略 */ }
      }
      if (!root) { return; }
      root.classList.remove('is-open');
      root.setAttribute('aria-hidden', 'true');
      if (currentRoom) { currentRoom = null; root.classList.remove('in-room'); }
      lockTheDoor();
      syncBackBtn();
    },
    isOpen: function () {
      /* 自包全屏层可见，或主程序 App 层当前打开的就是《家》 */
      var layered = !!(root && root.parentNode && root.parentNode.closest &&
                       root.parentNode.closest('.app-body'));
      return (!!root && root.classList.contains('is-open')) || layered;
    },
    rooms: ROOMS
  };

    /* 返回键可见性：《家》可见就显示（内嵌 App 层时同样显示，确保一定能返回桌面）；
       内嵌时往下让开宿主顶栏，避免与宿主返回按钮重叠 */
    function syncBackBtn() {
      if (!backBtn) { return; }
      var inLayer = !!(root && root.parentNode && root.parentNode.closest && root.parentNode.closest('.app-body'));
      backBtn.style.top = inLayer ? 'calc(env(safe-area-inset-top) + 74px)' : '';
      backBtn.classList.toggle('is-visible', api.isOpen());
    }

  /* 桌面集成：向主程序注册真正的桌面图标（id: app-home）。
     主程序未就绪时重试几次，仍然失败则静默跳过，不往页面插任何悬浮元素。 */
  function tryRegister(tries) {
    tries = tries || 0;
    if (registerHomeApp()) { return; }
    if (tries >= 12) { return; }
    window.setTimeout(function () { tryRegister(tries + 1); }, 250);
  }

  function registerHomeApp() {
    var reg = window.App;
    if (!reg || typeof reg.allApps !== 'function' || typeof reg.openApp !== 'function') { return false; }
    var apps = reg.allApps();
    var has = false;
    for (var i = 0; i < apps.length; i++) { if (apps[i] && apps[i].id === DESKTOP_ID) { has = true; break; } }
    if (!has) {
      /* 插到第一位，新装机时第一屏就能看到《家》 */
      apps.unshift({ id: DESKTOP_ID, name: '家', icon: 'i-home' });
      try { reg.setAllApps(apps); } catch (err) { return false; }
    }
    if (!window.AppViews) { window.AppViews = {}; }
    if (!window.AppViews[DESKTOP_ID]) {
      window.AppViews[DESKTOP_ID] = { title: '我们的家', render: renderIntoAppLayer };
    }
    return true;
  }

  /* 把《家》画进主程序的 App 层：App 层自带左上角“<”返回，关闭时回到桌面 */
  function renderIntoAppLayer(body) {
    build();
    if (!root) { return; }
    root.classList.remove('in-room');
    root.classList.add('is-open');
    root.removeAttribute('aria-hidden');
    currentRoom = null;
    busy = false;
    lockTheDoor();
    if (body) {
      body.style.padding = '0';
      body.appendChild(root);
    }
    syncBackBtn();
  }

  /* 主程序 closeApp() 会清空 App 层，这里把《家》的根节点收回自己保管，下次打开直接复用 */
  HomeAppTeardown.hold = function () {
    if (root && root.parentNode) { root.parentNode.removeChild(root); }
    api.close();
    syncBackBtn();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { tryRegister(0); }, { once: true });
  } else {
    tryRegister(0);
  }
})();
