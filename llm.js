/* 模型呼叫：金鑰由使用者自備，瀏覽器直接連到所選供應商，不經任何中介伺服器。 */
(function (root) {
  'use strict';
  const newest = (ids, re) => ids.filter(x => re.test(x)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
  const PROVIDERS = {
    gemini: {
      name: 'Gemini（Google）', keyUrl: 'https://aistudio.google.com/apikey', base: 'https://generativelanguage.googleapis.com',
      main: '', fast: '',
      headers: k => ({ 'x-goog-api-key': k }),
      listUrl: b => b + '/v1beta/models?pageSize=200',
      listIds: j => j.models.filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace('models/', '')),
      pick: ids => ({ main: newest(ids, /^gemini-[\d.]+-flash$/), fast: newest(ids, /^gemini-[\d.]+-flash-lite$/) || newest(ids, /^gemini-[\d.]+-flash$/) }),
      request: (b, m, sys, msgs, max, stream) => [`${b}/v1beta/models/${m}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`,
        { systemInstruction: { parts: [{ text: sys }] }, contents: msgs.map(x => ({ role: x.role === 'assistant' ? 'model' : 'user', parts: [{ text: x.content }] })), generationConfig: { maxOutputTokens: max } }],
      full: j => (((j.candidates || [])[0] || {}).content || { parts: [] }).parts.filter(p => !p.thought).map(p => p.text || '').join(''),
      delta: j => PROVIDERS.gemini.full(j),
      stop: j => ((j.candidates || [])[0] || {}).finishReason === 'MAX_TOKENS'
    },
    anthropic: {
      name: 'Claude（Anthropic）', keyUrl: 'https://platform.claude.com/settings/keys', base: 'https://api.anthropic.com',
      main: 'claude-sonnet-5-5', fast: 'claude-haiku-5-5',
      headers: k => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }),
      listUrl: b => b + '/v1/models?limit=100', listIds: j => j.data.map(m => m.id),
      pick: ids => ({ main: newest(ids, /^claude-sonnet-\d/), fast: newest(ids, /^claude-haiku-\d/) }),
      request: (b, m, sys, msgs, max, stream) => [b + '/v1/messages', { model: m, system: sys, messages: msgs, max_tokens: max, stream }],
      full: j => (j.content || []).filter(c => c.type === 'text').map(c => c.text).join(''),
      delta: j => j.type === 'content_block_delta' && j.delta.type === 'text_delta' ? j.delta.text : '',
      stop: j => j.type === 'message_delta' && j.delta.stop_reason === 'max_tokens'
    },
    openai: {
      name: 'OpenAI 相容介面（OpenRouter、Ollama 等）', keyUrl: '', base: 'https://openrouter.ai/api/v1', editableBase: true,
      main: '', fast: '',
      headers: k => (k ? { authorization: 'Bearer ' + k } : {}),
      listUrl: b => b + '/models', listIds: j => j.data.map(m => m.id), pick: () => ({}),
      request: (b, m, sys, msgs, max, stream) => [b + '/chat/completions', { model: m, messages: [{ role: 'system', content: sys }, ...msgs], max_tokens: max, stream }],
      full: j => ((j.choices || [])[0] || { message: {} }).message.content || '',
      delta: j => (((j.choices || [])[0] || {}).delta || {}).content || '',
      stop: j => ((j.choices || [])[0] || {}).finish_reason === 'length'
    }
  };

  async function explain(res) {
    let msg = ''; try { const j = await res.json(); msg = (j.error && (j.error.message || j.error)) || JSON.stringify(j); } catch (e) { /* 無內文 */ }
    const hint = { 400: '請求內容不被接受', 401: '金鑰無效，請到「設定」重新貼上', 403: '這把金鑰沒有使用此模型的權限', 404: '找不到這個模型，請到「設定」重新載入模型清單', 429: '已達用量或頻率上限，稍候再試', 529: '供應商忙線中，稍候再試' }[res.status];
    const err = new Error(`${hint || '模型供應商回報錯誤'}（${res.status}）${msg ? '：' + String(msg).slice(0, 240) : ''}`); err.status = res.status; return err;
  }
  async function go(url, opt) {
    try { return await fetch(url, opt); }
    catch (e) { if (e.name === 'AbortError') throw e; throw new Error('連不上模型供應商。請檢查網路，或該供應商是否允許從瀏覽器直接連線。'); }
  }
  const baseOf = c => (PROVIDERS[c.provider].editableBase && c.base ? c.base : PROVIDERS[c.provider].base).replace(/\/+$/, '');

  async function models(cfg) {
    const p = PROVIDERS[cfg.provider], res = await go(p.listUrl(baseOf(cfg)), { headers: p.headers(cfg.key) });
    if (!res.ok) throw await explain(res);
    const ids = p.listIds(await res.json()); return { ids, pick: p.pick(ids) };
  }
  async function complete(cfg, model, system, messages, { max = 6000, signal } = {}) {
    const p = PROVIDERS[cfg.provider], [url, body] = p.request(baseOf(cfg), model, system, messages, max, false);
    const res = await go(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', ...p.headers(cfg.key) }, body: JSON.stringify(body) });
    if (!res.ok) throw await explain(res);
    return p.full(await res.json());
  }
  /** 逐字回傳；回傳值 { truncated } 表示是否因長度上限而中斷 */
  async function stream(cfg, model, system, messages, onText, { max = 16000, signal } = {}) {
    const p = PROVIDERS[cfg.provider], [url, body] = p.request(baseOf(cfg), model, system, messages, max, true);
    const res = await go(url, { method: 'POST', signal, headers: { 'content-type': 'application/json', ...p.headers(cfg.key) }, body: JSON.stringify(body) });
    if (!res.ok) throw await explain(res);
    const rd = res.body.getReader(), dec = new TextDecoder(); let buf = '', truncated = false;
    const line = l => {
      if (!l.startsWith('data:')) return; const d = l.slice(5).trim(); if (!d || d === '[DONE]') return;
      let j; try { j = JSON.parse(d); } catch (e) { return; }
      if (j.error || j.type === 'error') throw new Error('模型中途回報錯誤：' + ((j.error && j.error.message) || '原因不明'));
      const t = p.delta(j); if (t) onText(t); if (p.stop(j)) truncated = true;
    };
    for (;;) {
      const { done, value } = await rd.read();
      buf += done ? dec.decode() : dec.decode(value, { stream: true });
      const ls = buf.split(/\r?\n/); buf = ls.pop(); ls.forEach(line);
      if (done) { if (buf) line(buf); break; }
    }
    return { truncated };
  }
  root.XA = Object.assign(root.XA || {}, { PROVIDERS, models, complete, stream });
})(window);
