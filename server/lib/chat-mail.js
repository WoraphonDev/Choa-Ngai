/* The email that a shop wrote in the chat and the traveller has not read it (0118). When it is due is the database's to say
   (msg.mark_guest_mail): ten minutes after the first message nobody read, once, until the chat has been read. Here the
   ones due are taken and their emails queued in one transaction, so a server that stops half way sends nothing and several at it
   take different ones. What it carries is what the bell does: no contact, paid or not, since it stays in the inbox after a
   cancellation. Not to an account that is closed or blocked, has no address, or turned these off (บัญชีของฉัน › อีเมลแจ้งเตือน). */
import { clip } from './shop-bell.js';
import { hideContacts } from './shop-text.js';

const SHOWN = 3;   // the latest of them; the email says how many there are

/** → how many emails were queued. db: a connection, or the transaction this is part of */
export const mailUnread = (db, { batch = 50 } = {}) => {
  const run = async (tx) => {
    const due = await tx`
      select t.id, t.guest_mail_due - interval '10 minutes' as since, t.guest_unread_count as unread, s.slug, s.name_th, s.name_en, u.email, u.language,
             u.archived_at is null and u.email is not null and u.email !~* '\\.invalid$' and u.email_messages
               and not exists (select 1 from core.customer_blocks k where k.user_id = u.id and k.lifted_at is null and k.archived_at is null) as wants
        from msg.threads t join shop.shops s on s.id = t.shop_id join core.users u on u.id = t.customer_id
       where t.guest_mail_due <= now() and t.guest_unread_count > 0 and t.archived_at is null
       order by t.guest_mail_due limit ${batch} for update of t skip locked`;
    let n = 0;
    for (const t of due) {
      await tx`update msg.threads set guest_mail_due = null, guest_mailed_at = ${t.wants ? tx`now()` : null} where id = ${t.id}`;
      if (!t.wants) continue;
      const said = await tx`select body, image_key is not null as picture from msg.messages
        where thread_id = ${t.id} and sender_type = 'shop' and created_at >= ${t.since} order by id desc limit ${t.unread}`;
      if (!said.length) continue;
      const en = t.language === 'en';
      await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.chat_unread', 'msg.threads', ${t.id}, ${tx.json({
        lang: en ? 'en' : 'th', to: t.email, shop: hideContacts((en && t.nameEn) || t.nameTh), slug: t.slug, count: said.length,
        messages: said.slice(0, SHOWN).reverse().map((m) => (m.picture ? { picture: true } : { text: clip(hideContacts(m.body), 300) })) })})`;
      n++;
    }
    return n;
  };
  return db.savepoint ? db.savepoint(run) : db.begin(run);
};
