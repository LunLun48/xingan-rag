#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把《刑案匯覽》各卷 .docx 切成逐案語料，輸出 data/cases.js。

用法（不需安裝任何套件，Python 3.8 以上即可）：
    python3 tools/build_corpus.py  <放 docx 的資料夾>

切分依據
  1. 每案結尾幾乎都有「嘉慶十九年說帖」「道光三年案」「邸抄」這類出處標記，以此斷案。
  2. 案首依序是〔律目〕〔案題〕〔來文衙門＋查／諮／題／奏…〕，以衙門用語切出案題。
  3. docx 每頁末尾殘留的數字是底本頁碼，但數字順序顛倒（0901 = 1090），還原後存為頁碼。
正文一字不改；只移除頁碼數字與縮排空白。
"""
import glob, json, os, re, sys, zipfile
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

# ───────── 律目（大清律例門類） ─────────
LUMU = """五刑 贖刑 十惡 八議 應議者犯罪 應議者之父祖有犯 職官有犯 文武官犯公罪 文武官犯私罪 犯罪免發遣 軍籍有犯 犯罪得累減 以理去官 無官犯罪 除名當差 流囚家屬 常赦所不原 流犯在道會赦 犯罪存留養親 天文生有犯 工樂戶及婦人犯罪 徒流人又犯罪 老小廢疾收贖 犯罪時未老疾 給沒贓物 犯罪自首 二罪俱發以重論 犯罪共逃 同僚犯公罪 公事失錯 共犯罪分首從 犯罪事發在逃 親屬相為容隱 處決叛軍 化外人有犯 本條別有罪名 加減罪例 稱乘輿車駕 稱期親祖父母 稱與同罪 稱監臨主守 稱日者以百刻 稱道士女冠 斷罪依新頒律 斷罪無正條 徒流遷徙地方 充軍地方
官員襲蔭 大臣專擅選官 文官不許封公侯 濫設官吏 信牌 貢舉非其人 舉用有過官吏 擅離職役 官員赴任過限 無故不朝參公座 擅勾屬官 奸黨 交結近侍官員 上言大臣德政 講讀律令 制書有違 棄毀制書印信 上書奏事犯諱 事應奏不奏 出使不復命 官文書稽程 照刷文卷 磨勘卷宗 同僚代判署文案 增減官文書 封掌印信 漏使印信 擅用調兵印信
脫漏戶口 人戶以籍為定 私創庵院及私度僧道 立嫡子違法 收留迷失子女 賦役不均 丁夫差遣不平 隱蔽差役 禁革主保里長 逃避差役 點差獄卒 私役部民夫匠 別籍異財 卑幼私擅用財 收養孤老 欺隱田糧 檢踏災傷田糧 功臣田土 盜賣田宅 任所置買田宅 典買田宅 盜耕種官民田 荒蕪田地 棄毀器物稼穡等 擅食田園瓜果 私借官車船 男女婚姻 典雇妻女 妻妾失序 逐婿嫁女 居喪嫁娶 父母囚禁嫁娶 同姓為婚 尊卑為婚 娶親屬妻妾 娶部民婦女為妻妾 娶逃走婦女 強佔良家妻女 娶樂人為妻妾 僧道娶妻 良賤為婚姻 外番色目人婚姻 出妻 嫁娶違律主婚媒人罪 錢法 收糧違限 多收稅糧斛面 隱匿費用稅糧課物 攬納稅糧 虛出通關朱鈔 附餘錢糧私下補數 私借錢糧 私借官物 挪移出納 那移出納 庫秤雇役侵欺 冒支官糧 錢糧互相覺察 倉庫不覺被盜 守支錢糧及擅開官封 出納官物有違 收支留難 起解金銀足色 損壞倉庫財物 轉解官物 擬斷贓罰不當 守掌在官財物 隱瞞入官家產 鹽法 監臨勢要中鹽 阻壞鹽法 私茶 私礬 匿稅 舶商匿貨 人戶虧兌課程 違禁取利 費用受寄財產 得遺失物 私充牙行埠頭 市司評物價 把持行市 私造斛斗秤尺 器用布絹不如法
祭享 毀大祀丘壇 致祭祀典神祇 歷代帝王陵寢 褻瀆神明 禁止師巫邪術 合和禦藥 合和御藥 乘輿服御物 乘輿服禦物 收藏禁書 御賜衣物 失誤朝賀 失儀 奏對失序 朝見留難 上書陳言 見任官輒自立碑 禁止迎送 公差人員欺陵長官 服舍違式 僧道拜父母 失占天象 術士妄言禍福 匿父母夫喪 棄親之任 喪葬 鄉飲酒禮
太廟門擅入 宮殿門擅入 宿衛守衛人私自代替 從駕稽違 直行御道 內府工作人匠替役 宮殿造作罷不出 輒出入宮殿門 關防內使出入 向宮殿射箭 宿衛人兵仗 禁經斷人充宿衛 衝突儀仗 行宮營門 越城 門禁鎖鑰 擅調官軍 申報軍務 飛報軍情 漏泄軍情大事 邊境申索軍需 失誤軍事 從征違期 軍人替役 主將不固守 縱軍擄掠 不操練軍士 激變良民 私賣戰馬 私賣軍器 毀棄軍器 私藏應禁軍器 縱放軍人歇役 公侯私役官軍 從征守禦官軍逃 優恤軍屬 夜禁 私越冒度關津 詐冒給路引 關津留難 遞送逃軍妻女出城 盤詰奸細 私出外境及違禁下海 私役弓兵 牧養畜產不如法 孳生馬匹 驗畜產不以實 養療瘦病畜產不如法 乘官畜脊破領穿 官馬不調習 宰殺馬牛 畜產咬踢人 隱匿孳生官畜產 私借官畜產 遞送公文 邀取實封公文 鋪舍損壞 私役鋪兵 驛使稽程 多乘驛馬 多支廩給 文書應給驛而不給 公事應行稽程 占宿驛舍上房 乘驛馬齎私物 私役民夫抬轎 病故官家屬還鄉 承差轉雇寄人 乘官畜產車船附私物 私借驛馬
謀反大逆 謀叛 造妖書妖言 盜大祀神禦物 盜大祀神御物 盜制書 盜印信 盜內府財物 盜城門鑰 盜軍器 盜園陵樹木 監守自盜倉庫錢糧 常人盜倉庫錢糧 強盜 劫囚 白晝搶奪 竊盜 盜馬牛畜產 盜田野穀麥 親屬相盜 恐嚇取財 詐欺官私取財 略人略賣人 發塚 夜無故入人家 盜賊窩主 共謀為盜 公取竊取皆為盜 起除刺字 謀殺人 謀殺制使及本管長官 謀殺祖父母父母 殺死姦夫 謀殺故夫父母 殺一家三人 採生折割人 造畜蠱毒殺人 鬥毆及故殺人 屏去人服食 戲殺誤殺過失殺傷人 夫毆死有罪妻妾 殺子孫及奴婢圖賴人 弓箭傷人 車馬殺傷人 庸醫殺傷人 窩弓殺傷人 威逼人致死 尊長為人殺私和 同行知有謀害 鬥毆 保辜限期 宮內忿爭 宗室覺羅以上親被毆 毆制使及本管長官 佐職統屬毆長官 上司官與統屬官相毆 九品以上官毆長官 拒毆追攝人 毆受業師 威力制縛人 良賤相毆 奴婢毆家長 妻妾毆夫 同姓親屬相毆 毆大功以下尊長 毆期親尊長 毆祖父母父母 妻妾與夫親屬相毆 毆妻前夫之子 妻妾毆故夫父母 父祖被毆 罵人 罵制使及本管長官 佐職統屬罵長官 奴婢罵家長 罵尊長 罵祖父母父母 妻妾罵夫期親尊長 妻妾罵故夫父母 越訴 投匿名文書告人罪 告狀不受理 聽訟回避 誣告 干名犯義 子孫違犯教令 見禁囚不得告舉他事 教唆詞訟 軍民約會詞訟 官吏詞訟家人訴 誣告充軍及遷徙 官吏受財 坐贓致罪 事後受財 官吏聽許財物 有事以財請求 在官求索借貸人財物 家人求索 風憲官吏犯贓 因公科斂 克留盜贓 私受公侯財物 詐為制書 詐傳詔旨 對制上書詐不以實 偽造印信時憲書等 私鑄銅錢 詐假官 詐稱內使等官 近侍詐稱私行 詐為瑞應 詐病死傷避事 詐教誘人犯法 犯奸 縱容妻妾犯奸 親屬相奸 誣執翁奸 奴及雇工人奸家長妻 奸部民妻女 居喪及僧道犯奸 良賤相奸 官吏宿娼 買良為娼 拆毀申明亭 夫匠軍士病給醫藥 賭博 閹割火者 囑託公事 私和公事 失火 放火故燒人房屋 搬做雜劇 違令 不應為 不應重 應捕人追捕罪人 罪人拒捕 獄囚脫監及反獄在逃 徒流人逃 稽留囚徒 主守不覺失囚 知情藏匿罪人 盜賊捕限 囚應禁而不禁 故禁故勘平人 淹禁 淩虐罪囚 與囚金刃解脫 主守教囚反異 獄囚衣糧 功臣應禁親人入視 死囚令人自殺 老幼不拷訊 鞫獄停囚待對 依告狀鞫獄 原告人事畢不放回 獄囚誣指平人 官司出入人罪 辯明冤枉 有司決囚等第 檢驗屍傷不以實 決罰不如法 長官使人有犯 斷罪引律令 獄囚取服辯 赦前斷罪不當 聞有恩赦而故犯 徒囚不應役 婦人犯罪 死囚覆奏待報 斷罪不當 吏典代寫招草
擅造作 虛費工力采取不堪用 造作不如法 冒破物料 帶造緞匹 織造違禁龍鳳文緞匹 造作過限 修理倉庫 有司官吏不住公廨 盜決河防 失時不修堤防 侵佔街道 修理橋樑道路""".split()

# 比對律目時折疊的異體字（只用於比對，不改正文）
FOLD = str.maketrans('姦佔占禦御隄堤採采辨辯迴迴凌陵淩係諮緃縱裏裡樑鬬鬪塚賸齎賷廕蔭挪克剋煞穀',
                     '奸占占御御堤堤采采辯辯回回凌凌凌系咨縱縱里里梁鬥鬥冢剩賫賫蔭蔭那剋剋殺谷')
fold = lambda s: s.translate(FOLD)
LUMU_F = sorted({fold(x): (x, i) for i, x in reversed(list(enumerate(LUMU)))}.items(), key=lambda kv: -len(kv[0]))
LUMU_F.insert(0, ('殺死妻夫', ('殺死姦夫', LUMU.index('殺死姦夫'))))   # 底本誤字

# ───────── 案尾出處 ─────────
SI = '直隸|奉天|奏天|江蘇|安徽|江西|西|福建|浙江|湖廣|河南|山東|山西|陝西|四川|廣東|廣西|雲南|貴州|督捕'
YEAR = rf'(?:雍正|乾隆|嘉慶|嘉應|道光)[{NUM}]+年'
MD = rf'(?:閏?[{NUM}正]+月)?(?:初?[{NUM}]+日)?'
PRE = r'(?:奏准|奏淮|題准|題案准|議覆|議奏|司議|禮部題准|禮部|本部|奉部|奏結|議覆江南道簽商|現審案)?'
TAIL = r'(?:\??(?:已|續|巳)(?:纂例|通行)|纂例)?(?:（[^（）\n]{0,14}頁）)?'
KIND = r'(?:說帖|說貼|邸抄|通行本內(?:題准)?案|通行|現審案|現審|題准案|諮准案|奏准案|審案|成案|案)'
CONT = r'(?![。，：；、？\n]*(?:在案|內|各省|各直|遵|章程|所|之|以前|以後|本內|呈堂|至|，|：|；|、|。))'
END_DATED = re.compile(rf'(?<=[。?？！\n\w])(?<![照查有與明據引系])({YEAR}年?{MD}\s*(?:(?:{SI})司)?{PRE}\??{KIND}{TAIL}){CONT}')
END_LOOSE = re.compile(rf'(?<=[。?？\n])({YEAR}年?{MD}\s*(?:(?:{SI})司)?{PRE}\??{KIND}{TAIL})')
END_BARE = re.compile(rf'(?<=[。\n])((?:(?:{SI})司)?(?:現審案說帖|說帖|邸抄|現審案|通行){TAIL}){CONT}')

# ───────── 案首衙門用語（用來切出案題） ─────────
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
VERB = r'(?:會同[^。：]{0,10})?(?:具)?(?:謹|承|申|查|審|諮|咨|題|奏|呈|移|送|付|會|來|片|覆|復|說|：|通行|辦|議|稱|派|拿|准|交|報|具|奉|將|原|因|等)'
OPEN = re.compile(
    rf'(?:(?:{SI_IN})(?:等)?司(?:(?:等)?(?:{VERB})|此案|核|{YEAR}))'
    rf'|(?:(?:{ABBR}){VERB})'
    rf'|(?:(?:{CAP}){VERB})')
OPEN_GEN = re.compile(rf'(?:{CAP_GEN}){VERB}')
OPEN2 = re.compile(rf'(?:查(?:律|例|定例|名例|現行例|{YEAR}|得|此案|[^。：]{{1,8}}一案)|此案|{YEAR}|奉旨|奉上諭|上諭|律載|例載|職等)')
# 上一案末尾的編者附註（錄自何書、駁後如何改擬），常與下一案案題黏在一起
NOTE = re.compile(r'^(?:照(?:所見集|駁案新編|平反節要|駁案匯鈔|駁案彙鈔|成案)錄?\??(?:現行例)?|應與新例核參|[^。\n]{0,90}?見成案|[^。：\n]{0,12}錄後|[^。：\n]{0,40}?(?:已|巳)纂例(?=[^。：，\n]{6,}))')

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

# 《刑案匯覽》案題排版固定，絕大多數為 12 字，其次 10、8 字；據此在多個候選切點中擇優
SCORE = {12: 5, 10: 3, 8: 3, 11: 2, 9: 2, 14: 1, 13: 1, 7: 1, 6: 1}
GENERIC = re.compile(r'[^。：、\n]{2,16}?(?:諮|奏|題|移送|送|札)(?:送|稱|報|請)?[^。\n]{0,40}(?:一案|：|等情|一折|一摺)')

def find_cut(seg):
    """→ (得分, 切點)；切點為 None 表示看不出案題"""
    head = seg[:100].split('\n')[0]
    cand = {}
    for i in range(4, min(len(head), 90)):
        if '。' in head[:i] or '：' in head[:i]: break
        w = 3 if OPEN.match(head, i) else 1.5 if OPEN_GEN.match(head, i) else 0.5 if OPEN2.match(head, i) else 0
        if w: cand[i] = w
    good = {i: SCORE[i] + w for i, w in cand.items() if i in SCORE}
    if good:
        best = max(good, key=lambda i: (good[i], -i)); return good[best], best
    for i in (12, 10, 8, 11, 9):
        if '。' not in head[:i] and '：' not in head[:i] and GENERIC.match(seg, i): return 0.5, i
    far = sorted(i for i, w in cand.items() if i > 14)
    strong = [i for i in far if cand[i] >= 3]
    return (0, (strong or far)[0]) if far else (-1, None)

def title_line(seg):
    """案題自成一行時直接採用"""
    line, _, rest = seg.partition('\n')
    if rest and 4 <= len(line) <= 30 and not re.search('[。：，]', line): return line.strip(' ?'), rest
    return None

def split_head(seg, cur):
    """→ (上案附註, 律目序號或 None, 案題或 None, 正文)"""
    seg = seg.lstrip(' 　?*O\n。').replace('謀殺\n祖父母父母', '謀殺祖父母父母', 1)
    note = ''
    m = NOTE.match(seg)
    if m and len(seg) - m.end() > 20: note, seg = m.group(0), seg[m.end():].lstrip(' ?*\n')
    f = fold(seg); hit = None
    for k, (v, idx) in LUMU_F:
        if f.startswith(k): hit = (k, idx); break
    mu = None
    if hit:
        k, idx = hit
        rest = seg[len(k):]; own_line = rest.startswith('\n')
        rest = rest.lstrip('\n ?')
        if fold(rest).startswith(k) and not own_line and idx >= cur: rest = rest[len(k):].lstrip('\n ?'); own_line = True
        s0, s1 = find_cut(seg)[0], find_cut(rest)[0]
        # 律目須依《大清律例》次序前進，且去掉律目後要剩下像樣的案題
        if own_line or (idx >= cur and (s1 > s0 or (s1 > 0 and s0 < 3 and len(k) >= 4))): mu, seg = idx, rest
    tl = title_line(seg)
    if tl:
        t, rest = tl
        if rest.startswith(t): rest = rest[len(t):].lstrip('\n')
        return note, mu, t, rest
    sc, cut = find_cut(seg)
    if cut is None: return note, mu, None, seg
    if cut > 14:                                   # 案題最長 14 字；更長者，前段仍是上案附註
        note += seg[:cut - 12]; seg = seg[cut - 12:]; cut = 12
        for k, (v, idx) in LUMU_F:
            if len(k) >= 4 and fold(note).endswith(k) and idx >= cur: mu = idx; note = note[:-len(k)]; break
    return note, mu, seg[:cut].strip(' ?\n：'), seg[cut:]

ERA = {'雍正': 1722, '乾隆': 1735, '嘉慶': 1795, '嘉應': 1795, '道光': 1820}
def years(s):
    return [ERA[m.group(1)] + cn2int(m.group(2)) for m in re.finditer(rf'(雍正|乾隆|嘉慶|嘉應|道光)([{NUM}]+)年', s)
            if re.fullmatch(rf'元|[{DIG}]?十?[{DIG}]?', m.group(2))]
ISS = re.compile(rf'^((?:{SI})司|{ABBR}|{CAP}|{CAP_GEN})')

def clean_tag(t):
    return re.sub(r'\s', '', t).replace('說貼', '說帖').replace('奏天司', '奉天司').replace('奏淮', '奏准').replace('嘉應', '嘉慶')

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
    files = {}
    for f in glob.glob(os.path.join(src, '*.docx')):
        m = re.search(r'卷([一二三四五六七八九十]+)\.docx$', f)
        if m and not os.path.basename(f).startswith('~$'): files[cn2int(m.group(1))] = f
    if not files: sys.exit('找不到「刑案匯覽卷○.docx」')
    cases, lumu, prev_page = [], -1, 0
    for j in sorted(files):
        txt, marks = load_juan(files[j])
        ends = {}
        for rx in (END_BARE, END_DATED):
            for m in rx.finditer(txt): ends[m.end()] = m
        for m in END_LOOSE.finditer(txt):      # 後文以「所」「內」「至」等字起首者，須確認接著的是案題才斷案
            nxt = txt[m.end():m.end() + 120].lstrip('。\n')
            if m.end() not in ends and (find_cut(nxt)[0] >= 6 or NOTE.match(nxt)): ends[m.end()] = m
        cuts = []
        for e in sorted(ends):
            m = ends[e]
            if cuts and m.start() < cuts[-1].end(): cuts[-1] = m; continue
            cuts.append(m)
        def page_at(pos):
            last = prev_page
            for end, p in marks:
                if pos < end: return p, (p - last > 1)
                last = p
            return last + 1, True
        st, n = 0, 0
        spans = [(m.start(), m.end(), m.group(1)) for m in cuts] + [(len(txt), len(txt), '')]
        for s, e, src_tag in spans:
            raw = txt[st:s]
            if len(raw.strip()) < 12:
                st = e; continue
            lead = len(raw) - len(raw.lstrip(' 　?\n。'))
            note, mu, title, body = split_head(raw, lumu)
            if mu is not None: lumu = mu
            p1, u1 = page_at(st + lead); p2, u2 = page_at(max(st, s - 1))
            tag = clean_tag(src_tag)
            if title and re.match('嗣[於據]|旋據|辦理', title): title, body = None, title + body   # 敘事用語，不是案題
            if title is None and cases and cases[-1]['j'] == j:   # 看不出案題 → 是上一案的續文，併回去
                c = cases[-1]; c['s'] += c['e'] + note + body.strip()
                c['p'][1] = p2
                if u2: c['pu'] = 1
                set_source(c, tag, c['s']); st = e; continue
            if note and cases and cases[-1]['j'] == j: cases[-1]['n'] = cases[-1].get('n', '') + note
            n += 1
            body = body.strip(); iss = ISS.match(body)
            c = dict(id=f'{j:02d}-{n:03d}', j=j, m=LUMU[lumu] if lumu >= 0 else '', t=title or '', s=body,
                     o=iss.group(1) if iss and len(iss.group(1)) < 10 else '', p=[p1, p2])
            if u1 or u2: c['pu'] = 1
            set_source(c, tag, raw); cases.append(c); st = e
        if marks: prev_page = marks[-1][1]
    chars = sum(len(c['s']) for c in cases)
    data = dict(meta=dict(title='刑案匯覽', juan=len(files), cases=len(cases), chars=chars), cases=cases)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as fh:
        fh.write('window.XINGAN=' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
    print(f'{len(files)} 卷 → {len(cases)} 案，{chars:,} 字；無案題 {sum(not c["t"] for c in cases)}，'
          f'無出處 {sum(not c["e"] for c in cases)}；寫入 {out}（{os.path.getsize(out)/1e6:.1f} MB）')
    return cases

if __name__ == '__main__':
    here = os.path.dirname(os.path.abspath(__file__))
    src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, '..', '..')
    main(src, os.path.join(here, '..', 'data', 'cases.js'))
