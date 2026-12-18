import { useEffect, useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, ChatIcon, UserPlusIcon } from './Icons';
import { CustomerRow } from './CustomerRow';
import { CustomerHisaab } from './CustomerHisaab';
import { DashboardSummary } from './DashboardSummary';
import { WorkspaceNotice } from './Modals';
import { fmtINR } from '../data/initialKhata';
import { formatIndiaDateTime } from '../utils/businessTime';
import { telegramHandle } from '../utils/customerContact';

export function OverviewView({
  customers,
  allTransactions,
  orders,
  orderCounts,
  selectedCustomer,
  searchQuery,
  onClearSearch,
  onSelectCustomerHisaab,
  onAddEntry,
  onOpenReminder,
  onOpenCustomerModal,
  onOpenEntryWithType,
  onNavigate,
  inventorySummary,
  ledgerReady,
  ordersReady,
  inventoryReady,
  sampleWorkspace,
  privateShop = false,
}) {
  const q = searchQuery.trim().toLowerCase();
  const filteredCustomers = customers.filter(
    (c) => !q || `${c.name} ${c.phone}`.toLowerCase().includes(q)
  );
  const filteredTransactions = allTransactions.filter(
    (t) => !t.receiptReclassification && (!q || `${t.customerName} ${t.note}`.toLowerCase().includes(q))
  );

  return (
    <section className="view-pane shop-workspace" aria-label="Shop overview">
      <DashboardSummary customers={customers} transactions={allTransactions} orders={orders}
        counts={orderCounts} onNavigate={onNavigate} inventorySummary={inventorySummary}
        ledgerReady={ledgerReady} ordersReady={ordersReady} inventoryReady={inventoryReady}
        actions={(
          <div className="quick-bar" role="group" aria-label="Quick actions">
            <button className="quick-btn quick-btn--in" type="button" onClick={() => onOpenEntryWithType('jama')}>
              <ArrowDownIcon /><span>Receive Payment</span>
            </button>
            <button className="quick-btn quick-btn--out" type="button" onClick={() => onOpenEntryWithType('udhaar')}>
              <ArrowUpIcon /><span>Give Udhaar</span>
            </button>
            <button className="quick-btn" type="button" onClick={onOpenCustomerModal}>
              <UserPlusIcon /><span>Add Customer</span>
            </button>
            <button className="quick-btn" type="button" onClick={() => onNavigate('reminders')}>
              <ChatIcon /><span>Telegram Reminder</span>
            </button>
          </div>
        )}
      />

      <div className="khata-grid">
        <div className="khata-left">
          <section className="card" aria-labelledby="recent-cust-heading">
            <div className="card-head">
              <div>
                <h2 className="card-title" id="recent-cust-heading">
                  Recent Customers
                </h2>
              </div>
              <button className="link-btn" type="button" onClick={() => onNavigate('customers', 'all')}>
                View all
              </button>
            </div>

            {filteredCustomers.length > 0 ? (
              <ul className="customer-list" role="list">
                {filteredCustomers.slice(0, 5).map((cust) => (
                  <CustomerRow
                    key={cust.id}
                    customer={cust}
                    privateShop={privateShop}
                    isActive={cust.id === selectedCustomer?.id}
                    onAction={onSelectCustomerHisaab}
                  />
                ))}
              </ul>
            ) : customers.length === 0 ? (
              <div className="empty-box">
                <p>No customers yet. Add your first customer to start tracking udhaar.</p>
                <button className="btn btn--primary btn--sm" type="button" onClick={onOpenCustomerModal}>
                  + Add Customer
                </button>
              </div>
            ) : (
              <div className="empty-box">
                <p>No customer matched your search.</p>
                <button className="btn btn--secondary btn--sm" type="button" onClick={onClearSearch}>
                  Show all customers
                </button>
              </div>
            )}
          </section>

          <section className="card" aria-labelledby="recent-tx-heading">
            <div className="card-head">
              <div>
                <h2 className="card-title" id="recent-tx-heading">
                  Recent Transactions
                </h2>
              </div>
              <button className="link-btn" type="button" onClick={() => onNavigate('transactions')}>
                View all
              </button>
            </div>

            {filteredTransactions.length > 0 ? (
              <ul className="tx-list" role="list">
                {filteredTransactions.slice(0, 5).map((tx) => (
                  <li className="tx-row" key={tx.id}>
                    <div className="tx-left">
                      <div className="tx-cust">{tx.customerName}</div>
                      <div className="tx-time num">
                        {formatIndiaDateTime(tx.ts, tx.date)} · {tx.note}
                      </div>
                    </div>
                    <div className="tx-right">
                      <span className={`tx-badge tx-badge--${tx.type}`}>
                        {tx.type === 'udhaar' ? 'Udhaar' : 'Jama'}
                      </span>
                      <span className={`tx-amt num tx-amt--${tx.type}`}>
                        {fmtINR(tx.amount)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="empty-box">
                <p>No transactions recorded yet.</p>
              </div>
            )}
          </section>

        </div>

        <CustomerHisaab
          customer={selectedCustomer}
          sampleWorkspace={sampleWorkspace}
          privateShop={privateShop}
          onAddEntry={onAddEntry}
          onOpenReminder={onOpenReminder}
        />
      </div>
    </section>
  );
}

export function CustomersView({
  customers,
  filter,
  onFilterChange,
  searchQuery,
  onSelectCustomerHisaab,
  privateShop = false,
}) {
  const q = searchQuery.trim().toLowerCase();
  const filtered = customers.filter((c) => {
    if (filter === 'lena' && c.balance <= 0) return false;
    if (filter === 'dena' && c.balance >= 0) return false;
    if (filter === 'settled' && c.balance !== 0) return false;
    if (filter === 'telegram' && !c.telegramChatId) return false;
    if (
      q &&
      !`${c.name} ${c.phone} ${privateShop ? telegramHandle(c.telegramUsername) : ''}`
        .toLowerCase()
        .includes(q)
    )
      return false;
    return true;
  });

  if (filter === 'lena' || filter === 'dena') filtered.sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance));
  const heading = filter === 'lena' ? 'Lena Hai · Outstanding Udhaar' : filter === 'dena' ? 'Dena Hai · Shop Payables' : 'Customers';
  const subtitle = filter === 'lena' ? 'Customers who still owe the shop.' : filter === 'dena'
    ? 'Accounts the shop owes, including customer advances.' : 'All customers and suppliers in your khata.';
  const filters = [
    { id: 'all', label: 'All' },
    { id: 'lena', label: 'Lena Hai' },
    { id: 'dena', label: 'Dena Hai' },
    { id: 'settled', label: 'Settled' },
    { id: 'telegram', label: 'Telegram' },
  ];

  return (
    <section className="view-pane" aria-label="All customers">
      <div className="page-head">
        <div>
          <h1 className="page-title">{heading}</h1>
          <p className="page-sub">{subtitle}</p>
        </div>
        <div className="seg-group" role="group" aria-label="Filter customers">
          {filters.map((f) => (
            <button
              key={f.id}
              className="seg-btn"
              type="button"
              aria-pressed={String(filter === f.id)}
              onClick={() => onFilterChange(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        {filtered.length > 0 ? (
          <ul className="customer-list" role="list">
            {filtered.map((cust) => (
              <CustomerRow key={cust.id} customer={cust} privateShop={privateShop} onAction={onSelectCustomerHisaab} />
            ))}
          </ul>
        ) : (
          <div className="empty-box">
            <p>No customers match this filter.</p>
          </div>
        )}
      </div>
    </section>
  );
}

export function TransactionsView({
  allTransactions,
  filter,
  onFilterChange,
  searchQuery,
  onViewCustomerHisaab,
}) {
  const q = searchQuery.trim().toLowerCase();
  const filtered = allTransactions.filter((t) => {
    if (t.receiptReclassification) return false;
    if (filter !== 'all' && t.type !== filter) return false;
    if (q && !`${t.customerName} ${t.note}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const filters = [
    { id: 'all', label: 'All' },
    { id: 'udhaar', label: 'Udhaar Diya' },
    { id: 'jama', label: 'Payment Mila' },
  ];

  return (
    <section className="view-pane" aria-label="All transactions">
      <div className="page-head">
        <div>
          <h1 className="page-title">Transactions</h1>
          <p className="page-sub">Complete notebook of Udhaar given and Jama received</p>
        </div>
        <div className="seg-group" role="group" aria-label="Filter transactions">
          {filters.map((f) => (
            <button
              key={f.id}
              className="seg-btn"
              type="button"
              aria-pressed={String(filter === f.id)}
              onClick={() => onFilterChange(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        {filtered.length > 0 ? (
          <div className="table-wrap">
            <table className="tx-table">
              <thead>
                <tr>
                  <th scope="col">Customer</th>
                  <th scope="col">Type</th>
                  <th scope="col">Note</th>
                  <th scope="col">Date &amp; Time</th>
                  <th scope="col" className="col-right">
                    Amount
                  </th>
                  <th scope="col" className="col-right">
                    <span className="sr-only">Hisaab</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((tx) => (
                  <tr key={tx.id}>
                    <td data-label="Customer">{tx.customerName}</td>
                    <td data-label="Type">
                      <span className={`tx-badge tx-badge--${tx.type}`}>
                        {tx.type === 'udhaar' ? 'Udhaar' : 'Jama'}
                      </span>
                    </td>
                    <td data-label="Note">{tx.note}</td>
                    <td className="num" data-label="Date & Time">
                      {formatIndiaDateTime(tx.ts, tx.date)}
                    </td>
                    <td
                      className={`col-right num ${
                        tx.type === 'udhaar' ? 'tx-amt--udhaar' : 'tx-amt--jama'
                      }`}
                      data-label="Amount"
                    >
                      {fmtINR(tx.amount)}
                    </td>
                    <td className="col-right">
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => onViewCustomerHisaab(tx.customerId)}
                      >
                        View Hisaab
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-box">
            <p>No transactions match this filter.</p>
          </div>
        )}
      </div>
    </section>
  );
}

export function RemindersView({ customers, searchQuery, onOpenReminder, privateShop = false }) {
  const q = searchQuery.trim().toLowerCase();
  const dueList = customers
    .filter((c) => c.balance > 0)
    .filter((c) => !q || `${c.name} ${c.phone}`.toLowerCase().includes(q))
    .sort((a, b) => b.balance - a.balance);

  return (
    <section className="view-pane" aria-label="Payment reminders">
      <div className="page-head">
        <div>
          <h1 className="page-title">Telegram Reminders</h1>
          <p className="page-sub">Send payment reminders through your bot to linked customers.</p>
        </div>
      </div>

      <div className="card">
        {dueList.length > 0 ? (
          <ul className="customer-list" role="list">
            {dueList.map((cust) => (
              <CustomerRow
                key={cust.id}
                customer={cust}
                privateShop={privateShop}
                mode="reminder"
                onAction={onOpenReminder}
              />
            ))}
          </ul>
        ) : (
          <div className="empty-box">
            <p>No pending balances right now. All accounts are settled.</p>
          </div>
        )}
      </div>
    </section>
  );
}

export function SettingsView({ shop, onSaveShop, sampleWorkspace }) {
  const [form, setForm] = useState(shop);
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    setForm(shop);
  }, [shop]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.shopName.trim() || !form.ownerName.trim()) return;
    const saved = await onSaveShop({
      shopName: form.shopName.trim(),
      ownerName: form.ownerName.trim(),
      city: form.city.trim(),
      upi: form.upi.trim(),
      reminderLanguage: form.reminderLanguage,
      reminderTone: form.reminderTone,
      reminderLength: form.reminderLength,
    });
    setSavedMsg(saved ? 'Shop details saved to MongoDB.' : 'Could not save shop details. Please try again.');
  }

  return (
    <section className="view-pane" aria-label="Shop settings">
      <div className="page-head">
        <div>
          <h1 className="page-title">Shop Settings</h1>
          <p className="page-sub">Update your store details and Telegram reminder message</p>
        </div>
      </div>

      <div className="card settings-card">
        <form className="settings-form" onSubmit={handleSubmit} noValidate>
          {sampleWorkspace && <WorkspaceNotice>Settings are read-only here.</WorkspaceNotice>}
          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="set-shop-name">
                Shop name
              </label>
              <input
                id="set-shop-name"
                type="text"
                value={form.shopName}
                onChange={(e) => {
                  setForm({ ...form, shopName: e.target.value });
                  setSavedMsg('');
                }}
                required
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="set-owner-name">
                Shopkeeper name
              </label>
              <input
                id="set-owner-name"
                type="text"
                value={form.ownerName}
                onChange={(e) => {
                  setForm({ ...form, ownerName: e.target.value });
                  setSavedMsg('');
                }}
                required
              />
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="set-reminder-language">Reminder language</label>
              <select id="set-reminder-language" value={form.reminderLanguage || 'hinglish'} onChange={(e) => { setForm({ ...form, reminderLanguage: e.target.value }); setSavedMsg(''); }}>
                <option value="hinglish">Hinglish</option>
                <option value="hindi">Hindi</option>
                <option value="english">English</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="set-reminder-tone">Reminder tone</label>
              <select id="set-reminder-tone" value={form.reminderTone || 'polite'} onChange={(e) => { setForm({ ...form, reminderTone: e.target.value }); setSavedMsg(''); }}>
                <option value="polite">Polite</option>
                <option value="friendly">Friendly</option>
                <option value="formal">Formal</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="set-reminder-length">Reminder length</label>
            <select id="set-reminder-length" value={form.reminderLength || 'standard'} onChange={(e) => { setForm({ ...form, reminderLength: e.target.value }); setSavedMsg(''); }}>
              <option value="standard">Standard</option>
              <option value="short">Short</option>
            </select>
          </div>

          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="set-city">
                Market / Area
              </label>
              <input
                id="set-city"
                type="text"
                value={form.city}
                onChange={(e) => {
                  setForm({ ...form, city: e.target.value });
                  setSavedMsg('');
                }}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="set-upi">
                UPI ID (for reminders)
              </label>
              <input
                id="set-upi"
                type="text"
                value={form.upi}
                onChange={(e) => {
                  setForm({ ...form, upi: e.target.value });
                  setSavedMsg('');
                }}
              />
            </div>
          </div>

          <div className="settings-foot">
            <span className="settings-msg" role="status" aria-live="polite">
              {savedMsg}
            </span>
            <button className="btn btn--primary" type="submit">
              Save Shop Details
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
