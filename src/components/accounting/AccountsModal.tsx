import React, { useState } from 'react';
import { X, Plus, Trash2, Edit2, Check, Loader2, Wallet } from 'lucide-react';
import { saveAccounts } from '../../lib/accountingSync';
import type { AccountItem, AccountingRecord } from '../../lib/accountingSync';

interface AccountsModalProps {
  isOpen: boolean;
  onClose: () => void;
  token: string;
  folderId: string;
  accounts: AccountItem[];
  records: AccountingRecord[];
  onChanged: (updated: AccountItem[]) => void;
}

const ACCOUNT_TYPE_LABELS: Record<AccountItem['type'], string> = {
  cash: '現金',
  bank: '銀行帳戶',
  credit_card: '信用卡',
  other: '其他',
};

export default function AccountsModal({
  isOpen,
  onClose,
  token,
  folderId,
  accounts,
  records,
  onChanged,
}: AccountsModalProps) {
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<AccountItem['type']>('bank');
  const [newInitial, setNewInitial] = useState('0');
  const [newNote, setNewNote] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<AccountItem['type']>('bank');
  const [editInitial, setEditInitial] = useState('0');
  const [editNote, setEditNote] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  if (!isOpen) return null;

  const persistAccounts = async (next: AccountItem[]) => {
    onChanged(next);
    setIsSaving(true);
    setSavedSuccess(false);
    try {
      await saveAccounts(token, folderId, next);
      setSavedSuccess(true);
      window.setTimeout(() => setSavedSuccess(false), 2500);
    } catch (err) {
      console.error('Failed saving accounts:', err);
      alert('儲存帳戶失敗，請稍後重試');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    if (accounts.some(a => a.name === trimmed)) {
      alert('已有相同名稱的帳戶！');
      return;
    }
    const item: AccountItem = {
      id: crypto.randomUUID(),
      name: trimmed,
      type: newType,
      initialBalance: Number(newInitial) || 0,
      note: newNote.trim() || undefined,
    };
    setNewName('');
    setNewInitial('0');
    setNewNote('');
    await persistAccounts([...accounts, item]);
  };

  const startEdit = (acc: AccountItem) => {
    setEditingId(acc.id);
    setEditName(acc.name);
    setEditType(acc.type);
    setEditInitial(String(acc.initialBalance ?? 0));
    setEditNote(acc.note || '');
  };

  const saveEdit = async (id: string) => {
    const trimmed = editName.trim();
    if (!trimmed) return;
    const next = accounts.map(a =>
      a.id === id
        ? {
            ...a,
            name: trimmed,
            type: editType,
            initialBalance: Number(editInitial) || 0,
            note: editNote.trim() || undefined,
          }
        : a
    );
    setEditingId(null);
    await persistAccounts(next);
  };

  const handleDelete = async (acc: AccountItem) => {
    if (!confirm(`確定要刪除帳戶「${acc.name}」嗎？（既有記帳紀錄不會被刪除）`)) return;
    const next = accounts.filter(a => a.id !== acc.id);
    await persistAccounts(next);
  };

  const computeAccountMetrics = (accName: string, initialBalance: number) => {
    let delta = 0;
    let count = 0;
    for (const r of records) {
      if (r.isDeleted || r.account !== accName) continue;
      count += 1;
      if (r.type === 'income') delta += r.amount;
      else if (r.type === 'expense') delta -= r.amount;
    }
    return {
      balance: initialBalance + delta,
      count,
      delta,
    };
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        onClick={e => e.stopPropagation()}
        style={{ width: '100%', maxWidth: '580px', display: 'flex', flexDirection: 'column', gap: '1.1rem', position: 'relative' }}
      >
        <button
          type="button"
          onClick={onClose}
          className="btn btn-ghost"
          style={{ position: 'absolute', top: '1rem', right: '1rem', padding: '0.4rem' }}
          aria-label="關閉"
        >
          <X size={20} />
        </button>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingRight: '2.2rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Wallet size={22} color="var(--accent-primary)" />
            帳戶與餘額管理
          </h2>
          {isSaving ? (
            <span style={{ fontSize: '0.8rem', color: 'var(--accent-primary)', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <Loader2 size={14} className="animate-spin" /> 雲端儲存中...
            </span>
          ) : savedSuccess ? (
            <span style={{ fontSize: '0.8rem', color: 'var(--success)', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <Check size={14} /> 已儲存至雲端
            </span>
          ) : null}
        </div>

        <p style={{ color: 'var(--text-secondary)', fontSize: '0.84rem', margin: 0 }}>
          管理現金、銀行與信用卡帳戶；系統會依「期初餘額 ＋ 已綁定該帳戶之收支淨額」自動計算即時推算餘額。
        </p>

        {/* Add Account Form */}
        <form
          onSubmit={handleAdd}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '0.65rem',
            padding: '0.9rem',
            borderRadius: '0.75rem',
            backgroundColor: 'var(--bg-secondary)',
            border: '1px solid var(--border-color)',
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr)', gap: '0.5rem' }}>
            <input
              type="text"
              className="input-field"
              placeholder="帳戶名稱（例：中信活存）"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              required
              style={{ padding: '0.55rem 0.75rem' }}
            />
            <select
              className="input-field"
              value={newType}
              onChange={e => setNewType(e.target.value as AccountItem['type'])}
              style={{ padding: '0.55rem 0.6rem' }}
            >
              {Object.entries(ACCOUNT_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>
            <input
              type="number"
              className="input-field"
              placeholder="期初餘額"
              value={newInitial}
              onChange={e => setNewInitial(e.target.value)}
              style={{ padding: '0.55rem 0.75rem' }}
            />
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <input
              type="text"
              className="input-field"
              placeholder="備註（選填，例如末四碼或用途）"
              value={newNote}
              onChange={e => setNewNote(e.target.value)}
              style={{ flex: 1, padding: '0.5rem 0.75rem' }}
            />
            <button type="submit" className="btn btn-primary" disabled={isSaving} style={{ padding: '0.5rem 0.9rem', whiteSpace: 'nowrap' }}>
              <Plus size={16} /> 新增帳戶
            </button>
          </div>
        </form>

        {/* Accounts List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', maxHeight: '340px', overflowY: 'auto' }}>
          {accounts.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--text-secondary)' }}>尚未建立任何帳戶</div>
          ) : (
            accounts.map(acc => {
              const metrics = computeAccountMetrics(acc.name, acc.initialBalance || 0);
              const isEditing = editingId === acc.id;
              return (
                <div
                  key={acc.id}
                  style={{
                    padding: '0.8rem 0.95rem',
                    borderRadius: '0.65rem',
                    backgroundColor: 'var(--bg-subtle)',
                    border: '1px solid var(--border-color)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.5rem',
                  }}
                >
                  {isEditing ? (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 1fr)', gap: '0.45rem' }}>
                        <input
                          type="text"
                          className="input-field"
                          value={editName}
                          onChange={e => setEditName(e.target.value)}
                          style={{ padding: '0.45rem 0.6rem' }}
                        />
                        <select
                          className="input-field"
                          value={editType}
                          onChange={e => setEditType(e.target.value as AccountItem['type'])}
                          style={{ padding: '0.45rem 0.5rem' }}
                        >
                          {Object.entries(ACCOUNT_TYPE_LABELS).map(([k, label]) => (
                            <option key={k} value={k}>{label}</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          className="input-field"
                          value={editInitial}
                          onChange={e => setEditInitial(e.target.value)}
                          style={{ padding: '0.45rem 0.6rem' }}
                        />
                      </div>
                      <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
                        <input
                          type="text"
                          className="input-field"
                          placeholder="備註"
                          value={editNote}
                          onChange={e => setEditNote(e.target.value)}
                          style={{ flex: 1, padding: '0.4rem 0.6rem' }}
                        />
                        <button type="button" className="btn btn-primary" style={{ padding: '0.4rem 0.75rem', fontSize: '0.8rem' }} onClick={() => saveEdit(acc.id)}>
                          <Check size={14} /> 儲存
                        </button>
                        <button type="button" className="btn btn-ghost" style={{ padding: '0.4rem 0.65rem', fontSize: '0.8rem' }} onClick={() => setEditingId(null)}>
                          取消
                        </button>
                      </div>
                    </>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '0.98rem' }}>{acc.name}</strong>
                          <span style={{ fontSize: '0.72rem', padding: '1px 7px', borderRadius: '999px', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-secondary)', border: '1px solid var(--border-color)' }}>
                            {ACCOUNT_TYPE_LABELS[acc.type]}
                          </span>
                          {acc.note && <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>({acc.note})</span>}
                        </div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                          期初 ${(acc.initialBalance || 0).toLocaleString()} · 累計收支 {metrics.delta >= 0 ? `+$${metrics.delta.toLocaleString()}` : `-$${Math.abs(metrics.delta).toLocaleString()}`}（{metrics.count} 筆）
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>推算餘額</div>
                          <div style={{ fontWeight: 700, fontSize: '1.05rem', fontVariantNumeric: 'tabular-nums', color: metrics.balance < 0 ? 'var(--danger)' : 'var(--success)' }}>
                            {metrics.balance < 0 ? `-$${Math.abs(metrics.balance).toLocaleString()}` : `$${metrics.balance.toLocaleString()}`}
                          </div>
                        </div>
                        <button type="button" className="btn btn-ghost" style={{ padding: '0.3rem' }} onClick={() => startEdit(acc)} aria-label="編輯帳戶">
                          <Edit2 size={15} color="var(--accent-primary)" />
                        </button>
                        <button type="button" className="btn btn-ghost" style={{ padding: '0.3rem' }} onClick={() => handleDelete(acc)} aria-label="刪除帳戶">
                          <Trash2 size={15} color="var(--danger)" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
