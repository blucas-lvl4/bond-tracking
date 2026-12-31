import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Building2,
  Check,
  Copy,
  Eye,
  Grid2X2,
  TableProperties,
  History,
  Info,
  Link2,
  Minus,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react'
import type { AdminData, AdminOffice, AdminRole, AdminUser, Context } from './types'
import { can, initials } from './common'
import { CodeBooks } from './CodeBooks'
import { OfficeSettingsFields } from './OfficeSettings'
import { ProfileFields } from './ProfileFields'
import { splitProfileName } from './profileTypes'
import { Dialog, Pager, useLogFilter } from './Directory'
import { discard, useUnsaved } from './RecordUi'
import { officeNameLock } from './maintenanceData'
import permissions from './permissions.json'
import './administration.css'

const sections = {
  Users,
  Roles: ShieldCheck,
  Permissions: Grid2X2,
  Offices: Building2,
  'Code tables': TableProperties,
}
type Section = keyof typeof sections
type RecordItem = AdminUser | AdminRole | AdminOffice
const kind = (record: RecordItem) =>
  'roleIds' in record ? 'user' : 'permissions' in record ? 'role' : 'office'
const nameWithStatus = (record: RecordItem) => record.name + (record.active ? '' : ' (inactive)')
const blankUser: AdminUser = {
  id: '',
  name: '',
  email: '',
  active: true,
  roleIds: [],
  employeeCode: '',
  officeIds: [],
  homeOfficeId: '',
  allOffices: false,
  tenantId: '',
  objectId: '',
}
const blankRole: AdminRole = { id: '', name: '', description: '', active: true, permissions: [] }
const blankOffice: AdminOffice = {
  id: '',
  name: '',
  code: '',
  address: '',
  city: '',
  state: '',
  zip: '',
  phone: '',
  email: '',
  active: true,
}
const groups = [...new Set(permissions.map((p) => p.group))]
const permissionIds = permissions.map((p) => p.id)
const requires: Record<string, string> = {
  'files.upload': 'files.read',
  'billing.invoice': 'billing.read',
  'billing.ledger': 'billing.read',
  ...Object.fromEntries(
    permissions.filter((p) => p.id.startsWith('reports.')).map((p) => [p.id, 'billing.read']),
  ),
  ...Object.fromEntries(permissions.filter((p) => p.parent).map((p) => [p.id, p.parent!])),
}

function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
}
function changeGrant(list: string[], id: string) {
  const dependsOn = (key: string, parent: string): boolean =>
    key === parent || (!!requires[key] && dependsOn(requires[key], parent))
  if (list.includes(id)) return list.filter((key) => key !== 'system.manage' && !dependsOn(key, id))
  if (id === 'system.manage') return permissionIds
  return permissionIds.filter((key) => list.includes(key) || dependsOn(id, key))
}
function grants(user: AdminUser, roles: AdminRole[]) {
  const assigned = new Set(
    roles.filter((r) => r.active && user.roleIds.includes(r.id)).flatMap((r) => r.permissions),
  )
  const rights = permissions.filter(
    (p) =>
      user.active &&
      assigned.has(p.id) &&
      (user.allOffices ||
        (!p.id.startsWith('admin.') && !p.id.startsWith('maintenance.') && p.id !== 'system.manage')),
  )
  return { rights, limited: user.active && rights.length < assigned.size }
}
function assignedTo(user: AdminUser, id: string) {
  return user.allOffices || user.officeIds.includes(id)
}
function note(text: string) {
  return (
    <p className="admin-note">
      <Info size={15} />
      {text}
    </p>
  )
}

