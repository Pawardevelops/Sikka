/**
 * Voice note (canvas "10 Voice note", "47-51"): hold to speak, let go to save,
 * slide left to cancel. Say "a shirt for 600 and socks for 400" and the payment
 * is split into items; whatever is left over becomes "Other". Items that add up
 * to more than the bank's total are flagged, never cut. Fewer than two amounts:
 * the words are kept as a note on the whole payment.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, Platform, Pressable, TouchableOpacity, GestureResponderEvent } from 'react-native';
import { Text, TextInput } from '../../components/Typography';
import { Icon } from '../../components/Icon';
import { Button, Chip, MoodPicker, BottomSheet, useToast } from '../../components/ui';
import { COLORS, SPACING, SHADOWS, CATEGORY_PALETTE, getPaletteKey } from '../../constants/theme';
import { useNavigation } from '../../context/NavigationContext';
import { useTransactions, CATEGORY_LABELS } from '../../context/TransactionsContext';
import { useCurrency } from '../../context/CurrencyContext';
import { usePrefs } from '../../context/PrefsContext';
import { TransactionCategory, TransactionItem } from '../../types';
import { speech, voiceLocale, voiceModelState, categoryFromWords, tagsFromNote, itemsFromNote } from '../../services/voice';
import { PulseHalo, haptic } from '../../motion';
import { allowSystemDialog } from '../../context/SecurityContext';
import { Frame } from './Frame';

/** Longest note, in seconds. */
const MAX_SECONDS = 60;
/** How far left (px) a finger slides before letting go cancels. */
const CANCEL_SLIDE = 80;

type Draft = TransactionItem & { key: string; leftover?: boolean; check?: boolean };

let keySeq = 0;
const newKey = () => `it${++keySeq}`;

/** Adds or updates the "Other · left over" row so items add up to the total when they fall short. */
function withLeftover(items: Draft[], total: number, category: TransactionCategory): Draft[] {
    const spoken = items.filter((i) => !i.leftover);
    const rest = Math.round((total - spoken.reduce((s, i) => s + i.amount, 0)) * 100) / 100;
    if (spoken.length < 1 || rest <= 0) return spoken;
    const old = items.find((i) => i.leftover);
    return [...spoken, { key: old?.key ?? newKey(), name: 'Other', amount: rest, category: old?.category ?? category, leftover: true }];
}

