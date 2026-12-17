const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

export function fmtINR(val) {
  return `₹${inr.format(Math.abs(val))}`;
}

export function getOwnerInitials(name) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'RS';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export const INITIAL_SHOP = {
  shopName: 'Sharma Kirana Store',
  ownerName: 'Ramesh Sharma',
  city: 'Sector 14, Gurugram',
  upi: 'sharmakirana@upi',
  reminderLanguage: 'hinglish',
  reminderTone: 'polite',
  reminderLength: 'standard',
};

export const INITIAL_CUSTOMERS = [];
