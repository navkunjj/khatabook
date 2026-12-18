import { createContext, createElement, useContext, useEffect } from 'react';

export const UI_LANGUAGES = ['english'];

export function normalizeUiLanguage() {
  return 'english';
}

const TRANSLATIONS = {
  english: {
    skipToKhata: 'Skip to ledger',
    // Sidebar
    mainNavLabel: 'Main navigation',
    navOverview: 'Overview',
    navCustomers: 'Customers',
    navTransactions: 'Transactions',
    navInventory: 'Inventory & Products',
    navOrders: 'Order Requests',
    navProductDemand: 'Product Demand',
    navReminders: 'Telegram Reminders',
    navSettings: 'Settings',
    shopOwner: 'Shop Owner',

    // Header
    openMenu: 'Open menu',
    closeMenu: 'Close menu',
    loadingLedger: 'Loading ledger',
    ledgerUnavailable: 'Ledger unavailable',
    searchCustomerAria: 'Search customer by name or phone',
    searchCustomersPlaceholder: 'Search customers',
    clearSearch: 'Clear search',
    addCustomerBtn: '+ Add Customer',
    addEntryBtn: '+ Add Entry',

    // Dashboard Summary
    shopOverview: 'Shop overview',
    collectionsAria: "Today's collections and outstanding balances",
    paymentsTodayAria: "Today's payments",
    totalReceivedToday: 'Total received today',
    cash: 'Cash',
    upi: 'UPI',
    unmarked: 'Unmarked',
    openOrders: 'Open orders',
    openOrderQueueAction: 'Open order queue',
    lenaHai: 'To Receive',
    denaHai: 'To Pay',
    viewReceivablesAction: 'View receivables',
    viewPayablesAction: 'View payables',
    accountSingle: 'account',
    accountPlural: 'accounts',
    orderQueue: 'Order queue',
    allOpenOrders: 'All open orders',
    ordersByStageAria: 'Orders by stage',
    stageAwaitingCustomer: 'Awaiting customer',
    stageNeedsApproval: 'Needs approval',
    stageReadyToComplete: 'Ready to complete',
    nextOrdersAria: 'Next orders',
    noOpenOrders: 'No open orders.',
    stockWatch: 'Stock watch',
    outOfStock: 'Out of stock',
    runningLow: 'Running low',
    activeProducts: 'Active products',
    manageInventory: 'Manage inventory',

    // Overview & Quick Actions
    shopOverviewAria: 'Shop overview',
    quickActionsAria: 'Quick actions',
    receivePayment: 'Receive Payment',
    giveUdhaar: 'Give Credit',
    addCustomer: 'Add Customer',
    telegramReminder: 'Telegram Reminder',
    recentCustomers: 'Recent Customers',
    viewAll: 'View all',
    noCustomersYet: 'No customers yet. Add your first customer to start tracking credit.',
    noCustomersMatchedSearch: 'No customer matched your search.',
    showAllCustomers: 'Show all customers',
    recentTransactions: 'Recent Transactions',
    noTransactionsYet: 'No transactions recorded yet.',
    udhaar: 'Credit',
    jama: 'Payment',

    // Customers View
    allCustomersAria: 'All customers',
    customersTitle: 'Customers',
    customersSubtitle: 'All customers and suppliers in your ledger.',
    lenaTitle: 'To Receive · Outstanding Credit',
    lenaSubtitle: 'Customers who still owe the shop.',
    denaTitle: 'To Pay · Shop Payables',
    denaSubtitle: 'Accounts the shop owes, including customer advances.',
    filterAll: 'All',
    filterLena: 'To Receive',
    filterDena: 'To Pay',
    filterSettled: 'Settled',
    filterTelegram: 'Telegram',
    noCustomersFilter: 'No customers match this filter.',

    // Customer Row & Ledger
    settled: 'Settled',
    lastPrefix: 'Last:',
    ordersCountLabel: 'Orders:',
    viewHisaab: 'View Ledger',
    previewTelegramReminder: 'Preview Telegram Reminder',
    telegramNotLinked: 'Telegram not linked',
    customerHisaab: 'Customer Ledger',
    totalCreditLabel: 'Total Credit',
    totalPaymentsLabel: 'Total Payments',
    netBalanceLabel: 'Net Balance',
    noCustomerSelected: 'No customer selected. Add a customer to record credit or payments.',
    noPhoneProvided: 'No phone provided',
    telegramLinked: 'Telegram linked',
    udhaarDiyaBtn: '+ Credit Given',
    paymentMilaBtn: '+ Payment Received',
    giveUdhaarTo: 'Give Credit to {name}',
    receivePaymentFrom: 'Receive Payment from {name}',
    cancel: 'Cancel',
    amountPlaceholder: 'Amount (₹)',
    notePlaceholder: 'Note (e.g. Rice, Lentils, Milk)',
    paymentMethodLabel: 'Payment method',
    notRecorded: 'Not recorded',
    saveEntry: 'Save Entry',
    invalidAmountErr: 'Enter a valid ₹ amount.',
    saveEntryErr: 'Could not save this entry. Please try again.',
    transactionHistory: 'Transaction History',
    entrySingle: 'entry',
    entryPlural: 'entries',
    telegramOrderHistory: 'Telegram Order History',
    orderSingle: 'order',
    orderPlural: 'orders',
    itemSingle: 'item',
    itemPlural: 'items',
    statusLabel: 'Status',

    // Transactions View
    allTransactionsAria: 'All transactions',
    transactionsTitle: 'Transactions',
    transactionsSubtitle: 'Complete log of credit given and payments received',
    filterUdhaarGiven: 'Credit Given',
    filterPaymentReceived: 'Payment Received',
    colCustomer: 'Customer',
    colType: 'Type',
    colNote: 'Note',
    colDateTime: 'Date & Time',
    colAmount: 'Amount',
    colLedger: 'Ledger',
    noTransactionsFilter: 'No transactions match this filter.',

    // Reminders View
    paymentRemindersAria: 'Payment reminders',
    remindersTitle: 'Telegram Reminders',
    remindersSubtitle: 'Send payment reminders through your bot to linked customers.',
    noPendingBalances: 'No pending balances right now. All accounts are settled.',

    // Settings View
    shopSettingsAria: 'Shop settings',
    settingsTitle: 'Shop Settings',
    settingsSubtitle: 'Update your store details and Telegram reminder message',
    settingsReadOnlyNotice: 'Settings are read-only here.',
    langEnglish: 'English',
    langHinglish: 'Hinglish',
    langHindi: 'Hindi',
    shopNameLabel: 'Shop name',
    ownerNameLabel: 'Shopkeeper name',
    reminderLanguageLabel: 'Reminder message language',
    reminderToneLabel: 'Reminder tone',
    tonePolite: 'Polite',
    toneFriendly: 'Friendly',
    toneFormal: 'Formal',
    reminderLengthLabel: 'Reminder length',
    lengthStandard: 'Standard',
    lengthShort: 'Short',
    marketAreaLabel: 'Market / Area',
    upiIdLabel: 'UPI ID (for reminders)',
    saveShopDetails: 'Save Shop Details',
    shopSavedMsg: 'Shop details saved to MongoDB.',
    shopSaveErr: 'Could not save shop details. Please try again.',

    // Inventory View
    inventoryAria: 'Inventory and products',
    inventoryTitle: 'Inventory & Products',
    inventorySubtitle: 'Manage selling prices, stock units, and availability for Telegram order quotations',
    refresh: 'Refresh',
    addProductBtn: '+ Add Product',
    invActiveProducts: 'Active Products',
    invOutOfListed: 'Out of {count} listed',
    invTotalStock: 'Total Stock',
    invAvailableReserved: 'Available {available} · Reserved {reserved}',
    invLowStockProducts: 'Low-Stock Products',
    invAtOrBelowThreshold: 'At or below threshold',
    invOutOfStock: 'Out of Stock',
    invUpdatedPrefix: 'Updated: {name}',
    invNoUpdatesYet: 'No updates yet',
    invStockAlert: 'Stock alert: {out} out-of-stock and {low} low-stock product(s) need restocking.',
    viewAlerts: 'View alerts',
    filterActive: 'Active',
    filterLowStock: 'Low Stock',
    filterOutOfStock: 'Out of Stock',
    filterInactive: 'Inactive',
    allCategories: 'All categories',
    loadingInventory: 'Loading inventory…',
    colProduct: 'Product',
    colPriceUnit: 'Price / Unit',
    colTotal: 'Total',
    colReserved: 'Reserved',
    colAvailable: 'Available',
    colSold: 'Sold',
    colThreshold: 'Threshold',
    colStatus: 'Status',
    colActions: 'Actions',
    soldTodayCaption: 'Today: {qty}',
    reservedStockCaption: 'Reserved: {qty}',
    invStatusUnavailable: 'Unavailable',
    invStatusOut: 'Out of Stock',
    invStatusLow: 'Low Stock',
    invStatusOk: 'In Stock',
    edit: 'Edit',
    enable: 'Enable',
    disable: 'Disable',
    delete: 'Delete',
    noProductsFound: 'No products found.',
    noProductsSearch: 'No products found matching your search.',
    addFirstProductHint: 'Add your first product to enable live Telegram quotations.',
    addProductModalTitle: 'Add Product',
    editProductModalTitle: 'Edit {name}',
    productNameLabel: 'Product name',
    categoryLabel: 'Category',
    sellingPriceLabel: 'Selling price (₹ per unit)',
    unitLabel: 'Measurement unit',
    totalStockLabel: 'Total stock ({unit})',
    reservedMinHint: 'Reserved: {qty} {unit} (minimum allowed total)',
    lowStockThresholdLabel: 'Low-stock threshold ({unit})',
    descriptionLabel: 'Description (optional)',
    aliasesLabel: 'Search keywords / aliases (optional, comma-separated)',
    productActiveToggle: 'Available for customer orders (Active)',
    saving: 'Saving…',
    saveChanges: 'Save Changes',
    addProductSubmit: 'Add Product',

    // Orders View
    ordersAria: 'Order requests',
    ordersTitle: 'Order Requests',
    ordersSubtitle: 'Accept orders, record payment at completion, and update the customer ledger automatically.',
    newOrderBtn: '+ New Order',
    tabOpenOrders: 'Open Orders',
    tabAwaitingConfirmation: 'Awaiting Confirmation',
    tabPendingOrders: 'Pending Orders',
    tabAcceptedOrders: 'Accepted Orders',
    tabRejectedOrders: 'Rejected Orders',
    tabCompletedOrders: 'Completed Orders',
    tabCancelled: 'Cancelled',
    statusOpen: 'Open',
    statusAwaitingConfirmation: 'Awaiting Confirmation',
    statusPending: 'Pending',
    statusAccepted: 'Accepted',
    statusRejected: 'Rejected',
    statusCompleted: 'Completed',
    statusCancelled: 'Cancelled',
    statusExpired: 'Expired',
    confNotRequired: 'Direct Entry',
    confPending: 'Pending Customer',
    confConfirmed: 'Customer Confirmed',
    confCancelled: 'Cancelled by Customer',
    confExpired: 'Expired',
    confReconfirm: 'Reconfirmation Sent',
    loadingOrders: 'Loading order requests…',
    colOrder: 'Order',
    colProductsQty: 'Products & quantity',
    colTotalAmount: 'Total',
    colRequestedIst: 'Requested (IST)',
    shopEntrySource: 'Shop entry',
    sourceNotRecorded: 'Source not recorded',
    khataUnavailable: 'Ledger unavailable',
    notLinkedKhata: 'Not linked to a ledger',
    acceptOrder: 'Accept Order',
    rejectOrder: 'Reject Order',
    completeAndRecord: 'Complete & record',
    details: 'Details',
    noOrdersInTab: 'No {status} order requests.',
    noOrdersInTabSearch: 'No {status} order requests matching your search.',
    orderModalTitle: 'Order {orderId}',
    close: 'Close',
    newOrderModalTitle: 'New Order Request',
    createOrderSubmit: 'Create Order Request',
    customerNotesOpt: 'Customer notes (optional)',
    orderedProductsQty: 'Ordered products & quantity',
    addItem: '+ Add item',
    completeOrderBtn: 'Complete order',
    cancelAndRestore: 'Cancel & Restore Stock',
    statusHistory: 'Status History',

    // Product Demand View
    stockDemandTitle: 'Stock demand',
    allRequests: 'All requests',
    loadingDemand: 'Loading stock demand…',
    demandError: "Couldn't load stock demand.",
    tryAgain: 'Try again',
    noDemandYet: 'No requests for unavailable products yet.',
    reasonOutOfStock: 'Out of stock',
    reasonNotStocked: 'Not stocked',
    reasonUnavailable: 'Unavailable',
    highDemand: 'High demand',
    customersLabel: 'Customers',
    requestsLabel: 'Requests',
    lastRequestLabel: 'Last request',

    // Modals
    sampleWorkspaceTitle: 'Shared sample workspace.',
    addNewCustomerTitle: 'Add New Customer',
    customerNameLabel: 'Customer name',
    mobileNumberLabel: 'Mobile number',
    openingBalanceLabel: 'Opening balance (₹)',
    openingBalanceTypeLabel: 'Opening balance type',
    openingUdhaar: 'To Receive (Credit)',
    openingDena: 'To Pay (Advance)',
    addKhataEntryTitle: 'Add Ledger Entry',
    whatHappenedLabel: 'What happened?',
    selectCustomerLabel: 'Select customer',
    noCustomersOption: 'No customers yet',
    itemsOrNoteLabel: 'Items or note',
    telegramReminderTitle: 'Telegram Payment Reminder',
    toLabel: 'To:',
    mustStartBot: 'Customer must start your bot and be linked before you can send a reminder.',
    messagePreviewLabel: 'Message preview',
    checkingBalance: 'Checking the current balance…',
    reminderSentMsg: 'Reminder sent through the Telegram bot.',
    done: 'Done',
    sending: 'Sending…',
    sent: 'Sent',
    sendViaTelegram: 'Send via Telegram',
  },
};

const LanguageContext = createContext({
  lang: 'english',
  isHinglish: false,
  t: (key) => TRANSLATIONS.english[key] || key,
});

export function formatMessage(template, vars = {}) {
  return String(template).replace(/\{(\w+)\}/g, (_m, name) =>
    vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : ''
  );
}

export function formatLedgerText(value) {
  if (!value) return '';
  return String(value)
    .replace(/\bUdhaar given\b/g, 'Credit given')
    .replace(/\bUdhaar added\b/g, 'Credit added')
    .replace(/\bUdhaar\b/g, 'Credit')
    .replace(/\bJama\b/g, 'Payment');
}

export function translate(_lang, key, vars) {
  const raw = TRANSLATIONS.english[key] ?? key;
  return vars ? formatMessage(raw, vars) : raw;
}

export function LanguageProvider({ children }) {
  useEffect(() => {
    document.documentElement.lang = 'en';
    try {
      window.localStorage.removeItem('khatabook_ui_language');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const value = {
    lang: 'english',
    isHinglish: false,
    t: (key, vars) => translate('english', key, vars),
  };

  return createElement(LanguageContext.Provider, { value }, children);
}

export function useI18n() {
  return useContext(LanguageContext);
}
