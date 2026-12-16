# הוראות ל-Claude: הקמת קו AI

התיקייה הזו היא קוד מלא של קו טלפון חכם בימות המשיח: שואלים בקול או בהקלדה, Gemini עונה בקול, אפשר לבקש פודקאסט, ואחרי קוד אישי אפשר לעבוד עם ג׳ימייל, דרייב, יומן ועוד.
המשתמש שהעלה את התיקייה רוצה שתקים לו את הקו. עשה את זה צעד אחר צעד, בעברית פשוטה, ושאל אותו רק מה שצריך.

## כללים

- לעולם אל תכניס מפתחות, סיסמאות או Refresh Token לקוד או ל-GitHub. הם נכנסים רק להגדרות של Render.
- בגרסה הזו אין חיבור ליוטיוב ואין חיבור לשיטס. אל תוסיף אותם בלי שהמשתמש ביקש במפורש.
- כללי התוכן של הבעלים נמצאים ב-`CONTENT_RULES` ב-`server.js` ומוצמדים להנחיה של כל שלוחה ולתסריט הפודקאסט. אל תסיר ואל תחליש אותם בלי בקשה מפורשת מהבעלים.
- שים לב: הפונקציה `voiceCheck` ריקה בגרסה הזו, ואין בדיקת קול. אל תאמר למשתמש שיש כזו.

## מה לבקש מהמשתמש

1. **מספר מערכת וסיסמה של ימות המשיח**. מהם בונים את `YEMOT_TOKEN` בצורה `מספר:סיסמה`.
2. **מפתח Gemini** מ-aistudio.google.com. אפשר כמה מפתחות מופרדים בפסיקים.
3. **מפתח Groq** (לא חובה, מ-console.groq.com): חיפוש באינטרנט.
4. **חשבון GitHub וחשבון Render** (בחינם).

## שלבי ההקמה

1. **GitHub:** ריפו פרטי, ומעלים את כל הקבצים (בלי קבצי `.env`).
2. **Render:** New, Web Service (או Blueprint עם `render.yaml`). הפקודות: `npm install` ו-`node server.js`. ממלאים את המשתנים מ-`.env.example`.
3. **ימות המשיח:** שלוחה `1` רגילה, שלוחה `5` עם `ext.ini` (`type=api` ו-`api_link=https://<הכתובת>.onrender.com/yemot`), שלוחה `9` להיסטוריה עם `/history`.
4. **בדיקה:** מתקשרים ללחוץ 5. הכתובת `/selftest` בודקת את כל החיבורים.

## גוגל (לא חובה)

חלק א׳, בקונסולה של גוגל: פרויקט, הפעלת Gmail, Drive, Calendar, People, Tasks ו-Docs API, מסך הסכמה (להעביר ל-In production), ויצירת OAuth client מסוג Web עם redirect `https://developers.google.com/oauthplayground`. מקבלים Client ID ו-Client secret.
חלק ב׳, ב-OAuth Playground: ⚙️ עם Server-side, Offline, Force consent ו-Use your own OAuth credentials. ה-scopes מופיעים ב-README. מקבלים Refresh Token שמתחיל ב-`1//`.
ב-Render מוסיפים `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `PERSONAL_PIN` ו-`PERSONAL_PHONES`. בלוגים מחפשים `[diag] אישי: פעיל`.

## בעיות נפוצות

- **שיחה שמתנתקת מיד, בלי שום הודעה:** בדרך כלל זה קו כשר שלא מאפשר להתקשר למספר. הפתרון אצל חברת הסלולר או ועדת הכשרות.
- **`[diag] אישי: לא פעיל`:** חסר אחד מהמשתנים של גוגל, הקוד האישי או מספר הטלפון.
- **`unauthorized_client`:** ה-Client ID, ה-secret וה-Refresh Token לא מאותו Client.
