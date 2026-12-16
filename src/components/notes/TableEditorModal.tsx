import { useMemo, useState } from 'react';
import {
  type ParsedMarkdownTable,
  colIndexToLetters,
  evaluateTableGrid,
  serializeMarkdownTable,
} from '../../lib/markdownTable';
import { Plus, Trash2, X, Table as TableIcon } from 'lucide-react';

interface TableEditorModalProps {
  initialTable: ParsedMarkdownTable;
  allTables?: ParsedMarkdownTable[];
  currentTableIndex?: number;
  onApply: (serializedMarkdown: string) => void;
  onClose: () => void;
}

function isFormulaErrorText(val: string): boolean {
  return val === '#CYCLE!' || val === '#DIV/0!' || val === '#REF!' || val === '#ERR!';
}

export default function TableEditorModal({
  initialTable,
  allTables,
  currentTableIndex = 0,
  onApply,
  onClose,
}: TableEditorModalProps) {
  const [headers, setHeaders] = useState<string[]>(() => [...initialTable.headers]);
  const [alignments, setAlignments] = useState<string[]>(() => [...initialTable.alignments]);
  const [rows, setRows] = useState<string[][]>(() =>
    initialTable.rows.map((r) => [...r])
  );
  const [focusedCell, setFocusedCell] = useState<{ row: number; col: number } | null>(null);

  const colCount = headers.length;
  const totalRows = rows.length + 1;

  const evaluated = useMemo(
    () => evaluateTableGrid(headers, rows, allTables, currentTableIndex),
    [headers, rows, allTables, currentTableIndex]
  );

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

  const formulaPresets = useMemo(() => {
    const targetColIdx = focusedCell ? focusedCell.col : colCount >= 2 ? 1 : 0;
    const colLetter = colIndexToLetters(targetColIdx);
    const lastExcelRow = Math.max(2, rows.length + 1);

    let rangeStart = 2;
    let rangeEnd = lastExcelRow;
    if (focusedCell && focusedCell.row > 0) {
      if (focusedCell.row === 1) {
        rangeStart = 3;
        rangeEnd = Math.max(3, lastExcelRow);
      } else {
        rangeStart = 2;
        rangeEnd = Math.max(2, focusedCell.row);
      }
    }
    const range = `${colLetter}${rangeStart}:${colLetter}${rangeEnd}`;
    const rA = focusedCell && focusedCell.row === 1 ? 3 : 2;
    const rB = rA + 1;

    const totalTablesCount = allTables?.length ?? 1;
    const crossA = totalTablesCount >= 3 ? 'T2' : 'T1';
    const crossB = totalTablesCount >= 3 ? 'T3' : totalTablesCount >= 2 ? 'T2' : 'T1';

    return [
      { id: 'SUM', rowLabel: '合計', label: `Σ 加總：=SUM(${range})`, formula: `=SUM(${range})` },
      { id: 'AVERAGE', rowLabel: '平均', label: `平均：=AVERAGE(${range})`, formula: `=AVERAGE(${range})` },
      { id: 'MAX', rowLabel: '最大值', label: `最大值：=MAX(${range})`, formula: `=MAX(${range})` },
      { id: 'MIN', rowLabel: '最小值', label: `最小值：=MIN(${range})`, formula: `=MIN(${range})` },
      { id: 'COUNT', rowLabel: '計數', label: `計數：=COUNT(${range})`, formula: `=COUNT(${range})` },
      { id: 'ROUND', rowLabel: '四捨五入', label: `四捨五入：=ROUND(SUM(${range}), 2)`, formula: `=ROUND(SUM(${range}), 2)` },
      { id: 'ADD', rowLabel: '相加', label: `兩格相加：=${colLetter}${rA}+${colLetter}${rB}`, formula: `=${colLetter}${rA}+${colLetter}${rB}` },
      { id: 'SUB', rowLabel: '相減', label: `兩格相減：=${colLetter}${rA}-${colLetter}${rB}`, formula: `=${colLetter}${rA}-${colLetter}${rB}` },
      { id: 'MUL', rowLabel: '乘法', label: `乘法：=${colLetter}${rA}*2`, formula: `=${colLetter}${rA}*2` },
      { id: 'DIV', rowLabel: '除法', label: `除法：=${colLetter}${rA}/2`, formula: `=${colLetter}${rA}/2` },
      { id: 'CROSS_ADD', rowLabel: '跨表加總', label: `跨表相加：=${crossA}!${colLetter}1+${crossB}!${colLetter}1`, formula: `=${crossA}!${colLetter}1+${crossB}!${colLetter}1` },
      { id: 'CROSS_SUB', rowLabel: '跨表差額', label: `跨表相減：=${crossA}!${colLetter}1-${crossB}!${colLetter}1`, formula: `=${crossA}!${colLetter}1-${crossB}!${colLetter}1` },
    ];
  }, [focusedCell, colCount, rows.length, allTables]);

  const handleSelectFormulaPreset = (presetId: string) => {
    const preset = formulaPresets.find((p) => p.id === presetId);
    if (!preset) return;

    if (focusedCell) {
      if (focusedCell.row === 0) {
        handleHeaderChange(focusedCell.col, preset.formula);
      } else {
        handleCellChange(focusedCell.row - 1, focusedCell.col, preset.formula);
      }
      return;
    }

    const targetColIdx = colCount >= 2 ? 1 : 0;
    const summaryRow = headers.map((_, cIdx) => {
      if (cIdx === 0 && targetColIdx !== 0) return preset.rowLabel;
      if (cIdx === targetColIdx) return preset.formula;
      return '';
    });
    setRows((prev) => [...prev, summaryRow]);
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
          width: 'min(960px, 96vw)',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.75rem',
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
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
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
              T{currentTableIndex + 1}：{colCount} 欄 × {totalRows} 列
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

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginLeft: 'auto', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.73rem', color: 'var(--text-secondary)' }}>
              {focusedCell
                ? `選取格：${colIndexToLetters(focusedCell.col)}${focusedCell.row + 1}`
                : '未選格（將於末列新增）'}
            </span>
            <select
              className="input-field"
              aria-label="快捷公式選單"
              value=""
              onChange={(e) => {
                if (e.target.value) {
                  handleSelectFormulaPreset(e.target.value);
                }
              }}
              style={{
                width: 'auto',
                minWidth: '215px',
                padding: '0.28rem 0.55rem',
                fontSize: '0.78rem',
                fontWeight: 600,
                borderColor: 'var(--accent-primary)',
              }}
            >
              <option value="">fx 插入快捷公式...</option>
              {formulaPresets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Formula Hint Strip */}
        <div
          style={{
            fontSize: '0.73rem',
            color: 'var(--text-secondary)',
            padding: '0.25rem 0.5rem',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--accent-soft)',
          }}
        >
          點選任意儲存格後從右上方「<strong>fx 插入快捷公式</strong>」下拉帶入，也可手動輸入（如 <code>=SUM(B2:B5)</code>、<code>=T2!B1-T3!B1</code>），目前為 <strong>T{currentTableIndex + 1}</strong>。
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
              width: `${86 + colCount * 170}px`,
              minWidth: '100%',
              tableLayout: 'fixed',
              borderCollapse: 'collapse',
            }}
          >
            <thead>
              <tr style={{ background: 'var(--bg-subtle)' }}>
                <th
                  style={{
                    width: '86px',
                    padding: '0.45rem',
                    borderBottom: '1px solid var(--border-color)',
                    borderRight: '1px solid var(--border-color)',
                    fontSize: '0.75rem',
                    color: 'var(--text-secondary)',
                    textAlign: 'center',
                  }}
                >
                  <div>列 1</div>
                  <div style={{ fontSize: '0.68rem', opacity: 0.8 }}>(表頭)</div>
                </th>
                {headers.map((h, cIdx) => {
                  const colLetter = colIndexToLetters(cIdx);
                  const isFormula = h.trim().startsWith('=');
                  const evalVal = evaluated.headers[cIdx] ?? '';
                  return (
                    <th
                      key={`h-${cIdx}`}
                      style={{
                        width: '170px',
                        padding: '0.4rem',
                        borderBottom: '1px solid var(--border-color)',
                        borderRight: '1px solid var(--border-color)',
                        verticalAlign: 'top',
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.28rem' }}>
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
                          <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--accent-primary)' }}>
                            欄 {colLetter}
                          </span>
                          <div style={{ display: 'flex', gap: '0.15rem' }}>
                            <button
                              type="button"
                              className="btn btn-ghost"
                              style={{ padding: '0.1rem 0.28rem', fontSize: '0.68rem', color: 'var(--danger)' }}
                              title="刪除此欄"
                              disabled={colCount <= 1}
                              onClick={() => deleteColAt(cIdx)}
                            >
                              刪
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
                        </div>
                        <input
                          type="text"
                          className="input-field"
                          value={h}
                          onFocus={() => setFocusedCell({ row: 0, col: cIdx })}
                          onChange={(e) => handleHeaderChange(cIdx, e.target.value)}
                          placeholder={`欄位${cIdx + 1}`}
                          style={{ padding: '0.35rem 0.5rem', fontSize: '0.84rem', fontWeight: 600 }}
                        />
                        {isFormula && (
                          <div
                            style={{
                              fontSize: '0.72rem',
                              fontWeight: 600,
                              textAlign: 'left',
                              color: isFormulaErrorText(evalVal) ? 'var(--danger)' : 'var(--success)',
                              padding: '0 0.25rem',
                            }}
                          >
                            = {evalVal}
                          </div>
                        )}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => {
                const excelRowNum = rIdx + 2;
                return (
                  <tr key={`r-${rIdx}`}>
                    <td
                      style={{
                        width: '86px',
                        padding: '0.35rem',
                        borderBottom: '1px solid var(--border-color)',
                        borderRight: '1px solid var(--border-color)',
                        background: 'var(--bg-subtle)',
                        textAlign: 'center',
                        verticalAlign: 'middle',
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.2rem' }}>
                        <span style={{ fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                          列 {excelRowNum}
                        </span>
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
                    {row.map((cell, cIdx) => {
                      const isFormula = cell.trim().startsWith('=');
                      const evalVal = evaluated.rows[rIdx]?.[cIdx] ?? '';
                      return (
                        <td
                          key={`c-${rIdx}-${cIdx}`}
                          style={{
                            width: '170px',
                            padding: '0.35rem',
                            borderBottom: '1px solid var(--border-color)',
                            borderRight: '1px solid var(--border-color)',
                            verticalAlign: 'top',
                          }}
                        >
                          <input
                            type="text"
                            className="input-field"
                            value={cell}
                            onFocus={() => setFocusedCell({ row: rIdx + 1, col: cIdx })}
                            onChange={(e) => handleCellChange(rIdx, cIdx, e.target.value)}
                            placeholder={`${colIndexToLetters(cIdx)}${excelRowNum}`}
                            style={{ padding: '0.35rem 0.5rem', fontSize: '0.84rem' }}
                          />
                          {isFormula && (
                            <div
                              style={{
                                fontSize: '0.72rem',
                                fontWeight: 600,
                                marginTop: '0.2rem',
                                color: isFormulaErrorText(evalVal) ? 'var(--danger)' : 'var(--success)',
                                padding: '0 0.25rem',
                              }}
                            >
                              = {evalVal}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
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
