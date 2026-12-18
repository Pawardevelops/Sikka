/**
 * One payment, opened from its alert (canvas "46 One payment"): merchant,
 * amount and the raw SMS; every category with the guess already picked; an
 * optional feeling; one mic for a note or items; the account it was paid from;
 * name a new sender once. Approve or Not mine.
 */
import React, { useState } from 'react';
import { StyleSheet, View, TouchableOpacity } from 'react-native';
import { Text } from '../../components/Typography';
import { Icon } from '../../components/Icon';
import { Button, Chip, MoodPicker, useToast } from '../../components/ui';
import { COLORS, SPACING, CATEGORY_PALETTE, getPaletteKey } from '../../constants/theme';
import { useNavigation } from '../../context/NavigationContext';
import { useTransactions, CATEGORY_LABELS } from '../../context/TransactionsContext';
import { useAccounts } from '../../context/AccountsContext';
import { useCurrency } from '../../context/CurrencyContext';
import { TransactionCategory } from '../../types';
import { Frame, frameStyles } from './Frame';

const CATEGORIES: TransactionCategory[] = ['groceries', 'dining', 'transport', 'shopping', 'entertainment', 'utilities', 'health', 'transfer', 'other'];

export function JustPaidScreen({ txId }: { txId: string }) {
    const { closeScreen, openScreen, replaceScreen } = useNavigation();
    const { transactions, editTransaction, approveTransaction, ignoreTransaction, restoreTransaction } = useTransactions();
    const { activeAccounts } = useAccounts();
    const { formatAmount } = useCurrency();
    const toast = useToast();
    const tx = transactions.find((t) => t.id === txId);
    const [category, setCategory] = useState<TransactionCategory | undefined>(tx?.category);
    const [mood, setMood] = useState<string | undefined>(tx?.sentimentIds?.[0]);
    const [accountId, setAccountId] = useState<string | undefined>(tx?.accountId);
    const [pickAccount, setPickAccount] = useState(false);
    const [busy, setBusy] = useState(false);

    if (!tx) return <Frame title="Just paid"><Text style={frameStyles.muted}>This payment was removed.</Text></Frame>;

    const account = activeAccounts.find((a) => a.id === accountId);
    const pending = tx.status === 'pending';
    const cat = category ?? tx.category;
    const pair = CATEGORY_PALETTE[getPaletteKey(cat)];
    const newSender = !!tx.smsSender && !tx.ruleId;

    const changes = () => ({
        ...(cat !== tx.category ? { category: cat } : {}),
        ...(accountId && accountId !== tx.accountId ? { accountId } : {}),
        ...(mood !== tx.sentimentIds?.[0] ? { sentimentIds: mood ? [mood] : [] } : {}),
    });

    const approve = async () => {
        setBusy(true);
        try {
            const u = changes();
            if (Object.keys(u).length) await editTransaction(tx.id, u);
            if (pending) await approveTransaction(tx.id);
            toast.show({ message: `${tx.merchant} saved as ${CATEGORY_LABELS[cat] ?? cat}`, icon: 'check' });
            closeScreen();
        } finally {
            setBusy(false);
        }
    };

    const notMine = async () => {
        await ignoreTransaction(tx.id);
        toast.show({ message: `${tx.merchant} ${formatAmount(Math.abs(tx.amount), true)} marked not mine`, action: { label: 'Undo', onPress: () => restoreTransaction(tx.id) } });
        closeScreen();
    };

    const speak = async () => {
        // Keep what was picked here, then let the voice note finish (and approve) it.
        const u = changes();
        if (Object.keys(u).length) await editTransaction(tx.id, u);
        replaceScreen({ name: 'voiceNote', txId: tx.id, approve: pending });
    };

    return (
        <Frame
            title="Just paid"
            bottom={
                <View style={styles.bottom}>
                    <Button label="Not mine" variant="soft" icon="close" onPress={notMine} style={{ flex: 1 }} />
                    <Button label={pending ? 'Approve' : 'Save'} icon="check" onPress={approve} loading={busy} style={{ flex: 1.4 }} />
                </View>
            }
        >
            <View style={styles.card}>
                <View style={[styles.cardTop, { backgroundColor: pair.bg }]}>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.from}>From your alert</Text>
                        <Text style={styles.merchant} accessibilityRole="header">{tx.merchant}</Text>
                        <Text style={[styles.meta, { color: pair.fg }]}>
                            {new Date(tx.timestamp).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}
                            {account ? ` · ${account.name}${account.last4 ? ` ··${account.last4}` : ''}` : ''}
                        </Text>
                    </View>
                    <Text style={styles.amount}>{formatAmount(Math.abs(tx.amount), true)}</Text>
                </View>
                {!!tx.smsBody && (
                    <View style={styles.sms}>
                        <Text style={styles.smsOver}>{tx.smsSender ?? 'BANK SMS'}</Text>
                        <Text style={styles.smsText} numberOfLines={3}>{tx.smsBody}</Text>
                    </View>
                )}
            </View>

            <Text style={frameStyles.over}>SIKKU THINKS {(CATEGORY_LABELS[tx.category] ?? tx.category).toUpperCase()}</Text>
            <View style={styles.chips} accessibilityRole="radiogroup">
                {CATEGORIES.map((c) => (
                    <Chip key={c} label={CATEGORY_LABELS[c] ?? c} palette={getPaletteKey(c)} selected={c === cat} icon={c === cat ? 'check' : undefined} onPress={() => setCategory(c)} />
                ))}
            </View>

            <View style={styles.moodCard}>
                <Text style={frameStyles.over}>HOW DID IT FEEL? · optional</Text>
                <MoodPicker value={mood} onChange={setMood} />
            </View>

            <TouchableOpacity style={styles.mic} onPress={speak} accessibilityRole="button" accessibilityLabel="Voice note: say a note or the items" activeOpacity={0.85}>
                <View style={styles.micIcon}><Icon name="mic" size={26} color={COLORS.onBrand} /></View>
                <View style={{ flex: 1 }}>
                    <Text style={styles.micTitle}>Hold the mic and say it.</Text>
                    <Text style={styles.micSub}>A note, or the items: “a shirt for 600 and socks for 400”</Text>
                </View>
            </TouchableOpacity>

            <View style={styles.row}>
                <View style={{ flex: 1 }}>
                    <Text style={frameStyles.over}>PAID FROM</Text>
                    <Text style={styles.rowValue}>{account ? `${account.name}${account.last4 ? ` ··${account.last4}` : ''}` : 'Pick an account'}</Text>
                </View>
                <Button label={pickAccount ? 'Done' : 'Change'} variant="soft" icon={null} onPress={() => setPickAccount(!pickAccount)} />
            </View>
            {pickAccount && (
                <View style={styles.chips}>
                    {activeAccounts.map((a) => (
                        <Chip key={a.id} label={`${a.name}${a.last4 ? ` ··${a.last4}` : ''}`} selected={a.id === accountId} tone={a.id === accountId ? 'night' : 'surface'} onPress={() => { setAccountId(a.id); setPickAccount(false); }} />
                    ))}
                </View>
            )}

            {newSender && (
                <TouchableOpacity style={styles.row} onPress={() => openScreen({ name: 'nameSender', txId: tx.id })} accessibilityRole="button" activeOpacity={0.85}>
                    <View style={{ flex: 1 }}>
                        <Text style={frameStyles.over}>NEW SENDER · {tx.payee ?? tx.smsSender}</Text>
                        <Text style={styles.rowValue}>Name it once, file it next time</Text>
                    </View>
                    <Icon name="chevron-right" size={22} color={COLORS.text} />
                </TouchableOpacity>
            )}
        </Frame>
    );
}

