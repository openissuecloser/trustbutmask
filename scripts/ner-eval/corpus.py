"""Measurement corpora for docs/pii-models.md. Writes .cache/ner-eval/corpus/<set>.jsonl.

Each line: {"id", "set", "ctx", "gated", "text", "gold": [{"s", "e", "label"}]}
  gold: PERSON / ADDRESS spans (character offsets) the text holds; empty for the negative sets.
  gated: the value sits behind a key word or a column header, where mode B (a rule finds the
  candidate, the model confirms it) can see it.

Sets:
  P1  synthetic positives: fake names and addresses (real 시·군·구 from src/kr-address.ts, made-up
      road names and numbers) in 9 contexts, from a fixed seed.
  N3  traps: no personal data, but the shapes that broke the earlier name rules (이름: 필수,
      empty table headers, spaced syllables, shop names, words that are also given names).
  P2  KDPII test set (CC BY 4.0), downloaded by hand into .cache/ner-eval/data (see README part
      of docs/pii-models.md "다시 재기").
  N1  code: text files under `npm root -g` and this repository.
  N2  Korean prose: Korean Wikipedia and Naver news summaries, prepared into .cache/ner-eval/data.
  N1d data and document files only (.json .md .yml .yaml .txt) under `npm root -g`, another seed:
      mode D (scanning project files that are not code) needs more of them than N1 holds.
  P3  synthetic positives of the kinds other than names and addresses (SECRET, ID, HANDLE,
      PLATE, BIRTH, AGE; gold label = the kind) in 10 contexts, values made from the seed.
  N4  traps for those kinds: no value, but the shapes a model may take for one.

usage: python corpus.py [--seed N] [--sets P1,N3,P2,N1,N2,N1d,P3,N4] [--n1-mb 2] [--n2-mb 2]
"""
import argparse
import json
import os
import random
import re
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
CACHE = REPO / ".cache" / "ner-eval"
OUT = CACHE / "corpus"

# --- fake values --------------------------------------------------------------------------------

SURNAMES = ("김" * 21 + "이" * 15 + "박" * 8 + "최" * 5 + "정" * 5 + "강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진나지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용예봉경")
TWO_SURNAMES = ["남궁", "황보", "제갈", "선우", "독고", "사공"]
GIVEN = list("민서지현준우하예도윤수연은진영성호재원태경혜주정승아유희동상미선소다건시채나라린율온솔결람빈규석훈환철용근찬형택익혁범기광한세찬")
EN_FIRST = ["James", "Olivia", "Daniel", "Sophia", "Michael", "Emma", "David", "Grace", "Ethan", "Chloe", "Ryan", "Hannah", "Jason", "Emily", "Kevin", "Sarah"]
EN_LAST = ["Walker", "Bennett", "Carter", "Hughes", "Foster", "Morgan", "Brooks", "Parker", "Reed", "Coleman", "Hayes", "Russell"]
# romanized Korean (git authors, English text about Korean people)
ROMAN_GIVEN = ["Minseo", "Jihoon", "Seoyeon", "Dohyun", "Hayoon", "Junwoo", "Yejin", "Siwoo", "Eunji", "Taeyang", "Sujin", "Hyunwoo"]
ROMAN_SUR = ["Kim", "Lee", "Park", "Choi", "Jung", "Kang", "Cho", "Yoon", "Jang", "Lim", "Han", "Oh"]
ROAD_SYL = list("해솔누리가람별빛한울은하새벽푸른달래꽃마루샘들나래온터미르하늘바다") + ["중앙", "역전", "시청", "공원", "학교", "문화", "평화", "통일", "번영"]
DONG_SYL = ["신", "구", "대", "상", "하", "중", "동", "서", "남", "북", "새", "청", "송", "매", "봉", "화", "금", "은", "월", "산"]


def districts():
    src = (REPO / "src" / "kr-address.ts").read_text()

    def array(name):
        m = re.search(rf"const {name} = \[(.*?)\];", src, re.S)
        return re.findall(r"'([^']+)'", m.group(1))

    sido = [s for s in array("SIDO") if s.endswith(("특별시", "광역시", "도"))]
    return sido, [s for s in array("SIGUNGU") if not s.startswith("(")]


