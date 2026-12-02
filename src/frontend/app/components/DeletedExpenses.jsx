import { useState } from 'react';
import { fetchDeletedExpenses, restoreExpense } from '../api';
import { formatCents } from '../money';
import './ExpenseDetailsModal.css';

export default function DeletedExpenses({ groupId, currentUser, onChanged }) {
  const [open, setOpen] = useState(false);
  const [confirmItem, setConfirmItem] = useState(null);
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setBusy(true);
    setError('');
    try { setItems(await fetchDeletedExpenses(groupId)); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function restore(item) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await restoreExpense(groupId, item.id);
      setItems(previous => previous.filter(e => e.id !== item.id));
      setConfirmItem(null);
      await onChanged();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return (
    <div>
      <button type="button" aria-haspopup="dialog" onClick={() => { setOpen(true); load(); }} style={{width:"100%", display:"flex", alignItems:"center", justifyContent:"center", gap:8, padding:"11px 16px", marginBottom:20, border:"1px solid #1db99b", borderRadius:6, color:"#138c76", background:"#fff", fontWeight:600, cursor:"pointer"}}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg> Deleted expenses
      </button>
      {open && !confirmItem && <div className="modalback open expense-detail-overlay" onMouseDown={e => { if (e.target === e.currentTarget && !busy) setOpen(false); }}>
        <div className="modal expense-detail-modal" role="dialog" aria-modal="true" aria-label="Deleted expenses" onKeyDown={e => { if(e.key === "Escape" && !busy) setOpen(false); }}>
          <div className="modalhead"><span>Deleted expenses</span><button type="button" className="close" aria-label="Close" autoFocus disabled={busy} onClick={() => setOpen(false)}>×</button></div>
          <div className="modalbody expense-detail-body">
            <p className="expense-muted">Recover expenses deleted from this group.</p>
        {error && <p role="alert">{error}</p>}
        {busy && <p>Loading...</p>}
        {!busy && !items.length && <p>No deleted expenses.</p>}
        {items.map(item => <div key={item.id} style={{ padding: '10px 0' }}>
          <strong>{item.description} — {formatCents(item.totalCents)}</strong>
          <p>Deleted by {item.deleted_by} · {item.deleted_at} UTC</p>
          {item.createdBy === currentUser && <button type="button" className="teal" disabled={busy} onClick={() => { setError(''); setConfirmItem(item); }}>Restore</button>}
        </div>)}
          </div>
        </div>
      </div>}
      {confirmItem && <div className="modalback open expense-detail-overlay" onMouseDown={e => { if (e.target === e.currentTarget && !busy) setConfirmItem(null); }}>
        <div className="modal expense-detail-modal" role="dialog" aria-modal="true" aria-label="Restore expense" onKeyDown={e => { if (e.key === 'Escape' && !busy) setConfirmItem(null); }}>
          <div className="modalhead"><span>Restore expense</span><button className="close" type="button" aria-label="Close" disabled={busy} onClick={() => setConfirmItem(null)}>×</button></div>
          <div className="modalbody expense-detail-body">
            <h3 className="expense-detail-title">Restore this expense?</h3>
            <div className="expense-detail-total"><span>{confirmItem.description}</span><strong>{formatCents(confirmItem.totalCents)}</strong></div>
            <p style={{lineHeight:1.6, margin:'16px 0'}}>This expense will return to the active group expenses and everyone's balances will be recalculated. Recorded settlements will remain unchanged.</p>
            {error && <p role="alert" className="expense-error">{error}</p>}
            <div className="manualbuttons expense-popup-actions"><button type="button" className="secondary" autoFocus disabled={busy} onClick={() => setConfirmItem(null)}>Cancel</button><button type="button" className="primary" disabled={busy} onClick={() => restore(confirmItem)}>{busy ? 'Restoring...' : 'Restore expense'}</button></div>
          </div>
        </div>
      </div>}
    </div>
  );
}
