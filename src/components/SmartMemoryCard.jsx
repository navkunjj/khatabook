import { useState } from 'react';

const CATEGORY_OPTIONS = [
  { value: 'reminder', label: 'Reminder Rule' },
  { value: 'business-rule', label: 'Business Rule' },
  { value: 'report', label: 'Daily Report' },
  { value: 'preference', label: 'General Preference' },
];

export function SmartMemoryCard({
  memoryState,
  loading,
  onSaveMemory,
  onAskMemory,
  onDeleteMemory,
}) {
  const [note, setNote] = useState('');
  const [category, setCategory] = useState('reminder');
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState('');

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [assistResult, setAssistResult] = useState(null);
  const [assistError, setAssistError] = useState('');

  const [deletingId, setDeletingId] = useState(null);

  const { connected, configured, space, briefing, memories = [], message } = memoryState;
  const statusLabel = loading
    ? 'Connecting…'
    : connected
    ? 'Geniffy Connected'
    : configured
    ? 'Geniffy Offline'
    : 'Not Configured';

  async function handleSave(e) {
    e.preventDefault();
    const clean = note.trim();
    if (clean.length < 3) {
      setSaveFeedback('Enter at least 3 characters (e.g. "Write reminders in polite Hinglish").');
      return;
    }
    setSaving(true);
    setSaveFeedback('');
    const result = await onSaveMemory(clean, category);
    setSaving(false);
    if (result.ok) {
      setNote('');
      setSaveFeedback('Saved to Geniffy memory.');
    } else {
      setSaveFeedback(result.message || 'Could not save preference.');
    }
  }

  async function handleAsk(e) {
    e.preventDefault();
    const clean = question.trim();
    if (clean.length < 2) {
      setAssistError('Enter a question to check your saved shopkeeper memory.');
      return;
    }
    setAsking(true);
    setAssistError('');
    const result = await onAskMemory(clean);
    setAsking(false);
    if (result.ok) {
      setAssistResult(result.data);
    } else {
      setAssistResult(null);
      setAssistError(result.message || 'Could not query Geniffy.');
    }
  }

  async function handleDelete(id) {
    setDeletingId(id);
    const result = await onDeleteMemory(id);
    setDeletingId(null);
    if (!result.ok) {
      setSaveFeedback(result.message || 'Could not delete memory.');
    }
  }

  return (
    <section className="card memory-card" aria-labelledby="smart-memory-heading">
      <div className="card-head">
        <div>
          <h2 className="card-title" id="smart-memory-heading">
            Smart Shopkeeper Memory
          </h2>
          <p className="card-sub">
            Remember store rules &amp; reminder preferences across sessions
            {space ? ` · Space: ${space}` : ''}
          </p>
        </div>
        <span
          className={`memory-status ${
            connected ? 'memory-status--ok' : 'memory-status--off'
          }`}
        >
          {statusLabel}
        </span>
      </div>

      {!loading && !connected && message && (
        <div className="memory-notice" role="status">
          {message}
        </div>
      )}

      {briefing && (
        <div className="memory-briefing">
          <div className="memory-section-label">Session Briefing</div>
          <p className="memory-briefing-text">{briefing}</p>
        </div>
      )}

      <form className="memory-form" onSubmit={handleSave} noValidate>
        <div className="memory-form-row">
          <div className="field">
            <label className="sr-only" htmlFor="memory-input">
              Shopkeeper preference or instruction
            </label>
            <input
              id="memory-input"
              type="text"
              placeholder='e.g. "Always write WhatsApp reminders in polite Hinglish"'
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                if (saveFeedback) setSaveFeedback('');
              }}
              disabled={saving}
            />
          </div>
          <div className="field">
            <label className="sr-only" htmlFor="memory-category">
              Preference category
            </label>
            <select
              id="memory-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              disabled={saving}
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <button
            className="btn btn--primary btn--sm"
            type="submit"
            disabled={saving || !connected}
          >
            {saving ? 'Saving…' : 'Remember'}
          </button>
        </div>
        <div className="memory-helper-row">
          <span className="memory-hint">
            Store preferences &amp; rules only (no customer phone numbers or balances).
          </span>
          {saveFeedback && (
            <span className="memory-feedback" role="status">
              {saveFeedback}
            </span>
          )}
        </div>
      </form>

      <form className="memory-ask-form" onSubmit={handleAsk} noValidate>
        <div className="memory-ask-row">
          <div className="field">
            <label className="sr-only" htmlFor="memory-ask-input">
              Ask using remembered shopkeeper preferences
            </label>
            <input
              id="memory-ask-input"
              type="text"
              placeholder='Ask memory (e.g. "How should I send payment reminders?")'
              value={question}
              onChange={(e) => {
                setQuestion(e.target.value);
                if (assistError) setAssistError('');
              }}
              disabled={asking}
            />
          </div>
          <button
            className="btn btn--secondary btn--sm"
            type="submit"
            disabled={asking || !connected}
          >
            {asking ? 'Checking…' : 'Ask'}
          </button>
        </div>
        {assistError && (
          <p className="form-error" role="alert">
            {assistError}
          </p>
        )}
      </form>

      {assistResult && (
        <div className="memory-answer" role="region" aria-label="Assistant answer">
          <div className="memory-section-label">Grounded Answer</div>
          <p className="memory-answer-text">
            {assistResult.answer ||
              assistResult.message ||
              'Nothing stored in Geniffy supports an answer to this yet.'}
          </p>
          {assistResult.memories?.length > 0 && (
            <ul className="memory-sources" role="list">
              {assistResult.memories.map((m) => (
                <li key={`src-${m.id}`} className="memory-source-pill">
                  {m.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="memory-list-wrap">
        <div className="memory-list-head">
          <span className="memory-section-label">Remembered Preferences</span>
          <span className="num memory-count">{memories.length}</span>
        </div>

        {loading ? (
          <div className="empty-box">
            <p>Loading remembered preferences…</p>
          </div>
        ) : memories.length > 0 ? (
          <ul className="memory-list" role="list">
            {memories.map((mem) => (
              <li className="memory-item" key={mem.id}>
                <div className="memory-item-body">
                  <span className="memory-item-text">{mem.text}</span>
                  {mem.kind && <span className="memory-kind-tag">{mem.kind}</span>}
                </div>
                <button
                  type="button"
                  className="link-btn memory-delete-btn"
                  disabled={deletingId === mem.id}
                  onClick={() => handleDelete(mem.id)}
                >
                  {deletingId === mem.id ? 'Deleting…' : 'Forget'}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="empty-box">
            <p>
              {connected
                ? 'No preferences saved yet. Add a reminder style or store rule above.'
                : 'No remembered preferences loaded.'}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
