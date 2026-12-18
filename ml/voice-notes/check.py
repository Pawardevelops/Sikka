"""Checks handwritten voice-note data. Usage: python ml/voice-notes/check.py
Exit code 1 if any ERROR. WARN lines are worth a look but may be fine."""
import json, re, sys, glob, os

sys.stdout.reconfigure(encoding="utf-8")
CATS = {"groceries", "dining", "transport", "shopping", "entertainment", "utilities", "health", "other"}
WORDY = re.compile(r"[a-zऀ-ॿ]*(sau|hazaa?r|hajar|lakh|hundred|thousand|सौ|हज़ार|हजार|लाख|dedh|dhai|sava|saade|"
                   r"twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|bees|tees|chalis|pachas|k\b)", re.I)
here = os.path.dirname(os.path.abspath(__file__))
files = sorted(glob.glob(os.path.join(here, "data", "handwritten", "batch_*.jsonl")))
errors = warns = total = 0
seen = {}


def err(f, n, msg):
    global errors
    errors += 1
    print(f"ERROR {os.path.basename(f)}:{n} {msg}")


def warn(f, n, msg):
    global warns
    warns += 1
    print(f"WARN  {os.path.basename(f)}:{n} {msg}")


for f in files:
    lines = [l for l in open(f, encoding="utf-8").read().splitlines() if l.strip()]
    if len(lines) != 100:
        warn(f, 0, f"{len(lines)} lines, expected 100")
    for n, line in enumerate(lines, 1):
        total += 1
        try:
            ex = json.loads(line)
        except Exception as e:
            err(f, n, f"bad JSON: {e}")
            continue
        note, ans = ex.get("note"), ex.get("answer")
        if not isinstance(ex.get("merchant"), str) or not isinstance(ex.get("total"), (int, float)) or not isinstance(note, str):
            err(f, n, "merchant/total/note missing or wrong type")
            continue
        if not isinstance(ans, dict) or not isinstance(ans.get("items"), list) or not isinstance(ans.get("note"), str) \
                or not isinstance(ans.get("tags"), list):
            err(f, n, "answer must have items[], note, tags[]")
            continue
        key = note.strip().lower()
        if key in seen:
            err(f, n, f"duplicate note (also {seen[key]})")
        seen[key] = f"{os.path.basename(f)}:{n}"
        digits = {float(d.replace(",", "")) for d in re.findall(r"\d[\d,]*(?:\.\d+)?", note)}
        wordy = bool(WORDY.search(note.lower()))
        for it in ans["items"]:
            if not isinstance(it, dict) or not isinstance(it.get("name"), str) or not it.get("name").strip():
                err(f, n, f"bad item {it}")
                continue
            if it.get("category") not in CATS:
                err(f, n, f"bad category {it.get('category')!r}")
            a = it.get("amount")
            if a is not None and not isinstance(a, (int, float)):
                err(f, n, f"amount not a number: {a!r}")
            elif a is not None:
                if a <= 0:
                    err(f, n, f"amount {a} <= 0")
                elif it["name"].strip().lower() == ex["merchant"].strip().lower():
                    err(f, n, "merchant used as item")
                elif a not in digits and not wordy and not any(abs(a - d * 1000) < 1e-6 for d in digits):
                    err(f, n, f"amount {a} for {it['name']!r} not found in note")
        if all(it.get("amount") is None for it in ans["items"] if isinstance(it, dict)) and ans["items"] and (digits or wordy):
            warn(f, n, "note has numbers but every item amount is null")
        if not all(isinstance(t, str) and t == t.lower() for t in ans["tags"]):
            err(f, n, "tags must be lowercase strings")

print(f"\n{len(files)} batch files, {total} notes, {errors} errors, {warns} warnings")
sys.exit(1 if errors else 0)
