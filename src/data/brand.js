/* The site's name, in one place: the three web apps, the server (emails, SMS, PDF, passkeys) and the pages for Google all
   read it from here. To rename the site, change this line (and the few files that cannot import it: the list is in
   brand.test.js, which fails when one of them says another name).

   In a text:  T('ติดต่อทีมงาน {brand} ทางอีเมล')  — translate() fills {brand} by itself
   elsewhere:  `ทีมงาน ${BRAND}`                   — Thai text keeps a space before and after the name

   Not the name people see, and never renamed with it: the repo, the database, the localStorage keys and the
   X-ChouNgang-… headers of the PMS. */
export const BRAND = 'KickRent';
