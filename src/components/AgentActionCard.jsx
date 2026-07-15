export default function AgentActionCard({ action, busy, onConfirm, onCancel }) {
  return (
    <div className="agent-confirmation" role="alert">
      <div className="agent-confirmation__eyebrow">Confirmation required</div>
      <div className="agent-confirmation__title">{action.title}</div>
      <div className="agent-confirmation__message">{action.message}</div>
      <div className="agent-confirmation__actions">
        <button type="button" className="agent-button agent-button--danger" onClick={onConfirm} disabled={busy}>
          {busy ? "Working…" : "Confirm"}
        </button>
        <button type="button" className="agent-button agent-button--ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}
