#!/usr/bin/env python3
"""Build web/syllabus.json from RVCE's scheme and syllabus books.

    for b in fy cs2 cd2 ci2 cy2 cs4; do pdftotext -layout $b.pdf books/$b.txt; done
    python3 tools/extract_syllabus.py books [web/syllabus.json]

fy   semesters I and II, all programs (2025 scheme)
cs2 cd2 ci2 cy2   semesters III and IV of CS, CD, CI and CY (2025 scheme)
cs4  semesters VII and VIII of CS (2022 scheme)

Every sentence in the output comes from the books. The script only finds the
sections, joins wrapped lines and leaves out page footers, the generic marking
rubrics and web links. Text the PDF stores in a broken Kannada encoding is
left out (those courses carry a "note"). FIXES lists the few manual repairs.
A course printed in several books is taken from one of them ("source") and the
others are named in "alsoIn". Python standard library only.
"""
import json
import os
import re
import sys
import unicodedata

INDEX_PAGE = "https://rvce.edu.in/academics_and_examinations/rvce_scheme_syllabus/"
II_YEAR = "Scheme And Syllabus of III & IV Semester (2025 Scheme)"
SOURCES = {
    "fy": {
        "title": "Scheme And Syllabus Of I & II Semester (2025 Scheme)",
        "edition": "RV College of Engineering, updated 16-10-2025",
        "scheme": "2025",
        "url": "https://oldback.rvce.edu.in/sites/default/files/"
               "First%20year%20scheme%20&%20syllabus%20updated%20as%20on%2016-10-2025_compressed.pdf",
    },
    "cs2": {"title": II_YEAR, "edition": "Computer Science & Engineering, 2026", "scheme": "2025",
            "url": INDEX_PAGE},
    "cd2": {"title": II_YEAR, "edition": "Computer Science & Engineering (Data Science), 2026", "scheme": "2025",
            "url": INDEX_PAGE},
    "ci2": {"title": II_YEAR, "edition": "Computer Science & Engineering (Artificial Intelligence & "
            "Machine Learning), 2026", "scheme": "2025",
            "url": "https://rvce.edu.in/wp-content/uploads/2026/09/CI-II-YEAR-SCHEME-SYLLABUS.pdf"},
    "cy2": {"title": II_YEAR, "edition": "Computer Science & Engineering (Cyber Security), 2026", "scheme": "2025",
            "url": INDEX_PAGE},
    "cs4": {"title": "Scheme And Syllabus Of VII & VIII Semester (2022 Scheme)",
            "edition": "Computer Science & Engineering, 2025", "scheme": "2022",
            "url": "https://rvce.edu.in/wp-content/uploads/2026/02/6.CS-IV-year.pdf"},
}
OWN_BOOK = {"CD": "cd2", "CI": "ci2", "CY": "cy2"}      # whose text wins; otherwise cs2
# The CS book prints the Linux Kernel Architecture syllabus on the page of
# Natural Language Processing; the CY book has the right one.
TEXT_FROM = {"CS248TAD": "cy2"}
# Titles the lists print beside or across their code.
TITLES = {"HS248LB": "National Cadet Corps (NCC)", "HS248LF": "Theatre (Lights Camera Drama)",
          "CS374TFB": "Cyber Security for Industry 4.0"}
ROMAN = ["I", "II", "III", "IV", "V"]
KANNADA = re.compile(r"[\u0c80-\u0cff]")
CODE = re.compile(r"\b[A-Z]{2,3}\d{3}[A-Z]{1,3}\b")
KANNADA_NOTE = ("The book prints this course in Kannada, and that text cannot be "
                "read reliably from the PDF, so it is not shown here.")

# Codes the book misprints on the course page (the index has the right ones).
CODE_TYPOS = {"AI115IA": "AI115AIA"}