function UserFields({
  user,
  original,
  admin,
  change,
}: {
  user: AdminUser
  original: AdminUser
  admin: AdminData
  change: (user: AdminUser) => void
}) {
  const { roles, offices } = admin
  const { rights, limited } = grants(user, roles)
  const update = (patch: Partial<AdminUser>) => change({ ...user, ...patch })
  const home = user.homeOfficeId
  const available = offices.filter((o) => user.allOffices || (o.active && assignedTo(user, o.id)))
  const includeHome = (id: string) => {
    const others = user.officeIds.filter((office) => office !== home)
    return id && !others.includes(id) ? [...others, id] : others
  }
  const guid = '[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}'
  return (
    <>
      <fieldset>
        <legend>Assigned roles</legend>
        <div className="admin-checks">
          {roles
            .filter((r) => r.active || original.roleIds.includes(r.id))
            .map((r) => (
              <label key={r.id} title={r.description}>
                <input
                  type="checkbox"
                  checked={user.roleIds.includes(r.id)}
                  onChange={() => update({ roleIds: toggle(user.roleIds, r.id) })}
                />
                {nameWithStatus(r)}
              </label>
            ))}
        </div>
        {!roles.some((r) => r.active) && note('Create or activate a role before assigning an active user.')}
      </fieldset>
      <fieldset>
        <legend>Office access</legend>
        <div className="admin-pair">
          <label className="field">
            Home office
            <select
              required={user.active}
              value={home}
              onChange={(e) => {
                const id = e.target.value
                update({
                  homeOfficeId: id,
                  officeIds: includeHome(id),
                })
              }}
            >
              <option value="">Choose an office</option>
              {offices
                .filter((o) => o.active || o.id === original.homeOfficeId)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {nameWithStatus(o)}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            Scope
            <select
              value={user.allOffices ? 'all' : 'selected'}
              onChange={(e) => update({ allOffices: e.target.value === 'all', officeIds: includeHome(home) })}
            >
              <option value="selected">Selected offices</option>
              <option value="all">All offices</option>
            </select>
          </label>
        </div>
        {user.allOffices ? (
          <p>Includes future offices and historical records from inactive offices.</p>
        ) : (
          <>
            <p>
              The home office is always included. Select any additional offices below, including a former home
              office if access should continue.
            </p>
            <div className="admin-checks">
              {offices
                .filter((o) => o.id !== home && (o.active || original.officeIds.includes(o.id)))
                .map((o) => (
                  <label key={o.id}>
                    <input
                      type="checkbox"
                      checked={user.officeIds.includes(o.id)}
                      onChange={() => update({ officeIds: toggle(user.officeIds, o.id) })}
                    />
                    {nameWithStatus(o)}
                  </label>
                ))}
            </div>
          </>
        )}
      </fieldset>
      <details className="admin-rights">
        <summary>
          Effective permissions · {rights.length} of {permissions.length}
        </summary>
        {user.active ? (
          <>
            <p>
              Active roles combine their grants. Every active user can read bonds, contacts and notes within
              their office scope.
            </p>
            <p>
              <strong>Offices</strong> · {available.map(nameWithStatus).join(', ') || 'None selected'}
            </p>
            {groups.map((group) => {
              const labels = rights.filter((p) => p.group === group).map((p) => p.label)
              return (
                labels.length > 0 && (
                  <p key={group}>
                    <strong>{group}</strong> · {labels.join(', ')}
                  </p>
                )
              )
            })}
          </>
        ) : (
          <p>Inactive users have no access.</p>
        )}
      </details>
      {limited &&
        note(
          'System access and reference data management require all offices. These grants are excluded from this user’s permissions.',
        )}
      <fieldset>
        <legend>
          Microsoft 365 · Microsoft Entra ID <span className="muted">(optional)</span>
        </legend>
        <p>
          Use fictional IDs only. Enter both GUIDs or leave both blank. This mapping does not connect to
          Microsoft, enable sign-in, provision accounts or send invitations.
        </p>
        <div className="admin-pair">
          {(['tenantId', 'objectId'] as const).map((k) => (
            <label key={k} className="field">
              {k === 'tenantId' ? 'Tenant ID' : 'Object ID'}
              <input
                value={user[k]}
                required={!!(user.tenantId || user.objectId)}
                pattern={guid}
                title="Enter a GUID with 8-4-4-4-12 hexadecimal digits"
                maxLength={36}
                placeholder="00000000-0000-0000-0000-000000000000"
                onChange={(e) => update({ [k]: e.target.value.trim() })}
              />
            </label>
          ))}
        </div>
      </fieldset>
    </>
  )
}

function RoleFields({
  role,
  change,
  linked,
}: {
  role: AdminRole
  change: (role: AdminRole) => void
  linked: AdminUser[]
}) {
  return (
    <>
      <label className="field">
        Description
        <textarea
          rows={2}
          maxLength={500}
          value={role.description}
          onChange={(e) => change({ ...role, description: e.target.value })}
        />
      </label>
      {linked.length > 0 && note('Changes apply to ' + linked.map((u) => u.name).join(', ') + '.')}
      <div>
        <h3>
          Permissions · {role.permissions.length} of {permissions.length}
        </h3>
        <p>
          Required permissions are selected automatically. Clearing a requirement also clears its dependent
          grants. Manage system access grants every permission.
        </p>
      </div>
      {groups.map((group) => (
        <fieldset key={group}>
          <legend>{group}</legend>
          <div className="admin-checks admin-grants">
            {permissions
              .filter((p) => p.group === group)
              .map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={role.permissions.includes(p.id)}
                    onChange={() => change({ ...role, permissions: changeGrant(role.permissions, p.id) })}
                  />
                  <span>
                    {p.label}
                    <small>{p.description}</small>
                  </span>
                </label>
              ))}
          </div>
        </fieldset>
      ))}
    </>
  )
}
function OfficeFields({ office, change }: { office: AdminOffice; change: (office: AdminOffice) => void }) {
  return (
    <div className="admin-pair">
      {(
        [
          ['address', 'Street address', 200],
          ['city', 'City', 100],
          ['state', 'State', 2, '[A-Za-z]{2}', 'Two-letter state code'],
          ['zip', 'ZIP code', 10, '[0-9]{5}(-[0-9]{4})?', 'Use 12345 or 12345-6789'],
          ['phone', 'Phone', 30],
          ['email', 'Office email', 254],
        ] as const
      ).map(([key, label, maxLength, pattern, title]) => (
        <label key={key} className="field">
          {label}
          <input
            type={key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'}
            maxLength={maxLength}
            pattern={pattern}
            title={title}
            value={office[key]}
            onChange={(e) => change({ ...office, [key]: e.target.value })}
          />
        </label>
      ))}
    </div>
  )
}

function Editor({
  ctx,
  original,
  close,
  bonds,
}: {
  ctx: Context
  original: RecordItem
  close: (saved?: boolean) => void
  bonds: number
}) {
  const admin = ctx.data.admin!
  const [version] = useState(admin.version)
  const [record, change] = useState(original)
  const [saving, busy] = useState(false)
  const [error, warn] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const type = kind(record)
  const linked = admin.users.filter((u) => u.roleIds.includes(record.id))
  const homes = admin.users.filter((u) => u.active && u.homeOfficeId === record.id)
  const lockReason = type === 'office' && original.id ? officeNameLock(ctx.data, original.name, bonds) : ''
  const dirty = JSON.stringify(record) !== JSON.stringify(original)
  useUnsaved(dirty)
  const title = (original.id ? 'Edit ' : 'New ') + type

  useEffect(() => {
    const trigger = document.activeElement
    const dialog = form.current?.closest<HTMLElement>('[role="dialog"]')
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    form.current?.querySelector<HTMLInputElement>('input:not([readonly])')?.focus()
    function wrap(e: KeyboardEvent) {
      if (e.key !== 'Tab') return
      const fields = dialog?.querySelectorAll<HTMLElement>(
        'input:enabled, select:enabled, textarea:enabled, button:enabled, summary',
      )
      if (!fields?.length) return
      const first = fields[0],
        last = fields[fields.length - 1]
      if (
        (e.shiftKey && document.activeElement === first) ||
        (!e.shiftKey && document.activeElement === last)
      ) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
    dialog?.addEventListener('keydown', wrap)
    return () => {
      document.body.style.overflow = overflow
      dialog?.removeEventListener('keydown', wrap)
      if (trigger instanceof HTMLElement) trigger.focus()
    }
  }, [])

  function validate() {
    if (!record.name.trim()) return 'Enter a name.'
    if ('roleIds' in record && record.active) {
      if (!admin.roles.some((r) => r.active && record.roleIds.includes(r.id)))
        return 'Select at least one active role.'
      if (admin.roles.some((r) => !r.active && record.roleIds.includes(r.id)))
        return 'Remove inactive roles before activating this user.'
      if (!admin.offices.some((o) => o.active && o.id === record.homeOfficeId))
        return 'Choose an active home office.'
    }
    if ('permissions' in record && !record.active && linked.some((u) => u.active))
      return 'Reassign active users before deactivating this role.'
    if ('code' in record && !record.active && homes.length)
      return (
        'Change the home office for ' +
        homes.map((u) => u.name).join(', ') +
        ' before deactivating this office.'
      )
    return ''
  }
  const cancel = () => {
    if (saving || (dirty && !discard())) return
    if (dirty) void ctx.log('Discarded ' + type + ' changes', original.id || 'New ' + type)
    close()
  }
  return (
    <Dialog title={title} close={cancel}>
      <form
        className="admin-form"
        ref={form}
        autoComplete="off"
        onChange={() => warn('')}
        onSubmit={async (e) => {
          e.preventDefault()
          if (saving) return
          const message = validate()
          if (message) return warn(message)
          busy(true)
          const payload = 'roleIds' in record && record.allOffices ? { ...record, officeIds: [] } : record
          try {
            const saved = await ctx.save('admin' + type, { version, record: payload }, 'Saved ' + type)
            if (saved) close(true)
            else warn('Changes were not saved. Review the error and try again.')
          } finally {
            busy(false)
          }
        }}
      >
        <div className="dialog-body">
          <div className="admin-pair">
            <label className="field">
              {type === 'user' ? 'Full name' : type === 'role' ? 'Role name' : 'Office name'}
              <input
                required
                readOnly={!!lockReason}
                maxLength={120}
                value={record.name}
                onChange={(e) =>
                  change({
                    ...record,
                    name: e.target.value,
                    ...('roleIds' in record && record.profile
                      ? { profile: { ...record.profile, ...splitProfileName(e.target.value) } }
                      : {}),
                  })
                }
              />
            </label>
            <label className="field">
              Status
              <select
                value={record.active ? 'active' : 'inactive'}
                onChange={(e) => change({ ...record, active: e.target.value === 'active' })}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
            {'roleIds' in record && (
              <>
                <label className="field">
                  User code
                  <input
                    required
                    maxLength={16}
                    pattern="[A-Za-z0-9]+(-[A-Za-z0-9]+)*"
                    readOnly={!!record.id}
                    value={record.employeeCode || ''}
                    onChange={(e) => change({ ...record, employeeCode: e.target.value.toUpperCase() })}
                  />
                </label>
                <label className="field">
                  Work email
                  <input
                    type="email"
                    required
                    readOnly={!!record.id}
                    maxLength={254}
                    value={record.email}
                    placeholder="name@example.com"
                    onChange={(e) => change({ ...record, email: e.target.value })}
                  />
                </label>
              </>
            )}
            {'code' in record && (
              <label className="field admin-wide">
                Office code
                <input
                  required
                  maxLength={12}
                  pattern="[A-Za-z0-9]+(-[A-Za-z0-9]+)*"
                  title="Use letters, numbers and internal hyphens"
                  value={record.code}
                  onChange={(e) => change({ ...record, code: e.target.value.toUpperCase() })}
                />
              </label>
            )}
          </div>
          {lockReason && note('The office name is locked. ' + lockReason)}
          {'roleIds' in record && 'roleIds' in original && (
            <>
              <UserFields user={record} original={original} admin={admin} change={change} />
              <ProfileFields user={record} ctx={ctx} change={change} />
            </>
          )}
          {'permissions' in record && <RoleFields role={record} change={change} linked={linked} />}
          {'code' in record && (
            <>
              <OfficeFields office={record} change={change} />
              <OfficeSettingsFields office={record} change={change} ctx={ctx} />
            </>
          )}
        </div>
        <footer className="dialog-foot">
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <button type="button" className="btn" disabled={saving} onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? 'Saving…' : (original.id ? 'Save ' : 'Create ') + type}
          </button>
        </footer>
      </form>
    </Dialog>
  )
}

function PermissionMatrix({
  roles,
  edit,
  query,
  group,
}: {
  roles: AdminRole[]
  edit: (role: AdminRole) => void
  query: string
  group: string
}) {
  const rows = permissions.filter(
    (p) =>
      (!group || p.group === group) &&
      [p.group, p.label, p.description].join(' ').toLowerCase().includes(query),
  )
  return (
    <>
      <p className="admin-hint">
        Select a role to edit its grants. All active users can read bonds, contacts and notes within their
        office scope. Inactive roles grant no access.
      </p>
      {!rows.length ? (
        <p className="empty">No matching permissions.</p>
      ) : (
        <div className="table-scroll admin-matrix">
          <table aria-label="Permission matrix">
            <thead>
              <tr>
                <th scope="col">Permission</th>
                {roles.map((r) => (
                  <th key={r.id} scope="col">
                    <button onClick={() => edit(r)} aria-label={'Edit ' + r.name}>
                      {nameWithStatus(r)} <Pencil size={12} />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <th scope="row">
                    <small>{p.group}</small>
                    {p.label}
                    <small>{p.description}</small>
                  </th>
                  {roles.map((r) => {
                    const granted = r.permissions.includes(p.id)
                    const label = granted ? (r.active ? 'Granted' : 'Inactive role') : 'Not granted'
                    return (
                      <td key={r.id} aria-label={label} title={r.name + ' · ' + label}>
                        {granted ? (
                          <Check size={17} className={r.active ? 'admin-yes' : 'muted'} />
                        ) : (
                          <Minus size={14} className="muted" />
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
const columns = {
  Users: ['User', 'Roles', 'Home office', 'Entra ID'],
  Roles: ['Role', 'Permissions', 'Linked users'],
  Offices: ['Office', 'Contact', 'Invoice mailing address', 'Linked users', 'Bonds'],
}

export function Administration({
  ctx,
  preview,
  viewChanges,
}: {
  ctx: Context
  preview: (id: string) => void
  viewChanges: () => void
}) {
  const { users, roles, offices } = ctx.data.admin!
  const full = can(ctx.data, 'system.manage')
  const tabs = (Object.keys(sections) as Section[]).filter(
    (tab) =>
      full ||
      (tab === 'Offices'
        ? can(ctx.data, 'admin.offices')
        : tab === 'Code tables' &&
          ctx.data.access?.permissions.some((p) => p.startsWith('admin.') && p !== 'admin.offices')),
  )
  const [picked, select] = useState<Section>(tabs[0])
  const section = tabs.includes(picked) ? picked : tabs[0]
  const [edit, show] = useState<RecordItem>()
  const [query, search] = useState('')
  const [status, filter] = useState('')
  const [role, chooseRole] = useState('')
  const [office, chooseOffice] = useState('')
  const [group, chooseGroup] = useState('')
  const [page, move] = useState(0)
  const counts = {
    'Code tables': ctx.data.admin!.codes.length,
    Users: users.length,
    Roles: roles.length,
    Offices: offices.length,
    Permissions: permissions.length,
  }
  const bondCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const b of ctx.data.bonds) map.set(b.office, (map.get(b.office) ?? 0) + 1)
    return map
  }, [ctx.data.bonds])
  const blank = section === 'Users' ? blankUser : section === 'Offices' ? blankOffice : blankRole
  const needle = query.trim().toLowerCase()
  const matches = (...text: string[]) => text.join(' ').toLowerCase().includes(needle)
  const userRoles = (u: AdminUser) => roles.filter((r) => u.roleIds.includes(r.id))
  const userOffices = (u: AdminUser) => offices.filter((o) => assignedTo(u, o.id))
  const data: RecordItem[] =
    section === 'Users'
      ? users.filter(
          (u) =>
            (!role || u.roleIds.includes(role)) &&
            (!office || assignedTo(u, office)) &&
            matches(
              u.name,
              u.employeeCode || '',
              u.profile?.licenseNumber || '',
              u.profile?.isUnderwriter ? 'Underwriter' : '',
              u.email,
              ...userRoles(u).map((r) => r.name),
              ...userOffices(u).map((o) => o.name),
            ),
        )
      : section === 'Offices'
        ? offices.filter((o) =>
            matches(
              o.name,
              o.code,
              o.settings?.companyName || '',
              o.settings?.mailTo || '',
              o.address,
              o.city,
              o.state,
              o.zip,
              o.phone,
              o.email,
            ),
          )
        : roles.filter((r) =>
            matches(
              r.name,
              r.description,
              ...permissions.filter((p) => r.permissions.includes(p.id)).map((p) => p.label),
            ),
          )
  const rows = data.filter((r) => !status || (status === 'active') === r.active)
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / 20) - 1))
  useLogFilter(
    ctx.log,
    'Filtered administration',
    [needle && 'Search', status, role, office, group].filter(Boolean).join(' · '),
  )
  function reset() {
    search('')
    filter('')
    chooseRole('')
    chooseOffice('')
    chooseGroup('')
    move(0)
  }
  function navigate(section: Section) {
    reset()
    select(section)
    void ctx.log('Viewed administration', section)
  }
  function open(record: RecordItem) {
    show(record)
    void ctx.log('Opened ' + kind(record), record.name || 'New')
  }
  function linkedUsers(item: AdminOffice | AdminRole) {
    const isRole = 'permissions' in item
    const count = users.filter((u) => (isRole ? u.roleIds.includes(item.id) : assignedTo(u, item.id))).length
    return (
      <button
        className="text-link"
        aria-label={'View ' + count + (count === 1 ? ' user' : ' users') + ' linked to ' + item.name}
        onClick={() => {
          navigate('Users')
          if (isRole) chooseRole(item.id)
          else chooseOffice(item.id)
        }}
      >
        {count} {count === 1 ? 'user' : 'users'}
      </button>
    )
  }
  function cells(r: RecordItem, index: number): ReactNode[] {
    const title = (
      <button className="admin-name" onClick={() => open(r)}>
        {r.name}
      </button>
    )
    if ('roleIds' in r) {
      const home = offices.find((o) => o.id === r.homeOfficeId)
      const other = userOffices(r).filter((o) => o.id !== r.homeOfficeId)
      const n = grants(r, roles).rights.length
      return [
        <div className="admin-person">
          <span className={'initials tone-' + (index % 4)} aria-hidden="true">
            {initials(r.name)}
          </span>
          <div>
            {title}
            <small>
              {r.employeeCode} · {r.email}
            </small>
            {r.profile?.isUnderwriter && <small>Underwriter</small>}
          </div>
        </div>,
        <>
          {userRoles(r).map(nameWithStatus).join(', ') || 'None'}
          <small>
            {!r.active
              ? 'No access'
              : n
                ? n + ' effective ' + (n === 1 ? 'permission' : 'permissions')
                : 'Read only'}
          </small>
        </>,
        <>
          {home ? nameWithStatus(home) : 'Unassigned'}
          <small title={other.map(nameWithStatus).join(', ')}>
            {r.allOffices
              ? 'All offices'
              : other.length
                ? '+' + other.length + ' additional'
                : home
                  ? 'Home only'
                  : '—'}
          </small>
        </>,
        r.tenantId ? (
          <span className="admin-linked">
            <Link2 size={14} /> Mapped
          </span>
        ) : (
          <span className="muted">Unmapped</span>
        ),
      ]
    }
    if ('permissions' in r)
      return [
        <>
          {title}
          <small>{r.description}</small>
        </>,
        <div className="admin-meter">
          {r.permissions.length} of {permissions.length}
          <progress value={r.permissions.length} max={permissions.length} aria-label={r.name + ' grants'} />
        </div>,
        linkedUsers(r),
      ]
    return [
      <>
        {title} <span className="badge">{r.code}</span>
        <small>{r.settings?.companyName}</small>
        <small>
          {[r.address, r.city, [r.state, r.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')}
        </small>
      </>,
      <>
        {r.phone || '—'}
        <small>{r.email}</small>
      </>,
      [r.settings?.mailTo, r.settings?.mailCity, r.settings?.mailState, r.settings?.mailZip]
        .filter(Boolean)
        .join(', ') || '—',
      full ? linkedUsers(r) : 'Restricted',
      (bondCounts.get(r.name) || 0).toLocaleString(),
    ]
  }
  return (
    <>
      <div className="admin">
        <div className="page-head">
          <div>
            <h1>System administration</h1>
            <p className="muted">Manage demo access across all offices. Use fictional data only.</p>
          </div>
          <div className="actions">
            {full && (
              <button className="btn" onClick={viewChanges}>
                <History />
                Access history
              </button>
            )}
            {section !== 'Code tables' && (
              <button className="btn primary" onClick={() => open(blank)}>
                <Plus /> New {kind(blank)}
              </button>
            )}
          </div>
        </div>
        <section className="panel directory">
          <nav aria-label="Administration" className="admin-nav">
            {tabs.map((tab) => {
              const Icon = sections[tab]
              return (
                <button
                  key={tab}
                  aria-current={section === tab ? 'page' : undefined}
                  onClick={() => navigate(tab)}
                >
                  <Icon size={16} />
                  {tab}
                  <span aria-hidden="true">{counts[tab]}</span>
                </button>
              )
            })}
          </nav>
          {section === 'Code tables' ? (
            <CodeBooks ctx={ctx} />
          ) : (
            <>
              <div className="list-tools">
                <label className="search-box">
                  <Search />
                  <input
                    type="search"
                    placeholder={'Search ' + section.toLowerCase()}
                    aria-label={'Search ' + section.toLowerCase()}
                    value={query}
                    onChange={(e) => {
                      search(e.target.value)
                      move(0)
                    }}
                  />
                </label>
                {section === 'Users' && (
                  <>
                    <select
                      aria-label="Filter by role"
                      value={role}
                      onChange={(e) => {
                        chooseRole(e.target.value)
                        move(0)
                      }}
                    >
                      <option value="">All roles</option>
                      {roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {nameWithStatus(r)}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter by office"
                      value={office}
                      onChange={(e) => {
                        chooseOffice(e.target.value)
                        move(0)
                      }}
                    >
                      <option value="">All offices</option>
                      {offices.map((o) => (
                        <option key={o.id} value={o.id}>
                          {nameWithStatus(o)}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                {section === 'Permissions' ? (
                  <select
                    aria-label="Permission group"
                    value={group}
                    onChange={(e) => chooseGroup(e.target.value)}
                  >
                    <option value="">All groups</option>
                    {groups.map((g) => (
                      <option key={g}>{g}</option>
                    ))}
                  </select>
                ) : (
                  <select
                    aria-label="Filter by status"
                    value={status}
                    onChange={(e) => {
                      filter(e.target.value)
                      move(0)
                    }}
                  >
                    <option value="">All statuses</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                )}
                {(query || role || office || group || status) && (
                  <button className="text-link" onClick={reset}>
                    Clear filters
                  </button>
                )}
              </div>
              {section === 'Users' && !ctx.data.access && (
                <p className="admin-hint">
                  <strong>Preview access</strong> opens the workspace with that user’s permissions and
                  offices. Changes you make there are saved to the demo.
                </p>
              )}
              {section === 'Permissions' ? (
                <PermissionMatrix roles={roles} edit={open} query={needle} group={group} />
              ) : (
                <>
                  <div className="table-scroll">
                    <table aria-label={section} className="admin-list">
                      <thead>
                        <tr>
                          {[...columns[section], 'Status', 'Actions'].map((label) => (
                            <th key={label} scope="col">
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.slice(current * 20, current * 20 + 20).map((r, i) => (
                          <tr key={r.id}>
                            {cells(r, i).map((content, j) => (
                              <td key={j} data-field={columns[section][j]}>
                                {content}
                              </td>
                            ))}
                            <td>
                              <span className={'badge ' + (r.active ? 'status-open' : '')}>
                                {r.active ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            <td>
                              <div className="admin-actions">
                                {'roleIds' in r && r.active && !ctx.data.access && (
                                  <button
                                    className="btn small"
                                    title={'Preview access for ' + r.name}
                                    onClick={() => preview(r.id)}
                                  >
                                    <Eye /> Preview access
                                  </button>
                                )}
                                {'permissions' in r && (
                                  <button
                                    className="btn small"
                                    title={'Clone ' + r.name}
                                    onClick={() =>
                                      open({
                                        ...r,
                                        id: '',
                                        active: true,
                                        name: 'Copy of ' + r.name.slice(0, 112),
                                      })
                                    }
                                  >
                                    <Copy /> Clone
                                  </button>
                                )}
                                <button
                                  className="icon-btn"
                                  title={'Edit ' + r.name}
                                  aria-label={'Edit ' + r.name}
                                  onClick={() => open(r)}
                                >
                                  <Pencil />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!rows.length && <p className="empty">No matching {section.toLowerCase()}.</p>}
                  </div>
                  {rows.length > 20 && (
                    <Pager
                      count={rows.length}
                      page={current}
                      move={(index) => {
                        move(index)
                        void ctx.log('Viewed ' + section.toLowerCase() + ' page', String(index + 1))
                      }}
                    />
                  )}
                </>
              )}
            </>
          )}
        </section>
        {full &&
          note(
            'Demo profiles are separate from the workspace owner and sign-in. Entra ID mappings are for reference only. They never create Microsoft accounts or send invitations.',
          )}
      </div>
      {edit && (
        <Editor
          ctx={ctx}
          original={edit}
          bonds={bondCounts.get(edit.name) ?? 0}
          close={(saved) => {
            show(undefined)
            if (saved && !edit.id) {
              reset()
              if (section === 'Permissions') select('Roles')
              move(Math.floor((section === 'Permissions' ? roles.length : counts[section]) / 20))
            }
          }}
        />
      )}
    </>
  )
}