export function VoiceNoteScreen({ txId, approve }: { txId: string; approve?: boolean }) {
    const { closeScreen } = useNavigation();
    const { transactions, editTransaction, approveTransaction, ignoreTransaction, restoreTransaction } = useTransactions();
    const { formatAmount } = useCurrency();
    const { prefs, update: updatePrefs } = usePrefs();
    // listen() runs from a press handler; read the language as it is now.
    const prefsRef = useRef(prefs);
    prefsRef.current = prefs;
    const toast = useToast();
    const tx = transactions.find((t) => t.id === txId);
    const total = Math.abs(tx?.amount ?? 0);
    const baseCategory: TransactionCategory = tx?.category ?? 'other';

    const [text, setText] = useState(tx?.notes ?? '');
    const [items, setItems] = useState<Draft[]>(() =>
        (tx?.items ?? []).map((i) => ({ ...i, key: newKey() })),
    );
    const [mood, setMood] = useState<string | undefined>(tx?.sentimentIds?.[0]);
    const [listening, setListening] = useState(false);
    const [cancelArmed, setCancelArmed] = useState(false);
    const [seconds, setSeconds] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [onDevice, setOnDevice] = useState(false);
    const [editing, setEditing] = useState<Draft | null>(null);
    const [saving, setSaving] = useState(false);
    /** "Say again" tapped: point at the mic. */
    const [prompt, setPrompt] = useState(false);

    const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
    const committed = useRef('');
    const latest = useRef('');
    const before = useRef('');
    const startX = useRef(0);
    const cancelled = useRef(false);
    /** The thumb is on the mic right now. */
    const holding = useRef(false);
    /** Items fixed by hand are not re-read from the note when it is edited. */
    const itemsTouched = useRef((tx?.items?.length ?? 0) > 0);

    /**
     * Reads items from what was said. No amount, or one amount that is the whole
     * payment ("it was a shirt"), keeps the words as a note. One smaller amount
     * ("₹100 shirt" on ₹216.9) splits into that item + Other.
     */
    const splitFrom = (said: string) => {
        const spoken = itemsFromNote(said);
        const one = spoken.length === 1 ? spoken[0].amount : 0;
        if (spoken.length === 0 || (spoken.length === 1 && (one >= total || one <= 0))) {
            setItems([]);
            return;
        }
        const sum = spoken.reduce((s, i) => s + i.amount, 0);
        // When the total is overshot, flag the amount most likely misheard: one said in words, else the biggest.
        const suspect = sum > total
            ? (spoken.find((i) => /[a-z]/i.test(i.heardAmount)) ?? [...spoken].sort((a, b) => b.amount - a.amount)[0])
            : undefined;
        const drafts: Draft[] = spoken.map((i) => ({
            key: newKey(),
            name: i.name,
            amount: i.amount,
            category: (categoryFromWords(i.name, prefs.voiceWords) as TransactionCategory | undefined) ?? baseCategory,
            check: i === suspect,
        }));
        setItems(withLeftover(drafts, total, baseCategory));
    };

    useEffect(() => {
        voiceModelState(voiceLocale(prefs.voiceScript)).then((s) => setOnDevice(s === 'installed'));
        const m = speech();
        if (!m) return;
        const r = m.ExpoSpeechRecognitionModule;
        const subs = [
            r.addListener('result', (e) => {
                const t = e.results?.[0]?.transcript ?? '';
                if (!t) return;
                if (e.isFinal) {
                    committed.current = `${committed.current} ${t}`.trim();
                    latest.current = committed.current;
                } else {
                    latest.current = `${committed.current} ${t}`.trim();
                }
                setText(latest.current);
            }),
            r.addListener('end', () => {
                stopTimer();
                if (cancelled.current) {
                    cancelled.current = false;
                    return;
                }
                if (latest.current) splitFrom(latest.current);
            }),
            r.addListener('error', (e) => {
                stopTimer();
                if (e.error === 'aborted') return;
                setError(e.error === 'no-speech' ? "Didn't catch that. Hold and try again, or type it." : 'Voice is not available right now. Type the note instead.');
            }),
        ];
        return () => {
            subs.forEach((s) => s.remove());
            stopTimer();
            try { r.abort(); } catch { /* not running */ }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const stopTimer = () => {
        clearInterval(timer.current);
        setListening(false);
        setCancelArmed(false);
    };

    const listen = async () => {
        const m = speech();
        if (!m) {
            setError('Voice is not available on this device. Type the note instead.');
            return;
        }
        setError(null);
        const r = m.ExpoSpeechRecognitionModule;
        // The mic permission prompt and Android's speech engine briefly background
        // the app; that must not trigger the fingerprint lock.
        allowSystemDialog();
        const perm = await r.requestPermissionsAsync();
        if (!perm.granted) {
            setError('Allow the microphone to speak a note. Or type it.');
            return;
        }
        // Let go already (e.g. while the permission prompt was up): don't record.
        if (!holding.current) {
            setError(null);
            return;
        }
        haptic.hold();
        before.current = text;
        itemsTouched.current = false;
        committed.current = '';
        latest.current = '';
        cancelled.current = false;
        setText('');
        setSeconds(0);
        setListening(true);
        timer.current = setInterval(() => {
            setSeconds((s) => {
                if (s + 1 >= MAX_SECONDS) stop();
                return s + 1;
            });
        }, 1000);
        r.start({
            lang: voiceLocale(prefsRef.current.voiceScript),
            interimResults: true,
            continuous: true,
            requiresOnDeviceRecognition: Platform.OS === 'android' && onDevice,
            addsPunctuation: true,
        });
    };

    const stop = () => {
        haptic.hold();
        try { speech()?.ExpoSpeechRecognitionModule.stop(); } catch { /* not running */ }
        clearInterval(timer.current);
    };

    const cancel = () => {
        haptic.hold();
        cancelled.current = true;
        try { speech()?.ExpoSpeechRecognitionModule.abort(); } catch { /* not running */ }
        stopTimer();
        setText(before.current);
    };

    // Hold to speak: press starts, release saves, sliding left past CANCEL_SLIDE cancels.
    const onPressIn = (e: GestureResponderEvent) => {
        startX.current = e.nativeEvent.pageX;
        holding.current = true;
        if (!listening) listen();
    };
    const onTouchMove = (e: GestureResponderEvent) => {
        if (!listening) return;
        setCancelArmed(e.nativeEvent.pageX - startX.current < -CANCEL_SLIDE);
    };
    const onPressOut = () => {
        holding.current = false;
        if (!listening) return;
        if (cancelArmed) cancel();
        else stop();
    };

    const spokenSum = useMemo(() => items.reduce((s, i) => s + i.amount, 0), [items]);
    const isSplit = items.length >= 2;
    // Canvas "47": items appear as chips while you speak.
    const liveItems = useMemo(() => (listening ? itemsFromNote(text) : []), [listening, text]);
    const over = isSplit && spokenSum > total + 0.001;

    if (!tx) return <Frame title="Voice note"><Text>Payment not found.</Text></Frame>;

    const suggested = categoryFromWords(text, prefs.voiceWords) as TransactionCategory | undefined;
    const category = (tx.category === 'other' && suggested) || tx.category;
    const tags = tagsFromNote(text);
    const flagged = items.find((i) => i.check) ?? (over ? [...items].sort((a, b) => b.amount - a.amount)[0] : undefined);

    const save = async (keepItems: boolean) => {
        setSaving(true);
        try {
            await editTransaction(tx.id, {
                notes: text.trim(),
                tags: Array.from(new Set([...(tx.tags ?? []), ...tags])),
                items: keepItems && isSplit && !over ? items.map(({ name, amount, category: c }) => ({ name, amount, category: c })) : [],
                ...(category !== tx.category ? { category } : {}),
                ...(mood !== tx.sentimentIds?.[0] ? { sentimentIds: mood ? [mood] : [] } : {}),
            });
            // From Review: the note was the last thing it needed.
            if (approve && tx.status === 'pending') await approveTransaction(tx.id);
            const what = keepItems && isSplit && !over ? `Split into ${items.length} items` : 'Saved as a note';
            toast.show({ message: approve && tx.status === 'pending' ? `${what} · approved` : what, icon: 'check' });
            closeScreen();
        } finally {
            setSaving(false);
        }
    };

    // Canvas "48": Not mine saves no items.
    const notMine = async () => {
        await ignoreTransaction(tx.id);
        toast.show({ message: `${tx.merchant} ${fmt(total)} marked not mine`, action: { label: 'Undo', onPress: () => restoreTransaction(tx.id) } });
        closeScreen();
    };

    const saveItem = (d: Draft) => {
        const next = items.some((i) => i.key === d.key)
            ? items.map((i) => (i.key === d.key ? { ...d, leftover: false, check: false } : i))
            : [...items, { ...d, leftover: false, check: false }];
        itemsTouched.current = true;
        setItems(withLeftover(next, total, baseCategory));
        setEditing(null);
    };
    const deleteItem = (key: string) => {
        itemsTouched.current = true;
        const next = withLeftover(items.filter((i) => i.key !== key), total, baseCategory);
        setItems(next.length < 2 ? [] : next);
        setEditing(null);
    };
    const addByHand = () => setEditing({ key: newKey(), name: '', amount: 0, category: baseCategory });

    const fmt = (n: number) => formatAmount(n, true);

    const roman = prefs.voiceScript !== 'devanagari';
    const engine = `${roman ? 'English · Hinglish' : 'हिन्दी'} · ${onDevice ? 'on this phone' : 'phone speech engine'}`;
    /** "Say again" can't start the mic for you (it records only while held), so it points at it. */
    const sayAgain = () => {
        setItems([]);
        setError(null);
        setPrompt(true);
    };

    // The mic stays one element in one place, so a hold is never cut by a re-render.
    const mic = (
        <View style={styles.micSlot}>
            {listening && <PulseHalo size={124} color={cancelArmed ? CATEGORY_PALETTE.shopping.bg : CATEGORY_PALETTE.groceries.bg} />}
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={listening ? 'Listening. Let go to save. Slide left to cancel.' : 'Hold to speak'}
                accessibilityHint="Hold to speak, let go to save"
                accessibilityActions={[{ name: 'activate', label: listening ? 'Stop and save' : 'Start speaking' }]}
                onAccessibilityAction={() => {
                    if (listening) { holding.current = false; stop(); }
                    else { holding.current = true; listen(); }
                }}
                onPressIn={(e) => { setPrompt(false); onPressIn(e); }}
                onPressOut={onPressOut}
                onTouchMove={onTouchMove}
                style={[styles.mic, listening ? styles.micLive : null, listening && cancelArmed ? { backgroundColor: CATEGORY_PALETTE.shopping.fg } : null]}
            >
                <Icon name={cancelArmed ? 'close' : 'mic'} size={listening ? 38 : 28} color={listening ? COLORS.brand : COLORS.onBrand} />
            </Pressable>
        </View>
    );

    return (
        <Frame
            title={approve ? 'Just paid' : 'Voice note'}
            bottom={
                <View style={{ gap: SPACING.sm }}>
                    {listening ? (
                        <Text style={styles.holdHint} accessibilityLiveRegion="polite">
                            {cancelArmed ? 'Let go to cancel' : 'Let go to save · '}
                            {!cancelArmed && <Text style={{ color: CATEGORY_PALETTE.shopping.fg }}>slide left to cancel</Text>}
                        </Text>
                    ) : (
                        <Text style={[styles.holdHint, prompt && { color: COLORS.text }]}>
                            {prompt ? 'Hold the mic and say it again' : 'Hold the mic to speak · let go to save'}
                        </Text>
                    )}
                    <View style={[styles.bar, listening && styles.barLive]}>
                        <View style={styles.side}>
                            {listening ? (
                                <View style={styles.cancelSide} importantForAccessibility="no-hide-descendants">
                                    <View style={styles.cancelDot}><Icon name="close" size={18} color={CATEGORY_PALETTE.shopping.fg} /></View>
                                    <Icon name="keyboard-double-arrow-left" size={22} color={CATEGORY_PALETTE.shopping.fg} />
                                </View>
                            ) : tx.status === 'pending' ? (
                                <Button label="Not mine" variant="soft" icon="close" onPress={notMine} />
                            ) : null}
                        </View>
                        {mic}
                        <View style={[styles.side, { alignItems: 'flex-end' }]}>
                            {listening ? (
                                <Text style={styles.timer} accessibilityLiveRegion="polite">
                                    0:{String(seconds).padStart(2, '0')}<Text style={styles.timerMax}> / 1:00</Text>
                                </Text>
                            ) : over ? (
                                <Button label="Approve, no items" icon="check" onPress={() => save(false)} loading={saving} />
                            ) : (
                                <Button label="Approve" icon="check" onPress={() => save(true)} loading={saving} disabled={!text.trim() && !isSplit} />
                            )}
                        </View>
                    </View>
                </View>
            }
        >
            <View style={styles.tx}>
                <View style={[styles.txIcon, { backgroundColor: CATEGORY_PALETTE[getPaletteKey(tx.category)].bg }]}>
                    <Icon name="sell" size={20} color={CATEGORY_PALETTE[getPaletteKey(tx.category)].fg} />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={styles.txName} numberOfLines={1}>{tx.merchant}</Text>
                    <Text style={styles.txMeta}>
                        {CATEGORY_LABELS[tx.category] ?? tx.category} · {new Date(tx.timestamp).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}
                    </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                    <Text style={styles.txAmount}>{fmt(total)}</Text>
                    <Text style={styles.txMeta}>Total from bank SMS</Text>
                </View>
            </View>

            {/* Canvas "47": listening, the language, then the words live */}
            <View style={styles.statusRow}>
                {listening ? (
                    <View style={styles.liveChip}>
                        <View style={styles.liveDot} />
                        <Text style={styles.liveText}>Listening</Text>
                    </View>
                ) : (
                    <View style={styles.langRow} accessibilityRole="radiogroup" accessibilityLabel="Language you speak">
                        <Chip label="English · Hinglish" selected={roman} tone={roman ? 'night' : 'surface'} onPress={() => updatePrefs({ voiceScript: 'roman' })} />
                        <Chip label="हिन्दी" selected={!roman} tone={!roman ? 'night' : 'surface'} onPress={() => updatePrefs({ voiceScript: 'devanagari' })} />
                    </View>
                )}
                {listening && <Text style={styles.engineChip}>{engine}</Text>}
            </View>

            {listening && (
                <Text style={styles.liveWords} accessibilityLiveRegion="polite">
                    {text || 'Say it like “a shirt for 600 and socks for 400”…'}
                </Text>
            )}

            {listening && liveItems.length > 0 && (
                <View style={styles.chips} accessibilityLabel="Items heard so far">
                    {liveItems.map((i, k) => <Chip key={k} label={`${i.name} · ${fmt(i.amount)}`} palette={getPaletteKey(baseCategory)} />)}
                </View>
            )}

            {!listening && !isSplit && text.trim() === '' && (
                <View style={styles.card}>
                    <Text style={styles.noteQuote}>Hold the mic and say it.</Text>
                    <Text style={styles.infoBody}>A note, or the items: “a shirt for 600 and socks for 400”. Speak in English, Hinglish or हिन्दी; pick the one above so the words come out right.</Text>
                    <Text style={styles.hint}>{engine}</Text>
                </View>
            )}

            {isSplit && !listening && (
                <View style={styles.card}>
                    <View style={styles.cardHead}>
                        <Text style={styles.label}>ITEMS · TAP ONE TO FIX IT</Text>
                        {!over && <Chip label={`Split into ${items.length} items`} icon="check" tone="ground" />}
                    </View>
                    {items.map((it) => {
                        const isFlagged = over && it.key === flagged?.key;
                        return (
                            <TouchableOpacity
                                key={it.key}
                                onPress={() => setEditing(it)}
                                accessibilityRole="button"
                                accessibilityLabel={`${it.name}, ${fmt(it.amount)}${isFlagged ? ', check this amount' : ''}. Fix this item`}
                                activeOpacity={0.8}
                                style={[styles.itemRow, isFlagged && styles.itemFlagged]}
                            >
                                <View style={[styles.itemIcon, it.leftover ? styles.itemIconLeft : { backgroundColor: CATEGORY_PALETTE[getPaletteKey(it.category)].bg }]}>
                                    <Icon name={it.leftover ? 'more-horiz' : 'sell'} size={18} color={it.leftover ? COLORS.textSecondary : CATEGORY_PALETTE[getPaletteKey(it.category)].fg} />
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.itemName}>{it.name}</Text>
                                    <Text style={[styles.itemSub, isFlagged && { color: COLORS.warning }]}>
                                        {isFlagged ? 'Check this amount' : it.leftover ? 'Left over · not spoken' : CATEGORY_LABELS[it.category] ?? it.category}
                                    </Text>
                                </View>
                                <Text style={[styles.itemAmount, (it.leftover || isFlagged) && { color: isFlagged ? COLORS.warning : COLORS.textSecondary }]}>{fmt(it.amount)}</Text>
                            </TouchableOpacity>
                        );
                    })}
                    {over ? (
                        <View style={styles.overBox} accessibilityLiveRegion="polite">
                            <Text style={styles.overText}>
                                <Text style={{ fontWeight: '800', color: COLORS.text }}>Items add up to {fmt(spokenSum)}, more than {fmt(total)}.</Text> Check the amounts. Nothing is cut or changed for you.
                            </Text>
                            <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
                                {flagged && <Button label={`Fix ${flagged.name}`} icon={null} onPress={() => setEditing(flagged)} style={{ flex: 1 }} />}
                                <Button label="Say again" variant="soft" icon={null} onPress={sayAgain} style={{ flex: 1 }} />
                            </View>
                        </View>
                    ) : (
                        <View style={styles.sumRow}>
                            <Icon name="check-circle" size={20} color={CATEGORY_PALETTE.groceries.fg} />
                            <Text style={styles.sumText}>{items.map((i) => (i.leftover ? `Other ${fmt(i.amount)}` : fmt(i.amount))).join(' + ')} = {fmt(total)}</Text>
                        </View>
                    )}
                </View>
            )}

            {isSplit && !listening && text.trim() !== '' && (
                <View style={styles.heard}>
                    <Icon name="format-quote" size={18} color={COLORS.textSecondary} />
                    <Text style={styles.heardText}>
                        <Text style={{ fontWeight: '800', color: COLORS.textSecondary }}>Heard: </Text>“{text.trim()}”
                    </Text>
                    <TouchableOpacity onPress={sayAgain} accessibilityRole="button" hitSlop={10}>
                        <Text style={styles.sayAgain}>Say again</Text>
                    </TouchableOpacity>
                </View>
            )}

            {!isSplit && !listening && text.trim() !== '' && (
                <View style={styles.card}>
                    <Text style={styles.label}>NOTE · FROM YOUR VOICE</Text>
                    <Text style={styles.noteQuote}>“{text.trim()}”</Text>
                    {tags.length > 0 && (
                        <View style={styles.chips}>{tags.map((t) => <Chip key={t} label={`#${t}`} tone="ground" />)}</View>
                    )}
                    <View style={styles.infoBox}>
                        <Text style={styles.infoTitle}>Couldn't split this into items.</Text>
                        <Text style={styles.infoBody}>No amounts were heard, so your words are kept as a note on the whole {fmt(total)}.</Text>
                        <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
                            <Button label="Add items by hand" icon={null} onPress={addByHand} style={{ flex: 1 }} />
                            <Button label="Say amounts" variant="soft" icon={null} onPress={sayAgain} style={{ flex: 1 }} />
                        </View>
                    </View>
                    <Text style={styles.hint}>One thing, one amount? “It was a shirt” names the whole payment. Say an item with its amount to split it.</Text>
                </View>
            )}

            {!listening && (
                <TextInput
                    value={text}
                    onChangeText={setText}
                    onEndEditing={() => { if (!itemsTouched.current) splitFrom(text); }}
                    multiline
                    placeholder='Or type it: "a shirt for 600 and socks for 400"'
                    accessibilityLabel="Note"
                    style={styles.note}
                />
            )}
            {error && <Text style={styles.error}>{error}</Text>}

            {!isSplit && !listening && (
                <View style={styles.chips}>
                    <Chip label={CATEGORY_LABELS[category] ?? category} palette={getPaletteKey(category)} icon={suggested && suggested === category && tx.category === 'other' ? 'auto-awesome' : undefined} />
                </View>
            )}

            {!listening && (
                <View style={styles.moodCard}>
                    <Text style={styles.label}>HOW DID IT FEEL? · optional</Text>
                    <MoodPicker value={mood} onChange={setMood} />
                </View>
            )}

            <ItemSheet
                item={editing}
                items={items}
                total={total}
                baseCategory={baseCategory}
                fmt={fmt}
                onCancel={() => setEditing(null)}
                onSave={saveItem}
                onDelete={deleteItem}
            />
        </Frame>
    );
}

const PICK: TransactionCategory[] = ['shopping', 'dining', 'groceries', 'transport', 'entertainment', 'health', 'utilities', 'other'];

/** Canvas "50 Fix an item": name, amount, category, and the split updating as you type. */
function ItemSheet({
    item,
    items,
    total,
    baseCategory,
    fmt,
    onCancel,
    onSave,
    onDelete,
}: {
    item: Draft | null;
    items: Draft[];
    total: number;
    baseCategory: TransactionCategory;
    fmt: (n: number) => string;
    onCancel: () => void;
    onSave: (d: Draft) => void;
    onDelete: (key: string) => void;
}) {
    const [name, setName] = useState('');
    const [amount, setAmount] = useState('');
    const [cat, setCat] = useState<TransactionCategory>(baseCategory);

    useEffect(() => {
        if (!item) return;
        setName(item.leftover ? '' : item.name);
        setAmount(item.amount ? String(item.amount) : '');
        setCat(item.category);
    }, [item]);

    const value = parseFloat(amount.replace(/[^\d.]/g, '')) || 0;
    const exists = !!item && items.some((i) => i.key === item.key);
    const preview = item ? withLeftover(
        exists ? items.map((i) => (i.key === item.key ? { ...i, name: name || i.name, amount: value, leftover: false } : i)) : [...items, { ...item, name: name || 'New item', amount: value }],
        total,
        baseCategory,
    ) : [];
    const previewSum = preview.reduce((s, i) => s + i.amount, 0);
    const cats = Array.from(new Set([baseCategory, ...PICK]));

    return (
        <BottomSheet visible={!!item} onClose={onCancel} label="Fix item">
            {item && (
                <View style={{ gap: SPACING.md }}>
                    <View style={styles.sheetHead}>
                        <Text style={styles.sheetTitle} accessibilityRole="header">{exists ? 'Fix item' : 'Add item'}</Text>
                        {exists && (
                            <Button label="Delete" variant="soft" icon="delete" onPress={() => onDelete(item.key)} />
                        )}
                    </View>
                    <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
                        <View style={{ flex: 1.3, gap: 6 }}>
                            <Text style={styles.label}>NAME</Text>
                            <TextInput value={name} onChangeText={setName} placeholder="e.g. Socks" accessibilityLabel="Item name" style={styles.field} />
                        </View>
                        <View style={{ flex: 1, gap: 6 }}>
                            <Text style={styles.label}>AMOUNT</Text>
                            <TextInput value={amount} onChangeText={setAmount} keyboardType="numeric" placeholder="0" accessibilityLabel="Item amount" style={[styles.field, styles.fieldAmount]} />
                        </View>
                    </View>
                    <Text style={styles.label}>CATEGORY · same as the payment unless you change it</Text>
                    <View style={styles.chips} accessibilityRole="radiogroup">
                        {cats.map((c) => (
                            <Chip key={c} label={CATEGORY_LABELS[c] ?? c} palette={getPaletteKey(c)} selected={c === cat} icon={c === cat ? 'check' : undefined} onPress={() => setCat(c)} />
                        ))}
                    </View>
                    <View style={styles.previewBox} accessibilityLiveRegion="polite">
                        <Text style={styles.label}>{fmt(total)} FROM THE BANK · UPDATES AS YOU TYPE</Text>
                        {preview.map((p) => (
                            <View key={p.key} style={styles.previewRow}>
                                <Text style={[styles.previewText, p.leftover && { color: CATEGORY_PALETTE.groceries.fg }]}>{p.leftover ? 'Other · left over' : p.name}</Text>
                                <Text style={[styles.previewText, { fontWeight: '800' }]}>{fmt(p.amount)}</Text>
                            </View>
                        ))}
                        {previewSum > total + 0.001 && <Text style={styles.error}>Items add up to {fmt(previewSum)}, more than {fmt(total)}.</Text>}
                    </View>
                    <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
                        <Button label="Cancel" variant="soft" icon={null} onPress={onCancel} style={{ flex: 1 }} />
                        <Button
                            label="Save item"
                            icon={null}
                            disabled={!name.trim() || value <= 0}
                            onPress={() => onSave({ ...item, name: name.trim(), amount: Math.round(value * 100) / 100, category: cat })}
                            style={{ flex: 1.4 }}
                        />
                    </View>
                </View>
            )}
        </BottomSheet>
    );
}

const styles = StyleSheet.create({
    tx: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, backgroundColor: COLORS.surface, borderRadius: 24, padding: SPACING.md, ...SHADOWS.sm },
    txIcon: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
    statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACING.sm, flexWrap: 'wrap' },
    langRow: { flexDirection: 'row', gap: SPACING.sm },
    liveChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: CATEGORY_PALETTE.dining.bg, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 12 },
    liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FF7A3D' },
    liveText: { fontSize: 13, fontWeight: '800', color: CATEGORY_PALETTE.dining.fg },
    engineChip: { fontSize: 12, fontWeight: '800', color: COLORS.textSecondary, backgroundColor: COLORS.surface, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 12, overflow: 'hidden' },
    liveWords: { fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.5, color: COLORS.text },
    txName: { fontSize: 18, fontWeight: '800', color: COLORS.text },
    txMeta: { fontSize: 12, fontWeight: '700', color: COLORS.textSecondary },
    txAmount: { fontSize: 24, fontWeight: '800', color: COLORS.text },
    card: { backgroundColor: COLORS.surface, borderRadius: 28, padding: SPACING.lg, gap: SPACING.sm, ...SHADOWS.sm },
    cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACING.sm },
    label: { fontSize: 12, fontWeight: '800', letterSpacing: 0.6, color: COLORS.textSecondary },
    itemRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, minHeight: 56, borderRadius: 16, paddingHorizontal: 4 },
    itemFlagged: { backgroundColor: '#FFF1E8', paddingHorizontal: SPACING.sm },
    itemIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    itemIconLeft: { borderWidth: 2, borderStyle: 'dashed', borderColor: COLORS.textSecondary },
    itemName: { fontSize: 16, fontWeight: '800', color: COLORS.text },
    itemSub: { fontSize: 12, fontWeight: '700', color: COLORS.textSecondary },
    itemAmount: { fontSize: 20, fontWeight: '800', color: COLORS.text },
    sumRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, backgroundColor: COLORS.background, borderRadius: 16, padding: SPACING.md },
    sumText: { flex: 1, fontSize: 13, fontWeight: '800', color: COLORS.text },
    overBox: { backgroundColor: CATEGORY_PALETTE.bills.bg, borderRadius: 20, padding: SPACING.md, gap: SPACING.sm },
    overText: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: CATEGORY_PALETTE.bills.fg },
    noteQuote: { fontSize: 20, lineHeight: 27, fontWeight: '800', color: COLORS.text },
    infoBox: { backgroundColor: COLORS.background, borderRadius: 20, padding: SPACING.md, gap: SPACING.sm },
    infoTitle: { fontSize: 15, fontWeight: '800', color: COLORS.text },
    infoBody: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: COLORS.textSecondary },
    heard: { flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.sm, paddingHorizontal: 6 },
    heardText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '600', color: COLORS.text },
    sayAgain: { fontSize: 13, fontWeight: '800', color: CATEGORY_PALETTE.groceries.fg, textDecorationLine: 'underline' },
    hint: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: COLORS.textSecondary },
    holdHint: { textAlign: 'center', fontSize: 14, fontWeight: '800', color: CATEGORY_PALETTE.groceries.fg },
    bar: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm, minHeight: 72 },
    barLive: { minHeight: 104, backgroundColor: COLORS.surface, borderRadius: 52, paddingHorizontal: SPACING.sm },
    side: { flex: 1, justifyContent: 'center' },
    micSlot: { width: 104, height: 104, alignItems: 'center', justifyContent: 'center' },
    mic: { width: 72, height: 72, borderRadius: 36, backgroundColor: COLORS.brand, alignItems: 'center', justifyContent: 'center', ...SHADOWS.md },
    micLive: { width: 96, height: 96, borderRadius: 48, backgroundColor: COLORS.night },
    cancelSide: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    cancelDot: { width: 44, height: 44, borderRadius: 22, backgroundColor: CATEGORY_PALETTE.shopping.bg, alignItems: 'center', justifyContent: 'center' },
    timer: { fontSize: 22, fontWeight: '800', color: COLORS.text },
    timerMax: { fontSize: 13, fontWeight: '700', color: COLORS.textSecondary },
    note: { minHeight: 80, backgroundColor: COLORS.surface, borderRadius: 22, padding: SPACING.lg, fontSize: 17, lineHeight: 24, fontWeight: '700', color: COLORS.text, textAlignVertical: 'top' },
    error: { fontSize: 14, fontWeight: '800', color: COLORS.error },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
    moodCard: { backgroundColor: COLORS.surface, borderRadius: 22, padding: SPACING.md, gap: SPACING.sm },
    sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    sheetTitle: { fontSize: 26, fontWeight: '800', color: COLORS.text },
    field: { height: 56, borderRadius: 20, backgroundColor: COLORS.surface, paddingHorizontal: SPACING.md, fontSize: 18, fontWeight: '800', color: COLORS.text },
    fieldAmount: { borderWidth: 3, borderColor: COLORS.night, fontSize: 22 },
    previewBox: { backgroundColor: COLORS.surface, borderRadius: 22, padding: SPACING.md, gap: 6 },
    previewRow: { flexDirection: 'row', justifyContent: 'space-between' },
    previewText: { fontSize: 15, fontWeight: '700', color: COLORS.text },
});
