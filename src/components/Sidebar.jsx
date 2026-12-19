import {
  BellIcon,
  BookIcon,
  HomeIcon,
  InventoryIcon,
  OrdersIcon,
  SettingsIcon,
  TransferIcon,
  UsersIcon,
} from './Icons';
import { getOwnerInitials } from '../data/initialKhata';
import { useI18n } from '../utils/i18n.jsx';

export function Sidebar({
  shop,
  activeView,
  onSelectView,
  customerCount,
  pendingOrderCount,
  lowStockAlertCount,
  reminderCount,
  demandCount = 0,
  privateShop = false,
  open,
  onClose,
}) {
  const { t } = useI18n();
  const navItems = [
    { id: 'overview', label: t('navOverview'), icon: <HomeIcon /> },
    { id: 'customers', label: t('navCustomers'), icon: <UsersIcon />, count: customerCount },
    { id: 'transactions', label: t('navTransactions'), icon: <TransferIcon /> },
    { id: 'payments', label: 'Payments', icon: <TransferIcon /> },
    { id: 'income-calendar', label: 'Income Calendar', icon: <TransferIcon /> },
    {
      id: 'inventory',
      label: t('navInventory'),
      icon: <InventoryIcon />,
      count: lowStockAlertCount > 0 ? lowStockAlertCount : undefined,
      alert: lowStockAlertCount > 0,
    },
    {
      id: 'orders',
      label: t('navOrders'),
      icon: <OrdersIcon />,
      count: pendingOrderCount,
      alert: pendingOrderCount > 0,
    },
    { id: 'product-demand', label: t('navProductDemand'), icon: <InventoryIcon />, count: demandCount || undefined, alert: demandCount > 0 },
    { id: 'reminders', label: t('navReminders'), icon: <BellIcon />, count: reminderCount, alert: true },
    { id: 'settings', label: t('navSettings'), icon: <SettingsIcon /> },
  ];
  const groups = [
    { label: 'OVERVIEW', ids: ['overview'] },
    { label: 'HISAAB', ids: ['customers', 'transactions', 'payments', 'income-calendar'] },
    { label: 'SHOP', ids: ['inventory', 'orders', 'product-demand'] },
    { label: 'MANAGE', ids: ['reminders', 'settings'] },
  ];

  return (
    <>
      <aside className="sidebar" id="app-sidebar" data-open={String(open)} aria-label={t('mainNavLabel')}>
        <div className="sidebar-top">
          <a
            className="brand"
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              onSelectView('overview');
            }}
          >
            <span className="brand-mark" aria-hidden="true">
              <BookIcon />
            </span>
            <span className="brand-name">Khatabook</span>
          </a>

          <div className="shop-badge">
            <span className="shop-badge-avatar" aria-hidden="true">{(shop.shopName || 'S').trim().charAt(0).toUpperCase()}</span>
            <div className="shop-badge-info"><div className="shop-name">{shop.shopName}</div>
            <div className="shop-sub">{shop.city || t('shopOwner')}</div></div>
          </div>
        </div>

        <nav className="sidebar-nav">
          {groups.map((group) => <div className="nav-group" key={group.label}>
          <div className="nav-section-label">{group.label}</div>
          <ul className="nav-list" role="list">
            {navItems.filter((item) => group.ids.includes(item.id)).map((item) => (
              <li key={item.id}>
                <button
                  className="nav-item"
                  type="button"
                  aria-current={activeView === item.id ? 'page' : undefined}
                  onClick={() => onSelectView(item.id)}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.count !== undefined && (
                    <span className={`nav-count ${item.alert ? 'nav-count--alert' : ''}`}>
                      {item.count}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          </div>)}
        </nav>

        <div className="sidebar-foot">
          <div className="owner-pill">
            <span className="owner-avatar" aria-hidden="true">
              {getOwnerInitials(shop.ownerName)}
            </span>
            <div className="owner-meta">
              <span className="owner-name">{shop.ownerName}</span>
              <span className="owner-role">{t('shopOwner')}</span>
            </div>
          </div>
        </div>
      </aside>

      <div className="sidebar-scrim" hidden={!open} onClick={onClose} />
    </>
  );
}
