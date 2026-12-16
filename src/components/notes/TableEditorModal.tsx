import { useState } from 'react';
import {
  type ParsedMarkdownTable,
  serializeMarkdownTable,
} from '../../lib/markdownTable';
import { Plus, Trash2, X, Table as TableIcon } from 'lucide-react';

interface TableEditorModalProps {
  initialTable: ParsedMarkdownTable;
  onApply: (serializedMarkdown: string) => void;
  onClose: () => void;
}

export default function TableEditorModal({
  initialTable,
  onApply,
  onClose,
}: TableEditorModalProps) {
  const [headers, setHeaders] = useState<string[]>(() => [...initialTable.headers]);
  const [alignments, setAlignments] = useState<string[]>(() => [...initialTable.alignments]);
  const [rows, setRows] = useState<string[][]>(() =>
    initialTable.rows.map((r) => [...r])
  );

  const colCount = headers.length;
  const totalRows = rows.length + 1;

  const handleHeaderChange = (colIdx: number, val: string) => {
    setHeaders((prev) => prev.map((h, i) => (i === colIdx ? val : h)));
  };

  const handleCellChange = (rowIdx: number, colIdx: number, val: string) => {
    setRows((prev) =>
      prev.map((row, rIdx) =>
        rIdx === rowIdx
          ? row.map((cell, cIdx) => (cIdx === colIdx ? val : cell))
          : row
      )
    );
  };

  const insertColAt = (idx: number) => {
    const newColName = `欄位${headers.length + 1}`;
    setHeaders((prev) => [...prev.slice(0, idx), newColName, ...prev.slice(idx)]);
    setAlignments((prev) => [...prev.slice(0, idx), '---', ...prev.slice(idx)]);
    setRows((prev) =>
      prev.map((row) => [...row.slice(0, idx), '', ...row.slice(idx)])
    );
  };

  const deleteColAt = (idx: number) => {
    if (headers.length <= 1) return;
    setHeaders((prev) => prev.filter((_, i) => i !== idx));
    setAlignments((prev) => prev.filter((_, i) => i !== idx));
    setRows((prev) => prev.map((row) => row.filter((_, i) => i !== idx)));
  };

  const insertRowAt = (idx: number) => {
    const emptyRow = Array.from({ length: headers.length }, () => '');
    setRows((prev) => [...prev.slice(0, idx), emptyRow, ...prev.slice(idx)]);
  };

  const deleteRowAt = (idx: number) => {
    if (rows.length <= 1) return;
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = () => {
    onApply(serializeMarkdownTable(headers, alignments, rows));
  };

  return (
    <div
      className="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-content"
        style={{
          width: 'min(920px, 96vw)',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.85rem',
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
            borderBottom: '1px solid var(--border-color)',
            paddingBottom: '0.65rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <TableIcon size={18} color="var(--accent-primary)" />
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>表格視覺化編輯</h3>
            <span
              style={{
                fontSize: '0.75rem',
                padding: '0.12rem 0.5rem',
                borderRadius: '999px',
                background: 'var(--bg-subtle)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-color)',
              }}
            >
              目前：{colCount} 欄 × {totalRows} 列
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            aria-label="關閉表格編輯器"
            style={{ padding: '0.3rem' }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Top Quick Toolbar */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '0.4rem',
            alignItems: 'center',
            padding: '0.45rem 0.6rem',
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-color)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: '0.28rem 0.55rem', fontSize: '0.78rem', border: '1px solid var(--border-color)' }}
            onClick={() => insertColAt(colCount)}
          >
            <Plus size={13} /> 新增一欄
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: '0.28rem 0.55rem', fontSize: '0.78rem', border: '1px solid var(--border-color)' }}
            disabled={colCount <= 1}
            onClick={() => deleteColAt(colCount - 1)}
          >
            <Trash2 size={13} /> 刪除末欄
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: '0.28rem 0.55rem', fontSize: '0.78rem', border: '1px solid var(--border-color)' }}
            onClick={() => insertRowAt(rows.length)}
          >
            <Plus size={13} /> 新增一列
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: '0.28rem 0.55rem', fontSize: '0.78rem', border: '1px solid var(--border-color)' }}
            disabled={rows.length <= 1}
            onClick={() => deleteRowAt(rows.length - 1)}
          >
            <Trash2 size={13} /> 刪除末列
          </button>
          <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginLeft: 'auto' }}>
            可於各欄／列按鈕精準插入或刪除
          </span>
        </div>

        {/* Scrollable Grid */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            border: '1px solid var(--border-color)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              minWidth: `${Math.max(420, colCount * 145 + 90)}px`,
            }}
          >
            <thead>
              <tr style={{ background: 'var(--bg-subtle)' }}>
                <th
                  style={{
                    width: '82px',
                    padding: '0.45rem',
                    borderBottom: '1px solid var(--border-color)',
                    borderRight: '1px solid var(--border-color)',
                    fontSize: '0.75rem',
                    color: 'var(--text-secondary)',
                    textAlign: 'center',
                  }}
                >
                  表頭
                </th>
                {headers.map((h, cIdx) => (
                  <th
                    key={`h-${cIdx}`}
                    style={{
                      padding: '0.4rem',
                      borderBottom: '1px solid var(--border-color)',
                      borderRight: '1px solid var(--border-color)',
                      verticalAlign: 'top',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.2rem' }}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ padding: '0.1rem 0.3rem', fontSize: '0.68rem' }}
                          title="在左側插入一欄"
                          onClick={() => insertColAt(cIdx)}
                        >
                          ←＋
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ padding: '0.1rem 0.3rem', fontSize: '0.68rem', color: 'var(--danger)' }}
                          title="刪除此欄"
                          disabled={colCount <= 1}
                          onClick={() => deleteColAt(cIdx)}
                        >
                          刪欄
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ padding: '0.1rem 0.3rem', fontSize: '0.68rem' }}
                          title="在右側插入一欄"
                          onClick={() => insertColAt(cIdx + 1)}
                        >
                          ＋→
                        </button>
                      </div>
                      <input
                        type="text"
                        className="input-field"
                        value={h}
                        onChange={(e) => handleHeaderChange(cIdx, e.target.value)}
                        placeholder={`欄位${cIdx + 1}`}
                        style={{ padding: '0.35rem 0.5rem', fontSize: '0.84rem', fontWeight: 600 }}
                      />
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={`r-${rIdx}`}>
                  <td
                    style={{
                      padding: '0.35rem',
                      borderBottom: '1px solid var(--border-color)',
                      borderRight: '1px solid var(--border-color)',
                      background: 'var(--bg-subtle)',
                      textAlign: 'center',
                      verticalAlign: 'middle',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.2rem' }}>
                      <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>#{rIdx + 1}</span>
                      <div style={{ display: 'flex', gap: '0.15rem' }}>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ padding: '0.1rem 0.28rem', fontSize: '0.68rem' }}
                          title="在下方插入一列"
                          onClick={() => insertRowAt(rIdx + 1)}
                        >
                          ＋
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          style={{ padding: '0.1rem 0.28rem', fontSize: '0.68rem', color: 'var(--danger)' }}
                          title="刪除此列"
                          disabled={rows.length <= 1}
                          onClick={() => deleteRowAt(rIdx)}
                        >
                          －
                        </button>
                      </div>
                    </div>
                  </td>
                  {row.map((cell, cIdx) => (
                    <td
                      key={`c-${rIdx}-${cIdx}`}
                      style={{
                        padding: '0.35rem',
                        borderBottom: '1px solid var(--border-color)',
                        borderRight: '1px solid var(--border-color)',
                      }}
                    >
                      <input
                        type="text"
                        className="input-field"
                        value={cell}
                        onChange={(e) => handleCellChange(rIdx, cIdx, e.target.value)}
                        placeholder="輸入內容..."
                        style={{ padding: '0.35rem 0.5rem', fontSize: '0.84rem' }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '0.5rem',
            paddingTop: '0.25rem',
          }}
        >
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSubmit}>
            套用到筆記
          </button>
        </div>
      </div>
    </div>
  );
}
