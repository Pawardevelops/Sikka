/**
 * Sikka - Transactions Context with WatermelonDB
 * Manages app-wide transaction state using WatermelonDB
 */

import React, { createContext, useContext, useState, useCallback, useEffect, ReactNode } from 'react';
import { Transaction as TransactionType, TransactionCategory, TransactionItem } from '../types';
import database from '../database';
import Transaction from '../database/models/Transaction';
import Category from '../database/models/Category';
import TransactionSentiment from '../database/models/TransactionSentiment';
import Sentiment from '../database/models/Sentiment';
import Account from '../database/models/Account';
import { Q } from '@nozbe/watermelondb';

// ==================== CONTEXT TYPE ====================
interface TransactionsContextType {
    transactions: TransactionType[];
    activeTransactions: TransactionType[];
    todayTransactions: TransactionType[];
    isLoading: boolean;
    addTransaction: (transaction: Omit<TransactionType, 'id' | 'isDeleted' | 'timestamp'> & { timestamp?: number }) => Promise<void>;
    editTransaction: (id: string, updates: Partial<Omit<TransactionType, 'id' | 'isDeleted'>>) => Promise<void>;
    deleteTransaction: (transactionId: string) => Promise<void>;
    getTransactionsByAccount: (accountId: string) => TransactionType[];
    getTransactionsByDate: (date: Date) => TransactionType[];
    approveTransaction: (id: string, updates?: Partial<TransactionType>) => Promise<void>;
    ignoreTransaction: (id: string) => Promise<void>;
    restoreTransaction: (id: string) => Promise<void>;
    /** Puts an approved payment back into Review (undo for approve). */
    reopenTransaction: (id: string) => Promise<void>;
    unparsedNotifications: string[];
    addUnparsedNotification: (text: string) => Promise<void>;
    refreshTransactions: () => Promise<void>;
}

const TransactionsContext = createContext<TransactionsContextType | undefined>(undefined);

// ==================== HELPER FUNCTIONS ====================
const isToday = (timestamp: number): boolean => {
    const today = new Date();
    const txDate = new Date(timestamp);
    return (
        txDate.getDate() === today.getDate() &&
        txDate.getMonth() === today.getMonth() &&
        txDate.getFullYear() === today.getFullYear()
    );
};