const styles = StyleSheet.create({
    bottom: { flexDirection: 'row', gap: SPACING.sm },
    card: { backgroundColor: COLORS.surface, borderRadius: 32, overflow: 'hidden' },
    cardTop: { padding: SPACING.lg, flexDirection: 'row', alignItems: 'flex-start', gap: SPACING.sm },
    from: { fontSize: 12, fontWeight: '800', letterSpacing: 0.4, color: COLORS.textSecondary },
    merchant: { fontSize: 20, fontWeight: '800', color: COLORS.text },
    meta: { fontSize: 13, fontWeight: '700' },
    amount: { fontSize: 36, lineHeight: 40, fontWeight: '800', letterSpacing: -1, color: COLORS.text },
    sms: { padding: SPACING.md, gap: 2 },
    smsOver: { fontSize: 12, fontWeight: '800', color: COLORS.textSecondary },
    smsText: { fontSize: 13, lineHeight: 18, color: COLORS.text },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
    moodCard: { backgroundColor: COLORS.surface, borderRadius: 22, padding: SPACING.md, gap: SPACING.sm },
    mic: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, backgroundColor: COLORS.surface, borderRadius: 24, padding: SPACING.md },
    micIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: COLORS.brand, alignItems: 'center', justifyContent: 'center' },
    micTitle: { fontSize: 16, fontWeight: '800', color: COLORS.text },
    micSub: { fontSize: 13, lineHeight: 18, color: COLORS.textSecondary },
    row: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, backgroundColor: COLORS.surface, borderRadius: 22, padding: SPACING.md },
    rowValue: { fontSize: 15, fontWeight: '800', color: COLORS.text, marginTop: 2 },
});
