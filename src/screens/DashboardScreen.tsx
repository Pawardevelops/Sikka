/**
 * Sikka - Home
 * Design: design-system/screens/Home-v2.html
 *
 * Sikku greeting · lime net-worth hero with 6-month sparkline ·
 * bento (review / accounts / spent today) · "This week" stacked bars with
 * on-pace line · today's payments.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, ScrollView, TouchableOpacity, AppState } from 'react-native';
import Animated from 'react-native-reanimated';
import { Rise, growY, popIn, useFirstVisit } from '../motion';
import { Text } from '../components/Typography';
import { useCurrency } from '../context/CurrencyContext';
import { useAccounts } from '../context/AccountsContext';
import { useTransactions } from '../context/TransactionsContext';
import { usePrefs } from '../context/PrefsContext';
import { useOnboarding } from '../context/OnboardingContext';
import { useNavigation } from '../context/NavigationContext';
import { COLORS, SPACING, SHADOWS, CATEGORY_PALETTE } from '../constants/theme';

import { useSafeTop } from '../components/SafeScreen';
import { Icon } from '../components/Icon';
import { Sikku, IconButton } from '../components/ui';
import { TransactionRow } from '../components/TransactionRow';
import { smsAccessState, getBackupFailure } from '../services/problems';
import { upcoming, shortfalls, isLive } from '../services/plans';
import { useSubscriptions } from '../context/SubscriptionsContext';

/** A bank or wallet under this counts as "low" on Home. */
const LOW_BALANCE = 1000;
/** Height of the week chart's bars area. */
const BAR_H = 60;
import { onBackgroundDownload } from '../services/sms/modelManager';
import type { IconName } from '../components/Icon';

/** Something stopped and needs one tap to fix (canvas "52-54"). */
function useProblems() {
    const [smsOff, setSmsOff] = useState(false);
    const [backupFails, setBackupFails] = useState(0);
    const [modelFailed, setModelFailed] = useState(false);
    useEffect(() => {
        const check = () => {
            smsAccessState().then((s) => setSmsOff(s === 'off'));
            getBackupFailure().then((f) => setBackupFails(f?.count ?? 0));
        };
        check();
        const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
        const off = onBackgroundDownload((s) => setModelFailed(s?.status === 'failed'));
        return () => { sub.remove(); off(); };
    }, []);
    return { smsOff, backupFails, modelFailed };
}

function ProblemBanner({ icon, title, body, onPress }: { icon: IconName; title: string; body: string; onPress: () => void }) {
    return (
        <TouchableOpacity style={[styles.nudge, { backgroundColor: CATEGORY_PALETTE.dining.bg }]} onPress={onPress} accessibilityRole="button" activeOpacity={0.85}>
            <View style={styles.nudgeIcon}><Icon name={icon} size={22} color={CATEGORY_PALETTE.dining.fg} /></View>
            <View style={{ flex: 1 }}>
                <Text style={styles.nudgeTitle}>{title}</Text>
                <Text style={styles.nudgeBody}>{body}</Text>
            </View>
            <Icon name="chevron-right" size={22} color={COLORS.text} />
        </TouchableOpacity>
    );
}