# (course, wrong text, right text): layout damage and superscripts, checked
# against the printed page.
FIXES = [
    ("AI115AIA", "2 Edition, No Starch", "2nd Edition, No Starch"),
    ("IS115AID", "Vol 1, 2 Edition, 2002 ,", "Vol 1, 2nd Edition, 2002,"),
    ("IS115AID", "the term 2x4 has", "the term 2x^4 has"),
    ("ME113ATE", "& amp;", "&"),
    # A bold label run into the text after it, and LaTeX source left in print.
    ("ME232TB", "textbfFatigue", "Fatigue"),
    ("ME242TB", "textbfFatigue", "Fatigue"),
    ("ME232TB", "stress.//Strengthening", "stress. Strengthening"),
    ("ME242TB", "stress.//Strengthening", "stress. Strengthening"),
    ("CS235AT", "CPU schedulingCPU", "CPU scheduling: CPU"),
    ("CS235AT", "ManagementAddress", "Management: Address"),
    ("CS235AT", "Virtual memoryDemand", "Virtual memory: Demand"),
    ("CS241AT", "CombinatoricsThe", "Combinatorics: The"),
    ("CS241AT", "LogicBasic", "Logic: Basic"),
    ("CS241AT", "theoryDefinition", "theory: Definition"),
    ("CS241AT", "TheoryElementary", "Theory: Elementary"),
    ("CS248TAA", "theoryIntroduction", "theory: Introduction"),
    ("CS248TAA", "FactorsMin", "Factors: Min"),
    ("CS248TAA", "graphsThe", "graphs: The"),
    ("CS248TAA", "NetworkSemantic", "Network: Semantic"),
    ("CS248TAB", "thefive", "the five"),
    ("CS248TAD", "BasicsThe", "Basics: The"),
    ("CS248TAE", "KernelHistory", "Kernel: History"),
    ("CS248TAE", "ManagementPages", "Management: Pages"),
    ("CS248TAE", "MethodsAtomic", "Methods: Atomic"),
    ("CS248TAE", "ModulesDevice", "Modules: Device"),
    ("CS248TAF", "OR.Linear", "OR. Linear"),
    ("HS248LA", "camp.CIE", "camp. CIE"),
    ("HS248LF", "inform ed", "informed"),
    ("CI234AI", "Challenges and\nOpportunities", "Challenges and Opportunities"),
    ("CI234AI", "Fundamentals Introduction", "Fundamentals: Introduction"),
    ("CI234AI", "Embedded Architecture Computer", "Embedded Architecture: Computer"),
    ("CI344AI", "LABORATORY COMPONENT The", "The"),
    ("CM375TGE", "1\nNMR spectroscopy: H NMR", "NMR spectroscopy: H^1 NMR"),
    ("MA375TGO", "- 2k Factorial designs, 22 Design, 2k Design", "- 2^k Factorial designs, 2^2 Design, 2^k Design"),
    ("CS376SI", "After going through the internship the student will be able to: ", ""),
    ("CS481P", "After going through the major project the student will be able to: ", ""),
    ("CS481P", "sustainability. .", "sustainability."),
    ("CS374TFE", "software[1]defined", "software-defined"),
]
# Lists whose printed items need another split: (course, list, text that
# starts the new item).
SPLITS = [
    ("CI234AI", "lab", "PART B"),
    ("CS372IA", "lab", "PART \u2013 B"),
    ("CS374TFC", "books", "Rajkumar Buyya"),
    ("CS375TGF", "books", "\u201cThe Art of Prompt"),
]
# An item the numbering cut in two: (course, list, start of its second half).
MERGES = [("CS374TFC", "books", "Principles and Paradigms")]
# Total hours that wrap inside their table cell.
HOURS = {"PY211IE": "45L+45EL+30P",
         # printed as "No. of Weeks : 08" and "Hours/Week : 24"
         "CS376SI": "8 weeks", "CS481P": "24 per week"}
# Lab lists with numbered sub-lists: stop looking for items after this many.
LAB_ITEMS = {"CS115BIC": 2}
# Lab lists that print every number on the first line of its item.
LAB_TOP = {"IS115AID"}


# ---------------------------------------------------------------- text helpers

def clean(text):
    text = unicodedata.normalize("NFC", text).replace("\x88", "\u2022").replace("\uf076", "\u2022")
    text = text.replace("\uf0b7", "\u2022").replace("\uf0d8", "\u2022").replace("\u25cf", "\u2022")
    text = text.replace("\u00a0", " ").replace("\u200b", "").replace("\u00ad", "")
    for lig, plain in (("\ufb01", "fi"), ("\ufb02", "fl"), ("\ufb00", "ff"),
                       ("\ufb03", "ffi"), ("\ufb04", "ffl")):
        text = text.replace(lig, plain)
    return re.sub(r"\s+", " ", text).strip()


SOFT = {}       # word counts of the books whose line-end hyphens are typesetting
KEEP = {"system-on", "job-shop", "scikit-learn", "lambda-cuts",
        "landscape-for"}    # hyphenated words no book prints inside a line


