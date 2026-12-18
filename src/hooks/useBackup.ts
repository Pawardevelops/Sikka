import { useState, useEffect } from 'react';
import { GoogleDriveService } from '../services/GoogleDriveService';
import { BackupService } from '../services/BackupService';
import { useOnboarding } from '../context/OnboardingContext';
import { useAppLifecycle } from '../context/AppLifecycleContext';
import database from '../database';
import Setting from '../database/models/Setting';
import { Q } from '@nozbe/watermelondb';
import { ModalAction, ModalType } from '../components/CustomModal';
import type { IconName } from '../components/Icon';
import { recordBackupFailure, clearBackupFailure } from '../services/problems';
import { allowSystemDialog } from '../context/SecurityContext';


/**
 * Turns a Drive or backup error into words a user can act on.
 * Raw API errors ("Google Drive API Error (List): 401 ...") mean nothing to them.
 */
export function driveErrorMessage(error: any, fallback: string): string {
    const msg = String(error?.message ?? '');
    if (/network request failed|network error|timed? ?out/i.test(msg)) return 'No internet connection. Check it and try again.';
    if (msg === 'No access token' || /\b401\b/.test(msg)) return 'Google Drive sign-in has expired. Sign in again and try once more.';
    if (/\b403\b/.test(msg)) return 'Google Drive refused access. Sign in again and allow Drive access.';
    if (msg === 'No backup found') return 'No Sikka backup was found in this Google Drive.';
    if (msg === 'Decryption failed') return 'This backup could not be opened. It may belong to another Google account.';
    return fallback;
}

export interface UseBackupOptions {
    showModal?: (title: string, message: string, actions: ModalAction[], type?: ModalType, icon?: IconName) => void;
    /** Called instead of the error modal when a backup fails (e.g. to open the "Backup didn't finish" screen). */
    onFailed?: () => void;
}

