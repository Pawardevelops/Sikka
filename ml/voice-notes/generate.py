"""
Makes voice-note training examples for Sikka's on-phone model.

Each example is what a person says about ONE payment ("a shirt for 600 and
socks for 400"), in English, Hinglish or Hindi, plus the exact answer the model
must give. The sentence is built from the items, so every answer is correct by
construction: no hand-labelling.

    python -I generate.py                 # 3000 train + 300 test into ./data
    python -I generate.py --train 5000    # more

Output (chat format, one JSON per line):
    {"messages": [{"role": "system", ...}, {"role": "user", ...}, {"role": "assistant", ...}]}
"""
import argparse
import json
import random
from pathlib import Path

HERE = Path(__file__).parent
SYSTEM = (HERE / "system_prompt.txt").read_text(encoding="utf-8").strip()

# ==================== WHAT PEOPLE BUY ====================
# (English name, Hinglish name, Hindi name, Sikka category, (low, high) price, step)
ITEMS = [
    ("shirt", "shirt", "शर्ट", "shopping", (300, 2500), 50),
    ("socks", "mozey", "मोज़े", "shopping", (80, 500), 10),
    ("kurta", "kurta", "कुर्ता", "shopping", (400, 3000), 50),
    ("jeans", "jeans", "जींस", "shopping", (700, 3500), 100),
    ("wallet", "wallet", "बटुआ", "shopping", (300, 1500), 50),
    ("shoes", "joote", "जूते", "shopping", (800, 5000), 100),
    ("earphones", "earphones", "ईयरफोन", "shopping", (300, 3000), 100),
    ("phone cover", "phone cover", "फ़ोन कवर", "shopping", (100, 600), 50),
    ("saree", "saree", "साड़ी", "shopping", (800, 6000), 100),
    ("milk", "doodh", "दूध", "groceries", (30, 140), 2),
    ("vegetables", "sabzi", "सब्ज़ी", "groceries", (40, 400), 10),
    ("atta", "atta", "आटा", "groceries", (150, 600), 10),
    ("rice", "chawal", "चावल", "groceries", (80, 900), 10),
    ("dal", "dal", "दाल", "groceries", (90, 300), 10),
    ("eggs", "ande", "अंडे", "groceries", (60, 180), 6),
    ("bread", "bread", "ब्रेड", "groceries", (30, 70), 5),
    ("fruits", "phal", "फल", "groceries", (60, 500), 10),
    ("oil", "tel", "तेल", "groceries", (120, 900), 10),
    ("onions", "pyaaz", "प्याज़", "groceries", (30, 160), 5),
    ("chai", "chai", "चाय", "dining", (10, 60), 5),
    ("coffee", "coffee", "कॉफ़ी", "dining", (60, 350), 10),
    ("samosa", "samosa", "समोसा", "dining", (15, 60), 5),
    ("biryani", "biryani", "बिरयानी", "dining", (150, 450), 10),
    ("pizza", "pizza", "पिज़्ज़ा", "dining", (200, 900), 10),
    ("coke", "coke", "कोक", "dining", (40, 120), 5),
    ("thali", "thali", "थाली", "dining", (120, 400), 10),
    ("dosa", "dosa", "डोसा", "dining", (60, 220), 10),
    ("ice cream", "ice cream", "आइसक्रीम", "dining", (40, 250), 10),
    ("petrol", "petrol", "पेट्रोल", "transport", (100, 3000), 50),
    ("auto", "auto", "ऑटो", "transport", (30, 300), 10),
    ("parking", "parking", "पार्किंग", "transport", (20, 150), 10),
    ("toll", "toll", "टोल", "transport", (40, 400), 5),
    ("medicine", "dawai", "दवाई", "health", (50, 2500), 10),
    ("tablets", "goli", "गोली", "health", (20, 400), 5),
    ("bandage", "patti", "पट्टी", "health", (20, 150), 5),
    ("movie ticket", "movie ticket", "मूवी टिकट", "entertainment", (150, 600), 10),
    ("popcorn", "popcorn", "पॉपकॉर्न", "entertainment", (100, 450), 10),
    ("recharge", "recharge", "रिचार्ज", "utilities", (99, 999), 1),
    ("electricity bill", "bijli ka bill", "बिजली का बिल", "utilities", (300, 4000), 10),
    ("gas cylinder", "cylinder", "सिलेंडर", "utilities", (800, 1100), 10),
    ("gift", "gift", "गिफ़्ट", "other", (200, 3000), 50),
    ("haircut", "haircut", "हेयरकट", "other", (100, 500), 10),
]

