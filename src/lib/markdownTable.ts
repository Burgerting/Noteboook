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
