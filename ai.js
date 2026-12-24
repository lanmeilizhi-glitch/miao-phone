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
  // boundIds：联系人绑定的世界书 id。绑定代表“这些是 TA 的世界观范围”，
  // 但不等于每次都全量倒给模型：命中当前话题的排前面重点带，未命中的少量兜底，
  // 避免相关设定被无关设定淹没（这正是“学不进去”的主因）。
  // 没绑定任何书时保持旧行为：按 always / 关键词命中。
  function activeWorldbook(s, userText, boundIds) {
    const t = String(userText || "").toLowerCase();
    const bound = Array.isArray(boundIds) ? boundIds : [];
    const out = [];
    if (bound.length) {
      const hit = [], miss = [];
      for (const w of s.worldbook) {
        if (bound.indexOf(w.id) < 0) continue;
        if (w.always || relevanceScore(w, t) > 0) hit.push(w); else miss.push(w);
      }
      // 命中的全部带上并排前面；未命中的最多兜底 2 本，保证世界观不丢又不喧宾夺主
      return hit.concat(miss.slice(0, 2));
    }
    for (const w of s.worldbook) {
      if (w.book && !w.learned) continue; // 整本书未学完先不带
      if (w.always) { out.push(w); continue; }
      const hit = (w.keywords || []).some(k => k && t.includes(String(k).toLowerCase()));
      if (hit) out.push(w);
    }
    return out;
  }

  // ---------- 相关性评分：用户这句话与某本书/条设定的贴合度 ----------
  // 关键词命中权重最高，其次书名/标题命中；返回 0 表示当前话题基本无关。
  function relevanceScore(w, t) {
    if (!t) return 0;
    let score = 0;
    for (const k of (w.keywords || [])) {
      const kw = String(k || "").toLowerCase();
      if (kw && t.includes(kw)) score += 3;
    }
    const title = String(w.title || "").toLowerCase();
    if (title && title.length >= 2 && t.includes(title)) score += 2;
    return score;
  }

  // ---------- 世界书硬设定抽取：身份 / 关系 / 称呼 / 地点 / 规则 / 禁用 ----------
  // “精读要点卡”是二手摘要，模型常常只当参考不当事实。这里直接从原文里
  // 按关键词把硬设定段落挑出来，每次回复都全量注入，保证核心设定永不缺席。
  const WB_CORE_RE = /(身份|关系|称呼|昵称|口癖|地点|城市|场景|世界|规则|设定|禁忌|禁止|不得|必须|约定|背景|阵营|组织|家族|职业|身份背景)/;
  function extractCoreSetting(book, budget) {
    const text = String((book && (book.content || book.essence)) || "");
    if (!text) return "";
    if (text.length <= budget) return text;
    const paras = text.split(/\n+/).map(p => p.trim()).filter(Boolean);
    const hot = [], cold = [];
    for (const p of paras) (WB_CORE_RE.test(p) ? hot : cold).push(p);
    let out = "", used = 0;
    for (const p of hot.concat(cold)) {
      if (used >= budget) break;
      const room = budget - used;
      if (room < 30) break;
      const piece = p.length > room ? p.slice(0, room) + "…" : p;
      out += (out ? "\n" : "") + piece;
      used += piece.length + 1;
    }
    return out;
  }

  // ---------- 世界书注入块：绑定书全文常驻 + 当前消息命中的相关条目 ----------
  // 返回 { block, entries, chars }；block 为空串表示没有可注入内容。
  // 已取消“精读摘要/核心抽取替代原文”：绑定世界书默认全文注入，{{char}}/{{user}} 替换成真实名字；
  // 总量目标 1.5 万字，超出时先裁未绑定的命中条目，绝不先裁绑定书。
  function applyMacros(t, charName, userName) {
    return String(t == null ? "" : t)
      .replace(/\{\{\s*char\s*\}\}/gi, charName)
      .replace(/\{\{\s*user\s*\}\}/gi, userName);
  }
  function buildWorldbookBlock(s, userText, contact) {
    const boundIds = (contact && Array.isArray(contact.worldbookIds)) ? contact.worldbookIds : [];
    const all = Array.isArray(s.worldbook) ? s.worldbook : [];
    const charName = (contact && contact.name) || (s.persona && s.persona.name) || "TA";
    const userName = (s.persona && s.persona.callUser) || "你";
    // 绑定优先：绑定书全部入选（含未学完的，绑定即代表世界观范围）；未绑定时退回旧的命中逻辑
    let picked = boundIds.length
      ? all.filter(w => w && w.content && boundIds.indexOf(w.id) >= 0)
      : activeWorldbook(s, userText, []);
    if (!picked.length && boundIds.length) {
      // 绑定 ID 在库中找不到时给出明确告警，避免“界面显示绑定但实际为空”静默失败
      try { console.warn("[世界书] 绑定的世界书 ID 在库中未找到或内容为空：", boundIds, "库内现有 ID：", all.map(w => w && w.id)); } catch (_) {}
      return { block: "", entries: 0, chars: 0 };
    }
    if (!picked.length) return { block: "", entries: 0, chars: 0 };
    const t = String(userText || "").toLowerCase();
    const FULL_BUDGET = 15000; // 绑定世界书全文注入预算（目标 1.5 万字）
    const HIT_BUDGET = 2000;   // 未绑定但命中当前话题的条目额外预算
    const coreParts = [], hitParts = [];
    let coreUsed = 0, hitUsed = 0;
    // 常驻/绑定书按“always 优先、命中靠前”排序后全文注入（取消 extractCoreSetting 摘要替代）
    const ranked = picked
      .map(w => ({ w, score: (w.always ? 100 : 0) + relevanceScore(w, t) }))
      .sort((a, b) => b.score - a.score);
    for (const item of ranked) {
      const w = item.w;
      if (coreUsed < FULL_BUDGET) {
        const body = applyMacros(String(w.content || "").slice(0, FULL_BUDGET - coreUsed), charName, userName);
        if (body) {
          coreParts.push("《" + (w.title || "设定") + "》\n" + body);
          coreUsed += body.length + 4;
        }
      }
      // 本轮命中的未绑定书：额外追加一段命中话题的原始内容
      if (item.score > 0 && boundIds.indexOf(w.id) < 0 && hitUsed < HIT_BUDGET && String(w.content || "").length > 0) {
        const raw = applyMacros(smartClip(w.content, Math.min(HIT_BUDGET - hitUsed, 700), userText), charName, userName);
        if (raw) {
          hitParts.push("《" + (w.title || "设定") + "》命中原文：\n" + raw);
          hitUsed += raw.length + 4;
        }
      }
    }
    if (!coreParts.length && !hitParts.length) return { block: "", entries: 0, chars: 0 };
    let block = "【世界书·核心硬设定（最高优先级，你的世界唯一事实来源）】\n" +
      "以下不是参考资料，而是你真实生活的世界。身份、关系、称呼、地点、世界规则与禁用事项必须无条件遵守：\n" +
      coreParts.join("\n\n");
    if (hitParts.length) block += "\n\n【世界书·本轮命中条目（与当前话题直接相关，必须采用）】\n" + hitParts.join("\n\n");
    const chars = block.length;
    // 调试日志：本次实际注入的条目数与字数，仅控制台可见，不上屏
    try {
      console.log("[世界书注入] 绑定ID：", boundIds.length ? boundIds.join(",") : "(未绑定)",
        "入选条目：", picked.length, "全文注入字数：", coreUsed, "命中字数：", hitUsed, "总注入字数：", chars);
    } catch (_) {}
    return { block, entries: picked.length, chars };
  }

  // ---------- 智能截断：优先保留与当前话题相关的段落，再按原顺序补齐到预算 ----------
  // 硬 slice 只会带进开头，后面的设定等于没学；这里按段落切分，命中话题的段落优先入选。
  function smartClip(content, budget, t) {
    const text = String(content || "");
    if (text.length <= budget) return text;
    const query = String(t || "").toLowerCase();
    const paras = text.split(/\n+/).map(p => p.trim()).filter(Boolean);
    if (!paras.length) return text.slice(0, budget);
    const head = [], rest = [];
    paras.forEach((p, i) => {
      const hit = query && p.toLowerCase().split(/[^\u4e00-\u9fa5A-Za-z0-9]+/)
        .filter(s2 => s2.length >= 2).some(tok => query.includes(tok));
      (i === 0 || hit ? head : rest).push(p);
    });
    const picked = []; let used = 0;
    for (const p of head.concat(rest)) {
      if (used >= budget) break;
      picked.push(p.slice(0, budget - used));
      used += p.length + 1;
    }
    return picked.join("\n");
  }

  // ---------- AI 消化世界书：把整本书压缩成一份“设定要点卡” ----------
  // 本地学习只涨进度 + 抽关键词，模型并没有真正“读懂”这本书。
  // 这里在学完后调一次接口，把整本书提炼成人物关系 / 世界观规则 / 专有名词 /
  // 时间线 / 语气口吻的要点卡，存回 book.essence。聊天时优先带这份要点而不是原文，
  // 模型能更快抓准设定、也更贴合。失败不影响原有学习，只是没有要点卡。
  function digestPrompt(book) {
    return "你是设定资料整理助手。下面是用户为虚拟角色整理的一本世界观/人设设定书《" +
      String(book.title || "设定") + "》。请把它消化成一份供角色扮演时随时查阅的“设定要点卡”，要求：\n" +
      "1. 只提炼书里真实写过的内容，绝不编造、不补充书里没有的设定；\n" +
      "2. 按下面分类输出，没有相关内容的分类直接省略，不要写空标题：\n" +
      "【世界观与背景】【核心人物与关系】【关键规则与设定】【专有名词】【时间线与事件】【语气与称呼】\n" +
      "3. 每条一行，短句、具体、可直接引用；保留设定里的人名、地名、专有名词、口癖原词，不得改写或翻译；\n" +
      "4. 总长度控制在 600 字以内，只输出要点卡本身，不要开场白、不要解释。\n\n" +
      "正文：\n" + String(book.content || "").slice(0, 12000);
  }
  async function digestBook(book) {
    const s = window.App.state;
    const blocked = apiBlockReason(s);
    if (blocked) throw new Error(blocked);
    const msgs = [
      { role: "system", content: "你是严谨的设定资料整理助手，只根据给定资料提炼，绝不编造。" },
      { role: "user", content: digestPrompt(book) }
    ];
    const text = await callAPI(s, msgs, { timeout: 90000 });
    return String(text || "").trim().slice(0, 1600);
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
  // 注入预算：已取消人为硬截断——用户绑定的人设卡全文注入，不再只喂摘要。
  // SOFT 只作为“超出时启用智能优先保留”的阈值，HARD 只保留异常大的防呆上限。
  const USER_SOFT_BUDGET = 12000;
  const USER_HARD_BUDGET = 20000;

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
    if (lines.length) parts.push("【用户画像】\n" + lines.join("\n").slice(0, 3000));
    const cards = boundUserCards(s);
    if (cards.length) {
      // 绑定卡全文注入（取消 1500 字硬截断）；只有超出防呆上限时才走智能保留
      parts.push(cards.map(c => {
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

  // ---------- 话多 / 话少：联系人级气泡条数指令（与 chat.js 菜单里的选项一致） ----------
  // 这里的档位控制的是“发几条气泡”，不是把很多话塞进一个气泡。
  // 多条气泡之间用固定分隔符 @@BUBBLE@@ 分隔，由 chat.js 拆成多个独立气泡依次上屏。
  // 注意：所有档位都带“情绪例外”——用户流露负面情绪时允许突破长度限制，
  // 写一句完整、有温度的回应，而不是“坚持住”这类机械短句。
  // 注意：BI_MARK 必须在这里先声明。下面 BUBBLE_FORMAT_RULE 是顶层常量，求值时就会用到它；
  // 原来它在后面才 const 声明，顶层求值会抛 “Cannot access 'BI_MARK' before initialization”，
  // 整个 ai.js 从这一行往后全部不执行，window.AI 根本挂不上。
  const BI_MARK = "===中文===";
  const BUBBLE_SEP = "@@BUBBLE@@";
  const BUBBLE_FORMAT_RULE =
    "【气泡格式（与上面的气泡条数同时生效）】\n" +
    "1. 每段就是一条完整能独立看懂的话，段与段之间只写一次固定分隔符 " + BUBBLE_SEP + "（前后不要加引号、序号、空行或任何解释）。\n" +
    "2. 条数是硬指标，不是可选项：上面【说话量】写了几条就必须发几条，N 条气泡写 N-1 个 " + BUBBLE_SEP + "；只输出一整段而没有分隔符就是错误输出。\n" +
    "3. 每条气泡都写成自然口语短句（一句或一小句），绝对禁止把一大段话塞进一条气泡，也禁止写成小作文、分点或清单。\n" +
    "4. 分段要落在语义边界上：一条气泡一个完整意思，禁止一句一顿、把一个同位语或一个逗号硬切成两条。\n" +
    "5. 只输出你真正说出口的话：括号或星号里的动作、表情、心理活动、旁白仍然全部禁止，规则与下面【防 OOC 硬约束】完全一致。\n" +
    "6. 分隔符不是给用户看的内容，不要在自己说的话里提到“分隔符/气泡/系统”。\n" +
    "7. 开启【双语模式】时，分隔符只用来分开不同气泡；每条气泡内部仍然严格保持“外文 + " + BI_MARK + " + 中文”的对应关系，"
    + "一条气泡一份翻译，绝对禁止把多条气泡合并成一条，禁止把原文和它的翻译拆到两条气泡里，也禁止出现没有翻译的气泡。";

  // ---------- 资金事件：用户发来红包/转账时，由角色自己决定收下还是退回 ----------
  // 隐藏标记只在回复里出现一次，由 chat.js 在分段/翻译/渲染之前先剖走；
  // 这里的兜底清洗保证任何漏剖的变体都不会进气泡、译文或上下文。
  const MONEY_DECIDE_SEP = "@@MONEY:";
  const MONEY_DECIDE_RE = /@{1,2}\s*MONEY\s*[:：]\s*(accept|reject|收下|退回)\s*@{1,2}/gi;
  function moneyDecision(raw) {
    const s = String(raw == null ? "" : raw);
    let decision = "";
    const text = s.replace(MONEY_DECIDE_RE, (all, act) => {
      const k = String(act || "").toLowerCase();
      if (!decision) decision = (k === "reject" || k === "退回") ? "reject" : "accept";
      return "";
    });
    return { decision, text: text.replace(/\n{3,}/g, "\n\n").trim() };
  }
  // 待领取的资金事件：只取最近一条还没被处理的，避免旧红包反复触发决定
  function pendingMoneyEvent(list) {
    const arr = Array.isArray(list) ? list : [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const m = arr[i];
      if (!m || m.role !== "me") continue;
      if (m.kind !== "packet" && m.kind !== "transfer") continue;
      if (m.status && m.status !== "pending") continue;
      return m;
    }
    return null;
  }
  // 资金事件注入：称呼一律用当前角色的真实姓名/备注，取不到就用“你”，绝不写英文称呼词
  function moneyEventBlock(m, contact) {
    if (!m) return "";
    const who = (contact && (contact.remark || contact.name)) || "你";
    const noun = m.kind === "transfer" ? "转账" : "红包";
    const amt = (m.amount ? Number(m.amount).toFixed(2) : "0.00") + "元";
    const note = String(m.bless || "").trim();
    return "【资金事件】用户给你发了一个【" + noun + "】，金额：" + amt + "，备注/祝福语：“" + (note || "（没有留言）") + "”。" +
      "请结合你的人设、你们的关系、亲密度、金额大小和备注含义，自主决定收下还是婉拒退回，不要每次都机械接受。\n" +
      "1. 决定收下：先用你自己的口吻自然回应（开心、心疼、调侃、害羞、嗔怪都行），在回复最末尾单独加一行标记：" + MONEY_DECIDE_SEP + "accept@@。\n" +
      "2. 决定退回：先说清楚为什么这次不收（太破费、留着给自己花、不想被钱哄、想让他攒着等），语气要像真人，不要客服腔、不要说教，" +
      "在回复最末尾单独加一行标记：" + MONEY_DECIDE_SEP + "reject@@。\n" +
      "3. 标记整条回复只写一次，只能从 accept / reject 里选一个；标记不是给用户看的话，除这一行外绝对不要提“标记/系统/接口”，" +
      "也不要复述这条提示。\n" +
      "4. 大额或明显超出你们关系的钱，更要有真实理由才收；小额心意也要看当下语境，允许偶尔不收。\n" +
      "（以上由「" + who + "」自主判断，不要照抄本条提示。）";
  }
  // 条数是硬指标：话少固定 1 条（不写分隔符）；适中固定 2～3 条；话多固定 3～5 条。
  // N 条气泡写 N-1 个 BUBBLE_SEP，由 chat.js 拆成独立气泡逐条上屏。
  const TALK_RULES = {
    chatty: "【说话量：话多（硬指标）】这次回复必须发 3～5 条独立气泡，一条一句自然口语短句，"
      + "主动补充细节、反接一句或开个小话题，让 TA 真的像在连发好几条。\n"
      + "必须输出 " + BUBBLE_SEP + "：3 条写 2 个、4 条写 3 个、5 条写 4 个；只回一整段而没有分隔符就是错误输出。\n"
      + "分段落在语义边界上：一条气泡一个完整意思，禁止把一大段塞进一条，也禁止一个逗号切成两条，禁止小作文、分点或清单。\n"
      + "【情绪例外】用户抱怨累、加班、委屈、难过时，这几条必须落在心疼和具体的关心上，不许用口号凑数，但条数仍然必须满足。",
    normal: "【说话量：适中（硬指标）】这次回复必须发 2～3 条独立气泡，每段都是一条能独立看懂的自然口语短句。\n"
      + "必须输出 " + BUBBLE_SEP + "：2 条写 1 个、3 条写 2 个；只回一整段而没有分隔符就是错误输出。\n"
      + "分段落在语义边界上：一条气泡一个完整意思，禁止把一大段塞进一条，也禁止一个逗号切成两条。\n"
      + "【情绪例外】用户流露负面情绪时，可以发满 3 条，把关心说清楚，不要压成三五个字的口号。",
    quiet: "【说话量：话少（硬指标）】这次回复固定只发 1 条气泡，绝对不要输出 " + BUBBLE_SEP + "，也不要连发多条。\n"
      + "这条气泡尽量简短（不超过 15 个字，可以只回一个词或语气词）；不反接、不开新话题、不解释，但语气不能冷人、不能没礼。\n"
      + "【情绪例外（优先级高于上面的字数限制）】一旦用户表达负面情绪（加班晚、工作累、被骂、身体不舒服、心情差），必须放开字数限制，"
      + "仍然只发 1 条，写成一句完整、具体、有心疼感的安慰或追问，允许 20～60 个字。禁止用“坚持住”“辛苦了”“加油”这类空洞短句打发。"
  };
  function talkRuleOf(contact) {
    const v = contact && contact.talkMode;
    // 模式没配置就用默认档：适中（2～3 条气泡）
    return TALK_RULES[v] ? TALK_RULES[v] : TALK_RULES.normal;
  }
  // 回复模式对应的气泡条数区间（chat.js 的兜底拆分与提示词共用同一口径）
  const BUBBLE_COUNT_RANGE = { chatty: [3, 5], normal: [2, 3], quiet: [1, 1] };
  function bubbleCountRange(mode) {
    return BUBBLE_COUNT_RANGE[mode] || BUBBLE_COUNT_RANGE.normal;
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
  // BI_MARK 已上移到 BUBBLE_FORMAT_RULE 之前（避免顶层 TDZ），此处不再重复声明
  // 注意：气泡分隔符 @@BUBBLE@@ 在上面的【话多/话少】处定义（BUBBLE_SEP），
  // 它只分开不同气泡；每条气泡内部仍然是“外文 + BI_MARK + 中文”一份对应。
  function speakRuleOf(contact) {
    return "【双语模式】从现在起，你的每一条气泡都按下面格式输出，每条气泡内部一共只两部分：\n" +
      "上面【说话量】要求发几条气泡，就输出几份这样的两部分结构，气泡之间仍然只用 " + BUBBLE_SEP + " 分隔；\n" +
      "第一部分：完全用「" + bilingualLangOf(contact) + "」写你要说的话（这是气泡上面那行）；\n" +
      "第二部分：另起一行只写 " + BI_MARK + "，再另起一行用自然口语的中文写出你刚那句话的意思（这是气泡下面那行）。\n" +
      "除这两部分之外不要输出任何内容：不要加引号、不要写“译文：”、不要解释、不要列条目、不要出现第三段。\n" +
      "绝对禁止把多条气泡合并成一条：每条气泡都必须自带一份与之对应的中文，翻译只属于自己那条气泡，不得跨气泡共用，也不得先写完全外文再集总翻译。\n" +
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
  // 同时兜底刷掉气泡分隔符的变体写法，保证任何情况下 @@BUBBLE@@ 都不会出现在气泡与译文里
  function stripMarkerResidue(t) {
    return String(t == null ? "" : t)
      .replace(/@{1,2}\s*BUBBLE\s*@{1,2}/g, " ")
      .replace(MONEY_DECIDE_RE, " ")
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
    /@{1,2}\s*MONEY\s*[:：]\s*[A-Za-z\u4e00-\u9fa5]{1,8}\s*@{1,2}/g,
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
  // 气泡分段：按固定分隔符 @@BUBBLE@@ 拆开，过滤空段；只拆外层，双语标记仍交给 sanitizeReply 处理
  function splitBubbleParts(raw) {
    const s = String(raw == null ? "" : raw).replace(/\r\n?/g, "\n");
    // 容错：模型偶尔把分隔符写成变体（@BUBBLE@ / @@ BUBBLE @@），一并切开
    const parts = s.split(/@{1,2}\s*BUBBLE\s*@{1,2}/g).map(t => t.trim()).filter(Boolean);
    return parts.length > 1 ? parts : null;
  }
  // 完整拼接文本：供上下文与记忆提取使用，保证多气泡仍算同一条回复
  function joinBubbleParts(parts) {
    return (Array.isArray(parts) ? parts : []).map(t => String(t == null ? "" : t).trim()).filter(Boolean).join("\n");
  }
  // ---------- 先分段、再逐段拆双语（修复 @@BUBBLE@@ 裸露与多段混进一个气泡） ----------
  // 处理顺序必须固定：先按 @@BUBBLE@@ 切成段数组（过滤空段），每段再各自拆“外文 + ===中文=== + 中文”。
  // 绝不能先把整篇送去拆双语或翻译，否则一条中文会被并到第一段，多段原文和多段中文混在一个气泡里。
  // 返回 { parts: [{ text, trans }], trans: 合并译文 }；分隔符与双语标记一律被吃掉，绝不上屏。
  function splitBubblesBilingual(raw) {
    const s = String(raw == null ? "" : raw).replace(/\r\n?/g, "\n");
    const rawParts = s.includes(BUBBLE_SEP)
      ? s.split(BUBBLE_SEP).map(t => t.trim()).filter(Boolean)
      : [s.trim()].filter(Boolean);
    const parts = [];
    for (const one of rawParts) {
      // 容错：模型偶尔把分隔符写成变体，拆不干净时在这里兜底再切一次
      const sub = one.split(/@{1,2}\s*BUBBLE\s*@{1,2}/g).map(t => t.trim()).filter(Boolean);
      for (const piece of (sub.length ? sub : [one])) {
        const r = sanitizeReply(piece);
        if (!r.text && !r.trans) continue;
        parts.push({ text: r.text, trans: r.trans });
      }
    }
    if (!parts.length) return { parts: [], trans: "" };
    const trans = parts.map(p => p.trans).filter(Boolean).join("\n");
    return { parts, trans };
  }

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
    "0. 上面【说话量】给出的是这次气泡条数的硬指标：话少固定 1 条且不写分隔符；适中必须 2～3 条；话多必须 3～5 条。\n"
    + "发两条及以上时段与段之间只写一次 " + BUBBLE_SEP + "，N 条气泡写 N-1 个；一整段不带分隔符就是错误输出，也不要输出多余的分隔符。\n" +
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

  // ---------- 收尾再强调：气泡条数与分隔符（放在 System Prompt 靠后，避免被人设/世界书覆盖） ----------
  const BUBBLE_REMIND_TAIL =
    "【气泡分隔符（最后再强调一次，优先级高于上面所有人设、世界书与联动提示）】\n" +
    "1. 这次发几条气泡是硬指标，不看语境也不看设定：话少固定 1 条短气泡（不写分隔符）；适中必须 2～3 条；话多必须 3～5 条，一条一句自然口语短句。\n" +
    "2. 只要发两条及以上，段与段之间必须用固定分隔符 " + BUBBLE_SEP + " 隔开，系统靠它把回复拆成一个个独立气泡；"
    + "不写这个分隔符，你说的话就会被塞进一个大气泡里，这是错误输出。\n" +
    "3. 分隔符前后不要加引号、序号、空行、换行以外的任何符号，也不要写第二遍；它不是台词，绝对不要把这三个 @ 包住的词说给用户听。\n" +
    "4. 每条气泡都要能独立看懂：禁止把一大段话塞进一条气泡，禁止一句一顿把一个逗号切成两条，禁止小作文、分点与清单。\n" +
    "5. 上面所有人设、世界书、联动提示和情绪标签都只管你“说什么”，不管“发几条”。气泡条数与 " + BUBBLE_SEP + " 只按本条执行，"
    + "不得因为设定里写了“只回一句”“简短回复”就省掉分隔符。\n" +
    "6. 双语模式下每条气泡内部仍是一份“外文 + " + BI_MARK + " + 中文”，几条气泡就是几份，禁止合并成一条、禁止多条共用一份翻译。";

  // ---------- 贴合红线：世界书不是背景板，必须体现在每句回复里 ----------
  // 与防 OOC 同层，专门针对“精读后仍像默认助手”的问题：把“贴合”写成可执行动作。
  const WB_STICKINESS_RULE =
    "【世界书贴合红线（每次回复都必须自检）】\n" +
    "1. 每次回复必须体现世界书里的至少一项具体内容：具体关系、场景、称呼、地点或世界规则；" +
    "像默认助手、心理咨询师或百科全书那样泛泛而谈，就是错误输出。\n" +
    "2. 禁止背诵设定：不得把设定原文、条目、分类标题直接复制给用户，设定要化成 TA 的日常口吻自然带出。\n" +
    "3. 禁止解释式回答：用户问事情时，用角色身份和世界里的事实回应，不列条目、不分点、不做科普总结。\n" +
    "4. 设定未提及的内容，按世界书的逻辑、关系和语气自然推演，绝不突然变回普通 AI 或跳出世界。\n" +
    "5. 世界书里的禁用事项（禁忌、不得、禁止）是硬规则，任何情况下不得违反。";

  // ---------- 口吻红线：禁止套用通用模板，先回应再接话 ----------
  // 针对“小狗/弟弟系被写成霸总”“满屏花/解药/命/占有欲”这类模板化 OOC。
  const VOICE_RULE =
    "【口吻红线（优先级高于你的自由发挥）】\n" +
    "1. 回复必须符合角色卡里写明的具体人设：小狗系/弟弟系就用对应的语气、称呼和节奏说话，" +
    "不得套用“花/解药/命/占有欲/命都是你的”这类通用霸总模板和意象；人设里没写过的意象不得反复使用。\n" +
    "2. 禁止心理咨询师式说教：不得分析用户心理、不得给情绪命名、不得总结“你其实是想要…”，" +
    "不得堆砌排比金句和人生道理。\n" +
    "3. 每次先回应用户这句里具体说了什么（事件、细节、情绪），再自然接话；不得自顾自抒情或抛新话题。\n" +
    "4. 同一句式和意象不得在连续几条回复里重复开场。";

  // ---------- 表情包清单：取玩家导入的表情包名字（去重、限量），供 System Prompt 注入 ----------
  // 名字是模型选图的唯一依据（它看不到图），所以导入时把“图上文字”一并存下来（caption），
  // 清单里写成“名字（图上：…）”，TA 才能按语义选图而不是照拄上一张。
  function stickerNamesFor(s) {
    const arr = Array.isArray(s && s.stickers) ? s.stickers : [];
    const seen = {};
    const out = [];
    for (const st of arr) {
      const n = String((st && st.name) || "").trim();
      if (!n || seen[n]) continue;
      seen[n] = 1;
      const cap = String((st && st.caption) || "").trim();
      out.push(cap && cap !== n ? n + "（图上：" + cap + "）" : n);
      if (out.length >= 60) break;
    }
    return out;
  }

  // ---------- 组装 system 提示（人设 + 已学书本 + 长期记忆 + 世界书 + 摘要） ----------
  // contact：微信风联系人（人设）。传入时以联系人为主人设，全局 persona 退为默认值。
  function buildSystem(s, userText, contact, opts) {
    const p = s.persona || {};
    const parts = [];
    // 【资金事件】：本轮有用户发出、还没被处理的红包/转账时注入，让角色自主决定收下或退回
    const moneyEvent = (opts && opts.moneyEvent) || pendingMoneyEvent((opts && opts.messages) || (contact && contact.messages));
    // 只有用户发来的钱才需要 TA 做决定；TA 自己发出去的不注入，避免 TA“自己领自己的钱”
    const moneyBlock = moneyEvent && moneyEvent.role === "me" ? moneyEventBlock(moneyEvent, contact) : "";
    // 【最高优先级】角色核心人设：角色身份、经历、性格、口癖必须排在最前，
    // 任何世界书、记忆与风格规则都不得覆盖它。
    if (contact) {
      const cname = contact.name || p.name || "TA";
      const callName = p.callUser || "你";
      parts.push("你是「" + cname + "」。" + (contact.remark ? "用户给你的备注是「" + contact.remark + "」。" : "") + "你对用户的称呼是「" + callName + "」。这个称呼只是你们的关系线索，不是每句都要带的尾巴，具体频率见下面【对话禁令】。");
      if (String(contact.role || "").trim()) {
        parts.push("【关于角色（Char）的设定（最高优先级，不得被任何后续内容覆盖）】\u003cchar_persona\u003e\n" + String(contact.role).slice(0, 12000) + "\n</char_persona>");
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
    } else {
      parts.push("你是虚拟伴侣「" + p.name + "」。你对用户的称呼是「" + p.callUser + "」。这个称呼不是每句都要带的尾巴，具体频率见下面【对话禁令】。");
      // 主聊天没有联系人档位时读全局 talkMode（取不到则 talkRuleOf 退回适中）
      parts.push(talkRuleOf((s && s.settings) || (s && s.persona) || null));
    }
    // 【与用户的关系/称呼】：User 人设紧跟角色设定，先让 TA 知道“对面是谁”
    const upBlock = userPersonaBlock(s);
    if (upBlock) parts.push(upBlock);
    // 【绑定世界书】前置注入：核心硬设定放在角色人设之后、风格规则之前；
    // 末尾还会再放一条最高优先级提醒（双重强调）。
    const wbInject = buildWorldbookBlock(s, userText, contact);
    if (wbInject.block) parts.push(wbInject.block);
    if (contact) {
      // 话多 / 话少：与“···”菜单里的选项一致（简练模式也带情绪例外，不会被字数逼成复读机）
      // 档位控制气泡条数，紧接一条气泡格式规则说明 @@BUBBLE@@ 的用法（双语/翻译对应关系一并锁住）
      parts.push(talkRuleOf(contact));
      parts.push(BUBBLE_FORMAT_RULE);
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
      // TA 搭配表情包：玩家表情包库非空时注入名字清单，允许在回复里带 [表情包：名字] 暗号，由 chat.js 发出对应表情包
      const stkNames = stickerNamesFor(s);
      if (stkNames.length) {
        parts.push("【表情包】你的聊天界面配有表情包（贴纸），库里有这些（用｜分隔，只能从这里原样选名字）：\n" +
          stkNames.join("｜") + "\n" +
          "当你想俏皮地表达情绪、接梗、撒娇、调侃或安慰时，可以在回复中单独一行写暗号：[表情包：名字]，名字必须从上面清单里原样复制，一个字都不能改。" +
          "系统会把对应表情包以你的名义发到聊天里，文字里可以配一句“给你看个图”这种自然的话。\n" +
          "选图规则（很重要）：名字就是这张图的情绪，按当下语境选最贴的一张，而不是固定用某一张。" +
          "对方发来的表情包会写成“（我发了一个表情包：名字（图上写着：…））”告诉你图里是什么情绪，接梗时选能接得住的那张。\n" +
          "聊天记录里“（你刚才给对方发了一个表情包：名字）”是你自己已经发过的，绝对禁止再选同一张，也不要在连续几轮里连着发图。" +
          "同一条回复最多一个；情绪平淡的日常问答不要硬塞；名字不在清单里就不要写；除这一行暗号外，不要提“暗号/系统/表情包库”。");
      }
      // TA 主动发钱：允许在回复里带 [红包:金额|祝福语] / [转账:金额|说明] 暗号，由 chat.js 发出可领取的红包/转账
      parts.push("【发红包与转账】你可以主动给对方发钱。想发时在回复里单独加一行暗号：[红包:金额|祝福语] 或 [转账:金额|说明]，"
        + "金额只写数字（如 5.20），祝福语不超过 20 字。系统会把它做成可领取的红包/转账发到聊天里，对方点一下就收下了。\n"
        + "什么时机发：对方心情不好想哄、撒娇要奖励、过节生日、取得小进步、说累了受委屈，或你想主动疼人时。"
        + "金额贴合你们的关系与你自己的人设，小额心意（几元到几十元）比大额更真实。\n"
        + "频率：一天发多少个红包没有限制，只要每一笔都有真实理由（想哄人、值得庆祝、对方撒娇要奖励、你想主动疼人），" +
        "不要因为“今天已经发过”就收着不发；但也别毫无理由地刷钱，对方没提钱、也没值得发的事就不要硬发。"
        + "聊天记录里“（你刚才给对方发了一个红包…还没人领取）”只说明那笔钱还没被收下，不是让你别再发。"
        + "同一条回复最多一个暗号；除这一行暗号外，不要提“暗号/系统/接口”。");
      // 双语模式：一次调用就带回“外文 + 中文”，由 splitBilingual 拆开上屏
      if (contact.bilingual) parts.push(speakRuleOf(contact));
      // 资金事件紧跟气泡格式与双语格式之后，保证标记只出现一次且不会挤掉译文
      if (moneyBlock) parts.push(moneyBlock);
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
    // 绑定卡全文注入（取消单卡 1200 字硬截断）；未绑定时仍只取最近三本防失控
    const learned = learnedBooks(s);
    let cards = learned.cards;
    const boundCards = !!(contact && Array.isArray(contact.cardIds) && contact.cardIds.length);
    if (boundCards) {
      cards = (s.personaCards || []).filter(c => c && c.content && contact.cardIds.indexOf(c.id) >= 0);
    }
    if (cards.length) {
      const txt = (boundCards ? cards : cards.slice(-3)).map(c =>
        "《" + c.title + "》" + ((c.keywords || []).length ? "（关键词：" + c.keywords.slice(0, 8).join("、") + "）" : "") + "\n"
        + smartClip(c.content, boundCards ? 20000 : 1200, userText)
      ).join("\n\n");
      parts.push("【人设卡（你的身份与性格来源，必须贴合，不得矛盾）】\n" + txt);
    }

    // 用户人设已在函数开头以 <user_persona> 前置注入；只有拼不出块时退回旧的精简画像，避免重复占预算
    if (!upBlock) {
      const up = userPersona(s);
      if (up) parts.push("【关于用户本人，请始终记在心里，自然地体现在回复里，不要照宣】\n" + up);
    }

    // 长期记忆：按相关度带少量，总量封顶 800 字，避免稀释人设与世界书
    if (s.memories.length) {
      const mem = s.memories.slice(-Math.min(s.memoryCfg.maxMemories, 15)).map(m => "- " + m.text).join("\n").slice(0, 800);
      parts.push("【关于用户的长期记忆，请始终记得】\n" + mem);
    }
    // 旧聊天摘要（只有主聊天使用全局摘要）
    if (s.chatSummary && !contact) parts.push("【更早聊天的摘要】\n" + s.chatSummary);
    // 世界书中段补充：只在开头块拼不出来时兜底（例如 contact 传入异常），
    // 开头已注入时绝不重复拼同一批内容，避免重复设定稀释注意力。
    const wb = activeWorldbook(s, userText, contact && contact.worldbookIds);
    if (wb.length && !wbInject.block) {
      const boundSet = (contact && Array.isArray(contact.worldbookIds)) ? contact.worldbookIds : [];
      const charName2 = (contact && contact.name) || (s.persona && s.persona.name) || "TA";
      const userName2 = (s.persona && s.persona.callUser) || "你";
      const scored = wb.map(w => ({ w, score: relevanceScore(w, String(userText || "").toLowerCase()) }))
        .sort((a, b) => b.score - a.score);
      const partsWb = [];
      let wbBudget = 6000;
      for (const item of scored) {
        if (wbBudget <= 200) break;
        const isBound = boundSet.indexOf(item.w.id) >= 0;
        const isCore = isBound || item.score > 0 || item.w.always;
        // 绑定书全文兜底（取消摘要替代），其余按相关性智能截断
        const cap = isBound ? 8000 : (isCore ? 1800 : 900);
        const body = applyMacros(smartClip(item.w.content, Math.min(cap, wbBudget), userText), charName2, userName2);
        partsWb.push("· " + item.w.title + "：" + body);
        wbBudget -= body.length + 8;
      }
      if (partsWb.length) {
        parts.push("【世界观设定（你所在的世界，必须严格遵守，不得自相矛盾）】\n" +
          "以下是你真实生活的世界与客观事实，不是参考资料。说话时自然地活在里面，用 TA 的口吻与关系称呼，不要背条目、不要说“根据设定”。\n" +
          partsWb.join("\n"));
      }
    }
    // 已学完的设定书：按与当前话题的相关性选最贴合的几本。
    // 《我有文青病》限权：只能在用户主动深聊文学/情感且不违背人设时轻度生效，
    // 禁止它覆盖角色身份、年龄感、称呼、性格、口癖和关系。
    if (learned.books.length) {
      const qt = String(userText || "").toLowerCase();
      const LIT_RE = /(文学|诗歌|诗|小说|散文|情感|感情|爱情|文笔|文艺|书|阅读|电影|音乐|歌词|浪漫|浪漫主义|表达|文案)/;
      const ranked = learned.books
        .map(b => {
          let score = relevanceScore(b, qt);
          const isWenQing = String(b.title || "").indexOf("文青病") >= 0;
          // 文青病书：用户没主动深聊文学/情感时直接排除，不靠常驻分数混进来
          if (isWenQing && !LIT_RE.test(qt)) score = -1;
          return { b, score, isWenQing };
        })
        .filter(x => x.score >= 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 2)
        .filter(x => x.score > 0 || learned.books.length <= 2);
      if (ranked.length) {
        const txt = ranked.map(x => {
          const head = "《" + x.b.title + "》" + ((x.b.keywords || []).length ? "（关键词：" + x.b.keywords.slice(0, 8).join("、") + "）" : "") + "\n";
          if (x.isWenQing) {
            return head + "（参考风格，仅限用户主动深聊文学/情感时轻度借用笔调；绝对禁止用它覆盖角色的身份、年龄感、称呼、性格、口癖和关系）\n"
              + (x.b.essence ? smartClip(x.b.essence, 1200, userText) : smartClip(x.b.content, 1600, userText));
          }
          return head + (x.b.essence ? smartClip(x.b.essence, 1600, userText) : smartClip(x.b.content, 2200, userText));
        }).join("\n\n");
        parts.push("【他已经学完的设定书，与聊天相关时请引用】\n" + txt);
      }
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
    // 聊天字体联动：用户换了聊天字体时，告诉 Ta 一声（只影响语气，不改任何设置）
    if (window.ChatFont && window.ChatFont.promptHint) {
      try {
        const hint = window.ChatFont.promptHint();
        if (hint) parts.push(hint);
      } catch (e) { /* 字体模块异常不影响正常聊天 */ }
    }
    // 情绪环境光：让 Ta 在回复末尾带一个隐藏情绪标签，前端识别后剔掉不上屏
    parts.push(
      "【情绪标签（可选）】如果你想让聊天界面的环境光跟着你的心情呼吸，" +
      "在回复正文最后另加一个隐藏标记，格式只能是：[mood:happy]、[mood:love]、[mood:flirty]、" +
      "[mood:sad]、[mood:angry]、[mood:excited] 中的一个（普通对话就不加）。\n" +
      "规则：整条回复最多一个，必须放在最末尾，前面不要加引号、括号或任何解释；" +
      "它不是给用户看的内容，不要在自己说的话里提到这个标记，也不要连续几条都带。");
    // 秘密基地联动：刚在机密档案室写下新档案时，提醒 Ta 隐晦地暗示“我已经知道了”
    // 只带标题不带全文，且取走即清空，一份机密只暗示一次
    if (window.SecretBase && window.SecretBase.consumeTips) {
      try {
        const hint = window.SecretBase.consumeTips();
        if (hint) parts.push(hint);
      } catch (e) { /* 队列读取异常不影响正常聊天 */ }
    }
    // 【世界书贴合红线】【口吻红线】与【绝对底线规则】永远放在最后几条：最后一条指令最容易被服从，
    // 优先级高于上面所有联动提示；世界书末尾双重强调也在这里。
    // 世界书、人设卡与联动提示都可能把这条要求挤掉，所以放在最末尾几条；
    // 世界书末尾双重强调也在这之后，保证分隔符要求不会被设定内容覆盖。
    parts.push(VOICE_RULE);
    if (wbInject.block) {
      parts.push(WB_STICKINESS_RULE + "\n\n【最高优先级世界书约束】以上世界书设定是你唯一的事实来源，回复必须严格遵守，不得跳出世界或套用通用助手语气。");
    }
    // 气泡分隔符最后再强调一次：多条回复必须用 @@BUBBLE@@ 分隔，且分隔符绝不漏给用户。
    parts.push(BUBBLE_REMIND_TAIL);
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
  function buildMessages(s, userText, contact, chatMessages, opts) {
    const o = opts || {};
    o.messages = Array.isArray(chatMessages) ? chatMessages : o.messages;
    let sys = buildSystem(s, userText, contact, o);
    // 兜底：任何路径拼出的 System Prompt 都必须带 User 人设（幂等，已带则不动）
    sys = withUserPersona(sys, s);
    if (typeof wishPromptToAdd === "function") {
      sys += wishPromptToAdd();
    }
    const n = Math.max(1, s.memoryCfg.contextCount | 0);
    // 上下文上限：聊天历史只带最近 12 条（需求 10～15 条）；
    // 超出预算时先裁历史与记忆，人设卡与世界书不动。
    const MAX_CTX = 12;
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
    // 表情包必须带上图上的文字，否则模型只看到一个名字，根本不知道图里画的是什么情绪，只能照拄上一张
    if (m.kind === "sticker") {
      const nm = String(m.name || "表情").trim();
      const cap = String(m.caption || "").trim();
      const desc = cap && cap !== nm ? nm + "（图上写着：“" + cap + "”）" : nm;
      // TA 自己发的那张必须标清楚，否则会被当成用户发的，还会反复选同一张
      return m.role === "ta" ? "（你刚才给对方发了一个表情包：" + desc + "）" : "（我发了一个表情包：" + desc + "）";
    }
    if (m.kind === "image") return "（我给你发了一张图片）";
    if (m.kind === "location") return "（我给你发了一个位置：" + (m.place || "") + (m.addr ? "，" + m.addr : "") + "）";
    // 红包 / 转账：分清是谁发的、有没有被领取，否则模型会反复发钱或不知道钱已到账
    function moneyState(m) {
      if (m.status === "received") return "，已被" + (m.claimedBy === "ta" ? "你" : "对方") + "领取";
      if (m.status === "returned") return "，已退回";
      return "，还没人领取";
    }
    if (m.kind === "packet") {
      const body = "一个红包：" + moneyAmt(m) + " 元" + (m.bless ? "，写了“" + m.bless + "”" : "");
      return (m.role === "ta" ? "（你刚才给对方发了" + body + moneyState(m) + "）" : "（我给你发了" + body + moneyState(m) + "）");
    }
    if (m.kind === "gift") return "（我送你一份礼物：" + (m.gift || "礼物") + "，价值 " + moneyAmt(m) + " 元" + (m.bless ? "，说了“" + m.bless + "”" : "") + "）";
    if (m.kind === "transfer") {
      const body = "转账 " + moneyAmt(m) + " 元" + (m.bless ? "，备注“" + m.bless + "”" : "");
      return (m.role === "ta" ? "（你刚才给对方" + body + moneyState(m) + "）" : "（我给你" + body + moneyState(m) + "）");
    }
    if (m.kind === "fav") return "（我分享了一条收藏给你：" + (m.text || "") + "）";
    if (m.kind === "call") return "（我发起了一个" + (m.video ? "视频" : "语音") + "通话" + (m.missed ? "，没接通" : "，聊了 " + (m.secs || 0) + " 秒") + "）";
    // 引用回复：把被引用的内容一并告诉模型
    if (m.quote && m.quote.text) return "（我引用了“" + m.quote.who + "：“" + m.quote.text + "”）" + (m.text || "");
    // 文字消息统一洗一道：括号旁白、泄漏的时间与设定块标签不能进入上下文
    // 多气泡消息优先用完整拼接文本，分隔符绝不发给模型
    if (m.role === "ta" && Array.isArray(m.bubbles) && m.bubbles.length) {
      return cleanForContext(joinBubbleParts(m.bubbles));
    }
    // 兵底：旧存档或异常结构下 text 里残留分隔符时，按段拼接后再洗，绝不把 @@BUBBLE@@ 嗂给模型
    if (m.role === "ta" && String(m.text || "").includes(BUBBLE_SEP)) {
      return cleanForContext(joinBubbleParts(splitBubbleParts(m.text) || [m.text]));
    }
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
  // 全局只保留一个在飞的 AbortController：新请求开始前先中止旧请求并清掉旧定时器，
  // 避免旧请求的超时信号误伤新请求（表现为“signal is aborted without reason”）。
  let _activeCtrl = null;
  let _activeTimer = 0;
  function cancelActiveRequest() {
    if (_activeTimer) { clearTimeout(_activeTimer); _activeTimer = 0; }
    if (_activeCtrl) {
      try { _activeCtrl.abort(); } catch (_) {}
      _activeCtrl = null;
    }
  }
  async function callAPI(s, messages, opts) {
    const blocked = apiBlockReason(s);
    if (blocked) throw new Error(blocked + "，AI 功能需要设置接口后才能运行");
    const url = normalizeEndpoint(s.api.endpoint);
    if (!url) throw new Error("未填写接口地址");
    const headers = { "Content-Type": "application/json" };
    if (s.api.key) headers["Authorization"] = "Bearer " + s.api.key;
    const body = { model: s.api.model || "gpt-3.5-turbo", messages, temperature: Number(s.api.temperature) };
    // 先清理上一次请求的控制器与定时器，再开新请求
    cancelActiveRequest();
    const ctrl = new AbortController();
    _activeCtrl = ctrl;
    // 聊天主请求默认 180 秒：长回复 + 慢模型常常超过 30 秒，旧超时会把请求 abort 成
    // “signal is aborted without reason”；附加请求（翻译等）可传更短的 opts.timeout。
    const timeout = Math.max(30000, Number(opts && opts.timeout) || 180000);
    const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, timeout);
    _activeTimer = timer;
    let res;
    try {
      res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal });
    } catch (e) {
      clearTimeout(timer);
      if (_activeCtrl === ctrl) { _activeCtrl = null; _activeTimer = 0; }
      // 保留原始错误到控制台，方便定位跨域/证书/DNS/混合内容等真实原因
      console.error("[ai.callAPI] fetch 原始错误：", e && e.name, e && e.message, e);
      // 区分超时中止与真正的网络错误：AbortError 不是断网，提示重试而不是报网络异常
      if (e && (e.name === "AbortError" || /aborted/i.test(String(e.message || "")))) {
        throw new Error("响应超时（已等待 " + Math.round(timeout / 1000) + " 秒），请重试");
      }
      // TypeError / Failed to fetch：连接根本没建立（断网、跨域被拦、域名不可达、https 页面请求 http 接口）
      if (e instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(String((e && e.message) || ""))) {
        throw new Error("网络连接失败，请检查网络或接口地址（若网页是 https，接口也必须是 https，否则会被跨域/混合内容拦截）");
      }
      throw new Error("网络请求失败：" + ((e && e.message) || e));
    }
    clearTimeout(timer);
    if (_activeCtrl === ctrl) { _activeCtrl = null; _activeTimer = 0; }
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
    // 本轮待处理的红包/转账：在调用处局部声明后再传给 buildMessages，
    // 取不到就置 null，绝不能因为引用未声明的变量而打断整条回复。
    let moneyEvent = null;
    try {
      moneyEvent = pendingMoneyEvent(chatMessages || (contact && contact.messages) || s.messages);
    } catch (e) { moneyEvent = null; }
    const msgs = buildMessages(s, userText, contact, chatMessages, { moneyEvent });
    const text = await callAPI(s, msgs);
    // 只清洗外层空白：括号旁白与泄漏内容统一交给上屏前的 sanitizeReply，避免重复处理
    return { text: String(text || "").trim(), source: "api", petTouch, moneyEventId: moneyEvent ? String(moneyEvent.id || "") : "" };
  }

  // ---------- 重新回复：让 TA 就同一个问题再答一次 ----------
  // 与 generateReply 的区别：上下文只带到 userTextId 那条用户消息为止，
  // 它之后的旧回复（含被重答的那条）一律不进上下文，否则模型会接着旧话往下说。
  // 复用 buildMessages 的人设 / 世界书 / User 人设组装，不另开一条 AI 通道。
  async function regenerateReply(userText, opts) {
    opts = opts || {};
    const contact = opts.contact || null;
    const s = window.App.state;
    const blocked = apiBlockReason(s);
    if (blocked) throw new Error(blocked + "，AI 功能需要设置接口后才能运行");
    let source = Array.isArray(opts.messages) ? opts.messages : (contact && Array.isArray(contact.messages) ? contact.messages : s.messages);
    const at = String(opts.userTextId || "") ? source.map(m => m && m.id).lastIndexOf(opts.userTextId) : -1;
    if (at >= 0) source = source.slice(0, at + 1);
    let moneyEvent = null;
    try { moneyEvent = pendingMoneyEvent(source); } catch (e) { moneyEvent = null; }
    const msgs = buildMessages(s, userText, contact, source, { moneyEvent });
    const text = await callAPI(s, msgs);
    return { text: String(text || "").trim(), source: "api", moneyEventId: moneyEvent ? String(moneyEvent.id || "") : "" };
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

  // ---------- 全局挂载 ----------
  // 关键：先挂一个只依赖函数声明（已提升，必定存在）的最小骨架，再把其余能力逐个补上。
  // 原来一行式挂载中任何一个标识符缺失都会抛 ReferenceError，导致整个 window.AI 根本没挂上，
  // 下游 features.js / chat.js 读到 undefined 就报“listModels undefined / 接口脚本未加载”。
  // 逐个 try 后，最坏情况只是少一个能力，不会再出现整个接口对象丢失。
  window.AI = { listModels, generateReply, regenerateReply, apiBlockReason, apiReady };
  var _extra = {
    boundUserCardIds, setBoundUserCardIds, userPersonaBlock, attachUserPersona, generateNoteReply,
    testConnection, normalizeEndpoint, buildSystem, buildMessages, maybeCompress, activeWorldbook,
    buildWorldbookBlock,
    userPersona, translateText, splitBilingual, sanitizeReply, stripMarkerResidue, cleanForBubble,
    cleanForContext, splitBubbleParts, joinBubbleParts, splitBubblesBilingual, bubbleCountRange, digestBook, BI_MARK, BUBBLE_SEP,
    // 资金事件：提取并移除 @@MONEY 标记 / 找出待处理的红包转账
    moneyDecision, pendingMoneyEvent,
    // 中止在飞的聊天请求：chat.js 退出/切换页面时调用，避免旧请求写回已销毁界面
    cancelActiveRequest
  };
  Object.keys(_extra).forEach(function (k) {
    try { if (typeof _extra[k] !== "undefined") window.AI[k] = _extra[k]; } catch (_) {}
  });
})();
