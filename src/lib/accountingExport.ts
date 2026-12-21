import type { AccountingRecord } from './accountingSync';

export interface ExportSummary {
  periodLabel: string;
  generalExpense: number;
  fixedExpense: number;
  totalExpense: number;
  positiveIncome: number;
  negativeIncome: number;
  totalIncome: number;
  balance: number;
  recordCount: number;
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function escapeXml(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  return s
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildExportSummary(periodLabel: string, records: AccountingRecord[]): ExportSummary {
  let generalExpense = 0;
  let fixedExpense = 0;
  let positiveIncome = 0;
  let negativeIncome = 0;

  for (const r of records) {
    if (r.type === 'expense') {
      if (r.isFixed) fixedExpense += r.amount;
      else generalExpense += r.amount;
    } else if (r.type === 'income') {
      if (r.amount >= 0) positiveIncome += r.amount;
      else negativeIncome += r.amount;
    }
  }

  const totalExpense = generalExpense + fixedExpense;
  const totalIncome = positiveIncome + negativeIncome;
  return {
    periodLabel,
    generalExpense,
    fixedExpense,
    totalExpense,
    positiveIncome,
    negativeIncome,
    totalIncome,
    balance: totalIncome - totalExpense,
    recordCount: records.length,
  };
}

export function exportRecordsToCsv(records: AccountingRecord[], filename: string) {
  const headers = ['日期', '收支類型', '性質', '分類', '金額', '帳戶', '建立者', '備註', '明細'];
  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const r of records) {
    const detailsStr = Array.isArray(r.details) ? r.details.join(' | ') : '';
    const row = [
      r.date,
      r.type === 'income' ? '收入' : '支出',
      r.isFixed ? '固定' : '一般',
      r.category || '',
      r.amount,
      r.account || '',
      r.creator || '',
      r.note || '',
      detailsStr,
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

export function exportRecordsToExcel(records: AccountingRecord[], summary: ExportSummary, filename: string) {
  const summaryRows: Array<[string, string | number]> = [
    ['統計區間', summary.periodLabel],
    ['紀錄總筆數', summary.recordCount],
    ['一般支出（不含固定）', summary.generalExpense],
    ['固定支出', summary.fixedExpense],
    ['總支出（一般＋固定）', summary.totalExpense],
    ['正收入', summary.positiveIncome],
    ['投資／被動虧損', summary.negativeIncome],
    ['總收入（淨額）', summary.totalIncome],
    ['結餘', summary.balance],
  ];

  const summaryXml = summaryRows
    .map(([label, val]) => {
      const valType = typeof val === 'number' ? 'Number' : 'String';
      return `<Row><Cell><Data ss:Type="String">${escapeXml(label)}</Data></Cell><Cell><Data ss:Type="${valType}">${escapeXml(val)}</Data></Cell></Row>`;
    })
    .join('\n');

  const headerCells = ['日期', '收支類型', '性質', '分類', '金額', '帳戶', '建立者', '備註', '明細']
    .map(h => `<Cell><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`)
    .join('');

  const detailRowsXml = records
    .map(r => {
      const detailsStr = Array.isArray(r.details) ? r.details.join(' | ') : '';
      return `<Row>
        <Cell><Data ss:Type="String">${escapeXml(r.date)}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(r.type === 'income' ? '收入' : '支出')}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(r.isFixed ? '固定' : '一般')}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(r.category || '')}</Data></Cell>
        <Cell><Data ss:Type="Number">${Number(r.amount) || 0}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(r.account || '')}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(r.creator || '')}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(r.note || '')}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(detailsStr)}</Data></Cell>
      </Row>`;
    })
    .join('\n');

  const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="總覽摘要">
  <Table>
   <Row><Cell><Data ss:Type="String">項目</Data></Cell><Cell><Data ss:Type="String">數值</Data></Cell></Row>
   ${summaryXml}
  </Table>
 </Worksheet>
 <Worksheet ss:Name="收支明細">
  <Table>
   <Row>${headerCells}</Row>
   ${detailRowsXml}
  </Table>
 </Worksheet>
</Workbook>`;

  const blob = new Blob(['\uFEFF' + workbookXml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  triggerDownload(blob, filename.endsWith('.xls') ? filename : `${filename}.xls`);
}

export function printRecordsReportPdf(records: AccountingRecord[], summary: ExportSummary, title: string) {
  const rowsHtml = records
    .map(r => `
      <tr>
        <td>${escapeHtml(r.date)}</td>
        <td>${escapeHtml(r.type === 'income' ? '收入' : '支出')} (${r.isFixed ? '固定' : '一般'})</td>
        <td>${escapeHtml(r.category)}</td>
        <td>${escapeHtml(r.account || '-')}</td>
        <td>${escapeHtml(r.creator || '-')}</td>
        <td style="text-align:right;font-weight:600;color:${r.type === 'income' && r.amount >= 0 ? '#3E6B48' : '#3D2C1E'};">
          ${r.amount < 0 ? `-$${Math.abs(r.amount).toLocaleString()}` : `$${r.amount.toLocaleString()}`}
        </td>
        <td>${escapeHtml(r.note || '')}</td>
      </tr>
    `)
    .join('');

  const html = `<!doctype html>
<html lang="zh-TW">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: "Microsoft JhengHei", -apple-system, sans-serif; color: #3D2C1E; background: #fff; padding: 24px; font-size: 12px; }
  h1 { margin: 0 0 6px; font-size: 20px; color: #3D2C1E; }
  .meta { color: #7A6A55; margin-bottom: 16px; font-size: 12px; }
  .summary-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 18px; }
  .summary-box { border: 1px solid #C9B18A; background: #FAF3E3; border-radius: 8px; padding: 10px; }
  .summary-label { color: #7A6A55; font-size: 11px; margin-bottom: 4px; }
  .summary-val { font-size: 15px; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border-bottom: 1px solid #D9C7A8; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #EFE3CC; font-weight: 700; }
  @media print { body { padding: 8px; } }
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <div class="meta">區間：${escapeHtml(summary.periodLabel)} ・ 共 ${summary.recordCount} 筆 ・ 匯出時間：${new Date().toLocaleString('zh-TW', { hour12: false })}</div>
  <div class="summary-grid">
    <div class="summary-box"><div class="summary-label">一般支出（不含固定）</div><div class="summary-val">$${summary.generalExpense.toLocaleString()}</div></div>
    <div class="summary-box"><div class="summary-label">固定支出</div><div class="summary-val">$${summary.fixedExpense.toLocaleString()}</div></div>
    <div class="summary-box"><div class="summary-label">總支出（一般＋固定）</div><div class="summary-val" style="color:#D96C4F;">$${summary.totalExpense.toLocaleString()}</div></div>
    <div class="summary-box"><div class="summary-label">正收入</div><div class="summary-val" style="color:#3E6B48;">$${summary.positiveIncome.toLocaleString()}</div></div>
    <div class="summary-box"><div class="summary-label">投資／被動虧損</div><div class="summary-val" style="color:#D96C4F;">${summary.negativeIncome < 0 ? `-$${Math.abs(summary.negativeIncome).toLocaleString()}` : '$0'}</div></div>
    <div class="summary-box"><div class="summary-label">結餘</div><div class="summary-val">${summary.balance < 0 ? `-$${Math.abs(summary.balance).toLocaleString()}` : `$${summary.balance.toLocaleString()}`}</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>日期</th><th>類型</th><th>分類</th><th>帳戶</th><th>成員</th><th style="text-align:right;">金額</th><th>備註</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  iframe.contentWindow.focus();
  const cleanupIframe = () => {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  };
  iframe.contentWindow.onafterprint = cleanupIframe;
  window.setTimeout(() => {
    iframe.contentWindow?.print();
    window.setTimeout(cleanupIframe, 60000);
  }, 300);
}
