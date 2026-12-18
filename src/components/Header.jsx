import { CloseIcon, MenuIcon, SearchIcon } from './Icons';
import { useI18n } from '../utils/i18n.jsx';

export function Header({
  shop,
  searchQuery,
  onSearchChange,
  onClearSearch,
  searchInputRef,
  onOpenCustomerModal,
  onOpenEntryModal,
  sidebarOpen,
  onToggleSidebar,
  isLoading,
  ledgerReady,
}) {
  const { t } = useI18n();
  const ledgerStatus = isLoading ? t('loadingLedger') : ledgerReady ? null : t('ledgerUnavailable');

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="icon-btn mobile-menu-btn"
          type="button"
          id="mobile-menu-btn"
          aria-label={sidebarOpen ? t('closeMenu') : t('openMenu')}
          aria-expanded={String(sidebarOpen)}
          aria-controls="app-sidebar"
          onClick={onToggleSidebar}
        >
          <MenuIcon />
        </button>
        <div className="header-greeting">
          <span className="header-shop">{shop.shopName}</span>
          {ledgerStatus && <span className="header-welcome" role="status">{ledgerStatus}</span>}
        </div>
      </div>

      <div className="topbar-right">
        <div className="search-field">
          <SearchIcon />
          <label className="sr-only" htmlFor="customer-search">
            {t('searchCustomerAria')}
          </label>
          <input
            ref={searchInputRef}
            id="customer-search"
            type="search"
            placeholder={t('searchCustomersPlaceholder')}
            autoComplete="off"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          {searchQuery.length > 0 && (
            <button
              className="search-clear"
              type="button"
              aria-label={t('clearSearch')}
              onClick={() => {
                onClearSearch();
                searchInputRef.current?.focus();
              }}
            >
              <CloseIcon size={13} />
            </button>
          )}
        </div>

        <div className="topbar-actions">
          <button className="btn btn--secondary" type="button" onClick={onOpenCustomerModal}>
            {t('addCustomerBtn')}
          </button>
          <button className="btn btn--primary" type="button" onClick={onOpenEntryModal}>
            {t('addEntryBtn')}
          </button>
        </div>
      </div>
    </header>
  );
}
