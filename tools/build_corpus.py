#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把《刑案匯覽》各卷 .docx 切成逐案語料，輸出 data/cases.js。

用法（不需安裝任何套件，Python 3.8 以上即可）：
    python3 tools/build_corpus.py  <放 docx 的資料夾>

切分依據
  1. tools/titles.tsv 是依法律出版社《刑案匯覽全編》總目與分卷目錄整理的案題表（卷、題次、律目、案題、全編頁碼）。
     程式依序在 docx 裡找出每個案題的位置，以此斷案；案件編號就是「卷-題次」，重跑不會變動。
  2. docx 找不到的案題仍列入，標為缺全文（x=1），只有案題與《全編》頁碼；
     《全編》正文也沒有另立的題，標為有目無文（x=2）。一案並列數題者，全文只歸一題，
     其餘各題記 d＝該案編號（備註欄「同卷-題次」），該案則以 a 記並列的案題。備註欄「作…」是電子文本的異題，「移次題」表示電子文本此題之下實為次題正文。
  3. 案尾的「嘉慶十九年說帖」「邸抄」等析為出處；其後的「照所見集錄」「見成案」等析為編者附註。
  4. docx 每頁末尾殘留的數字是底本頁碼，但數字順序顛倒（0901 = 1090），還原後存為底本頁碼。