const DAY = 86400000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function DashboardScreen() {
    const { formatAmount, balancesVisible, toggleBalancesVisible } = useCurrency();
    const { activeAccounts } = useAccounts();
    // Home is opened tens of times a day: sections rise in on the first visit only.
    const firstVisit = useFirstVisit('home');
    const { prefs, update } = usePrefs();
    // v3: the hero shows money in your accounts (same number as Assets); cards are shown as owed.
    const inAccounts = activeAccounts.filter((a) => a.type !== 'credit').reduce((s, a) => s + a.balance, 0);
    const cardOwed = activeAccounts.filter((a) => a.type === 'credit').reduce((s, a) => s + Math.abs(a.balance), 0);
    const { todayTransactions, transactions } = useTransactions();
    const { data: onboardingData } = useOnboarding();
    const safeTop = useSafeTop();
    const { openAllTransactions, openNotifyCenter, openScreen, goToTab, openAddTransactionModal, selectAccount } = useNavigation();
    const { subscriptions } = useSubscriptions();

    const live = useMemo(() => transactions.filter((t) => !t.isDeleted && t.status !== 'pending' && t.status !== 'ignored'), [transactions]);
    const pending = transactions.filter((t) => t.status === 'pending' && !t.isDeleted).length;

    // ── Numbers ──
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const monthTx = live.filter((t) => t.timestamp >= monthStart);
    const monthSpent = Math.abs(monthTx.filter((t) => t.amount < 0 && t.category !== 'transfer').reduce((s, t) => s + t.amount, 0));
    const todaySpent = Math.abs(todayTransactions.filter((t) => t.amount < 0 && t.category !== 'transfer').reduce((s, t) => s + t.amount, 0));
    const limit = onboardingData.monthlySpendLimit ?? 30000;
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const overBy = monthSpent - limit;
    const weekBudget = Math.round((limit * 7) / daysInMonth);
    // Day 7 nudge: data only on this phone and no Drive backup yet.
    const daysSinceStart = Math.floor((Date.now() - prefs.firstOpenedAt) / DAY);
    const showBackupNudge = daysSinceStart >= 7 && !onboardingData.autoBackupEnabled && !prefs.backupNudgeDismissedAt;
    // First days of a month: last month's recap is ready.
    const showRecap = now.getDate() <= 7 && live.some((t) => t.timestamp < monthStart);
    const problems = useProblems();

    // ── This week: 7 days ending today, stacked by category ──
    const week = useMemo(() => {
        const today0 = startOfDay(now);
        return Array.from({ length: 7 }, (_, i) => {
            const dayStart = today0 - (6 - i) * DAY;
            const dayTx = live.filter((t) => t.amount < 0 && t.category !== 'transfer' && t.timestamp >= dayStart && t.timestamp < dayStart + DAY);
            const byCat: Record<string, number> = {};
            dayTx.forEach((t) => { byCat[t.category] = (byCat[t.category] || 0) + Math.abs(t.amount); });
            return {
                label: new Date(dayStart).toLocaleDateString('en-IN', { weekday: 'narrow' }),
                isToday: i === 6,
                total: Object.values(byCat).reduce((a, b) => a + b, 0),
                parts: Object.entries(byCat).sort((a, b) => b[1] - a[1]),
            };
        });
    }, [live]);
    // ── Hero (canvas "18 Home"): change since the 1st, accounts row, card due, free after dues ──
    const dailyLimit = Math.round(limit / daysInMonth);
    const weekMax = Math.max(1, dailyLimit * 1.6, ...week.map((d) => d.total));
    const daysOver = week.filter((d) => d.total > dailyLimit).length;
    const weekLeft = weekBudget - week.reduce((s2, d) => s2 + d.total, 0);
    const bankAccounts = activeAccounts.filter((a) => a.type !== 'credit');
    const bankIds = new Set(bankAccounts.map((a) => a.id));
    const sinceFirst = monthTx.filter((t) => bankIds.has(t.accountId)).reduce((s, t) => s + t.amount, 0);
    const monthName = now.toLocaleDateString('en-IN', { month: 'short' });
    const dues = useMemo(() => upcoming(subscriptions.filter(isLive), activeAccounts, 14), [subscriptions, activeAccounts]);
    const shorts = useMemo(() => shortfalls(dues, activeAccounts), [dues, activeAccounts]);
    const lowIds = new Set([
        ...Object.keys(shorts),
        ...bankAccounts.filter((a) => a.type !== 'investment' && a.type !== 'bitcoin' && a.balance >= 0 && a.balance < LOW_BALANCE).map((a) => a.id),
    ]);
    const nextCard = dues.find((u) => u.card);
    const firstCard = activeAccounts.find((a) => a.type === 'credit' && a.balance !== 0);
    const cardDueText = nextCard?.card
        ? `${nextCard.card.name.split(' ')[0]} · due ${nextCard.date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
        : firstCard ? firstCard.name : '';
    const freeAfterDues = inAccounts - dues.reduce((s, u) => s + u.amount, 0);

    const hour = now.getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

    return (
        <View style={styles.container}>
            <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: safeTop + SPACING.sm }]} showsVerticalScrollIndicator={false}>
                {/* Header */}
                <Rise skip={!firstVisit} index={0} style={styles.header}>
                    <Sikku size={48} simple />
                    <View style={{ flex: 1 }}>
                        <Text style={styles.greeting}>{greeting}</Text>
                        <Text style={styles.name} accessibilityRole="header" numberOfLines={1}>
                            {onboardingData.userName?.trim() || 'Hello there'}
                        </Text>
                    </View>
                    <IconButton icon="tune" label="Settings" onPress={() => goToTab('settings')} size={48} />
                </Rise>

                {/* Money in your accounts (canvas "18 Home") */}
                <Rise skip={!firstVisit} index={1} style={styles.hero}>
                    <View style={styles.heroBlob} pointerEvents="none" />
                    <View style={styles.heroTop}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.heroLabel}>In your accounts</Text>
                            <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit>{formatAmount(inAccounts)}</Text>
                            {balancesVisible && (
                                <View style={styles.heroDelta}>
                                    <View style={styles.heroDeltaIcon}>
                                        <Icon name={sinceFirst >= 0 ? 'north-east' : 'south-east'} size={13} color={COLORS.brand} />
                                    </View>
                                    <Text style={styles.heroDeltaText}>
                                        {formatAmount(Math.abs(sinceFirst))} {sinceFirst >= 0 ? 'more' : 'less'} than on 1 {monthName}
                                    </Text>
                                </View>
                            )}
                        </View>
                        <TouchableOpacity
                            onPress={toggleBalancesVisible}
                            accessibilityRole="button"
                            accessibilityLabel={balancesVisible ? 'Hide balances' : 'Show balances'}
                            style={styles.heroEye}
                            activeOpacity={0.8}
                        >
                            <Icon name={balancesVisible ? 'visibility' : 'visibility-off'} size={20} color={COLORS.text} />
                        </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                        style={styles.accRow}
                        onPress={() => goToTab('assets')}
                        accessibilityRole="button"
                        accessibilityLabel={`${bankAccounts.length} accounts${lowIds.size ? `, ${lowIds.size} running low on money` : ''}. Opens Assets`}
                        activeOpacity={0.85}
                    >
                        <View style={styles.badges} importantForAccessibility="no-hide-descendants">
                            {bankAccounts.slice(0, 3).map((a, i) => (
                                <View
                                    key={a.id}
                                    style={[styles.badge, i > 0 && { marginLeft: -8 }, { backgroundColor: a.type === 'cash' ? CATEGORY_PALETTE.dining.fg : i === 0 ? COLORS.night : COLORS.surface }]}
                                >
                                    <Text style={[styles.badgeText, { color: i === 0 && a.type !== 'cash' ? COLORS.brand : a.type === 'cash' ? COLORS.surface : COLORS.text }]}>
                                        {a.type === 'cash' ? '₹' : a.name.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || '··'}
                                    </Text>
                                </View>
                            ))}
                            {bankAccounts.length > 3 && (
                                <View style={[styles.badge, { marginLeft: -8, backgroundColor: COLORS.surface }]}>
                                    <Text style={styles.badgeText}>+{bankAccounts.length - 3}</Text>
                                </View>
                            )}
                        </View>
                        <Text style={styles.accCount}>{bankAccounts.length} {bankAccounts.length === 1 ? 'account' : 'accounts'}</Text>
                        {lowIds.size > 0 && (
                            <View style={styles.lowChip}><Text style={styles.lowText}>{lowIds.size} low</Text></View>
                        )}
                        <Icon name="chevron-right" size={20} color={COLORS.text} />
                    </TouchableOpacity>

                    <View style={styles.heroGrid}>
                        <TouchableOpacity
                            style={styles.owedTile}
                            onPress={() => (firstCard ? selectAccount(firstCard) : goToTab('assets'))}
                            accessibilityRole="button"
                            activeOpacity={0.85}
                        >
                            <Text style={styles.tileSmallOver}>Card owed</Text>
                            <Text style={styles.tileSmallValue} numberOfLines={1} adjustsFontSizeToFit>{formatAmount(cardOwed)}</Text>
                            <Text style={[styles.tileSmallSub, { color: CATEGORY_PALETTE.shopping.fg }]} numberOfLines={1}>
                                {cardOwed > 0 ? cardDueText : 'No card dues'}
                            </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={styles.freeTile}
                            onPress={() => openScreen({ name: 'due' })}
                            accessibilityRole="button"
                            activeOpacity={0.85}
                        >
                            <Text style={[styles.tileSmallOver, { color: COLORS.brand }]}>Free after dues</Text>
                            <Text style={[styles.tileSmallValue, { color: COLORS.onNight }]} numberOfLines={1} adjustsFontSizeToFit>{formatAmount(freeAfterDues)}</Text>
                            <Text style={[styles.tileSmallSub, { color: '#D9D1C1' }]} numberOfLines={1}>
                                {dues.length} {dues.length === 1 ? 'debit' : 'debits'} in 14 days
                            </Text>
                        </TouchableOpacity>
                    </View>
                </Rise>

                {/* Three tiles: review, streak, spent today */}
                <View style={styles.tiles}>
                    <Rise skip={!firstVisit} index={2} style={{ flex: 1 }}>
                        <TouchableOpacity
                            style={[styles.tile, { backgroundColor: CATEGORY_PALETTE.dining.bg }]}
                            onPress={openNotifyCenter}
                            activeOpacity={0.85}
                            accessibilityRole="button"
                            accessibilityLabel={pending ? `Review, ${pending} waiting` : 'Review inbox, all clear'}
                        >
                            <View style={styles.tileIcon}><Icon name="move-to-inbox" size={18} color={CATEGORY_PALETTE.dining.fg} /></View>
                            <View>
                                <Animated.View key={pending} entering={popIn()}>
                                    <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit>{pending ? `${pending} waiting` : 'All clear'}</Text>
                                </Animated.View>
                                <Text style={[styles.tileLabel, { color: CATEGORY_PALETTE.dining.fg }]}>{pending ? 'to review' : 'nothing to review'}</Text>
                            </View>
                        </TouchableOpacity>
                    </Rise>
                    <Rise skip={!firstVisit} index={3} style={{ flex: 1 }}>
                        <View style={[styles.tile, { backgroundColor: CATEGORY_PALETTE.fun.bg }]}>
                            <View style={styles.tileIcon}><Icon name="local-fire-department" size={18} color={CATEGORY_PALETTE.fun.fg} /></View>
                            <View>
                                <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit>{prefs.streak.count} {prefs.streak.count === 1 ? 'day' : 'days'}</Text>
                                <Text style={[styles.tileLabel, { color: CATEGORY_PALETTE.fun.fg }]}>review streak</Text>
                            </View>
                        </View>
                    </Rise>
                    <Rise skip={!firstVisit} index={3} style={{ flex: 1 }}>
                        <View style={[styles.tile, { backgroundColor: CATEGORY_PALETTE.bills.bg }]}>
                            <View style={styles.tileIcon}><Icon name="schedule" size={18} color={CATEGORY_PALETTE.bills.fg} /></View>
                            <View>
                                <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit>{formatAmount(todaySpent)}</Text>
                                <Text style={[styles.tileLabel, { color: CATEGORY_PALETTE.bills.fg }]}>spent today</Text>
                            </View>
                        </View>
                    </Rise>
                </View>

                {/* This week: a bar per day against the daily limit */}
                <Rise skip={!firstVisit} index={4} style={styles.weekCard}>
                    <View style={styles.weekHead}>
                        <View>
                            <Text style={styles.weekOver}>THIS WEEK</Text>
                            <Text style={styles.weekTitle}>
                                {formatAmount(week.reduce((s2, d) => s2 + d.total, 0))}
                                <Text style={styles.weekOf}> of {formatAmount(weekBudget)}</Text>
                            </Text>
                        </View>
                        <View style={[styles.paceChip, overBy > 0 && { backgroundColor: CATEGORY_PALETTE.shopping.bg }]}>
                            <View style={[styles.paceDot, overBy > 0 && { backgroundColor: COLORS.error }]} />
                            <Text style={[styles.paceText, overBy > 0 && { color: CATEGORY_PALETTE.shopping.fg }]}>{overBy > 0 ? 'Over limit' : 'On pace'}</Text>
                        </View>
                    </View>
                    <View
                        style={styles.bars}
                        accessible
                        accessibilityLabel={`Daily spend this week against a ${formatAmount(dailyLimit)} a day limit. ${daysOver} ${daysOver === 1 ? 'day' : 'days'} over.`}
                    >
                        <View style={[styles.limitLine, { bottom: (dailyLimit / weekMax) * BAR_H }]} pointerEvents="none" />
                        <Text style={[styles.limitLabel, { bottom: (dailyLimit / weekMax) * BAR_H + 4 }]}>{formatAmount(dailyLimit)}/day</Text>
                        {week.map((d, i) => {
                            const over = d.total > dailyLimit;
                            const showTag = d.isToday || (over && d.total === Math.max(...week.map((w) => w.total)));
                            const h = d.total === 0 ? 4 : Math.max(8, (d.total / weekMax) * BAR_H);
                            return (
                                <Animated.View key={i} entering={firstVisit ? growY(i) : undefined} style={styles.barCol}>
                                    {showTag && d.total > 0 && (
                                        <View style={styles.barTag}><Text style={styles.barTagText}>{formatAmount(d.total)}</Text></View>
                                    )}
                                    <View
                                        style={[
                                            styles.barPart,
                                            {
                                                height: h,
                                                backgroundColor: d.total === 0 ? COLORS.surfaceSunk : d.isToday ? COLORS.night : over ? '#FF7A3D' : CATEGORY_PALETTE.groceries.bg,
                                            },
                                        ]}
                                    />
                                </Animated.View>
                            );
                        })}
                    </View>
                    <View style={styles.days}>
                        {week.map((d, i) => (
                            <Text key={i} style={[styles.day, d.isToday && { color: COLORS.text }]}>{d.label}</Text>
                        ))}
                    </View>
                    <Text style={styles.weekFoot}>
                        {daysOver} {daysOver === 1 ? 'day' : 'days'} over · {formatAmount(Math.abs(weekLeft))} {weekLeft >= 0 ? 'under budget' : 'over budget'}
                    </Text>
                </Rise>

                {problems.smsOff && (
                    <Rise skip={!firstVisit} index={5}>
                        <ProblemBanner icon="sms-failed" title="Sikka can't read bank SMS right now" body="New payments aren't caught. Tap to turn it back on." onPress={() => openScreen({ name: 'smsOff' })} />
                    </Rise>
                )}
                {problems.modelFailed && (
                    <Rise skip={!firstVisit} index={5}>
                        <ProblemBanner icon="error-outline" title="The AI model didn't download" body="Known banks still work. Tap to retry." onPress={() => openScreen({ name: 'modelFailed' })} />
                    </Rise>
                )}
                {problems.backupFails >= 3 && (
                    <Rise skip={!firstVisit} index={5}>
                        <ProblemBanner icon="cloud-off" title={`Backup didn't finish ${problems.backupFails} times in a row`} body="Your last good backup is safe. Tap to fix it." onPress={() => openScreen({ name: 'backupFailed' })} />
                    </Rise>
                )}
                {showBackupNudge && (
                    <Rise skip={!firstVisit} index={5}>
                        <TouchableOpacity style={styles.nudge} onPress={() => openScreen({ name: 'backup' })} accessibilityRole="button" activeOpacity={0.85}>
                            <View style={styles.nudgeIcon}><Icon name="cloud-upload" size={22} color={CATEGORY_PALETTE.transport.fg} /></View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.nudgeTitle}>Day {daysSinceStart}: your data is only on this phone</Text>
                                <Text style={styles.nudgeBody}>Back up to Google Drive in 1 tap</Text>
                            </View>
                            <TouchableOpacity
                                onPress={() => update({ backupNudgeDismissedAt: Date.now() })}
                                accessibilityRole="button"
                                accessibilityLabel="Dismiss backup reminder"
                                hitSlop={12}
                            >
                                <Icon name="close" size={20} color={CATEGORY_PALETTE.transport.fg} />
                            </TouchableOpacity>
                        </TouchableOpacity>
                    </Rise>
                )}
                {showRecap && (
                    <Rise skip={!firstVisit} index={5}>
                        <TouchableOpacity style={[styles.nudge, { backgroundColor: CATEGORY_PALETTE.bills.bg }]} onPress={() => openScreen({ name: 'recap' })} accessibilityRole="button" activeOpacity={0.85}>
                            <View style={styles.nudgeIcon}><Icon name="insights" size={22} color={CATEGORY_PALETTE.bills.fg} /></View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.nudgeTitle}>
                                    Your {new Date(now.getFullYear(), now.getMonth() - 1, 1).toLocaleDateString('en-IN', { month: 'long' })} recap is ready
                                </Text>
                                <Text style={styles.nudgeBody}>Where it went, what you regret, what to cut</Text>
                            </View>
                            <Icon name="chevron-right" size={22} color={COLORS.text} />
                        </TouchableOpacity>
                    </Rise>
                )}

                {/* Today */}
                <Rise skip={!firstVisit} index={5} style={styles.todayHead}>
                    <Text style={styles.todayTitle}>Today</Text>
                    <TouchableOpacity onPress={openAllTransactions} accessibilityRole="button" hitSlop={10}>
                        <Text style={styles.seeAll}>See all</Text>
                    </TouchableOpacity>
                </Rise>
                <Rise skip={!firstVisit} index={6} style={{ gap: 10 }}>
                    {todayTransactions.length === 0 ? (
                        <TouchableOpacity style={styles.empty} onPress={() => openAddTransactionModal()} activeOpacity={0.85} accessibilityRole="button">
                            <Sikku size={44} mood="sleepy" />
                            <View style={{ flex: 1 }}>
                                <Text style={styles.emptyTitle}>Nothing spent today</Text>
                                <Text style={styles.emptyBody}>Payments from SMS show up here. Tap to add one by hand.</Text>
                            </View>
                        </TouchableOpacity>
                    ) : (
                        todayTransactions.slice(0, 3).map((tx) => (
                            <TransactionRow key={tx.id} transaction={tx} onPress={() => openScreen({ name: 'paymentStory', txId: tx.id })} />
                        ))
                    )}
                </Rise>
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: COLORS.background },
    reviewAmount: { fontSize: 15, fontWeight: '800', color: CATEGORY_PALETTE.dining.fg, marginTop: 2 },
    weekOver: { fontSize: 12, fontWeight: '800', letterSpacing: 0.6, color: COLORS.textSecondary },
    weekOf: { fontSize: 15, fontWeight: '700', color: COLORS.textSecondary },
    nudge: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, backgroundColor: CATEGORY_PALETTE.transport.bg, borderRadius: 26, padding: SPACING.lg },
    nudgeIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: COLORS.surface, alignItems: 'center', justifyContent: 'center' },
    nudgeTitle: { fontSize: 15, fontWeight: '800', color: COLORS.text },
    nudgeBody: { fontSize: 13, fontWeight: '600', color: COLORS.textSecondary, marginTop: 2 },
    scroll: { paddingHorizontal: SPACING.lg, paddingBottom: 130, gap: SPACING.md },

    header: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
    greeting: { fontSize: 14, fontWeight: '600', color: COLORS.textSecondary },
    name: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, color: COLORS.text },

    hero: { backgroundColor: COLORS.brand, borderRadius: 34, paddingTop: 18, paddingHorizontal: 18, paddingBottom: 16, gap: 14, overflow: 'hidden' },
    heroBlob: { position: 'absolute', right: -46, top: -46, width: 150, height: 150, borderRadius: 75, backgroundColor: '#B8D75A' },
    heroTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    heroLabel: { fontSize: 14, fontWeight: '700', color: CATEGORY_PALETTE.groceries.fg },
    heroValue: { fontSize: 40, lineHeight: 46, fontWeight: '800', letterSpacing: -1.5, color: COLORS.onBrand, marginTop: 2 },
    heroDelta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
    heroDeltaIcon: { width: 20, height: 20, borderRadius: 10, backgroundColor: COLORS.night, alignItems: 'center', justifyContent: 'center' },
    heroDeltaText: { fontSize: 13, fontWeight: '800', color: CATEGORY_PALETTE.groceries.fg },
    heroEye: { width: 44, height: 44, borderRadius: 22, backgroundColor: COLORS.surface, alignItems: 'center', justifyContent: 'center' },
    accRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingLeft: 7, paddingRight: 10, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.5)' },
    badges: { flexDirection: 'row' },
    badge: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: COLORS.brand, alignItems: 'center', justifyContent: 'center' },
    badgeText: { fontSize: 12, fontWeight: '800', color: COLORS.text },
    accCount: { flex: 1, fontSize: 15, fontWeight: '800', color: COLORS.text },
    lowChip: { backgroundColor: CATEGORY_PALETTE.shopping.bg, borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 },
    lowText: { fontSize: 12, fontWeight: '800', color: CATEGORY_PALETTE.shopping.fg },
    heroGrid: { flexDirection: 'row', gap: 8 },
    owedTile: { flex: 1, backgroundColor: COLORS.surface, borderRadius: 20, paddingVertical: 10, paddingHorizontal: 12, gap: 2 },
    freeTile: { flex: 1, backgroundColor: COLORS.night, borderRadius: 20, paddingVertical: 10, paddingHorizontal: 12, gap: 2 },
    tileSmallOver: { fontSize: 12, fontWeight: '800', color: COLORS.textSecondary },
    tileSmallValue: { fontSize: 20, lineHeight: 24, fontWeight: '800', color: COLORS.text },
    tileSmallSub: { fontSize: 12, fontWeight: '800' },

    tiles: { flexDirection: 'row', gap: 8 },
    tile: { height: 104, borderRadius: 24, padding: 12, justifyContent: 'space-between' },
    tileIcon: { width: 32, height: 32, borderRadius: 16, backgroundColor: COLORS.surface, alignItems: 'center', justifyContent: 'center' },
    tileValue: { fontSize: 18, lineHeight: 21, fontWeight: '800', color: COLORS.text },
    tileLabel: { fontSize: 12, fontWeight: '700', marginTop: 2 },

    weekCard: { backgroundColor: COLORS.surface, borderRadius: 30, paddingVertical: SPACING.lg, paddingHorizontal: 18, gap: 10, ...SHADOWS.md },
    weekHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: SPACING.sm },
    weekTitle: { fontSize: 22, fontWeight: '800', color: COLORS.text },
    paceChip: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: CATEGORY_PALETTE.groceries.bg, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 10 },
    paceDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: CATEGORY_PALETTE.groceries.fg },
    paceText: { fontSize: 12, fontWeight: '800', color: CATEGORY_PALETTE.groceries.fg },
    bars: { flexDirection: 'row', gap: 6, alignItems: 'flex-end', height: BAR_H, marginTop: 18 },
    barCol: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', transformOrigin: 'bottom' },
    barTag: { backgroundColor: COLORS.night, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, marginBottom: 4 },
    barTagText: { fontSize: 11, fontWeight: '800', color: COLORS.onNight },
    limitLine: { position: 'absolute', left: 0, right: 0, borderTopWidth: 2, borderStyle: 'dashed', borderColor: '#BDB4A3' },
    limitLabel: { position: 'absolute', right: 0, fontSize: 12, fontWeight: '800', color: COLORS.textSecondary, backgroundColor: COLORS.surface, paddingHorizontal: 2 },
    weekFoot: { fontSize: 13, fontWeight: '700', color: COLORS.textSecondary },
    barPart: { borderRadius: 6 },
    days: { flexDirection: 'row', gap: 8 },
    day: { flex: 1, textAlign: 'center', fontSize: 12, fontWeight: '700', color: COLORS.textSecondary },

    todayHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: SPACING.xs, paddingHorizontal: 2 },
    todayTitle: { fontSize: 17, fontWeight: '800', color: COLORS.text },
    seeAll: { fontSize: 14, fontWeight: '800', color: COLORS.primary },
    empty: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, backgroundColor: COLORS.surface, borderRadius: 26, padding: SPACING.lg, ...SHADOWS.md },
    emptyTitle: { fontSize: 16, fontWeight: '800', color: COLORS.text },
    emptyBody: { fontSize: 13, lineHeight: 18, color: COLORS.textSecondary, marginTop: 2 },
});
