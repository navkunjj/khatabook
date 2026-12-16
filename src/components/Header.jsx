import { CloseIcon, MenuIcon, SearchIcon } from './Icons';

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
  syncMessage,
}) {
  const firstName = shop.ownerName.trim().split(/\s+/)[0] || 'Ramesh';

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="icon-btn mobile-menu-btn"
          type="button"
          id="mobile-menu-btn"
          aria-label={sidebarOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={String(sidebarOpen)}
          aria-controls="app-sidebar"
          onClick={onToggleSidebar}
        >
          <MenuIcon />
        </button>
        <div className="header-greeting">
          <span className="header-shop">{shop.shopName}</span>
          <span className="header-welcome">Namaste, {firstName} ji · {syncMessage ? 'Syncing' : 'MongoDB connected'}</span>
        </div>
      </div>

      <div className="topbar-right">
        <div className="search-field">
          <SearchIcon />
          <label className="sr-only" htmlFor="customer-search">
            Search customer by name or phone
          </label>
          <input
            ref={searchInputRef}
            id="customer-search"
            type="search"
            placeholder="Search customer…"
            autoComplete="off"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          {searchQuery.length > 0 && (
            <button
              className="search-clear"
              type="button"
              aria-label="Clear search"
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
            + Add Customer
          </button>
          <button className="btn btn--primary" type="button" onClick={onOpenEntryModal}>
            + Add Entry
          </button>
        </div>
      </div>
    </header>
  );
}