def unhyphenate(a, b):
    """Join a word broken over two lines, keeping a hyphen that is its own."""
    left = re.search(r"[A-Za-z]+(?=-$)", a).group(0)
    right = re.match(r"[A-Za-z]+", b).group(0)
    whole, split = (left + right).lower(), (left + "-" + right).lower()
    own = right[0].isupper() or split in KEEP or SOFT.get(split, 0) > SOFT.get(whole, 0)
    if not own and whole not in SOFT:
        GUESSED.add(whole)
    return a + b if own else a[:-1] + b


GUESSED = set()


def glue(a, b):
    """Join two printed lines; a hyphen or slash at the break stays, unspaced."""
    if not a or not b:
        return a or b
    if SOFT and re.search(r"[A-Za-z]-$", a) and re.match(r"[A-Za-z]", b):
        return unhyphenate(a, b)
    if re.search(r"\S[-\u2013/]$", a) and not re.match(r"ISBN|and\b", b):
        return a + b
    return a + " " + b


def join(lines):
    out = ""
    for line in lines:
        out = glue(out, clean(line))
    return out


def paragraphs(lines):
    """Join wrapped lines, starting a new line where the book does: at a bullet,
    or after a line that stops well before the right margin."""
    lines = [l.rstrip() for l in lines if l.strip()]
    if not lines:
        return ""
    width = max(len(l) for l in lines)
    out = []
    for i, line in enumerate(lines):
        text = clean(line)
        text = re.sub(r"^o (?=[A-Z])", "\u2022 ", text)
        text = re.sub(r"^\u2022 (?=Theme:)", "", text)
        used = (len(lines[i - 1]) + 1 + len(text.split()[0])) / width if i else 0
        starts = re.match(r"[A-Z\u201c\u2022(]|\d+\. |[a-z]\) |i+\. ", text)
        heading = (i + 1 < len(lines) and len(line) < width * 0.32 and re.match(r"[A-Z]", text) and
                   not re.search(r"[.,]$", text) and not re.search(r"[,\-\u2013&]$", out[-1] if out else ""))
        labelled = re.match(r"[A-Z][\w &/-]{3,50}: ?[A-Z]", text)
        if (not out or heading or re.match(r"\u2022|Theme:|\d\. [A-Za-z]", text) or
                (starts and used < 0.86) or (labelled and used < 0.97)):
            out.append(text)
        elif (starts and re.search(r"[.:)]$", out[-1]) and
              re.match(r"[A-Z][^.,]{2,60}: ?\S", text) and not re.match(r"ISBN", text)):
            out.append(text)
        else:
            out[-1] = glue(out[-1], text)
    return "\n".join(out)


def split_items(lines, marker, limit=99, top=False):
    """Split a numbered table column into items.

    The PDF centres a number vertically beside its text, so an item can begin
    above its own number. Choose the breaks that keep every number near the
    middle (or the top) of its item and that look like real starts of items.
    """
    marks, text, blank, ends_at, want = [], [], [], [], None
    width = max([len(l.rstrip()) for l in lines] or [0])
    gap = False
    for raw in lines:
        if not raw.strip():
            gap = True
            continue
        body = raw
        m = marker(raw)
        if m and len(marks) < limit:
            number, rest = m
            if want is None and number <= 2 or want is not None and want - 1 <= number <= want:
                marks.append((len(text), bool(rest.strip())))
                want = number + 1
                body = rest
        if body.strip():
            text.append(clean(body))
            blank.append(gap)
            ends_at.append(len(raw.rstrip()) / width)
            gap = False
    if not marks:
        return [join(text)] if text else []

    def start_cost(i):
        if i == 0:
            return 0
        if i >= len(text):
            return 3
        cost = -0.4 if blank[i] else 0
        cost += -1 if ends_at[i - 1] < 0.8 else 0       # a short line usually ends an item
        if re.match(r"[a-z\d(&/\u2022-]|ISBN|Edition|Press|Publication|Education|Limited", text[i]):
            cost += 2
        if not re.search(r"[.)\d]$", text[i - 1]):
            cost += 0.4 if ends_at[i - 1] < 0.8 else 1.5
        if re.search(r"\b([A-Z]|Prof|Dr)\.$", text[i - 1]):
            cost += 2
        if re.search(r"([,\-\u2013&:]|\b(and|of|the|for|in|ISBN|with|to))$", text[i - 1]):
            cost += 2.5
        return cost

    def body_cost(k, start, end):
        at, shared = marks[k]
        above, below = at - start, end - at - (1 if shared else 0)
        if above < 0 or below < 0 or (top and above) or (not shared and above + below == 0):
            return None
        if shared and above == 0:
            return min(below, 0.6)          # number on the first line of the item
        return abs(above - below)

    # best[i] = (cost, starts) with items 0..k-1 covering text[0:i]
    best = {0: (0, [])}
    for k in range(len(marks)):
        nxt = {}
        for start, (cost, starts) in best.items():
            ends = [len(text)] if k == len(marks) - 1 else range(start, len(text) + 1)
            for end in ends:
                c = body_cost(k, start, end)
                if c is None:
                    continue
                total = cost + c + start_cost(start)
                if end not in nxt or total < nxt[end][0]:
                    nxt[end] = (total, starts + [start])
        best = nxt
    if len(text) not in best:
        raise ValueError("cannot split list: %r" % text[:3])
    starts = best[len(text)][1] + [len(text)]
    return [join(text[a:b]) for a, b in zip(starts, starts[1:])]


