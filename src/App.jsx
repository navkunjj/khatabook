import { useEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_CUSTOMERS, INITIAL_SHOP } from './data/initialKhata';
import { khataApi, memoryApi, ordersApi } from './api';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import {
  CustomersView,
  OverviewView,
  RemindersView,
  SettingsView,
  TransactionsView,
} from './components/Views';
import { OrdersView } from './components/OrdersView';
import { CustomerModal, EntryModal, ReminderModal } from './components/Modals';

export default function App() {
  const [shop, setShop] = useState(INITIAL_SHOP);
  const [customers, setCustomers] = useState(INITIAL_CUSTOMERS);
  const [activeView, setActiveView] = useState('overview');
  const [selectedCustomerId, setSelectedCustomerId] = useState('c1');
  const [searchQuery, setSearchQuery] = useState('');
  const [custFilter, setCustFilter] = useState('all');
  const [txFilter, setTxFilter] = useState('all');
  const [orderFilter, setOrderFilter] = useState('pending');
  const [orders, setOrders] = useState([]);
  const [orderCounts, setOrderCounts] = useState({
    all: 0,
    pending: 0,
    accepted: 0,
    rejected: 0,
    completed: 0,
  });
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [busyOrderId, setBusyOrderId] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [syncMessage, setSyncMessage] = useState('');
  const [memoryLoading, setMemoryLoading] = useState(true);
  const [memoryState, setMemoryState] = useState({
    connected: false,
    configured: false,
    space: '',
    briefing: '',
    memories: [],
    message: '',
  });
  const [reminderMemoryState, setReminderMemoryState] = useState(null);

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

  useEffect(() => {
    let active = true;
    khataApi
      .getDashboard()
      .then(({ shop: savedShop, customers: savedCustomers }) => {
        if (!active) return;
        setShop(savedShop);
        setCustomers(savedCustomers);
        setSelectedCustomerId(savedCustomers[0]?.id || '');
      })
      .catch((error) => active && setSyncMessage(error.message || 'Could not connect to MongoDB.'))
      .finally(() => active && setIsLoading(false));

    memoryApi
      .getSession()
      .then((session) => {
        if (active) setMemoryState(session);
      })
      .catch((error) => {
        if (active) {
          setMemoryState((prev) => ({
            ...prev,
            connected: false,
            message: error.message || 'Geniffy unavailable. Khatabook continues normally.',
          }));
        }
      })
      .finally(() => active && setMemoryLoading(false));

    ordersApi
      .list({ status: 'all' })
      .then(({ orders: savedOrders, counts }) => {
        if (!active) return;
        setOrders(savedOrders || []);
        if (counts) setOrderCounts(counts);
      })
      .catch(() => {})
      .finally(() => active && setOrdersLoading(false));

    return () => { active = false; };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      ordersApi
        .list({ status: 'all' })
        .then(({ orders: savedOrders, counts }) => {
          setOrders(savedOrders || []);
          if (counts) setOrderCounts(counts);
        })
        .catch(() => {});
    }, 10000);
    return () => window.clearInterval(timer);
  }, []);

  function showSyncMessage(message) {
    setSyncMessage(message);
    window.setTimeout(() => setSyncMessage(''), 3500);
  }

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

  function handleOpenReminder(customer) {
    setReminderCustomer(customer);
    // Memory context is fetched without customer, balance, transaction, or UPI data.
    memoryApi
      .getContext('reminder')
      .then((context) => setReminderMemoryState(context))
      .catch(() => setReminderMemoryState(null));
  }

  async function handleAddEntry(custId, type, amount, note) {
    try {
      const { customer } = await khataApi.addEntry(custId, { type, amount, note });
      setCustomers((prev) => prev.map((c) => (c.id === custId ? customer : c)));
      setSelectedCustomerId(custId);
      showSyncMessage('Entry saved to MongoDB');
      return true;
    } catch (error) {
      showSyncMessage(error.message || 'Could not save entry.');
      return false;
    }
  }

  async function handleCreateCustomer(customerData) {
    try {
      const { customer } = await khataApi.createCustomer(customerData);
      setCustomers((prev) => [customer, ...prev]);
      setSelectedCustomerId(customer.id);
      showSyncMessage('Customer saved to MongoDB');
      return true;
    } catch (error) {
      showSyncMessage(error.message || 'Could not save customer.');
      return false;
    }
  }

  async function handleSaveShop(nextShop) {
    try {
      const { shop: savedShop } = await khataApi.updateShop(nextShop);
      setShop(savedShop);
      showSyncMessage('Shop details saved to MongoDB');
      return true;
    } catch (error) {
      showSyncMessage(error.message || 'Could not save shop details.');
      return false;
    }
  }

  async function handleSaveMemory(text, category) {
    try {
      const nextSession = await memoryApi.save(text, category);
      setMemoryState(nextSession);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error.message };
    }
  }

  async function handleAskMemory(question) {
    try {
      const data = await memoryApi.assist(question);
      return { ok: true, data };
    } catch (error) {
      return { ok: false, message: error.message };
    }
  }

  async function handleDeleteMemory(id) {
    try {
      const nextSession = await memoryApi.remove(id);
      setMemoryState(nextSession);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error.message };
    }
  }

  async function refreshOrders() {
    setOrdersLoading(true);
    try {
      const { orders: savedOrders, counts } = await ordersApi.list({ status: 'all' });
      setOrders(savedOrders || []);
      if (counts) setOrderCounts(counts);
    } catch (error) {
      showSyncMessage(error.message || 'Could not refresh order requests.');
    } finally {
      setOrdersLoading(false);
    }
  }

  async function handleCreateOrder(orderData, idempotencyKey) {
    try {
      const { order } = await ordersApi.create(orderData, idempotencyKey);
      setOrders((prev) => [order, ...prev]);
      setOrderCounts((prev) => ({
        ...prev,
        all: prev.all + 1,
        pending: prev.pending + 1,
      }));
      setOrderFilter('pending');
      showSyncMessage(`Order ${order.orderId} saved`);
      return { ok: true, order };
    } catch (error) {
      return { ok: false, message: error.message || 'Could not save order request.' };
    }
  }

  async function handleTransitionOrder(orderId, action, note = '') {
    setBusyOrderId(orderId);
    try {
      let result;
      if (action === 'accept') result = await ordersApi.accept(orderId, note);
      else if (action === 'reject') result = await ordersApi.reject(orderId, note);
      else if (action === 'complete') result = await ordersApi.complete(orderId, note);
      else throw new Error('Invalid order action.');

      const updated = result.order;
      setOrders((prev) => {
        const next = prev.map((o) => (o.orderId === orderId ? updated : o));
        const nextCounts = { all: next.length, pending: 0, accepted: 0, rejected: 0, completed: 0 };
        next.forEach((o) => {
          if (o.status in nextCounts) nextCounts[o.status] += 1;
        });
        setOrderCounts(nextCounts);
        return next;
      });
      showSyncMessage(`Order ${orderId} marked as ${updated.status}`);
      return true;
    } catch (error) {
      showSyncMessage(error.message || 'Could not update order status.');
      return false;
    } finally {
      setBusyOrderId('');
    }
  }

  async function handleInspectOrder(orderId) {
    try {
      const { order } = await ordersApi.get(orderId);
      setOrders((prev) => prev.map((o) => (o.orderId === orderId ? order : o)));
      return order;
    } catch {
      return null;
    }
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
          pendingOrderCount={orderCounts.pending}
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
            syncMessage={syncMessage}
          />

          <main className="main-content" id="main-content">
            {isLoading && <div className="sync-banner" role="status">Loading your khata…</div>}
            {!isLoading && syncMessage && <div className="sync-banner" role="status">{syncMessage}</div>}
            {activeView === 'overview' && (
              <OverviewView
                customers={customers}
                allTransactions={allTransactions}
                selectedCustomer={selectedCustomer}
                searchQuery={searchQuery}
                onClearSearch={() => setSearchQuery('')}
                onSelectCustomerHisaab={handleSelectCustomerHisaab}
                onAddEntry={handleAddEntry}
                onOpenReminder={handleOpenReminder}
                onOpenCustomerModal={() => setCustomerModalOpen(true)}
                onOpenEntryWithType={(type) => setEntryModalState({ open: true, type })}
                onNavigate={handleSelectView}
                memoryState={memoryState}
                memoryLoading={memoryLoading}
                onSaveMemory={handleSaveMemory}
                onAskMemory={handleAskMemory}
                onDeleteMemory={handleDeleteMemory}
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

            {activeView === 'orders' && (
              <OrdersView
                orders={orders}
                counts={orderCounts}
                filter={orderFilter}
                onFilterChange={setOrderFilter}
                searchQuery={searchQuery}
                loading={ordersLoading}
                busyId={busyOrderId}
                onRefresh={refreshOrders}
                onCreateOrder={handleCreateOrder}
                onTransitionOrder={handleTransitionOrder}
                onInspectOrder={handleInspectOrder}
              />
            )}

            {activeView === 'reminders' && (
              <RemindersView
                customers={customers}
                searchQuery={searchQuery}
                onOpenReminder={handleOpenReminder}
              />
            )}

            {activeView === 'settings' && (
              <SettingsView shop={shop} onSaveShop={handleSaveShop} />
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
        memoryState={reminderMemoryState || memoryState}
        onClose={() => {
          setReminderCustomer(null);
          setReminderMemoryState(null);
        }}
      />
    </>
  );
}