MERCHANTS = {
    "shopping": ["Max Fashion", "Reliance Trends", "Myntra", "Amazon", "Westside", "Decathlon", "Local shop"],
    "groceries": ["Zepto", "Blinkit", "BigBasket", "DMart", "Swiggy Instamart", "Kirana store"],
    "dining": ["Swiggy", "Zomato", "Blue Tokai", "Chai Point", "Haldiram's", "Cafe Coffee Day"],
    "transport": ["Indian Oil", "HP Petrol", "Uber", "Rapido", "FASTag"],
    "health": ["Apollo Pharmacy", "MedPlus", "1mg", "Netmeds"],
    "entertainment": ["PVR", "INOX", "BookMyShow"],
    "utilities": ["Jio", "Airtel", "BESCOM", "Indane Gas"],
    "other": ["UPI payment", "Paytm", "PhonePe"],
}

PEOPLE = ["Rahul", "Priya", "Amit", "Neha", "Rohan", "Sneha", "Vikram", "Anjali", "Arjun", "Pooja", "mummy", "papa", "bhaiya", "didi"]

# ==================== HOW AMOUNTS ARE SAID ====================
EN_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
           "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]


def en_words(n: int) -> str:
    """600 -> 'six hundred', 1250 -> 'one thousand two hundred fifty'."""
    parts = []
    if n >= 1000:
        parts.append(en_words(n // 1000) + " thousand")
        n %= 1000
    if n >= 100:
        parts.append(EN_ONES[n // 100] + " hundred")
        n %= 100
    if n >= 20:
        parts.append(EN_TENS[n // 10] + ("" if n % 10 == 0 else " " + EN_ONES[n % 10]))
    elif n > 0:
        parts.append(EN_ONES[n])
    return " ".join(parts) or "zero"


# Hinglish / Hindi say round amounts in words; others as digits.
HG_WORDS = {
    10: ["das"], 20: ["bees"], 30: ["tees"], 40: ["chalis"], 50: ["pachas"], 60: ["saath"], 70: ["sattar"],
    80: ["assi"], 90: ["nabbe"], 100: ["sau", "ek sau"], 150: ["dedh sau"], 200: ["do sau"], 250: ["dhai sau"],
    300: ["teen sau"], 400: ["char sau"], 500: ["paanch sau"], 600: ["chhe sau"], 700: ["saat sau"],
    800: ["aath sau"], 900: ["nau sau"], 1000: ["hazaar", "ek hazaar"], 1100: ["gyarah sau"],
    1200: ["barah sau"], 1500: ["pandrah sau", "dedh hazaar"], 2000: ["do hazaar"], 2500: ["dhai hazaar"],
    3000: ["teen hazaar"], 5000: ["paanch hazaar"],
}
HI_WORDS = {
    10: ["दस"], 20: ["बीस"], 30: ["तीस"], 40: ["चालीस"], 50: ["पचास"], 60: ["साठ"], 100: ["सौ", "एक सौ"],
    150: ["डेढ़ सौ"], 200: ["दो सौ"], 250: ["ढाई सौ"], 300: ["तीन सौ"], 400: ["चार सौ"], 500: ["पांच सौ"],
    600: ["छह सौ"], 700: ["सात सौ"], 800: ["आठ सौ"], 900: ["नौ सौ"], 1000: ["हज़ार", "एक हज़ार"],
    1200: ["बारह सौ"], 1500: ["पंद्रह सौ", "डेढ़ हज़ार"], 2000: ["दो हज़ार"], 2500: ["ढाई हज़ार"], 5000: ["पांच हज़ार"],
}
DEV_DIGITS = "०१२३४५६७८९"


def indian_commas(n: int) -> str:
    s = str(n)
    if len(s) <= 3:
        return s
    head, tail = s[:-3], s[-3:]
    groups = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return ",".join([head] + groups + [tail])


def say_amount(n: int, lang: str, rng: random.Random) -> str:
    if lang == "hi":
        if n in HI_WORDS and rng.random() < 0.6:
            return rng.choice(HI_WORDS[n])
        s = str(n)
        return "".join(DEV_DIGITS[int(c)] for c in s) if rng.random() < 0.3 else s
    if lang == "hg" and n in HG_WORDS and rng.random() < 0.5:
        return rng.choice(HG_WORDS[n])
    if lang == "en" and rng.random() < 0.25 and n <= 20000:
        return en_words(n)
    r = rng.random()
    if n >= 1000 and n % 1000 == 0 and r < 0.3:
        return f"{n // 1000}k"
    if n >= 1000 and r < 0.6:
        return indian_commas(n)
    return str(n)


def money(lang: str, rng: random.Random) -> tuple[str, str]:
    """Optional currency word before / after the amount."""
    r = rng.random()
    if r < 0.55:
        return "", ""
    if lang == "hi":
        return ("₹", "") if r < 0.7 else ("", " रुपये")
    if r < 0.7:
        return ("₹", "") if rng.random() < 0.5 else ("rs ", "")
    return "", rng.choice([" rupees", " rupaye", " rs", " bucks"] if lang == "en" else [" rupaye", " rupay", " rs"])


# ==================== HOW ITEMS ARE SAID ====================
def item_name(item, lang):
    return {"en": item[0], "hg": item[1], "hi": item[2]}[lang]


def priced_phrase(name: str, amt: str, lang: str, rng: random.Random) -> str:
    pre, post = money(lang, rng)
    a = f"{pre}{amt}{post}"
    if lang == "en":
        art = rng.choice(["", "a ", "some "]) if not name.endswith("s") else rng.choice(["", "some "])
        return rng.choice([f"{art}{name} for {a}", f"{a} for {art}{name}", f"{name} {a}", f"{a} {name}", f"{name} was {a}", f"{name}, {a}"])
    if lang == "hg":
        return rng.choice([f"{name} {a}", f"{a} ka {name}", f"{a} ki {name}", f"{a} ke {name}", f"{a} wala {name}", f"{a} wali {name}", f"{name} {a} ka", f"{name} liya {a} ka"])
    return rng.choice([f"{a} का {name}", f"{a} की {name}", f"{a} के {name}", f"{name} {a}", f"{a} वाली {name}", f"{a} वाला {name}", f"{name} {a} का"])


def unpriced_phrase(name: str, lang: str, leftover: bool, rng: random.Random) -> str:
    if lang == "en":
        return rng.choice([f"rest was {name}", f"and the rest {name}", f"remaining for {name}"]) if leftover else rng.choice([f"a {name}", f"also {name}", f"{name}"])
    if lang == "hg":
        return rng.choice([f"baaki {name}", f"baki {name}", f"baaki ka {name}"]) if leftover else rng.choice([f"{name} bhi", f"{name}"])
    return rng.choice([f"बाकी {name}", f"बाकी का {name}"]) if leftover else rng.choice([f"{name} भी", f"{name}"])


JOIN = {"en": [", ", " and ", " then ", " plus ", ", and "], "hg": [" aur ", ", ", " phir ", " aur ek "], "hi": [" और ", ", ", " फिर "]}
OPEN = {"en": ["", "", "bought ", "got ", "paid for ", "it was "], "hg": ["", "", "liya ", "maine liya ", "kharida "], "hi": ["", "", "लिया ", "खरीदा "]}


def price_for(item, rng):
    lo, hi = item[4]
    step = item[5]
    return rng.randrange(lo, hi + 1, step) if step > 1 else rng.randint(lo, hi)


# ==================== ONE EXAMPLE ====================
def priced_example(rng: random.Random) -> dict:
    lang = rng.choices(["en", "hg", "hi"], weights=[0.45, 0.4, 0.15])[0]
    n_priced = rng.choices([1, 2, 3, 4], weights=[0.25, 0.45, 0.22, 0.08])[0]
    chosen = rng.sample(ITEMS, n_priced + 1)
    priced, extra = chosen[:n_priced], chosen[n_priced]
    items, phrases = [], []
    for it in priced:
        amt = price_for(it, rng)
        name = item_name(it, lang)
        phrases.append(priced_phrase(name, say_amount(amt, lang, rng), lang, rng))
        items.append({"name": name, "amount": amt, "category": it[3]})

    # Sometimes a thing with no price ("and a wallet", "baaki atta").
    r = rng.random()
    if r < 0.25:
        leftover = rng.random() < 0.5
        name = item_name(extra, lang)
        phrases.append(unpriced_phrase(name, lang, leftover, rng))
        items.append({"name": name, "amount": None, "category": extra[3]})
    rng.shuffle(phrases) if rng.random() < 0.3 and items[-1]["amount"] is not None else None

    said = rng.choice(OPEN[lang]) + rng.choice(JOIN[lang]).join(phrases)
    # Who it was with → tag.
    tags = []
    if rng.random() < 0.15:
        p = rng.choice(PEOPLE)
        said += {"en": f" with {p}", "hg": f" {p} ke saath", "hi": f" {p} के साथ"}[lang]
        tags.append(p.lower())

    priced_sum = sum(i["amount"] for i in items if i["amount"] is not None)
    cat = items[0]["category"]
    merchant = rng.choice(MERCHANTS[cat])
    # The bank total: usually the sum or a bit more (the rest, delivery, tax); rarely less (misheard).
    t = rng.random()
    if t < 0.4:
        total = priced_sum
    elif t < 0.93:
        total = priced_sum + rng.choice([rng.randint(1, 60), rng.randrange(50, 800, 10)])
        if rng.random() < 0.3:
            total = round(total + rng.random(), 2)
    else:
        total = max(1, int(priced_sum * rng.uniform(0.3, 0.9)))
    return finish(said, items, tags, merchant, total, lang, rng)


NO_PRICE = {
    "en": ["coffee with {p}, client discussion", "dinner with {p}", "birthday gift for {p}", "{p}'s birthday party",
           "office lunch with the team", "it was a shirt", "groceries for the week", "medicines for {p}",
           "petrol for the bike", "movie night with {p}", "monthly recharge", "gift for {p}, a kurta and a wallet",
           "team outing", "auto to the office", "snacks for the trip"],
    "hg": ["{p} ke saath coffee, client wala discussion", "{p} ka birthday gift", "ghar ka saaman", "office wala lunch",
           "mummy ki dawai", "bike mein petrol", "{p} ke saath dinner", "hafte ka ration", "kurta aur wallet, {p} ke liye",
           "shaadi ka gift", "chai nashta"],
    "hi": ["{p} के साथ कॉफ़ी", "{p} का जन्मदिन तोहफ़ा", "घर का सामान", "माँ की दवाई", "ऑफिस का खाना", "हफ़्ते का राशन"],
}


def note_example(rng: random.Random) -> dict:
    lang = rng.choices(["en", "hg", "hi"], weights=[0.45, 0.4, 0.15])[0]
    tmpl = rng.choice(NO_PRICE[lang])
    tags = []
    if "{p}" in tmpl:
        p = rng.choice(PEOPLE)
        tmpl = tmpl.replace("{p}", p)
        tags.append(p.lower())
    cat = rng.choice(list(MERCHANTS))
    total = rng.choice([rng.randint(40, 3000), round(rng.uniform(40, 3000), 2)])
    return finish(tmpl, [], tags, rng.choice(MERCHANTS[cat]), total, lang, rng)


# ==================== SPEECH-TO-TEXT NOISE ====================
FILLERS = {"en": ["umm ", "uh ", "so ", "like ", "okay so "], "hg": ["umm ", "haan ", "toh ", "matlab "], "hi": ["अं ", "तो ", "मतलब "]}


def as_heard(text: str, lang: str, rng: random.Random) -> str:
    """What a phone's speech engine might write: lower case, lost commas, fillers, odd spellings."""
    if rng.random() < 0.35:
        text = rng.choice(FILLERS[lang]) + text
    if lang != "hi":
        if rng.random() < 0.6:
            text = text.lower()
        elif rng.random() < 0.5:
            text = text[:1].upper() + text[1:]
        if rng.random() < 0.4:
            text = text.replace(",", "")
        if rng.random() < 0.2:
            text = text.replace("rupees", rng.choice(["rupis", "rupee", "rupaye"]))
        if rng.random() < 0.15:
            text = text.replace(" and ", " n ")
    if rng.random() < 0.3:
        text = text + rng.choice([".", "।" if lang == "hi" else ".", "?"])
    return text


def finish(said: str, items: list, tags: list, merchant: str, total, lang: str, rng: random.Random) -> dict:
    heard = as_heard(said, lang, rng)
    answer = {
        "items": [{"name": i["name"].title() if lang != "hi" else i["name"], "amount": i["amount"], "category": i["category"]} for i in items],
        "note": said[:1].upper() + said[1:] if lang != "hi" else said,
        "tags": tags,
    }
    user = f"Payment: {merchant}, Rs {total}\nNote: {heard}"
    return {
        "messages": [
            {"role": "system", "content": SYSTEM},
            {"role": "user", "content": user},
            {"role": "assistant", "content": json.dumps(answer, ensure_ascii=False, separators=(",", ":"))},
        ],
        "lang": lang,
    }


def make(n: int, seed: int, skip: set) -> list:
    rng = random.Random(seed)
    out, seen = [], set(skip)
    while len(out) < n:
        ex = note_example(rng) if rng.random() < 0.18 else priced_example(rng)
        key = ex["messages"][1]["content"].split("Note: ", 1)[1].lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(ex)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--train", type=int, default=3000)
    ap.add_argument("--test", type=int, default=300)
    ap.add_argument("--out", default=str(HERE / "data"))
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    test = make(args.test, seed=7, skip=set())
    test_keys = {e["messages"][1]["content"].split("Note: ", 1)[1].lower() for e in test}
    train = make(args.train, seed=42, skip=test_keys)  # no test sentence is ever trained on

    for name, rows in (("train", train), ("test", test)):
        with open(out / f"{name}.jsonl", "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
    langs = {k: sum(1 for r in train if r["lang"] == k) for k in ("en", "hg", "hi")}
    notes = sum(1 for r in train if '"items":[]' in r["messages"][2]["content"])
    print(f"train {len(train)} (en {langs['en']}, hinglish {langs['hg']}, hindi {langs['hi']}; {notes} note-only) · test {len(test)} → {out}")


if __name__ == "__main__":
    main()
