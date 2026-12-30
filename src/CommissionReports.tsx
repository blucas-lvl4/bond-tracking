import {
  fields,
  reportNames,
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
  return (
    <>
      {(name === agent || name === payments) && (
        <label className="field">
          Date basis
          <select value={filters.basis} onChange={(e) => set({ ...filters, basis: e.target.value })}>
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
        <>
          <label className="field">
            Payment status
            <select value={filters.status} onChange={(e) => set({ ...filters, status: e.target.value })}>
              <option value="">All statuses</option>
              <option>Paid</option>
              <option>Unpaid</option>
              <option>Incomplete</option>
            </select>
          </label>
          <label className="field">
            Format
            <select value={filters.format} onChange={(e) => set({ ...filters, format: e.target.value })}>
              <option>Standard</option>
              <option>By underwriter</option>
            </select>
          </label>
        </>
      ) : (
        <label className="field">
          {filters.employeeRates && name !== agent ? 'Fallback rate (%)' : 'Sample rate (%)'}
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
      {name !== agent && name !== payments && (
        <label className="commission-check">
          <input
            type="checkbox"
            checked={filters.employeeRates}
            onChange={(e) => set({ ...filters, employeeRates: e.target.checked })}
          />
          Use employee rates
        </label>
      )}
      {name === sales && (
        <label className="commission-check">
          <input
            type="checkbox"
            checked={filters.byCounty}
            onChange={(e) => set({ ...filters, byCounty: e.target.checked })}
          />
          Group by County
        </label>
      )}
    </>
  )
}

export function CommissionSummary({ report, paper = false }: { report: Report; paper?: boolean }) {
  if (!report.rows.length) return null
  const values = (row: Totals) => (
    <>
      <td>{row.count}</td>
      <td>{usd(row.base)}</td>
      {report.surety && (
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
      open={report.grouping === 'County' || report.surety}
    >
      <summary>
        Totals by {report.grouping.toLowerCase()}
        <span>
          {report.totals.count} {report.summaryColumns[1].toLowerCase()} · {usd(report.totals.base)}{' '}
          {report.summaryColumns[2].toLowerCase()}
        </span>
      </summary>
      <div className="table-scroll">{summary}</div>
    </details>
  )
}