def number_marker(line):
    m = re.match(r"\s*(\d{1,2})(?:\s*\.(?!\d)\s*|\s+|$)(.*)", line)
    return (int(m.group(1)), m.group(2)) if m else None


def co_marker(line):
    m = re.match(r"\s*CO\s?(\d)\b\s*:?(.*)", line)
    return (int(m.group(1)), m.group(2)) if m else None


# ---------------------------------------------------------------- index

def parse_index(pages):
    """{first code: (all codes, title, printed page)} from the two index pages."""
    entries, pending, current = {}, "", None
    lines = [clean(l) for p in pages for l in p.splitlines() if l.strip()]
    for line in lines[lines.index("No. Course Code Course Title No.") + 1:]:
        if line.isupper() and not CODE.search(line):
            continue
        codes = CODE.findall(line)
        if codes:
            current = codes[0]
            entries[current] = [codes, pending, 0]
            pending = ""
        rest = CODE.sub("", re.sub(r"^\d+\. ?", "", line)).strip(" /")
        page = re.search(r"\b(\d+)$", rest)
        if page and current and not entries[current][2]:
            entries[current][2] = int(page.group(1))
            rest = rest[:page.start()].strip()
        if not codes and re.search(r"(\band|&|Numerical|Computational)$", rest):
            pending = rest
        elif rest:
            entries[current][1] = glue(entries[current][1], rest)
    return {k: (c, t.replace("\u2013", "-").replace("IDEA LAB", "IDEA Lab"), p)
            for k, (c, t, p) in entries.items()}


# ---------------------------------------------------------------- course pages

UNIT = re.compile(r"^\s*(?:Unit|UNIT)\s*[\u2013-]?\s*(IV|V|I{1,3})\b(.*?)\s*(\d+)\s*[Hh](?:ou)?rs?\b\.?\s*$")
KAN_UNIT = re.compile(r"\(Unit\)\s*-\s*[\u0ce7-\u0ceb].*?(\d+)\s*Hrs")
STOP = re.compile(r"\s*(RUBRICS? FOR|Assessment and Evaluation|Scheme of (CIE|Continuous))")
SKIP = re.compile(r"\s*((?:Suggested )?[Ww]eb [Ll]inks|Online links|Online books|Online/NPTEL|Virtual Lab link|Relevant \(MOOC\))")
GUIDE = re.compile(r"\s*GUIDELINES\s*$")
BOOKS = re.compile(r"\s*(Reference [Bb]ooks?|Textbooks)\s*:?\s*$")
COS = re.compile(r".*\bCourse Outcomes\b\s*(:.*)?$")
LAB = re.compile(r"\s*(#\s+)?(Laboratory|LABORATORY) (Experiments|Component|COMPONENT|EXERCISES)\b")
NOISE = re.compile(r"\s*(#|nd|\(?Implement the following in gcc compiler\)?|Part - A and Part.*|"
                   r"Implement the following programs using cc/gcc compiler|Programming Assignments:|PART\s?A)\s*$")


# The 2022 book names these groups in many spellings, or only in its tables.
ELECTIVE = {"374TF": "Professional Core Elective - IV (Group F)", "375TG": "Institutional Elective - II (Group G)"}
CATEGORY = {"271TA": "Common Course", "372IA": "Professional Core Course", "373IA": "Professional Core Course",
            "376SI": "Internship", "481P": "Major Project"}


