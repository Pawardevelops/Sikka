/**
 * Things that stop quietly and need telling (canvas "52-54"): SMS access
 * turned off, a backup that didn't finish. Small facts kept in AsyncStorage so
 * the background backup task and the screens both see them.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PermissionsAndroid, Platform } from 'react-native';

// ==================== SMS ACCESS ====================

const SMS_HAD_ACCESS = 'sikka.sms.hadAccess';

/**
 * 'on': Sikka can read SMS. 'off': it could before and now can't (Android
 * revokes it for apps not opened in a while, or the user switched it off).
 * 'never': it was never given, so there is nothing to warn about.
 */
export async function smsAccessState(): Promise<'on' | 'off' | 'never'> {
    if (Platform.OS !== 'android') return 'on';
    try {
        const granted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
        if (granted) {
            await AsyncStorage.setItem(SMS_HAD_ACCESS, '1');
            return 'on';
        }
        return (await AsyncStorage.getItem(SMS_HAD_ACCESS)) ? 'off' : 'never';
    } catch {
        return 'on';
    }
}

// ==================== BACKUP FAILURES ====================

const BACKUP_FAILURE = 'sikka.backup.failure';

export interface BackupFailure {
    /** When the last attempt failed (ms). */
    at: number;
    /** Raw error message, turned into words by driveErrorMessage. */
    error: string;
    /** Failed attempts in a row. */
    count: number;
}

export async function getBackupFailure(): Promise<BackupFailure | null> {
    try {
        const raw = await AsyncStorage.getItem(BACKUP_FAILURE);
        return raw ? (JSON.parse(raw) as BackupFailure) : null;
    } catch {
        return null;
    }
}

export async function recordBackupFailure(error: unknown) {
    const prev = await getBackupFailure();
    const next: BackupFailure = {
        at: Date.now(),
        error: String((error as any)?.message ?? error ?? ''),
        count: (prev?.count ?? 0) + 1,
    };
    await AsyncStorage.setItem(BACKUP_FAILURE, JSON.stringify(next)).catch(() => undefined);
}

export async function clearBackupFailure() {
    await AsyncStorage.removeItem(BACKUP_FAILURE).catch(() => undefined);
}

// ==================== BACKUP FREQUENCY ====================

const BACKUP_FREQ = 'sikka.backup.frequency';
export type BackupFrequency = 'daily' | 'weekly';

export async function getBackupFrequency(): Promise<BackupFrequency> {
    return (await AsyncStorage.getItem(BACKUP_FREQ).catch(() => null)) === 'weekly' ? 'weekly' : 'daily';
}

export async function setBackupFrequency(f: BackupFrequency) {
    await AsyncStorage.setItem(BACKUP_FREQ, f).catch(() => undefined);
}

// ==================== MODEL DOWNLOAD ====================

/** Turns a model download error into a reason a person can act on. */
export function modelErrorReason(error: string | undefined, needMb: number, freeMb: number | null): { why: string; storage: boolean } {
    const msg = error ?? '';
    if ((freeMb !== null && freeMb < needMb) || /ENOSPC|no space|storage|disk full/i.test(msg)) {
        return {
            why: freeMb !== null
                ? `Phone storage is full. It needs ${needMb} MB and ${Math.max(0, Math.round(freeMb))} MB is free.`
                : `Phone storage is full. It needs ${needMb} MB.`,
            storage: true,
        };
    }
    if (/network|timed? ?out|connection|host|resolve/i.test(msg)) return { why: 'The internet dropped while it downloaded.', storage: false };
    if (/\b(4\d\d|5\d\d)\b/.test(msg)) return { why: "The download server didn't answer. Try again in a little while.", storage: false };
    return { why: 'The download stopped before it finished.', storage: false };
}
