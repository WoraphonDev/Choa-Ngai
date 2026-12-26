/* The English terms of use and privacy policy: a translation of the Thai documents in legal.js, section for section.
   When the Thai text changes, change this too (the sections keep the same order and numbers). Same DRAFT status:
   the lawyer who reads the Thai reads this as well, and decides whether the Thai text prevails (the note below). */
import { BRAND } from '../../../ui.js';

/** co(key, blank) and who() fill in the company or a highlighted blank; payments: does the site take payment at booking; manyPlans: is more than one kind of price sold */
export const englishDocs = ({ co, who, payments, manyPlans, recordsYears, keepDays }) => ({
  terms: {
    title: 'Terms of use',
    sub: `The agreement between you and ${BRAND} when you search for and book a rental`,
    sections: [
      ['Who we are', [
        `${BRAND} is run by ${who()} ("we"). It is a website where you can search for, compare and book motorbike rentals from rental shops in Thailand.`,
        `We only arrange the booking. <b>We do not rent out bikes ourselves.</b> When you book, the rental contract is between you and the rental shop. The shop is responsible for the bike, its condition, insurance and handing it over.`,
      ]],
      ['Your account', [
        'You sign in with a code sent by email or SMS, or with a passkey. We do not use passwords. Please keep your email, phone and devices secure. Bookings made from your account are treated as made by you.',
        'You must be 18 or older and give details that match your ID card or passport, because the shop checks them at pick-up.',
        'You can close your account at any time under My account › Privacy.',
      ]],
      ['Bookings', [
        'A booking is complete when the website shows a booking number and we send you a confirmation email. The total shown before you confirm is the price you pay, including the booking fee, any discounts and the extras you chose.',
        'You pay us a booking fee once per booking, when you book. We always show it as an amount before you confirm, with payment charges included. You pay the rental directly to the shop. The booking fee is not part of the rental or the deposit.',
        'Each shop has house rules (such as the deposit, accepted licences and delivery), shown on the shop page before you book. By booking you accept that shop\'s house rules.',
        'The PIN in your confirmation email proves who you are at pick-up. Don\'t share it with anyone except the shop you booked with.',
        'Trips and activities (such as snorkelling or island boat trips) are run by the shop that sells them. The contract is between you and the organiser, and you pay the organiser on the day. You can cancel free of charge until the time shown on the booking page. If the organiser closes a departure (for example because of the weather), your booking for it is cancelled at no cost and we email you the reason.',
      ]],
      ['Payment', [
        payments
          ? (manyPlans ? 'The booking fee is paid when you book, through our payment provider. The rental is paid at the shop at pick-up on flexible plans, and when you book on special price plans.'
            : 'The booking fee is paid when you book, through our payment provider. The rental is paid at the shop at pick-up.')
          : 'The booking fee is paid when you book, by card or PromptPay on the payment provider\'s page, and the booking is confirmed once we receive it. The rental is paid at the shop at pick-up (cash, bank transfer or PromptPay, directly to the shop). We do not collect rental payments on the shop\'s behalf.',
        'You enter your card details with the payment provider directly. We never see or keep your card number.',
        ['list', [
          'A payment that comes in after the time to pay: we confirm the booking if it is only a little late and the bikes are still free. If not, we refund it in full.',
          'Paying more than once: we use one payment for the booking and refund the rest in full.',
          'Refunds: we refund the way you paid. If that is no longer possible, for example more than 60 days after you paid, our team transfers the full amount to the bank account you add on your booking page. The account must be in the name on the booking. When you receive it depends on how you paid and on your bank.',
        ]],
        'The shop may take a deposit at pick-up under its house rules and return it when you bring the bike back in the same condition.',
      ]],
      ['Cancelling, changing dates and not showing up', [
        'You can cancel or change dates under My bookings. The conditions depend on the plan you chose and are always shown on the booking page before you confirm:',
        ['list', [
          'Cancelling before the time the shop sets, which the site shows you before you confirm the booking: no fee, and the booking fee is refunded in full.',
          'Cancelling after that: the booking fee is not refunded. The shop charges no cancellation fee (bookings made before this condition keep the terms they were booked with, as shown on the booking page).',
          'The shop cannot provide the bike: you can move to another shop at no extra booking fee, with the better of the two shops\' free cancellation times, or cancel and have the booking fee refunded in full. If you have not chosen by the pick-up time, the system cancels the booking and the booking fee is refunded in full.',
          'Changing dates: possible when a bike is available on the new dates. The price is recalculated for the new dates and shown to you before you confirm. If the booking fee goes down and you paid by card, we refund the difference to your card, up to 3 times per booking. If the difference cannot be refunded by itself, for example when you paid with PromptPay, you can cancel and book again or, without fewer rental days, choose to change now without a refund of the difference.',
          'Not picking up the bike without cancelling: the shop can record a no-show once the set time after pick-up has passed, and the booking fee is not refunded.',
        ]],
      ]],
      ['Pick-up day and during the rental', [
        'Bring your ID card or passport and a motorbike licence valid in Thailand (a Thai licence, or an International Driving Permit with category A issued in your country, together with your original licence). The shop may refuse to hand over the bike without a valid licence.',
        'Always wear a helmet, as the law requires, and follow the traffic rules. Fines, damage and fuel during the rental are governed by the contract you sign with the shop at pick-up.',
        'Cover and insurance come from the shop and the plan you chose. See the details on the shop page and in the shop\'s rental contract.',
      ]],
      ['Reviews', [
        'You can write a review only after you return the bike, one review per booking. Write about your real experience, without abusive language, other people\'s personal details or advertising. We may hide reviews that break these rules. Shops can reply to reviews but cannot edit or delete them.',
      ]],
      ['What you must not do', [
        ['list', [
          'Book for someone else without their permission, or book with no intention of picking up the bike.',
          'Use software to scrape data from the website, or interfere with how the system works.',
          'Use messages to shops for anything not related to the rental.',
        ]],
        'We may suspend accounts that break these terms.',
      ]],
      ['Our liability', [
        'We take care that shop details, prices and availability are accurate as the shops report them, but we are not responsible for the shops\' actions or the condition of the bikes, which are the shop\'s responsibility under the rental contract. If you have a problem with a shop, tell us and we will help sort it out.',
        '<mark class="cn-legal__blank">[Limits of liability under the law: to be set by the lawyer]</mark>',
      ]],
      ['Changes and governing law', [
        'We may update these terms from time to time. Bookings already made follow the terms in force on the day of booking. These terms are governed by Thai law.',
      ]],
      ['Contact us', [`Email ${co('email', 'customer service email')} · Phone ${co('phone', 'phone number')}, or send a message from the Help page.`]],
    ],
  },
  privacy: {
    title: 'Privacy policy',
    sub: 'What data we keep, what we use it for, who sees it and your rights under the PDPA',
    sections: [
      ['Data controller', [
        `${who()} is the data controller under Thailand's Personal Data Protection Act B.E. 2562 (2019) (PDPA). You can contact our data protection officer at ${co('dpoEmail', 'data protection officer (DPO) email')}.`,
      ]],
      ['The data we keep', [
        ['list', [
          '<b>Account:</b> email, phone number, first and last name, display name, country, licence type, language and email settings.',
          '<b>Bookings:</b> shop, dates and times, bikes or trips, the number of people on a trip, prices, the rider details entered when booking, the address for delivery and special requests (the PIN is kept only as a one-way hash).',
          '<b>Paying the booking fee:</b> the amount, how and when you paid, the payment provider\'s reference numbers, and refunds.',
          '<b>Tax invoice (only if you ask for one):</b> the buyer\'s name, tax ID (for a person, the national ID number, which is optional), address and the email for the document.',
        '<b>An account for your refund (only when our team has to transfer it):</b> the account name, the bank and the account number, and for an account abroad the SWIFT code and the holder\'s address. The number is stored encrypted. Only the admins who make the transfer can see it in full, and every time one opens it is recorded. Shops do not see it.',
          '<b>Messages and reviews:</b> the messages between you and shops, and the reviews you write.',
          '<b>Sign-ins:</b> device and browser, IP address and times of use, to keep your account secure (see them and sign out under My account › Security).',
        ]],
        'We never see or keep the number of the card you pay with, and we do not keep copies of renters\' ID cards, passports or licences (the shop checks the originals at pick-up).',
        '<b>For shops that apply to join:</b> we keep the documents sent with the application (the owner\'s ID card, the business registration or company certificate, and the bikes\' insurance if any) in storage with no public link, and use them only to check the shop. Location and camera details are removed from photos before they are stored, and every time our team opens one is logged.',
      ]],
      ['What we use it for', [
        ['list', [
          '<b>To perform our contract with you:</b> create bookings, send the details to the shop, send confirmation emails, change dates, cancel and remind you before pick-up.',
          '<b>Legitimate interests:</b> prevent fake bookings and unauthorised access to accounts, fix problems and improve the service.',
          '<b>Legal obligations:</b> keep accounting and tax records, and answer requests from government authorities as the law requires.',
          '<b>Consent:</b> send news and deals, only if you turn them on. You can withdraw at any time under My account › Email notifications.',
        ]],
      ]],
      ['Who sees your data', [
        ['list', [
          '<b>The shop you book with, and the organiser of a trip you book:</b> your name, phone number, email, country, licence type and the details of that booking. A shop only sees bookings made with it. If the shop has connected its own fleet system (PMS), the booking details, including the rider\'s name, are sent to that system too.',
          '<b>Tax invoice:</b> the owner and managers of the shop you book with see the details you enter, to issue the document. Its other staff do not.',
          '<b>Our team:</b> only people given access, who sign in to the back office with a passkey, see bookings, reviews and questions on shop pages, to look after travellers and shops. The back office has no access to the chat messages between you and a shop, and every change is logged with its reason.',
          '<b>Our service providers:</b> email delivery (Resend), SMS (when enabled), sign-in with Google or LINE (only if you choose it) and <mark class="cn-legal__blank">[server and database provider]</mark>, who use the data only to provide their service to us.',
          '<b>The payment provider:</b> <mark class="cn-legal__blank">[payment provider]</mark>. We send the amount, the booking number, a reference for the payment and the time to pay by. For a refund, we send the amount and the reference of that payment. We do not send your name, phone number or email. What you enter on the payment page goes to that provider directly.',
          '<b>Government authorities:</b> when the law requires it.',
        ]],
        'Some providers keep data outside Thailand (such as the email service). We send only what is needed and choose providers with data protection standards that meet the PDPA. We do not sell your data.',
      ]],
      ['How long we keep it', [
        ['list', [
          'Account data: until you close your account.',
          `Bookings: ${recordsYears} years after the rental, as accounting and tax records, even after you close your account (no longer linked to it).`,
          'Tax invoice details: deleted at once when you choose not to have one, or 90 days after you cancel the booking or return the bike, if the shop has not issued it · an issued document is kept as long as the booking.',
        'Account number for a refund: kept in full for 180 days after the transfer or after the account is no longer used, then only the last 4 digits.',
          'Sign-in codes: deleted once used or expired · Sign-ins on each device: expire on their own or when you sign out.',
          `Documents a shop sends when applying: deleted within ${keepDays} days after our team approves or turns down the application.`,
        ]],
      ]],
      ['Your rights', [
        ['list', [
          'Get a copy of your data: download it at once under My account › Privacy.',
          'Correct your data: under My account › Personal details.',
          'Delete your data and close your account: under My account › Privacy.',
          'Withdraw consent, object, or ask us to restrict the use of your data: contact our data protection officer.',
          'Complain to the Personal Data Protection Committee (PDPC) of Thailand.',
        ]],
      ]],
      ['Cookies and data in your browser', [
        'We use only necessary cookies: a sign-in cookie that keeps you signed in, and browser storage (localStorage) that remembers your search and the bikes you picked while booking.',
        'We do not currently use advertising or third-party analytics cookies. If we do in future, we will ask for your consent first.',
      ]],
      ['Security', [
        'Data travels over encrypted connections. The database limits each account to its own data and each shop to its own bookings. We do not use passwords, and we keep PINs as a one-way hash.',
      ]],
      ['Changes to this policy', ['If we make important changes to this policy, we will tell you by email or on the website before they take effect.']],
    ],
  },
});