def parse_head(first, head):
    text = "\n".join(head)
    text = re.sub(r"L ?: ?T ?: ?P", "L:T:P", text.replace("CIE Marks", "CIE").replace("SEE Marks", "SEE"))

    def grab(pattern, default=""):
        m = re.search(pattern, text)
        return clean(m.group(1)) if m else default

    ltp = [int(x) for x in re.search(r"L\s*:\s*T\s*:\s*P\s*:\s*(\d+)\s*:\s*(\d+)\s*:\s*(\d+)", text).groups()]
    stream = grab(r"Stream:\s*(?!ALL\b)(.+)") or grab(r"\(?([Cc]ommon to (?:all|CS) [^\n)]+)")
    if first.startswith("ME112GL"):
        stream = "Common to all Programs"       # from the section heading in the book
    kind = "Internship" if first == "CS376SI" else "Project" if first == "CS481P" else \
        "Lab" if first[-1] == "L" and first[5] != "T" else "Theory+Lab" if first[-2] == "I" else "Theory"
    plus = lambda s: "+".join(re.sub(r"^0+(?=\d)", "", x.strip()) for x in re.sub(r"\.00", "", s).split("+"))
    return {
        "category": grab(r"Category:\s*(?!Inst)(.+)", CATEGORY.get(first[2:]) or ELECTIVE.get(first[2:-1]) or
                         "Course Common to all Programs").replace("Courses", "Course"),
        "stream": stream,
        "type": kind,
        "ltp": ltp,
        "credits": sum(ltp),
        "hours": HOURS.get(first) or grab(r"Total H(?:ou)?rs\s*:\s*(.+?)(?:\s{2,}|$)").replace(" ", ""),
        "cie": plus(grab(r"\bCIE\s*:\s*([\d +]+)Marks")),
        "see": plus(grab(r"\bSEE\s*:\s*([\d +]+)Marks")),
        "seeHours": plus(grab(r"\bSEE(?: [Dd]uration)?\s*:\s*([\d +.]+)\s*H(?:ou)?rs")),
    }


def parse_lab(first, lines):
    if first == "ME111DL":
        return parse_idea_lab(lines)
    part_b = next((i for i, l in enumerate(lines) if re.match(r"\s*PART\s*-?\s*B\s*$", l)), None)
    extra = []
    if part_b is not None:
        extra = ["Part B: " + re.sub(r"(?:^| )o (?=[A-Z])", "; ", join(lines[part_b + 1:])).replace(":;", ":")]
        lines = lines[:part_b]
    items = split_items([l for l in lines if not NOISE.match(l)], number_marker, LAB_ITEMS.get(first, 99), first in LAB_TOP)
    return items + extra


def parse_idea_lab(lines):
    """Five short lists under part headings, each numbered from 1."""
    items, label, block = [], None, []

    def flush():
        if label and block:
            items.extend(label + ": " + x for x in split_items(block, number_marker))

    for line in lines:
        m = re.match(r"\s*(Experiential Learning )?\(?PART-([ABC])\)?", line)
        if m:
            flush()
            block = []
            label = "Part %s%s" % (m.group(2), " (experiential learning)" if m.group(1) else
                                   " (use case)" if m.group(2) == "C" else "")
        else:
            block.append(line)
    flush()
    return items


def parse_course(first, pages, footer):
    lines = []
    for page in pages:
        lines += [l for l in page.splitlines() if not footer.search(l)]
        lines.append("")
    kannada = any(KANNADA.search(l) for l in lines)
    head, units, sections, target = [], [], {"co": [], "books": [], "lab": []}, None
    target = head
    for line in lines:
        unit, kan = UNIT.match(line), KAN_UNIT.search(line)
        if STOP.match(line):
            break
        if unit or kan:
            name = "Unit " + (unit.group(1) if unit else ROMAN[len(units)])
            tail = clean(unit.group(2)).strip(" .:-\u2013") if unit else ""
            if tail:
                name += " " + tail if tail.startswith("(") else " \u2013 " + tail
            units.append([name, (unit.group(3) if unit else kan.group(1)), []])
            target = units[-1][2]
        elif GUIDE.match(line):
            units.append(["Guidelines", "", []])
            target = units[-1][2]
        elif COS.match(line):
            target = sections["co"]
        elif BOOKS.match(line):
            target = sections["books"]
        elif LAB.match(line) or "Microcontroller Interfacing and Programming" in line:
            target = sections["lab"]
        elif SKIP.match(line):
            target = []
        elif KANNADA.search(line) or re.match(r'\s*[."\u201c]?\s*\.?\s*$', line) and kannada:
            # keep a list number that shares its line with Kannada text
            m = re.match(r'\s*(\d\.)\s*["\u201c]?', line)
            if m and target is sections["books"]:
                target.append(m.group(1))
        else:
            target.append(re.sub(r'^(\s*\d\.)\s*"\s*$', r"\1", line) if kannada else line)

    course = parse_head(first, head)
    course["units"] = [{"name": n, "hours": h, "text": paragraphs(t)} for n, h, t in units]
    course["lab"] = parse_lab(first, sections["lab"])
    course["outcomes"] = split_items([l for l in sections["co"] if not NOISE.match(l)], co_marker) if first != "HS112KS" else []
    course["books"] = split_items([l for l in sections["books"] if not NOISE.match(l)], number_marker) \
        if first != "HS112KS" else []
    if kannada:
        course["note"] = KANNADA_NOTE if first == "HS112KS" else \
            "The book repeats each point in Kannada; only its English text is shown here."
    return course


