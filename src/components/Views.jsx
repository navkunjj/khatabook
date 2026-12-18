import { useEffect, useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, ChatIcon, UserPlusIcon } from './Icons';
import { CustomerRow } from './CustomerRow';
import { CustomerHisaab } from './CustomerHisaab';
import { DashboardSummary } from './DashboardSummary';
import { WorkspaceNotice } from './Modals';
import { fmtINR } from '../data/initialKhata';
import { formatIndiaDateTime } from '../utils/businessTime';
import { telegramHandle } from '../utils/customerContact';
import { formatLedgerText, useI18n } from '../utils/i18n.jsx';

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
  const { t } = useI18n();
  const q = searchQuery.trim().toLowerCase();
  const filteredCustomers = customers.filter(
    (c) => !q || `${c.name} ${c.phone}`.toLowerCase().includes(q)
  );
  const filteredTransactions = allTransactions.filter(
    (t) => !t.receiptReclassification && (!q || `${t.customerName} ${t.note}`.toLowerCase().includes(q))
  );

  return (
    <section className="view-pane shop-workspace" aria-label={t('shopOverviewAria')}>
      <DashboardSummary customers={customers} transactions={allTransactions} orders={orders}
        counts={orderCounts} onNavigate={onNavigate} inventorySummary={inventorySummary}
        ledgerReady={ledgerReady} ordersReady={ordersReady} inventoryReady={inventoryReady}
        actions={(
          <div className="quick-bar" role="group" aria-label={t('quickActionsAria')}>
            <button className="quick-btn quick-btn--in" type="button" onClick={() => onOpenEntryWithType('jama')}>
              <ArrowDownIcon /><span>{t('receivePayment')}</span>
            </button>
            <button className="quick-btn quick-btn--out" type="button" onClick={() => onOpenEntryWithType('udhaar')}>
              <ArrowUpIcon /><span>{t('giveUdhaar')}</span>
            </button>
            <button className="quick-btn" type="button" onClick={onOpenCustomerModal}>
              <UserPlusIcon /><span>{t('addCustomer')}</span>
            </button>
            <button className="quick-btn" type="button" onClick={() => onNavigate('reminders')}>
              <ChatIcon /><span>{t('telegramReminder')}</span>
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
                  {t('recentCustomers')}
                </h2>
              </div>
              <button className="link-btn" type="button" onClick={() => onNavigate('customers', 'all')}>
                {t('viewAll')}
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
                <p>{t('noCustomersYet')}</p>
                <button className="btn btn--primary btn--sm" type="button" onClick={onOpenCustomerModal}>
                  {t('addCustomerBtn')}
                </button>
              </div>
            ) : (
              <div className="empty-box">
                <p>{t('noCustomersMatchedSearch')}</p>
                <button className="btn btn--secondary btn--sm" type="button" onClick={onClearSearch}>
                  {t('showAllCustomers')}
                </button>
              </div>
            )}
          </section>

          <section className="card" aria-labelledby="recent-tx-heading">
            <div className="card-head">
              <div>
                <h2 className="card-title" id="recent-tx-heading">
                  {t('recentTransactions')}
                </h2>
              </div>
              <button className="link-btn" type="button" onClick={() => onNavigate('transactions')}>
                {t('viewAll')}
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
                        {tx.type === 'udhaar' ? t('udhaar') : t('jama')}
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
                <p>{t('noTransactionsYet')}</p>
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
  const { t } = useI18n();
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
  const heading = filter === 'lena' ? t('lenaTitle') : filter === 'dena' ? t('denaTitle') : t('customersTitle');
  const subtitle = filter === 'lena' ? t('lenaSubtitle') : filter === 'dena'
    ? t('denaSubtitle') : t('customersSubtitle');
  const filters = [
    { id: 'all', label: t('filterAll') },
    { id: 'lena', label: t('filterLena') },
    { id: 'dena', label: t('filterDena') },
    { id: 'settled', label: t('filterSettled') },
    { id: 'telegram', label: t('filterTelegram') },
  ];

  return (
    <section className="view-pane" aria-label={t('allCustomersAria')}>
      <div className="page-head">
        <div>
          <h1 className="page-title">{heading}</h1>
          <p className="page-sub">{subtitle}</p>
        </div>
        <div className="seg-group" role="group" aria-label={t('allCustomersAria')}>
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
            <p>{t('noCustomersFilter')}</p>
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
  const { t } = useI18n();
  const q = searchQuery.trim().toLowerCase();
  const filtered = allTransactions.filter((tItem) => {
    if (tItem.receiptReclassification) return false;
    if (filter !== 'all' && tItem.type !== filter) return false;
    if (q && !`${tItem.customerName} ${tItem.note}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const filters = [
    { id: 'all', label: t('filterAll') },
    { id: 'udhaar', label: t('filterUdhaarGiven') },
    { id: 'jama', label: t('filterPaymentReceived') },
  ];

  return (
    <section className="view-pane" aria-label={t('allTransactionsAria')}>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t('transactionsTitle')}</h1>
          <p className="page-sub">{t('transactionsSubtitle')}</p>
        </div>
        <div className="seg-group" role="group" aria-label={t('allTransactionsAria')}>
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
                  <th scope="col">{t('colCustomer')}</th>
                  <th scope="col">{t('colType')}</th>
                  <th scope="col">{t('colNote')}</th>
                  <th scope="col">{t('colDateTime')}</th>
                  <th scope="col" className="col-right">
                    {t('colAmount')}
                  </th>
                  <th scope="col" className="col-right">
                    <span className="sr-only">{t('colLedger')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((tx) => (
                  <tr key={tx.id}>
                    <td data-label={t('colCustomer')}>{tx.customerName}</td>
                    <td data-label={t('colType')}>
                      <span className={`tx-badge tx-badge--${tx.type}`}>
                        {tx.type === 'udhaar' ? t('udhaar') : t('jama')}
                      </span>
                    </td>
                    <td data-label={t('colNote')}>{formatLedgerText(tx.note)}</td>
                    <td className="num" data-label={t('colDateTime')}>
                      {formatIndiaDateTime(tx.ts, tx.date)}
                    </td>
                    <td
                      className={`col-right num ${
                        tx.type === 'udhaar' ? 'tx-amt--udhaar' : 'tx-amt--jama'
                      }`}
                      data-label={t('colAmount')}
                    >
                      {fmtINR(tx.amount)}
                    </td>
                    <td className="col-right">
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => onViewCustomerHisaab(tx.customerId)}
                      >
                        {t('viewHisaab')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-box">
            <p>{t('noTransactionsFilter')}</p>
          </div>
        )}
      </div>
    </section>
  );
}

export function RemindersView({ customers, searchQuery, onOpenReminder, privateShop = false }) {
  const { t } = useI18n();
  const q = searchQuery.trim().toLowerCase();
  const dueList = customers
    .filter((c) => c.balance > 0)
    .filter((c) => !q || `${c.name} ${c.phone}`.toLowerCase().includes(q))
    .sort((a, b) => b.balance - a.balance);

  return (
    <section className="view-pane" aria-label={t('paymentRemindersAria')}>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t('remindersTitle')}</h1>
          <p className="page-sub">{t('remindersSubtitle')}</p>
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
            <p>{t('noPendingBalances')}</p>
          </div>
        )}
      </div>
    </section>
  );
}

export function SettingsView({ shop, onSaveShop, sampleWorkspace }) {
  const { t } = useI18n();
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
    setSavedMsg(saved ? t('shopSavedMsg') : t('shopSaveErr'));
  }

  return (
    <section className="view-pane" aria-label={t('shopSettingsAria')}>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t('settingsTitle')}</h1>
          <p className="page-sub">{t('settingsSubtitle')}</p>
        </div>
      </div>

      <div className="card settings-card">
        <form className="settings-form" onSubmit={handleSubmit} noValidate>
          {sampleWorkspace && <WorkspaceNotice>{t('settingsReadOnlyNotice')}</WorkspaceNotice>}

          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="set-shop-name">
                {t('shopNameLabel')}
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
                {t('ownerNameLabel')}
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
              <label className="field-label" htmlFor="set-reminder-language">{t('reminderLanguageLabel')}</label>
              <select id="set-reminder-language" value={form.reminderLanguage || 'hinglish'} onChange={(e) => { setForm({ ...form, reminderLanguage: e.target.value }); setSavedMsg(''); }}>
                <option value="hinglish">{t('langHinglish')}</option>
                <option value="hindi">{t('langHindi')}</option>
                <option value="english">{t('langEnglish')}</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="set-reminder-tone">{t('reminderToneLabel')}</label>
              <select id="set-reminder-tone" value={form.reminderTone || 'polite'} onChange={(e) => { setForm({ ...form, reminderTone: e.target.value }); setSavedMsg(''); }}>
                <option value="polite">{t('tonePolite')}</option>
                <option value="friendly">{t('toneFriendly')}</option>
                <option value="formal">{t('toneFormal')}</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="set-reminder-length">{t('reminderLengthLabel')}</label>
            <select id="set-reminder-length" value={form.reminderLength || 'standard'} onChange={(e) => { setForm({ ...form, reminderLength: e.target.value }); setSavedMsg(''); }}>
              <option value="standard">{t('lengthStandard')}</option>
              <option value="short">{t('lengthShort')}</option>
            </select>
          </div>

          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="set-city">
                {t('marketAreaLabel')}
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
                {t('upiIdLabel')}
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
              {t('saveShopDetails')}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
