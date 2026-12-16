import { useState } from 'react';
import { X, Target, Loader2 } from 'lucide-react';
import type { CategoryBudgets } from '../../lib/accountingSync';

interface BudgetsModalProps {
  isOpen: boolean;
  onClose: () => void;
  categories: string[];
  budgets: CategoryBudgets;
  onSave: (nextBudgets: CategoryBudgets) => Promise<void>;
}

export default function BudgetsModal({
  isOpen,
  onClose,
  categories,
  budgets,
  onSave,
}: BudgetsModalProps) {
  const [draft, setDraft] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    const allCats = Array.from(new Set([...categories, ...Object.keys(budgets)]));
    for (const c of allCats) {
      init[c] = budgets[c] > 0 ? String(budgets[c]) : '';
    }
    return init;
  });
  const [isSaving, setIsSaving] = useState(false);

  if (!isOpen) return null;

  const allCats = Array.from(new Set([...categories, ...Object.keys(budgets)]));
  const totalBudget = allCats.reduce((sum, c) => {
    const val = Math.round(Number(draft[c] || 0));
    return sum + (val > 0 ? val : 0);
  }, 0);

  const handleSubmit = async () => {
    setIsSaving(true);
    try {
      const cleaned: CategoryBudgets = {};
      for (const c of allCats) {
        const val = Math.round(Number(draft[c] || 0));
        if (Number.isFinite(val) && val > 0) {
          cleaned[c] = val;
        }
      }
      await onSave(cleaned);
      onClose();
    } catch (e) {
      console.error('Save budgets failed:', e);
      alert('儲存預算失敗，請稍後再試。');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        className="modal-content"
        style={{
          width: 'min(520px, 95vw)',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderBottom: '1px solid var(--border-color)',
            paddingBottom: '0.6rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Target size={18} color="var(--accent-primary)" />
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>分類月預算設定</h3>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            disabled={isSaving}
            aria-label="關閉"
            style={{ padding: '0.25rem' }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
          填入每月支出上限（留空或填 0 代表不設上限），達 <strong>80%</strong> 會黃燈提醒、達 <strong>100%</strong> 紅燈警示。
        </div>

        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))',
            gap: '0.65rem',
            paddingRight: '0.2rem',
          }}
        >
          {allCats.map((cat) => (
            <div
              key={cat}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.5rem',
                padding: '0.5rem 0.65rem',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-color)',
              }}
            >
              <span style={{ fontSize: '0.86rem', fontWeight: 500 }}>{cat}</span>
              <input
                type="number"
                min={0}
                step={500}
                className="input-field"
                placeholder="不設限"
                value={draft[cat] ?? ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, [cat]: e.target.value }))}
                style={{ width: '105px', padding: '0.32rem 0.5rem', fontSize: '0.84rem', textAlign: 'right' }}
              />
            </div>
          ))}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingTop: '0.6rem',
            borderTop: '1px solid var(--border-color)',
            gap: '0.75rem',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
            已設定預算合計：<strong style={{ color: 'var(--accent-primary)' }}>${totalBudget.toLocaleString()}</strong> / 月
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={isSaving}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={handleSubmit} disabled={isSaving}>
              {isSaving ? <Loader2 size={15} className="animate-spin" /> : null}
              {isSaving ? '儲存中...' : '儲存預算'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