def apply_fixes(first, value):
    if isinstance(value, str):
        for code, wrong, right in FIXES:
            if code == first and wrong in value:
                value = value.replace(wrong, right)
                USED.add((code, wrong))
        return value
    if isinstance(value, list):
        return [apply_fixes(first, v) for v in value]
    if isinstance(value, dict):
        return {k: apply_fixes(first, v) for k, v in value.items()}
    return value


USED = set()


def apply_splits(first, course):
    for code, part, start in SPLITS:
        if code == first:
            items = []
            for item in course[part]:
                at = item.find(start)
                items += [item] if at <= 0 else [item[:at].strip(), item[at:]]
            if len(items) == len(course[part]):
                sys.exit("nothing to split: %s %s" % (code, start))
            course[part] = items
    for code, part, start in MERGES:
        if code == first:
            at = [i for i, item in enumerate(course[part]) if item.startswith(start)][0]
            course[part][at - 1:at + 1] = [" ".join(course[part][at - 1:at + 1])]



# ---------------------------------------------------------------- III and IV semester books
#
# These are typeset with LaTeX: list numbers stand on the first line of their
# item and long words are hyphenated at line ends.

L_UNIT = re.compile(r"\s*Unit ?- ?(IV|V|I{1,3})(?:\s+(\d+)\s+Hours)?\s*$")
L_HEAD = re.compile(r"\s*(Pre ?requisites|Contents?|Innovative Experiments|Guidelines for Design Thinking Lab|"
                    r"Introduction of Physical Education and Sports|Topics for Viva)\s*:?\s*$")
L_LAB = re.compile(r"\s*(Part ?-? ?A\b|LABORATORY COMPONENT)")
L_STOP = re.compile(r"\s*RUBRICS? FOR")


def tidy(text):
    """Put back spaces the typesetting lost after a bold label or a sentence."""
    text = re.sub(r"(?<=[a-z)]):(?=[A-Z])", ": ", text)
    text = re.sub(r"(?<=[a-z)])\.(?=[A-Z][a-z])", ". ", text)
    return re.sub(r" +([,;:])(?= |$)", r"\1", text)


def bullets(text):
    return re.sub(r"\s*\u2022 ?", "\n\u2022 ", text).strip()


def numbered(lines):
    """Blocks of a list: [number or None, text]. Numbers whose dot stands in
    another column than the first one belong to a list inside an item."""
    out, column, want = [], None, None
    for line in lines:
        if not line.strip():
            continue
        m = re.match(r"\s*(\d{1,2})\. ?(?=\S)", line)
        dot = line.index(".") if m else 0
        indent = len(line) - len(line.lstrip())
        if m and (want is None or int(m.group(1)) == want and abs(dot - column) <= 1):
            column, want = dot, int(m.group(1)) + 1
            out.append([want - 1, clean(line[m.end():])])
        elif m and out:
            out[-1][1] += "\n" + clean(line)
        elif re.match(r"\s*[\u2022\x88]", line) and out:
            out[-1][1] += "\n" + clean(line)
        elif re.match(r"\s+\u2013 [A-Z]", line) and out:
            out[-1][1] += "\n" + clean(line)
        elif out and (re.match(r"\s*[a-z]", line) or column is not None and out[-1][0] is not None and indent >= column or
                      out[-1][0] is None and not re.match(r"\s*(Note:|Outcome:|PHASE|PART|Part|Students|Example)", line) and
                      not re.search(r":$", out[-1][1])):
            head, _, last = out[-1][1].rpartition("\n")
            out[-1][1] = (head + "\n" if head else "") + glue(last, clean(line))
        else:
            out.append([None, clean(line)])
    return [[n, tidy(t)] for n, t in out if not re.fullmatch(r"LABORATORY COMPONENT", t)]


def parse_references(lines):
    out = []
    for line in lines:
        m = re.match(r"\s*\[(\d+)\] (.*)", line)
        if m:
            out.append(clean(m.group(2)))
        elif line.strip() and out:
            out[-1] = glue(out[-1], clean(line))
    return [re.sub(r"\bisbn:", "ISBN:", b) for b in out]


