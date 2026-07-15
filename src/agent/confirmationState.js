export function createConfirmationSnapshot(actionType, state) {
  return {
    id: `confirmation-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    actionType,
    batchId: state.activeBatchId ?? null,
    batchVersion: state.batchVersion ?? 0,
    resultId: state.customResultId ?? null,
    graphVersion: state.graphVersion ?? 0,
    customCodeVersion: state.customCodeVersion ?? 0,
    createdAt: Date.now(),
  };
}

export function isConfirmationStale(snapshot, state) {
  if (!snapshot) return true;
  return snapshot.batchId !== (state.activeBatchId ?? null)
    || snapshot.batchVersion !== (state.batchVersion ?? 0)
    || snapshot.resultId !== (state.customResultId ?? null)
    || snapshot.graphVersion !== (state.graphVersion ?? 0)
    || snapshot.customCodeVersion !== (state.customCodeVersion ?? 0);
}
