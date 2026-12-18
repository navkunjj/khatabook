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
  const navItems = [
    { id: 'overview', label: 'Overview', icon: <HomeIcon /> },
    { id: 'customers', label: 'Customers', icon: <UsersIcon />, count: customerCount },
    { id: 'transactions', label: 'Transactions', icon: <TransferIcon /> },
    {
      id: 'inventory',
      label: 'Inventory & Products',
      icon: <InventoryIcon />,
      count: lowStockAlertCount > 0 ? lowStockAlertCount : undefined,
      alert: lowStockAlertCount > 0,
    },
    {
      id: 'orders',
      label: 'Order Requests',
      icon: <OrdersIcon />,
      count: pendingOrderCount,
      alert: pendingOrderCount > 0,
    },
    { id: 'product-demand', label: 'Product Demand', icon: <InventoryIcon />, count: demandCount || undefined, alert: demandCount > 0 },
    { id: 'reminders', label: 'Telegram Reminders', icon: <BellIcon />, count: reminderCount, alert: true },
    { id: 'settings', label: 'Settings', icon: <SettingsIcon /> },
  ];

  return (
    <>
      <aside className="sidebar" id="app-sidebar" data-open={String(open)} aria-label="Main navigation">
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
            <div className="shop-name">{shop.shopName}</div>
            <div className="shop-sub">{shop.city}</div>
          </div>
        </div>

        <nav className="sidebar-nav">
          <ul className="nav-list" role="list">
            {navItems.map((item) => (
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
        </nav>

        <div className="sidebar-foot">
          <div className="owner-pill">
            <span className="owner-avatar" aria-hidden="true">
              {getOwnerInitials(shop.ownerName)}
            </span>
            <div className="owner-meta">
              <span className="owner-name">{shop.ownerName}</span>
              <span className="owner-role">Shop Owner</span>
            </div>
          </div>
        </div>
      </aside>

      <div className="sidebar-scrim" hidden={!open} onClick={onClose} />
    </>
  );
}
