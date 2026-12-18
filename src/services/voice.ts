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

export const VOICE_LOCALE = 'hi-IN';
export const VOICE_MODEL_MB = 150;

export type VoiceModelState = 'installed' | 'missing' | 'unsupported';

export async function voiceModelState(): Promise<VoiceModelState> {
    const m = speech();
    if (!m || Platform.OS !== 'android') return 'unsupported';
    try {
        const r = m.ExpoSpeechRecognitionModule;
        if (!r.isRecognitionAvailable()) return 'unsupported';
        const { installedLocales } = await r.getSupportedLocales({});
        return installedLocales.some((l) => l.toLowerCase().startsWith('hi')) ? 'installed' : 'missing';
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
};
const SCALES: Record<string, number> = { hundred: 100, sau: 100, thousand: 1000, hazaar: 1000, hazar: 1000, hajar: 1000, lakh: 100000 };
/** Words around an amount that are not the item's name. */
const FILLER = new Set(['for', 'a', 'an', 'the', 'of', 'rs', 'inr', 'rupees', 'rupee', 'rupaye', 'rupay', 'ka', 'ki', 'ke', 'worth', 'at', 'on', 'mein', 'me', 'wala', 'wali', 'was', 'is', 'it', 'and', 'aur', 'then', 'phir', 'i', 'bought', 'got', 'liya', 'li']);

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
    const parts = text.split(/,(?!\d)|;|\+|&|\band\b|\baur\b|\bphir\b|\bthen\b/i);
    const items: SpokenItem[] = [];
    for (const part of parts) {
        const tokens = part.toLowerCase().replace(/[^\p{L}\p{N}₹.,\s]/gu, ' ').split(/\s+/).map((t) => t.replace(/[.,]+$/, '')).filter(Boolean);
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