正文一字不改；只移除頁碼數字與縮排空白。
"""
import difflib, glob, json, os, re, sys, zipfile
import xml.etree.ElementTree as ET

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
DIG = '一二三四五六七八九'
NUM = '元一二三四五六七八九十'

def cn2int(s):
    if s == '元': return 1
    if '十' in s:
        a, b = s.split('十', 1)
        return (DIG.index(a) + 1 if a else 1) * 10 + (DIG.index(b) + 1 if b else 0)
    return DIG.index(s) + 1

# ───────── 異體字折疊（與 search.js 相同；只用於比對，不改正文） ─────────
PAIRS = (
    '係系繫系諮咨姦奸佔占於于復复複复覆复裡里裏里淩凌陵凌鬥斗鬪斗鬬斗鬭斗僱雇並并併并竝并後后隻只祇只慾欲製制幹干乾干臺台檯台'
    '穀谷塚冢剋克尅克燬毀譭毀禦御籤签簽签週周賍贓跡迹蹟迹傑杰託托鉤勾鈎勾兇凶註注採采綵采姪侄妳你傢家夥伙歛斂撿檢迴回囘回徵征'
    '錶表鬍胡鬚须須须薑姜範范閒闲間间歲岁畧略羣群峯峰牀床敎教衞衛裝装喫吃甦蘇嬭奶駡罵偪逼菸煙烟煙麪麵脅胁脇胁捨舍彙汇匯汇匪匪'
    '贖赎讎仇讐仇娶娶嚮向曏向祕秘証證歎嘆剳扎紮扎劄扎箚扎揹背搥捶鎚捶錘捶毆殴歐殴誘诱緻致緦缌廝厮氷冰兠兜煽扇淸清靑青着著爲為'
    '眞真吿告旣既卽即產産強强彊强尙尚戶户餘余拏拿孥拿禀稟觔斤窰窯窑窯鍊鏈擡抬跴踩穵挖衊蔑脚腳汚污汙污繙翻疋匹帳賬桿杆礮炮搆構'
    '籓藩寔實恠怪隄堤渰淹撿檢倖幸朦蒙厨廚麤粗燄焰')
FOLD = {PAIRS[i]: PAIRS[i + 1] for i in range(0, len(PAIRS), 2)}
def norm_map(s):
    """→ (折疊後只留漢字的字串, 各字在原文的位置)"""
    a, p = [], []
    for i, c in enumerate(s):
        if '\u3400' <= c <= '\u9fff': a.append(FOLD.get(c, c)); p.append(i)
    return ''.join(a), p
norm = lambda s: norm_map(s)[0]

# ───────── 案尾出處 ─────────
SI = '直隸|奉天|奏天|江蘇|安徽|江西|西|福建|浙江|湖廣|河南|山東|山西|陝西|四川|廣東|廣西|雲南|貴州|督捕'
YEAR = rf'(?:雍正|乾隆|嘉慶|嘉應|道光)[{NUM}]+年'
MD = rf'(?:閏?[{NUM}正]+月)?(?:初?[{NUM}]+日)?'
PRE = r'(?:奏准|奏淮|題准|題案准|議覆|議奏|司議|禮部題准|禮部|本部|奉部|奏結|議覆江南道簽商|現審案)?'
TAIL = r'(?:\??(?:已|續|巳)(?:纂例|通行)|纂例)?(?:（[^（）\n]{0,14}頁）)?'
KIND = r'(?:說帖|說貼|邸抄|邱抄|通行本內(?:題准)?案|通行|現審案|現審|題准案|諮准案|奏准案|審案|成案|案)'
CONT = r'(?![。，：；、？\n]*(?:在案|內|各省|各直|遵|章程|所|之|以前|以後|本內|呈堂|至|，|：|；|、|。))'
END_DATED = re.compile(rf'(?<=[。?？！!\n\w])(?<![照查有與明據引系])({YEAR}年?{MD}\s*(?:(?:{SI})司)?{PRE}\??{KIND}{TAIL}){CONT}')
END_LOOSE = re.compile(rf'(?<=[。?？\n])({YEAR}年?{MD}\s*(?:(?:{SI})司)?{PRE}\??{KIND}{TAIL})')
END_BARE = re.compile(rf'(?<=[。\n])((?:(?:{SI})司)?(?:現審案說帖|說帖|邸抄|邱抄|現審案|通行){TAIL}){CONT}')

# 案題已定位，段尾即案尾：少數寫法特別的出處在此補認
TAG_END = re.compile(rf'(?<=。)((?:照[^。，]{{1,10}}錄|(?:題准)?通行(?:本內(?:題准)?案)?|(?:(?:{SI})司)(?:現審)?案|[^。，]{{1,5}}案|說帖|(?:已|續)纂例|{YEAR}[^。，：]{{0,12}}|(?:乾隆|嘉慶|道光)[{NUM}]+(?:[等兩]年)?說帖)(?:{TAIL}))$')

# ───────── 來文衙門 ─────────
SI_IN = SI.replace('江西|西|', '江西|')          # 案首不採「西司」這種缺字寫法，免得切壞「江西司」
ABBR = ('順天鄉試監臨|大興縣|宛平縣|奉尹|順尹|奉天府尹|順天府尹|順天學政|奉天學政|蘭撫|蘭州撫|直隸|陝省|粵督|粵撫|豫省|直督|江督|兩江總督|蘇撫|安撫|東撫|晉撫|河撫|豫撫|'
        '陝撫|陝督|陝甘總督|甘督|甘撫|川督|廣督|兩廣總督|廣撫|廣東撫|廣西撫|江西撫|福撫|閩撫|閩督|閩浙總督|浙撫|湖督|湖廣總督|北撫|南撫|'
        '湖北撫|湖南撫|雲督|雲撫|滇督|滇撫|雲貴總督|貴撫|貴督|黔撫|漕督|漕運總督|河督|兩淮鹽政|長蘆鹽政|鹽政|學政')
CAP = ('行在刑部|盛京刑部|盛京將軍|盛京兵部|盛京戶部|盛京工部|盛京禮部|吉林將軍|黑龍江將軍|綏遠城將軍|寧夏將軍|西安將軍|荊州將軍|杭州將軍|福州將軍|'
       '成都將軍|廣州將軍|江寧將軍|江甯將軍|伊犁將軍|定邊左副將軍|定邊將軍|察哈爾都統|熱河都統|烏魯木齊都統|塔爾巴哈台參贊大臣|喀什噶爾參贊大臣|山海關副都統|'
       '提督衙門|提督|步軍統領衙門|步軍統領|景運門護軍統領|順天府|都察院|[東西南北中]城(?:察院|御史|禦史)|[東西南北中]城|'
       f'(?:{SI_IN}|京畿|河南|江南)道(?:監察)?[御禦]史|[御禦]史|理藩院|內務府|宗人府|大理寺|太常寺|光祿寺|太僕寺|國子監|翰林院|鑾儀衛|'
       '刑部|[吏戶禮兵工]部|[吏戶禮兵刑工]科|軍機處|軍機大臣|大學士|九卿|內閣|步軍營|健銳營|火器營|圓明園|秋審處|律例館|提牢廳|提牢')
CAP_GEN = (r'欽差[^。：\n]{0,8}|欽派[^。：\n]{0,8}|盛京[^。：\n]{1,6}|[^。：\n]{2,5}將軍|[^。：\n]{2,8}副?都統|[^。：\n]{2,8}大臣|[^。：\n]{2,8}衙門|[正鑲廂][黃白紅藍]旗[^。：\n]{0,6}')
def read_docx(path):
    root = ET.fromstring(zipfile.ZipFile(path).read('word/document.xml'))
    for p in root.iter(W + 'p'):
        t = ''.join(x.text or '' for x in p.iter(W + 't')).strip()
        if t: yield t

def load_juan(path):
    """回傳（連續正文, [(結束位置, 頁碼或 None)]）。無頁碼的段落是真正的分段，以換行標示。"""
    txt, marks = '', []
    for i, t in enumerate(read_docx(path)):
        if i == 0 and t.startswith('刑案匯覽卷'): continue
        m = re.search(r'(?<![第\d-])(\d{1,4})$', t)
        if m:
            t = t[:m.start()].rstrip(); txt += t
            marks.append((len(txt), int(m.group(1)[::-1])))
        else:
            txt += t + '\n'
    return txt, marks

def load_titles(path):
    T = {}
    for l in open(path, encoding='utf-8').read().split('\n')[1:]:
        if l.strip():
            j, k, m, t, p, z = (l.split('\t') + [''])[:6]; T.setdefault(int(j), []).append((int(k), m, t, int(p), z))
    return T

def locate(txt, titles):
    """在一卷正文中依序定位案題 → {題序: (起, 迄)}；以總分最高的遞增序列為準"""
    nt, pos = norm_map(txt); cand = []
    bound = {0}                                           # 可能的案首：全卷開頭、出處之後、換行之後
    for rx in (END_BARE, END_DATED, END_LOOSE):
        for m in rx.finditer(txt): bound.add(m.end())
    for i, c in enumerate(txt):
        if c == '\n': bound.add(i + 1)
    idx = {p: k for k, p in enumerate(pos)}
    def nk(p):
        while p < len(txt) and p not in idx: p += 1
        return idx.get(p)
    bk = sorted({nk(b) for b in bound} - {None})
    for q, (k, mu, t, pg, z) in enumerate(titles):
        if z[:1] == '同': continue                        # 與他題同案，電子文本不另立
        n = norm(t); hit = False; s = nt.find(n)
        while s >= 0:
            prev = txt[pos[s] - 1] if pos[s] else '\n'
            cand.append((s, s + len(n), q, 2 + (prev in '。\n帖案行抄例錄題結?' ) )); hit = True; s = nt.find(n, s + 1)
        if hit: continue
        for b in bk:                                      # 兩本用字不同：在案首附近找最相似的一段
            for lead in range(0, 13):
                for ln in (len(n), len(n) - 1, len(n) + 1):
                    w = nt[b + lead:b + lead + ln]
                    if len(w) < ln or len(set(w) & set(n)) < 0.6 * len(n): continue
                    r = difflib.SequenceMatcher(None, n, w, autojunk=False).ratio()
                    if r >= 0.72: cand.append((b + lead, b + lead + ln, q, r + 0.5 - lead * 0.005))
    cand.sort(); best = []                                # 加權最長遞增（位置與題序皆遞增）
    for i, (s, e, q, w) in enumerate(cand):
        v, prv = w, -1
        for h in range(i - 1, -1, -1):
            if cand[h][1] <= s and cand[h][2] < q and best[h][0] + w > v: v, prv = best[h][0] + w, h
        best.append((v, prv))
    out = {}
    if cand:
        i = max(range(len(cand)), key=lambda h: best[h][0])
        while i >= 0: s, e, q, _ = cand[i]; out[q] = (pos[s], pos[e - 1] + 1); i = best[i][1]
    # 第二輪：仍未找到的案題，在前後兩題之間逐字比對（兩本案題用字略異，且前案出處寫法特別者）
    for q, (k, mu, t, pg, z) in enumerate(titles):
        if q in out or z[:1] in '同有' and z: continue
        n = norm(z[1:] if z[:1] == '作' else t); mun = norm(mu); a = max((out[h][1] for h in out if h < q), default=0); b = min((out[h][0] for h in out if h > q), default=len(txt)); top = (0, 0, 0)
        ks = [h for h, x in enumerate(pos) if a <= x < b]
        for h in ks:
            if pos[h] and txt[pos[h] - 1] not in '。\n帖案行抄例錄題結當也' and not nt[:h].endswith(mun): continue
            for ln in (len(n), len(n) - 1, len(n) + 1):
                w = nt[h:h + ln]
                if h + ln > ks[-1] + 1 or len(set(w) & set(n)) < 0.6 * len(set(n)): continue
                r = difflib.SequenceMatcher(None, n, w, autojunk=False).ratio()
                if r > top[0]: top = (r, h, ln)
        if top[0] >= 0.78: out[q] = (pos[top[1]], pos[top[1] + top[2] - 1] + 1)
    for q, x in enumerate(titles):                        # 電子文本題文錯接：甲題之下實為次題正文
        if x[4] == '移次題' and q in out and q + 1 not in out: out[q + 1] = out.pop(q)
    return out

ERA = {'雍正': 1722, '乾隆': 1735, '嘉慶': 1795, '嘉應': 1795, '道光': 1820}
def years(s):
    return [ERA[m.group(1)] + cn2int(m.group(2)) for m in re.finditer(rf'(雍正|乾隆|嘉慶|嘉應|道光)([{NUM}]+)年', s)
            if re.fullmatch(rf'元|[{DIG}]?十?[{DIG}]?', m.group(2))]
ISS = re.compile(rf'^((?:{SI})司|{ABBR}|{CAP}|{CAP_GEN})')

def clean_tag(t):
    t = re.sub(r'\s', '', t).replace('說貼', '說帖').replace('奏天司', '奉天司').replace('奏淮', '奏准').replace('嘉應', '嘉慶').replace('邱抄', '邸抄').replace('五案', '五年案')
    return re.sub(rf'^(乾隆|嘉慶|道光)([{NUM}]+)說帖', r'\1\2年說帖', t)

def set_source(c, tag, text):
    """由案尾出處寫入 e（出處）、k（類別）、y（西元年；yi=1 表示出處無年份，改據內文最後一個年份推定）"""
    c['e'] = tag
    c['k'] = ('說帖' if '說帖' in tag else '邸抄' if '邸抄' in tag else '通行' if '通行' in tag
              else '現審案' if '審' in tag else '成案' if tag else '')
    c.pop('yi', None); ys = years(tag)
    if not ys:
        ys = [y for y in years(text) if y <= 1834]
        if ys: c['yi'] = 1
    c['y'] = ys[-1] if ys else 0

def main(src, out):
    T = load_titles(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'titles.tsv'))
    files = {}
    for f in glob.glob(os.path.join(src, '*.docx')):
        m = re.search(r'卷([一二三四五六七八九十]+)\.docx$', f)
        if m and not os.path.basename(f).startswith('~$'): files[cn2int(m.group(1))] = f
    if not files: sys.exit('找不到「刑案匯覽卷○.docx」')
    MUS = sorted({norm(x[1]) for v in T.values() for x in v}, key=len, reverse=True)
    cases, prev_page, lost = [], 0, []
    for j in sorted(files):
        txt, marks = load_juan(files[j]); titles = T[j]; at = locate(txt, titles)
        def page_at(p):
            last = prev_page
            for end, g in marks:
                if p < end: return g, (g - last > 1)
                last = g
            return last + 1, True
        order = sorted(at); first = at[order[0]][0] if order else 0
        if len(norm(txt[:first])) > 14: lost.append((j, txt[:first][:60]))
        for q, (k, mu, t, pg, z) in enumerate(titles):
            c = dict(id=f'{j:02d}-{k:03d}', j=j, m=mu, t=t)
            if pg: c['f'] = pg
            if q not in at:
                c.update(s='', o='', p=[0, 0], e='', k='', y=0, x=2 if z[:1] in ('同', '有') else 1)
                if z.startswith('同'): c['d'] = z[1:]
                cases.append(c); continue
            s0, s1 = at[q]; nx = [at[z][0] for z in order if z > q]; e1 = nx[0] if nx else len(txt)
            body = txt[s1:e1]
            if norm(body).startswith(norm(t)): body = body[norm_map(body)[1][len(norm(t)) - 1] + 1:]      # 案題重出
            # 去掉末尾屬於下一門的律目標題
            nq = next((z for z in order if z > q), None); nmu = norm(titles[nq][1]) if nq is not None else ''
            for _ in range(2):
                nb, np = norm_map(body)
                for mm in MUS:
                    if nb.endswith(mm) and (len(mm) >= 4 or mm == nmu and body[:np[len(nb) - len(mm)]].rstrip(' 　\n?')[-1:] in '。帖案行抄例錄' or body.rstrip().split('\n')[-1].strip() == body[np[len(nb) - len(mm)]:].strip()):
                        cutp = np[len(nb) - len(mm)]; pre = body[:cutp].rstrip()
                        if pre == '' or pre[-1] in '。帖案行抄例錄題結頁）?' or body[cutp - 1] == '\n' or mm == nmu != norm(mu) and len(mm) >= 4: body = body[:cutp]; break
                else: break
            body = body.strip(' 　?\n'); tag = note = ''; ends = [m for rx in (END_BARE, END_DATED, END_LOOSE) for m in rx.finditer('\n' + body)]
            if ends:
                m = max(ends, key=lambda m: (m.end(), -m.start())); rest = ('\n' + body)[m.end():].strip(' ?\n。*O')
                if len(rest) <= 130: tag = m.group(1); note = rest; body = ('\n' + body)[:m.start()].strip()
            if not tag:
                m = TAG_END.search(body)
                if m: tag = m.group(1); body = body[:m.start()].strip()
            p1, u1 = page_at(s0); p2, u2 = page_at(max(s0, e1 - 1)); iss = ISS.match(body)
            c.update(s=body, o=iss.group(1) if iss and len(iss.group(1)) < 10 else '', p=[p1, p2])
            if u1 or u2: c['pu'] = 1
            if note: c['n'] = note
            set_source(c, clean_tag(tag), body); cases.append(c)
        if marks: prev_page = marks[-1][1]
    by = {c['id']: c for c in cases}
    for c in cases:
        if 'd' in c: by[c['d']].setdefault('a', []).append(c['t'])
    full = [c for c in cases if 'x' not in c]; same = sum('d' in c for c in cases); chars = sum(len(c['s']) for c in full)
    data = dict(meta=dict(title='刑案匯覽', juan=len(files), cases=len(cases), full=len(full), same=same, chars=chars), cases=cases)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as fh:
        fh.write('window.XINGAN=' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
    print(f'{len(files)} 卷，目錄 {len(cases)} 題；有全文 {len(full)}，同案並題 {same}，缺全文 {len(cases) - len(full) - same}；{chars:,} 字；'
          f'無出處 {sum(not c["e"] for c in full)}；寫入 {out}（{os.path.getsize(out)/1e6:.1f} MB）')
    for x in lost: print('  卷首未歸入：', x)
    return cases

if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, '..', '..'), os.path.join(here, '..', 'data', 'cases.js'))
