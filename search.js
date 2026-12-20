/* 檢索：異體字折疊＋二字詞 BM25＋整詞加權。全部在瀏覽器內執行，不需伺服器。 */
(function (root) {
  'use strict';
  // 每組前字折疊為後字。只影響比對，顯示的原文不變。
  // 底本經簡繁轉換，系／係、諮／咨、複／復／覆、裡／里等大量混用，不折疊會漏檢。
  const PAIRS = '係系繫系諮咨姦奸佔占於于復复複复覆复裡里裏里淩凌陵凌鬥斗鬪斗鬬斗鬭斗僱雇並并併并竝并後后隻只祇只慾欲製制幹干乾干臺台檯台穀谷塚冢' +
    '剋克尅克燬毀譭毀禦御籤签簽签週周賍贓跡迹蹟迹傑杰託托鉤勾鈎勾兇凶註注採采綵采姪侄妳你傢家夥伙歛斂撿檢迴回囘回徵征錶表鬍胡鬚须須须薑姜範范閒闲間间歲岁' +
    '畧略羣群峯峰牀床敎教衞衛裝装喫吃甦蘇嬭奶駡罵偪逼菸煙烟煙麪麵脅胁脇胁捨舍彙汇匯汇匪匪贖赎讎仇讐仇娶娶嚮向曏向祕秘証證歎嘆剳扎紮扎劄扎箚扎揹背搥捶鎚捶錘捶' +
    '毆殴歐殴誘诱緻致緦缌廝厮氷冰兠兜煽扇淸清靑青着著爲為眞真吿告旣既卽即產産強强彊强尙尚戶户餘余拏拿孥拿禀稟觔斤窰窯窑窯鍊鏈擡抬跴踩穵挖衊蔑脚腳汚污汙污繙翻疋匹帳賬桿杆礮炮搆構籓藩寔實恠怪隄堤渰淹撿檢倖幸朦蒙厨廚麤粗燄焰';
  const FOLD = new Map();
  { const cs = Array.from(PAIRS); for (let i = 0; i + 1 < cs.length; i += 2) if (cs[i] !== cs[i + 1]) FOLD.set(cs[i], cs[i + 1]); }
  const isHan = c => c >= '\u3400' && c <= '\u9fff';
  /** 折疊異體字並去掉標點空白 */
  function norm(s) { let r = ''; for (const c of s) if (isHan(c)) r += FOLD.get(c) || c; return r; }
  const key = (a, b) => a.charCodeAt(0) * 65536 + b.charCodeAt(0);

  class Index {
    constructor(cases) {
      this.cases = cases; this.byId = new Map(); this.post = new Map();
      this.text = new Array(cases.length); this.len = new Float64Array(cases.length); this.avg = 0;
    }
    add(i) {
      const c = this.cases[i]; this.byId.set(c.id, i);
      if (c.d) { this.text[i] = ''; return; }                       // 與他案同文的並列案題，併入該案檢索
      const tf = new Map();
      const put = (s, w) => { for (let k = 0; k + 1 < s.length; k++) { const q = key(s[k], s[k + 1]); tf.set(q, (tf.get(q) || 0) + w); } };
      const body = norm(c.s), titles = [c.t, ...(c.a || [])].map(norm), title = titles.join('|'), mu = norm(c.m), tail = norm(c.e + (c.n || ''));
      put(body, 1); for (const t of titles) put(t, 3); put(mu, 1.5); put(tail, 1);
      this.text[i] = title + '|' + body + '|' + tail + '|' + mu;
      this.len[i] = body.length; this.avg += body.length;
      for (const [q, v] of tf) { let p = this.post.get(q); if (!p) this.post.set(q, p = []); p.push(i, v); }
    }
    finish() { this.avg /= this.cases.length; }
    /** 分段建索引（每段約 14 毫秒），避免畫面凍結；用 MessageChannel 讓出，分頁在背景時也不會被拖慢 */
    async build(onProgress) {
      const n = this.cases.length, ch = typeof MessageChannel === 'function' ? new MessageChannel() : null;
      let wake; if (ch) ch.port1.onmessage = () => wake();
      const pause = () => new Promise(r => { if (ch) { wake = r; ch.port2.postMessage(0); } else setTimeout(r, 0); });
      for (let i = 0; i < n;) {
        const t0 = Date.now();
        while (i < n && Date.now() - t0 < 14) this.add(i++);
        if (onProgress) onProgress(i / n);
        await pause();
      }
      if (ch) { ch.port1.close(); ch.port2.close(); }
      this.finish(); return this;
    }
    idf(q) { const p = this.post.get(q), df = p ? p.length / 2 : 0, n = this.cases.length; return Math.log(1 + (n - df + 0.5) / (df + 0.5)); }
    static terms(q) { return q.split(/[^\u3400-\u9fff]+/).map(norm).filter(Boolean); }
    pass(i, f) {
      if (!f) return true; const c = this.cases[i];
      if (f.full && c.x) return false;
      if (f.m && c.m !== f.m) return false;
      if (f.k && c.k !== f.k) return false;
      if (f.y1 && !(c.y >= f.y1)) return false;
      if (f.y2 && !(c.y && c.y <= f.y2)) return false;
      return true;
    }
    /** query：以空白分隔的檢索詞；回傳 [{i, score}]，由高至低 */
    search(query, { limit = 60, filter = null } = {}) {
      const terms = [...new Set(Index.terms(query))]; if (!terms.length) return [];
      const K1 = 1.2, B = 0.55, sc = new Map();
      for (const t of terms) {
        if (t.length === 1) {
          let df = 0; const hit = []; for (let i = 0; i < this.text.length; i++) if (this.text[i].includes(t)) { df++; hit.push(i); }
          const w = Math.log(1 + (this.cases.length - df + 0.5) / (df + 0.5)) * 0.6; for (const i of hit) sc.set(i, (sc.get(i) || 0) + w); continue;
        }
        const m = t.length - 1, damp = 1 / Math.sqrt(m);             // 長詞的二字組高度相關，略為降權
        for (let k = 0; k < m; k++) {
          const q = key(t[k], t[k + 1]), p = this.post.get(q); if (!p) continue;
          const idf = this.idf(q) * damp;
          for (let x = 0; x < p.length; x += 2) {
            const i = p[x], tf = p[x + 1];
            sc.set(i, (sc.get(i) || 0) + idf * tf * (K1 + 1) / (tf + K1 * (1 - B + B * this.len[i] / this.avg)));
          }
        }
      }
      let top = [...sc].filter(([i]) => this.pass(i, filter)).sort((a, b) => b[1] - a[1]).slice(0, 400);
      for (const r of top) {                                        // 整詞命中與涵蓋率加權
        let bonus = 0, cov = 0;
        for (const t of terms) if (this.text[r[0]].includes(t)) {
          cov++; if (t.length > 1) { let s = 0; for (let k = 0; k + 1 < t.length; k++) s += this.idf(key(t[k], t[k + 1])); bonus += 0.9 * s / Math.sqrt(t.length - 1); }
        }
        r[1] = (r[1] + bonus) * (0.6 + 0.4 * cov / terms.length);
      }
      top.sort((a, b) => b[1] - a[1]);
      return top.slice(0, limit).map(([i, score]) => ({ i, score }));
    }
    /** 多組檢索結果以倒數名次合併（RRF） */
    fuse(lists, limit = 40) {
      const s = new Map();
      for (const { hits, w = 1 } of lists) hits.forEach((h, r) => s.set(h.i, (s.get(h.i) || 0) + w / (20 + r)));
      return [...s].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([i, score]) => ({ i, score }));
    }
    /** 原文中最貼近檢索詞的一段 */
    snippet(i, terms, size = 64) {
      const s = this.cases[i].s; const at = bestWindow(s, terms, size);
      return (at > 0 ? '…' : '') + s.slice(at, at + size).replace(/\n/g, '') + (at + size < s.length ? '…' : '');
    }
    /** 給模型看的原文：過長時保留首、尾（結論多在案尾）與最相關的一段 */
    excerpt(i, terms, max = 2800) {
      const s = this.cases[i].s; if (s.length <= max) return s;
      const h = Math.floor(max * 0.3), t = Math.floor(max * 0.35), w = max - h - t;
      let at = bestWindow(s.slice(h, s.length - t), terms, w) + h;
      return s.slice(0, h) + (at > h ? '……〔中略〕……' : '') + s.slice(at, at + w) + (at + w < s.length - t ? '……〔中略〕……' : '') + s.slice(Math.max(at + w, s.length - t));
    }
  }
  function positions(s, terms) {
    const f = Array.from({ length: s.length }, (_, k) => FOLD.get(s[k]) || s[k]).join(''), out = [];
    for (const t of terms) if (t.length > 1) for (let p = f.indexOf(t); p >= 0; p = f.indexOf(t, p + t.length)) out.push([p, p + t.length]);
    return out.sort((a, b) => a[0] - b[0]);
  }
  function bestWindow(s, terms, size) {
    const ps = positions(s, terms); let best = 0, at = 0;
    for (let a = 0; a < ps.length; a++) { let v = 0; for (let b = a; b < ps.length && ps[b][1] <= ps[a][0] + size; b++) v += ps[b][1] - ps[b][0]; if (v > best) { best = v; at = ps[a][0]; } }
    return Math.max(0, Math.min(at - 12, s.length - size));
  }
  const api = { Index, norm, positions };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.XA = Object.assign(root.XA || {}, api);
})(typeof window !== 'undefined' ? window : globalThis);
