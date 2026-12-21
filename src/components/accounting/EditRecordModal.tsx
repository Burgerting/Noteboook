import React, { useState, useEffect, useRef } from 'react';
import { X, Save, Camera, Trash2, Loader2, Eye } from 'lucide-react';
import type { AccountingRecord, AccountItem } from '../../lib/accountingSync';
import { uploadReceiptImage, readFileAsObjectUrl } from '../../lib/drive';
import { compressImageToJpegBlob } from '../../lib/receiptAi';

interface EditRecordModalProps {
  isOpen: boolean;
  onClose: () => void;
  record: AccountingRecord;
  onSave: (updated: AccountingRecord) => void;
  accounts?: AccountItem[];
  token?: string | null;
  folderId?: string | null;
}

const STANDARD_CATS = ['吃飯', '生活', '交通', '社交', '衣著', '設備', '旅遊', '小孩', '玩具', '房租', '貸款', '醫療', '保險', '訂閱', '雜支', '薪資', '被動收入', '收入'];

export default function EditRecordModal({
  isOpen,
  onClose,
  record,
  onSave,
  accounts = [],
  token,
  folderId,
}: EditRecordModalProps) {
  const [date, setDate] = useState(record.date);
  const [amount, setAmount] = useState(record.amount.toString());
  const [category, setCategory] = useState(record.category);
  const [isCustomCategory, setIsCustomCategory] = useState(() => Boolean(record.category && !STANDARD_CATS.includes(record.category)));
  const [note, setNote] = useState(record.note);
  const [detailsText, setDetailsText] = useState((record.details || []).join('\n'));
  const [account, setAccount] = useState(record.account || '');
  const [receiptFileId, setReceiptFileId] = useState<string | undefined>(record.receiptFileId);
  const [receiptFileName, setReceiptFileName] = useState<string | undefined>(record.receiptFileName);
  const [isUploadingReceipt, setIsUploadingReceipt] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const receiptInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setDate(record.date);
      setAmount(record.amount.toString());
      setCategory(record.category);
      setIsCustomCategory(Boolean(record.category && !STANDARD_CATS.includes(record.category)));
      setNote(record.note);
      setDetailsText((record.details || []).join('\n'));
      setAccount(record.account || '');
      setReceiptFileId(record.receiptFileId);
      setReceiptFileName(record.receiptFileName);
      setPreviewUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
    }
  }, [isOpen, record]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!isOpen) return null;

  const handleReceiptPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token || !folderId) return;
    setIsUploadingReceipt(true);
    try {
      const compressed = await compressImageToJpegBlob(file).catch(() => undefined);
      const uploaded = await uploadReceiptImage(token, folderId, file, compressed);
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }
      setReceiptFileId(uploaded.fileId);
      setReceiptFileName(uploaded.fileName);
    } catch (err) {
      console.error('Upload receipt failed:', err);
      alert('發票照片上傳失敗，請稍後重試');
    } finally {
      setIsUploadingReceipt(false);
      if (receiptInputRef.current) receiptInputRef.current.value = '';
    }
  };

  const handlePreviewReceipt = async () => {
    if (!receiptFileId || !token) return;
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      return;
    }
    setIsLoadingPreview(true);
    try {
      const url = await readFileAsObjectUrl(token, receiptFileId);
      setPreviewUrl(url);
    } catch {
      alert('無法讀取發票照片');
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploadingReceipt) return;
    const rawAmt = Number(amount);
    const parsedAmt = Number.isFinite(rawAmt) ? Math.round(rawAmt) : NaN;
    if (!Number.isFinite(parsedAmt) || (record.type !== 'income' && parsedAmt < 0)) {
      alert('請輸入有效金額');
      return;
    }
    let cleanedNote = note;
    if (parsedAmt > 0) {
      const stripped = cleanedNote.replace(/^【(?:待AI辨識發票|發票待補金額|AI無法辨識，請手填)】\s*/g, '').trim();
      if (receiptFileName && stripped === receiptFileName) {
        cleanedNote = '';
      } else {
        cleanedNote = stripped;
      }
    }
    const parsedDetails = detailsText
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);
    const updated: AccountingRecord = {
      ...record,
      date,
      amount: parsedAmt,
      category,
      note: cleanedNote,
      details: parsedDetails.length > 0 ? parsedDetails : undefined,
      account: account.trim() || undefined,
      receiptFileId,
      receiptFileName,
    };
    onSave(updated);
  };

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'var(--bg-glass)', backdropFilter: 'blur(4px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000
    }}>
      <div className="glass-panel" style={{
        width: '90%', maxWidth: '400px', padding: '1.5rem',
        position: 'relative'
      }}>
        <button 
          onClick={onClose}
          className="btn btn-ghost"
          style={{ position: 'absolute', top: '1rem', right: '1rem', padding: '0.25rem' }}
        >
          <X size={20} />
        </button>

        <h3 style={{ marginTop: 0, marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          修改紀錄
        </h3>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>日期</label>
            <input type="date" className="input-field" value={date} onChange={e => setDate(e.target.value)} required />
          </div>
          
          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>金額</label>
            <input type="number" className="input-field" value={amount} onChange={e => setAmount(e.target.value)} required />
          </div>
          
          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>分類</label>
            <select
              className="input-field"
              value={isCustomCategory ? '__custom__' : (STANDARD_CATS.includes(category) ? category : '__custom__')}
              onChange={e => {
                if (e.target.value === '__custom__') {
                  setIsCustomCategory(true);
                  setCategory('');
                } else {
                  setIsCustomCategory(false);
                  setCategory(e.target.value);
                }
              }}
              required={!isCustomCategory}
            >
              {STANDARD_CATS.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
              <option value="__custom__">＋ 自訂分類...</option>
            </select>
            {isCustomCategory && (
              <input
                type="text"
                className="input-field"
                style={{ marginTop: '0.5rem' }}
                placeholder="輸入自訂分類名稱"
                value={category}
                onChange={e => setCategory(e.target.value)}
                required
              />
            )}
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>付款帳戶（選填）</label>
            <select className="input-field" value={account} onChange={e => setAccount(e.target.value)}>
              <option value="">（未指定帳戶）</option>
              {accounts.map(acc => (
                <option key={acc.id} value={acc.name}>{acc.name}</option>
              ))}
              {account && !accounts.some(a => a.name === account) && (
                <option value={account}>{account}</option>
              )}
            </select>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>發票／收據照片（選填）</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <input
                ref={receiptInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleReceiptPick}
              />
              <button
                type="button"
                className="btn btn-ghost"
                disabled={isUploadingReceipt || !token || !folderId}
                onClick={() => receiptInputRef.current?.click()}
                style={{ border: '1px solid var(--border-color)', fontSize: '0.8rem', padding: '0.35rem 0.7rem' }}
              >
                {isUploadingReceipt ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                {receiptFileId ? '更換照片' : '上傳照片'}
              </button>
              {receiptFileId && (
                <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                  {receiptFileName || '已附加發票照片'}
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: '0.2rem 0.45rem', fontSize: '0.75rem', border: '1px solid var(--border-color)' }}
                    onClick={handlePreviewReceipt}
                    disabled={isLoadingPreview || !token}
                  >
                    {isLoadingPreview ? <Loader2 size={12} className="animate-spin" /> : <Eye size={12} />}
                    {previewUrl ? '收合預覽' : '看圖'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ padding: '0.15rem', color: 'var(--danger)' }}
                    onClick={() => {
                      setReceiptFileId(undefined);
                      setReceiptFileName(undefined);
                      if (previewUrl) {
                        URL.revokeObjectURL(previewUrl);
                        setPreviewUrl(null);
                      }
                    }}
                    aria-label="移除發票照片"
                  >
                    <Trash2 size={13} />
                  </button>
                </span>
              )}
            </div>
            {previewUrl && (
              <div style={{ marginTop: '0.5rem', borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--border-color)', maxHeight: '260px', textAlign: 'center', background: 'rgba(0,0,0,0.2)' }}>
                <img src={previewUrl} alt="發票照片預覽" style={{ maxWidth: '100%', maxHeight: '250px', objectFit: 'contain' }} />
              </div>
            )}
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>備註</label>
            <textarea rows={2} className="input-field" value={note} onChange={e => setNote(e.target.value)} style={{ resize: 'vertical' }} />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>明細（選填，每行一項）</label>
            <textarea rows={3} className="input-field" placeholder="輸入細項，每行一項..." value={detailsText} onChange={e => setDetailsText(e.target.value)} style={{ resize: 'vertical', fontSize: '0.85rem' }} />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '0.5rem' }}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>取消</button>
            <button type="submit" className="btn btn-primary" disabled={isUploadingReceipt} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Save size={16} /> {isUploadingReceipt ? '照片上傳中...' : '儲存修改'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
