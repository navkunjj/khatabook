import { useEffect, useMemo, useRef, useState } from 'react';
import { INITIAL_SHOP } from './data/initialKhata';
import { OPEN_ORDER_STATUSES } from './utils/dashboardTotals';
import { khataApi, ordersApi, productsApi } from './api';
import { Sidebar } from './components/Sidebar';
import ProductDemandView from './components/ProductDemandView.jsx';
import PaymentsView from './components/PaymentsView.jsx';
import IncomeCalendar from './components/IncomeCalendar.jsx';
import NewOrderAlert from './components/NewOrderAlert.jsx';
import WebsiteAssistant from './components/WebsiteAssistant.jsx';
import { createOrderAlertTracker } from './utils/orderAlerts';
import { Header } from './components/Header';
import {
  CustomersView,
  OverviewView,
  RemindersView,
  SettingsView,
  TransactionsView,
} from './components/Views';
import { InventoryView } from './components/InventoryView';
import { OrdersView } from './components/OrdersView';
import { CustomerModal, EntryModal, ReminderModal } from './components/Modals';
import { CustomerLedgerModal } from './components/CustomerHisaab';
import {
  LanguageProvider,
  translate,
} from './utils/i18n.jsx';

export default function App() {
  const [shop, setShop] = useState(INITIAL_SHOP);
  const [sampleWorkspace, setSampleWorkspace] = useState(false);
  const [privateShop, setPrivateShop] = useState(false);
  const [ledgerReady, setLedgerReady] = useState(false);
  const [ordersReady, setOrdersReady] = useState(false);
  const [inventoryReady, setInventoryReady] = useState(false);
  const [customers, setCustomers] = useState([]);
  const [activeView, setActiveView] = useState('overview');
  const [demandCount, setDemandCount] = useState(0);
  useEffect(() => {
    let active = true;
    const refresh = () => fetch('/api/product-demand').then((res) => res.ok ? res.json() : null)
      .then((data) => { if (active && Array.isArray(data?.products)) setDemandCount(data.products.length); })
      .catch(() => {});
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [custFilter, setCustFilter] = useState('all');
  const [txFilter, setTxFilter] = useState('all');
  const [orderFilter, setOrderFilter] = useState('pending');
  const [orders, setOrders] = useState([]);
  const [orderAlerts, setOrderAlerts] = useState([]);
  const orderAlertTracker = useRef(null);
  const orderRequestSequence = useRef(0);
  const latestOrderResponse = useRef(0);
  if (!orderAlertTracker.current) orderAlertTracker.current = createOrderAlertTracker();
  const [orderCounts, setOrderCounts] = useState({
    all: 0,
    awaiting_confirmation: 0,
    pending: 0,
    accepted: 0,
    rejected: 0,
    completed: 0,
    cancelled: 0,
  });
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [busyOrderId, setBusyOrderId] = useState('');
  const [products, setProducts] = useState([]);
  const [inventorySummary, setInventorySummary] = useState({
    totalProducts: 0,
    totalActiveProducts: 0,
    totalStock: 0,
    totalReservedStock: 0,
    totalAvailableStock: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
    recentlyUpdatedProducts: [],
  });
  const [productCategories, setProductCategories] = useState([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [busyProductId, setBusyProductId] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [syncMessage, setSyncMessage] = useState('');

  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [entryModalState, setEntryModalState] = useState({ open: false, type: 'udhaar' });
  const [ledgerModalOpen, setLedgerModalOpen] = useState(false);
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
      .then(({ shop: savedShop, customers: savedCustomers, demoMode, privateShop: ownsPrivateShop }) => {
        if (!active) return;
        setSampleWorkspace(demoMode === 'public');
        setPrivateShop(ownsPrivateShop === true);
        setLedgerReady(true);
        setShop(savedShop);
        setCustomers(savedCustomers);
        setSelectedCustomerId(savedCustomers[0]?.id || '');
      })
      .catch((error) => active && setSyncMessage(error.message || 'Ledger unavailable. Try refreshing.'))
      .finally(() => active && setIsLoading(false));

    const initialOrderRequest = ++orderRequestSequence.current;
    ordersApi
      .list({ status: 'all' })
      .then(({ orders: savedOrders, counts }) => {
        if (!active || initialOrderRequest < latestOrderResponse.current) return;
        latestOrderResponse.current = initialOrderRequest;
        const fresh = orderAlertTracker.current.observe(savedOrders || []);
        if (fresh.length) setOrderAlerts((previous) => [...previous, ...fresh]);
        setOrders(savedOrders || []);
        if (counts) { setOrderCounts(counts); setOrdersReady(true); }
      })
      .catch(() => {})
      .finally(() => active && setOrdersLoading(false));

    productsApi
      .list({ status: 'all' })
      .then(({ products: savedProducts, summary, categories }) => {
        if (!active) return;
        setProducts(savedProducts || []);
        if (summary) { setInventorySummary(summary); setInventoryReady(true); }
        if (categories) setProductCategories(categories);
      })
      .catch(() => {})
      .finally(() => active && setProductsLoading(false));

    return () => { active = false; };
  }, []);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      const orderRequest = ++orderRequestSequence.current;
      ordersApi
        .list({ status: 'all' })
        .then(({ orders: savedOrders, counts }) => {
          if (orderRequest < latestOrderResponse.current) return;
          latestOrderResponse.current = orderRequest;
          const fresh = orderAlertTracker.current.observe(savedOrders || []);
          if (fresh.length) setOrderAlerts((previous) => [...previous, ...fresh]);
          setOrders(savedOrders || []);
          if (counts) { setOrderCounts(counts); setOrdersReady(true); }
        })
        .catch(() => {});
      productsApi
        .list({ status: 'all' })
        .then(({ products: savedProducts, summary, categories }) => {
          setProducts(savedProducts || []);
          if (summary) { setInventorySummary(summary); setInventoryReady(true); }
          if (categories) setProductCategories(categories);
        })
        .catch(() => {});
      khataApi
        .getDashboard()
        .then(({ customers: savedCustomers }) => {
          if (Array.isArray(savedCustomers)) { setCustomers(savedCustomers); setLedgerReady(true); }
        })
        .catch(() => {});
    };
    const timer = window.setInterval(refresh, 10000);
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('khatabook-assistant-update', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); window.removeEventListener('khatabook-assistant-update', refresh); };
  }, []);

  function showSyncMessage(message) {
    setSyncMessage(message);
    window.setTimeout(() => setSyncMessage(''), 3500);
  }

  function handleSelectView(view, filter) {
    if (view === 'customers' && filter) setCustFilter(filter);
    if (view === 'orders' && filter) setOrderFilter(filter);
    if (filter) setSearchQuery('');
    setActiveView(view);
    setSidebarOpen(false);
  }

  function handleSelectCustomerHisaab(custOrId) {
    const id = typeof custOrId === 'string' ? custOrId : custOrId?.id;
    if (!id) return;
    setSelectedCustomerId(id);
    setLedgerModalOpen(true);
  }

  function handleOpenReminder(customer) {
    setReminderCustomer(customer);
  }

  async function handleAddEntry(custId, type, amount, note, paymentMethod) {
    try {
      const { customer } = await khataApi.addEntry(custId, { type, amount, note, paymentMethod });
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
      showSyncMessage('Customer saved.');
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error.status ? error.message : 'Could not save the customer. Check your connection and try again.' };
    }
  }

  async function handleSaveShop(nextShop) {
    try {
      const { shop: savedShop } = await khataApi.updateShop(nextShop);
      setShop(savedShop);
      showSyncMessage(translate('english', 'shopSavedMsg'));
      return true;
    } catch (error) {
      showSyncMessage(error.message || 'Could not save shop details.');
      return false;
    }
  }

  async function refreshOrders() {
    setOrdersLoading(true);
    try {
      const { orders: savedOrders, counts } = await ordersApi.list({ status: 'all' });
      setOrders(savedOrders || []);
      if (counts) { setOrderCounts(counts); setOrdersReady(true); }
    } catch (error) {
      showSyncMessage(error.message || 'Could not refresh order requests.');
    } finally {
      setOrdersLoading(false);
    }
  }

  async function handleCreateOrder(orderData, idempotencyKey) {
    try {
      const { order } = await ordersApi.create(orderData, idempotencyKey);
      orderAlertTracker.current.markSeen(order.orderId);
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

  async function refreshProducts() {
    setProductsLoading(true);
    try {
      const { products: savedProducts, summary, categories } = await productsApi.list({ status: 'all' });
      setProducts(savedProducts || []);
      if (summary) { setInventorySummary(summary); setInventoryReady(true); }
      if (categories) setProductCategories(categories);
    } catch (error) {
      showSyncMessage(error.message || 'Could not refresh inventory.');
    } finally {
      setProductsLoading(false);
    }
  }

  async function handleSaveProduct(productData, productId) {
    try {
      if (productId) {
        await productsApi.update(productId, productData);
        showSyncMessage('Product updated');
      } else {
        await productsApi.create(productData);
        showSyncMessage('Product added to inventory');
      }
      await refreshProducts();
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error.message || 'Could not save product.' };
    }
  }

  async function handleAdjustStock(productId, delta) {
    setBusyProductId(productId);
    try {
      await productsApi.adjustStock(productId, { delta });
      await refreshProducts();
      showSyncMessage('Stock updated');
      return { ok: true };
    } catch (error) {
      showSyncMessage(error.message || 'Could not adjust stock.');
      return { ok: false, message: error.message };
    } finally {
      setBusyProductId('');
    }
  }

  async function handleToggleProduct(productId, active) {
    setBusyProductId(productId);
    try {
      await productsApi.toggle(productId, active);
      await refreshProducts();
      showSyncMessage(active ? 'Product enabled' : 'Product marked unavailable');
    } catch (error) {
      showSyncMessage(error.message || 'Could not update product status.');
    } finally {
      setBusyProductId('');
    }
  }

  async function handleDeleteProduct(productId) {
    setBusyProductId(productId);
    try {
      await productsApi.remove(productId);
      await refreshProducts();
      showSyncMessage('Product deleted');
      return { ok: true };
    } catch (error) {
      showSyncMessage(error.message || 'Could not delete product.');
      return { ok: false, message: error.message };
    } finally {
      setBusyProductId('');
    }
  }

  async function handleTransitionOrder(orderId, action, note = '', settlement = {}) {
    setBusyOrderId(orderId);
    try {
      let result;
      if (action === 'accept') result = await ordersApi.accept(orderId, note);
      else if (action === 'reject') result = await ordersApi.reject(orderId, note);
      else if (action === 'complete') result = await ordersApi.complete(orderId, { note, ...settlement });
      else if (action === 'payment') result = await ordersApi.updatePayment(orderId, { note, ...settlement });
      else if (action === 'cancel') result = await ordersApi.cancel(orderId, note);
      else throw new Error('Invalid order action.');

      const updated = result.order;
      setOrders((prev) => prev.map((order) => order.orderId === orderId ? updated : order));
      void ordersApi.list({ status: 'all' }).then(({ orders: next, counts }) => {
        setOrders(next || []);
        if (counts) { setOrderCounts(counts); setOrdersReady(true); }
      }).catch(() => {});
      void refreshProducts();
      if (updated.settlement?.synced && ['complete', 'payment'].includes(action)) {
        try {
          const { customers: freshCustomers } = await khataApi.getDashboard();
          setCustomers(freshCustomers);
          showSyncMessage('Order and customer ledger updated.');
        } catch {
          showSyncMessage('Payment saved to ledger. Reload to see the updated balance.');
        }
      } else {
        showSyncMessage(`Order ${orderId} marked as ${updated.status}`);
      }
      return true;
    } catch (error) {
      if (error.code === 'KHATA_SYNC_PENDING') {
        if (error.order) {
          setOrders((prev) => prev.map((order) => order.orderId === orderId ? error.order : order));
          setOrderFilter('completed');
        }
        void refreshOrders();
      }
      if (error.code === 'RECONFIRMATION_REQUIRED') {
        void refreshOrders();
        void refreshProducts();
      }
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
    <LanguageProvider>
      <a className="skip-link" href="#main-content">
        {translate('english', 'skipToKhata')}
      </a>

      <div className="app-shell">
        <Sidebar
          shop={shop}
          activeView={activeView}
          onSelectView={handleSelectView}
          customerCount={customers.length}
          pendingOrderCount={OPEN_ORDER_STATUSES.reduce((n, status) => n + (orderCounts[status] || 0), 0)}
          lowStockAlertCount={
            (inventorySummary.lowStockCount || 0) + (inventorySummary.outOfStockCount || 0)
          }
          reminderCount={reminderCount}
          demandCount={demandCount}
          privateShop={privateShop}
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
            ledgerReady={ledgerReady}
            isLoading={isLoading}
          />

          <main className="main-content" id="main-content">
            {!isLoading && syncMessage && <div className="sync-banner" role="status">{syncMessage}</div>}
            {activeView === 'overview' && (
              <OverviewView
                customers={customers}
                allTransactions={allTransactions}
                orders={orders}
                orderCounts={orderCounts}
                selectedCustomer={selectedCustomer}
                searchQuery={searchQuery}
                onClearSearch={() => setSearchQuery('')}
                onSelectCustomerHisaab={handleSelectCustomerHisaab}
                onAddEntry={handleAddEntry}
                onOpenReminder={handleOpenReminder}
                onOpenCustomerModal={() => setCustomerModalOpen(true)}
                onOpenEntryWithType={(type) => setEntryModalState({ open: true, type })}
                onNavigate={handleSelectView}
                inventorySummary={inventorySummary}
                ledgerReady={ledgerReady}
                ordersReady={ordersReady}
                privateShop={privateShop}
                inventoryReady={inventoryReady}
                sampleWorkspace={sampleWorkspace}
              />
            )}

            {activeView === 'customers' && (
              <CustomersView
                customers={customers}
                filter={custFilter}
                privateShop={privateShop}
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
                onViewCustomerHisaab={handleSelectCustomerHisaab}
              />
            )}

            {activeView === 'payments' && <PaymentsView />}

            {activeView === 'income-calendar' && <IncomeCalendar transactions={allTransactions} ready={ledgerReady} />}

            {activeView === 'inventory' && (
              <InventoryView
                products={products}
                summary={inventorySummary}
                categories={productCategories}
                searchQuery={searchQuery}
                loading={productsLoading}
                busyId={busyProductId}
                onRefresh={refreshProducts}
                onSaveProduct={handleSaveProduct}
                onAdjustStock={handleAdjustStock}
                onToggleProduct={handleToggleProduct}
                onDeleteProduct={handleDeleteProduct}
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
                privateShop={privateShop}
                customers={customers}
                onViewCustomerHisaab={handleSelectCustomerHisaab}
                sampleWorkspace={sampleWorkspace}
              />
            )}

            {activeView === 'product-demand' && <ProductDemandView
              onProductAdded={refreshProducts}
              onDemandChanged={() => fetch('/api/product-demand').then((res) => res.ok ? res.json() : null)
                .then((data) => { if (Array.isArray(data?.products)) setDemandCount(data.products.length); }).catch(() => {})}
            />}

            {activeView === 'reminders' && (
              <RemindersView
                privateShop={privateShop}
                customers={customers}
                searchQuery={searchQuery}
                onOpenReminder={handleOpenReminder}
              />
            )}

            {activeView === 'settings' && (
              <SettingsView
                shop={shop}
                onSaveShop={handleSaveShop}
                sampleWorkspace={sampleWorkspace}
              />
            )}
          </main>
        </div>
      </div>

      <CustomerModal
        isOpen={customerModalOpen}
        sampleWorkspace={sampleWorkspace}
        onClose={() => setCustomerModalOpen(false)}
        onCreateCustomer={handleCreateCustomer}
      />

      <EntryModal
        isOpen={entryModalState.open}
        sampleWorkspace={sampleWorkspace}
        initialType={entryModalState.type}
        customers={customers}
        selectedCustomerId={selectedCustomerId}
        onClose={() => setEntryModalState((prev) => ({ ...prev, open: false }))}
        onSaveEntry={handleAddEntry}
      />

      <CustomerLedgerModal
        isOpen={ledgerModalOpen}
        customer={selectedCustomer}
        privateShop={privateShop}
        onClose={() => setLedgerModalOpen(false)}
        onAddEntry={handleAddEntry}
        onOpenReminder={handleOpenReminder}
      />

      <ReminderModal
        customer={reminderCustomer}
        shop={shop}
        privateShop={privateShop}
        onPreview={khataApi.previewTelegramReminder}
        onSend={(customerId, message) => khataApi.sendTelegramReminder(customerId, message)}
        onClose={() => setReminderCustomer(null)}
      />
      <NewOrderAlert order={orderAlerts[0]} remaining={orderAlerts.length}
        onDismiss={() => setOrderAlerts((previous) => previous.slice(1))}
        onView={() => { setOrderAlerts((previous) => previous.slice(1)); handleSelectView('orders', 'pending'); }} />
      <WebsiteAssistant onTransitionOrder={handleTransitionOrder} busyOrderId={busyOrderId} privateShop={privateShop} />
    </LanguageProvider>
  );
}