def parse_outcomes(lines):
    out = []
    for line in lines:
        m = re.match(r"\s*CO\d ?: ?(.*)", line)
        if m:
            out.append(clean(m.group(1)))
        elif line.strip() and out:
            out[-1] = glue(out[-1], clean(line))
    return out


def parse_latex_course(first, pages, footer):
    lines = [l for page in pages for l in page.splitlines() if not footer.search(l)]
    head, units, lab, cos, books = [], [], [], [], []
    target = head
    for line in lines:
        unit, title = L_UNIT.match(line), L_HEAD.match(line)
        if L_STOP.match(line):
            break
        if unit:
            units.append(["Unit " + unit.group(1), unit.group(2) or "", []])
            target = units[-1][2]
        elif title and target is not lab:
            units.append([re.sub("Pre ?requisites", "Prerequisites", title.group(1).strip()), "", []])
            target = units[-1][2]
        elif L_LAB.match(line) and "(Theory & Practical)" in "".join(head) and target is not cos:
            if target is not lab:
                target = lab
            lab.append(line)
        elif re.match(r"\s*Course Outcomes:", line):
            target = cos
        elif re.match(r"\s*References\s*$", line):
            target = books
        else:
            target.append(line)

    text = "\n".join(head)

    def grab(pattern):
        m = re.search(pattern, text)
        return clean(m.group(1)) if m else ""

    ltp = [int(x) for x in re.search(r"Credit distribution L:T:P\s*:\s*(\d):(\d):(\d)", text).groups()]
    audit = "Bridge Course" in grab(r"Category:\s*(.+)")
    hours = zip(re.search(r"\(L:T:P:S\)\s*:\s*(\d+):(\d+):(\d+):(\d+)", text).groups(), "LTPS")
    marks = lambda s: s.replace(" ", "").strip("\u2014")
    course = {
        "category": grab(r"Category:\s*(.+)"),
        "stream": re.sub(r"(Common to )+", "Common to ", grab(r"\(\s*((?:Common to|Only|All programs).*?)\)")),
        "type": {"Theory": "Theory", "Practical": "Lab", "Theory & Practical": "Theory+Lab"}[
            grab(r"\((Theory|Practical|Theory & Practical)\)")],
        "ltp": ltp,
        "credits": 0 if audit else sum(ltp),
        "hours": "+".join(h + k for h, k in hours if int(h)),
        "cie": marks(grab(r"\bCIE\s*:\s*([\d +]+)Marks")),
        "see": marks(grab(r"\bSEE\s*:\s*([\d +]+)Marks")),
        "seeHours": marks(grab(r"SEE Duration\s*:\s*([\d +.]+)Hours")),
        "units": [{"name": n, "hours": h, "text": unit_text(t)} for n, h, t in units],
        "lab": [t for _, t in numbered(lab)],
        "outcomes": parse_outcomes(cos),
        "books": parse_references(books),
    }
    if audit:
        course["note"] = "Audit course: 0 credits in the scheme table, though the course page prints a total of 2. No SEE."
    return course


def unit_text(lines):
    """Running text, or a numbered list with its numbers kept."""
    if any(re.match(r"\s*\d{1,2}\. ", l) for l in lines):
        text = "\n".join("%d. %s" % (n, t) if n else t for n, t in numbered(lines))
        return re.sub(r"(?<=\.) (?=[23]\. Students)", "\n", text)
    return tidy(bullets(paragraphs(lines)) if any("\x88" in l for l in lines) else paragraphs(lines))


# ---------------------------------------------------------------- books

def table_titles(pages):
    """{code: title} from the course lists in front of a book."""
    titles, last = {}, None
    for line in (clean(l) for p in pages for l in p.splitlines()):
        m = re.match(r"(?:\d+\.? )?([A-Z]{2,3}\d{3}[A-Z]{1,3}) /? ?(.*)", line)
        if m:
            last = {"CS248ATE": "CS248TAE"}.get(m.group(1), m.group(1))     # CY book's list
            titles.setdefault(last, re.sub(r"( /)?( [\d/ -]+)?$", "", m.group(2)))
        elif last and re.match(r"[A-Z][a-z]+$", line) and re.search(r"\b(and|Data)$", titles[last]):
            titles[last] += " " + line
        elif line:
            last = None
    return titles


