import { useEffect, useMemo, useState } from 'react'
import {
  getSession,//test
  setSession,
  loadStudents,
  saveStudents,
  loadBills,
  saveBills,
  loadOpeningCash,
  saveOpeningCash,
  saveBusinessName,
  loadInvoices,
  generateMonthlyInvoices,
  addManualInvoice,
  recordInvoicePayment,
  appendReminderLog,
  getBranches,
  addStudentsBulk,
  deleteStudent,
  loadBusinessName,
} from './data/dataStore.js'
import { verifyLogin, toSessionUser, needsOnboarding } from './auth.js'
import {
  formatINR,
  sumExpectedFees,
  sumUpcomingBills,
  projectCash,
  toPeriod,
  toISODate,
  invoiceBalance,
  deriveInvoiceStatus,
  rankChaseList,
  totalOwed,
  overdueTotal,
  collectedThisMonth,
  ageingBuckets,
  chaseToday,
  reminderDrafts,
  waShareLink,
  normaliseBill,
  makeBill,
  CASHFLOW_HORIZONS,
  cashFlowForecast,
  cashScenarioImpact,
} from './logic/finance.js'
import LoginScreen from './components/LoginScreen.jsx'
import StudentList from './components/StudentList.jsx'
import StudentForm from './components/StudentForm.jsx'
import Dashboard from './components/Dashboard.jsx'
import Sidebar from './components/Sidebar.jsx'
import TopBar from './components/TopBar.jsx'
import ImportData from './components/ImportData.jsx'
import PaymentsView from './components/PaymentsView.jsx'
import SettingsView from './components/SettingsView.jsx'
import CashFlowChart from './components/CashFlowChart.jsx'

const ALL_BRANCHES = 'All branches'

const INVOICE_FILTERS = [
  ['all', 'All'],
  ['overdue', 'Overdue'],
  ['partial', 'Partial'],
  ['paid', 'Paid'],
]

const STATUS_LABELS = {
  draft: 'Draft',
  sent: 'Sent',
  partial: 'Partial',
  paid: 'Paid',
  overdue: 'Overdue',
}

const LIVE_BUCKETS = ['0-30', '31-60', '61-90', '90+']


const REMINDER_TEMPLATES = [
  ['polite', 'Polite'],
  ['firm', 'Firm'],
  ['final', 'Final'],
]

const REMINDER_DRAWER_STYLE = {
  position: 'fixed',
  top: 0,
  right: 0,
  bottom: 0,
  width: 360,
  maxWidth: '100%',
  overflowY: 'auto',
  zIndex: 10,
  borderRadius: 0,
}

const EMPTY_MANUAL = { studentId: '', description: '', amount: '', dueDate: '' }

const EMPTY_BILL = { id: null, name: '', amount: '', branch: '', recurrence: 'none', dueDate: '' }

const RECURRENCE_LABELS = { none: 'One-off', monthly: 'Monthly' }

const WHATIF_DEFAULT_DELAY = 15


// Delay input must be a whole number of days, 0 to 30.
function parseDelayInput(text) {
  const trimmed = String(text ?? '').trim()
  if (!/^\d+$/.test(trimmed) || Number(trimmed) > 30) {
    return { error: 'Delay must be a whole number of days, from 0 to 30.' }
  }
  return { value: Number(trimmed) }
}

function makeId() {
  return 's_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
}


