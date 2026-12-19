import { useEffect, useMemo, useState } from 'react';
import { fmtINR } from '../data/initialKhata';
import { indiaBusinessDate, formatIndiaDateTime } from '../utils/businessTime';
import { dailyReceipts } from '../utils/dashboardTotals';
import './income-calendar.css';

const money = (paise) => `${paise < 0 ? '−' : ''}${fmtINR(paise / 100)}`;
const pad = (value) => String(value).padStart(2, '0');
const dayKey = (year, month, day) => `${year}-${pad(month + 1)}-${pad(day)}`;
const dateLabel = (day) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

export default function IncomeCalendar({ transactions, ready }) {
  const [today, setToday] = useState(() => indiaBusinessDate(new Date()));
  const [selected, setSelected] = useState(today);
  const [month, setMonth] = useState(() => today.slice(0, 7));
  useEffect(() => {
    const refresh = () => setToday(indiaBusinessDate(new Date()));
    const timer = window.setInterval(refresh, 10000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  const days = useMemo(() => dailyReceipts(transactions), [transactions]);
  const [year, monthNumber] = month.split('-').map(Number);
  const monthIndex = monthNumber - 1;
  const firstDay = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const numberOfDays = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, monthIndex, 1)));
  const monthlyTotal = Object.entries(days).reduce((sum, [date, value]) => date.startsWith(`${month}-`) ? sum + value.totalPaise : sum, 0);
  const chosen = days[selected] || { totalPaise: 0, cashPaise: 0, upiPaise: 0, unknownPaise: 0, transactions: [] };

  function moveMonth(offset) {
    const date = new Date(Date.UTC(year, monthIndex + offset, 1));
    setMonth(`${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`);
    setSelected(dayKey(date.getUTCFullYear(), date.getUTCMonth(), 1));
  }
  function goToday() { setMonth(today.slice(0, 7)); setSelected(today); }

  return <section className="income-view" aria-labelledby="income-title">
    <header className="income-heading"><div><h1 id="income-title">Income Calendar</h1><p>See payments received each day, in India time.</p></div><button className="btn btn--secondary btn--sm" type="button" onClick={goToday}>Today</button></header>
    {!ready ? <p role="status">Loading income records…</p> : <>
      <div className="income-layout">
        <section className="income-calendar" aria-label="Monthly income calendar">
          <div className="income-month"><button type="button" aria-label="Previous month" onClick={() => moveMonth(-1)}>‹</button><div><h2>{monthLabel}</h2><span>Month received: {money(monthlyTotal)}</span></div><button type="button" aria-label="Next month" onClick={() => moveMonth(1)}>›</button></div>
          <div className="income-grid income-weekdays" aria-hidden="true">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => <span key={day}>{day}</span>)}</div>
          <div className="income-grid">{Array.from({ length: firstDay }, (_, index) => <span key={`empty-${index}`} />)}
            {Array.from({ length: numberOfDays }, (_, index) => {
              const date = dayKey(year, monthIndex, index + 1);
              const total = days[date]?.totalPaise || 0;
              return <button type="button" key={date} className={`income-day${selected === date ? ' income-day--selected' : ''}${today === date ? ' income-day--today' : ''}`} aria-pressed={selected === date} aria-label={`${dateLabel(date)}, received ${money(total)}${today === date ? ', today' : ''}`} onClick={() => setSelected(date)}><span>{index + 1}</span><small>{total ? money(total) : '—'}</small></button>;
            })}
          </div>
        </section>
        <section className="income-detail" aria-live="polite"><p className="income-eyebrow">{selected === today ? 'TODAY' : 'DAILY RECORD'}</p><h2>{dateLabel(selected)}</h2><span className="income-detail-label">Total received</span><strong className="income-total">{money(chosen.totalPaise)}</strong><div className="income-breakdown"><div><span>Cash</span><b>{money(chosen.cashPaise)}</b></div><div><span>UPI</span><b>{money(chosen.upiPaise)}</b></div><div><span>Not recorded</span><b>{money(chosen.unknownPaise)}</b></div></div><h3>Payment activity</h3>
          {chosen.transactions.length ? <ul className="income-activity">{chosen.transactions.map((tx, index) => <li key={`${tx.customerId || ''}:${tx.id || index}`}><div><b>{tx.customerName || 'Customer'}</b><small>{formatIndiaDateTime(tx.ts)} · {tx.paymentMethod === 'cash' ? 'Cash' : tx.paymentMethod === 'upi' ? 'UPI' : 'Not recorded'}</small></div><strong>{money(tx.amountPaise)}</strong></li>)}</ul> : <p className="income-empty">No payments recorded on this date.</p>}
        </section>
      </div><p className="income-note">Income means payments received, including payment corrections. Credit given and opening balances are not counted. Previous records remain saved.</p>
    </>}
  </section>;
}
