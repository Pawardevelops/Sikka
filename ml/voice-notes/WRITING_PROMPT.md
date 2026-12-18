# Voice-note training data: writing instructions

Used by the daily cloud routine. Each run writes the next 5 missing batches
into `ml/voice-notes/data/handwritten/batch_NN.jsonl` (NN = 01..30), runs
`python ml/voice-notes/check.py`, fixes every error it reports, and commits.
Batches 16-30 repeat the themes of 1-15 (theme = ((N-1) % 15) + 1) with NEW,
different notes: read the matching earlier batch first and avoid its phrasings.
When all 30 batches exist, the routine does nothing.

## Task

You are writing training data for a small on-device AI model in an Indian expense app.
After a UPI/card payment, the user speaks a short voice note about it. The model must
split the note into the things bought.

OUTPUT: JSON Lines only. One example per line, no commentary. Each line:

    {"merchant":string,"total":number,"note":string,"answer":{"items":[{"name":string,"amount":number|null,"category":string}],"note":string,"tags":[string]}}

- merchant: a realistic Indian payee (Zepto, Blinkit, Swiggy, Zomato, DMart, Indian Oil,
  Apollo Pharmacy, Uber, Rapido, Myntra, Amazon, "Sharma General Store", "Raju Chai Stall",
  a person's UPI name, etc.).
- total: the payment amount in rupees.
- note: what the person SAID, exactly as speech-to-text would write it (lowercase is fine,
  little punctuation, no ₹ symbol unless natural).

## Answer rules (strict)

1. Use only the things and prices the person actually said. Never invent items or prices.
2. Never use the shop/merchant or the payment total as an item.
3. An item said without a price gets "amount": null.
4. If the person said no price at all, "items" is [].
5. Amounts are numbers in rupees: "do sau" = 200, "dedh sau" = 150, "dhai hazaar" = 2500,
   "1.5k" = 1500, "बारह सौ" = 1200. A count is not a price ("2 sandwiches for 300" -> Sandwiches 300).
6. If the person corrects themselves ("400 no wait 450"), use the corrected value.
7. Vague amounts ("around 300") -> the number said; ranges ("300-400 ka") -> the lower one.
8. Item names: short, Title Case, in the language the person used (Doodh, Sabzi, Kurta,
   Petrol, Dawai, Biryani). Hindi notes may keep Devanagari names.
9. category is exactly one of: groceries, dining, transport, shopping, entertainment,
   utilities, health, other.
10. answer.note: the person's meaning, cleaned up, in short plain English (max ~10 words).
11. tags: lowercase first names / relations of people mentioned ("with Rahul" -> "rahul",
    "for mummy" -> "mummy"). [] if none.
12. Sum of amounts does NOT need to equal total.

## Variety (very important)

- Mix English, Hinglish (Roman script) and Hindi (Devanagari) roughly 40 / 45 / 15
  (batch theme 12 is all Devanagari).
- Mix lengths: 3-word notes ("petrol 500") to rambling 25-word ones with fillers
  ("haan toh basically", "matlab", "you know").
- Include: corrections, vague amounts, numbers as words, splits with friends, gifts,
  "baaki", discounts, free items, items with no price, notes with no items at all,
  reason-only notes ("Rahul ka birthday treat"), speech-recognition mistakes
  (missing words, "sabji/sabzi", "panner").
- Every note must be different; do not repeat sentence templates.

## Batch themes (exactly 100 lines per batch)

1 groceries/kirana · 2 food delivery & restaurants · 3 chai/snacks/street food ·
4 fuel, cabs, autos, metro · 5 medicines & doctors · 6 clothes & shopping ·
7 online orders · 8 bills, recharge, rent, utilities · 9 splitting with friends & family ·
10 gifts, festivals, weddings · 11 no-price & reason-only notes · 12 pure Hindi (Devanagari) ·
13 messy/rambling speech & corrections · 14 numbers spoken as words · 15 mixed everything
