/* The page asked for before signing in (#/signin?next=#/…), the only place its rule is written: a page of this app, named the way its
   links are, and not the sign-in pages themselves. Anything else is '': another site (https:, //), a script (javascript:), '#//…'. */
export const pageAfter = (next) => { const n = String(next ?? ''); return /^#\/(?!\/)[\w/?=&%.-]*$/.test(n) && !/^#\/sign(in|up)/.test(n) ? n : ''; };
