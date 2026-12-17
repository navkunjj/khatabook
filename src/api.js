const API_ROOT = '/api';

async function request(path, options = {}) {
  const response = await fetch(`${API_ROOT}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || 'Could not save your changes.');
  return payload;
}

export const khataApi = {
  getDashboard: () => request('/dashboard'),
  createCustomer: (customer) => request('/customers', { method: 'POST', body: JSON.stringify(customer) }),
  addEntry: (customerId, entry) =>
    request(`/customers/${customerId}/entries`, { method: 'POST', body: JSON.stringify(entry) }),
  updateShop: (shop) => request('/shop', { method: 'PUT', body: JSON.stringify(shop) }),
};

export const memoryApi = {
  getSession: () => request('/memory/session'),
  getContext: (purpose) => request(`/memory/context/${encodeURIComponent(purpose)}`),
  save: (text, category = 'preference') =>
    request('/memory', { method: 'POST', body: JSON.stringify({ text, category }) }),
  assist: (question) =>
    request('/memory/assist', { method: 'POST', body: JSON.stringify({ question }) }),
  remove: (id) => request(`/memory/${id}`, { method: 'DELETE' }),
};
