/**
 * Voice notes ("why did I pay?") with Android's on-device speech recogniser.
 * Hinglish = Hindi (India) recogniser, which writes Roman or Devanagari script.
 * The ~150 MB language pack is fetched by Android itself; Sikka only asks for it.
 */
import { Platform } from 'react-native';
import { allowSystemDialog } from '../context/SecurityContext';

type Mod = typeof import('expo-speech-recognition');
let mod: Mod | null | undefined;
export function speech(): Mod | null {
    if (mod !== undefined) return mod;
    try {
        mod = require('expo-speech-recognition') as Mod;
    } catch {
        mod = null;
    }
    return mod;
}

/**
 * Which recogniser to use. The Hindi one (hi-IN) writes everything in
 * Devanagari, even English words, so English and Hinglish ("chai for 40")
 * use Indian English (en-IN), which keeps Roman script and hears Indian names
 * and Hinglish words well. Pick Hindi in Settings → Voice notes to write हिन्दी.
 */
export type VoiceScript = 'roman' | 'devanagari';
export const voiceLocale = (script: VoiceScript | undefined) => (script === 'devanagari' ? 'hi-IN' : 'en-IN');
/** Kept for the voice model download in Settings: the Hindi pack. */
export const VOICE_LOCALE = 'hi-IN';
export const VOICE_MODEL_MB = 150;

export type VoiceModelState = 'installed' | 'missing' | 'unsupported';

export async function voiceModelState(locale = VOICE_LOCALE): Promise<VoiceModelState> {
    const m = speech();
    if (!m || Platform.OS !== 'android') return 'unsupported';
    try {
        const r = m.ExpoSpeechRecognitionModule;
        if (!r.isRecognitionAvailable()) return 'unsupported';
        const { installedLocales } = await r.getSupportedLocales({});
        const lang = locale.slice(0, 2).toLowerCase();
        return installedLocales.some((l) => l.toLowerCase().startsWith(lang)) ? 'installed' : 'missing';
    } catch {
        return 'unsupported';
    }
}

/** Asks Android to download the Hindi/Hinglish pack (Android may show its own dialog). */
export async function downloadVoiceModel(): Promise<'done' | 'dialog' | 'cancelled' | 'unsupported'> {
    const m = speech();
    if (!m || Platform.OS !== 'android') return 'unsupported';
    try {
        allowSystemDialog();
        const r = await m.ExpoSpeechRecognitionModule.androidTriggerOfflineModelDownload({ locale: VOICE_LOCALE });
        return r.status === 'download_success' ? 'done' : r.status === 'opened_dialog' ? 'dialog' : 'cancelled';
    } catch {
        return 'unsupported';
    }
}

/** Picks a category from words said in the note, using Settings → Voice notes words. */
export function categoryFromWords(text: string, words: Record<string, string[]>): string | undefined {
    const t = ` ${text.toLowerCase()} `;
    for (const [category, list] of Object.entries(words)) {
        if (list.some((w) => w && t.includes(` ${w.toLowerCase()} `))) return category;
    }
    return undefined;
}

// ==================== SPLIT A PAYMENT INTO ITEMS ====================

const UNITS: Record<string, number> = {
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
    ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, bees: 20, pachas: 50,
    // Devanagari (Hindi recogniser)
    'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'छः': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10,
    'ग्यारह': 11, 'बारह': 12, 'तेरह': 13, 'चौदह': 14, 'पंद्रह': 15, 'सोलह': 16, 'सत्रह': 17, 'अठारह': 18, 'उन्नीस': 19,
    gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19, tees: 30, chalis: 40,
    'बीस': 20, 'तीस': 30, 'चालीस': 40, 'पचास': 50, 'साठ': 60, 'सत्तर': 70, 'अस्सी': 80, 'नब्बे': 90,
};
const SCALES: Record<string, number> = {
    hundred: 100, sau: 100, thousand: 1000, hazaar: 1000, hazar: 1000, hajar: 1000, lakh: 100000,
    'सौ': 100, 'हज़ार': 1000, 'हजार': 1000, 'लाख': 100000,
};
/** Words around an amount that are not the item's name (English, Hinglish, Hindi). */
const FILLER = new Set([
    'for', 'a', 'an', 'the', 'of', 'rs', 'inr', 'rupees', 'rupee', 'rupaye', 'rupay', 'ka', 'ki', 'ke', 'worth', 'at', 'on',
    'mein', 'me', 'wala', 'wali', 'wale', 'was', 'is', 'it', 'and', 'aur', 'then', 'phir', 'i', 'bought', 'got', 'liya', 'li', 'lia',
    'paid', 'spent', 'some', 'my', 'with',
    'का', 'की', 'के', 'वाला', 'वाली', 'वाले', 'लिए', 'में', 'और', 'फिर', 'रुपये', 'रुपए', 'रुपया', 'रु', 'ली', 'लिया', 'एक', 'है', 'था', 'थी',
]);
/** Words that start the next item: "shirt for 600 and socks for 400". */
const SEPARATORS = new Set(['and', 'aur', 'then', 'phir', 'plus', 'और', 'फिर', 'तथा']);
const DEVANAGARI_DIGITS = '०१२३४५६७८९';
/** "₹१००" → "₹100": the Hindi recogniser can write Devanagari digits. */
const asciiDigits = (s: string) => s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));

