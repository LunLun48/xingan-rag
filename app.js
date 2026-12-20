/* 介面與問答流程：擬詞 → 檢索 → 選案 → 作答 → 核對引文 */
(function () {
  'use strict';
  if (!window.XINGAN || !window.XA) { if (window.xaFail) window.xaFail(); return; }   // 語料檔沒載完整（斷線、被截斷）
  const $ = id => document.getElementById(id), { Index, norm, positions, PROVIDERS, PROMPT } = window.XA;
  const DATA = window.XINGAN, CASES = DATA.cases, META = DATA.meta;
  // 本機完整版另附 data/extra.js，補上電子文本缺漏的全文；公開網站沒有這個檔
  if (window.XINGAN_EXTRA) CASES.forEach(c => { const x = window.XINGAN_EXTRA[c.id]; if (c.x && x) { Object.assign(c, x); delete c.x; } });
  const at = id => CASES.findIndex(c => c.id === id);
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); }
    for (const c of kids.flat()) if (c != null) e.append(c); return e;
  };
  const CN = '〇一二三四五六七八九';
  const cnJuan = n => n < 11 ? (n === 10 ? '十' : CN[n]) : (n >= 20 ? CN[n / 10 | 0] : '') + '十' + (n % 10 ? CN[n % 10] : '');
  const cnDigits = n => String(n).replace(/\d/g, d => CN[d]);
  const pages = c => (c.p[0] === c.p[1] ? c.p[0] : c.p[0] + '–' + c.p[1]) + (c.pu ? '（約）' : '');
  const source = c => (c.d ? `與 ${c.d} 同案` : c.x ? (c.x === 2 ? '有目無文' : '缺全文') : (c.e || '出處未載') + (c.yi ? `（約 ${c.y}）` : ''));
  const cite = c => `《刑案匯覽》卷${cnJuan(c.j)}〈${c.m}〉「${c.t}」` + (c.x ? '' : `，${c.e || '出處未載'}`) + (c.f ? `，《刑案匯覽全編》頁 ${c.f}` : '') + (c.x || c.q ? '' : `（底本頁 ${pages(c)}）`);
  let ix, toastT, pending;
  /** 索引還在編製時按了提問或檢索：先記下，編好後自動執行 */
  const later = fn => { pending = fn; toast('索引編製中，完成後會自動執行'); };
  const toast = m => { $('toast').textContent = m; $('toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), 2600); };
  async function copy(t, m) { try { await navigator.clipboard.writeText(t); } catch (e) { const a = el('textarea'); a.value = t; document.body.append(a); a.select(); document.execCommand('copy'); a.remove(); } toast(m); }

  /* ── 設定 ── */
  const store = { get(k, s = localStorage) { try { return JSON.parse(s.getItem(k)); } catch (e) { return null; } }, set(k, v, s = localStorage) { try { v == null ? s.removeItem(k) : s.setItem(k, JSON.stringify(v)); } catch (e) { /* 無痕模式 */ } } };
  const cfg = Object.assign({ provider: 'gemini', base: '', main: '', fast: '', n: 12, deep: true, remember: true, vertical: true }, store.get('xa.cfg') || {});
  cfg.key = store.get('xa.key') || store.get('xa.key', sessionStorage) || '';
  if (cfg.v !== 2) { cfg.v = 2; cfg.remember = true; if (!cfg.key) Object.assign(cfg, { provider: 'gemini', main: '', fast: '', base: '' }); }   // 舊版設定改為預設 Gemini 並記住金鑰
  if (!cfg.main) { cfg.main = PROVIDERS[cfg.provider].main; cfg.fast = PROVIDERS[cfg.provider].fast; }
  function saveCfg() { const { key, ...rest } = cfg; store.set('xa.cfg', rest); store.set('xa.key', cfg.remember && key ? key : null); store.set('xa.key', !cfg.remember && key ? key : null, sessionStorage); }
  const ready = () => cfg.key || (cfg.provider === 'openai' && cfg.main);
  /** 沒選模型，或原本的模型已停用，就自動挑該供應商目前最新的 */
  async function pickModel() {
    const { pick } = await window.XA.models(cfg); if (!pick.main) throw new Error('請到「設定」選擇作答模型');
    cfg.main = pick.main; cfg.fast = pick.fast || pick.main; saveCfg();
  }
  async function withModel(run) {
    if (!cfg.main) await pickModel();
    try { return await run(); } catch (e) { if (e.status !== 404 || cfg.provider === 'openai') throw e; await pickModel(); return run(); }
  }
  for (const [k, p] of Object.entries(PROVIDERS)) $('sP').append(el('option', { value: k }, p.name));
  function showProvider(reset) {
    const p = PROVIDERS[$('sP').value]; $('sBaseRow').hidden = !p.editableBase; if (reset) { $('sBase').value = p.base; $('sMain').value = p.main; $('sFast').value = p.fast; $('sK').value = ''; $('mlist').replaceChildren(); }
    $('sKeyUrl').replaceChildren(...(p.keyUrl ? ['還沒有金鑰：', el('a', { href: p.keyUrl, target: '_blank', rel: 'noopener' }, '到供應商網站申請')] : ['使用本機 Ollama 時，網址填 http://localhost:11434/v1，金鑰留空。'])); $('sMsg').textContent = '';
  }
  function openSettings(note) {
    $('sP').value = cfg.provider; showProvider(false); $('sBase').value = cfg.base || PROVIDERS[cfg.provider].base; $('sK').value = cfg.key; $('sR').checked = cfg.remember;
    $('sMain').value = cfg.main; $('sFast').value = cfg.fast; $('sN').value = cfg.n; $('sD').checked = cfg.deep; $('sMsg').textContent = note || ''; $('dlg').showModal();
  }
  $('btnSet').onclick = () => openSettings(); $('sP').onchange = () => showProvider(true);
  $('sLoad').onclick = async () => {
    $('sMsg').textContent = '連線中…';
    try {
      const { ids, pick } = await window.XA.models({ provider: $('sP').value, base: $('sBase').value.trim(), key: $('sK').value.trim() });
      $('mlist').replaceChildren(...ids.map(i => el('option', { value: i })));
      if (!ids.includes($('sMain').value)) $('sMain').value = pick.main || ''; if (!ids.includes($('sFast').value)) $('sFast').value = pick.fast || pick.main || '';
      $('sMsg').textContent = `金鑰可用，共 ${ids.length} 個模型` + ($('sMain').value ? '' : '，請自行選一個作答模型');
    } catch (e) { $('sMsg').textContent = e.message; }
  };
  $('setForm').addEventListener('submit', e => {
    if (!e.submitter || e.submitter.value !== 'ok') return;
    Object.assign(cfg, { provider: $('sP').value, base: $('sBase').value.trim(), key: $('sK').value.trim(), remember: $('sR').checked, main: $('sMain').value.trim(), v: 2, n: Math.min(30, Math.max(3, +$('sN').value || 12)), deep: $('sD').checked });
    cfg.fast = $('sFast').value.trim() || cfg.main; saveCfg(); toast('設定已儲存'); if (thread.querySelector('.welcome')) welcome();
  });

  /* ── 右欄：律目、清單、原案 ── */
  let list = null, words = [], quotes = [];
  const narrow = () => matchMedia('(max-width: 900px)').matches;
  const shelf = (title, back, ...body) => { $('shelfTitle').textContent = title; $('back').hidden = !back; $('back').onclick = back || null; if (back) $('back').textContent = back.label || '回清單'; $('shelfBody').replaceChildren(...body); $('shelfBody').scrollTop = 0; };
  const openShelf = () => $('shelf').classList.add('open'); $('closeShelf').onclick = () => $('shelf').classList.remove('open');
  const LUMU = []; { const at = new Map(); CASES.forEach((c, i) => { if (!at.has(c.m)) { at.set(c.m, LUMU.length); LUMU.push({ m: c.m, idx: [] }); } LUMU[at.get(c.m)].idx.push(i); }); }
  function showLumu() {
    list = null;
    shelf('依律目瀏覽', null, el('ul', { class: 'lumu' }, LUMU.map(g => el('li', {}, el('button', { type: 'button', onclick: () => showList(g.m, g.idx, showLumu) }, g.m, el('span', {}, String(g.idx.length)))))));
  }
  function showList(title, idx, back) {
    list = { title, idx, back };
    const items = idx.map(i => { const c = CASES[i]; return el('li', {}, el('button', { type: 'button', onclick: () => showCase(i) }, el('b', {}, c.t || '（無題）'), el('span', { class: 'src' }, `${c.id}　${c.m}　${source(c)}`), c.x ? null : el('span', { class: 'snip' }, ix ? ix.snippet(i, words) : c.s.slice(0, 64)))); });
    shelf(`${title}（${idx.length}）`, back ? Object.assign(() => back(), { label: '回律目' }) : Object.assign(showLumu, { label: '依律目瀏覽' }), items.length ? el('ol', { class: 'hits' }, items) : el('p', { class: 'none' }, '沒有符合的案件。換個清代用語，或放寬「限定範圍」。'));
  }
  /** 原文加標：hl＝檢索詞，qt＝回答中引用的句子 */
  function marked(text) {
    const cls = new Uint8Array(text.length);
    for (const [a, b] of positions(text, words)) for (let k = a; k < b; k++) cls[k] = 1;
    const at = [], flat = []; for (let k = 0; k < text.length; k++) { const n = norm(text[k]); if (n) { at.push(k); flat.push(n); } }
    const f = flat.join(''); for (const q of quotes) for (let p = f.indexOf(q); p >= 0; p = f.indexOf(q, p + q.length)) for (let k = at[p]; k <= at[p + q.length - 1]; k++) cls[k] = 2;
    const out = []; for (let a = 0; a < text.length;) { let b = a; while (b < text.length && cls[b] === cls[a]) b++; const s = text.slice(a, b); out.push(cls[a] ? el('mark', { class: cls[a] === 2 ? 'qt' : 'hl' }, s) : s); a = b; }
    return out;
  }
  function showCase(i) {
    const c = CASES[i], leaf = el('div', { class: 'leaf' + (cfg.vertical ? ' v' : ''), tabindex: '0', 'aria-label': '原案全文' });
    leaf.append(el('article', {}, el('h3', {}, c.t || '（無題）'), c.a ? el('p', { class: 'note' }, '並題：' + c.a.join('；')) : null, ...(c.x ? [el('p', { class: 'note' }, c.d ? `此題與「${CASES[at(c.d)].t}」同為一案。` : c.x === 2 ? '目錄有此題，《刑案匯覽全編》正文未見。' : `電子文本缺此案全文${c.f ? `，見《刑案匯覽全編》第 ${c.f} 頁` : ''}。`)] : [...c.s.split('\n').filter(Boolean).map(p => el('p', {}, marked(p))), el('p', { class: 'end' }, source(c))]), c.n ? el('p', { class: 'note' }, '編者附註：' + c.n) : null, c.mp ? el('p', { class: 'note' }, '眉批：' + c.mp) : null, c.q ? el('p', { class: 'note' }, '以上據《刑案匯覽全編》掃描辨識，尚未校對。') : null));
    const turn = el('button', { type: 'button', class: 'plain' }, cfg.vertical ? '改橫排' : '改直排'); turn.onclick = () => { cfg.vertical = !cfg.vertical; saveCfg(); showCase(i); };
    const L = list, go = d => { const n = i + d; if (CASES[n]) showCase(n); };
    shelf(c.id, Object.assign(() => (L ? showList(L.title, L.idx, L.back) : showLumu()), { label: L ? '回清單' : '依律目瀏覽' }),
      el('div', { class: 'sheet' },
        el('div', { class: 'frame' }, el('div', { class: 'spine', 'aria-hidden': 'true' }, el('span', { class: 'bk' }, '刑案匯覽'), el('i'), el('span', {}, '卷' + cnJuan(c.j)), el('span', { class: 'mu' }, c.m), el('span', { class: 'pg' }, cnDigits(c.f || c.p[0] || ''))), leaf),
        el('p', { class: 'cite' }, cite(c)),
        el('div', { class: 'row' }, el('button', { type: 'button', class: 'second', onclick: () => copy(cite(c), '已複製出處') }, '複製出處'), c.d ? el('button', { type: 'button', class: 'second', onclick: () => showCase(at(c.d)) }, '看同案全文') : c.x ? null : el('button', { type: 'button', class: 'second', onclick: () => copy(c.s + '\n' + cite(c), '已複製全文與出處') }, '複製全文'), turn, el('span', { class: 'grow' }), el('span', { class: 'nb step' }, el('button', { type: 'button', class: 'plain', disabled: i === 0, onclick: () => go(-1) }, '前一案'), el('button', { type: 'button', class: 'plain', disabled: i === CASES.length - 1, onclick: () => go(1) }, '後一案')))));
    openShelf();
    const m = leaf.querySelector('mark.qt'); if (m) m.scrollIntoView({ block: 'nearest', inline: 'center' });   // 長案直接翻到被引用的句子
  }

  /* ── 回答的排版（先跳脫再套格式，模型輸出不會變成 HTML） ── */
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/「([^「」]*)」/g, '<q>$1</q>')
    .replace(/[\[［【]((?:\d{2}-\d{3})(?:\s*[,，、;；]\s*\d{2}-\d{3})*)[\]］】]([。，；、：）]?)/g, (_, ids, dot) => { const b = ids.match(/\d{2}-\d{3}/g).map(id => `<button type="button" class="ref" data-id="${id}">${id}</button>`); return b.slice(0, -1).join('') + `<span class="nb">${b[b.length - 1]}${dot}</span>`; });
  function render(md) {
    const L = md.split('\n'), out = []; let i = 0;
    const row = l => l.trim().replace(/^\||\|$/g, '').split('|').map(x => inline(x.trim()));
    while (i < L.length) {
      const l = L[i];
      if (!l.trim()) { i++; continue; }
      const h = l.match(/^(#{1,5})\s+(.*)/); if (h) { out.push(`<h4>${inline(h[2])}</h4>`); i++; continue; }
      if (/^\s*([-*_])\1{2,}\s*$/.test(l)) { i++; continue; }
      if (/^\s*\|/.test(l) && /^\s*\|?[\s:|-]+$/.test(L[i + 1] || '')) { const hd = row(l); i += 2; const b = []; while (i < L.length && /^\s*\|/.test(L[i])) b.push(row(L[i++])); out.push(`<div class="tbl"><table><thead><tr>${hd.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${b.map(r => `<tr>${r.map(x => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); continue; }
      const li = /^\s*(?:[-*•]|\d+[.、)])\s+/; if (li.test(l)) { const ol = /^\s*\d/.test(l), b = []; while (i < L.length && li.test(L[i])) b.push(inline(L[i++].replace(li, ''))); out.push(`<${ol ? 'ol' : 'ul'}>${b.map(x => `<li>${x}</li>`).join('')}</${ol ? 'ol' : 'ul'}>`); continue; }
      if (/^\s*>/.test(l)) { const b = []; while (i < L.length && /^\s*>/.test(L[i])) b.push(inline(L[i++].replace(/^\s*>\s?/, ''))); out.push(`<blockquote>${b.join('<br>')}</blockquote>`); continue; }
      const b = [l]; i++; while (i < L.length && L[i].trim() && !/^(#{1,5}\s|\s*[|>]|\s*(?:[-*•]|\d+[.、)])\s)/.test(L[i])) b.push(L[i++]); out.push(`<p>${b.map(inline).join('<br>')}</p>`);
    }
    return out.join('');
  }

  /* ── 核對：引用編號是否在所附案件內、「」內文字是否真見於原案 ── */
  function verify(box, ctx) {
    const inCtx = new Set(ctx), texts = ctx.map(id => norm(CASES[ix.byId.get(id)].s + CASES[ix.byId.get(id)].t + CASES[ix.byId.get(id)].e)), cited = new Set(), good = []; let badRef = 0, n = 0, badQ = 0;
    box.querySelectorAll('.ref').forEach(b => { const id = b.dataset.id; if (inCtx.has(id)) cited.add(id); else { b.classList.add('bad'); b.title = '這個編號不在本次所附案件內'; badRef++; } const i = ix.byId.get(id); if (i != null && !b.title) b.title = `${CASES[i].t}（${source(CASES[i])}）`; });
    box.querySelectorAll('q').forEach(q => {
      const parts = q.textContent.split(/…+|\.{3,}|⋯+/).map(norm).filter(x => x.length >= 6); if (!parts.length) return; n++;
      if (parts.every(p => texts.some(t => t.includes(p)))) good.push(...parts); else { q.classList.add('bad'); q.title = '所附原案查無此句，請勿直接引用'; badQ++; }
    });
    return { cited: [...cited], badRef, n, badQ, good };
  }

  /* ── 問答 ── */
  let turns = [], busy = null;
  const thread = $('thread');
  const EX = ['本夫當場捉姦只殺死妻子、姦夫逃脫，刑部怎麼議？', '精神病患殺人如何處置？嘉慶、道光年間有無變化？', '旗人犯什麼罪會被銷除旗檔？妻子兒女是否受牽連？', '刑部以哪些理由駁回督撫的原擬？以威逼人致死為例。'];
  function welcome() {
    const link = (text, fn) => el('button', { type: 'button', class: 'link', onclick: fn }, text);
    thread.replaceChildren(el('div', { class: 'welcome' },
      el('p', { class: 'lead' }, '《刑案匯覽》六十卷，清人祝慶祺編次、鮑書芸參定，道光十四年（1834）成書。全書輯錄乾隆至道光年間經刑部處理的案件，依《大清律例》門類編排，可見清代法律在個案中如何適用。'),
      el('h2', {}, '如何使用'),
      el('dl', {},
        el('dt', {}, '提問'), el('dd', {}, '用現代中文問，回答會附案件編號，點編號即可對讀原文。', ready() ? null : ['需先', link('設定 API 金鑰', () => openSettings()), '。']),
        el('dt', {}, '只檢索'), el('dd', {}, '輸入清代用語，如「因瘋殺人 鎖錮」，直接列出案件。'),
        el('dt', {}, '瀏覽'), el('dd', {}, link('依律目瀏覽', () => { showLumu(); openShelf(); }), `全書，共 ${META.cases.toLocaleString()} 則。`)),
      el('h2', {}, '試著問'),
      el('ul', {}, EX.map(x => el('li', {}, el('button', { type: 'button', onclick: () => { $('q').value = x; $('q').focus(); } }, x))))));
  }
  const filterNow = () => ({ m: $('fM').value, k: $('fK').value, y1: +$('fY1').value || 0, y2: +$('fY2').value || 0 });
  const parse = t => { const a = t.indexOf('{'), b = t.lastIndexOf('}'); try { return a >= 0 ? JSON.parse(t.slice(a, b + 1)) : {}; } catch (e) { return {}; } };
  const strs = x => (Array.isArray(x) ? x.filter(s => typeof s === 'string' && s.trim()) : []);
  const setWords = qs => { words = [...new Set(qs.flatMap(q => Index.terms(q)).filter(t => t.length > 1))].sort((a, b) => b.length - a.length); };

  function find(q) {
    setWords([q]); quotes = []; const hits = ix.search(q, { limit: 80, filter: filterNow() });
    showList(`檢索「${q.length > 14 ? q.slice(0, 14) + '…' : q}」`, hits.map(h => h.i)); openShelf(); return hits;
  }
  const history = () => turns.filter(t => t.a && !t.err).slice(-5).flatMap(t => [{ role: 'user', content: t.q }, { role: 'assistant', content: t.a }]);
  const caseXml = (c, body) => `<案 編號="${c.id}" 律目="${c.m}" 案題="${c.t}"${c.a ? ` 並題="${c.a.join('；')}"` : ''} 出處="${c.e || '未載'}${c.yi ? `（年份推定約 ${c.y}）` : c.y ? `（${c.y}）` : ''}"${c.n ? ` 編者附註="${c.n}"` : ''}${c.mp ? ` 眉批="${c.mp}"` : ''}>\n${body}\n</案>`;

  async function ask(q) {
    const ctl = new AbortController(); busy = ctl; $('btnAsk').textContent = '停止'; $('btnFind').disabled = true;
    if (thread.querySelector('.welcome')) thread.replaceChildren();
    const t = { q, a: '', ctx: [], queries: [] }, out = el('div', { class: 'answer' }), st = el('p', { class: 'status', role: 'status' }), foot = el('div', { class: 'foot' });
    const node = el('section', { class: 'turn' }, el('h3', { class: 'ask-h' }, q), st, out, foot); thread.append(node); node.scrollIntoView({ block: 'start' });
    const hist = history(), f = { ...filterNow(), full: true }; turns.push(t);
    try {
      st.textContent = '擬定檢索詞…';
      const plan = parse(await withModel(() => window.XA.complete(cfg, cfg.fast, PROMPT.PLAN(LUMU.map(g => g.m).join('、')), [...hist, { role: 'user', content: '問題：' + q }], { signal: ctl.signal, max: 6000 })));
      const queries = strs(plan.queries).slice(0, 6), mus = new Set(strs(plan.lumu)); t.queries = queries;
      if (!f.y1 && !f.y2 && Array.isArray(plan.years)) { f.y1 = +plan.years[0] || 0; f.y2 = +plan.years[1] || 0; }
      setWords(queries.length ? queries : [q]);
      const run = qs => qs.map(x => ({ hits: ix.search(x, { limit: 50, filter: f }) }));
      const pool = (lists) => { const r = ix.fuse([...lists, { hits: ix.search(q, { limit: 30, filter: f }), w: queries.length ? 0.4 : 1 }], 60); r.forEach(h => { if (mus.has(CASES[h.i].m)) h.score *= 1.25; }); return r.sort((a, b) => b.score - a.score).map(h => h.i); };
      let cand = pool(run(queries)); const fixed = strs(plan.ids).map(id => ix.byId.get(id)).filter(i => i != null && !CASES[i].x);
      let pick = cand.slice(0, cfg.n);
      if (cfg.deep && cand.length > cfg.n) {
        const pre = cand.slice(0, 40); st.textContent = `從 ${pre.length} 件候選中選案…`;
        const lines = pre.map(i => { const c = CASES[i]; return `${c.id}｜${c.m}｜${c.t}｜${source(c)}｜${ix.snippet(i, words, 90)}`; }).join('\n');
        const sel = parse(await window.XA.complete(cfg, cfg.fast, PROMPT.SELECT(cfg.n), [{ role: 'user', content: `問題：${q}\n${hist.length ? `（前一題：${hist[hist.length - 2].content}）\n` : ''}\n候選：\n${lines}` }], { signal: ctl.signal, max: 6000 }));
        const chosen = strs(sel.ids).map(id => ix.byId.get(id)).filter(i => i != null && pre.includes(i)), more = strs(sel.more).slice(0, 2);
        if (chosen.length) pick = chosen.slice(0, cfg.n);
        if (more.length) { t.queries = [...queries, ...more]; setWords(t.queries); const add = ix.fuse(run(more), 12).map(h => h.i).filter(i => !pick.includes(i)).slice(0, 3); pick = [...pick.slice(0, Math.max(cfg.n - add.length, 1)), ...add]; }
      }
      pick = [...new Set([...fixed, ...pick])].slice(0, Math.max(cfg.n, fixed.length)); t.ctx = pick.map(i => CASES[i].id);
      if (!pick.length) throw new Error('檢索不到相關案件。請換個說法，或放寬「限定範圍」。');
      quotes = []; showList('本題所讀案件', pick);
      st.textContent = `細讀 ${pick.length} 件，作答中…`;
      const ctxText = pick.map(i => caseXml(CASES[i], ix.excerpt(i, words))).join('\n\n');
      let raf = 0; const paint = () => { raf = 0; const end = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80; out.innerHTML = render(t.a); if (end) thread.scrollTop = thread.scrollHeight; };
      const r = await withModel(() => window.XA.stream(cfg, cfg.main, PROMPT.ANSWER, [...hist, { role: 'user', content: `所附案件（共 ${pick.length} 件）：\n\n${ctxText}\n\n問題：${q}` }], s => { t.a += s; if (!raf) raf = requestAnimationFrame(paint); }, { signal: ctl.signal }));
      if (raf) cancelAnimationFrame(raf); paint(); if (!t.a.trim()) throw new Error('模型沒有傳回內容，請再試一次或換一個模型。');
      finish(t, out, st, foot, r.truncated ? '回答因長度上限中斷。' : '');
    } catch (e) {
      if (e.name === 'AbortError') { if (t.a) finish(t, out, st, foot, '已停止，回答不完整。'); else { t.err = true; st.textContent = '已停止。'; } }
      else { t.err = true; st.classList.add('err'); st.textContent = e.message; if (/金鑰/.test(e.message)) foot.append(el('button', { type: 'button', class: 'second', onclick: () => openSettings() }, '開啟設定')); }
    } finally { busy = null; $('btnAsk').textContent = '提問'; $('btnFind').disabled = false; }
  }
  function finish(t, out, st, foot, warn) {
    const v = verify(out, t.ctx), W = words; t.v = v; quotes = v.good;
    out.querySelectorAll('.ref').forEach(b => b.onclick = () => { const i = ix.byId.get(b.dataset.id); if (i == null) return toast('語料中沒有這個編號'); words = W; quotes = v.good; list = { title: '本題所讀案件', idx: t.ctx.map(id => ix.byId.get(id)) }; showCase(i); });
    const bad = v.badQ + v.badRef, msg = [v.n ? `引文 ${v.n} 句，${v.badQ ? `${v.badQ} 句在原案中查無，已標紅` : '皆見於原案'}` : '未逐字引用原文', `引用案件 ${v.cited.length} 件` + (v.badRef ? `，另有 ${v.badRef} 處編號有誤` : '')];
    st.className = 'status' + (bad ? ' err' : ''); st.textContent = (warn ? warn + '　' : '') + msg.join('；') + '。';
    foot.append(t.queries.length ? el('p', { class: 'terms' }, '檢索詞：' + t.queries.join('／')) : '',
      el('div', { class: 'row' }, el('button', { type: 'button', class: 'plain', onclick: () => { words = W; quotes = v.good; showList('本題所讀案件', t.ctx.map(id => ix.byId.get(id))); openShelf(); } }, `所讀案件 ${t.ctx.length} 件`), el('button', { type: 'button', class: 'plain', onclick: () => copy(plain(t), '已複製回答與出處') }, '複製回答與出處')));
  }
  const plain = t => t.a.trim() + '\n\n引用案件\n' + ((t.v && t.v.cited.length ? t.v.cited : t.ctx).map(id => `[${id}] ${cite(CASES[ix.byId.get(id)])}`).join('\n'));

  /* ── 事件 ── */
  $('ask').addEventListener('submit', e => {
    e.preventDefault(); if (busy) return busy.abort(); const q = $('q').value.trim(); if (!q) return;
    if (!ix) return later(() => $('ask').requestSubmit());
    if (!ready()) { const h = find(q); toast(h.length ? '尚未設定金鑰，先列出檢得案件' : '尚未設定金鑰'); return; }
    $('q').value = ''; ask(q);
  });
  $('btnFind').onclick = () => { const q = $('q').value.trim(); if (q && !ix) return later(() => $('btnFind').click()); if (q) find(q); else $('q').focus(); };
  $('q').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!busy) $('ask').requestSubmit(); } });
  const flt = () => { const f = filterNow(), n = Object.values(f).filter(Boolean).length; $('btnFilter').textContent = n ? `限定範圍（${n}）` : '限定範圍'; };
  $('btnFilter').onclick = () => { const h = $('filters').hidden = !$('filters').hidden; $('btnFilter').setAttribute('aria-expanded', String(!h)); };
  ['fM', 'fK', 'fY1', 'fY2'].forEach(k => $(k).addEventListener('input', flt)); $('fClear').onclick = () => { ['fM', 'fK', 'fY1', 'fY2'].forEach(k => { $(k).value = ''; }); flt(); };
  $('btnNew').onclick = () => { if (busy) busy.abort(); turns = []; words = []; quotes = []; welcome(); showLumu(); $('q').focus(); };
  $('btnExport').onclick = () => {
    const ok = turns.filter(t => t.a); if (!ok.length) return toast('還沒有可匯出的回答');
    const md = `# 刑案匯覽問答\n\n匯出時間：${new Date().toLocaleString('zh-TW')}　作答模型：${cfg.main}\n\n` + ok.map(t => `## ${t.q}\n\n${plain(t)}\n`).join('\n---\n\n');
    const a = el('a', { href: URL.createObjectURL(new Blob([md], { type: 'text/markdown' })), download: `刑案匯覽問答_${new Date().toISOString().slice(0, 10)}.md` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  LUMU.forEach(g => $('fM').append(el('option', { value: g.m }, `${g.m}（${g.idx.length}）`)));
  [...new Set(CASES.map(c => c.k).filter(Boolean))].forEach(k => $('fK').append(el('option', { value: k }, k)));
  welcome(); showLumu();
  new Index(CASES).build(p => { $('stat').textContent = `編製索引 ${Math.round(p * 100)}%`; }).then(x => { ix = x; $('stat').textContent = `${META.juan} 卷　${META.cases.toLocaleString()} 案`; document.body.dataset.ready = '1'; if (pending) { const f = pending; pending = null; f(); } });
})();
