// Synthetic portfolio. No copies of customer files or contact information.
export function seed(now = new Date()) {
  const data = {
    renewals: [],
    bonds: [],
    parties: [],
    references: [],
    invoices: [],
    entries: [],
    notes: [],
    documents: [],
    history: [],
  }
  let state = 31528
  const rand = (max) => {
    state = (state * 16807) % 2147483647
    return Math.floor((state / 2147483647) * max)
  }
  const pick = (list) => list[rand(list.length)]
  const day = (offset = 0) => new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10)
  const at = (mins) => new Date(now.getTime() - mins * 60000).toISOString()
  const offices = [
    'Los Angeles',
    'San Diego',
    'Inland Empire',
    'Orange County',
    'Concord',
    'Sacramento',
    'San Jose',
    'Fort Worth',
    'Arizona',
  ]
  const categories = {
    Probate: ['Administrator', 'Executor', 'Guardian', 'Conservator', 'Trustee'],
    Civil: ['Appeal', 'Attachment', 'Injunction', 'Release of lien'],
    Commercial: ['Fidelity', 'ERISA', 'Public official'],
    Contract: ['Performance', 'Payment', 'Bid'],
    'L&P': ['Contractor license', 'Permit', 'Notary public'],
    'Lost Note': ['Lost instrument', 'Lost cashier’s check'],
  }
  const sureties = [
    'Cobalt Surety Co.',
    'Cascade Indemnity',
    'Atlas Guarantee',
    'Bayside Mutual',
    'Granite Assurance',
  ]
  const courts = offices.map((o) => o + ' Superior Court')
  function reference(kind, name, category = '') {
    const id = data.references.length + 1
    data.references.push({
      id: 'ref-' + id,
      kind,
      name,
      category,
      code: kind[0] + String(id).padStart(3, '0'),
      term: 1,
      lead: 30,
    })
  }
  Object.entries(categories).forEach(([c, list]) => list.forEach((t) => reference('Bond type', t, c)))
  sureties.forEach((n) => reference('Surety', n))
  courts.forEach((n) => reference('Court', n))
  const first =
    'Ava Noah Jordan Morgan Lucas Sophia Zoe Daniel Olivia Emerson Parker Logan Harper Charlotte Maya Theo Hannah Owen Stella Mateo Kai Iris Blake Cora Ryan Amara Mia Nico Jules Mila Ellis Carter Riley Eden Felix Ethan Nolan Drew Hazel Priya'.split(
      ' ',
    )
  const last =
    'Morgan Chen Patel Williams Foster Martinez Liu Brooks Scott Diaz Thompson Reed Walker Davis Moore Cohen King Lee Walsh Bryant Grant Ford Lewis Andersen Torres Flores Parker Hudson Hall Murphy Griffin Stone Wallace James Walker Cooper Park Chen Cruz Nguyen Kelly'.split(
      ' ',
    )
  const firms = [
    'Bennett & Cole',
    'Reyes Law Group',
    'Pacific Legal',
    'Hill & Lane LLP',
    'Sterling Law',
    'Westbrook Legal',
  ]
  const companies = [
    'Meridian Builders',
    'Oakline Construction',
    'Harbor Electric',
    'Sierra Civil Works',
    'Lakeshore Design',
    'Horizon Mechanical',
    'Bluebird Plumbing',
    'Redwood Contractors',
    'Apex Infrastructure',
    'Parkside Holdings',
    'Sutter Engineering',
    'Westwind Partners',
  ]
  const staff = ['Alex Kim', 'Sam Rivera', 'Nora Patel', 'Leo Davis', 'Zoe Brooks', 'Avery Ellis']
  function party(name, role, company = '') {
    const n = data.parties.length
    const phone =
      '(' +
      [213, 619, 310, 415, 714, 916, 650, 817, 602, 909, 323, 707, 818, 510, 408, 661][Math.floor(n / 100)] +
      ') 555-01' +
      String(n % 100).padStart(2, '0')
    data.parties.push({
      id: 'p-' + n,
      name,
      role,
      company,
      phone,
      email: 'contact' + n + '@example.com',
      address: 101 + n + ' Example Ave, ' + pick(offices),
    })
    return 'p-' + n
  }
  const person = () => pick(first) + ' ' + pick(last)
  const lawyers = Array.from({ length: 22 }, () => party(person(), 'Attorney', pick(firms)))
  firms.forEach((f) => party(f, 'Law firm'))
  const paralegals = Array.from({ length: 10 }, () => party(person(), 'Paralegal', pick(firms)))
  const agents = Array.from({ length: 9 }, () => party(person(), 'Subagent'))
  const obligees = Array.from({ length: 48 }, () => party('Estate of ' + person(), 'Obligee'))
  const publicEntities = Array.from({ length: 15 }, () =>
    party(
      pick(offices) + ' ' + pick(['County', 'Water District', 'Public Works', 'Transit Authority']),
      'Obligee',
    ),
  )
  const total = 592
  for (let i = 0; i < total; i++) {
    const id = 'b-' + i
    const category = pick([
      'Probate',
      'Probate',
      'Probate',
      'Probate',
      'Civil',
      'Civil',
      'Commercial',
      'Commercial',
      'Contract',
      'L&P',
      'Lost Note',
    ])
    const type = pick(categories[category])
    const office = pick(offices)
    const business = ['Commercial', 'Contract', 'L&P'].includes(category)
    const principal = party(
      business
        ? companies[i % companies.length] + ' ' + String.fromCharCode(65 + rand(26)) + ' LLC'
        : person(),
      'Principal',
    )
    const status =
      i >= total - 6
        ? ['Open', 'Open', 'Unissued', 'Open', 'Open', 'Open'][i - total + 6]
        : rand(100) < 78
          ? 'Open'
          : pick(['Closed', 'Closed', 'Unissued', 'Collection', 'In Claim', 'Informally Closed', 'No Bill'])
    const days =
      i >= total - 6
        ? 0
        : i < 310
          ? 365 + rand(365)
          : Math.floor(rand(365) * (0.62 + 0.38 * Math.sin(i * 0.08) ** 2))
    const amount = (5 + rand(51)) * 5000
    const premium = Math.round(amount * (0.005 + rand(7) * 0.001))
    const ann = i < 8 ? i + 1 : 365 - days + (days >= 365 ? 365 : 0)
    const effective = day(ann - (days >= 365 ? 730 : 365))
    const flags = rand(3) === 0 ? ['Qualified'] : ['Qualified', 'Collateral']
    if (status === 'No Bill') flags.push('No invoice')
    if (status === 'In Claim') flags.push('In claim')
    const b = {
      id,
      number: 'BS-' + (104280 + i),
      caseNumber: day(-days).slice(2, 4) + '-' + category.slice(0, 2).toUpperCase() + '-' + (40138 + i),
      status,
      category,
      type,
      office,
      surety: pick(sureties),
      court: courts[offices.indexOf(office)],
      agent: pick(staff),
      underwriter: pick(staff),
      amount,
      premium,
      issued: status === 'Unissued' ? '' : day(-days),
      effective,
      anniversary: day(ann),
      closed: status.includes('Closed') ? day(-Math.floor(days / 3)) : '',
      exonerated: status === 'Closed' ? day(-Math.floor(days / 3)) : '',
      specialNotice: i % 15 === 0 ? day(rand(15)) : '',
      principal,
      obligee: pick(business ? publicEntities : obligees),
      attorney: pick(lawyers),
      paralegal: pick(paralegals),
      subagent: i % 4 === 0 ? pick(agents) : '',
      flags,
      mailTo: 'Principal',
      description: type + ' bond premium',
      dayFile: 'DF-' + (3000 + i),
      suretyPercent: 70,
      updatedAt: at(i >= total - 6 ? (total - i) * 7 : rand(120000) + 120),
    }
    data.bonds.push(b)
    if (i % 3 === 0 || i >= total - 6)
      data.notes.push({
        id: 'n-' + i,
        bondId: id,
        text: pick([
          'Confirmed the mailing address with the principal.',
          'Requested a certified copy of the court order.',
          'Reviewed the file with the assigned underwriter.',
          'Attorney requested a copy of the renewal notice.',
        ]),
        author: pick(staff),
        at: b.updatedAt,
        pinned: i % 4 === 0,
        tag: '',
      })
    if (status === 'Unissued' || status === 'No Bill') continue
    for (const renewal of days >= 365 && status === 'Open' ? [false, true] : [false]) {
      const age = days - (renewal ? 365 : 0)
      if (renewal)
        data.renewals.push({ id: 'r-' + i, bondId: id, date: day(-age), premium, anniversary: b.anniversary })
      const inv = {
        id: 'i-' + data.invoices.length,
        bondId: id,
        number: 'INV-' + (5300 + data.invoices.length),
        amount: premium,
        due: day(30 - age),
        issued: day(-age),
        description: renewal ? 'Renewal premium' : b.description,
        status: i === total - 1 ? 'Draft' : 'Posted',
        batch: pick(['Daily', 'Monthly', 'Bi-monthly', 'Email']),
      }
      data.invoices.push(inv)
      if (
        inv.status === 'Posted' &&
        (status.includes('Closed') || age > 365 || (age > 4 && rand(100) < 79))
      ) {
        const date = day(-Math.max(0, age - 4 - rand(25)))
        data.entries.push({
          id: 'e-' + data.entries.length,
          invoiceId: inv.id,
          kind: 'Receipt',
          amount: premium,
          date,
          reference: 'CHK-' + (8820 + data.entries.length),
          paidBy: data.parties.at(-1).name,
          depositDate: date,
        })
      }
    }
  }
  for (let k = 1; k <= 18; k++) {
    const b = data.bonds.at(-k)
    const action =
      k === 1
        ? 'Issued bond'
        : k === 2
          ? 'Added note'
          : k === 3
            ? 'Created bond'
            : pick(['Updated bond', 'Added note', 'Viewed bond', 'Posted invoice'])
    data.history.push({
      id: k,
      at: at(k * k * 3 + 3),
      action,
      target: b.number,
      bondId: b.id,
      actor: staff[(k - 1) % staff.length],
      changes: action === 'Issued bond' ? { status: ['Unissued', 'Open'] } : {},
    })
  }
  return data
}
