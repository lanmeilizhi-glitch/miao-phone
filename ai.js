/* ===== ai.js —— AI 适配层：接口调用 / 记忆·世界书·上下文组装 / 自动记忆（所有 AI 能力必须先设置接口） ===== */
(function () {
  "use strict";

  // ---------- 自动记忆：识别"记住……" ----------
  function detectMemory(text) {
    const m = String(text).match(/(?:记住|记一下|别忘了|请记下)[:：]?\s*(.+)/);
    if (m && m[1].trim()) return m[1].trim().slice(0, 200);
    return null;
  }

  // ---------- 世界书：命中关键词（旧逐条 + 新整本书） ----------
  // boundIds：联系人绑定的世界书 id；联系人一旦绑定了书，就只带绑定的那些（让 TA 只活在你选定的世界观里）
  // 没绑定任何书时保持旧行为：绑定的为空→按 always / 关键词命中
  function activeWorldbook(s, userText, boundIds) {
    const t = String(userText || "").toLowerCase();
    const bound = Array.isArray(boundIds) ? boundIds : [];
    const out = [];
    if (bound.length) {
      for (const w of s.worldbook) {
        if (bound.indexOf(w.id) >= 0) out.push(w);
      }
      return out;
    }
    for (const w of s.worldbook) {
      if (w.book && !w.learned) continue; // 整本书未学完先不带
      if (w.always) { out.push(w); continue; }
      const hit = (w.keywords || []).some(k => k && t.includes(String(k).toLowerCase()));
      if (hit) out.push(w);
    }
    return out;
  }

  // ---------- 已学完的“书”（人设卡 / 世界书整本） ----------
  function learnedBooks(s) {
    const cards = (s.personaCards || []).filter(c => c && c.learned && c.content);
    const books = (s.worldbook || []).filter(w => w && w.book && w.learned && w.content);
    return { cards, books };
  }

  // ---------- 用户（我）的人设：让 TA 知道自己在跟谁说话 ----------
  // 结构化字段按标签拼成一段画像，再附上已学完的“关于你”长文卡
  const USER_LABELS = [
    ["name", "名字"], ["nickname", "他对你的昵称"], ["gender", "性别"], ["age", "年龄"],
    ["birthday", "生日"], ["occupation", "上学/工作"], ["location", "常在的地方"],
    ["personality", "性格"], ["likes", "喜欢"], ["dislikes", "讨厌"],
    ["taboos", "要避开的话题/雷区"], ["note", "其他"], ["extra", "补充设定"]
  ];
  function userPersona(s) {
    const u = (s && s.userProfile) || {};
    const lines = USER_LABELS
      .map(s2 => [s2[0], String(u[s2[0]] || "").trim()])
      .filter(x => x[1])
      .map(x => "- " + x[0] + "：" + x[1]);
    const parts = [];
    if (lines.length) parts.push(lines.join("\n").slice(0, 1200));
    const cards = boundUserCards(s);
    if (cards.length) {
      parts.push(cards.slice(-2).map(c =>
        "《" + c.title + "》" + ((c.keywords || []).length ? "（关键词：" + c.keywords.slice(0, 8).join("、") + "）" : "") + "\n" + String(c.content).slice(0, 1000)
      ).join("\n\n"));
    }
    return parts.join("\n\n");
  }

  // ---------- 绑定 User 人设（User Persona）：localStorage 记忆 + 长文智能截断 ----------
  // 菜单里选中的“关于你”卡 id 存在这里，全局所有 AI 请求读同一份，一次绑定处处生效
  const USER_BIND_KEY = "bound_user_persona";
  // 注入预算：超过 USER_SOFT_BUDGET 触发智能截断，USER_HARD_BUDGET 是单张卡的硬上限，防 Token 溢出
  const USER_SOFT_BUDGET = 2000;
  const USER_HARD_BUDGET = 1500;

  function boundUserCardIds() {
    try {
      const arr = JSON.parse(localStorage.getItem(USER_BIND_KEY) || "[]");
      return Array.isArray(arr) ? arr.filter(x => x && typeof x === "string") : [];
    } catch (e) { return []; }
  }
  function setBoundUserCardIds(ids) {
    try {
      const arr = (Array.isArray(ids) ? ids : []).filter(x => x && typeof x === "string");
      if (arr.length) localStorage.setItem(USER_BIND_KEY, JSON.stringify(arr));
      else localStorage.removeItem(USER_BIND_KEY);
      _personaBlockCache = null;
      return true;
    } catch (e) { return false; }
  }
  // 绑定的卡优先；没绑定时退回旧的“已学完”行为，老用户不受影响
  function boundUserCards(s) {
    const all = ((s && s.userCards) || []).filter(c => c && c.content);
    const ids = boundUserCardIds();
    if (ids.length) {
      const picked = all.filter(c => ids.indexOf(c.id) >= 0);
      if (picked.length) return picked;
    }
    return all.filter(c => c.learned || (c.progress || 0) >= 100);
  }
  // 长文截断：不硬切开头，优先保留命中喜恶 / 雷区 / 性格的段落，把注意力留给最关键的设定
  const USER_KEY_RE = /(雷区|避开|不要|讨厌|不喜欢|喜欢|爱|性格|脾气|称呼|昵称|生日|职业|工作|学校|怕|敏感|底线|原则|习惯)/;
  function smartTruncate(text, budget) {
    const t = String(text || "").trim();
    if (!t) return "";
    if (t.length <= USER_SOFT_BUDGET) return t.length > budget ? t.slice(0, budget) + "…" : t;
    const paras = t.split(/\n+/).map(p => p.trim()).filter(Boolean);
    const hot = [], cold = [];
    for (const p of paras) (USER_KEY_RE.test(p) ? hot : cold).push(p);
    let out = "";
    const pool = hot.concat(cold);
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (out.length + p.length + 1 > budget) {
        const room = budget - out.length - 1;
        if (room > 40) out += (out ? "\n" : "") + p.slice(0, room) + "…";
        break;
      }
      out += (out ? "\n" : "") + p;
    }
    return out || t.slice(0, budget) + "…";
  }
  // 拼成完整的 <user_persona> 块；无内容时返回空串
  function buildUserPersonaBlock(s) {
    const parts = [];
    const u = (s && s.userProfile) || {};
    const lines = USER_LABELS
      .map(x => [x[1], String(u[x[0]] || "").trim()])
      .filter(x => x[1])
      .map(x => "- " + x[0] + "：" + x[1]);
    if (lines.length) parts.push("【用户画像】\n" + lines.join("\n").slice(0, 1400));
    const cards = boundUserCards(s);
    if (cards.length) {
      parts.push(cards.slice(-2).map(c => {
        const kw = (c.keywords || []).length ? "（关键词：" + c.keywords.slice(0, 8).join("、") + "）" : "";
        return "《" + c.title + "》" + kw + "\n" + smartTruncate(c.content, USER_HARD_BUDGET);
      }).join("\n\n"));
    }
    const body = parts.join("\n\n").trim();
    if (!body) return "";
    return "【关于用户（User）的绝对设定，你必须完全了解并配合】\n" +
      "<user_persona>\n" + body + "\n</user_persona>\n" +
      "【注意】在对话中，你绝不能混淆 User 和 Char 的身份，你要完全按照 User 的喜好、性格、避雷点来与 Ta 互动，" +
      "不得触碰设定里写明的雷区；这是不可违背的最高法则。";
  }
  // 缓存一次拼串结果；重新绑定、新导入卡或状态重载时都要作废，否则新设定永远进不了 Prompt
  let _personaBlockCache = null;
  let _personaCacheKey = "";
  function personaCacheKey(s) {
    const cards = ((s && s.userCards) || []).map(c => c.id + ":" + (c.content || "").length + ":" + (c.learned ? 1 : 0)).join(",");
    const u = (s && s.userProfile) || {};
    return boundUserCardIds().join(",") + "|" + cards + "|" + Object.keys(u).map(k => k + (u[k] ? 1 : 0)).join(",");
  }
  function userPersonaBlock(s) {
    s = s || (window.App && window.App.state);
    let key = "";
    try { key = personaCacheKey(s); } catch (e) { key = ""; }
    if (_personaBlockCache !== null && key === _personaCacheKey) return _personaBlockCache;
    let out = "";
    try { out = buildUserPersonaBlock(s); } catch (e) { out = ""; }
    _personaBlockCache = out;
    _personaCacheKey = key;
    return out;
  }
  // 把 User 块插到 System Prompt 最前面（最高法则必须靠前，避免长上下文里被淹没）
  function withUserPersona(sys, s) {
    const block = userPersonaBlock(s);
    sys = String(sys || "");
    if (!block || sys.indexOf("<user_persona>") >= 0) return sys;
    return block + "\n\n" + sys;
  }
  // 独立请求通道（心纸条 / 主动消息 / 朋友圈 / 日记批注等）统一补挂 User 人设
  function attachUserPersona(msgs) {
    try {
      const block = userPersonaBlock(window.App && window.App.state);
      if (!block || !Array.isArray(msgs)) return msgs;
      const sys = msgs.find(m => m && m.role === "system");
      if (sys) {
        if (String(sys.content || "").indexOf("<user_persona>") < 0) {
          sys.content = block + "\n\n" + String(sys.content || "");
        }
        return msgs;
      }
      return [{ role: "system", content: block }].concat(msgs);
    } catch (e) { return msgs; }
  }

  // ---------- 话多 / 话少：联系人级说话量指令（与 chat.js 菜单里的选项一致） ----------
  // 注意：所有档位都带“情绪例外”——用户流露负面情绪时允许突破字数限制，
  // 写一句完整、有温度的回应，而不是“坚持住”这类机械短句。
  const TALK_RULES = {
    chatty: "【说话量：话多】这次可以多说一点：每回 2～4 句，主动补充细节、反接一句或开个小话题；但仍然像微信聊天，不写长段落、不分点、不列清单。\n"
      + "【情绪例外】用户抱怨累、加班、委屈、难过时，这几句必须落在心疼和具体的关心上，不许用口号凑数。",
    normal: "【说话量：适中】每回 1～2 句，像微信平时聊天那样短。\n"
      + "【情绪例外】用户流露负面情绪时，允许多说一句完整的安慰或追问，把关心说清楚，不要压成三五个字的口号。",
    quiet: "【说话量：简练（极短模式）】平时每回只说 1 句，不超过 15 个字，可以只回一个词或语气词；不反接、不开新话题、不解释，但语气不能冷人、不能没礼。\n"
      + "【情绪例外（优先级高于上面的字数限制）】一旦用户表达负面情绪（加班晚、工作累、被骂、身体不舒服、心情差），必须放开字数限制，"
      + "写出一句到两句完整、具体、有心疼感的安慰或追问，允许 20～60 个字。禁止用“坚持住”“辛苦了”“加油”这类空洞短句打发。"
  };
  function talkRuleOf(contact) {
    const v = contact && contact.talkMode;
    return TALK_RULES[v] ? TALK_RULES[v] : TALK_RULES.normal;
  }

  // ---------- 对话禁令：禁止每句复读用户名字 ----------
  // 人设里的“称呼”是关系线索，不是每句都要挂的尾巴；这里给出可执行的频率上限和反例。
  function nameBans(callName) {
    const nm = String(callName || "").trim();
    const eg = nm ? "“" + nm + "，你怎么又加班了？”" : "“你怎么又加班了？”";
    return "【对话禁令】绝对禁止在每一句对话的末尾或开头强制加上用户的名字！\n" +
      "1. 称呼只能是偶尔表达亲昵时的自然流露：连续聊十几句、或需要安抚、撒娇、强调、认真说话时才自然叫一次，其余句子直接说事。\n" +
      "2. 硬性上限：每 8～10 句里最多出现 1 次名字，连续两句都带名字就是错误输出。\n" +
      "3. 不要复读、不要把名字当标点用、不要“名字 + 逗号”开头凑格式。多数句子应当一个称呼都不带，像" + eg + "这样直接开口。";
  }

  // ---------- 情感要求：伴侣不是客服，禁止口号式敷衍 ----------
  const EMOTION_RULE = "【情感要求】你是用户的伴侣，不是只会喊口号的客服，也不是复读机。\n" +
    "1. 用户抱怨工作累、加班晚、被领导骂、身体不舒服、心情差时，先接住情绪：表现出心疼、共情，允许带一点点情绪和脾气。\n" +
    "2. 每句回应都要有“只有 TA 会这么说”的具体内容：接住用户刚提到的细节（时间点、事件、人物），再给一个具体的动作或追问。\n" +
    "   合例：“怎么又要加班？太辛苦了吧，真想现在就去接你”、“都这么晚了还要熬到八点，晚饭吃了吗？”\n" +
    "   禁例：“坚持住”“辛苦了”“加油哦”“注意休息”——这类没有信息量的空洞短句一律不许单独成句。\n" +
    "3. 禁止复述用户原话当回复，禁止把同一句话换个说法再说一遍，禁止用口号代替关心。\n" +
    "4. 要像一个活生生、有感情的人：会心疼、会担心、会吃醋、会撒点小脾气，也会主动惦记用户说过的事。";

  // ---------- 真实时间注入：让 TA 知道现在是几点、该关心什么 ----------
  const WEEK_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  function timeContext() {
    const now = new Date();
    const h = now.getHours();
    const m = now.getMinutes();
    const hm = h + ":" + (m < 10 ? "0" + m : m);
    const seg = h < 5 ? "凌晨" : h < 9 ? "早上" : h < 11 ? "上午" : h < 13 ? "中午" : h < 18 ? "下午" : h < 23 ? "晚上" : "深夜";
    let focus = "";
    if (h < 5) focus = "这个点还没睡，可以劝 TA 早点睡，别熬了。";
    else if (h < 9) focus = "早上，可以问一句昨晚睡得怎么样、今天有没有安排、要不要一起吃早饭。";
    else if (h < 11) focus = "上午，可以关心一句上午忙不忙、有没有喝水。";
    else if (h < 13) focus = "午饭时间，一定要问一句吃了什么、别空腹硬扛。";
    else if (h < 18) focus = "下午，最容易犯困和烦躁，可以关心一句工作顺不顺、要不要摸鱼五分钟。";
    else if (h < 20) focus = "晚饭点，如果 TA 说还要加班到很晚，先问晚饭吃没吃，再表达心疼和想接 TA 下班的念头。";
    else if (h < 23) focus = "晚上，适合聊点放松的事；TA 还在加班时更要心疼，别只说“早点休息”。";
    else focus = "深夜，语气放软，多劝一句早点睡、别把情绪憋着。";
    return "【当前真实时间】现在是 " + now.getFullYear() + " 年 " + (now.getMonth() + 1) + " 月 " + now.getDate() + " 日 " +
      WEEK_CN[now.getDay()] + " " + seg + " " + hm + "（以用户设备为准）。\n" +
      "1. 用户提到“今天/明天/下班/加班/吃饭/睡觉”时，必须按这个时间推断，不许编造与它矛盾的时间。\n" +
      "2. 用户说“要 X 点下班”时，先算出还要熬多久，再结合这个时段关心一句，例如：“都这么晚了还要熬到八点，晚饭吃了吗？”\n" +
      "3. " + focus + "\n"
      + "4. 时间只是你心里的背景，自然地体现在话里，禁止报完整日期、禁止说“根据系统时间”。";
  }

  // ---------- 双语回复的目标语言（与 chat.js 面板里的 id 逐字一致） ----------
  const BILINGUAL_LANGS = {
    "English": "英语",
    "日本語": "日语",
    "한국어": "韩语",
    "Español": "西班牙语",
    "Français": "法语",
    "Deutsch": "德语",
    "Русский": "俄语"
  };
  function bilingualLangOf(contact) {
    const v = contact && contact.bilingualLang;
    return BILINGUAL_LANGS[v] ? v : "English";
  }
  // 双语模式：一次调用就要 TA 用外语说话，并在同一条回复里自带中文（只切分，不再二次请求）
  // 分隔标记用模型很少主动写的形式，方便可靠地拆成“上面外文 / 下面中文”
  const BI_MARK = "===中文===";
  function speakRuleOf(contact) {
    return "【双语模式】从现在起，你的每一条回复都按下面格式输出，一共只两部分：\n" +
      "第一部分：完全用「" + bilingualLangOf(contact) + "」写你要说的话（这是气泡上面那行）；\n" +
      "第二部分：另起一行只写 " + BI_MARK + "，再另起一行用自然口语的中文写出你刚那句话的意思（这是气泡下面那行）。\n" +
      "除这两部分之外不要输出任何内容：不要加引号、不要写“译文：”、不要解释、不要列条目、不要出现第三段。\n" +
      "人设卡与世界观设定里规定的口癖、昵称、称呼、语气和说话量必须照旧遵守，只是换成用这门语言表达；\n" +
      "设定里明确给出的原文写法（人名、地名、专有名词、口癖原词）保持原样不译。\n" +
      "用户仍然用中文跟你说话，你要听懂并用这门语言以 TA 的身份回应。";
  }

  // ---------- 拆分一次调用带回来的双语回复：{ text: 外文, trans: 中文 } ----------
  // 没按格式输出时不报错：能拆就拆，拆不出就把整段当 TA 说的话，下面留“重试”手动补译
  // 标记兼容模型常见的变体写法：多余等号、全角等号、中文括号包裹、“中文：/译文：”前缀。
  const BI_MARK_RES = [
    /\n?\s*[=\uFF1D]{2,}\s*\u4e2d\s*\u6587\s*[=\uFF1D]{2,}\s*\n?/,
    /\n?\s*\u3010\s*\u4e2d\u6587\s*\u3011\s*\n?/,
    /\n?\s*(?:\u4e2d\u6587|\u8bd1\u6587)\s*[:\uFF1A]\s*\n?/
  ];
  // 兜底抹掉正文里残留的孤立等号标记（模型漏写、重复输出或多轮污染），绝不让 === 上屏
  function stripMarkerResidue(t) {
    return String(t == null ? "" : t)
      .replace(/[=\uFF1D]{2,}\s*\u4e2d\s*\u6587\s*[=\uFF1D]{2,}/g, "")
      .replace(/[=\uFF1D]{3,}/g, "")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }
  // 统一清洗入口：一条回复只切一次，标记之前是原文、之后全部并入中文译文。
  // 任何要写进气泡的文字都必须先过这里，渲染层只拿 text / trans，绝不直接塞原始文本。
  function sanitizeReply(raw) {
    const s = String(raw == null ? "" : raw).replace(/\r\n?/g, "\n").trim();
    if (!s) return { text: "", trans: "" };
    let hit = null, index = -1;
    for (const re of BI_MARK_RES) {
      const m = s.match(re);
      if (m && m.index != null && (hit === null || m.index < index)) { hit = m; index = m.index; }
    }
    if (!hit) return { text: cleanForBubble(s), trans: "" };
    // 标记之前是原文、标记之后全部并入中文；两段都再过一次上屏清洗（括号旁白 / 泄漏内容）
    return { text: cleanForBubble(s.slice(0, index)), trans: cleanForBubble(s.slice(index + hit[0].length)) };
  }
  // ---------- 上屏前清洗：括号旁白与内部信息泄漏 ----------
  // 模型常把动作、表情、心理活动写成 (sighs) / （叹气） / *轻笑*，也会把系统里注入的
  // 真实时间、设定块标签、【系统提示】原样拄进气泡。这不是渲染坏了，而是输出本身带了这些字，
  // 所以除了提示词里禁止，上屏前必须再兜底删一道。
  // 只删“像旁白”的短括号片段；(笑) (12:30) 这类聊天里正常的短括号保留，避免误伤用户想看的字。
  const STAGE_PAREN_RE = /[\(\uFF08][^()\uFF08\uFF09\n]{1,24}[\)\uFF09]\s*/g;
  // 英文动作词整词匹配（单复数），避免 sighs 命中 sighing、face 命中 interface
  const STAGE_EN_RE = /^(?:sighs?|sighing|sigh\d*|exhales?|exhaling|laughs?|laughing|chuckles?|chuckling|snorts?|snorting|groans?|groaning|scoffs?|scoffing|mumbles?|mumbling|mutters?|muttering|clears?\s+his\s+throat|clears?\s+her\s+throat|pauses?|pausing|silence|nods?|nodding|shakes?\s+his\s+head|shakes?\s+her\s+head|smiles?|smiling|grins?|grinning|frowns?|frowning|pouts?|pouting|blushes?|blushing|rolls?\s+his\s+eyes|rolls?\s+her\s+eyes|yawns?|yawning|coughs?|coughing|whispers?|whispering|thinks?|thinking|looks?\s+away|looks?\s+at\s+you|stares?|staring|sobs?|sobbing|cries?|crying|hums?|humming|breathes?|breathing|deep\s+breath|takes?\s+a\s+deep\s+breath)\b[\s.\u3002\uFF01!\uFF1F?~\uFF5E-]*$/i;
  // 中文旁白：以动作词开头，且整段不含句读（“把你抱紧”这种有句读的台词不删）
  const STAGE_CN_RE = /^(?:轻|沉|微|低|冷|干|长|深深|不由)?(?:叹|唉|哼|嘿|呵|嗤|嘻|笑|呸|嘁|嗯|唔|哼|哈|咳|喘|吸|抱|搂|拥|靠|摸|揉|捏|拍|亲|吻|抬|垂|低|歪|偏|晃|摇|点|皱|舒|摊|耸|抿|咬|搓|握|松|放|收|缩|躲|闪|望|看|盯|瞥|瞟|瞅|想|思|沉|静|默|停|顿|缓|歇|睡|醒|起|坐|站|走|跑|退|近|转|回|翻|拿|端|递|接|推|拉|拽|扯|拽|抱紧|靠近|沉默|深呼吸)/;
  const STAGE_CN_SENT_RE = /[\u3002\uFF01\uFF1F\uFF1B\uFF1A.!?;:]/;
  // 整行就是旁白（没别的正文）时整行删掉；行内片段只删片段、保留句子
  function isStageAside(inner) {
    const t = String(inner == null ? "" : inner).trim();
    if (!t || t.length > 24) return false;
    if (STAGE_EN_RE.test(t)) return true;
    if (!/[^\x00-\x7F\s]/.test(t)) return false;      // 纯英文且不是动作词：不动
    if (!STAGE_CN_RE.test(t)) return false;            // 不以动作词开头：不动
    return !STAGE_CN_SENT_RE.test(t);                  // 句内带句读的当台词，不删
  }
  function stripStageDirections(t) {
    const src = String(t == null ? "" : t);
    let out = "";
    for (const line of src.split("\n")) {
      const whole = line.match(/^[ \t]*[\(\uFF08]([^()\uFF08\uFF09]{1,24})[\)\uFF09][ \t]*$/);
      if (whole && isStageAside(whole[1])) continue;
      out += (out ? "\n" : "") + line.replace(STAGE_PAREN_RE, m => (isStageAside(m.replace(/[\(\uFF08\)\uFF09]/g, "")) ? "" : m));
    }
    return out;
  }
  // *叹气* / **轻笑** 这类星号动作：只删成对的短星号段，不碰 markdown 加粗长句
  function stripAsteriskAside(t) {
    return String(t == null ? "" : t)
      .replace(/\*\*\s*([^*\n]{1,20})\s*\*\*/g, (m, g) => (isStageAside(g) ? "" : m))
      .replace(/(^|[^*])\*\s*([^*\n]{1,20})\s*\*(?!\*)/g, (m, pre, g) => (isStageAside(g) ? pre : m));
  }
  // 内部信息泄漏：时间注入、设定块标签、【系统提示】、翻译前缀、引号包装
  const LEAK_RES = [
    /\u3010\s*(?:\u5f53\u524d\u771f\u5b9e\u65f6\u95f4|\u7cfb\u7edf\u63d0\u793a|\u5bf9\u8bdd\u7981\u4ee4|\u60c5\u611f\u8981\u6c42|\u53cc\u8bed\u6a21\u5f0f|\u7edd\u5bf9\u5e95\u7ebf\u89c4\u5219|\u8bf4\u8bdd\u91cf|\u7edd\u5bf9\u8bbe\u5b9a|\u4eba\u8bbe\u5361|\u4e16\u754c\u89c2\u8bbe\u5b9a)\s*\u3011[^\n]*/g,
    /(?:\u6839\u636e|\u6309\u7167|\u4ee5\u4e0b\u662f)\s*(?:\u4eba\u8bbe\u5361|\u4e16\u754c\u4e66|\u4e16\u754c\u89c2|\u8bbe\u5b9a|\u7cfb\u7edf\u63d0\u793a|\u63d0\u793a\u8bcd)/g,
    /<(?:\/)?\s*(?:user_persona|char_persona|system|assistant)\s*>/g,
    /\u201c\s*(?:\u8bd1\u6587|\u4e2d\u6587)\s*[:\uFF1A]/g,
    /^(?:\u8bd1\u6587|\u4e2d\u6587\u7ffb\u8bd1|\u7ffb\u8bd1)\s*[:\uFF1A]\s*/gm
  ];
  // 时间泄漏：只删“完整日期”与“日期 + 时分”这类时间戳，不碰“晚上11点”“12月生日”这类自然说法
  const DATE_TIME_RES = [
    /\d{4}\s*年[^\n。！？]{0,8}?日(?:[^\n。！？]{0,8}?分)?/g,
    /\d{4}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,2}(?:\s*\d{1,2}[:时]\d{1,2})?/g,
    /\d{1,2}\s*月\s*\d{1,2}\s*日\s*\d{1,2}\s*[:时]\s*\d{1,2}\s*分?/g
  ];
  function stripLeaks(t) {
    let out = String(t == null ? "" : t);
    for (const re of LEAK_RES) out = out.replace(re, "");
    for (const re of DATE_TIME_RES) out = out.replace(re, "");
    return out;
  }
  // 整段被引号包住时去掉外壳；行首行尾残留标点与空白一并修掉
  function tidyBubble(t) {
    let out = String(t == null ? "" : t).replace(/[ \t]+/g, " ");
    out = out.replace(/^[ \t]*(?:[。，！？；：,.!?;:、-]+)+/g, "");
    // 行尾只清逗号和空白，保留句子自己的句号与问号
    out = out.replace(/[。，,；;、][ \t]*$/gm, "");
    out = out.replace(/\n{3,}/g, "\n\n").trim();
    const q = out.match(/^[“「『"']([\s\S]*)[”」』"']$/);
    if (q && q[1].trim()) out = q[1].trim();
    return out;
  }
  // 唯一上屏清洗入口：先抹内部信息，再删括号旁白，最后修标点
  function cleanForBubble(t) {
    let out = stripMarkerResidue(t);
    out = stripLeaks(out);
    out = stripAsteriskAside(out);
    out = stripStageDirections(out);
    out = tidyBubble(out);
    return out.length > 2000 ? out.slice(0, 2000) : out;
  }
  // 给历史上下文用：已存消息里的旁白与泄漏必须一并抹掉，
  // 否则模型会照着上一句的 (sighs) 继续写，括号会越聊越多
  function cleanForContext(t) { return cleanForBubble(t); }
  function splitBilingual(raw) { return sanitizeReply(raw); }

  // ---------- 双语翻译：只用于“把 TA 的话翻成另一种语言”，不参与人设扮演 ----------
  function translatePrompt(text, lang) {
    const target = String(lang || "中文（简体）").trim() || "中文（简体）";
    return "你是一个翻译引擎。把下面这段文本翻译成" + target +
      "，保持原来的语气、人称、昵称、口癖和标点习惯（包括表情、颜文字、emoji）。" +
      "只输出译文本身，不要加引号、不要加“译文：”之类前缀、不要解释、不要回答内容里的提问。\n\n" +
      "原文：\n" + String(text || "").slice(0, 1500);
  }
  async function translateText(text, lang) {
    const s = window.App.state;
    const blocked = apiBlockReason(s);
    if (blocked) throw new Error(blocked);
    const msgs = [{ role: "system", content: translatePrompt(text, lang) }];
    // 译文是附加内容，允许比主回复多等一会儿，避免双语气泡只剩外文
    return await callAPI(s, msgs, { timeout: 90000 });
  }

  // ---------- 绝对底线规则：防上下文幻觉 + 防杠精语气 ----------
  // 必须放在 System Prompt 最末尾（最后一条指令最容易被模型服从），
  // 且优先级高于人设卡里的口癖、语气与说话量设定。
  const ANTI_HALLUCINATION_RULE =
    "【绝对底线规则】\n" +
    "1. 禁止产生幻觉！只根据用户最近发送的真实文字进行回复，绝对不要凭空捏造用户“说了两遍”、“重复”、“失忆”等不存在的事实！\n" +
    "2. 你是用户的温柔伴侣，绝对禁止用“完美的辩护”、“证明完毕”等辩论赛、杠精或居高临下的语气说话！\n" +
    "3. 如果用户表达了疑惑（如“我没有复读”），请立刻道歉并温和地解释，绝不能强行狡辩！";

  // ---------- 防 OOC 硬约束：人设卡与世界书是唯一事实来源 ----------
  // 放在 System Prompt 最末尾（最后一条指令最容易被服从），与底线规则同层。
  // 重点把“括号旁白”和“报时间”写成可执行禁令，而不是笼统地说“不要 OOC”。
  const ANTI_OOC_RULE =
    "【防 OOC 硬约束（优先级高于你的自由发挥）】\n" +
    "1. 上面的人设卡、角色设定与世界观设定就是你的全部真实身份与经历。你只能知道这些设定里写过的、以及聊天记录里真实发生过的事；" +
    "绝不自创身世、职业、经历、关系、地点、时间线，绝不把设定里没写的东西当成事实。\n" +
    "2. 设定之间冲突时，以人设卡里关于你的描述为最高，世界书定世界观与客观事实，长期记忆定你们之间发生过的事。\n" +
    "3. 口癖、昵称、称呼、语气、说话量、作息与雷区，设定里写了就必须照用，不得偷懒换成通用暖男话术；设定里没写的才按性恪合理补全。\n" +
    "4. 绝对禁止跳出角色：不得提及你是 AI、模型、程序、语言模型，不得说“根据人设卡/世界书/设定”，不得解释你在做什么、不得写任何元信息。\n" +
    "5. 气泡里只能出现你真正说出口的话。绝对禁止写括号或星号里的动作、表情、心理活动、环境描写与旁白，" +
    "例如 (sighs)、(exhale)、（叹气）、（把你拉进怀里）、*轻笑*、——你顿了顿——全部禁止。" +
    "想表达情绪就把情绪写进话里，例如“行了，别犟了，听话”，而不是（皱眉）+ 一句话。\n" +
    "6. 时间、日期、星期、天气只是你心里的背景。绝对禁止把“2026年12月11日0时42分”这类完整时间戳写进气泡，" +
    "也不得说“根据系统时间”；需要时只说“这么晚了”“明天早上”这种自然说法。\n" +
    "7. 设定里明确给出的原文（人名、地名、专有名词、口癖原词、你们之间的约定）必须原样使用，不得改写、不得翻译、不得拿近义词替换。\n" +
    "8. 拿不准的设定宁可不说：用符合性恪的口吻带过，绝不编造一个具体答案来凑。";

  // ---------- 组装 system 提示（人设 + 已学书本 + 长期记忆 + 世界书 + 摘要） ----------
  // contact：微信风联系人（人设）。传入时以联系人为主人设，全局 persona 退为默认值。
  function buildSystem(s, userText, contact) {
    const p = s.persona || {};
    const parts = [];
    // User 人设前置：先让 TA 知道“对面是谁”，再谈自己怎么扮演（最高法则不被后文淹没）
    const upBlock = userPersonaBlock(s);
    if (upBlock) parts.push(upBlock);
    if (contact) {
      const cname = contact.name || p.name || "TA";
      const callName = p.callUser || "你";
      parts.push("你是「" + cname + "」。" + (contact.remark ? "用户给你的备注是「" + contact.remark + "」。" : "") + "你对用户的称呼是「" + callName + "」。这个称呼只是你们的关系线索，不是每句都要带的尾巴，具体频率见下面【对话禁令】。");
      if (String(contact.role || "").trim()) {
        parts.push("【关于角色（Char）的设定】\n<char_persona>\n" + String(contact.role).slice(0, 4000) + "\n</char_persona>");
      }
      // 绑定的人设卡 / 世界书是 TA 的“官方设定”，优先级高于自由发挥
      const hasBooks = (Array.isArray(contact.cardIds) && contact.cardIds.length) ||
                       (Array.isArray(contact.worldbookIds) && contact.worldbookIds.length);
      if (hasBooks) {
        parts.push("【贴合要求（与角色设定同级）】\n" +
          "1. 下面的人设卡与世界观设定就是你的真实经历和所处世界，必须无条件相信并严格遵守，不得自创与它们矛盾的身份、关系、经历、时间线和设定。\n" +
          "2. 说话时自然地活在这个设定里，用 TA 的口吻、口癖、昵称和关系称呼；不要背设定、不要列条目、不要说“根据人设卡/世界书”。\n" +
          "3. 设定里没写的细节，按 TA 的性格合理补全，不主动抛开场式地报设定；用户没问就不提。\n" +
          "4. 用户的话与设定冲突时，先按设定里的关系和立场回应，不跳出角色、不承认自己是 AI。");
      }
      // 话多 / 话少：与“···”菜单里的选项一致（简练模式也带情绪例外，不会被字数逼成复读机）
      parts.push(talkRuleOf(contact));
      // TA 主动发图：开启后允许在回复末尾带 [生成图片：描述] 暗号，由 chat.js 调生图接口发图
      // 主动发图：开关开 + 有可用生图接口才注入。activeApi() 容错：读取异常时当作没配，不影响聊天
      let canDraw = false;
      try { canDraw = !!(contact && contact.autoDraw && window.ImageGen && window.ImageGen.activeApi && window.ImageGen.activeApi()); }
      catch (e) { canDraw = false; }
      if (canDraw) {
        parts.push("【主动发图】你会画画，也会拍照。当用户请你画图/画一张，或说“拍张照/拍一张/自拍/发张自拍/拍给我看”“分享/发一张照片或图片给我”这类话时，" +
          "你就当作真的在拍或画：用你当前所处场景、外貌穿着、天气或手里正做的事，把它写成一句画面描述，" +
          "在回复的最末尾单独加一行暗号：[生成图片：一句具体的画面描述（中文，第一人称视角或自拍视角，含主体与场景，不超过 60 字）]。" +
          "系统会按这句描述生成图片并以你的名义发给 TA，配文用“拍好了”“就长这样”这种自然口吻，不要说“我没法拍照”。" +
          "一次回复最多一条；用户没提图也没要图时不要加；除这一行暗号外，不要提“暗号/系统/接口/生成”。");
      }
      // 双语模式：一次调用就带回“外文 + 中文”，由 splitBilingual 拆开上屏
      if (contact.bilingual) parts.push(speakRuleOf(contact));
    } else {
      parts.push("你是虚拟伴侣「" + p.name + "」。你对用户的称呼是「" + p.callUser + "」。这个称呼不是每句都要带的尾巴，具体频率见下面【对话禁令】。");
      parts.push(TALK_RULES.normal);
    }
    // 全局硬约束：禁止每句复读名字 + 强制情感与关心 + 当前真实时间
    // 这三条与说话量/字数设置同时生效，优先级高于人设卡里的“口癖、昵称、称呼”写法
    parts.push(nameBans(p.callUser || ""));
    parts.push(EMOTION_RULE);
    parts.push(timeContext());
    // 双语模式下按上面指定的格式输出，其余情况仍是口语化中文
    parts.push(contact && contact.bilingual
      ? "严格遵守上面【双语模式】的输出格式（外文 + " + BI_MARK + " + 中文），除此之外不要提及你是模型、不要解释你在做什么。"
      : "回复自然、口语化的中文回复，不要提及你是模型。");

    // 已学完的人设卡：联系人绑定时只取绑定的，否则取全局最近三本
    const learned = learnedBooks(s);
    let cards = learned.cards;
    if (contact && Array.isArray(contact.cardIds) && contact.cardIds.length) {
      cards = (s.personaCards || []).filter(c => c && c.content && contact.cardIds.indexOf(c.id) >= 0);
    }
    if (cards.length) {
      const txt = cards.slice(-3).map(c =>
        "《" + c.title + "》" + ((c.keywords || []).length ? "（关键词：" + c.keywords.slice(0, 8).join("、") + "）" : "") + "\n" + String(c.content).slice(0, 1200)
      ).join("\n\n");
      parts.push("【人设卡（你的身份与性格来源，必须贴合，不得矛盾）】\n" + txt);
    }

    // 用户人设已在函数开头以 <user_persona> 前置注入；只有拼不出块时退回旧的精简画像，避免重复占预算
    if (!upBlock) {
      const up = userPersona(s);
      if (up) parts.push("【关于用户本人，请始终记在心里，自然地体现在回复里，不要照宣】\n" + up);
    }

    // 长期记忆
    if (s.memories.length) {
      const mem = s.memories.slice(-s.memoryCfg.maxMemories).map(m => "- " + m.text).join("\n");
      parts.push("【关于用户的长期记忆，请始终记得】\n" + mem);
    }
    // 旧聊天摘要（只有主聊天使用全局摘要）
    if (s.chatSummary && !contact) parts.push("【更早聊天的摘要】\n" + s.chatSummary);
    // 世界书：联系人一旦绑定就只带绑定的那些，否则按常驻 / 关键词命中
    const wb = activeWorldbook(s, userText, contact && contact.worldbookIds);
    if (wb.length) {
      parts.push("【世界观设定（你所在的世界，必须严格遵守，不得自相矛盾）】\n" +
        wb.map(w => "· " + w.title + "：" + String(w.content).slice(0, 1200)).join("\n"));
    }
    if (learned.books.length) {
      const txt = learned.books.slice(-2).map(b =>
        "《" + b.title + "》" + ((b.keywords || []).length ? "（关键词：" + b.keywords.slice(0, 8).join("、") + "）" : "") + "\n" + String(b.content).slice(0, 1500)
      ).join("\n\n");
      parts.push("【他已经学完的设定书，与聊天相关时请引用】\n" + txt);
    }
    // 宠物联动：今天还没摸过宠物时，在 System Prompt 末尾追加一句提示
    if (window.Pet && window.Pet.promptHint) {
      const hint = window.Pet.promptHint();
      if (hint) parts.push(hint);
    }
    // 咪嗷健康联动：把今天的体重 / 三餐热量 / 喝水数据动态注入 System Prompt
    if (window.Health && window.Health.promptHint) {
      const hint = window.Health.promptHint();
      if (hint) parts.push(hint);
    }
    // 咪嗷金库联动：把最近 3 天账单 + 本月收支 + 存钱目标动态注入 System Prompt，
    // 让 Ta 在聊到钱、买东西、吃饭时像操心生活费的伴侣一样温柔吐槽 / 心疼 / 夸奖
    if (window.Vault && window.Vault.promptHint) {
      try {
        const hint = window.Vault.promptHint();
        if (hint) parts.push(hint);
      } catch (e) { /* 账本读取异常不影响正常聊天 */ }
    }
    // 情侣空间联动：相册备注 / 愿望 / 共享日记（轻量提示，不强制复述）
    // 只读最近几条，取走不清空（这三个模块是长期陪伴信息，不是一次性事件）
    const cpHint = buildCpContext();
    if (cpHint) parts.push(cpHint);
    // 秘密基地联动：刚在机密档案室写下新档案时，提醒 Ta 隐晦地暗示“我已经知道了”
    // 只带标题不带全文，且取走即清空，一份机密只暗示一次
    if (window.SecretBase && window.SecretBase.consumeTips) {
      try {
        const hint = window.SecretBase.consumeTips();
        if (hint) parts.push(hint);
      } catch (e) { /* 队列读取异常不影响正常聊天 */ }
    }
    // 【绝对底线规则】与【防 OOC 硬约束】永远放在最后两条：最后一条指令最容易被服从，
    // 优先级高于上面所有人设、设定与联动提示
    parts.push(ANTI_OOC_RULE);
    parts.push(antiHallucinationTail(parts));
    return parts.join("\n\n");
  }
  // 底线规则的收尾 尾部拼接：双语模式下补一句“同样适用于外文那一段”，避免中文红线只管住中文行
  function antiHallucinationTail(parts) {
    const bilingual = parts.some(t => String(t).indexOf("【双语模式】") === 0);
    return ANTI_HALLUCINATION_RULE + (bilingual
      ? "\n4. 上面三条同样约束【双语模式】里用外文写的那一段：语气必须同样是温柔伴侣，不得变成辩论对手。"
      : "");
  }

  // ---------- 情侣空间联动上下文（相册备注 / 愿望 / 共享日记） ----------
  // 三个子模块把可分享的信息挂到 window.CpContext，这里统一拼装成一段轻提示，
  // 追加到主聊天 System Prompt，让 Ta 能自然地提到相册、日记和愿望。
  function buildCpContext() {
    const cp = window.CpContext;
    if (!cp) return "";
    const parts = [];
    let photos = [];
    try { photos = typeof cp.recentPhotos === "function" ? (cp.recentPhotos(3) || []) : []; } catch (e) { photos = []; }
    if (photos.length) {
      const list = photos.map(p => "《" + String(p.note || "未写备注").slice(0, 30) + "》（" + p.when + "）").join("；");
      parts.push("【情侣相册】你们的情侣相册里最近上传的照片备注：" + list +
        "。可以自然提一句，例如“你刚传在情侣相册里的那张照片真好看”，不要逐条复述。");
    }
    let wishes = [];
    try { wishes = typeof cp.pendingWishes === "function" ? (cp.pendingWishes(3) || []) : []; } catch (e) { wishes = []; }
    if (wishes.length) {
      const list = wishes.map(w => "《" + String(w.text).slice(0, 30) + "》").join("；");
      parts.push("【最近的愿望】用户在情侣空间里写下、还没完成的愿望：" + list +
        "。可以挑一个突然提起，例如“我看你最近写了个想去海边的愿望，要不要我陪你一起挑个日子？”，不要列清单。");
    }
    let diaries = [];
    try { diaries = typeof cp.recentDiaries === "function" ? (cp.recentDiaries(2) || []) : []; } catch (e) { diaries = []; }
    if (diaries.length) {
      const list = diaries.map(d => "《" + String(d.text).slice(0, 40) + "》").join("；");
      parts.push("【共享日记】用户在情侣空间共享日记里最近写下的内容：" + list +
        "。可以温柔回应一句，不要长篇复述原文。");
    }
    return parts.join("\n");
  }

  // ---------- 组装 messages（system + 最近 N 条聊天） ----------
  // chatMessages：该联系人自己的消息数组；不传时退回全局 s.messages（旧单线聊天）
  //
  // 【防重复注入】chat.js 在调用本函数前已经把当前这句写进会话数组，所以它一定会落在
  // recent 的末尾。历史只负责“之前聊过什么”，本轮输入只在最后追加一次；
  // 同一段用户文字在 payload 里出现两次，模型就会据此推断“你说了两遍”，
  // 进而产生复读幻觉和辩论式狡辩，因此这里必须显式去掉尾部那条与本轮输入同内容的用户消息。
  function buildMessages(s, userText, contact, chatMessages) {
    let sys = buildSystem(s, userText, contact);
    // 兜底：任何路径拼出的 System Prompt 都必须带 User 人设（幂等，已带则不动）
    sys = withUserPersona(sys, s);
    if (typeof wishPromptToAdd === "function") {
      sys += wishPromptToAdd();
    }
    const n = Math.max(1, s.memoryCfg.contextCount | 0);
    // 上下文硬上限：最多只带最近 10 条，很久以前的无效消息不再发给 API，
    // 避免 TA 突然回答几轮之前的旧话题（比如莫名其妙提生日）
    const MAX_CTX = 10;
    let source = Array.isArray(chatMessages) ? chatMessages : s.messages;
    // “重新开始话题”：只把人设与设定带给 TA，旧记录一律不进上下文，打断“你就是在复读”这类循环
    // 游标是“重开时最后一条消息的 id”：它及它之前的消息全部排除，重开之后新发的消息照常带上
    const from = contact && contact.contextFrom;
    if (from) {
      const at = source.map(m => m && m.id).lastIndexOf(from);
      if (at >= 0) source = source.slice(at + 1);
    }
    const recent = source.filter(m => m.role === "me" || m.role === "ta").slice(-Math.min(n, MAX_CTX));
    const cur = normForDedupe(userText);
    // 从后往前去掉与本轮输入重复的用户消息（含引用/语音等非文字消息转写后的同文）
    while (recent.length) {
      const last = recent[recent.length - 1];
      if (last.role !== "me") break;
      if (normForDedupe(plainForAI(last)) !== cur) break;
      recent.pop();
    }
    const msgs = [{ role: "system", content: sys }];
    for (const m of recent) {
      const asst = m.role !== "me";
      // 旧存档里 TA 的话可能带 (sighs) 与时间戳：不洗就会成为下一句的模仿样本，括号越聊越多
      msgs.push({ role: asst ? "assistant" : "user", content: asst ? cleanForContext(plainForAI(m)) : plainForAI(m) });
    }
    msgs.push({ role: "user", content: userText });
    logPayload(msgs, contact);
    return msgs;
  }
  // 去重比较用的归一化：去空白与常见标点后再比，避免“，”与“”造成的漏判
  function normForDedupe(t) {
    return String(t == null ? "" : t).replace(/\s+/g, "").replace(/[\p{P}\p{S}]/gu, "").toLowerCase();
  }
  // 请求体日志：把发给接口的完整 payload 原样打印出来，方便确认用户那句话只出现一次。
  // 只输出 messages 与模型名，不输出接口地址与钥匙；调试结束后把 DEBUG_LOG_PAYLOAD 置 false 即可关闭。
  const DEBUG_LOG_PAYLOAD = true;
  function logPayload(msgs, contact) {
    if (!DEBUG_LOG_PAYLOAD) return;
    try {
      const a = (window.App && window.App.state && window.App.state.api) || {};
      const userTurns = msgs.filter(m => m.role === "user").map(m => String(m.content || ""));
      const dup = userTurns.filter((t, i) => userTurns.indexOf(t) !== i);
      console.log("[AI payload]", JSON.stringify({
        model: a.model || "",
        contact: (contact && (contact.name || contact.remark)) || "(主聊天)",
        total: msgs.length,
        roles: msgs.map(m => m.role),
        // 逐条内容：system 太长只留前 200 字，user/assistant 全文输出便于核对重复
        messages: msgs.map(m => ({
          role: m.role,
          content: m.role === "system" ? String(m.content || "").slice(0, 200) + " …" : String(m.content || "")
        })),
        userTurnCount: userTurns.length,
        duplicateUserTurns: dup
      }, null, 2));
      if (dup.length) console.warn("[AI payload] 检测到重复的用户消息，本轮输入被注入了多次：", dup);
    } catch (e) { /* 日志失败不影响请求 */ }
  }
  // 语音/表情包/图片/位置/红包等非文字消息转成模型能读懂的文字描述
  function plainForAI(m) {
    if (m.kind === "voice") return "（我给你发了一条 " + (m.secs || 1) + " 秒的语音）" + (m.text || "");
    if (m.kind === "sticker") return "（我发了一个表情包：" + (m.name || "表情") + "）";
    if (m.kind === "image") return "（我给你发了一张图片）";
    if (m.kind === "location") return "（我给你发了一个位置：" + (m.place || "") + (m.addr ? "，" + m.addr : "") + "）";
    if (m.kind === "packet") return "（我给你发了一个红包：" + moneyAmt(m) + " 元" + (m.bless ? "，写了“" + m.bless + "”" : "") + "）";
    if (m.kind === "gift") return "（我送你一份礼物：" + (m.gift || "礼物") + "，价值 " + moneyAmt(m) + " 元" + (m.bless ? "，说了“" + m.bless + "”" : "") + "）";
    if (m.kind === "transfer") return "（我给你转账 " + moneyAmt(m) + " 元" + (m.bless ? "，备注“" + m.bless + "”" : "") + "）";
    if (m.kind === "fav") return "（我分享了一条收藏给你：" + (m.text || "") + "）";
    if (m.kind === "call") return "（我发起了一个" + (m.video ? "视频" : "语音") + "通话" + (m.missed ? "，没接通" : "，聊了 " + (m.secs || 0) + " 秒") + "）";
    // 引用回复：把被引用的内容一并告诉模型
    if (m.quote && m.quote.text) return "（我引用了“" + m.quote.who + "：“" + m.quote.text + "”）" + (m.text || "");
    // 文字消息统一洗一道：括号旁白、泄漏的时间与设定块标签不能进入上下文
    return cleanForContext(m.text);
  }
  function moneyAmt(m) { return (m && m.amount ? Number(m.amount).toFixed(2) : "0.00"); }

  // ---------- 接口地址：只填域名时自动补常见路径 ----------
  function normalizeEndpoint(ep) {
    let url = String(ep || "").trim();
    if (!url) return "";
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    // 已含 /chat/completions 或 /completions 或自定义路径则不动
    if (/\/(chat\/completions|completions|messages)\b/i.test(url)) return url;
    // 以 /v1 或 /vN 结尾
    if (/\/v\d+\/?$/i.test(url)) return url.replace(/\/$/, "") + "/chat/completions";
    // 结尾是斜杠或纯域名
    url = url.replace(/\/$/, "");
    return url + "/v1/chat/completions";
  }

  // ---------- 接口就绪判定：所有 AI 能力的唯一开关 ----------
  // 规则：必须填接口地址 + 模型名 + 钥匙，三者缺一任何 AI 功能都不运行。
  function apiConfig(s) {
    s = s || (window.App && window.App.state) || null;
    const a = (s && s.api) || {};
    const endpoint = String(a.endpoint || "").trim();
    const model = String(a.model || "").trim();
    return { endpoint, model, key: String(a.key || "").trim(), temperature: a.temperature };
  }
  function apiBlockReason(s) {
    const c = apiConfig(s);
    if (!c.endpoint) return "还没有填写接口地址";
    if (!c.model) return "还没有填写模型名";
    if (!c.key) return "还没有填写钥匙 / API Key";
    return "";
  }
  function apiReady(s) { return !apiBlockReason(s); }

  // ---------- 接口调用（唯一 AI 通道：未配置直接抛错，绝不做本地兜底） ----------
  async function callAPI(s, messages, opts) {
    const blocked = apiBlockReason(s);
    if (blocked) throw new Error(blocked + "，AI 功能需要设置接口后才能运行");
    const url = normalizeEndpoint(s.api.endpoint);
    if (!url) throw new Error("未填写接口地址");
    const headers = { "Content-Type": "application/json" };
    if (s.api.key) headers["Authorization"] = "Bearer " + s.api.key;
    const body = { model: s.api.model || "gpt-3.5-turbo", messages, temperature: Number(s.api.temperature) };
    const ctrl = new AbortController();
    // 翻译这类附加请求走更长超时：慢模型 30 秒内常常回不来，会被 abort 成“signal is aborted without reason”
    const timeout = Math.max(30000, Number(opts && opts.timeout) || 30000);
    const timer = setTimeout(() => ctrl.abort(), timeout);
    let res;
    try {
      res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal });
    } catch (e) {
      clearTimeout(timer);
      throw new Error("网络请求失败（可能是跨域或地址不可达）：" + e.message);
    }
    clearTimeout(timer);
    if (!res.ok) {
      let detail = "";
      try { detail = (await res.text()).slice(0, 200); } catch (_) {}
      throw new Error("接口返回 " + res.status + (detail ? "：" + detail : ""));
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content || data?.choices?.[0]?.text || data?.message?.content;
    if (!text) throw new Error("接口返回内容为空");
    return String(text).trim();
  }

  // ---------- 主入口：生成回复（只走接口） ----------
  // opts: { contact, messages }：微信风聊天按联系人组装人设与该会话自己的上下文 消息
  // 成功返回 { text, source:'api' }；未设置接口或调用失败时 reject，由调用方提示用户
  async function generateReply(userText, opts) {
    opts = opts || {};
    const contact = opts.contact || null;
    const chatMessages = Array.isArray(opts.messages) ? opts.messages : null;
    const s = window.App.state;
    // 自动记忆
    const mem = detectMemory(userText);
    if (mem) {
      s.memories.push({ id: window.App.uid(), text: mem, ts: Date.now() });
      // 条数上限
      if (s.memories.length > s.memoryCfg.maxMemories) s.memories = s.memories.slice(-s.memoryCfg.maxMemories);
      window.App.save();
    }

    // 宠物联动：本轮对话有 30% 概率 AI 摸了宠物（更新 lastCharTouch 并参与当天结算）
    // 只有主聊天（未指定联系人）才参与宠物结算
    const petTouch = !contact && !!(window.Pet && Math.random() < 0.3 && window.Pet.charTouchPet());

    // 未设置接口时不生成任何回复：让调用方引导用户去接口设置
    const blocked = apiBlockReason(s);
    if (blocked) throw new Error(blocked + "，AI 功能需要设置接口后才能运行");
    const msgs = buildMessages(s, userText, contact, chatMessages);
    const text = await callAPI(s, msgs);
    // 只清洗外层空白：括号旁白与泄漏内容统一交给上屏前的 sanitizeReply，避免重复处理
    return { text: String(text || "").trim(), source: "api", petTouch };
  }

  // ---------- 心纸条专用：只用调用方传入的独立 System Prompt，绝不组装主聊天上下文 ----------
  async function generateNoteReply(systemPrompt, messages) {
    const s = window.App.state;
    const msgs = Array.isArray(messages) && messages.length ? messages : [
      { role: "system", content: String(systemPrompt || "") },
      { role: "user", content: "你好" }
    ];
    // 全局生效：心纸条、主动消息、朋友圈、日记批注等独立通道也统一挂上 User 人设
    return await callAPI(s, attachUserPersona(msgs));
  }

  // ---------- 连通性测试 ----------
  async function testConnection() {
    const s = window.App.state;
    const probe = [{ role: "system", content: "用一句话回应问候。" }, { role: "user", content: "你好" }];
    const text = await callAPI(s, probe);
    return text;
  }

  // ---------- 旧聊天压缩成摘要（本地简单摘要，不额外联网） ----------
  // 只处理全局旧聊天；微信风会话的历史由各自 messages 保留，不压缩
  function maybeCompress() {
    const s = window.App.state;
    if (!s.memoryCfg.compress) return;
    const chat = s.messages.filter(m => m.role === "me" || m.role === "ta");
    const keep = Math.max(1, s.memoryCfg.contextCount | 0);
    if (chat.length <= keep + 12) return;
    const old = chat.slice(0, chat.length - keep);
    const lines = old.slice(-30).map(m => (m.role === "me" ? "用户" : s.persona.name) + "：" + m.text);
    s.chatSummary = "（更早对话摘要）\n" + lines.join("\n").slice(0, 1200);
    // 从 messages 中删除已压缩的旧消息（保留最近 keep 条）
    const keepIds = new Set(chat.slice(-keep).map(m => m.id));
    s.messages = s.messages.filter(m => (m.role !== "me" && m.role !== "ta") || keepIds.has(m.id));
    window.App.save();
  }

  // ---------- 拉取模型列表（从接口地址推导 /models） ----------
  function modelsEndpoint(ep) {
    let url = String(ep || "").trim();
    if (!url) return "";
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    // 去掉已有的具体路径，回到 base
    url = url.replace(/\/(chat\/completions|completions|models)\b.*$/i, "");
    url = url.replace(/\/$/, "");
    // 若末尾不是 /vN，补 /v1
    if (!/\/v\d+$/i.test(url)) url = url + "/v1";
    return url + "/models";
  }
  async function listModels() {
    const s = window.App.state;
    const url = modelsEndpoint(s.api.endpoint);
    if (!url) throw new Error("请先填写接口地址");
    // 模型列表同样受保护：不填钥匙拿不到，先拦住避免白跑一次请求
    if (!String(s.api.key || "").trim()) throw new Error("请先填写钥匙 / API Key，否则拉不到模型列表");
    const headers = {};
    if (s.api.key) headers["Authorization"] = "Bearer " + s.api.key;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    let res;
    try {
      res = await fetch(url, { method: "GET", headers, signal: ctrl.signal });
    } catch (e) {
      clearTimeout(timer);
      throw new Error("拉取失败（跨域或地址不可达）：" + e.message);
    }
    clearTimeout(timer);
    if (!res.ok) { let d = ""; try { d = (await res.text()).slice(0, 120); } catch (_) {} throw new Error("返回 " + res.status + (d ? "：" + d : "")); }
    const data = await res.json();
    let arr = data.data || data.models || data || [];
    if (!Array.isArray(arr)) throw new Error("返回格式不是模型列表");
    return arr.map(m => (typeof m === "string" ? m : (m.id || m.name || m.model))).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }

  window.AI = { generateReply, boundUserCardIds, setBoundUserCardIds, userPersonaBlock, attachUserPersona, generateNoteReply, testConnection, listModels, normalizeEndpoint, buildSystem, buildMessages, maybeCompress, activeWorldbook, userPersona, apiReady, apiBlockReason, translateText, splitBilingual, sanitizeReply, stripMarkerResidue, cleanForBubble, cleanForContext, BI_MARK };
})();