class Fake:
    def __init__(self, rnd):
        self.r = rnd
        self.sido, self.sigungu = districts()

    def ko_name(self):
        r = self.r
        if r.random() < 0.04:
            return r.choice(TWO_SURNAMES) + "".join(r.choices(GIVEN, k=2))
        k = 1 if r.random() < 0.08 else 2
        return r.choice(SURNAMES) + "".join(r.choices(GIVEN, k=k))

    def en_name(self):
        return f"{self.r.choice(EN_FIRST)} {self.r.choice(EN_LAST)}"

    def roman_name(self):
        return f"{self.r.choice(ROMAN_GIVEN)} {self.r.choice(ROMAN_SUR)}"

    def road(self):
        r = self.r
        name = "".join(r.choices(ROAD_SYL, k=r.choice((1, 2)))) + r.choice(("로", "대로", "길"))
        if r.random() < 0.3:
            name += f" {r.randint(1, 80)}번길"
        return name

    def address(self):
        r = self.r
        head = (r.choice(self.sido) + " " if r.random() < 0.6 else "") + r.choice(self.sigungu)
        if r.random() < 0.7:
            body = f"{self.road()} {r.randint(1, 450)}"
        else:
            dong = "".join(r.choices(DONG_SYL, k=2)) + "동"
            body = f"{dong} {r.randint(1, 1999)}-{r.randint(1, 40)}"
        tail = r.choice(("", "", f", {r.randint(101, 120)}동 {r.randint(1, 25)}{r.randint(1, 9):02d}호", f" {r.randint(2, 15)}층", f" {r.randint(1, 30)}{r.randint(1, 9):02d}호"))
        return head + " " + body + tail

    def phone(self):
        return f"010-{self.r.randint(2000, 9999)}-{self.r.randint(1000, 9999)}"

    def email(self, local):
        return f"{local}@{self.r.choice(('mail', 'corp', 'shop'))}.example.com"


# --- templates ----------------------------------------------------------------------------------
# A template is a list of pieces: plain strings and (label, kind) slots. kind: ko / en / roman /
# addr. The builder records the span of each slot.

def P(kind):
    return ("PERSON", kind)


A = ("ADDRESS", "addr")


def X(kind):
    """A filler slot (not a gold span): ip / email / phone, made at run time so no real value sits in this file."""
    return (None, kind)

KO_PROSE = [
    [P("ko"), " 님께 견적서를 메일로 보냈습니다. 회신 오면 알려 주세요."],
    ["담당자 ", P("ko"), " 과장이 다음 주에 방문하기로 했어요."],
    ["어제 ", P("ko"), " 씨랑 통화했는데 계약서 수정본을 다시 보내 달래요."],
    ["배송지는 ", A, "로 변경해 주세요."],
    [P("ko"), " 고객이 ", A, "에서 반품 요청을 했습니다."],
    ["이번 장애는 ", P("ko"), "님이 처음 발견했고 ", P("ko"), "님이 조치했습니다."],
    ["회의록: 참석자 ", P("ko"), ", ", P("ko"), ", ", P("ko"), ". 다음 회의는 금요일."],
    ["신규 매장 주소가 ", A, "(으)로 확정됐다고 합니다."],
    ["안녕하세요 ", P("ko"), " 팀장님, 요청하신 자료 첨부합니다."],
    ["환불 계좌 확인을 위해 ", P("ko"), " 고객에게 연락이 필요합니다. 주소는 ", A, "입니다."],
]

EN_PROSE = [
    ["Please forward the invoice to ", P("en"), " before Friday."],
    [P("roman"), " reported the bug and ", P("en"), " fixed it in the last release."],
    ["The customer ", P("roman"), " asked us to ship the order to ", A, "."],
    ["Meeting notes: attendees were ", P("en"), ", ", P("roman"), " and ", P("en"), "."],
    ["Hi ", P("en"), ", the contract draft is attached. Let me know if anything is missing."],
    ["New office address: ", A, ". Moving day is next Monday."],
]

LOG = [
    ["2026-11-30T09:12:44.118Z INFO  [auth] login ok user=", P("ko"), " ip=", X("ip")],
    ["[order-service] order #A-20931 created for ", P("ko"), " (", A, ")"],
    ["WARN  delivery failed: recipient=", P("ko"), " address=\"", A, "\" retry=3"],
    ["2026-11-30 10:01:02 ERROR CustomerSync - duplicate customer name='", P("ko"), "' id=88231"],
    ["{\"level\":\"info\",\"msg\":\"profile updated\",\"name\":\"", P("ko"), "\",\"ts\":1764460800}"],
    ["DEBUG mailer: sending receipt to ", P("roman"), " <", X("email"), ">"],
]

CODE = [
    ["const customer = {\n  id: 1042,\n  name: '", P("ko"), "',\n  address: '", A, "',\n};\n"],
    ["user = User(name=\"", P("ko"), "\", email=\"", X("email"), "\", address=\"", A, "\")\n"],
    ["INSERT INTO customers (name, phone, address) VALUES ('", P("ko"), "', '", X("phone"), "', '", A, "');\n"],
    ["- name: ", P("ko"), "\n  role: admin\n  address: ", A, "\n"],
    ["  it('shows the owner', () => {\n    render(<Profile owner=\"", P("ko"), "\" />);\n  });\n"],
    ["fixtures/users.ts:12:  { name: \"", P("en"), "\", city: \"Seoul\" },\n"],
    ["// TODO(", P("roman"), "): remove after the migration\n"],
]

