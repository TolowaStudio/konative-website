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
 * Every address that belongs to the same Twenty person as this address or person id, so an
 * opt-out under one of them counts against all of them.
 *
 * @typedef {(who: { email: string, personId?: string }) => string[]} AddressesFor
 * @param {{ personId: string, emails: string[] }[]} people
 * @returns {AddressesFor}
 */
export function createAddressBook(people) {
  const byEmail = new Map();
  const byPerson = new Map();
  const add = (map, key, emails) => map.set(key, new Set([...(map.get(key) ?? []), ...emails]));
  for (const { personId, emails } of people) {
    add(byPerson, personId, emails);
    for (const email of emails) add(byEmail, email, emails);
  }
  return ({ email, personId }) => [
    ...new Set([email, ...(byEmail.get(email) ?? []), ...(byPerson.get(personId) ?? [])]),
  ];
}

/** For a caller with no Twenty data: a person is known only by the address in hand. */
export const onlyThisAddress = ({ email }) => [email];

/**
 * Index opt-outs by address and by Twenty person. An opt-out under any address in
 * `addressesFor` counts, and one tagged with the person id still counts after Twenty has
 * dropped the old address.
 * @returns {(who: { email: string, personId?: string }) => string | null} reason, or null
 */
export function indexOptOuts(subscribers, listId, addressesFor = onlyThisAddress) {
  const byEmail = new Map();
  const byPerson = new Map();
  for (const s of subscribers) {
    const reason = optOutReason(s, listId);
    if (!reason) continue;
    byEmail.set(s.email, reason);
    if (s.attribs?.twenty_person_id) byPerson.set(s.attribs.twenty_person_id, reason);
  }
  return (who) => {
    const address = addressesFor(who).find((email) => byEmail.has(email));
    return byEmail.get(address) ?? byPerson.get(who.personId) ?? null;
  };
}
