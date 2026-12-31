import {
  fields,
  reportNames,
  salesGroups,
  suretyFormats,
  usd,
  type Field,
  type Name,
  type Filters,
  type Report,
  type Totals,
} from './commissionMath'
import './commission-reports.css'

const { sales, agent, payments } = reportNames

export function CommissionFilters({
  name,
  filters,
  set,
  choices,
}: {
  name: Name
  filters: Filters
  set: (next: Filters) => void
  choices: { field: Field; options: string[] }[]
}) {
  const adjustments = name === payments && filters.format === 'Adjustments'
  const useSavedRates = name === agent ? filters.subagentRates : filters.employeeRates
  return (
    <>
      {name === sales && (
        <label className="field">
          Report type
          <select
            value={filters.groupBy || (filters.byCounty ? 'County' : 'Agent')}
            onChange={(e) => set({ ...filters, groupBy: e.target.value, byCounty: false })}
          >
            {salesGroups.map((group) => (
              <option key={group} value={group}>
                Group by {group}
              </option>
            ))}
          </select>
        </label>
      )}
      {name === payments && (
        <label className="field">
          Report type
          <select value={filters.format} onChange={(e) => set({ ...filters, format: e.target.value })}>
            {suretyFormats.map((format) => (
              <option key={format}>{format}</option>
            ))}
          </select>
        </label>
      )}
      {(name === agent || name === payments) && (
        <label className="field">
          Date basis
          <select
            disabled={adjustments}
            value={adjustments ? 'Post Date' : filters.basis}
            onChange={(e) => set({ ...filters, basis: e.target.value })}
          >
            <option>Post Date</option>
            <option>Bank Deposit Date</option>
          </select>
        </label>
      )}
      {choices.map(({ field, options }) => (
        <label key={field} className="field">
          {fields[field][0]}
          <select value={filters[field]} onChange={(e) => set({ ...filters, [field]: e.target.value })}>
            <option value="">{fields[field][1]}</option>
            {options.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      ))}
      {name === payments ? (
        !adjustments && (
          <label className="field">
            Payment status
            <select value={filters.status} onChange={(e) => set({ ...filters, status: e.target.value })}>
              <option value="">All statuses</option>
              <option>Paid</option>
              <option>Unpaid</option>
              <option>Incomplete</option>
            </select>
          </label>
        )
      ) : (
        <label className="field">
          {useSavedRates ? 'Fallback rate (%)' : 'Sample rate (%)'}
          <input
            type="number"
            min="0"
            max="100"
            step="0.01"
            required
            value={filters.rate}
            onChange={(e) => set({ ...filters, rate: e.target.value })}
          />
        </label>
      )}
      {name !== payments && (
        <label className="commission-check">
          <input
            type="checkbox"
            checked={useSavedRates}
            onChange={(e) =>
              set({ ...filters, [name === agent ? 'subagentRates' : 'employeeRates']: e.target.checked })
            }
          />
          {name === agent ? 'Use subagent rates from bonds' : 'Use employee rates'}
        </label>
      )}
    </>
  )
}

export function CommissionSummary({
  report,
  paper = false,
  exportTotals,
  onToggle,
}: {
  report: Report
  paper?: boolean
  exportTotals?: () => void
  onToggle?: (shown: boolean) => void
}) {
  if (!report.rows.length) return null
  const values = (row: Totals) => (
    <>
      <td>{row.count}</td>
      <td>{usd(row.base)}</td>
      {report.surety && !report.adjustments && (
        <>
          <td>{usd(row.Paid)}</td>
          <td>{usd(row.Unpaid)}</td>
          <td>{usd(row.Incomplete)}</td>
        </>
      )}
      <td>{usd(row.estimate)}</td>
    </>
  )
  const summary = (
    <table className="commission-summary">
      <thead>
        <tr>
          {report.summaryColumns.map((c) => (
            <th key={c}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {[...report.groups].map(([group, subtotal]) => (
          <tr key={group}>
            <td>{group}</td>
            {values(subtotal)}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td>Total</td>
          {values(report.totals)}
        </tr>
      </tfoot>
    </table>
  )
  if (paper) return summary
  return (
    <details
      className="commission-breakdown"
      key={report.grouping}
      onToggle={(event) => {
        if (event.currentTarget.matches(':focus-within')) onToggle?.(event.currentTarget.open)
      }}
      open={report.grouping !== 'Underwriter' || report.surety}
    >
      <summary>
        Totals by {report.grouping.toLowerCase()}
        <span>
          {report.totals.count} {report.summaryColumns[1].toLowerCase()} · {usd(report.totals.base)}{' '}
          {report.summaryColumns[2].toLowerCase()}
        </span>
      </summary>
      <div className="table-scroll">{summary}</div>
      <button className="fin-link" onClick={exportTotals}>
        Export totals CSV
      </button>
    </details>
  )
}
