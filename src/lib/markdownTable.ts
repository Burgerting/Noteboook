export interface ParsedMarkdownTable {
  startLine: number;
  endLine: number;
  headers: string[];
  alignments: string[];
  rows: string[][];
}

export function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function isSeparatorLine(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);
}

function normalizeRow(row: string[], colCount: number): string[] {
  const next = row.slice(0, colCount);
  while (next.length < colCount) next.push('');
  return next;
}

function normalizeAlignments(alignments: string[], colCount: number): string[] {
  const next = alignments.slice(0, colCount).map((a) => {
    const t = a.trim();
    if (/^:-+:$/.test(t) || /^:-{3,}:$/.test(t)) return ':---:';
    if (/^:-+$/.test(t)) return ':---';
    if (/^-+:$/.test(t)) return '---:';
    return '---';
  });
  while (next.length < colCount) next.push('---');
  return next;
}

export function findAllMarkdownTables(markdown: string): ParsedMarkdownTable[] {
  const lines = markdown.split(/\r?\n/);
  const tables: ParsedMarkdownTable[] = [];
  let inFence = false;
  let fenceMarker = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(```+|~~~+)/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceMarker = marker;
      } else if (fenceMarker === marker) {
        inFence = false;
        fenceMarker = '';
      }
      continue;
    }
    if (inFence) continue;

    if (
      i + 1 < lines.length &&
      line.includes('|') &&
      isSeparatorLine(lines[i + 1])
    ) {
      const rawHeaders = splitTableRow(line);
      const rawAlignments = splitTableRow(lines[i + 1]);
      const rawRows: string[][] = [];
      let endLine = i + 1;

      for (let j = i + 2; j < lines.length; j++) {
        const bodyLine = lines[j];
        if (!bodyLine.trim() || !bodyLine.includes('|')) {
          break;
        }
        rawRows.push(splitTableRow(bodyLine));
        endLine = j;
      }

      const colCount = Math.max(
        1,
        rawHeaders.length,
        rawAlignments.length,
        ...rawRows.map((r) => r.length)
      );

      tables.push({
        startLine: i,
        endLine,
        headers: normalizeRow(rawHeaders, colCount),
        alignments: normalizeAlignments(rawAlignments, colCount),
        rows: rawRows.map((r) => normalizeRow(r, colCount)),
      });

      i = endLine;
    }
  }

  return tables;
}

function countUnescapedPipesBefore(line: string, colOffset: number): number {
  let count = 0;
  const limit = Math.min(colOffset, line.length);
  for (let i = 0; i < limit; i++) {
    if (line[i] === '\\' && i + 1 < limit && line[i + 1] === '|') {
      i++;
      continue;
    }
    if (line[i] === '|') {
      count++;
    }
  }
  return count;
}

export function findTableAtOffset(
  markdown: string,
  offset: number
): {
  table: ParsedMarkdownTable;
  tableIndex: number;
  rowIndex: number;
  colIndex: number;
} | null {
  const safeOffset = Math.max(0, Math.min(offset, markdown.length));
  const before = markdown.slice(0, safeOffset);
  const linesBefore = before.split(/\r?\n/);
  const currentLineIndex = linesBefore.length - 1;
  const lineColOffset = linesBefore[linesBefore.length - 1].length;

  const tables = findAllMarkdownTables(markdown);
  const tableIndex = tables.findIndex(
    (t) => currentLineIndex >= t.startLine && currentLineIndex <= t.endLine
  );
  if (tableIndex === -1) return null;

  const table = tables[tableIndex];
  let rowIndex = -1;
  if (currentLineIndex === table.startLine) {
    rowIndex = -1;
  } else if (currentLineIndex === table.startLine + 1) {
    rowIndex = -2;
  } else {
    rowIndex = currentLineIndex - (table.startLine + 2);
  }

  const allLines = markdown.split(/\r?\n/);
  const currentLine = allLines[currentLineIndex] || '';
  const hasLeadingPipe = currentLine.trimStart().startsWith('|');
  const pipeCount = countUnescapedPipesBefore(currentLine, lineColOffset);
  const rawColIndex = hasLeadingPipe ? pipeCount - 1 : pipeCount;
  const colCount = table.headers.length;
  const colIndex = Math.max(0, Math.min(colCount - 1, rawColIndex));

  return { table, tableIndex, rowIndex, colIndex };
}

function escapeCell(cell: string): string {
  return cell.replace(/\r?\n/g, '<br>').replace(/(?<!\\)\|/g, '\\|');
}

export function serializeMarkdownTable(
  headers: string[],
  alignments: string[],
  rows: string[][]
): string {
  const colCount = Math.max(
    1,
    headers.length,
    alignments.length,
    ...rows.map((r) => r.length)
  );
  const normHeaders = normalizeRow(headers, colCount).map((h) => escapeCell(h));
  const normAligns = normalizeAlignments(alignments, colCount);
  const normRows = rows.map((r) => normalizeRow(r, colCount).map((c) => escapeCell(c)));

  const lines = [
    `| ${normHeaders.join(' | ')} |`,
    `| ${normAligns.join(' | ')} |`,
    ...normRows.map((r) => `| ${r.join(' | ')} |`),
  ];
  return lines.join('\n');
}

export function replaceTableInMarkdown(
  markdown: string,
  table: ParsedMarkdownTable,
  newTableText: string
): string {
  const lines = markdown.split(/\r?\n/);
  const before = lines.slice(0, table.startLine);
  const after = lines.slice(table.endLine + 1);
  const replacementLines = newTableText.split(/\r?\n/);
  return [...before, ...replacementLines, ...after].join('\n');
}

export function createEmptyMarkdownTable(cols: number, totalRows: number): string {
  const safeCols = Math.max(1, Math.min(20, Math.floor(cols) || 1));
  const safeBodyRows = Math.max(1, Math.min(50, (Math.floor(totalRows) || 2) - 1));
  const headers = Array.from({ length: safeCols }, (_, i) => `欄位${i + 1}`);
  const alignments = Array.from({ length: safeCols }, () => '---');
  const rows = Array.from({ length: safeBodyRows }, () =>
    Array.from({ length: safeCols }, () => '')
  );
  return serializeMarkdownTable(headers, alignments, rows);
}

export function insertTableRow(
  table: ParsedMarkdownTable,
  atBodyIndex: number
): { headers: string[]; alignments: string[]; rows: string[][] } {
  const colCount = table.headers.length;
  const emptyRow = Array.from({ length: colCount }, () => '');
  const idx = Math.max(0, Math.min(table.rows.length, atBodyIndex));
  const nextRows = [
    ...table.rows.slice(0, idx),
    emptyRow,
    ...table.rows.slice(idx),
  ];
  return {
    headers: [...table.headers],
    alignments: [...table.alignments],
    rows: nextRows,
  };
}

export function deleteTableRow(
  table: ParsedMarkdownTable,
  bodyIndex: number
): { headers: string[]; alignments: string[]; rows: string[][] } {
  if (table.rows.length <= 1) {
    return {
      headers: [...table.headers],
      alignments: [...table.alignments],
      rows: table.rows.map((r) => [...r]),
    };
  }
  const idx = Math.max(0, Math.min(table.rows.length - 1, bodyIndex));
  return {
    headers: [...table.headers],
    alignments: [...table.alignments],
    rows: table.rows.filter((_, i) => i !== idx),
  };
}

export function insertTableColumn(
  table: ParsedMarkdownTable,
  atColIndex: number
): { headers: string[]; alignments: string[]; rows: string[][] } {
  const idx = Math.max(0, Math.min(table.headers.length, atColIndex));
  const nextHeaders = [
    ...table.headers.slice(0, idx),
    `欄位${table.headers.length + 1}`,
    ...table.headers.slice(idx),
  ];
  const nextAlignments = [
    ...table.alignments.slice(0, idx),
    '---',
    ...table.alignments.slice(idx),
  ];
  const nextRows = table.rows.map((row) => [
    ...row.slice(0, idx),
    '',
    ...row.slice(idx),
  ]);
  return {
    headers: nextHeaders,
    alignments: nextAlignments,
    rows: nextRows,
  };
}

export function deleteTableColumn(
  table: ParsedMarkdownTable,
  colIndex: number
): { headers: string[]; alignments: string[]; rows: string[][] } {
  if (table.headers.length <= 1) {
    return {
      headers: [...table.headers],
      alignments: [...table.alignments],
      rows: table.rows.map((r) => [...r]),
    };
  }
  const idx = Math.max(0, Math.min(table.headers.length - 1, colIndex));
  return {
    headers: table.headers.filter((_, i) => i !== idx),
    alignments: table.alignments.filter((_, i) => i !== idx),
    rows: table.rows.map((row) => row.filter((_, i) => i !== idx)),
  };
}

// ============================================================
// Excel-like Formula Evaluator (A1 notation + T1!A1 cross-table)
// ============================================================

export function colIndexToLetters(idx: number): string {
  let n = idx;
  let res = '';
  while (n >= 0) {
    res = String.fromCharCode((n % 26) + 65) + res;
    n = Math.floor(n / 26) - 1;
  }
  return res;
}

export function lettersToColIndex(letters: string): number {
  const upper = letters.toUpperCase();
  let col = 0;
  for (let i = 0; i < upper.length; i++) {
    col = col * 26 + (upper.charCodeAt(i) - 64);
  }
  return col - 1;
}

function parseNumericCell(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/^(?:NT\$|US\$|\$|￥|¥)\s*/i, '').replace(/,/g, '');
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function formatFormulaNumber(val: number): string {
  if (!Number.isFinite(val)) return '#ERR!';
  const rounded = Number(val.toFixed(6));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

class FormulaError extends Error {
  code: '#CYCLE!' | '#DIV/0!' | '#REF!' | '#ERR!';
  constructor(code: '#CYCLE!' | '#DIV/0!' | '#REF!' | '#ERR!') {
    super(code);
    this.code = code;
  }
}

export function evaluateTableGrid(
  headers: string[],
  rows: string[][],
  allTables?: Array<{ headers: string[]; rows: string[][] }>,
  currentTableIndex: number = 0
): { headers: string[]; rows: string[][] } {
  const tablesData: string[][][] = (
    allTables && allTables.length > 0
      ? allTables.map((t, idx) =>
          idx === currentTableIndex
            ? [headers.map((c) => c), ...rows.map((r) => [...r])]
            : [t.headers.map((c) => c), ...t.rows.map((r) => [...r])]
        )
      : [[headers.map((c) => c), ...rows.map((r) => [...r])]]
  );

  const safeTableIdx =
    currentTableIndex >= 0 && currentTableIndex < tablesData.length ? currentTableIndex : 0;

  const memo = new Map<string, string>();
  const visiting = new Set<string>();

  const getCellRaw = (tIdx: number, rIdx: number, cIdx: number): string => {
    const tbl = tablesData[tIdx];
    if (!tbl || rIdx < 0 || rIdx >= tbl.length) {
      throw new FormulaError('#REF!');
    }
    const row = tbl[rIdx];
    if (!row || cIdx < 0 || cIdx >= row.length) {
      throw new FormulaError('#REF!');
    }
    return row[cIdx] ?? '';
  };

  const resolveCellValue = (tIdx: number, rIdx: number, cIdx: number): string => {
    const key = `${tIdx}:${rIdx}:${cIdx}`;
    if (memo.has(key)) return memo.get(key)!;
    if (visiting.has(key)) throw new FormulaError('#CYCLE!');

    const raw = getCellRaw(tIdx, rIdx, cIdx);
    const trimmed = raw.trim();
    if (!trimmed.startsWith('=')) {
      memo.set(key, raw);
      return raw;
    }

    visiting.add(key);
    try {
      const expr = trimmed.slice(1).trim();
      if (!expr) {
        memo.set(key, '');
        return '';
      }
      const val = evalFormulaExpression(expr, tIdx);
      const formatted = formatFormulaNumber(val);
      memo.set(key, formatted);
      return formatted;
    } catch (err) {
      const code = err instanceof FormulaError ? err.code : '#ERR!';
      memo.set(key, code);
      return code;
    } finally {
      visiting.delete(key);
    }
  };

  const resolveCellNumber = (tIdx: number, rIdx: number, cIdx: number): number => {
    const val = resolveCellValue(tIdx, rIdx, cIdx);
    if (val === '#CYCLE!' || val === '#DIV/0!' || val === '#REF!' || val === '#ERR!') {
      throw new FormulaError(val);
    }
    const num = parseNumericCell(val);
    return num ?? 0;
  };

  const resolveRangeNumbers = (
    tIdx: number,
    startCol: number,
    startRow: number,
    endCol: number,
    endRow: number
  ): number[] => {
    const rMin = Math.min(startRow, endRow);
    const rMax = Math.max(startRow, endRow);
    const cMin = Math.min(startCol, endCol);
    const cMax = Math.max(startCol, endCol);
    const nums: number[] = [];
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        const val = resolveCellValue(tIdx, r, c);
        if (val === '#CYCLE!' || val === '#DIV/0!' || val === '#REF!' || val === '#ERR!') {
          throw new FormulaError(val);
        }
        const n = parseNumericCell(val);
        if (n !== null) {
          nums.push(n);
        }
      }
    }
    return nums;
  };

  const evalFormulaExpression = (expr: string, defaultTableIdx: number): number => {
    let pos = 0;

    const skipWs = () => {
      while (pos < expr.length && /\s/.test(expr[pos])) pos++;
    };

    const parseExpression = (): number => {
      let left = parseTerm();
      skipWs();
      while (pos < expr.length && (expr[pos] === '+' || expr[pos] === '-')) {
        const op = expr[pos++];
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
        skipWs();
      }
      return left;
    };

    const parseTerm = (): number => {
      let left = parseUnary();
      skipWs();
      while (pos < expr.length && (expr[pos] === '*' || expr[pos] === '/')) {
        const op = expr[pos++];
        const right = parseUnary();
        if (op === '/') {
          if (right === 0) throw new FormulaError('#DIV/0!');
          left = left / right;
        } else {
          left = left * right;
        }
        skipWs();
      }
      return left;
    };

    const parseUnary = (): number => {
      skipWs();
      if (expr[pos] === '+') {
        pos++;
        return parseUnary();
      }
      if (expr[pos] === '-') {
        pos++;
        return -parseUnary();
      }
      return parsePrimary();
    };

    const parseRefOrRange = (
      tokenStart: number
    ): {
      tIdx: number;
      startCol: number;
      startRow: number;
      endCol?: number;
      endRow?: number;
    } | null => {
      const slice = expr.slice(tokenStart);
      const rangeMatch = slice.match(
        /^(?:T(\d+)!)?([A-Za-z]+)(\d+):(?:T(\d+)!)?([A-Za-z]+)(\d+)/i
      );
      if (rangeMatch) {
        const tIdx = rangeMatch[1] ? parseInt(rangeMatch[1], 10) - 1 : defaultTableIdx;
        if (tIdx < 0 || tIdx >= tablesData.length) throw new FormulaError('#REF!');
        pos = tokenStart + rangeMatch[0].length;
        return {
          tIdx,
          startCol: lettersToColIndex(rangeMatch[2]),
          startRow: parseInt(rangeMatch[3], 10) - 1,
          endCol: lettersToColIndex(rangeMatch[5]),
          endRow: parseInt(rangeMatch[6], 10) - 1,
        };
      }
      const cellMatch = slice.match(/^(?:T(\d+)!)?([A-Za-z]+)(\d+)/i);
      if (cellMatch) {
        const tIdx = cellMatch[1] ? parseInt(cellMatch[1], 10) - 1 : defaultTableIdx;
        if (tIdx < 0 || tIdx >= tablesData.length) throw new FormulaError('#REF!');
        pos = tokenStart + cellMatch[0].length;
        return {
          tIdx,
          startCol: lettersToColIndex(cellMatch[2]),
          startRow: parseInt(cellMatch[3], 10) - 1,
        };
      }
      return null;
    };

    const parseFunctionArgsAsNumbers = (): number[] => {
      const values: number[] = [];
      skipWs();
      if (expr[pos] === ')') {
        pos++;
        return values;
      }
      while (pos < expr.length) {
        skipWs();
        const savedPos = pos;
        const ref = parseRefOrRange(pos);
        skipWs();
        if (
          ref &&
          ref.endCol !== undefined &&
          ref.endRow !== undefined &&
          (expr[pos] === ',' || expr[pos] === ')')
        ) {
          values.push(
            ...resolveRangeNumbers(ref.tIdx, ref.startCol, ref.startRow, ref.endCol, ref.endRow)
          );
        } else {
          pos = savedPos;
          values.push(parseExpression());
        }
        skipWs();
        if (expr[pos] === ',') {
          pos++;
          continue;
        }
        if (expr[pos] === ')') {
          pos++;
          break;
        }
        throw new FormulaError('#ERR!');
      }
      return values;
    };

    const parsePrimary = (): number => {
      skipWs();
      if (pos >= expr.length) throw new FormulaError('#ERR!');

      if (expr[pos] === '(') {
        pos++;
        const val = parseExpression();
        skipWs();
        if (expr[pos] !== ')') throw new FormulaError('#ERR!');
        pos++;
        return val;
      }

      const numMatch = expr.slice(pos).match(/^(?:\d+\.?\d*|\.\d+)/);
      if (numMatch) {
        pos += numMatch[0].length;
        return Number(numMatch[0]);
      }

      const fnMatch = expr.slice(pos).match(/^([A-Za-z]+)\s*\(/);
      if (fnMatch) {
        const fnName = fnMatch[1].toUpperCase();
        pos += fnMatch[0].length;
        const args = parseFunctionArgsAsNumbers();
        switch (fnName) {
          case 'SUM':
            return args.reduce((acc, n) => acc + n, 0);
          case 'AVERAGE':
          case 'AVG':
            if (args.length === 0) throw new FormulaError('#DIV/0!');
            return args.reduce((acc, n) => acc + n, 0) / args.length;
          case 'MIN':
            return args.length === 0 ? 0 : Math.min(...args);
          case 'MAX':
            return args.length === 0 ? 0 : Math.max(...args);
          case 'COUNT':
            return args.length;
          case 'ROUND': {
            if (args.length < 1 || args.length > 2) throw new FormulaError('#ERR!');
            const digits = args.length === 2 ? Math.trunc(args[1]) : 0;
            const factor = Math.pow(10, digits);
            return Math.round(args[0] * factor) / factor;
          }
          default:
            throw new FormulaError('#ERR!');
        }
      }

      const ref = parseRefOrRange(pos);
      if (ref && ref.endCol === undefined) {
        return resolveCellNumber(ref.tIdx, ref.startRow, ref.startCol);
      }

      throw new FormulaError('#ERR!');
    };

    const result = parseExpression();
    skipWs();
    if (pos < expr.length) throw new FormulaError('#ERR!');
    return result;
  };

  const targetGrid = tablesData[safeTableIdx];
  const evalHeaders = (targetGrid[0] || []).map((_, cIdx) =>
    resolveCellValue(safeTableIdx, 0, cIdx)
  );
  const evalRows = targetGrid.slice(1).map((row, rOffset) =>
    row.map((_, cIdx) => resolveCellValue(safeTableIdx, rOffset + 1, cIdx))
  );

  return { headers: evalHeaders, rows: evalRows };
}

export function evaluateMarkdownTableFormulas(markdown: string): string {
  const tables = findAllMarkdownTables(markdown);
  if (tables.length === 0) return markdown;

  const hasAnyFormula = tables.some(
    (t) =>
      t.headers.some((h) => h.trim().startsWith('=')) ||
      t.rows.some((r) => r.some((c) => c.trim().startsWith('=')))
  );
  if (!hasAnyFormula) return markdown;

  const lines = markdown.split(/\r?\n/);
  for (let i = tables.length - 1; i >= 0; i--) {
    const t = tables[i];
    const evaluated = evaluateTableGrid(t.headers, t.rows, tables, i);
    const serialized = serializeMarkdownTable(
      evaluated.headers,
      t.alignments,
      evaluated.rows
    );
    lines.splice(t.startLine, t.endLine - t.startLine + 1, ...serialized.split(/\r?\n/));
  }
  return lines.join('\n');
}