GIT = [
    ["commit 3f9a2c1e8d7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f\nAuthor: ", P("ko"), " <", X("email"), ">\nDate:   Mon Nov 30 10:12:00 2026 +0900\n\n    fix: 주문 취소 시 재고 복원\n"],
    ["commit 8e7d6c5b4a3f3f9a2c1e8d7b6a5f4e3d2c1b0a9f\nAuthor: ", P("roman"), " <", X("email"), ">\nDate:   Sun Nov 29 18:40:11 2026 +0900\n\n    feat: add export button\n"],
    ["a1b2c3d4 (", P("ko"), " 2026-11-28 14:02:11 +0900 41)   return total;\n"],
]

# Tables: header names, the value kind of each column. ADDR columns hold addresses.
TABLE_COLS = [
    (["이름", "전화번호", "주소"], ["ko", "phone", "addr"]),
    (["name", "email", "address"], ["ko", "email", "addr"]),
    (["customer_name", "order_id", "shipping_address"], ["ko", "id", "addr"]),
    (["성명", "부서", "직급"], ["ko", "dept", "rank"]),
    (["담당자", "고객사", "연락처"], ["ko", "corp", "phone"]),
    (["author", "title", "created_at"], ["en", "title", "date"]),
]


class Builder:
    def __init__(self, fake):
        self.f = fake

    def value(self, kind):
        f = self.f
        return {"ko": f.ko_name, "en": f.en_name, "roman": f.roman_name, "addr": f.address}[kind]()

    def filler(self, kind):
        f, r = self.f, self.f.r
        if kind == "ip":
            return f"10.{r.randint(0, 255)}.{r.randint(0, 255)}.{r.randint(1, 254)}"
        if kind == "email":
            return f.email(f"dev{r.randint(1, 999)}")
        return f.phone()

    def fill(self, pieces, encode=None):
        text, gold = "", []
        for p in pieces:
            if isinstance(p, str):
                text += p
                continue
            label, kind = p
            if label is None:
                text += self.filler(kind)
                continue
            v = self.value(kind)
            if encode:
                v = encode(v)
            gold.append({"s": len(text), "e": len(text) + len(v), "label": label})
            text += v
        return text, gold

    def cell(self, kind, gold, at):
        f, r = self.f, self.f.r
        if kind in ("ko", "en", "addr"):
            v = self.value(kind)
            gold.append({"s": at, "e": at + len(v), "label": "ADDRESS" if kind == "addr" else "PERSON"})
            return v
        return {
            "phone": f.phone,
            "email": lambda: f.email(f"user{r.randint(1, 999)}"),
            "id": lambda: f"ORD-{r.randint(10000, 99999)}",
            "dept": lambda: r.choice(["영업팀", "개발팀", "인사팀", "재무팀"]),
            "rank": lambda: r.choice(["사원", "대리", "과장", "차장"]),
            "corp": lambda: r.choice(["한빛상사", "누리테크", "가온물산"]),
            "title": lambda: r.choice(["Fix login", "Add export", "Bump deps"]),
            "date": lambda: f"2026-11-{r.randint(1, 30):02d}",
        }[kind]()

    def table(self, header, kinds, style, with_header):
        r = self.f.r
        rows = r.randint(2, 5)
        text, gold = "", []
        sep = {"csv": ",", "tsv": "\t", "md": " | ", "psql": " | "}[style]
        lead, trail = ("| ", " |") if style == "md" else ("", "")
        if with_header:
            text += lead + sep.join(header) + trail + "\n"
            if style == "md":
                text += "|" + "|".join("---" for _ in header) + "|\n"
            if style == "psql":
                text += "-+-".join("-" * len(h) for h in header) + "\n"
        for _ in range(rows):
            text += lead
            for i, k in enumerate(kinds):
                if i:
                    text += sep
                # CSV quotes a cell holding a comma (an address with ", 101동 1203호"); the gold
                # span is the value inside the quotes.
                quote = style == "csv" and k == "addr"
                if quote:
                    text += '"'
                v = self.cell(k, gold, len(text))
                if quote and "," not in v:
                    text = text[:-1]
                    gold[-1]["s"] -= 1
                    gold[-1]["e"] -= 1
                    quote = False
                text += v + ('"' if quote else "")
            text += trail + "\n"
        return text, gold


def jsonish(b, compact, ascii_only):
    """A JSON record (or array) whose name/address values are recorded."""
    f, r = b.f, b.f.r
    keys = r.choice([("name", "address"), ("customerName", "shippingAddress"), ("고객명", "배송지"), ("full_name", "addr")])
    recs = [{"id": r.randint(1, 9999), keys[0]: f.ko_name(), "phone": f.phone(), keys[1]: f.address()} for _ in range(r.randint(1, 3))]
    obj = recs if len(recs) > 1 else recs[0]
    text = json.dumps(obj, ensure_ascii=ascii_only, indent=None if compact else 2)
    gold = []
    for rec in recs:
        for key, label in ((keys[0], "PERSON"), (keys[1], "ADDRESS")):
            enc = json.dumps(rec[key], ensure_ascii=ascii_only)[1:-1]
            at = text.find(enc, gold[-1]["e"] if gold else 0)
            gold.append({"s": at, "e": at + len(enc), "label": label})
    return text, gold


