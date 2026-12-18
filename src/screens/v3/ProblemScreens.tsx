/**
 * When something stops quietly (canvas "52 AI model didn't download",
 * "53 SMS access is off", "54 Backup didn't finish"): say what stopped, what
 * still works, that nothing is lost, and the one thing that fixes it.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, View, Linking, AppState } from 'react-native';
import { getFreeDiskStorageAsync } from 'expo-file-system/legacy';
import { Text } from '../../components/Typography';
import { Icon, IconName } from '../../components/Icon';
import { Button, Toggle } from '../../components/ui';
import { COLORS, SPACING, CATEGORY_PALETTE } from '../../constants/theme';
import { useNavigation } from '../../context/NavigationContext';
import { useTransactions } from '../../context/TransactionsContext';
import { useAccounts } from '../../context/AccountsContext';
import { useBackup, driveErrorMessage } from '../../hooks/useBackup';
import { SMS_MODELS, getSmsModel } from '../../services/sms/models';
import { onBackgroundDownload, startBackgroundDownload, DownloadState, getWifiOnly, setWifiOnly } from '../../services/sms/modelManager';
import { unreadBankSms } from '../../services/sms';
import { smsAccessState, getBackupFailure, BackupFailure, modelErrorReason } from '../../services/problems';
import { Frame, frameStyles } from './Frame';
import { allowSystemDialog } from '../../context/SecurityContext';

function Why({ text }: { text: string }) {
    return (
        <View style={styles.why}>
            <Text style={frameStyles.over}>WHY</Text>
            <Text style={styles.whyText}>{text}</Text>
        </View>
    );
}

function Row({ icon, title, sub, tone }: { icon: IconName; title: string; sub?: string; tone?: 'stop' | 'ok' }) {
    const pal = tone === 'stop' ? CATEGORY_PALETTE.shopping : CATEGORY_PALETTE.groceries;
    return (
        <View style={styles.row}>
            <View style={[styles.rowIcon, { backgroundColor: pal.bg }]}>
                <Icon name={icon} size={18} color={pal.fg} />
            </View>
            <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{title}</Text>
                {sub ? <Text style={frameStyles.muted}>{sub}</Text> : null}
            </View>
        </View>
    );
}

// ==================== 52 AI MODEL DIDN'T DOWNLOAD ====================

export function ModelFailedScreen() {
    const { openScreen, closeScreen } = useNavigation();
    const [state, setState] = useState<DownloadState | null>(null);
    const [freeMb, setFreeMb] = useState<number | null>(null);

    const [wifiOnly, setWifi] = useState(true);
    const [waiting, setWaiting] = useState(0);
    useEffect(() => onBackgroundDownload(setState), []);
    useEffect(() => {
        getWifiOnly().then(setWifi);
        unreadBankSms().then((m) => setWaiting(m.length)).catch(() => undefined);
    }, []);
    useEffect(() => {
        getFreeDiskStorageAsync().then((b) => setFreeMb(b / 1e6)).catch(() => setFreeMb(null));
    }, [state?.status]);

    const model = getSmsModel(state?.modelId);
    // Back on track: nothing to show here.
    if (state?.status === 'done') {
        return (
            <Frame title="AI model" big>
                <View style={frameStyles.card}>
                    <Text style={styles.headline}>{model?.name ?? 'The'} model is ready</Text>
                    <Text style={frameStyles.muted}>New-format bank SMS are read on this phone from now on.</Text>
                </View>
                <Button label="Done" icon="check" onPress={closeScreen} />
            </Frame>
        );
    }
    if (!model) {
        return (
            <Frame title="AI model" big>
                <Text style={frameStyles.muted}>No model download is waiting.</Text>
                <Button label="Pick an AI model" onPress={() => openScreen({ name: 'modelPick' })} />
            </Frame>
        );
    }

    const running = state?.status === 'running';
    const { why, storage } = modelErrorReason(state?.error, model.sizeMb, freeMb);
    const smaller = SMS_MODELS.filter((m) => m.sizeMb < model.sizeMb).sort((a, b) => b.sizeMb - a.sizeMb)[0];
    const smallerFits = smaller && (freeMb === null || freeMb >= smaller.sizeMb);

    return (
        <Frame title="AI model" big>
            <View style={[frameStyles.card, styles.alert]}>
                <View style={styles.alertIcon}><Icon name={running ? 'downloading' : 'error-outline'} size={26} color={CATEGORY_PALETTE.dining.fg} /></View>
                <Text style={styles.headline}>{running ? 'Downloading again' : 'Download stopped'}</Text>
                <Text style={frameStyles.muted}>
                    {model.name} model · {running ? `${Math.round((state?.progress ?? 0) * 100)}% of ${model.sizeMb} MB` : (state?.progress ?? 0) > 0 ? `stopped at ${Math.round((state?.progress ?? 0) * 100)}% of ${model.sizeMb} MB` : `${model.sizeMb} MB`}
                </Text>
                {!running && <Why text={why} />}
                {!running && (
                    <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
                        <Button label="Retry" icon="refresh" onPress={() => startBackgroundDownload(model)} style={{ flex: 1 }} />
                        {storage && <Button label="Free up space" variant="soft" icon="open-in-new" onPress={() => { allowSystemDialog(); Linking.openSettings(); }} style={{ flex: 1 }} />}
                    </View>
                )}
            </View>

            {smaller && !running && (
                <Button
                    label={`Use the smaller ${smaller.name} model · ${smaller.sizeMb} MB${smallerFits ? ' · fits now' : ''}`}
                    variant="soft"
                    icon="swap-horiz"
                    onPress={() => startBackgroundDownload(smaller)}
                />
            )}

            <Text style={frameStyles.over}>UNTIL IT'S READY</Text>
            <View style={frameStyles.card}>
                <Row icon="check" title="Known banks still work." sub="HDFC, ICICI, SBI and Axis SMS are read as before." />
                <Row icon="schedule" title={waiting > 0 ? `${waiting} new-format SMS ${waiting === 1 ? 'is' : 'are'} waiting.` : 'New-format SMS wait.'} sub="They are read as soon as the model is ready." />
            </View>
            <View style={[frameStyles.card, styles.switchRow]}>
                <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>Download on Wi-Fi only</Text>
                    <Text style={frameStyles.muted}>{wifiOnly ? 'Retries by itself when on Wi-Fi' : 'Retry by hand with the button above'}</Text>
                </View>
                <Toggle value={wifiOnly} onValueChange={(v: boolean) => { setWifi(v); void setWifiOnly(v); }} label="Download on Wi-Fi only" />
            </View>
            <Text style={frameStyles.muted}>You also see this on Home and in one alert, sent once. Nothing leaves your phone while it downloads.</Text>
        </Frame>
    );
}

// ==================== 53 SMS ACCESS IS OFF ====================

export function SmsOffScreen() {
    const { closeScreen } = useNavigation();
    const [on, setOn] = useState(false);

    // Coming back from Android settings: check again, and close once it's on.
    useEffect(() => {
        const check = () => smsAccessState().then((s) => setOn(s === 'on'));
        check();
        const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
        return () => sub.remove();
    }, []);

    if (on) {
        return (
            <Frame title="SMS access" big>
                <View style={frameStyles.card}>
                    <Text style={styles.headline}>SMS access is back on</Text>
                    <Text style={frameStyles.muted}>New payments are caught again. Run Sync SMS to catch the ones from while it was off.</Text>
                </View>
                <Button label="Done" icon="check" onPress={closeScreen} />
            </Frame>
        );
    }

    return (
        <Frame
            title="SMS access"
            big
            bottom={
                <View style={{ gap: SPACING.sm }}>
                    <Button label="Open settings" icon="open-in-new" onPress={() => { allowSystemDialog(); Linking.openSettings(); }} />
                    <Button label="Not now" variant="outline" icon={null} onPress={closeScreen} />
                </View>
            }
        >
            <View style={[frameStyles.card, styles.alert]}>
                <View style={styles.alertIcon}><Icon name="sms-failed" size={26} color={CATEGORY_PALETTE.dining.fg} /></View>
                <Text style={styles.headline}>Sikka can't read bank SMS right now</Text>
                <Text style={frameStyles.body}>SMS access is off. Android turns it off for apps you haven't opened in a while, or it was switched off in settings.</Text>
            </View>

            <Text style={frameStyles.over}>STOPPED</Text>
            <View style={frameStyles.card}>
                <Row icon="block" tone="stop" title="New payments aren't caught" />
                <Row icon="sync-disabled" tone="stop" title="Sync SMS won't run" />
            </View>

            <Text style={frameStyles.over}>STILL WORKS</Text>
            <View style={frameStyles.card}>
                <Row icon="edit" title="Add by hand and voice" />
                <Row icon="inventory-2" title="Everything you saved" />
            </View>

            <View style={frameStyles.card}>
                <Text style={styles.rowTitle}>Nothing is lost.</Text>
                <Text style={frameStyles.muted}>Once it's back on, Sync SMS catches payments from while it was off (up to 30 days).</Text>
                <Text style={frameStyles.muted}>In settings: Permissions › SMS › Allow</Text>
            </View>
        </Frame>
    );
}

// ==================== 54 BACKUP DIDN'T FINISH ====================

export function BackupFailedScreen() {
    const { openScreen, closeScreen } = useNavigation();
    const { transactions } = useTransactions();
    const { accounts } = useAccounts();
    const [failure, setFailure] = useState<BackupFailure | null | undefined>(undefined);
    const reload = () => getBackupFailure().then(setFailure);
    const { lastBackup, isSyncing, manualBackup, exportLocalBackup, toggleDriveBackup } = useBackup({ onFailed: reload });

    useEffect(() => { reload(); }, []);
    // A retry that worked clears the failure.
    useEffect(() => { if (!isSyncing) reload(); }, [isSyncing]);

    if (failure === undefined) return <Frame title="Backup" big><Text style={frameStyles.muted}>Checking…</Text></Frame>;

    if (!failure) {
        return (
            <Frame title="Backup" big>
                <View style={frameStyles.card}>
                    <Text style={styles.headline}>Backup is up to date</Text>
                    <Text style={frameStyles.muted}>{lastBackup ? `Last backup ${lastBackup}.` : 'No failed backups.'}</Text>
                </View>
                <Button label="Done" icon="check" onPress={closeScreen} />
            </Frame>
        );
    }

    const when = new Date(failure.at).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const payments = transactions.filter((t) => !t.isDeleted).length;
    const why = driveErrorMessage({ message: failure.error }, 'Google Drive stopped the upload before it finished.');
    const signInIssue = /sign in|refused access/i.test(why);

    return (
        <Frame title="Backup" big>
            <View style={[frameStyles.card, styles.alert]}>
                <View style={styles.alertIcon}><Icon name="cloud-off" size={26} color={CATEGORY_PALETTE.dining.fg} /></View>
                <Text style={styles.headline}>{failure.count > 1 ? `The last ${failure.count} backups didn't finish` : "The last backup didn't finish"}</Text>
                <Text style={frameStyles.muted}>Google Drive · {when}</Text>
                <Why text={why} />
                <View style={{ flexDirection: 'row', gap: SPACING.sm }}>
                    <Button label="Try again" icon="refresh" loading={isSyncing} onPress={() => manualBackup(true)} style={{ flex: 1 }} />
                    <Button label="Open Drive" variant="soft" icon="open-in-new" onPress={() => Linking.openURL('https://drive.google.com/settings/storage')} style={{ flex: 1 }} />
                </View>
            </View>

            <View style={frameStyles.card}>
                <Text style={styles.rowTitle}>{lastBackup ? 'Your last good backup is safe.' : 'No backup has finished yet.'}</Text>
                <Text style={frameStyles.muted}>
                    {lastBackup ? `${lastBackup} · ` : ''}{payments.toLocaleString('en-IN')} payments · {accounts.length} accounts on this phone
                </Text>
            </View>

            <Text style={frameStyles.over}>KEEP A COPY ANYWAY</Text>
            <Button label="Save to this phone · encrypted file" variant="soft" icon="save-alt" onPress={exportLocalBackup} />
            <Button
                label={signInIssue ? 'Sign in to Drive again' : 'Use another Google account'}
                variant="soft"
                icon="switch-account"
                onPress={async () => { await toggleDriveBackup(false); await toggleDriveBackup(true); reload(); }}
            />
            <Button label="Backup settings" variant="outline" icon={null} onPress={() => openScreen({ name: 'backup' })} />

            <Text style={frameStyles.muted}>Auto backup tries again tonight on Wi-Fi. If 3 nights fail in a row, Sikka tells you on Home. Your data never leaves the phone unencrypted.</Text>
        </Frame>
    );
}

const styles = StyleSheet.create({
    alert: { gap: SPACING.sm },
    alertIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: CATEGORY_PALETTE.dining.bg, alignItems: 'center', justifyContent: 'center' },
    headline: { fontSize: 22, lineHeight: 27, fontWeight: '800', color: COLORS.text },
    why: { backgroundColor: COLORS.background, borderRadius: 18, padding: SPACING.md, gap: 4 },
    whyText: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: COLORS.text },
    row: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md, minHeight: 44 },
    rowIcon: { width: 32, height: 32, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    rowTitle: { fontSize: 15, fontWeight: '800', color: COLORS.text },
    switchRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
});
