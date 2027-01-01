// Emergency drills. Each one changes something real in the simulation; the outcome follows from the flight.
import { clamp } from './physics.js';
const pick = a => a[Math.random() * a.length | 0];
const soft = s => s.d.touchV < 1.6;
export const SCENARIOS = [
  { id: 'motor1', name: 'אובדן מנוע', sub: 'מנוע אחד נעצר באוויר', alt: 45,
    fire(s) { const i = Math.random() * s.d.n | 0; s.failMotor(i); s.warn('crit', `מנוע ${s.motorName(i)} נעצר`); this.hint = s.d.n === 8 ? 'המנוע השני בזרוע מפצה. חזור הביתה ונחת.' : 'הרחפן מסתובב ויורד. כוון אותו לשטח פנוי ורכך לפני הקרקע.'; },
    judge(s) { const q = s.d.n === 4;
      if (s.d.crashed) return [0, s.d.crashInfo.why === 'ground' || s.d.crashInfo.why === 'flip' ? 'פגעת בקרקע מהר מדי. משוך מעט מעלה בשישה המטרים האחרונים.' : 'פגעת במכשול. הסט קודם לשטח פתוח, ורק אחר כך תתעסק בגובה.'];
      if (s.d.chuteOut) return [2, 'המצנח הציל את הרחפן, אבל אפשר היה גם לנחות איתו. נסה בלי.'];
      if (q) return soft(s) ? [3, 'נחיתה יפה על שלושה מנועים. שמרת על תנועה קטנה וזה מה שעבד.'] : [2, 'נחת בשלום, אבל קצת חזק. התחל לרכך מוקדם יותר.'];
      return s.sc.live < 75 ? [3, 'בדיוק נכון: נחתת מהר, לפני שעוד משהו מתקלקל.'] : [2, `נחת בשלום, אבל נשארת באוויר ${Math.round(s.sc.live)} שניות. אחרי תקלת מנוע נוחתים מיד.`]; } },
  { id: 'motor2', name: 'אובדן שני מנועים', sub: 'התוצאה תלויה ברחפן', alt: 70,
    fire(s) { const n = s.d.n; let a = Math.random() * 4 | 0, b, c = n; if (n === 8) { const same = Math.random() < .4; b = same ? a + 4 : (a + 1 + (Math.random() * 3 | 0)) % 4 + 4; this.kind = same ? 'arm' : 'spread'; } else if (s.d.spec.chute || Math.random() < .5) { b = (a + 1) % 4; this.kind = 'fall'; } else { b = (a + 2) % 4; this.kind = 'opp'; }
      s.failMotor(a); s.failMotor(b); s.warn('crit', 'שני מנועים נעצרו'); this.hint = { arm: 'זרוע שלמה נפלה. הרחפן מסתובב ויורד, כוון לשטח פנוי.', spread: 'עדיין אפשר לטוס. טוס לאט ונחת קרוב.', fall: s.d.spec.chute ? 'אין שליטה. פתח מצנח עכשיו!' : 'אין שליטה. דומם מנועים כדי להקטין נזק.', opp: 'שני מנועים נגדיים עובדים. הנע את הסטיקים בעדינות ורד.' }[this.kind]; this.cutAt = null; },
    judge(s) { const k = this.kind;
      if (k === 'fall' && !s.d.spec.chute) return s.cutUsed ? [3, 'לא היה מה להציל, ודוממת מנועים בזמן. זו הפעולה הנכונה.'] : [1, 'ברחפן קטן שני מנועים סמוכים זו נפילה. דומם מנועים לפני הפגיעה.'];
      if (k === 'fall') return s.d.chuteOut && !(s.d.crashInfo && !s.d.crashInfo.chute) ? [3, `פתחת מצנח בגובה ${Math.round(s.chuteAlt)} מ׳. זו ההחלטה הנכונה.`] : [0, s.d.chuteOut ? 'המצנח נפתח נמוך מדי. ברגע שאין שליטה, פותחים מיד.' : 'כשאין שליטה לא נלחמים בסטיקים. פתח מצנח מיד.'];
      if (s.d.crashed) return [0, k === 'spread' ? 'היו לך מספיק מנועים. טוס לאט ובלי תמרונים חדים.' : 'תנועות גדולות מדי לרחפן פגוע. דחיפות קטנות ותן לו לרדת.'];
      if (s.d.chuteOut) return [2, 'המצנח עבד. שים לב שכאן עוד הייתה שליטה חלקית.'];
      return soft(s) ? [3, 'נחיתה מרשימה עם שני מנועים פחות.'] : [2, 'הצלת אותו. רכך קצת יותר לפני הקרקע.']; } },
  { id: 'gnss', name: 'שיבוש GNSS', sub: 'הלוויינים נעלמים והרחפן נסחף', alt: 38,
    fire(s) { s.jam = 1; s.windBoost = Math.max(s.windBoost, 1.5); s.warn('warn', 'שיבוש GNSS. הלוויינים נעלמים'); this.hint = 'הרחפן נסחף עם הרוח ו-RTH לא זמין. עצור אותו ידנית ורד מתחת ל-8 מ׳.'; this.p0 = [s.d.pos[0], s.d.pos[2]]; this.d6 = 0; },
    tick(s) { if (s.sc.live < 6) this.d6 = Math.hypot(s.d.pos[0] - this.p0[0], s.d.pos[2] - this.p0[1]); },
    judge(s) { if (s.d.crashed) return [0, 'נסחפת למכשול. קודם סטיק נגד הרוח, ורק אחר כך יורדים.']; if (s.d.chuteOut) return [1, 'לא היה צריך מצנח. הרחפן תקין, רק בלי מיקום.']; return this.d6 < 16 ? [3, 'שליטה יציבה בלי GNSS. זיהית את הסחיפה ועצרת אותה מהר.'] : [2, `נחת בשלום, אבל ב-6 השניות הראשונות נסחפת ${Math.round(this.d6)} מ׳. תקן נגד הרוח מיד.`]; } },
  { id: 'compass', name: 'תקלת מצפן', sub: 'הרחפן מסתחרר ועובר ל-ATTI', alt: 38,
    fire(s) { this.cw = Math.random() < .5 ? -1 : 1; this.early = false; s.windBoost = Math.max(s.windBoost, 1.3); s.warn('warn', 'חריגה במצפן'); this.hint = 'החזקת המיקום מתקנת לכיוון הלא נכון. עבור ל-ATTI ועצור ידנית.'; this.p0 = null; this.off = 0; },
    tick(s) { const d = s.d, t = s.sc.live; d.compErr = this.cw * Math.min(2, t * .6); if (d.modeSel > 0 && !d.compassBad) this.early = true;
      if (!d.compassBad && (t > 6 || this.early)) { d.compassBad = true; this.p0 = [d.pos[0], d.pos[2]]; this.t0 = t; this.hint = 'אין החזקת מיקום ואין RTH. תקן נגד הסחיפה ונחת ידנית. המפה לא מדויקת.'; }
      if (this.p0 && t - this.t0 < 6) this.off = Math.hypot(d.pos[0] - this.p0[0], d.pos[2] - this.p0[1]); },
    judge(s) { if (s.d.crashed) return [0, 'התנגשות. עצור קודם את התנועה בסטיק הימני, ורק אחר כך רד.']; if (s.d.chuteOut) return [1, 'לא היה צריך מצנח. ב-ATTI הרחפן עדיין מתייצב לבד.']; return this.early ? [3, 'זיהית את הסחרור ועברת ל-ATTI לפני המערכת. בדיוק נכון.'] : this.off < 22 ? [3, 'עצרת את הסחיפה מהר. בפעם הבאה עבור ל-ATTI בעצמך.'] : [2, 'נחת בשלום. כשהרחפן מסתחרר לבד, עבור מיד ל-ATTI.']; } },
  { id: 'baro', name: 'תקלת חיישן גובה', sub: 'המצערת בידיים שלך, STABILIZE', alt: 35,
    fire(s) { s.d.baroBad = true; this.hint = 'אין החזקת גובה. הזז את המצערת מעט, מצא את נקודת הריחוף ורד לאט.'; },
    judge(s) { if (s.d.crashed) return [0, s.d.crashInfo.why === 'ground' || s.d.crashInfo.why === 'flip' ? 'הגעת לקרקע מהר מדי. הוסף מצערת לפני שהירידה מאיצה.' : 'פגעת במכשול. ייצב קודם את הגובה, ורק אחר כך זוז הצידה.']; if (s.d.chuteOut) return [1, 'המצנח עבד, אבל הרחפן היה תקין. תרגל ירידה איטית עם המצערת.']; return soft(s) ? [3, 'נחיתה רכה עם מצערת ידנית. זה הדבר הקשה באמת.'] : [2, 'נחת בשלום, אבל חזק. הוסף טיפה מצערת במטר האחרון.']; } },
  { id: 'link', name: 'אובדן קשר', sub: 'השלט מתנתק והתמונה קופאת', alt: 32, far: 300,
    fire(s) { s.link = 'weak'; s.warn('warn', 'אות חלש'); this.hint = 'האות נחלש. טפס או התקרב הביתה.'; this.fixed = false; this.lost = false; },
    tick(s) { const t = s.sc.live; if (s.link === 'weak' && t > 7) { s.link = 'lost'; this.lost = true; s.warn('crit', 'אין קשר לרחפן'); this.hint = 'הרחפן יחזור לבד תוך 3 שניות. בדוק את הגובה והמרחק, וחכה.'; this.tl = t; }
      if (s.link === 'lost' && (t - this.tl > 26 || (s.distHome() < 110 && t - this.tl > 8))) { s.link = 'ok'; s.warn('ok', 'הקשר חזר'); this.hint = 'אפשר להשאיר ל-RTH לנחות, או לקחת שליטה ולנחות בעצמך.'; } },
    judge(s) { if (s.d.crashed) return [0, `התנגשות בדרך הביתה. גובה ה-RTH היה ${s.rthAlt} מ׳. קבע גובה מעל המכשול הגבוה באזור.`]; const d = s.distHome(); return d < 4 ? [3, 'סמכת על ה-RTH ונחתת על המשטח. מצוין.'] : d < 40 ? [2, `נחתת ${Math.round(d)} מ׳ מהמשטח. אם RTH עובד, תן לו לסיים.`] : [1, 'נחתת רחוק מהבית. אחרי שהקשר חוזר, המשך לנקודת הבית.']; } },
  { id: 'battery', name: 'תקלת סוללה', sub: 'תא נפל והמתח צונח', alt: 50, far: 210,
    fire(s) { s.d.battery = .2; s.battFail = true; s.d.drain = s.d.spec.endurance * 60 * .2 / 80; s.warn('crit', 'תקלה בתא סוללה. נחת בהקדם'); this.hint = 'נשארה בערך דקה. בחר: הביתה או שטח פנוי קרוב.'; },
    judge(s) { if (s.d.dead === 'battery') return [s.d.chuteOut && !s.d.crashed ? 1 : 0, 'הסוללה נגמרה באוויר. עם תקלת תא נוחתים בנקודה הבטוחה הקרובה.']; if (s.d.crashed) return [0, 'הלחץ גרם להתנגשות. דקה מספיקה לירידה רגועה, בחר נקודה אחת.']; const b = Math.round(s.d.battery * 100), h = s.distHome() < 8; return b >= 5 ? [3, h ? `חזרת הביתה עם ${b}%. החלטה מהירה וטובה.` : `נחתת קרוב עם ${b}%. זו הבחירה הבטוחה.`] : [2, `נחתת עם ${b}% בלבד. החלט מהר יותר לאן לנחות.`]; } },
  { id: 'wind', name: 'רוח חזקה', sub: 'משבים מעל יכולת הרחפן', alt: 75, far: 160,
    fire(s) { s.gale = s.d.spec.windMax * 1.28; s.warn('warn', 'רוח חזקה. סכנת סחיפה'); this.hint = 'הרוח חלשה יותר קרוב לקרקע. רד, עבור ל-Sport וטוס מול הרוח.'; this.low = null; this.max = 0; this.p0 = s.distHome(); },
    tick(s) { this.max = Math.max(this.max, s.distHome() - this.p0); if (this.low === null && s.d.agl < 25) this.low = s.sc.live; },
    judge(s) { if (s.d.crashed) return [0, 'הרוח ניצחה הפעם. רד נמוך מוקדם, ליד הקרקע היא חצי מהעוצמה.']; if (this.max > 90) return [1, `הרוח סחפה אותך ${Math.round(this.max)} מ׳. הפעולה הראשונה היא להוריד גובה.`]; return this.low !== null && this.low < 22 ? [3, 'ירדת מיד לשכבה הרגועה. בדיוק מה שצריך ברוח כזו.'] : [2, 'נחת בשלום. בפעם הבאה רד מוקדם יותר, זה חוסך סוללה וסחיפה.']; } }
];
