import { can, accountStatusFor, accountStatuses } from './common'
import type { Data, Bond } from './types'

export function CollectionFields({ b, data, change }: { b: Bond; data: Data; change: (b: Bond) => void }) {
  return (
    <>
      <label className="field bs-wide">
        Account status
        <select
          value={b.accountStatus || ''}
          onChange={(e) => change({ ...b, accountStatus: e.target.value })}
        >
          <option value="">
            Automatic
            {can(data, 'billing.read') && ' · ' + accountStatusFor({ ...b, accountStatus: '' }, data)}
          </option>
          {accountStatuses.map((status) => (
            <option key={status}>{status}</option>
          ))}
        </select>
        <small>
          Automatic uses bond status and the oldest unpaid invoice. A manual choice stays in effect until
          cleared.
        </small>
      </label>
      <label className="field">
        Number of terms
        <input
          type="number"
          min={1}
          max={100}
          step={1}
          required
          defaultValue={b.terms ?? 1}
          onChange={(e) =>
            change({
              ...b,
              terms: Number(e.target.value),
              discount: Number(e.target.value) > 1 ? b.discount : 0,
            })
          }
        />
      </label>
      <label className="field">
        Multi-year discount (%)
        <input
          type="number"
          min={0}
          max={100}
          step="0.01"
          disabled={(b.terms || 1) < 2}
          key={String((b.terms || 1) > 1)}
          defaultValue={b.discount || 0}
          onChange={(e) => change({ ...b, discount: Number(e.target.value) })}
        />
      </label>
      <small className="bs-wide">
        The premium is the final amount after discounts. Enter it manually or apply a surety estimate when
        available.
      </small>
      <label className="field">
        Sample credit score
        <input
          type="text"
          maxLength={3}
          pattern="[0-9]{1,3}"
          inputMode="numeric"
          disabled={b.flags.includes('No credit')}
          placeholder={b.flags.includes('No credit') ? 'No credit' : 'Fictional score only'}
          value={b.creditScore || ''}
          onChange={(e) => change({ ...b, creditScore: e.target.value })}
        />
      </label>
      <label className="field bs-wide">
        Special invoice note
        <textarea
          rows={2}
          maxLength={1500}
          placeholder="Shown on sample invoices"
          value={b.invoiceNote || ''}
          onChange={(e) => change({ ...b, invoiceNote: e.target.value })}
        />
      </label>
    </>
  )
}
