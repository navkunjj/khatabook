import { useEffect, useRef, useState } from 'react';
import video from '../assets/assistant.mp4';
import './website-assistant.css';

const welcome = 'Namaste! Main aapka shop assistant hoon. Aaj ki sales, customer details ya stock ke baare mein poochhiye.';
async function request(path, body) {
  const response = await fetch(`/api/assistant/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Assistant se connection nahi ho paaya.');
  return data;
}

export default function WebsiteAssistant() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([{ role: 'assistant', text: welcome }]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastRead, setLastRead] = useState('');
  const conversationId = useRef(null);
  if (!conversationId.current) {
    try {
      conversationId.current = localStorage.getItem('khatabook-assistant-conversation') || globalThis.crypto.randomUUID();
      localStorage.setItem('khatabook-assistant-conversation', conversationId.current);
    } catch { conversationId.current = globalThis.crypto?.randomUUID?.() || `chat-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
  }
  const bottom = useRef(null);
  const field = useRef(null);
  useEffect(() => { if (open) { bottom.current?.scrollIntoView({ block: 'nearest' }); field.current?.focus(); } }, [open]);
  useEffect(() => { if (open) bottom.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [messages, busy, open]);

  async function send(text) {
    const message = text.trim();
    if (!message || busy) return;
    const history = [];
    for (let i = 0; i < messages.length - 1; i++) {
      if (messages[i].role === 'user' && messages[i + 1].role === 'assistant' && !messages[i + 1].confirmation) history.push({ message: messages[i].text, reply: messages[i + 1].text });
    }
    setMessages(previous => [...previous, { role: 'user', text: message }]); setInput(''); setBusy(true);
    try {
      const data = await request('chat', { message, history: history.slice(-10), lastRead, conversationId: conversationId.current });
      if (data.lastRead) setLastRead(data.lastRead);
      setMessages(previous => [...previous, { role: 'assistant', text: data.reply, confirmation: data.confirmation, changeConfirmation: data.changeConfirmation }]);
    } catch (error) { setMessages(previous => [...previous, { role: 'assistant', text: error.message }]); }
    finally { setBusy(false); }
  }

  async function confirm(id, action, changeConfirmation = false) {
    if (busy) return;
    setBusy(true);
    try {
      const data = await request('confirm', { id, action, changeConfirmation, conversationId: conversationId.current });
      if (action === 'confirm') window.dispatchEvent(new Event('khatabook-assistant-update'));
      setMessages(previous => [...previous.map(item => item.confirmation === id ? { ...item, confirmation: null } : item), { role: 'assistant', text: data.reply }]);
    } catch (error) { setMessages(previous => [...previous, { role: 'assistant', text: error.message }]); }
    finally { setBusy(false); }
  }

  return <div className="assistant-widget">
    {open && <section className="assistant-panel" aria-label="Shop assistant chat">
      <header className="assistant-header"><span className="assistant-header-avatar"><video src={video} autoPlay muted loop playsInline aria-hidden="true" /></span><div><h2>Shop Assistant <span>✦</span></h2><p>Here to help with your shop</p></div><button type="button" className="assistant-header-close" onClick={() => setOpen(false)} aria-label="Close assistant">×</button></header>
      <div className="assistant-messages" aria-live="polite"><div className="assistant-day">YOUR SHOP ASSISTANT</div>{messages.map((message, index) => <div key={index} className={`assistant-message assistant-message--${message.role}`}><div className="assistant-bubble">{message.text}</div>{message.confirmation && <div className="assistant-confirm"><button type="button" disabled={busy} onClick={() => confirm(message.confirmation, 'cancel', message.changeConfirmation)}>Cancel</button><button type="button" disabled={busy} onClick={() => confirm(message.confirmation, 'confirm', message.changeConfirmation)}>Confirm change</button></div>}</div>)}{busy && <div className="assistant-message assistant-message--assistant"><div className="assistant-bubble assistant-thinking"><span /><span /><span /><span className="sr-only">Thinking</span></div></div>}<div ref={bottom} /></div>
      <form className="assistant-input" onSubmit={event => { event.preventDefault(); void send(input); }}><input ref={field} value={input} onChange={event => setInput(event.target.value)} maxLength={900} placeholder="Ask anything about your shop..." aria-label="Message the shop assistant" /><button type="submit" disabled={busy || !input.trim()} aria-label="Send message"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z" /></svg></button></form>
      <div className="assistant-footer">Your shop, one conversation away ✦</div>
    </section>}
    <button className={`assistant-launcher${open ? ' assistant-launcher--open' : ''}`} type="button" onClick={() => setOpen(value => !value)} aria-label={open ? 'Close shop assistant' : 'Open shop assistant'} aria-expanded={open}>
      <video src={video} autoPlay muted loop playsInline aria-hidden="true" /><span className="assistant-online" />
    </button>
  </div>;
}
