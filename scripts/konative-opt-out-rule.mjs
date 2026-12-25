/**
 * The one place that decides what a Listmonk opt-out covers (KON-56).
 *
 * RULE (agent-proposed, the Desk has not ruled on it): leaving ANY Konative list means no
 * Konative email at all. This Listmonk is Konative's own sender (its only enabled server
 * sends as gokonative.com, see docs/operations/konative-sending-stack.md), so every list in
 * it counts as a Konative list, including one added or renamed later.
 *
 * To change what an unsubscribe covers, change `listsAnOptOutCovers` and nothing else: to
 * make it per-list, return only the entry for `listId`; if another venture ever shares this
 * Listmonk, filter its lists out here.
 */
function listsAnOptOutCovers(subscriber, _listId) {
  return subscriber.lists;
}

/** Why this Listmonk record means "do not email about `listId`", or null. */
export function optOutReason(subscriber, listId) {
  if (subscriber.status !== 'enabled') return `subscriber_${subscriber.status}`;
  const left = listsAnOptOutCovers(subscriber, listId).some((l) => l.subscription_status === 'unsubscribed');
  return left ? 'unsubscribed' : null;
}

/**
 * Index opt-outs by address and by Twenty person, so an opt-out still counts after the
 * person's primary address changes in Twenty.
 * @returns {(who: { email: string, personId?: string }) => string | null} reason, or null
 */
export function indexOptOuts(subscribers, listId) {
  const byEmail = new Map();
  const byPerson = new Map();
  for (const s of subscribers) {
    const reason = optOutReason(s, listId);
    if (!reason) continue;
    byEmail.set(s.email, reason);
    if (s.attribs?.twenty_person_id) byPerson.set(s.attribs.twenty_person_id, reason);
  }
  return ({ email, personId }) => byEmail.get(email) ?? byPerson.get(personId) ?? null;
}