const isNumberWord = (w: string) => w in UNITS || w in SCALES;

/** "six thousand" → 6000, "do sau" → 200. */
function wordsToNumber(words: string[]): number {
    let total = 0;
    let current = 0;
    for (const w of words) {
        if (w in UNITS) current += UNITS[w];
        else if (SCALES[w] === 100) current = (current || 1) * 100;
        else if (w in SCALES) {
            total += (current || 1) * SCALES[w];
            current = 0;
        }
    }
    return total + current;
}

/** Reads one amount from a token: "600", "1,200", "₹450", "2k". */
function digitAmount(token: string): number | undefined {
    const m = token.replace(/^(₹|rs\.?|inr)/i, '').match(/^(\d[\d,]*(?:\.\d+)?)(k)?$/i);
    if (!m) return undefined;
    const n = parseFloat(m[1].replace(/,/g, ''));
    if (!isFinite(n)) return undefined;
    return m[2] ? n * 1000 : n;
}

export interface SpokenItem {
    name: string;
    amount: number;
    /** The words the amount was read from, e.g. "six thousand". */
    heardAmount: string;
}

/**
 * Finds "<thing> for <amount>" pairs in a voice note:
 * "a shirt for 600 and socks for 400" → Shirt 600, Socks 400.
 * Parts without both a name and an amount are skipped.
 */
export function itemsFromNote(text: string): SpokenItem[] {
    // A comma inside a number ("1,200") is not a list separator.
    // Punctuation first ("।" ends a Hindi sentence), then "and"-words, split as whole words.
    const parts: string[][] = [];
    for (const chunk of asciiDigits(text.normalize('NFC')).split(/,(?!\d)|;|\+|&|।|\|/)) {
        // Keep \p{M}: Hindi vowel signs (the ि in शर्ट) are marks, not letters.
        const words = chunk
            .toLowerCase()
            .replace(/(₹|rs\.?)(?=\d)/gi, ' ₹')
            .replace(/[^\p{L}\p{M}\p{N}₹.,\s]/gu, ' ')
            .split(/\s+/)
            .map((t) => t.replace(/[.,]+$/, ''))
            .filter(Boolean);
        let cur: string[] = [];
        for (const w of words) {
            if (SEPARATORS.has(w)) {
                if (cur.length) parts.push(cur);
                cur = [];
            } else cur.push(w);
        }
        if (cur.length) parts.push(cur);
    }
    const items: SpokenItem[] = [];
    for (const tokens of parts) {
        let amount: number | undefined;
        let heard = '';
        const nameWords: string[] = [];
        for (let i = 0; i < tokens.length; i++) {
            const t = tokens[i];
            // The last number in a part is the price; an earlier one is a count ("2 sandwiches for 300").
            const d = digitAmount(t);
            if (d !== undefined) {
                amount = d;
                heard = t;
                continue;
            }
            if (isNumberWord(t)) {
                let j = i;
                while (j < tokens.length && isNumberWord(tokens[j])) j++;
                const run = tokens.slice(i, j);
                const n = wordsToNumber(run);
                // A lone "do"/"ek" is usually a word, not an amount: need a scale or a real number word.
                if (n > 0 && (run.length > 1 || !['do', 'ek', 'a', 'das', 'nau'].includes(t))) {
                    amount = n;
                    heard = run.join(' ');
                    i = j - 1;
                    continue;
                }
            }
            if (!FILLER.has(t) && !/^\d/.test(t)) nameWords.push(t);
        }
        if (amount && amount > 0 && nameWords.length) {
            const name = nameWords.join(' ');
            items.push({ name: name.charAt(0).toUpperCase() + name.slice(1), amount: Math.round(amount * 100) / 100, heardAmount: heard });
        }
    }
    return items;
}

/** #people / #tags said out loud: "with rahul" → #rahul. */
export function tagsFromNote(text: string): string[] {
    const tags = new Set<string>();
    for (const m of text.matchAll(/#([\p{L}0-9_]+)/gu)) tags.add(m[1].toLowerCase());
    for (const m of text.matchAll(/\bwith\s+([A-Za-z]{2,20})/g)) tags.add(m[1].toLowerCase());
    return [...tags].slice(0, 4);
}