export default function App() {
  const [ready, setReady] = useState(false)
  const [user, setUser] = useState(null)
  const [students, setStudents] = useState([])
  const [bills, setBills] = useState([])
  const [openingCash, setOpeningCash] = useState(0)
  const [selectedBranch, setSelectedBranch] = useState(ALL_BRANCHES)
  const [formState, setFormState] = useState(null) // null, or { student: object | null }
  const [loginError, setLoginError] = useState('')
  const [busy, setBusy] = useState(false)
  const [invoices, setInvoices] = useState([])
  const [invoiceBranch, setInvoiceBranch] = useState(ALL_BRANCHES)
  const [invoiceFilter, setInvoiceFilter] = useState('all')
  const [paymentFor, setPaymentFor] = useState(null) // null, or { id, amount, method }
  const [manualOpen, setManualOpen] = useState(false)
  const [manual, setManual] = useState(EMPTY_MANUAL)
  const [invoiceError, setInvoiceError] = useState('')
  const [reminderFor, setReminderFor] = useState(null) // null, or { id, template, phone, note }
  const [billBranch, setBillBranch] = useState(ALL_BRANCHES)
  const [billForm, setBillForm] = useState(EMPTY_BILL)
  const [billError, setBillError] = useState('')
  const [cashHorizon, setCashHorizon] = useState(30) // staged; applied by Estimate
  const [cashCommitted, setCashCommitted] = useState({ horizon: 30, delay: WHATIF_DEFAULT_DELAY, invoiceId: '' })
  const [activeView, setActiveView] = useState('dashboard')
  const [navOpen, setNavOpen] = useState(false)
  const [delayInput, setDelayInput] = useState(String(WHATIF_DEFAULT_DELAY)) // staged; applied by Estimate
  const [cashInvoice, setCashInvoice] = useState('') // staged payer/invoice id; applied by Estimate
  const [onboardName, setOnboardName] = useState('')
  const [onboardCash, setOnboardCash] = useState('')
  const [, setOnboardTick] = useState(0)
  const [branches, setBranches] = useState([])
  const [needsOnboardingState, setNeedsOnboardingState] = useState(null) // null = unknown, true/false once resolved
  const [importNotice, setImportNotice] = useState('')
  const [businessName, setBusinessName] = useState('')
  const [studentError, setStudentError] = useState('')

  // Resolve onboarding status asynchronously whenever the signed-in user changes.
  useEffect(() => {
    setNeedsOnboardingState(null)
    if (!user?.id) return
    let active = true
    needsOnboarding(user.id).then((pending) => {
      if (active) setNeedsOnboardingState(Boolean(pending))
    })
    return () => {
      active = false
    }
  }, [user?.id])

  useEffect(() => {
    if (!user?.id) return
    let active = true
    getBranches(user.id).then((list) => {
      if (active) setBranches(list)
    })
    return () => {
      active = false
    }
  }, [user?.id])

  // Live receivables, chase list and delay validation. Recomputed when records, branch or delay input change.
  const live = useMemo(() => {
    const now = new Date()
    const scopedInvoices =
      selectedBranch === ALL_BRANCHES ? invoices : invoices.filter((inv) => inv.branch === selectedBranch)
    const delayCheck = parseDelayInput(delayInput)
    return {
      receivables: {
        owed: totalOwed(scopedInvoices),
        overdue: overdueTotal(scopedInvoices, now),
        collected: collectedThisMonth(scopedInvoices, now),
        buckets: ageingBuckets(scopedInvoices, now),
        invoiceCount: scopedInvoices.length,
        billCount: bills.length,
      },
      chase: chaseToday(scopedInvoices, now),
      delayError: delayCheck.error || '',
    }
  }, [invoices, bills, selectedBranch, delayInput])


  async function loadUserData(u) {
    const [s, b, c, inv, name] = await Promise.all([
      loadStudents(u.id),
      loadBills(u.id),
      loadOpeningCash(u.id),
      loadInvoices(u.id),
      loadBusinessName(u.id),
    ])
    setStudents(s)
    setBills(b)
    setOpeningCash(c)
    setInvoices(inv)
    setBusinessName(name || '')
  }

  // Called by Settings after any change to stored data, so every view shows the new state.
  async function refreshUserData() {
    if (!user) return
    await loadUserData(user)
    setBranches(await getBranches(user.id))
  }

  async function startSession(u) {
    await loadUserData(u)
    await setSession(u)
    setUser(u)
    setSelectedBranch(ALL_BRANCHES)
    setFormState(null)
    setActiveView('dashboard')
  }

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const session = await getSession()
      if (session) {
        await loadUserData(session)
        if (!cancelled) setUser(session)
      }
      if (!cancelled) setReady(true)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleLogin(email, password) {
    setBusy(true)
    setLoginError('')
    try {
      const account = await verifyLogin(email, password)
      if (!account) {
        setLoginError('Email or password is not right.')
        return
      }
      await startSession(toSessionUser(account))
    } catch {
      setLoginError('Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }


  async function handleLogout() {
    await setSession(null)
    setUser(null)
    setStudents([])
    setBills([])
    setOpeningCash(0)
    setBusinessName('')
    setInvoices([])
    setPaymentFor(null)
    setInvoiceError('')
    setFormState(null)
  }

  async function handleSave(values) {
    const editing = formState.student
    const next = editing
      ? students.map((s) => (s.id === editing.id ? { ...s, ...values } : s))
      : [...students, { ...values, id: makeId() }]
    setStudents(next)
    setFormState(null)
    await saveStudents(user.id, next)
  }

  async function handleDeleteStudent(student) {
    if (!window.confirm(`Delete ${student.name || 'this student'}? This cannot be undone.`)) return
    const result = await deleteStudent(user.id, student.id)
    if (!result.ok) {
      setStudentError(result.error)
      return
    }
    setStudentError('')
    setStudents(result.students)
  }

  // Saves imported students in one write, optionally generates this month's invoices for them, then returns to Students.
  async function handleBulkImport(records, { skipped, generateInvoices }) {
    const before = students.length
    const next = await addStudentsBulk(user.id, records)
    setStudents(next)
    if (generateInvoices) {
      const added = next.slice(before)
      const nextInvoices = await generateMonthlyInvoices(user.id, added, toPeriod())
      setInvoices(nextInvoices)
    }
    setImportNotice(`Imported ${records.length}, skipped ${skipped}.`)
    setFormState(null)
    setActiveView('students')
  }

  function openImport() {
    setImportNotice('')
    setActiveView('import')
  }

  async function handleGenerate() {
    const next = await generateMonthlyInvoices(user.id, students, toPeriod())
    setInvoices(next)
  }

  function toggleManual() {
    setManualOpen((open) => !open)
    setManual({ ...EMPTY_MANUAL, dueDate: toISODate() })
    setInvoiceError('')
  }

  async function handleManualAdd(e) {
    e.preventDefault()
    const student = students.find((s) => s.id === manual.studentId)
    const amount = Number(manual.amount)
    if (!student || !(amount > 0) || !manual.dueDate) {
      setInvoiceError('Choose a student, enter an amount above zero and a due date.')
      return
    }
    setInvoiceError('')
    const next = await addManualInvoice(user.id, {
      student_id: student.id,
      student_name: student.name || '',
      branch: student.branch || '',
      description: manual.description.trim() || 'One-off invoice',
      total: amount,
      due_date: manual.dueDate,
    })
    setInvoices(next)
    setManual(EMPTY_MANUAL)
    setManualOpen(false)
  }

  async function handleRecordPayment(invoice) {
    const amount = Number(paymentFor.amount)
    if (!(amount > 0)) {
      setInvoiceError('Enter a payment amount above zero.')
      return
    }
    setInvoiceError('')
    const next = await recordInvoicePayment(user.id, invoice.id, amount, paymentFor.method)
    setInvoices(next)
    setPaymentFor(null)
  }
  
  async function handlePaymentRecord(invoiceId, amount, method, date) {
    try {
      const next = await recordInvoicePayment(user.id, invoiceId, amount, method, date)
      setInvoices(next)
      return { ok: true }
    } catch {
      return { ok: false, error: 'Could not save the payment. Please try again.' }
    }
  }
  function startEditBill(bill) {
    const n = normaliseBill(bill)
    setBillForm({
      id: n.id,
      name: n.name,
      amount: String(n.amount),
      branch: n.branch,
      recurrence: n.recurrence,
      dueDate: n.dueDate,
    })
    setBillError('')
  }

  function cancelBillForm() {
    setBillForm(EMPTY_BILL)
    setBillError('')
  }

  async function handleBillSave(e) {
    e.preventDefault()
    const result = makeBill(billForm, billForm.id)
    if (result.error) {
      setBillError(result.error)
      return
    }
    const next = billForm.id
      ? bills.map((b) => (b.id === billForm.id ? result.bill : b))
      : [...bills, result.bill]
    setBillError('')
    setBills(next)
    setBillForm(EMPTY_BILL)
    await saveBills(user.id, next)
  }

  async function handleBillDelete(id) {
    const next = bills.filter((b) => b.id !== id)
    if (billForm.id === id) cancelBillForm()
    setBills(next)
    await saveBills(user.id, next)
  }


  async function handleOnboardSave() {
    const name = onboardName.trim()
    const cash = Number(onboardCash) || 0
    await saveBusinessName(user.id, name)
    await saveOpeningCash(user.id, cash)
    setOpeningCash(cash)
    setBusinessName(name)
    setOnboardTick((t) => t + 1)
    setNeedsOnboardingState(false)
    setActiveView('dashboard')
  }

  function openManualInvoice() {
    setManual({ ...EMPTY_MANUAL, dueDate: toISODate() })
    setInvoiceError('')
    setManualOpen(true)
    setActiveView('invoices')
  }

  function openPartialInvoices() {
    setInvoiceFilter('partial')
    setActiveView('invoices')
  }

  // Commits the staged horizon and delay; the Cash flow figures and chart only use committed values.
  function estimateCashFlow() {
    const check = parseDelayInput(delayInput)
    if (check.error) return
    setCashCommitted({ horizon: cashHorizon, delay: check.value, invoiceId: cashInvoice })
  }


  if (!ready) {
    return <p className="muted">Loading…</p>
  }

  if (!user) {
    return (
      <LoginScreen
        onLogin={handleLogin}
        error={loginError}
        busy={busy}
      />
    )
  }

  const visibleStudents =
    selectedBranch === ALL_BRANCHES
      ? students
      : students.filter((s) => s.branch === selectedBranch)

  const expectedFees = sumExpectedFees(students)
  const upcomingBills = sumUpcomingBills(bills)
  const collected = students.reduce((total, s) => total + (Number(s.paidThisMonth) || 0), 0)
  const projected = projectCash(openingCash, collected, bills)

  const today = new Date()
  const invoiceRows = invoices
    .filter((inv) => invoiceBranch === ALL_BRANCHES || inv.branch === invoiceBranch)
    .map((inv) => ({ inv, status: deriveInvoiceStatus(inv, today) }))
    .filter(({ status }) => invoiceFilter === 'all' || status === invoiceFilter)

  const reminderRow = reminderFor
    ? rankChaseList(invoices, today, ALL_BRANCHES).find((r) => r.id === reminderFor.id)
    : null
  const reminderTexts = reminderRow
    ? reminderDrafts({
        studentName: reminderRow.student_name,
        amount: reminderRow.balance,
        dueDate: reminderRow.due_date,
        daysOverdue: reminderRow.daysOverdue,
        tutorName: user.name,
      })
    : null
  const draftText = reminderTexts ? reminderTexts[reminderFor.template] : ''

  function openReminder(row) {
    const student = students.find((s) => s.id === row.student_id)
    setReminderFor({ id: row.id, template: 'polite', phone: student?.phone || '', note: '' })
    setActiveView('reminders')
  }

  async function logReminder(channel) {
    await appendReminderLog(user.id, {
      invoice_id: reminderFor.id,
      student_name: reminderRow.student_name,
      template: reminderFor.template,
      channel,
      sent_at: new Date().toISOString(),
    })
  }

  async function handleCopyReminder() {
    let note = 'Copied.'
    try {
      await navigator.clipboard.writeText(draftText)
      await logReminder('copy')
    } catch {
      note = 'Could not copy. Select the text and copy it by hand.'
    }
    setReminderFor((r) => (r ? { ...r, note } : r))
  }

  const billRows = bills.map(normaliseBill)
  const visibleBills = billRows.filter((b) => billBranch === ALL_BRANCHES || b.branch === billBranch)
  // Unpaid invoices for the selected branch (drafts excluded, as in the forecast).
  const unpaidBranch = invoices.filter(
    (inv) => (selectedBranch === ALL_BRANCHES || inv.branch === selectedBranch) && inv.draft !== true && invoiceBalance(inv) > 0,
  )
  const pickedCommitted = unpaidBranch.find((inv) => String(inv.id) === cashCommitted.invoiceId) || unpaidBranch[0] || null
  const pickedStaged = unpaidBranch.find((inv) => String(inv.id) === cashInvoice) || unpaidBranch[0] || null
  const branchBillCount = billRows.filter((b) => selectedBranch === ALL_BRANCHES || b.branch === selectedBranch).length
  const cashFlow = cashFlowForecast({
    students,
    invoices,
    bills,
    openingCash,
    today,
    horizon: cashCommitted.horizon,
    branch: selectedBranch,
    delayDays: cashCommitted.delay,
    invoiceId: pickedCommitted ? pickedCommitted.id : null,
  })


  const chaseSection = (
        <section className="card" aria-label="Chase today">
          <h2>Chase today</h2>
          {live.chase.length === 0 ? (
            <p className="muted">No invoices due or overdue today.</p>
          ) : (
            <ul className="invoice-list">
              {live.chase.map((row) => (
                <li key={row.id} className="invoice-row">
                  <div>
                    <strong>{row.student_name}</strong> · {row.description}
                    <div className="muted">
                      Due {row.due_date} · {row.daysOverdue > 0 ? `${row.daysOverdue} days overdue` : 'Due today'}
                    </div>
                  </div>
                  <div>{formatINR(row.balance)} balance</div>
                  {row.daysOverdue > 0 && (
                    <button type="button" className="btn btn-secondary" onClick={() => openReminder(row)}>
                      Remind
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
  )

  if (needsOnboardingState === null) {
    return <p className="muted">Loading…</p>
  }

  if (needsOnboardingState) {
    return (
      <main className="app-content">
        <section className="card" aria-label="Set up your business">
          <h2>Set up your business</h2>
          <div className="field">
            <label htmlFor="onboard-name">Business name</label>
            <input
              id="onboard-name"
              type="text"
              value={onboardName}
              onChange={(e) => setOnboardName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="onboard-cash">Opening cash (₹)</label>
            <input
              id="onboard-cash"
              type="number"
              min="0"
              step="1"
              value={onboardCash}
              onChange={(e) => setOnboardCash(e.target.value)}
            />
          </div>
          <button type="button" className="btn" onClick={handleOnboardSave}>
            Save
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleLogout}>
            Log out
          </button>
        </section>
      </main>
    )
  }

  return (
    <div className="app-shell">
      <Sidebar
        activeView={activeView}
        onSelect={setActiveView}
        open={navOpen}
        onClose={() => setNavOpen(false)}
      />
      <div className="app-main">
        <TopBar
          user={{ name: user.name, email: user.email }}
          branches={branches}
          activeBranch={selectedBranch}
          onBranchChange={setSelectedBranch}
          onMenuToggle={() => setNavOpen((o) => !o)}
          onLogout={handleLogout}
        />
        <main className="app-content"><div className="app-content-inner">
        {activeView === 'dashboard' && (
          <Dashboard
            students={students}
            invoices={invoices}
            bills={bills}
            openingCash={openingCash}
            businessName={businessName}
            branch={selectedBranch}
            onNavigate={setActiveView}
            onCreateInvoice={openManualInvoice}
            onOpenPartialInvoices={openPartialInvoices}
            onImport={openImport}
          />
        )}


        {activeView === 'students' && (
          <>
            <h2>Students / Customers</h2>
            <div className="toolbar">
              <button
                type="button"
                className="btn"
                onClick={() => setFormState({ student: null, initialType: 'student' })}
              >
                Add student
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setFormState({ student: null, initialType: 'customer' })}
              >
                Add customer
              </button>
              <button type="button" className="btn btn-secondary" onClick={openImport}>
                Import students / customers
              </button>
            </div>

            {importNotice && <p className="import-result" role="status">{importNotice}</p>}

            {formState && (
              <StudentForm
                key={formState.student ? formState.student.id : 'new'}
                student={formState.student}
                initialType={formState.initialType}
                branches={branches}
                onSave={handleSave}
                onCancel={() => setFormState(null)}
              />
            )}

            {studentError && <p className="error" role="alert">{studentError}</p>}
            <StudentList
              students={visibleStudents}
              invoices={invoices}
              onEdit={(student) => setFormState({ student })}
              onDelete={handleDeleteStudent}
            />
            {students.length === 0 && (
              <>
                <p>No students yet.</p>
                <p className="muted">Add your first student using the form above.</p>
              </>
            )}
            {students.length > 0 && visibleStudents.length === 0 && (
              <p className="muted empty-state">No students in this branch yet.</p>
            )}
          </>
        )}

        {activeView === 'import' && (
          <ImportData
            branches={branches}
            students={students}
            onImport={handleBulkImport}
            onCancel={() => setActiveView('students')}
          />
        )}

        {activeView === 'invoices' && (
        <section className="card" aria-label="Invoices">
          <div className="toolbar">
            <h2>Invoices</h2>
            <button type="button" className="btn" onClick={handleGenerate}>
              Generate this month's invoices
            </button>
            <button type="button" className="btn btn-secondary" onClick={toggleManual}>
              {manualOpen ? 'Cancel one-off invoice' : 'Add one-off invoice'}
            </button>
          </div>

          {manualOpen && (
            <form className="toolbar" onSubmit={handleManualAdd}>
              <div className="field">
                <label htmlFor="manual-student">Student</label>
                <select
                  id="manual-student"
                  value={manual.studentId}
                  onChange={(e) => setManual({ ...manual, studentId: e.target.value })}
                >
                  <option value="">Choose a student</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="manual-description">Description</label>
                <input
                  id="manual-description"
                  type="text"
                  value={manual.description}
                  onChange={(e) => setManual({ ...manual, description: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="manual-amount">Amount (₹)</label>
                <input
                  id="manual-amount"
                  type="number"
                  min="1"
                  step="1"
                  value={manual.amount}
                  onChange={(e) => setManual({ ...manual, amount: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="manual-due">Due date</label>
                <input
                  id="manual-due"
                  type="date"
                  value={manual.dueDate}
                  onChange={(e) => setManual({ ...manual, dueDate: e.target.value })}
                />
              </div>
              <button type="submit" className="btn">Save invoice</button>
            </form>
          )}

          <div className="toolbar">
            <div className="field">
              <label htmlFor="invoice-status">Status</label>
              <select
                id="invoice-status"
                value={invoiceFilter}
                onChange={(e) => setInvoiceFilter(e.target.value)}
              >
                {INVOICE_FILTERS.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="invoice-branch">Invoice branch</label>
              <select
                id="invoice-branch"
                value={invoiceBranch}
                onChange={(e) => setInvoiceBranch(e.target.value)}
              >
                <option value={ALL_BRANCHES}>{ALL_BRANCHES}</option>
                {branches.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => { setInvoiceFilter('all'); setInvoiceBranch(ALL_BRANCHES); }}
            >
              Reset filters
            </button>

          </div>

          {invoiceError && <p className="error" role="alert">{invoiceError}</p>}

          {invoices.length === 0 ? (
            <>
              <p>No invoices yet.</p>
              <p className="muted">Invoices appear once you add students with a fee.</p>
            </>
          ) : invoiceRows.length === 0 ? (
            <p className="muted">No invoices match these filters.</p>
          ) : (
            <ul className="invoice-list">
              {invoiceRows.map(({ inv, status }) => {
                const balance = invoiceBalance(inv)
                const recording = paymentFor !== null && paymentFor.id === inv.id
                return (
                  <li key={inv.id} className="invoice-row">
                    <div>
                      <strong>{inv.student_name}</strong> · {inv.description}
                      <div className="muted">
                        {inv.invoice_number || 'No number'} · Due {inv.due_date} · {inv.branch}
                      </div>
                    </div>
                    <div>
                      {formatINR(inv.total)} total · {formatINR(inv.paid_amount)} paid · {formatINR(balance)} balance
                    </div>
                    <span className={`badge badge-${status}`}>{STATUS_LABELS[status]}</span>
                    {balance > 0 && !recording && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => setPaymentFor({ id: inv.id, amount: String(balance), method: 'UPI' })}
                      >
                        Record payment
                      </button>
                    )}
                    {recording && (
                      <form
                        className="toolbar"
                        onSubmit={(e) => {
                          e.preventDefault()
                          handleRecordPayment(inv)
                        }}
                      >
                        <input
                          aria-label="Payment amount"
                          type="number"
                          min="1"
                          step="1"
                          value={paymentFor.amount}
                          onChange={(e) => setPaymentFor({ ...paymentFor, amount: e.target.value })}
                        />
                        <select
                          aria-label="Payment method"
                          value={paymentFor.method}
                          onChange={(e) => setPaymentFor({ ...paymentFor, method: e.target.value })}
                        >
                          <option value="UPI">UPI</option>
                          <option value="Cash">Cash</option>
                        </select>
                        <button type="submit" className="btn">Save payment</button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => setPaymentFor(null)}
                        >
                          Cancel
                        </button>
                      </form>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
        )}

        {activeView === 'expenses' && (
        <section className="card" aria-label="Bills">
          <div className="toolbar">
            <h2>Bills</h2>
            <div className="field">
              <label htmlFor="bill-branch">Bill branch</label>
              <select
                id="bill-branch"
                value={billBranch}
                onChange={(e) => setBillBranch(e.target.value)}
              >
                <option value={ALL_BRANCHES}>{ALL_BRANCHES}</option>
                {branches.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>
          </div>

          <form className="toolbar" onSubmit={handleBillSave} noValidate>
            <div className="field">
              <label htmlFor="bill-name">Bill name</label>
              <input
                id="bill-name"
                type="text"
                value={billForm.name}
                onChange={(e) => setBillForm({ ...billForm, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="bill-amount">Amount (₹)</label>
              <input
                id="bill-amount"
                type="number"
                min="1"
                step="1"
                value={billForm.amount}
                onChange={(e) => setBillForm({ ...billForm, amount: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="bill-form-branch">Branch</label>
              <select
                id="bill-form-branch"
                value={billForm.branch}
                onChange={(e) => setBillForm({ ...billForm, branch: e.target.value })}
              >
                <option value="">No branch</option>
                {branches.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="bill-recurrence">Recurrence</label>
              <select
                id="bill-recurrence"
                value={billForm.recurrence}
                onChange={(e) => setBillForm({ ...billForm, recurrence: e.target.value })}
              >
                <option value="none">One-off</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="bill-due">Due date</label>
              <input
                id="bill-due"
                type="date"
                value={billForm.dueDate}
                onChange={(e) => setBillForm({ ...billForm, dueDate: e.target.value })}
              />
            </div>
            <button type="submit" className="btn">{billForm.id ? 'Save bill' : 'Add bill'}</button>
            {billForm.id && (
              <button type="button" className="btn btn-secondary" onClick={cancelBillForm}>
                Cancel edit
              </button>
            )}
          </form>

          {billError && <p className="error" role="alert">{billError}</p>}

          {bills.length === 0 ? (
            <p>No bills yet.</p>
          ) : visibleBills.length === 0 ? (
            <p className="muted">No bills yet for this branch.</p>
          ) : (
            <ul className="invoice-list">
              {visibleBills.map((bill) => (
                <li key={bill.id} className="invoice-row">
                  <div>
                    <strong>{bill.name}</strong>
                    <div className="muted">
                      {bill.branch || 'No branch'} · {RECURRENCE_LABELS[bill.recurrence]} · Due {bill.dueDate || '—'}
                    </div>
                  </div>
                  <div>{formatINR(bill.amount)}</div>
                  <button type="button" className="btn btn-secondary" onClick={() => startEditBill(bill)}>
                    Edit
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => handleBillDelete(bill.id)}>
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        )}

        {activeView === 'cashflow' && (
          <section className="card" aria-label="Cash flow">
            <div className="toolbar">
              <h2>Cash flow planner</h2>
              <p className="muted">Will you have enough money to pay upcoming bills?</p>
              <span className="badge">Estimate</span>
            </div>

            <div className="toolbar">
              <div className="field">
                <label htmlFor="cashflow-horizon">Horizon</label>
                <select
                  id="cashflow-horizon"
                  value={cashHorizon}
                  onChange={(e) => setCashHorizon(Number(e.target.value))}
                >
                  {CASHFLOW_HORIZONS.map((days) => (
                    <option key={days} value={days}>{days} days</option>
                  ))}
                </select>
              </div>
              {unpaidBranch.length > 0 && (
                <>
                  <div className="field">
                    <label htmlFor="cashflow-invoice">Payer / invoice</label>
                    <select
                      id="cashflow-invoice"
                      value={pickedStaged ? String(pickedStaged.id) : ''}
                      onChange={(e) => setCashInvoice(e.target.value)}
                    >
                      {unpaidBranch.map((inv) => (
                        <option key={inv.id} value={String(inv.id)}>
                          {`${inv.invoice_number || 'No number'} · ${inv.student_name || 'Unnamed'} · ${formatINR(invoiceBalance(inv))} · due ${inv.due_date || 'n/a'}`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="live-delay">What if a payer pays late?</label>
                    <input
                      id="live-delay"
                      type="text"
                      inputMode="numeric"
                      value={delayInput}
                      aria-invalid={live.delayError ? 'true' : 'false'}
                      aria-describedby={live.delayError ? 'live-delay-error' : undefined}
                      onChange={(e) => setDelayInput(e.target.value)}
                    />
                  </div>
                  <button type="button" className="btn" onClick={estimateCashFlow}>
                    Estimate cash flow
                  </button>
                </>
              )}
            </div>
            {unpaidBranch.length === 0 && (
              <p className="muted">No unpaid invoices for this branch.</p>
            )}
            {unpaidBranch.length > 0 && live.delayError && (
              <p id="live-delay-error" className="error" role="alert">{live.delayError}</p>
            )}
            <p className="muted">
              A late payment reduces cash between its expected and delayed dates. If it arrives within the forecast horizon, closing cash stays the same; otherwise closing cash decreases.
            </p>

            {cashFlow.isEmpty ? (
              <p className="muted">No invoices or bills yet. Add a student, bill or invoice to see forecasts.</p>
            ) : (
              <>
                {cashFlow.opening.note && <p className="muted">{cashFlow.opening.note}</p>}
                <div className="summary-strip" aria-label="Cash flow forecast summary">
                  <div>
                    <div className="stat-label">Current cash (forecast opening)</div>
                    <div className="stat-value">{formatINR(cashFlow.opening.amount)}</div>
                  </div>
                  <div>
                    <div className="stat-label">Expected inflows</div>
                    <div className="stat-value">{formatINR(cashFlow.expected.inflows)}</div>
                  </div>
                  <div>
                    <div className="stat-label">Of which: projected monthly fees</div>
                    <div className="stat-value">{formatINR(cashFlow.expected.feeInflows)}</div>
                    <div className="muted">Included in inflows; assumption, not guaranteed income.</div>
                  </div>
                  <div>
                    <div className="stat-label">Expected outflows</div>
                    <div className="stat-value">{formatINR(cashFlow.expected.outflows)}</div>
                  </div>
                  <div>
                    <div className="stat-label">Projected closing balance, {cashCommitted.horizon} days</div>
                    <div className="stat-value">{formatINR(cashFlow.closing)}</div>
                  </div>
                  <div>
                    <div className="stat-label">Lowest projected balance</div>
                    <div className="stat-value">{formatINR(cashFlow.minimum.balance)}</div>
                    <div className="muted">on {cashFlow.minimum.date}</div>
                  </div>
                </div>
                <p className="muted">
                  Forecast considers {unpaidBranch.length} unpaid invoice{unpaidBranch.length === 1 ? '' : 's'} and {branchBillCount} bill{branchBillCount === 1 ? '' : 's'} in this branch scope. Projected monthly fees are assumptions, not guaranteed income.
                </p>
                <p>
                  {cashFlow.firstBelowZeroDate
                    ? `First shortfall on ${cashFlow.firstBelowZeroDate}.`
                    : 'No shortfall in this horizon.'}
                </p>
                {(() => {
                  const impact = cashScenarioImpact(cashFlow.expected, cashFlow.delayed)
                  const signed = (n) => (n == null ? 'n/a' : `${n > 0 ? '+' : ''}${formatINR(n)}`)
                  return (
                    <div className="muted">
                      <div>Delayed scenario: {pickedCommitted ? (pickedCommitted.student_name || 'Unnamed') : 'none'} · {pickedCommitted ? (pickedCommitted.invoice_number || 'No number') : ''} · {cashCommitted.delay} days late</div>
                      <div>Closing balance vs expected: {signed(impact.closingDiff)}</div>
                      <div>Lowest balance vs expected: {signed(impact.lowestDiff)}</div>
                      <div>
                        {impact.newShortfallDate
                          ? `New shortfall date: ${impact.newShortfallDate}`
                          : 'No new shortfall projected'}
                      </div>
                    </div>
                  )
                })()}
                <CashFlowChart
                  expected={cashFlow.expected}
                  delayed={cashFlow.delayed}
                  delayDays={cashCommitted.delay}
                />
              </>
            )}
            <p className="muted">
              Inflows land on the due date (today if overdue) plus each payer's average delay. Estimate only.
            </p>
            <p className="muted">
              Income sources: unpaid invoices at their outstanding balance on the due date, plus projected monthly student fees only for student-months with no monthly invoice.
            </p>
          </section>
        )}


        {activeView === 'reminders' && (
          <>
            {chaseSection}
            {!live.chase.some((row) => row.daysOverdue > 0) && (
              <p className="muted">No reminders to send right now.</p>
            )}
            {reminderRow && (
          <aside className="card" aria-label="Reminder drawer" style={REMINDER_DRAWER_STYLE}>
            <div className="toolbar">
              <h2>Remind {reminderRow.student_name}</h2>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setReminderFor(null)}
              >
                Close
              </button>
            </div>
            <p className="muted">
              {formatINR(reminderRow.balance)} due {reminderRow.due_date} · {reminderRow.daysOverdue} days overdue
            </p>
            <div className="toolbar">
              {REMINDER_TEMPLATES.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={reminderFor.template === value ? 'btn' : 'btn btn-secondary'}
                  aria-pressed={reminderFor.template === value}
                  onClick={() => setReminderFor({ ...reminderFor, template: value, note: '' })}
                >
                  {label}
                </button>
              ))}
            </div>
            <textarea
              aria-label="Reminder draft"
              readOnly
              rows={9}
              value={draftText}
              style={{ width: '100%' }}
            />
            <div className="toolbar">
              <button type="button" className="btn" onClick={handleCopyReminder}>
                Copy
              </button>
              <a
                className="btn btn-secondary"
                href={waShareLink(reminderFor.phone, draftText)}
                target="_blank"
                rel="noreferrer"
                onClick={() => logReminder('whatsapp')}
              >
                Send on WhatsApp
              </a>
            </div>
            <div className="field">
              <label htmlFor="reminder-phone">WhatsApp number</label>
              <input
                id="reminder-phone"
                type="tel"
                value={reminderFor.phone}
                onChange={(e) => setReminderFor({ ...reminderFor, phone: e.target.value })}
              />
            </div>
            {reminderFor.note && <p className="muted" role="status">{reminderFor.note}</p>}
          </aside>
            )}
          </>
        )}

        {activeView === 'payments' && (
          <PaymentsView
  invoices={invoices}
  students={students}
  branches={branches}
  defaultBranch={selectedBranch}
  onRecordPayment={handlePaymentRecord}
/>
        )}
        {activeView === 'settings' && (
          <SettingsView
            userId={user.id}
            user={{ name: user.name, email: user.email }}
            onDataChanged={refreshUserData}
          />
        )}
        </div></main>
      </div>
    </div>
  )
}