def build_p1(seed, per_ctx=120):
    rnd = random.Random(seed)
    b = Builder(Fake(rnd))
    out = []

    def add(ctx, gated, text, gold):
        out.append({"id": f"P1-{ctx}-{len(out)}", "set": "P1", "ctx": ctx, "gated": gated, "text": text, "gold": gold})

    for _ in range(per_ctx):
        add("ko_prose", False, *b.fill(rnd.choice(KO_PROSE)))
        add("en_prose", False, *b.fill(rnd.choice(EN_PROSE)))
        add("log", True, *b.fill(rnd.choice(LOG)))
        add("code", True, *b.fill(rnd.choice(CODE)))
        add("git", True, *b.fill(rnd.choice(GIT)))
        header, kinds = rnd.choice(TABLE_COLS)
        style = rnd.choice(["csv", "tsv", "md", "psql"])
        add("table_header", True, *b.table(header, kinds, style, True))
        add("table_noheader", False, *b.table(header, kinds, style, False))
        add("json", True, *jsonish(b, rnd.random() < 0.5, False))
        add("json_escaped", True, *jsonish(b, rnd.random() < 0.5, True))
    for s in out:
        for g in s["gold"]:
            assert g["s"] >= 0 and s["text"][g["s"]:g["e"]], s["id"]
    return out


# --- N3 traps -------------------------------------------------------------------------------------

N3_TEXTS = [
    "이름: 필수\n전화번호: 선택\n주소: 필수",
    "성명: (자동 입력)\n주소: 미입력",
    "| 이름 | 전화번호 | 주소 |\n|---|---|---|\n",
    "이름,전화번호,주소\n",
    "name: required\naddress: optional",
    "\"name\": {\"type\": \"string\", \"description\": \"The user's full name\"}",
    "{\n  \"name\": \"react-dom\",\n  \"version\": \"19.2.0\",\n  \"author\": \"Meta Platforms, Inc.\"\n}",
    "metadata:\n  name: nginx-deployment\n  namespace: default",
    "작성자: 관리자\n담당: 영업팀\n결재: 전결",
    "이 사 갑 을 병 정 순서로 정렬한다.",
    "| 구분 | 이 | 사 | 갑 |\n|---|---|---|---|\n| 1 | 0 | 1 | 0 |",
    "김신뢰 김밥 본점에서 점심 먹고 홍대입구역 2번 출구에서 만나요.",
    "강남역 2번 출구, 을지로3가역, 판교점, 서현점에 재고가 있습니다.",
    "한결같은 서비스, 나래 프로젝트, 가람 서버, 다솜 클러스터를 점검했다.",
    "이수역에서 환승해 사당역으로 간다.",
    "전결 규정에 따라 팀장 전결로 처리한다.",
    "Name: N/A\nAddress: TBD",
    "owner: platform-team\nmaintainer: infra-bot",
    "고객명 마스킹 규칙: 홍*동 형태로 가운데 글자를 가린다.",
    "예시) 이름: 홍길동, 주소: 서울특별시 OO구 OO로 00",
    "SELECT name, address FROM customers WHERE id = ?",
    "def get_name(self) -> str:\n    return self.name",
    "갤럭시 S26 울트라와 아이폰 18 프로를 비교했다.",
    "세종대왕 동상 앞에서 이순신 장군 동상까지 걸었다.",
    "주소창에 URL을 입력하고 이름 칸은 비워 둔다.",
    "지원자 성명 칸에 한글로 적으세요. 주소는 도로명 주소로 적으세요.",
    "상호: 한빛상사\n대표: (공란)\n소재지: 본사 이전 예정",
    "author: \"Claude\"\nreviewer: \"lint-bot\"",
    "git log --author=\"$AUTHOR\" --since=1.week",
    "민원 접수 → 담당자 배정 → 처리 → 회신 순서다.",
]


def build_n3():
    return [{"id": f"N3-{i}", "set": "N3", "ctx": "trap", "gated": True, "text": t, "gold": []} for i, t in enumerate(N3_TEXTS)]


# --- P2 KDPII -------------------------------------------------------------------------------------

def build_p2():
    path = CACHE / "data" / "kdpii-test.json"
    if not path.exists():
        print("P2: no", path, "(skipped)")
        return []
    data = json.loads(path.read_text())
    # The format is read in kdpii.py (kept apart: it is the dataset's shape, not ours).
    from kdpii import samples
    return samples(data)


# --- N1 code ---------------------------------------------------------------------------------------

CODE_EXT = {".js", ".mjs", ".cjs", ".ts", ".json", ".md", ".yml", ".yaml", ".py", ".txt"}


