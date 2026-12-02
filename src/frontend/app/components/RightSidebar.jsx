import { formatCents } from '../money';
import SettlementHistory from './SettlementHistory';
import DeletedExpenses from './DeletedExpenses';

const BG_COLORS = ['#fce7ee', '#e8f3ff', '#f1eafc', '#e6f8f3', '#fff4e5'];

const STATUS_CLASS = {
  'owes you': 'positive',
  'you owe': 'negative',
  'settled up': 'settled',
};

// balances come from GET /api/groups/:id, relative to the signed-in user.
export default function RightSidebar({ balances = [], settlements, onManageGroup, groupId, currentUser, onExpensesChanged }) {
  return (
    <aside className="right" aria-label="Group balances">
      {onManageGroup && (
        <button type="button" className="teal" onClick={onManageGroup}
          style={{width:'100%', display:'flex', alignItems:'center', justifyContent:'center', gap:8, marginBottom:8, padding:'12px 16px'}}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/><circle cx="12" cy="12" r="7"/></svg>
          Group settings
        </button>
      )}
      {groupId && onExpensesChanged && <DeletedExpenses key={`${groupId}-${currentUser}`} groupId={groupId} currentUser={currentUser} onChanged={onExpensesChanged} />}
      <h3>Group balances</h3>
      <div id="sideBalances">
        {balances.length === 0 ? (
          <p className="hint">No other members in this group.</p>
        ) : (
          balances.map((balance, index) => (
            <div key={balance.name} className="balanceentry">
              <span
                className="avatar"
                style={{ background: BG_COLORS[index % BG_COLORS.length] }}
                aria-hidden="true"
              >
                {balance.name.charAt(0)}
              </span>
              <span>
                {balance.name}
                <b className={STATUS_CLASS[balance.status] || 'settled'}>
                  {balance.status} {formatCents(balance.cents)}
                </b>
              </span>
            </div>
          ))
        )}
      </div>
      {settlements && <div style={{marginTop: 20, borderTop: "1px solid #e5e7eb", paddingTop: 12, minWidth: 0}}>
        <SettlementHistory settlements={settlements} />
      </div>}
      <div className="tip">
        All balances here are simulated. Expenses are saved only after you confirm them.
      </div>
    </aside>
  );
}
