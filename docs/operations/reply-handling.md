# Reply handling rule (KON-10)

Applies to replies from prospects to Konative outreach or to inbound-path notifications.

1. **Positive reply** (interest, asks for a call, asks for pricing or scope): set the Twenty opportunity stage to **REPLIED** and open a Plane card for Jeramey labeled `needs:jeramey` that links the Twenty opportunity and quotes the reply. First line of the card: the exact decision needed.
2. **Negative or unsubscribe**: record it in Twenty and add the person to suppression (see the shared Twenty suppression check, KON-47). No further outreach.
3. **Ambiguous or out-of-office**: no stage change; note on the opportunity.
4. **Never auto-reply to a prospect.** Every outbound reply is human-approved. Automation may only move the Twenty stage, create the internal card and notify the internal inbox (deals@ via Brevo).
5. Bookings (Cal.com `BOOKING_CREATED`) already land at stage **MEETING**; a later reply never moves a record backwards.

Testing uses internal TEST identities only (for example a `@tolowa.studio` address), deleted afterwards.