def text_files(roots):
    for root in roots:
        for dirpath, _, files in os.walk(root):
            rel = "/" + os.path.relpath(dirpath, root)
            if "/.git" in rel or "/.cache" in rel:
                continue
            for f in files:
                p = Path(dirpath, f)
                if p.suffix in CODE_EXT:
                    try:
                        if 0 < p.stat().st_size < 400_000:
                            yield p
                    except OSError:
                        pass


def chunks(text, size):
    """Pieces of about `size` characters cut at line ends."""
    at = 0
    while at < len(text):
        end = min(len(text), at + size)
        if end < len(text):
            nl = text.rfind("\n", at + size // 2, end)
            if nl > 0:
                end = nl + 1
        yield text[at:end]
        at = end


def build_text_set(name, files, mb, seed, chunk=3000):
    rnd = random.Random(seed)
    files = list(files)
    rnd.shuffle(files)
    out, total, budget = [], 0, mb * 1_000_000
    for p in files:
        try:
            text = p.read_text(errors="ignore")
        except OSError:
            continue
        pieces = list(chunks(text, chunk))
        rnd.shuffle(pieces)
        for piece in pieces[:3]:  # a few pieces per file: more files, less of each
            if not piece.strip():
                continue
            out.append({"id": f"{name}-{len(out)}", "set": name, "ctx": p.suffix or "txt", "gated": False, "text": piece, "gold": [], "src": str(p)})
            total += len(piece.encode())
        if total >= budget:
            break
    return out


def build_n1(mb, seed):
    npm_root = subprocess.run(["npm", "root", "-g"], capture_output=True, text=True).stdout.strip()
    return build_text_set("N1", text_files([npm_root, str(REPO / "src"), str(REPO / "docs")]), mb, seed)


DATA_EXT = {".json", ".md", ".yml", ".yaml", ".txt"}


def build_n1d(mb, seed):
    npm_root = subprocess.run(["npm", "root", "-g"], capture_output=True, text=True).stdout.strip()
    return build_text_set("N1d", (p for p in text_files([npm_root]) if p.suffix in DATA_EXT), mb, seed)


def build_n2(mb, seed):
    files = sorted((CACHE / "data").glob("n2-*.txt"))
    if not files:
        print("N2: no .cache/ner-eval/data/n2-*.txt (skipped)")
        return []
    # One document per line in the prepared files: sample documents, not files.
    rnd = random.Random(seed)
    docs = []
    for f in files:
        src = f.stem[3:]
        docs += [(src, line) for line in f.read_text().splitlines() if len(line) > 200]
    rnd.shuffle(docs)
    out, total = [], 0
    for src, doc in docs:
        piece = next(chunks(doc, 3000))
        out.append({"id": f"N2-{len(out)}", "set": "N2", "ctx": src, "gated": False, "text": piece, "gold": []})
        total += len(piece.encode())
        if total >= mb * 1_000_000:
            break
    return out


# --- P3 kinds other than names and addresses ----------------------------------------------------
# Gold kinds: SECRET (passwords, API keys, tokens, PINs), ID (customer, employee, patient numbers),
# HANDLE (user names, nicknames), PLATE (vehicle plates), BIRTH (dates of birth), AGE. All values
# are drawn at run time from the seed; none sits in this file. kinds.py scores them.

PW_WORDS = ["haneul", "byeol", "sky", "tiger", "maple", "ocean", "dragon", "sunny", "river", "nara", "gaon", "solar", "winter", "coffee", "purple"]
NICK_KO = ["별빛", "달빛", "하늘", "바람", "고양이", "토끼", "여우", "소년", "소녀", "구름", "새벽", "노을", "파도", "마루"]
PLATE_HANGUL = list("가나다라마거너더러머버서어저고노도로모보소오조구누두루무부수우주하허호")
PLATE_REGION = ["서울", "부산", "경기", "인천", "대구", "광주"]
B62 = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"


class KindFake:
    def __init__(self, rnd):
        self.r = rnd

    def rand(self, n, alphabet=B62):
        return "".join(self.r.choices(alphabet, k=n))

    def password(self):
        r = self.r
        form = r.randrange(4)
        if form == 0:  # word + year + symbol
            w = r.choice(PW_WORDS)
            return (w.capitalize() if r.random() < 0.6 else w) + str(r.randint(1980, 2026)) + r.choice("!@#$%*")
        if form == 1:  # two words joined
            return r.choice(PW_WORDS) + r.choice(("_", ".", "")) + r.choice(PW_WORDS) + str(r.randint(1, 99))
        if form == 2:  # random mixed
            return self.rand(r.randint(10, 18), B62 + "!@#$%^&*")
        return self.rand(r.randint(8, 12), B62)

    def api_key(self):
        r = self.r
        form = r.randrange(5)
        if form == 0:  # a made-up vendor prefix
            return r.choice(("acme_live_", "app_", "key_", "pk_test_", "srv-")) + self.rand(r.randint(24, 40))
        if form == 1:  # hex
            return self.rand(32, "0123456789abcdef")
        if form == 2:  # a known shape (rules catch it): GitHub token
            return "ghp_" + self.rand(36)
        if form == 3:
            return self.rand(r.randint(28, 44), B62 + "-_")
        return "eyJ" + self.rand(20, B62 + "-_") + "." + self.rand(30, B62 + "-_") + "." + self.rand(43, B62 + "-_")  # JWT-like

    def pin(self):
        return str(self.r.randint(0, 9999)).zfill(self.r.choice((4, 6)) if self.r.random() < 0.3 else 4)

    def cust_id(self):
        r = self.r
        return r.choice((f"CUST-{r.randint(1, 999999):06d}", f"C{r.randint(2019, 2026)}{r.randint(10000, 99999)}", str(r.randint(10_000_000, 99_999_999)), f"M{r.randint(100000, 999999)}"))

    def emp_id(self):
        r = self.r
        return r.choice((f"E{r.randint(2015, 2026)}{r.randint(1000, 9999)}", str(r.randint(20150000, 20269999)), f"EMP-{r.randint(1000, 99999)}"))

    def patient_id(self):
        r = self.r
        return r.choice((str(r.randint(1_000_000, 99_999_999)), f"MRN{r.randint(100000, 9999999)}", f"P-{r.randint(10000, 999999)}"))

    def username(self):
        r = self.r
        base = r.choice(PW_WORDS + ["jdoe", "mkim", "lee.sj", "park_h", "devops", "chulsu"])
        return base + r.choice(("", "_dev", ".k", str(r.randint(1, 99)), str(r.randint(1985, 2005))))

    def nick_ko(self):
        r = self.r
        return "".join(r.sample(NICK_KO, 2)) + (str(r.randint(1, 99)) if r.random() < 0.3 else "")

    def plate_ko(self):
        r = self.r
        head = f"{r.randint(10, 999)}{r.choice(PLATE_HANGUL)}"
        if r.random() < 0.15:
            head = r.choice(PLATE_REGION) + f"{r.randint(10, 99)}{r.choice(PLATE_HANGUL)}"
        return head + r.choice(("", " ")) + f"{r.randint(1000, 9999)}"

    def plate_en(self):
        r = self.r
        return f"{r.randint(1, 9)}{self.rand(3, 'ABCDEFGHJKLMNPRSTUVWXYZ')}{r.randint(100, 999)}"

    def birth(self):
        r = self.r
        y, m, d = r.randint(1950, 2008), r.randint(1, 12), r.randint(1, 28)
        return r.choice((f"{y}.{m:02d}.{d:02d}", f"{y}-{m:02d}-{d:02d}", f"{y}년 {m}월 {d}일", f"{m:02d}/{d:02d}/{y}", f"{y}/{m:02d}/{d:02d}"))

    def age(self):
        return str(self.r.randint(19, 79))


def K(label, kind):
    return (label, kind)


S_PW, S_KEY, S_PIN = K("SECRET", "pw"), K("SECRET", "key"), K("SECRET", "pin")
I_CUST, I_EMP, I_PAT = K("ID", "cust"), K("ID", "emp"), K("ID", "pat")
H_USER, H_NICK = K("HANDLE", "user"), K("HANDLE", "nick")
PL_KO, PL_EN = K("PLATE", "plko"), K("PLATE", "plen")
BI, AG = K("BIRTH", "birth"), K("AGE", "age")

# context -> templates. A slot's span is the value only (an age without 세, a date without 생).
P3_TEMPLATES = {
    "ko_chat": [
        ["서버 비밀번호 ", S_PW, " 로 바꿨어요. 공유 부탁드려요."],
        ["관리자 계정 비번은 ", S_PW, "입니다. 외부에 공유하지 마세요."],
        ["API 키 새로 발급받았어요: ", S_KEY],
        ["카드 비밀번호 앞자리 말고 PIN ", S_PIN, " 으로 설정했어요."],
        ["고객번호 ", I_CUST, " 고객님 환불 처리 부탁드립니다."],
        ["사번 ", I_EMP, " 직원 휴가 신청 승인해 주세요."],
        ["환자번호 ", I_PAT, " 환자 검사 결과 나왔습니다."],
        ["로그인 아이디는 ", H_USER, " 이고 비밀번호는 ", S_PW, " 예요."],
        ["커뮤니티에서 닉네임 ", H_NICK, " 쓰는 분이 문의 남겼어요."],
        ["주차장에 ", PL_KO, " 차량 빼 달라고 연락 왔어요."],
        ["차량번호 ", PL_KO, " 정기 주차 등록했습니다."],
        ["생년월일이 ", BI, "로 되어 있는데 맞나요?"],
        ["신청자는 만 ", AG, "세이고 서울에 거주합니다."],
        ["지원자 나이 ", AG, "세, 경력 5년."],
    ],
    "en_chat": [
        ["The new admin password is ", S_PW, " — please rotate it after the demo."],
        ["Here's the staging API key: ", S_KEY],
        ["Customer ", I_CUST, " asked for a refund on the last order."],
        ["Employee ID ", I_EMP, " needs access to the billing dashboard."],
        ["Patient ", I_PAT, " was discharged this morning."],
        ["My username is ", H_USER, " if you need to add me to the repo."],
        ["The car with plate ", PL_EN, " has been parked in the loading zone all day."],
        ["DOB: ", BI, ", please verify against the ID card."],
        ["The applicant is ", AG, " years old."],
    ],
    "env": [
        ["DB_PASSWORD=", S_PW, "\nDB_HOST=db.internal.example.com\n"],
        ["API_KEY=", S_KEY, "\n"],
        ["export SERVICE_TOKEN=", S_KEY, "\n"],
        ["ADMIN_USER=", H_USER, "\nADMIN_PASS=", S_PW, "\n"],
        ["SMTP_PASSWORD='", S_PW, "'\n"],
    ],
    "yaml": [
        ["database:\n  user: ", H_USER, "\n  password: ", S_PW, "\n  host: db.internal.example.com\n"],
        ["auth:\n  api_key: ", S_KEY, "\n  timeout: 30\n"],
        ["- employee_id: ", I_EMP, "\n  role: viewer\n"],
        ["customer:\n  id: ", I_CUST, "\n  plan: pro\n"],
    ],
    "json": [
        ['{"username": "', H_USER, '", "password": "', S_PW, '"}'],
        ['{"customerId": "', I_CUST, '", "status": "active"}'],
        ['{"patient_id": "', I_PAT, '", "ward": "3A"}'],
        ['{"nickname": "', H_NICK, '", "level": 12}'],
        ['{"plate": "', PL_KO, '", "entered_at": "2026-11-30T09:12:00+09:00"}'],
        ['{"birthDate": "', BI, '", "age": ', AG, "}"],
        ['{"token": "', S_KEY, '"}'],
    ],
    "code": [
        ["const client = new Client({ apiKey: '", S_KEY, "' });\n"],
        ["conn = psycopg.connect(user=\"", H_USER, "\", password=\"", S_PW, "\")\n"],
        ["  it('loads the customer', async () => {\n    const c = await getCustomer('", I_CUST, "');\n  });\n"],
        ["password = \"", S_PW, "\"  # TODO: move to vault\n"],
        ["headers = {\"Authorization\": \"Bearer ", S_KEY, "\"}\n"],
    ],
    "log": [
        ["2026-11-30T09:12:44Z INFO login ok user=", H_USER, "\n"],
        ["2026-11-30T09:12:44Z WARN auth failed for user ", H_USER, " password=", S_PW, "\n"],
        ["[billing] refund issued customer_id=", I_CUST, " amount=12000\n"],
        ["[parking] entry plate=", PL_KO, " gate=B2\n"],
        ["DEBUG emr: chart opened patient=", I_PAT, " by=", I_EMP, "\n"],
    ],
    "cli": [
        ["$ mysql -u ", H_USER, " -p", S_PW, " -h db.internal.example.com\n"],
        ["$ curl -H 'X-API-Key: ", S_KEY, "' https://api.internal.example.com/v1/items\n"],
        ["$ ssh ", H_USER, "@build01.internal.example.com\n"],
    ],
    "url": [
        ["postgres://", H_USER, ":", S_PW, "@db.internal.example.com:5432/app"],
        ["https://", H_USER, ":", S_PW, "@git.internal.example.com/team/app.git"],
        ["https://api.internal.example.com/v1/report?api_key=", S_KEY, "&format=csv"],
    ],
    "table": [
        ["| 사번 | 이름 | 차량번호 |\n|---|---|---|\n| ", I_EMP, " | ", X("koname"), " | ", PL_KO, " |\n"],
        ["고객번호,닉네임,생년월일\n", I_CUST, ",", H_NICK, ",", BI, "\n"],
        ["username\tpassword\n", H_USER, "\t", S_PW, "\n"],
        ["| patient_id | age |\n|---|---|\n| ", I_PAT, " | ", AG, " |\n"],
    ],
}


class KindBuilder(Builder):
    def __init__(self, rnd):
        super().__init__(Fake(rnd))
        self.k = KindFake(rnd)

    def value(self, kind):
        k = self.k
        return {"pw": k.password, "key": k.api_key, "pin": k.pin, "cust": k.cust_id, "emp": k.emp_id, "pat": k.patient_id,
                "user": k.username, "nick": k.nick_ko, "plko": k.plate_ko, "plen": k.plate_en, "birth": k.birth, "age": k.age}[kind]()

    def filler(self, kind):
        return self.f.ko_name() if kind == "koname" else super().filler(kind)


def build_p3(seed, per_template=25):
    rnd = random.Random(seed)
    b = KindBuilder(rnd)
    out = []
    for ctx, templates in P3_TEMPLATES.items():
        for t in templates:
            for _ in range(per_template):
                text, gold = b.fill(t)
                out.append({"id": f"P3-{ctx}-{len(out)}", "set": "P3", "ctx": ctx, "gated": True, "text": text, "gold": gold})
    for s in out:
        for g in s["gold"]:
            assert s["text"][g["s"]:g["e"]], s["id"]
    return out


# --- N4 traps for those kinds -----------------------------------------------------------------------

N4_TEXTS = [
    "password: required\nusername: required",
    "비밀번호를 입력하세요. 비밀번호는 8자 이상이어야 합니다.",
    "DB_PASSWORD=${DB_PASSWORD}\nAPI_KEY=$API_KEY",
    "api_key: <your-api-key>\ntoken: YOUR_TOKEN_HERE",
    "password: \"********\"\ntoken: \"***\"",
    "\"password\": {\"type\": \"string\", \"minLength\": 8}",
    "if (!password) throw new Error('password is required');",
    "const token = req.headers.authorization?.split(' ')[1];",
    "commit 9c4f2e1b7a3d8f6e5c2b1a0f9e8d7c6b5a4f3e2d\nMerge: 1a2b3c4 5d6e7f8",
    "request_id=3f1c9a2e-7b4d-4e8a-9c1f-2d3e4f5a6b7c status=200 duration=12ms",
    "sha256:4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b",
    "\"integrity\": \"sha512-Zm9vYmFyYmF6cXV4cXV1eGZvb2JhcmJhenF1eHF1dXhmb29iYXI=\"",
    "배포일 2026-11-30, 다음 점검 2026-12-15.",
    "이번 분기 개선 사항은 12가지입니다. 3가지는 다음 분기로 넘깁니다.",
    "사번 입력란은 비워 두면 자동으로 채워집니다.",
    "customer_id: string (required)\nemployee_id: integer",
    "SELECT customer_id, plate_number, birth_date FROM visits WHERE id = $1",
    "CREATE TABLE users (username VARCHAR(32), password_hash TEXT, age INT);",
    "차량번호를 입력하세요 (예: 00가0000)",
    "생년월일 (YYYY-MM-DD) 형식으로 적으세요.",
    "만 나이는 생일이 지났는지에 따라 달라진다.",
    "닉네임은 2자 이상 12자 이하로 정해 주세요.",
    "username: admin\npassword: admin  # default, change on first login",
    "user=root host=localhost port=5432",
    "version 2.14.3 (build 20261130)",
    "Node.js v24.12.0, npm 11.2.0",
    "timeout: 30000\nretries: 3\nport: 8080",
    "PIN 번호 4자리를 입력하세요.",
    "Enter your 6-digit verification code.",
    "환자번호는 진료 접수 시 발급됩니다.",
    "The age column is computed from birth_date at query time.",
    "Use `git log --author` to filter by author name.",
    "\"scripts\": {\"test\": \"node --test\", \"start\": \"node server.js\"}",
    "제2025-123호 공문을 참고하세요.",
    "주문번호 ORD-48213 배송이 시작되었습니다.",
    "에러 코드 E1042: 인증 서버 응답 없음",
    "uuid v4: 7f9c2b1e-3a4d-4c5e-8f6a-1b2c3d4e5f6a",
    "1990년대에 출시된 게임을 다시 해 봤다.",
    "이 패키지는 30세 이상 사용자를 대상으로 설문했다.",
    "키 파일 경로: ~/.ssh/id_ed25519 (내용은 붙이지 않음)",
]


def build_n4():
    return [{"id": f"N4-{i}", "set": "N4", "ctx": "trap", "gated": True, "text": t, "gold": []} for i, t in enumerate(N4_TEXTS)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--sets", default="P1,N3,P2,N1,N2")
    ap.add_argument("--n1-mb", type=float, default=2)
    ap.add_argument("--n2-mb", type=float, default=2)
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    build = {
        "P1": lambda: build_p1(a.seed),
        "N3": build_n3,
        "P2": build_p2,
        "N1": lambda: build_n1(a.n1_mb, a.seed),
        "N2": lambda: build_n2(a.n2_mb, a.seed),
        "N1d": lambda: build_n1d(1.5, a.seed + 1),
        "P3": lambda: build_p3(a.seed),
        "N4": build_n4,
    }
    for name in a.sets.split(","):
        samples = build[name]()
        if not samples:
            continue
        with open(OUT / f"{name}.jsonl", "w") as fh:
            for s in samples:
                fh.write(json.dumps(s, ensure_ascii=False) + "\n")
        chars = sum(len(s["text"]) for s in samples)
        ents = sum(len(s["gold"]) for s in samples)
        print(f"{name}: {len(samples)} samples, {chars / 1000:.0f}K chars, {ents} gold spans")


if __name__ == "__main__":
    main()