def read_first_year(pages):
    footer = re.compile(r"\bPage (\d+)\s*$")
    at = next(i for i, p in enumerate(pages) if re.search(r"^\s*INDEX\s*$", p, re.M))
    index = parse_index(pages[at:at + 2])
    starts = [i for i, p in enumerate(pages) if re.search(r"^\s*Course Code\s*:", p, re.M)]
    courses = {}
    for i in starts:
        end = i + 1         # a course runs to the next course or section title page
        while end < len(pages) and end not in starts and footer.search(pages[end].rstrip()):
            end += 1
        first = CODE.search(re.search(r"Course Code\s*:.*", pages[i]).group(0)).group(0)
        first = CODE_TYPOS.get(first, first)
        codes, title, page = index[first]
        printed = int(footer.search(pages[i].rstrip()).group(1))
        if printed != page:
            print("warning: %s is on page %d, index says %d" % (first, printed, page), file=sys.stderr)
        entry = {"title": title}
        entry.update(apply_fixes(first, parse_course(first, pages[i:end], footer)))
        entry["page"] = page            # as printed in the book
        entry["pdfPage"] = i + 1        # for links into the PDF
        for code in codes:
            courses[code] = entry
    return courses, {c for codes, _, _ in index.values() for c in codes}


def read_department(pages, latex):
    """A department's book. Its course lists end where the first course starts."""
    footer = re.compile(r"^\s*Computer Science (?:and|&) Engineering.*?\s(\d+)\s*$")
    starts = [i for i, p in enumerate(pages) if re.search(r"^\s*Course Code\s*:?\s+:?\s*[A-Z]{2,3}\d", p, re.M)
              and re.search(r"^\s*Semester ?[:-]", p, re.M)]
    titles = table_titles(pages[6:7] + pages[9:10] if latex else pages[6:7] + pages[8:9])
    listed = {c for c in titles if not c.endswith("X")}
    titles.update(TITLES)
    courses = {}
    for i in starts:
        end = i + 1
        while end < len(pages) and end not in starts and footer.search(pages[end].rstrip().split("\n")[-1]):
            end += 1
        code = CODE.search(re.search(r"Course Code\s.*", pages[i]).group(0)).group(0)
        entry = {"title": titles[code]}
        parse = parse_latex_course if latex else parse_course
        entry.update(apply_fixes(code, parse(code, pages[i:end], footer)))
        apply_splits(code, entry)
        entry["page"] = int(footer.search(pages[i].rstrip().split("\n")[-1]).group(1))
        entry["pdfPage"] = i + 1
        courses[code] = entry
    return courses, listed


def main():
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    here = os.path.dirname(os.path.abspath(__file__))
    out = sys.argv[2] if len(sys.argv) == 3 else os.path.join(here, "..", "web", "syllabus.json")
    text = {}
    for book in SOURCES:
        with open(os.path.join(sys.argv[1], book + ".txt"), encoding="utf-8") as f:
            text[book] = f.read()

    words = {}
    for book in text:
        for w in re.findall(r"[A-Za-z]+(?:-[A-Za-z]+)*(?![A-Za-z-])", text[book]):
            words[w.lower()] = words.get(w.lower(), 0) + 1

    found, missing = {}, set()
    for book in SOURCES:
        pages, latex = text[book].split("\f"), book.endswith("2")
        SOFT.clear()
        SOFT.update(words if latex else {})
        found[book], listed = read_first_year(pages) if book == "fy" else read_department(pages, latex)
        missing |= listed - set(found[book])

    courses = {}
    for code in [c for book in SOURCES for c in found[book]]:
        books = [b for b in SOURCES if code in found[b]]
        source = next(b for b in (TEXT_FROM.get(code), OWN_BOOK.get(code[:2]), "cs2", books[0]) if b in books)
        entry = courses[code] = dict(found[source][code], source=source, scheme=SOURCES[source]["scheme"])
        if code in TEXT_FROM:
            books = [source]
            entry["note"] = ("The CS book prints another course's syllabus under this title, "
                             "so this text is from the book of Cyber Security.")
        if len(books) > 1:
            entry["alsoIn"] = [b for b in books if b != source]

    unused = {(c, w) for c, w, _ in FIXES} - USED
    if missing or unused:
        sys.exit("not found in the books: %s %s" % (sorted(missing), sorted(unused)))
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"sources": SOURCES, "courses": courses}, f, ensure_ascii=False, indent=1)
        f.write("\n")
    if os.environ.get("SHOW_WORDS"):        # words joined at a line end that no line prints whole
        print(" ".join(sorted(GUESSED)))
    print("%s -> %d course codes in %s" % (", ".join("%s %d" % (b, len(found[b])) for b in SOURCES),
                                           len(courses), os.path.normpath(out)))


if __name__ == "__main__":
    main()
