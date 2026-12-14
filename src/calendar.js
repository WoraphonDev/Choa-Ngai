/* "เพิ่มลงปฏิทิน" for a booking: one event from pick-up to return, as a Google Calendar link or an .ics file (Apple
   Calendar, Outlook and most others open it). Times are Thai time (+07:00), written in UTC. The PIN is left out on
   purpose: calendars sync to other services and get shared. */
const utc = (date, time) => new Date(`${date}T${time}:00+07:00`).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => `\\${c}`);
/* lines longer than 75 octets are folded (RFC 5545 §3.1), between characters: a Thai letter is 3 octets in UTF-8 */
const enc = new TextEncoder();
function fold(line) {
  const out = []; let cur = '', size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; size = 0; }   // a continuation line starts with a space
    cur += ch; size += n;
  }
  return [...out, cur].join('\r\n ');
}

/** the event for a booking: { title, start: [date, time], end: [date, time], location, details, url } */
export function googleUrl(ev) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: ev.title, dates: `${utc(...ev.start)}/${utc(...ev.end)}`, location: ev.location, details: ev.details });
  return `https://calendar.google.com/calendar/render?${q}`;
}

export function icsFile(ev, uid) {
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ChouNgang//Booking//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${now}`, `DTSTART:${utc(...ev.start)}`, `DTEND:${utc(...ev.end)}`,
    `SUMMARY:${icsText(ev.title)}`, `LOCATION:${icsText(ev.location)}`, `DESCRIPTION:${icsText(ev.details)}`, ...(ev.url ? [`URL:${ev.url}`] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT2H', `DESCRIPTION:${icsText(ev.title)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}

/** save the .ics to the device */
export function downloadIcs(ev, uid, filename) {
  const url = URL.createObjectURL(new Blob([icsFile(ev, uid)], { type: 'text/calendar;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Google Maps directions to a point ([lat, lng]) */
export const directionsUrl = ([lat, lng]) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