export const formatTimeAgo = (timestamp: number): string => {
    const now = Date.now();
    const diff = now - timestamp;
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);

    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes}m ago`;
    if (hours < 24) return `${hours}h ago`;
    if (days === 1) return 'Yesterday';
    if (days < 7) return `${days} days ago`;
    return new Date(timestamp).toLocaleDateString();
};

/** DB record → plain transaction for the UI. */
async function mapTransaction(tx: Transaction): Promise<TransactionType> {
    let categoryName: TransactionCategory = 'other';
    try {
        const cat = await tx.category.fetch();
        if (cat) categoryName = cat.name.toLowerCase() as TransactionCategory;
    } catch (e) { /* a missing category stays 'other' */ }
    const sentiments = await tx.transactionSentiments.fetch();
    return {
        id: tx.id,
        accountId: tx.account.id,
        merchant: tx.merchant,
        category: categoryName,
        type: tx.type,
        status: tx.isAuto ? 'pending' : 'approved', // SMS captures wait for review
        amount: tx.amount,
        notes: tx.note,
        timestamp: tx.timestamp,
        isAuto: tx.isAuto,
        isDeleted: tx.isDeleted,
        sentimentIds: sentiments.map((ts: TransactionSentiment) => ts.sentiment.id),
        smsSender: tx.smsSender ?? undefined,
        smsBody: tx.smsBody ?? undefined,
        payee: tx.payee ?? undefined,
        ruleId: tx.ruleId ?? undefined,
        autoFiled: !!tx.autoFiled,
        planId: tx.planId ?? undefined,
        readBy: tx.readBy ?? undefined,
        tags: tx.tags ? tx.tags.split(' ').filter(Boolean) : [],
        items: parseItems(tx.items),
    };
}

function parseItems(raw: string | null | undefined): TransactionItem[] | undefined {
    if (!raw) return undefined;
    try {
        const v = JSON.parse(raw);
        return Array.isArray(v) && v.length ? v : undefined;
    } catch {
        return undefined;
    }
}

/** Balance change a transaction makes on its account (credit cards count owed money). */
const balanceDelta = (accountType: string, amount: number) => (accountType === 'credit' ? -amount : amount);

// ==================== PROVIDER ====================
interface TransactionsProviderProps {
    children: ReactNode;
}

export function TransactionsProvider({ children }: TransactionsProviderProps) {
    const [transactions, setTransactions] = useState<TransactionType[]>([]);
    const [unparsedNotifications, setUnparsedNotifications] = useState<string[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    // Initial Load & Subscription
    useEffect(() => {
        const transactionsCollection = database.get<Transaction>('transactions');

        // We need to fetch everything to map it correctly.
        // Performance Note: In a large app, we would paginate this or only fetch recent.
        // For now, fetching all is fine for MVP.
        const subscription = transactionsCollection
            .query(
                Q.sortBy('timestamp', Q.desc)
            )
            // query.observe() only fires when rows join/leave the list; field updates
            // (approve → is_auto, soft delete → is_deleted, edits) need observeWithColumns.
            // updated_at changes on every write, so this catches any update to a row.
            .observeWithColumns([
                'amount', 'merchant', 'note', 'timestamp', 'type', 'is_auto',
                'account_id', 'category_id', 'is_deleted', 'updated_at', 'auto_filed', 'rule_id', 'plan_id', 'tags',
            ])
            .subscribe(async (records) => {
                // Mapping allows us to keep the UI decoupled from DB models for now
                const mappedTransactions = await Promise.all(records.map(mapTransaction));

                setTransactions(mappedTransactions);
                setIsLoading(false);
            });

        return () => subscription.unsubscribe();
    }, []);

    // Derived State
    const activeTransactions = transactions
        .filter(tx => !tx.isDeleted)
        .sort((a, b) => b.timestamp - a.timestamp);

    const todayTransactions = activeTransactions.filter(tx => isToday(tx.timestamp));

    // Add new transaction
    const addTransaction = useCallback(async (transactionData: Omit<TransactionType, 'id' | 'isDeleted' | 'timestamp'> & { timestamp?: number }) => {
        try {
            await database.write(async () => {
                const transactionsCollection = database.get<Transaction>('transactions');
                const categoriesCollection = database.get<Category>('categories');
                const accountsCollection = database.get<Account>('accounts');

                // 1. Find Account (Required)
                const account = await accountsCollection.find(transactionData.accountId);

                // 2. Find or Default Category
                let category: Category | undefined;
                const categoryRecords = await categoriesCollection.query(
                    Q.where('name', Q.like(`%${transactionData.category}%`))
                ).fetch();

                if (categoryRecords.length > 0) {
                    category = categoryRecords[0];
                } else {
                    const otherCats = await categoriesCollection.query(Q.where('name', 'other')).fetch();
                    if (otherCats.length > 0) category = otherCats[0];
                }

                // 3. Create Transaction
                const newTx = await transactionsCollection.create(tx => {
                    tx.merchant = transactionData.merchant;
                    tx.amount = transactionData.amount;
                    tx.note = transactionData.notes || '';
                    tx.timestamp = transactionData.timestamp || Date.now();
                    tx.type = transactionData.type;
                    tx.isAuto = transactionData.isAuto;
                    tx.isDeleted = false;
                    tx.tags = (transactionData.tags ?? []).join(' ');
                    tx.readBy = transactionData.readBy ?? 'you';
                    if (transactionData.planId) tx.planId = transactionData.planId;
                    // Set Relations
                    tx.account.set(account);
                    if (category) tx.category.set(category);
                });

                // 4. Handle Sentiments (Create Join Records)
                if (transactionData.sentimentIds && transactionData.sentimentIds.length > 0) {
                    const tsCollection = database.get<TransactionSentiment>('transaction_sentiments');

                    const textIds = transactionData.sentimentIds;
                    const sentimentRecords = await database.get<Sentiment>('sentiments').query(
                        Q.where('id', Q.oneOf(textIds))
                    ).fetch();

                    for (const sentiment of sentimentRecords) {
                        await tsCollection.create(ts => {
                            ts.transaction.set(newTx);
                            ts.sentiment.set(sentiment);
                        });
                    }

                    // FORCE UPDATE: Touch the transaction so 'updated_at' changes.
                    // We need to bypass the "no-op check" by modifying _raw or toggling a field.
                    // safely updating 'isAuto' to itself won't work.
                    // Let's modify a field back and forth if needed, but better to just trigger a signal.
                    // Actually, since we removed observeWithColumns, any "update" call might work if we trick it?
                    // Let's use the 'note' hack but be safer.
                    // If I call update with NO changes, does it fire listeners? No.

                    // ONLY ROBUST WAY: Modify a real field.
                    // Let's add a space to note if it exists, or set to ' ' if empty.
                    // Users won't notice a trailing space.
                    // tx.note = (tx.note || '') + ' ';
                    // Wait, trimming issues?

                    // Let's stick with the _isEditing approach, but maybe I used it wrong?
                    // Or just casting to any.
                    (newTx as any)._raw.updated_at = Date.now();
                }

                // 5. Update Account Balance (type-aware)
                // Liquid accounts: balance += amount (expense -100 → balance decreases)
                // Credit cards:    balance -= amount (expense -100 → outstanding increases)
                await account.update(acc => {
                    if (account.type === 'credit') {
                        acc.balance -= transactionData.amount;
                    } else {
                        acc.balance += transactionData.amount;
                    }
                });

            });
        } catch (error) {
            console.error('Error adding transaction:', error);
        }
    }, []);

    // Edit existing transaction
    const editTransaction = useCallback(async (id: string, updates: Partial<Omit<TransactionType, 'id' | 'isDeleted'>>) => {
        try {
            await database.write(async () => {
                const tx = await database.get<Transaction>('transactions').find(id);
                const oldAccountId = tx.account.id;
                const oldAmount = tx.amount;

                // 1. Reverse old balance on old account
                const oldAccount = await database.get<Account>('accounts').find(oldAccountId);
                await oldAccount.update(acc => {
                    if (oldAccount.type === 'credit') {
                        acc.balance += oldAmount;
                    } else {
                        acc.balance -= oldAmount;
                    }
                });

                // 2. Resolve new category if changed
                let newCategoryRecord: Category | undefined;
                if (updates.category) {
                    const categoriesCollection = database.get<Category>('categories');
                    const categoryRecords = await categoriesCollection.query(
                        Q.where('name', Q.like(`%${updates.category}%`))
                    ).fetch();
                    if (categoryRecords.length > 0) {
                        newCategoryRecord = categoryRecords[0];
                    } else {
                        const otherCats = await categoriesCollection.query(Q.where('name', 'other')).fetch();
                        if (otherCats.length > 0) newCategoryRecord = otherCats[0];
                    }
                }

                // 3. Resolve new account if changed
                let newAccount = oldAccount;
                if (updates.accountId && updates.accountId !== oldAccountId) {
                    newAccount = await database.get<Account>('accounts').find(updates.accountId);
                }

                // 4. Update the transaction record
                const newAmount = updates.amount !== undefined ? updates.amount : oldAmount;
                await tx.update(rec => {
                    if (updates.merchant !== undefined) rec.merchant = updates.merchant;
                    if (updates.amount !== undefined) rec.amount = updates.amount;
                    if (updates.notes !== undefined) rec.note = updates.notes || '';
                    if (updates.timestamp !== undefined) rec.timestamp = updates.timestamp;
                    if (updates.type !== undefined) rec.type = updates.type;
                    if (updates.tags !== undefined) rec.tags = updates.tags.join(' ');
                    if (updates.ruleId !== undefined) rec.ruleId = updates.ruleId || null;
                    if (updates.autoFiled !== undefined) rec.autoFiled = updates.autoFiled;
                    if (updates.planId !== undefined) rec.planId = updates.planId || null;
                    if (updates.items !== undefined) rec.items = updates.items.length ? JSON.stringify(updates.items) : null;
                    if (newCategoryRecord) rec.category.set(newCategoryRecord);
                    if (updates.accountId && updates.accountId !== oldAccountId) {
                        rec.account.set(newAccount);
                    }
                });

                // 5. Apply new balance on (possibly new) account
                await newAccount.update(acc => {
                    if (newAccount.type === 'credit') {
                        acc.balance -= newAmount;
                    } else {
                        acc.balance += newAmount;
                    }
                });

                // 6. Update sentiments if provided
                if (updates.sentimentIds !== undefined) {
                    // Clear old sentiments
                    const oldSentiments = await tx.transactionSentiments.fetch();
                    for (const ts of oldSentiments) {
                        await ts.destroyPermanently();
                    }
                    // Create new ones
                    if (updates.sentimentIds.length > 0) {
                        const tsCollection = database.get<TransactionSentiment>('transaction_sentiments');
                        const sentimentRecords = await database.get<Sentiment>('sentiments').query(
                            Q.where('id', Q.oneOf(updates.sentimentIds))
                        ).fetch();
                        for (const sentiment of sentimentRecords) {
                            await tsCollection.create(ts => {
                                ts.transaction.set(tx);
                                ts.sentiment.set(sentiment);
                            });
                        }
                    }
                }
            });
        } catch (error) {
            console.error('Error editing transaction:', error);
        }
    }, []);

    // Soft delete transaction
    const deleteTransaction = useCallback(async (transactionId: string) => {
        try {
            await database.write(async () => {
                const tx = await database.get<Transaction>('transactions').find(transactionId);
                const accountId = tx.account.id;
                const amount = tx.amount;
                const type = tx.type;

                // Soft delete
                await tx.update(rec => {
                    rec.isDeleted = true;
                });

                // Reverse Balance (type-aware)
                const account = await database.get<Account>('accounts').find(accountId);
                await account.update(acc => {
                    if (account.type === 'credit') {
                        acc.balance += amount;
                    } else {
                        if (type === 'credit') {
                            acc.balance -= amount;
                        } else {
                            acc.balance -= amount;
                        }
                    }
                });
            });
        } catch (error) {
            console.error('Error deleting transaction:', error);
        }
    }, []);

    /** Undo for "Not mine" and delete: brings the payment back and re-applies its balance. */
    const restoreTransaction = useCallback(async (transactionId: string) => {
        try {
            await database.write(async () => {
                const tx = await database.get<Transaction>('transactions').find(transactionId);
                if (!tx.isDeleted) return;
                await tx.update((rec) => { rec.isDeleted = false; });
                const account = await database.get<Account>('accounts').find(tx.account.id);
                await account.update((acc) => { acc.balance += balanceDelta(account.type, tx.amount); });
            });
        } catch (error) {
            console.error('Error restoring transaction:', error);
        }
    }, []);

    const reopenTransaction = useCallback(async (id: string) => {
        try {
            await database.write(async () => {
                const tx = await database.get<Transaction>('transactions').find(id);
                await tx.update((rec) => {
                    rec.isAuto = true;
                    rec.autoFiled = false;
                });
            });
        } catch (error) {
            console.error('Error reopening transaction:', error);
        }
    }, []);

    const getTransactionsByAccount = useCallback((accountId: string) => {
        return activeTransactions.filter(tx => tx.accountId === accountId);
    }, [activeTransactions]);

    const getTransactionsByDate = useCallback((date: Date) => {
        return activeTransactions.filter(tx => {
            const txDate = new Date(tx.timestamp);
            return (
                txDate.getDate() === date.getDate() &&
                txDate.getMonth() === date.getMonth() &&
                txDate.getFullYear() === date.getFullYear()
            );
        });
    }, [activeTransactions]);

    const refreshTransactions = useCallback(async () => {
        try {
            const transactionsCollection = database.get<Transaction>('transactions');
            const records = await transactionsCollection.query(
                Q.sortBy('timestamp', Q.desc)
            ).fetch();

            const mappedTransactions = await Promise.all(records.map(mapTransaction));

            setTransactions(mappedTransactions);
        } catch (error) {
            console.error("Error refreshing transactions:", error);
        }
    }, []);

    const approveTransaction = useCallback(async (id: string, _updates?: Partial<TransactionType>) => {
        // Since we don't have a 'pending' state in DB yet, this is mostly for the SMS parsing flow.
        // If we want to support pending, we need to add 'status' to DB.
        // For now, we'll treat 'approve' as just updating the transaction if it exists, or doing nothing.
        // Or if it's about "SMS to Transaction":
        // This function usually takes a pending ID and finalizes it.
        // Assuming we are just persisting it now.
        try {
            await database.write(async () => {
                const tx = await database.get<Transaction>('transactions').find(id);
                await tx.update(rec => {
                    rec.isAuto = false; // approved; field edits go through editTransaction first
                });
            });
        } catch (error) {
            console.error('Error approving transaction:', error);
        }
    }, []);

    const ignoreTransaction = useCallback(async (id: string) => {
        await deleteTransaction(id);
    }, [deleteTransaction]);

    const addUnparsedNotification = useCallback(async (text: string) => {
        if (!unparsedNotifications.includes(text)) {
            const newUnparsed = [text, ...unparsedNotifications];
            setUnparsedNotifications(newUnparsed);
            // TODO: Persist unparsed messages to 'unparsed_messages' table in DB
        }
    }, [unparsedNotifications]);

    return (
        <TransactionsContext.Provider value={{
            transactions,
            activeTransactions,
            todayTransactions,
            isLoading,
            addTransaction,
            editTransaction,
            deleteTransaction,
            getTransactionsByAccount,
            getTransactionsByDate,
            approveTransaction,
            ignoreTransaction,
            restoreTransaction,
            reopenTransaction,
            unparsedNotifications,
            addUnparsedNotification,
            refreshTransactions,
        }}>
            {children}
        </TransactionsContext.Provider>
    );
}

// ==================== HOOK ====================
export function useTransactions() {
    const context = useContext(TransactionsContext);
    if (!context) {
        throw new Error('useTransactions must be used within TransactionsProvider');
    }
    return context;
}

// ==================== CATEGORY ICONS ====================
export const CATEGORY_ICONS: Record<TransactionCategory, string> = {
    groceries: 'local-grocery-store',
    dining: 'restaurant',
    transport: 'directions-car',
    shopping: 'shopping-bag',
    entertainment: 'movie',
    utilities: 'lightbulb',
    health: 'local-hospital',
    income: 'attach-money',
    transfer: 'swap-horiz',
    other: 'category',
};

// ==================== CATEGORY LABELS ====================
export const CATEGORY_LABELS: Record<TransactionCategory, string> = {
    groceries: 'Groceries',
    dining: 'Dining',
    transport: 'Transport',
    shopping: 'Shopping',
    entertainment: 'Entertainment',
    utilities: 'Utilities',
    health: 'Health',
    income: 'Income',
    transfer: 'Transfer',
    other: 'Other',
};
