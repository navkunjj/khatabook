import { useEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_CUSTOMERS, INITIAL_SHOP, fmtINR } from './data/initialKhata';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import {
  CustomersView,
  OverviewView,
  RemindersView,
  SettingsView,
  TransactionsView,
} from './components/Views';
import { CustomerModal, EntryModal, ReminderModal } from './components/Modals';

export default function App() {
  const [shop, setShop] = useState(INITIAL_SHOP);
  const [customers, setCustomers] = useState(INITIAL_CUSTOMERS);
  const [activeView, setActiveView] = useState('overview');
  const [selectedCustomerId, setSelectedCustomerId] = useState('c1');
  const [searchQuery, setSearchQuery] = useState('');
  const [custFilter, setCustFilter] = useState('all');
  const [txFilter, setTxFilter] = useState('all');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [entryModalState, setEntryModalState] = useState({ open: false, type: 'udhaar' });
  const [reminderCustomer, setReminderCustomer] = useState(null);

  const searchInputRef = useRef(null);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || customers[0],
    [customers, selectedCustomerId]
  );

  const allTransactions = useMemo(() => {
    const items = [];
    customers.forEach((cust) => {
      cust.history.forEach((tx) => {
        items.push({ ...tx, customerId: cust.id, customerName: cust.name });
      });
    });
    return items.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  }, [customers]);

  const reminderCount = useMemo(
    () => customers.filter((c) => c.balance > 0).length,
    [customers]
  );

  useEffect(() => {
    function handleKeyDown(e) {
      if (
        e.key === '/' &&
        !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === 'Escape' && sidebarOpen) {
        setSidebarOpen(false);
        document.getElementById('mobile-menu-btn')?.focus();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [sidebarOpen]);

  function handleSelectView(view) {
    setActiveView(view);
    setSidebarOpen(false);
  }

  function handleSelectCustomerHisaab(cust) {
    setSelectedCustomerId(cust.id);
    if (activeView !== 'overview') {
      setActiveView('overview');
    }
    if (window.innerWidth <= 1080) {
      setTimeout(() => {
        document.getElementById('hisaab-panel')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }, 40);
    }
  }

  function handleAddEntry(custId, type, amount, note) {
    const now = new Date();
    const timeStr = now.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    const dateLabel = `16 Dec, ${timeStr}`;
    const entryNote = note || (type === 'udhaar' ? 'Udhaar given' : 'Payment received');

    setCustomers((prev) =>
      prev.map((c) => {
        if (c.id !== custId) return c;
        const nextBalance = type === 'udhaar' ? c.balance + amount : c.balance - amount;
        return {
          ...c,
          balance: nextBalance,
          lastTx: `16 Dec · ${type === 'udhaar' ? 'Udhaar' : 'Jama'} ${fmtINR(amount)}`,
          history: [
            {
              id: `t-${Date.now()}`,
              date: dateLabel,
              ts: Date.now(),
              type,
              amount,
              note: entryNote,
              isToday: true,
            },
            ...c.history,
          ],
        };
      })
    );
    setSelectedCustomerId(custId);
  }

  function handleCreateCustomer({ name, phone, opening, openingType }) {
    const newId = `c-${Date.now()}`;
    const signedBal = opening === 0 ? 0 : openingType === 'udhaar' ? opening : -opening;
    const history =
      opening > 0
        ? [
            {
              id: `t-${Date.now()}`,
              date: '16 Dec, Now',
              ts: Date.now(),
              type: openingType,
              amount: opening,
              note: 'Opening balance',
              isToday: true,
            },
          ]
        : [];

    setCustomers((prev) => [
      {
        id: newId,
        name,
        phone,
        balance: signedBal,
        lastTx:
          opening > 0
            ? `16 Dec · ${openingType === 'udhaar' ? 'Udhaar' : 'Jama'} ${fmtINR(opening)}`
            : 'Added today',
        history,
      },
      ...prev,
    ]);
    setSelectedCustomerId(newId);
  }

  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to khata
      </a>

      <div className="app-shell">
        <Sidebar
          shop={shop}
          activeView={activeView}
          onSelectView={handleSelectView}
          customerCount={customers.length}
          reminderCount={reminderCount}
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
        />

        <div className="main-shell">
          <Header
            shop={shop}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onClearSearch={() => setSearchQuery('')}
            searchInputRef={searchInputRef}
            onOpenCustomerModal={() => setCustomerModalOpen(true)}
            onOpenEntryModal={() => setEntryModalState({ open: true, type: 'udhaar' })}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
          />

          <main className="main-content" id="main-content">
            {activeView === 'overview' && (
              <OverviewView
                customers={customers}
                allTransactions={allTransactions}
                selectedCustomer={selectedCustomer}
                searchQuery={searchQuery}
                onClearSearch={() => setSearchQuery('')}
                onSelectCustomerHisaab={handleSelectCustomerHisaab}
                onAddEntry={handleAddEntry}
                onOpenReminder={(cust) => setReminderCustomer(cust)}
                onOpenCustomerModal={() => setCustomerModalOpen(true)}
                onOpenEntryWithType={(type) => setEntryModalState({ open: true, type })}
                onNavigate={handleSelectView}
              />
            )}

            {activeView === 'customers' && (
              <CustomersView
                customers={customers}
                filter={custFilter}
                onFilterChange={setCustFilter}
                searchQuery={searchQuery}
                onSelectCustomerHisaab={handleSelectCustomerHisaab}
              />
            )}

            {activeView === 'transactions' && (
              <TransactionsView
                allTransactions={allTransactions}
                filter={txFilter}
                onFilterChange={setTxFilter}
                searchQuery={searchQuery}
                onViewCustomerHisaab={(custId) => {
                  setSelectedCustomerId(custId);
                  setActiveView('overview');
                }}
              />
            )}

            {activeView === 'reminders' && (
              <RemindersView
                customers={customers}
                searchQuery={searchQuery}
                onOpenReminder={(cust) => setReminderCustomer(cust)}
              />
            )}

            {activeView === 'settings' && (
              <SettingsView shop={shop} onSaveShop={setShop} />
            )}
          </main>
        </div>
      </div>

      <CustomerModal
        isOpen={customerModalOpen}
        onClose={() => setCustomerModalOpen(false)}
        onCreateCustomer={handleCreateCustomer}
      />

      <EntryModal
        isOpen={entryModalState.open}
        initialType={entryModalState.type}
        customers={customers}
        selectedCustomerId={selectedCustomerId}
        onClose={() => setEntryModalState((prev) => ({ ...prev, open: false }))}
        onSaveEntry={handleAddEntry}
      />

      <ReminderModal
        customer={reminderCustomer}
        shop={shop}
        onClose={() => setReminderCustomer(null)}
      />
    </>
  );
}