export function useBackup(options?: UseBackupOptions) {
    const { showModal, onFailed } = options || {};
    const { data, updateData } = useOnboarding();
    const { resetApp } = useAppLifecycle();
    const [isSyncing, setIsSyncing] = useState(false);
    const [lastBackup, setLastBackup] = useState<string | null>(null);
    const [user, setUser] = useState<any>(null);

    // Load initial state
    useEffect(() => {
        checkStatus();
    }, []);

    const checkStatus = async () => {
        const currentUser = await GoogleDriveService.getCurrentUser();
        setUser(currentUser);

        try {
            const settingsCollection = database.get<Setting>('settings');
            const records = await settingsCollection.query(Q.where('key', 'last_backup')).fetch();
            if (records.length > 0) {
                const timestamp = JSON.parse(records[0].value);
                setLastBackup(new Date(timestamp).toLocaleString());
            }
        } catch (e) { console.error(e); }
    };

    const toggleDriveBackup = async (enabled: boolean) => {
        if (enabled) {
            try {
                setIsSyncing(true);
                allowSystemDialog();
                const userInfo = await GoogleDriveService.signIn();
                if (userInfo) {
                    setUser(userInfo);
                    await updateData({ autoBackupEnabled: true });
                    
                    const token = await GoogleDriveService.getAccessToken();
                    let hasBackup = false;
                    if (token) {
                        hasBackup = await BackupService.checkIfBackupExists(token);
                    }
                    
                    if (hasBackup) {
                        if (showModal) {
                            showModal(
                                'Backup Found',
                                'A previous backup was found in your Google Drive. Would you like to restore it now?',
                                [
                                    { text: 'Skip', style: 'cancel', onPress: () => {} },
                                    { text: 'Restore', onPress: restoreBackup, style: 'primary' }
                                ],
                                'info'
                            );
                        } else {
                            // Fallback
                            console.log('Skipping restore prompt, showModal not provided.');
                        }
                    } else {
                        // Perform initial backup immediately
                        await manualBackup(true);
                    }
                } else {
                    // Canceled
                    await updateData({ autoBackupEnabled: false });
                }
            } catch (error) {
                console.error('Toggle backup error:', error);
                if (showModal) {
                    showModal('Error', 'Failed to enable Google Drive backup.', [{ text: 'OK', style: 'primary', onPress: () => {} }], 'error');
                }
                await updateData({ autoBackupEnabled: false });
            } finally {
                setIsSyncing(false);
            }
        } else {
            try {
                await GoogleDriveService.signOut();
                setUser(null);
                await updateData({ autoBackupEnabled: false });
            } catch (error) {
                console.error('Sign out error:', error);
            }
        }
    };

    const manualBackup = async (skipConfirm: boolean = false) => {
        if (isSyncing) return;

        const performBackup = async () => {
            try {
                setIsSyncing(true);
                const success = await BackupService.createBackup();
                if (success) {
                    await clearBackupFailure();
                    const now = new Date();
                    setLastBackup(now.toLocaleString());

                    await database.write(async () => {
                        const settingsCollection = database.get<Setting>('settings');
                        const lastBackupKey = 'last_backup';
                        const records = await settingsCollection.query(Q.where('key', lastBackupKey)).fetch();
                        if (records.length > 0) {
                            await records[0].update(s => {
                                s.value = JSON.stringify(now.toISOString());
                            });
                        } else {
                            await settingsCollection.create(s => {
                                s.key = lastBackupKey;
                                s.value = JSON.stringify(now.toISOString());
                            });
                        }
                    });

                    if (showModal) {
                        showModal('Success', 'Backup uploaded to Google Drive successfully.', [{ text: 'OK', style: 'primary', onPress: () => {} }], 'success');
                    }
                }
            } catch (error: any) {
                console.error('Manual backup error:', error);
                await recordBackupFailure(error);
                if (onFailed) {
                    onFailed();
                } else if (showModal) {
                    showModal('Backup Failed', driveErrorMessage(error, 'Could not upload to Google Drive. Please try again.'), [{ text: 'OK', style: 'primary', onPress: () => {} }], 'error');
                }
            } finally {
                setIsSyncing(false);
            }
        };

        if (skipConfirm === true) {
            await performBackup();
        } else {
            if (showModal) {
                showModal(
                    'Confirm Backup',
                    'Are you sure you want to backup your data now? This will overwrite your existing backup in Google Drive.',
                    [
                        { text: 'Cancel', style: 'cancel', onPress: () => {} },
                        { text: 'Backup', onPress: performBackup, style: 'primary' }
                    ],
                    'warning'
                );
            } else {
                await performBackup();
            }
        }
    };

    const restoreBackup = async () => {
        if (isSyncing) return;

        if (showModal) {
            showModal(
                'Restore Backup',
                'This will OVERWRITE all current data on this device with the version from Google Drive. Are you sure?',
                [
                    { text: 'Cancel', style: 'cancel', onPress: () => {} },
                    {
                        text: 'Restore',
                        style: 'destructive',
                        onPress: async () => {
                            try {
                                setIsSyncing(true);
                                await BackupService.restoreBackup();
                                // Reload in place (remounts every screen on the restored database).
                                showModal('Restored', 'Your data from Google Drive is back. Sikka will reload to show it.', [{ text: 'Reload now', style: 'primary', onPress: resetApp }], 'success');
                            } catch (error: any) {
                                console.error('Restore error:', error);
                                showModal('Restore Failed', driveErrorMessage(error, 'Could not restore the backup. Please try again.'), [{ text: 'OK', style: 'primary', onPress: () => {} }], 'error');
                            } finally {
                                setIsSyncing(false);
                            }
                        }
                    }
                ],
                'error'
            );
        }
    };

    const exportLocalBackup = async () => {
        if (isSyncing) return;
        
        try {
            setIsSyncing(true);
            const success = await BackupService.exportLocalBackup();
            if (success && showModal) {
                showModal('Export Successful', 'Your backup file has been saved and shared.', [{ text: 'OK', style: 'primary', onPress: () => {} }], 'success');
            }
        } catch (error: any) {
            console.error('Export error:', error);
            if (showModal) {
                showModal('Export Failed', error.message || 'Could not export backup file.', [{ text: 'OK', style: 'primary', onPress: () => {} }], 'error');
            }
        } finally {
            setIsSyncing(false);
        }
    };

    return {
        isSyncing,
        lastBackup,
        user,
        autoBackupEnabled: data.autoBackupEnabled || false,
        toggleDriveBackup,
        manualBackup,
        restoreBackup,
        exportLocalBackup,
    };
}
