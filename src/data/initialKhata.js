const inr = new Intl.NumberFormat('en-IN');

export function fmtINR(val) {
  return `₹${inr.format(Math.round(Math.abs(val)))}`;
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

export const INITIAL_CUSTOMERS = [
  {
    id: 'c1',
    name: 'Rahul Kumar',
    phone: '+91 98112 45320',
    balance: 1250,
    lastTx: '15 Dec · Udhaar ₹500',
    history: [
      { id: 't1', date: '15 Dec, 6:40 PM', ts: 202612151840, type: 'udhaar', amount: 500, note: 'Atta, Dal, Oil', isToday: false },
      { id: 't2', date: '14 Dec, 11:15 AM', ts: 202612141115, type: 'jama', amount: 200, note: 'UPI payment', isToday: false },
      { id: 't3', date: '12 Dec, 7:20 PM', ts: 202612121920, type: 'udhaar', amount: 950, note: 'Monthly ration', isToday: false },
    ],
  },
  {
    id: 'c2',
    name: 'Sunita Devi',
    phone: '+91 98714 20811',
    balance: 840,
    lastTx: '16 Dec · Jama ₹300',
    history: [
      { id: 't4', date: '16 Dec, 9:10 AM', ts: 202612160910, type: 'jama', amount: 300, note: 'Cash received', isToday: true },
      { id: 't5', date: '13 Dec, 5:45 PM', ts: 202612131745, type: 'udhaar', amount: 1140, note: 'Milk & groceries', isToday: false },
    ],
  },
  {
    id: 'c3',
    name: 'Amit Verma',
    phone: '+91 99580 11294',
    balance: 2150,
    lastTx: '16 Dec · Udhaar ₹650',
    history: [
      { id: 't6', date: '16 Dec, 11:30 AM', ts: 202612161130, type: 'udhaar', amount: 650, note: 'Tea, Sugar, Ghee', isToday: true },
      { id: 't7', date: '10 Dec, 6:10 PM', ts: 202612101810, type: 'udhaar', amount: 1500, note: 'Dry fruits & rice', isToday: false },
    ],
  },
  {
    id: 'c4',
    name: 'Mohan Dairy Supply',
    phone: '+91 98103 77412',
    balance: -3200,
    lastTx: '14 Dec · Udhaar ₹3,200',
    history: [
      { id: 't8', date: '14 Dec, 7:00 AM', ts: 202612140700, type: 'jama', amount: 3200, note: 'Milk & paneer crates', isToday: false },
    ],
  },
  {
    id: 'c5',
    name: 'Priya Gupta',
    phone: '+91 97172 60934',
    balance: 420,
    lastTx: '16 Dec · Jama ₹400',
    history: [
      { id: 't9', date: '16 Dec, 1:05 PM', ts: 202612161305, type: 'jama', amount: 400, note: 'UPI payment', isToday: true },
      { id: 't10', date: '11 Dec, 4:30 PM', ts: 202612111630, type: 'udhaar', amount: 820, note: 'Biscuits, snacks', isToday: false },
    ],
  },
  {
    id: 'c6',
    name: 'Vikash Yadav',
    phone: '+91 96541 88302',
    balance: 0,
    lastTx: '11 Dec · Jama ₹500',
    history: [
      { id: 't11', date: '11 Dec, 8:00 PM', ts: 202612112000, type: 'jama', amount: 500, note: 'Settled in cash', isToday: false },
      { id: 't12', date: '08 Dec, 3:15 PM', ts: 202612081515, type: 'udhaar', amount: 500, note: 'Cooking oil', isToday: false },
    ],
  },
];
