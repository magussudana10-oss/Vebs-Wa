const TIME_ZONE = "Asia/Jakarta";
function pad(n) { return String(n).padStart(2, "0"); }
export function jakartaToday(now = new Date()) {
 const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map(x => [x.type, x.value]));
 return `${p.year}-${p.month}-${p.day}`;
}
const WEEKDAY_MODES = Object.freeze({monday:{index:0},tuesday:{index:1},wednesday:{index:2},thursday:{index:3},friday:{index:4}});
function addIsoDays(iso, days) { const [y,m,d]=iso.split("-").map(Number); const date=new Date(Date.UTC(y,m-1,d+days)); return `${date.getUTCFullYear()}-${pad(date.getUTCMonth()+1)}-${pad(date.getUTCDate())}`; }
export function jakartaWeekdayDate(mode, now = new Date()) { const weekday=WEEKDAY_MODES[String(mode||"").toLowerCase()]; if(!weekday) throw new Error(`Mode hari tidak dikenal: ${mode}`); const today=jakartaToday(now); const [y,m,d]=today.split("-").map(Number); const day=new Date(Date.UTC(y,m-1,d)).getUTCDay(); return addIsoDays(addIsoDays(today,-((day+6)%7)),weekday.index); }
