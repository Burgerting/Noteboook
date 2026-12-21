import { useMemo, useState } from 'react';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart as RePieChart,
  Pie,
  Cell,
} from 'recharts';
import { Download, Printer, FileSpreadsheet, TrendingUp, TrendingDown, BarChart3 } from 'lucide-react';
import type { AccountingRecord, FixedExpense, Installment } from '../../lib/accountingSync';
import {
  buildExportSummary,
  exportRecordsToCsv,
  exportRecordsToExcel,
  printRecordsReportPdf,
} from '../../lib/accountingExport';

interface AccountingReportTabProps {
  records: AccountingRecord[];
  fixedExpenses: FixedExpense[];
  installments: Installment[];
}

const REPORT_COLORS = [
  '#E8B86D', '#86DCA0', '#F07167', '#9CC2A8', '#7EC8E3', '#F4A261', '#D9E8D0', '#C9ADA7',
];

function classifyIncomeSource(r: AccountingRecord): string {
  const note = r.note || '';
  if (note.includes('股票配息')) return '股票配息';
  if (note.includes('股票買賣')) return '股票買賣損益';
  if (note.includes('薪資') || r.category === '薪資') return '薪資收入';
  return r.category || '其他收入';
}

export default function AccountingReportTab({
  records,
  fixedExpenses,
  installments,
}: AccountingReportTabProps) {
  const availableYears = useMemo(() => {
    const years = new Set<string>();
    const currentYear = String(new Date().getFullYear());
    years.add(currentYear);
    for (const r of records) {
      if (!r.isDeleted && /^20\d{2}-/.test(r.date)) {
        years.add(r.date.substring(0, 4));
      }
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [records]);

  const [selectedYear, setSelectedYear] = useState<string>(() => availableYears[0] || String(new Date().getFullYear()));

  // Build combined records (general + dynamic fixed & installments) scoped to selectedYear (or all years)
  const scopedRecords = useMemo(() => {
    const general = records.filter(r => {
      if (r.isDeleted) return false;
      if (selectedYear === 'ALL') return true;
      return r.date.startsWith(`${selectedYear}-`);
    });

    const targetMonths: string[] = [];
    if (selectedYear !== 'ALL') {
      for (let m = 1; m <= 12; m++) {
        targetMonths.push(`${selectedYear}-${String(m).padStart(2, '0')}`);
      }
    } else {
      const monthSet = new Set<string>();
      for (const r of records) {
        if (!r.isDeleted && /^20\d{2}-\d{2}/.test(r.date)) {
          monthSet.add(r.date.substring(0, 7));
        }
      }
      targetMonths.push(...Array.from(monthSet).sort());
    }

    const dynamicFixed: AccountingRecord[] = [];
    for (const ym of targetMonths) {
      for (const f of fixedExpenses) {
        if ((!f.startDate || f.startDate <= ym) && (!f.endDate || ym <= f.endDate)) {
          const [yStr, mStr] = ym.split('-');
          const daysInMonth = new Date(Number(yStr), Number(mStr), 0).getDate();
          const clampedDay = Math.min(Math.max(1, f.deductionDate || 1), daysInMonth);
          const day = String(clampedDay).padStart(2, '0');
          dynamicFixed.push({
            id: `fixed-${f.id}-${ym}`,
            date: `${ym}-${day}`,
            type: f.type || 'expense',
            amount: f.amount,
            category: f.category,
            note: f.note,
            timestamp: 0,
            isFixed: true,
            creator: f.creator,
          });
        }
      }
      for (const inst of installments) {
        if (ym < inst.startDate) continue;
        const start = new Date(`${inst.startDate}-01`);
        const now = new Date(`${ym}-01`);
        let months = (now.getFullYear() - start.getFullYear()) * 12;
        months -= start.getMonth();
        months += now.getMonth();
        const currentTerm = months + 1;
        if (currentTerm > 0 && currentTerm <= inst.terms) {
          const amountPerTerm = Math.round((inst.totalAmount * (1 + (inst.interestRate || 0) / 100)) / inst.terms);
          const termNote = `(第 ${currentTerm}/${inst.terms} 期)`;
          dynamicFixed.push({
            id: `inst-${inst.id}-${ym}`,
            date: `${ym}-01`,
            type: 'expense',
            amount: amountPerTerm,
            category: inst.category,
            note: inst.note ? `${inst.note} ${termNote}` : termNote,
            timestamp: 0,
            isFixed: true,
            creator: inst.creator,
          });
        }
      }
    }

    return [...general, ...dynamicFixed].sort((a, b) => b.date.localeCompare(a.date));
  }, [records, fixedExpenses, installments, selectedYear]);

  const periodLabel = selectedYear === 'ALL' ? '全部歷史年度' : `${selectedYear} 年度`;
  const summary = useMemo(() => buildExportSummary(periodLabel, scopedRecords), [periodLabel, scopedRecords]);

  // Monthly breakdown series for chart
  const monthlySeries = useMemo(() => {
    const map = new Map<string, {
      label: string;
      ym: string;
      generalExpense: number;
      fixedExpense: number;
      positiveIncome: number;
      investmentNet: number;
    }>();

    if (selectedYear !== 'ALL') {
      for (let m = 1; m <= 12; m++) {
        const ym = `${selectedYear}-${String(m).padStart(2, '0')}`;
        map.set(ym, {
          label: `${m}月`,
          ym,
          generalExpense: 0,
          fixedExpense: 0,
          positiveIncome: 0,
          investmentNet: 0,
        });
      }
    }

    for (const r of scopedRecords) {
      const ym = r.date.substring(0, 7);
      if (!/^20\d{2}-\d{2}$/.test(ym)) continue;
      if (!map.has(ym)) {
        map.set(ym, {
          label: ym,
          ym,
          generalExpense: 0,
          fixedExpense: 0,
          positiveIncome: 0,
          investmentNet: 0,
        });
      }
      const bucket = map.get(ym)!;
      if (r.type === 'expense') {
        if (r.isFixed) bucket.fixedExpense += r.amount;
        else bucket.generalExpense += r.amount;
      } else if (r.type === 'income') {
        if (r.amount >= 0) bucket.positiveIncome += r.amount;
        if ((r.note || '').includes('股票') || r.category === '被動收入' || r.amount < 0) {
          bucket.investmentNet += r.amount;
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => a.ym.localeCompare(b.ym));
  }, [scopedRecords, selectedYear]);

  // Positive income pie data & negative investment loss list
  const { positiveIncomePie, positiveIncomeTotal, negativeLossRecords } = useMemo(() => {
    const bySource: Record<string, number> = {};
    const losses: AccountingRecord[] = [];
    let posTotal = 0;

    for (const r of scopedRecords) {
      if (r.type !== 'income') continue;
      if (r.amount >= 0) {
        const src = classifyIncomeSource(r);
        bySource[src] = (bySource[src] || 0) + r.amount;
        posTotal += r.amount;
      } else {
        losses.push(r);
      }
    }

    const pie = Object.entries(bySource)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    return {
      positiveIncomePie: pie,
      positiveIncomeTotal: posTotal,
      negativeLossRecords: losses.sort((a, b) => a.amount - b.amount),
    };
  }, [scopedRecords]);

  // Annual expense ranking by category (splitting general vs fixed)
  const categoryRanking = useMemo(() => {
    const map = new Map<string, { category: string; general: number; fixed: number; total: number; count: number }>();
    for (const r of scopedRecords) {
      if (r.type !== 'expense') continue;
      const cat = r.category || '未分類';
      const cur = map.get(cat) || { category: cat, general: 0, fixed: 0, total: 0, count: 0 };
      if (r.isFixed) cur.fixed += r.amount;
      else cur.general += r.amount;
      cur.total += r.amount;
      cur.count += 1;
      map.set(cat, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [scopedRecords]);

  const activeMonthCount = Math.max(1, monthlySeries.filter(m => m.generalExpense > 0 || m.fixedExpense > 0 || m.positiveIncome > 0).length);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Top Toolbar */}
      <div className="glass-panel" style={{ padding: '1rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          <BarChart3 size={20} color="var(--accent-primary)" />
          <h3 style={{ margin: 0 }}>年度總覽與收支追蹤報表</h3>
          <select
            className="input-field"
            style={{ width: 'auto', padding: '0.4rem 0.75rem', fontWeight: 600 }}
            value={selectedYear}
            onChange={e => setSelectedYear(e.target.value)}
            aria-label="選擇報表年份"
          >
            {availableYears.map(y => (
              <option key={y} value={y}>{y} 年</option>
            ))}
            <option value="ALL">全部歷史年度</option>
          </select>
        </div>

        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ border: '1px solid var(--border-color)', fontSize: '0.82rem', padding: '0.42rem 0.75rem' }}
            onClick={() => exportRecordsToCsv(scopedRecords, `JunHouse_${selectedYear}_帳本.csv`)}
          >
            <Download size={14} /> 匯出 CSV
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ border: '1px solid var(--border-color)', fontSize: '0.82rem', padding: '0.42rem 0.75rem' }}
            onClick={() => exportRecordsToExcel(scopedRecords, summary, `JunHouse_${selectedYear}_報表.xls`)}
          >
            <FileSpreadsheet size={14} /> 匯出 Excel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ fontSize: '0.82rem', padding: '0.42rem 0.85rem' }}
            onClick={() => printRecordsReportPdf(scopedRecords, summary, `JunHouse ${periodLabel}收支報表`)}
          >
            <Printer size={14} /> 列印 / PDF
          </button>
        </div>
      </div>

      {/* 6 Summary Cards */}
      <div
        data-testid="report-summary-grid"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: '0.85rem' }}
      >
        <div className="glass-panel" style={{ padding: '1rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>一般支出（不含固定）</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: '0.25rem', fontVariantNumeric: 'tabular-nums' }}>
            ${summary.generalExpense.toLocaleString()}
          </div>
        </div>
        <div className="glass-panel" style={{ padding: '1rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>固定支出（房租/貸款/分期）</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: '0.25rem', fontVariantNumeric: 'tabular-nums', color: 'var(--accent-secondary)' }}>
            ${summary.fixedExpense.toLocaleString()}
          </div>
        </div>
        <div className="glass-panel" style={{ padding: '1rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>總支出（一般＋固定）</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: '0.25rem', fontVariantNumeric: 'tabular-nums', color: 'var(--danger)' }}>
            ${summary.totalExpense.toLocaleString()}
          </div>
        </div>
        <div className="glass-panel" style={{ padding: '1rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>正收入（薪資/股息/正損益）</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: '0.25rem', fontVariantNumeric: 'tabular-nums', color: 'var(--success)' }}>
            ${summary.positiveIncome.toLocaleString()}
          </div>
        </div>
        <div className="glass-panel" style={{ padding: '1rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>投資／被動虧損（獨立計算）</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: '0.25rem', fontVariantNumeric: 'tabular-nums', color: 'var(--danger)' }}>
            {summary.negativeIncome < 0 ? `-$${Math.abs(summary.negativeIncome).toLocaleString()}` : '$0'}
          </div>
        </div>
        <div className="glass-panel" style={{ padding: '1rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>年度淨結餘（淨收入－總支出）</div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700, marginTop: '0.25rem', fontVariantNumeric: 'tabular-nums', color: summary.balance >= 0 ? 'var(--success)' : 'var(--danger)' }}>
            {summary.balance < 0 ? `-$${Math.abs(summary.balance).toLocaleString()}` : `$${summary.balance.toLocaleString()}`}
          </div>
        </div>
      </div>

      {/* Monthly Overview ComposedChart */}
      <div className="glass-panel" style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <h3 style={{ margin: 0 }}>{periodLabel}月度收支與投資損益曲線</h3>
          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            將一般支出、固定支出、正收入與投資淨損益分開對照
          </span>
        </div>
        <div style={{ width: '100%', height: '310px', minHeight: 0 }}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={monthlySeries} margin={{ top: 10, right: 16, left: 4, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(217,232,208,0.16)" />
              <XAxis dataKey="label" stroke="var(--text-secondary)" fontSize={12} />
              <YAxis stroke="var(--text-secondary)" fontSize={12} tickFormatter={v => `$${Math.round(Number(v) / 1000)}k`} />
              <Tooltip
                contentStyle={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)', borderRadius: '0.5rem', color: 'var(--text-primary)' }}
                formatter={(val, name) => {
                  const num = Number(val || 0);
                  const formatted = num < 0 ? `-$${Math.abs(num).toLocaleString()}` : `$${num.toLocaleString()}`;
                  return [formatted, String(name)];
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="generalExpense" name="一般支出" stackId="exp" fill="#F07167" radius={[0, 0, 0, 0]} />
              <Bar dataKey="fixedExpense" name="固定支出" stackId="exp" fill="#9CC2A8" radius={[4, 4, 0, 0]} />
              <Bar dataKey="positiveIncome" name="正收入" fill="#86DCA0" radius={[4, 4, 0, 0]} />
              <Line type="monotone" dataKey="investmentNet" name="投資淨損益" stroke="#E8B86D" strokeWidth={2.5} dot={{ r: 3.5 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Income Tracking Dedicated Section */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.25rem' }}>
        <div className="glass-panel" style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
            <TrendingUp size={18} color="var(--success)" /> 正收入來源占比
          </h3>
          {positiveIncomePie.length > 0 ? (
            <>
              <div style={{ width: '100%', height: '220px', minHeight: 0 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <RePieChart>
                    <Pie
                      data={positiveIncomePie}
                      cx="50%"
                      cy="50%"
                      innerRadius={45}
                      outerRadius={78}
                      paddingAngle={3}
                      dataKey="value"
                    >
                      {positiveIncomePie.map((entry, idx) => (
                        <Cell key={entry.name} fill={REPORT_COLORS[idx % REPORT_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-color)', borderRadius: '0.5rem', color: 'var(--text-primary)' }}
                      formatter={(val) => `$${Number(val || 0).toLocaleString()}`}
                    />
                  </RePieChart>
                </ResponsiveContainer>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                {positiveIncomePie.map((entry, idx) => {
                  const pct = positiveIncomeTotal > 0 ? Math.round((entry.value / positiveIncomeTotal) * 100) : 0;
                  return (
                    <div key={entry.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.84rem', padding: '0.35rem 0.55rem', borderRadius: '0.45rem', background: 'var(--bg-subtle)' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 600 }}>
                        <span style={{ width: '10px', height: '10px', borderRadius: '50%', background: REPORT_COLORS[idx % REPORT_COLORS.length], display: 'inline-block' }} />
                        {entry.name}
                      </span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                        ${entry.value.toLocaleString()} · {pct}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div style={{ padding: '2rem 0', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
              此區間尚無正收入紀錄
            </div>
          )}
        </div>

        <div className="glass-panel" style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
            <TrendingDown size={18} color="var(--danger)" /> 投資虧損／負數被動收入獨立明細
          </h3>
          <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
            當月股票賣出虧損（負值被動收入）與一般正收入分開追蹤，避免拉低薪資／配息能見度。
          </p>
          {negativeLossRecords.length === 0 ? (
            <div style={{ padding: '2rem 0', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
              此區間無負數投資／被動損益紀錄
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '290px', overflowY: 'auto' }}>
              {negativeLossRecords.map(r => (
                <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', padding: '0.55rem 0.7rem', borderRadius: '0.5rem', background: 'var(--bg-subtle)', border: '1px solid var(--border-color)' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                      {r.note || r.category} {r.creator ? `· @${r.creator}` : ''}
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{r.date} · {r.category}</div>
                  </div>
                  <span style={{ fontWeight: 700, color: 'var(--danger)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    -${Math.abs(r.amount).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Category Expense Ranking Table */}
      <div className="glass-panel" style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <h3 style={{ margin: 0 }}>{periodLabel}各分類支出排行（一般 vs 固定拆解）</h3>
        {categoryRanking.length === 0 ? (
          <div style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>無支出紀錄</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            {categoryRanking.map((row, idx) => {
              const pct = summary.totalExpense > 0 ? Math.round((row.total / summary.totalExpense) * 100) : 0;
              const monthlyAvg = Math.round(row.total / activeMonthCount);
              return (
                <div key={row.category} style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', padding: '0.55rem 0.7rem', borderRadius: '0.5rem', background: 'var(--bg-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                      {idx + 1}. {row.category} <span style={{ fontWeight: 400, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>({row.count} 筆 · 月均 ${monthlyAvg.toLocaleString()})</span>
                    </span>
                    <span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                      ${row.total.toLocaleString()} ({pct}%)
                      {row.fixed > 0 && (
                        <span style={{ fontWeight: 400, fontSize: '0.76rem', color: 'var(--text-secondary)', marginLeft: '0.45rem' }}>
                          [一般 ${row.general.toLocaleString()} / 固定 ${row.fixed.toLocaleString()}]
                        </span>
                      )}
                    </span>
                  </div>
                  <div style={{ height: '6px', borderRadius: '999px', background: 'var(--bg-secondary)', overflow: 'hidden' }}>
                    <div style={{ width: `${Math.min(100, Math.max(2, pct))}%`, height: '100%', background: REPORT_COLORS[idx % REPORT_COLORS.length], borderRadius: '999px' }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
