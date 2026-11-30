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

usage: python corpus.py [--seed N] [--sets P1,N3,P2,N1,N2] [--n1-mb 2] [--n2-mb 2]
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
