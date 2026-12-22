const TTL_SECONDS = 30 * 24 * 60 * 60;

export interface Proposal {
  title: string;
  text: string;
}

export interface SavedProposal {
  id: string;
  status: 'pending';
  expires_at: string;
}

/**
 * Stores a proposal for a human to review later. Nothing in this Worker reads proposals back:
 * search only sees src/memories.ts, so a pending proposal cannot leak into an answer.
 */
export async function saveProposal(kv: KVNamespace, proposal: Proposal): Promise<SavedProposal> {
  const now = Date.now();
  const id = crypto.randomUUID();
  const record = { ...proposal, status: 'pending', proposed_at: new Date(now).toISOString() };
  await kv.put(`proposal:${id}`, JSON.stringify(record), { expirationTtl: TTL_SECONDS });
  return { id, status: 'pending', expires_at: new Date(now + TTL_SECONDS * 1000).toISOString() };
}
