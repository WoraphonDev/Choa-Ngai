/* Which address the API and the back office listen on. In production (the container behind Caddy, deploy/) every
   address, so the proxy can reach it over the Docker network. Anywhere else only this computer: with DEV_LOGIN=1
   anyone on the same Wi-Fi could otherwise sign in as any account, back office included (pentest round 2, S5).
   HOST=<address> picks another; one beyond this computer is refused while DEV_LOGIN is on. */
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

export function listenHost(env = process.env) {
  const host = env.HOST || (env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
  if (env.DEV_LOGIN === '1' && !LOOPBACK.has(host)) throw new Error(`DEV_LOGIN=1 signs anyone in as any account: it only listens on this computer, not HOST=${host}`);
  return host;
}
