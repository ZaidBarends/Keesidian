/** Minimal moment.js-compatible date formatter (enough for daily-notes / template formats). */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
function ordinal(n: number): string {
  const v = n % 100; if (v >= 11 && v <= 13) return n + 'th';
  return n + (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
}
export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - y0.getTime()) / 86400000 + 1) / 7);
}
export function formatDate(d: Date, fmt = 'YYYY-MM-DD'): string {
  const re = /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DDDD|DDD|DD|Do|D|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|SSS|A|a|ZZ|Z|WW|W|Q|X|x/g;
  const h12 = d.getHours() % 12 || 12;
  return fmt.replace(re, (m, esc) => {
    if (esc !== undefined) return esc;
    switch (m) {
      case 'YYYY': return String(d.getFullYear());
      case 'YY': return pad(d.getFullYear() % 100);
      case 'MMMM': return MONTHS[d.getMonth()];
      case 'MMM': return MONTHS[d.getMonth()].slice(0, 3);
      case 'MM': return pad(d.getMonth() + 1);
      case 'M': return String(d.getMonth() + 1);
      case 'DDDD': { const s = new Date(d.getFullYear(), 0, 0); return pad(Math.floor((d.getTime() - s.getTime()) / 86400000), 3); }
      case 'DDD': { const s = new Date(d.getFullYear(), 0, 0); return String(Math.floor((d.getTime() - s.getTime()) / 86400000)); }
      case 'DD': return pad(d.getDate());
      case 'Do': return ordinal(d.getDate());
      case 'D': return String(d.getDate());
      case 'dddd': return DAYS[d.getDay()];
      case 'ddd': return DAYS[d.getDay()].slice(0, 3);
      case 'dd': return DAYS[d.getDay()].slice(0, 2);
      case 'd': return String(d.getDay());
      case 'HH': return pad(d.getHours());
      case 'H': return String(d.getHours());
      case 'hh': return pad(h12);
      case 'h': return String(h12);
      case 'mm': return pad(d.getMinutes());
      case 'm': return String(d.getMinutes());
      case 'ss': return pad(d.getSeconds());
      case 's': return String(d.getSeconds());
      case 'SSS': return pad(d.getMilliseconds(), 3);
      case 'A': return d.getHours() < 12 ? 'AM' : 'PM';
      case 'a': return d.getHours() < 12 ? 'am' : 'pm';
      case 'ZZ': case 'Z': { const o = -d.getTimezoneOffset(); const s = o >= 0 ? '+' : '-'; const a = Math.abs(o); return s + pad(Math.floor(a / 60)) + (m === 'Z' ? ':' : '') + pad(a % 60); }
      case 'WW': return pad(isoWeek(d));
      case 'W': return String(isoWeek(d));
      case 'Q': return String(Math.floor(d.getMonth() / 3) + 1);
      case 'X': return String(Math.floor(d.getTime() / 1000));
      case 'x': return String(d.getTime());
    }
    return m;
  });
}
