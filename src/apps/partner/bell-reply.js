/** a reply typed in the shop's bell (shop-bell.js), sent as the inbox sends one: the text itself, and nothing is said to be sent until the server has it. held: what this
    form keeps between presses; the same text pressed again after no answer goes with the same key, so it is one message. The sample data keeps the message itself */
export async function sendFromBell({ store, held, threadId, text, newKey }) {
  if (!store.remote) return store.shopReply(threadId, { id: `s${Date.now()}`, text, time: new Date().toISOString() });
  if (held.text !== text) { held.text = text; held.key = newKey(); }
  return store.shopReply(threadId, text, held.key);
}
