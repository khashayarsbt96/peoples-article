import type { MemoryStore } from "../db";
import type { CheckedSource, Claim, ClaimVerdict, EventType, Extraction, FactCheckReport } from "../factcheck/types";
import { outsideCheck } from "../factcheck/verdicts";
import type { Locale } from "../i18n/config";
import { MAX_POINTS } from "./article";
import { CHECK_RULES, decide } from "./decide";
import { toCheckClaims } from "./prompts";
import { evaluateStory, sharedClaims, trustOf } from "./score";
import type { Article, FalseReport, Stance, StoryClaim, StoryMember, StoryRecord } from "./types";

/*
 * Made-up stories for the demo link, so people can see how stories look before
 * there are real accounts. The town, the events, the people and the news
 * outlet do not exist. The accounts and articles are written by hand, but the
 * counting, scoring and status come from the same code as for real stories.
 */

const PROVIDER = "example (written by hand)";

type InAll = Record<Locale, string>;
/** One sentence of an account, the claim it is about, and where it stands. */
type Sentence = [claimId: string, stance: Stance, text: string];

interface ExampleAccount {
  /** Contributor number. The same number is the same person in every story. */
  who: number;
  lang: Locale;
  /** Time of day it was saved, on the day of the event. */
  at: string;
  sentences: Sentence[];
}

interface Example {
  id: string;
  eventType: EventType;
  place: string;
  day: string;
  summary: string;
  claims: Omit<StoryClaim, "versions">[];
  versions: Record<string, string[]>;
  safety: Extraction["safety"];
  accounts: ExampleAccount[];
  /** Missing while too few people agree for a news check. */
  checked?: {
    at: string;
    /** One per made-up outlet. They all say the same. */
    sources: { outlet: string; url: string; title: string }[];
    /** Claims the made-up outlets confirm, and those they contradict with what they say instead. The others they don't mention. */
    confirms: string[];
    contradicts?: Record<string, string>;
    article?: Pick<Article, "headline" | "summary" | "body">;
    /** The text on the Fake news page. */
    falseReport?: Pick<FalseReport, "claim" | "fact">;
  };
}

const NOBODY_HURT: Extraction["safety"] = { deaths_or_injuries: false, names_private_individual: false };

const BUS_STRIKE: Example = {
  id: "00000000-0000-4000-8000-0000000000a1",
  eventType: "strike",
  place: "Sampleton",
  day: "2026-12-14",
  summary: "Bus drivers in Sampleton stopped work on 14 December 2026 over unpaid wages.",
  claims: [
    { id: "C1", role: "core", text: "Bus drivers in Sampleton stopped work on 14 December 2026." },
    { id: "C2", role: "core", text: "The drivers gathered at the central bus station." },
    { id: "C3", role: "detail", text: "The stoppage began at about 6 in the morning." },
    { id: "C4", role: "detail", text: "About 200 drivers took part." },
    { id: "C5", role: "detail", text: "Drivers said they had not been paid for two months." },
    { id: "C6", role: "detail", text: "Buses were running again by the evening." },
    { id: "C7", role: "detail", text: "Taxis doubled their prices." },
  ],
  versions: {
    C3: ["The stoppage began at about 6:30 in the morning."],
    C4: ["About 150 drivers took part."],
  },
  safety: NOBODY_HURT,
  accounts: [
    {
      who: 1,
      lang: "en",
      at: "07:10",
      sentences: [
        ["C1", "supports", "No buses at all in Sampleton this morning, the drivers have stopped working."],
        ["C3", "supports", "I got to my stop just before six and nothing came."],
        ["C2", "supports", "Later I walked past the central station and they were all standing there together."],
      ],
    },
    {
      who: 2,
      lang: "fa",
      at: "07:25",
      sentences: [
        ["C1", "supports", "امروز راننده‌های اتوبوس شهر نمونه کار را تعطیل کردند."],
        ["C3", "supports", "من ساعت شش صبح در ایستگاه بودم که اولین اتوبوس حرکت نکرد."],
      ],
    },
    {
      who: 3,
      lang: "he",
      at: "07:40",
      sentences: [
        ["C1", "supports", "נהגי האוטובוס בעיר לדוגמה שובתים היום."],
        ["C2", "supports", "ראיתי את כולם מתאספים בתחנה המרכזית."],
        ["C4", "supports", "היו שם בערך מאתיים נהגים."],
      ],
    },
    {
      who: 4,
      lang: "fa",
      at: "08:05",
      sentences: [
        ["C2", "supports", "جلوی پایانه مرکزی پر از راننده بود."],
        ["C5", "supports", "یکی از آن‌ها به من گفت دو ماه است حقوق نگرفته‌اند."],
      ],
    },
    {
      who: 5,
      lang: "en",
      at: "08:20",
      sentences: [
        ["C1", "supports", "My bus never came because the drivers are on strike."],
        ["C3", "differs", "It started around half past six, when I was already waiting at the stop."],
      ],
    },
    {
      who: 6,
      lang: "he",
      at: "08:45",
      sentences: [
        ["C1", "supports", "אין אוטובוסים, כל הנהגים הפסיקו לעבוד."],
        ["C5", "supports", "דיברתי עם נהגת שסיפרה שלא קיבלו משכורת כבר חודשיים."],
      ],
    },
    {
      who: 7,
      lang: "fa",
      at: "09:10",
      sentences: [
        ["C1", "supports", "هیچ اتوبوسی در خیابان ما نیست و همه می‌گویند اعتصاب است."],
        ["C2", "supports", "خودم جمعیت راننده‌ها را در پایانه دیدم."],
        ["C4", "differs", "به نظرم حدود صد و پنجاه نفر بودند."],
      ],
    },
    {
      who: 8,
      lang: "en",
      at: "09:30",
      sentences: [
        ["C2", "supports", "I work in the cafe at the central bus station and the drivers filled the whole square."],
        ["C4", "supports", "I would say two hundred of them."],
        ["C5", "supports", "The ones who came in for coffee said two months without wages."],
      ],
    },
    {
      who: 9,
      lang: "he",
      at: "10:00",
      sentences: [
        ["C1", "supports", "השביתה של נהגי האוטובוסים התחילה הבוקר."],
        ["C3", "supports", "בשש בבוקר כבר לא יצא אף קו."],
      ],
    },
    {
      who: 10,
      lang: "fa",
      at: "10:40",
      sentences: [
        ["C1", "supports", "من خودم راننده‌ام و امروز با همکارانم سر کار نرفتیم."],
        ["C5", "supports", "حقوق دو ماه گذشته ما پرداخت نشده است."],
        ["C4", "supports", "نزدیک دویست راننده آمده بودند."],
      ],
    },
    {
      who: 11,
      lang: "en",
      at: "12:15",
      sentences: [
        ["C1", "supports", "Third hour walking across town because every bus line is stopped."],
        ["C7", "supports", "The taxi I tried to take wanted double the normal price."],
      ],
    },
    {
      who: 12,
      lang: "he",
      at: "18:30",
      sentences: [
        ["C1", "supports", "כל היום לא היו אוטובוסים בגלל השביתה."],
        ["C6", "supports", "בערב כבר ראיתי שני קווים חוזרים לנסוע."],
      ],
    },
    {
      who: 13,
      lang: "fa",
      at: "19:00",
      sentences: [
        ["C1", "supports", "از صبح به خاطر اعتصاب راننده‌ها پیاده رفتم سر کار."],
        ["C6", "supports", "موقع برگشت ساعت هفت شب با اتوبوس آمدم خانه."],
      ],
    },
    {
      who: 14,
      lang: "en",
      at: "19:20",
      sentences: [
        ["C2", "supports", "The drivers' crowd outside the bus station was still there when I left the office."],
        ["C6", "contradicts", "At seven in the evening there was still no bus on my line."],
      ],
    },
    {
      who: 15,
      lang: "he",
      at: "20:05",
      sentences: [
        ["C1", "supports", "שביתת הנהגים שיתקה את העיר."],
        ["C6", "supports", "בשמונה בערב האוטובוס שלי הגיע כרגיל."],
      ],
    },
    {
      who: 16,
      lang: "fa",
      at: "20:30",
      sentences: [
        ["C1", "supports", "راننده‌ها امروز در اعتراض به حقوق عقب‌افتاده کار نکردند."],
        ["C6", "supports", "شب دوباره چند خط راه افتاد."],
      ],
    },
  ],
  checked: {
    at: "20:40",
    sources: [{ outlet: "Example News", url: "https://example.com/sampleton-bus-strike", title: "Made-up report: Sampleton bus drivers stop work" }],
    confirms: ["C1", "C2", "C5"],
    article: {
      headline: {
        en: "Bus drivers in Sampleton stop work over unpaid wages",
        fa: "راننده‌های اتوبوس شهر نمونه به خاطر حقوق پرداخت‌نشده دست از کار کشیدند",
        he: "נהגי האוטובוס בעיר לדוגמה הפסיקו לעבוד בגלל שכר שלא שולם",
      },
      summary: {
        en: "People across the town describe a day without buses. Drivers gathered at the central station and said they had not been paid for two months.",
        fa: "مردم شهر از یک روز بدون اتوبوس می‌گویند. راننده‌ها در پایانه مرکزی جمع شدند و گفتند دو ماه است حقوق نگرفته‌اند.",
        he: "תושבים ברחבי העיר מתארים יום בלי אוטובוסים. הנהגים התאספו בתחנה המרכזית ואמרו שלא קיבלו שכר חודשיים.",
      },
      body: {
        en: "Bus drivers in Sampleton stopped work on 14 December, according to people who were there. Several of them saw the drivers gather at the central bus station.\n\nThe stoppage began between 6 and 6:30 in the morning. Estimates of the crowd range from about 150 to about 200 drivers. Drivers told people at the station that they had not been paid for two months.\n\nAccounts differ on how the day ended. Some people say buses were running again by the evening, but not everyone saw one.",
        fa: "به گفته کسانی که در محل بودند، راننده‌های اتوبوس شهر نمونه روز ۱۴ دسامبر دست از کار کشیدند. چند نفر از آن‌ها تجمع راننده‌ها را در پایانه مرکزی دیدند.\n\nتوقف کار بین ساعت ۶ تا ۶:۳۰ صبح شروع شد. تعداد راننده‌ها از حدود ۱۵۰ تا حدود ۲۰۰ نفر گفته شده است. راننده‌ها به مردم در پایانه گفتند که دو ماه است حقوق نگرفته‌اند.\n\nروایت‌ها درباره پایان روز یکسان نیست. بعضی می‌گویند اتوبوس‌ها تا شب دوباره راه افتادند، اما همه این را ندیدند.",
        he: "נהגי האוטובוס בעיר לדוגמה הפסיקו לעבוד ב-14 בדצמבר, לפי אנשים שהיו במקום. כמה מהם ראו את הנהגים מתאספים בתחנה המרכזית.\n\nהשביתה התחילה בין 6 ל-6:30 בבוקר. ההערכות על מספר הנהגים נעות בין כ-150 לכ-200. נהגים סיפרו לאנשים בתחנה שלא קיבלו שכר חודשיים.\n\nהעדויות חלוקות לגבי סוף היום. יש מי שאומרים שהאוטובוסים חזרו לנסוע עד הערב, אבל לא כולם ראו זאת.",
      },
    },
  },
};

const MARKET_FIRE: Example = {
  id: "00000000-0000-4000-8000-0000000000a2",
  eventType: "accident",
  place: "Sampleton",
  day: "2026-12-16",
  summary: "A fire broke out in the covered market in Sampleton on 16 December 2026 and a shopkeeper was hurt.",
  claims: [
    { id: "C1", role: "core", text: "A fire broke out in the covered market in Sampleton on 16 December 2026." },
    { id: "C2", role: "core", text: "One shopkeeper was hurt.", harm: true },
    { id: "C3", role: "detail", text: "Firefighters put the fire out within an hour." },
  ],
  versions: { C3: ["Firefighters put the fire out in about 40 minutes."] },
  safety: { deaths_or_injuries: true, names_private_individual: false },
  accounts: [
    {
      who: 1,
      lang: "en",
      at: "11:20",
      sentences: [
        ["C1", "supports", "There is a fire in the covered market, I can see the smoke from my window."],
        ["C3", "supports", "The fire engines had it out in under an hour."],
      ],
    },
    {
      who: 2,
      lang: "fa",
      at: "11:35",
      sentences: [
        ["C1", "supports", "بازار سرپوشیده آتش گرفت و ما همه بیرون دویدیم."],
        ["C2", "supports", "دیدم یک مغازه‌دار آسیب دیده بود و کمکش می‌کردند."],
      ],
    },
    {
      who: 3,
      lang: "he",
      at: "11:50",
      sentences: [
        ["C1", "supports", "פרצה שריפה בשוק המקורה בזמן שקניתי ירקות."],
        ["C2", "supports", "בעל חנות אחד נפצע ולקחו אותו משם."],
      ],
    },
    {
      who: 4,
      lang: "fa",
      at: "12:10",
      sentences: [
        ["C1", "supports", "دود از سقف بازار بیرون می‌زد."],
        ["C3", "differs", "آتش‌نشان‌ها حدود چهل دقیقه بعد آتش را خاموش کردند."],
      ],
    },
    {
      who: 5,
      lang: "en",
      at: "12:30",
      sentences: [
        ["C1", "supports", "I was two stalls away when the market caught fire."],
        ["C2", "supports", "A man who runs one of the shops was hurt and medics looked after him."],
      ],
    },
    {
      who: 6,
      lang: "he",
      at: "12:45",
      sentences: [
        ["C1", "supports", "השוק נשרף הבוקר, הריח עדיין בכל הרחוב."],
        ["C3", "supports", "הכבאים השתלטו על האש תוך שעה."],
      ],
    },
    {
      who: 7,
      lang: "fa",
      at: "13:05",
      sentences: [
        ["C1", "supports", "صبح در بازار آتش‌سوزی شد و مغازه ما هم بسته شد."],
        ["C2", "supports", "همسایه مغازه ما آسیب دید."],
      ],
    },
    {
      who: 8,
      lang: "en",
      at: "13:40",
      sentences: [["C1", "supports", "Our delivery was turned back because the covered market was burning."]],
    },
  ],
  checked: {
    at: "14:00",
    sources: [{ outlet: "Example News", url: "https://example.com/sampleton-market-fire", title: "Made-up report: fire in Sampleton market" }],
    confirms: ["C1", "C2"],
    article: {
      headline: {
        en: "Fire in Sampleton's covered market, one shopkeeper hurt",
        fa: "آتش‌سوزی در بازار سرپوشیده شهر نمونه، یک مغازه‌دار آسیب دید",
        he: "שריפה בשוק המקורה בעיר לדוגמה, בעל חנות נפצע",
      },
      summary: {
        en: "People in the market describe smoke and a quick escape. Firefighters put the fire out within an hour.",
        fa: "کسانی که در بازار بودند از دود و خروج سریع مردم می‌گویند. آتش‌نشان‌ها آتش را در کمتر از یک ساعت خاموش کردند.",
        he: "אנשים שהיו בשוק מתארים עשן ובריחה מהירה. הכבאים כיבו את האש תוך שעה.",
      },
      body: {
        en: "A fire broke out in the covered market in Sampleton on 16 December, according to people who were there.\n\nSeveral of them say that one shopkeeper was hurt and was helped at the scene. Firefighters put the fire out within an hour.",
        fa: "به گفته کسانی که در محل بودند، روز ۱۶ دسامبر بازار سرپوشیده شهر نمونه آتش گرفت.\n\nچند نفر از آن‌ها می‌گویند یک مغازه‌دار آسیب دید و همان‌جا به او کمک کردند. آتش‌نشان‌ها آتش را در کمتر از یک ساعت خاموش کردند.",
        he: "שריפה פרצה בשוק המקורה בעיר לדוגמה ב-16 בדצמבר, לפי אנשים שהיו במקום.\n\nכמה מהם אומרים שבעל חנות אחד נפצע וקיבל עזרה במקום. הכבאים כיבו את האש תוך שעה.",
      },
    },
  },
};

const COPIED = "The power went out in the whole old town at nine and it is still dark here.";

const POWER_CUT: Example = {
  id: "00000000-0000-4000-8000-0000000000a3",
  eventType: "outage",
  place: "Sampleton, old town",
  day: "2026-12-18",
  summary: "The power went out in the old town of Sampleton on the evening of 18 December 2026.",
  claims: [
    { id: "C1", role: "core", text: "The power went out in the old town of Sampleton on 18 December 2026." },
    { id: "C2", role: "detail", text: "The power cut began at about 9 in the evening." },
  ],
  versions: {},
  safety: NOBODY_HURT,
  accounts: [
    { who: 17, lang: "en", at: "21:20", sentences: [["C1", "supports", COPIED]] },
    // The same text sent by somebody else: counted as one person.
    { who: 18, lang: "en", at: "21:26", sentences: [["C1", "supports", COPIED]] },
    {
      who: 19,
      lang: "fa",
      at: "21:40",
      sentences: [
        ["C1", "supports", "برق محله قدیمی رفته و خیابان تاریک است."],
        ["C2", "supports", "از ساعت نه شب برق نداریم."],
      ],
    },
    {
      who: 20,
      lang: "he",
      at: "22:05",
      sentences: [
        ["C1", "supports", "הפסקת חשמל בכל העיר העתיקה."],
        ["C2", "supports", "זה קרה בתשע בערב באמצע הארוחה."],
      ],
    },
  ],
};

/** An honest mistake by many people: on the Fake news page. */
const LIBRARY_CLOSED: Example = {
  id: "00000000-0000-4000-8000-0000000000a4",
  eventType: "other",
  place: "Sampleton",
  day: "2026-12-19",
  summary: "People in Sampleton say that the public library closed for good on 19 December 2026.",
  claims: [
    { id: "C1", role: "core", text: "The public library in Sampleton closed for good on 19 December 2026." },
    { id: "C2", role: "detail", text: "Staff carried boxes of books out of the building." },
  ],
  versions: {},
  safety: NOBODY_HURT,
  accounts: [
    {
      who: 9,
      lang: "he",
      at: "09:15",
      sentences: [
        ["C1", "supports", "הגעתי לספרייה והיא סגורה, אמרו לי שסוגרים אותה לתמיד."],
        ["C2", "supports", "העובדים הוציאו ארגזים מלאים בספרים."],
      ],
    },
    {
      who: 10,
      lang: "fa",
      at: "09:40",
      sentences: [
        ["C1", "supports", "کتابخانه‌ی شهر را امروز برای همیشه بستند و من پشت در ماندم."],
        ["C2", "supports", "کارمندها جعبه‌های کتاب را بیرون می‌بردند."],
      ],
    },
    {
      who: 11,
      lang: "en",
      at: "10:05",
      sentences: [
        ["C1", "supports", "They have shut our library for good, the doors were locked when I came to study."],
        ["C2", "supports", "I watched the staff load boxes of books into a van."],
      ],
    },
    { who: 12, lang: "he", at: "10:30", sentences: [["C1", "supports", "אין יותר ספרייה בעיר, הבוקר ראיתי אותה נעולה וחשוכה."]] },
    { who: 13, lang: "fa", at: "11:10", sentences: [["C1", "supports", "امروز با بچه‌ها رفتیم کتابخانه ولی تعطیل شده و دیگر باز نمی‌شود."]] },
    {
      who: 14,
      lang: "en",
      at: "11:45",
      sentences: [
        ["C2", "supports", "Box after box of books was carried out past me."],
        ["C1", "supports", "It looks like the end of the Sampleton library."],
      ],
    },
    { who: 15, lang: "he", at: "12:20", sentences: [["C1", "supports", "סגרו את הספרייה הציבורית, עמדתי שם עם עוד קוראים מאוכזבים."]] },
    { who: 16, lang: "fa", at: "13:00", sentences: [["C1", "supports", "در کتابخانه قفل بود و همسایه‌ها گفتند کارش تمام شده است."]] },
  ],
  checked: {
    at: "18:00",
    sources: [
      { outlet: "Example News", url: "https://example.com/sampleton-library-pipe", title: "Made-up report: burst pipe closes Sampleton library for a day" },
      { outlet: "Example Times", url: "https://example.org/sampleton-library-reopens", title: "Made-up report: Sampleton library opens again tomorrow" },
      { outlet: "Example Radio", url: "https://example.net/library-pipe", title: "Made-up report: water damage at Sampleton library" },
    ],
    confirms: ["C2"],
    contradicts: { C1: "The library closed for one day because of a burst pipe and opens again on 20 December 2026." },
    falseReport: {
      claim: {
        en: "The public library in Sampleton closed for good on 19 December.",
        fa: "کتابخانه‌ی عمومی شهر نمونه روز ۱۹ دسامبر برای همیشه بسته شد.",
        he: "הספרייה הציבורית בעיר לדוגמה נסגרה לתמיד ב-19 בדצמבר.",
      },
      fact: {
        en: "Example News, Example Times and Example Radio report that the library closed for one day because of a burst pipe, and that it opens again on 20 December. Staff moved books out to keep them dry.",
        fa: "«خبر نمونه»، «روزنامه‌ی نمونه» و «رادیو نمونه» گزارش می‌دهند که کتابخانه به خاطر ترکیدن لوله فقط یک روز تعطیل شد و ۲۰ دسامبر دوباره باز می‌شود. کارمندان کتاب‌ها را بیرون بردند تا خیس نشوند.",
        he: "לפי ״חדשות לדוגמה״, ״עיתון לדוגמה״ ו״רדיו לדוגמה״, הספרייה נסגרה ליום אחד בגלל צינור שהתפוצץ, והיא נפתחת שוב ב-20 בדצמבר. העובדים הוציאו ספרים כדי שלא יירטבו.",
      },
    },
  },
};

/** Two topics with enough people to be listed on the On review page, but not enough to publish. */
const SCHOOL_PROTEST: Example = {
  id: "00000000-0000-4000-8000-0000000000a5",
  eventType: "protest",
  place: "Sampleton",
  day: "2026-12-22",
  summary: "Parents in Sampleton protested outside the town hall on 22 December 2026 against the closing of a school.",
  claims: [
    { id: "C1", role: "core", text: "Parents protested outside the town hall in Sampleton on 22 December 2026." },
    { id: "C2", role: "detail", text: "They protested against the closing of a school." },
  ],
  versions: {},
  safety: NOBODY_HURT,
  accounts: [
    {
      who: 21,
      lang: "en",
      at: "16:10",
      sentences: [
        ["C1", "supports", "We stood outside the town hall with our children for two hours."],
        ["C2", "supports", "They want to close the only school on our side of town."],
      ],
    },
    { who: 22, lang: "fa", at: "16:30", sentences: [["C1", "supports", "پدر و مادرها امروز جلوی شهرداری جمع شده بودند و شعار می‌دادند."]] },
    {
      who: 23,
      lang: "he",
      at: "16:55",
      sentences: [
        ["C1", "supports", "הורים רבים הפגינו היום מול בניין העירייה."],
        ["C2", "supports", "הם לא מוכנים שיסגרו את בית הספר."],
      ],
    },
    { who: 24, lang: "fa", at: "17:20", sentences: [["C1", "supports", "از پنجره‌ی اداره تجمع خانواده‌ها را روبه‌روی شهرداری دیدم."]] },
    { who: 25, lang: "en", at: "17:40", sentences: [["C1", "supports", "A crowd of parents with banners blocked the steps of the town hall this afternoon."]] },
    { who: 26, lang: "he", at: "18:15", sentences: [["C2", "supports", "הבן שלי לומד בבית הספר שרוצים לסגור."], ["C1", "supports", "לכן באתי להפגנה ליד העירייה."]] },
  ],
};

const BREAD_PRICES: Example = {
  id: "00000000-0000-4000-8000-0000000000a6",
  eventType: "economy",
  place: "Sampleton",
  day: "2026-12-17",
  summary: "The price of bread in Sampleton doubled on 17 December 2026.",
  claims: [{ id: "C1", role: "core", text: "The price of bread in Sampleton doubled on 17 December 2026." }],
  versions: {},
  safety: NOBODY_HURT,
  accounts: [
    { who: 27, lang: "fa", at: "08:20", sentences: [["C1", "supports", "نان از دیروز تا امروز دو برابر گران شده است."]] },
    { who: 28, lang: "en", at: "09:05", sentences: [["C1", "supports", "I paid twice as much for the same loaf this morning."]] },
    { who: 29, lang: "he", at: "09:50", sentences: [["C1", "supports", "מחיר הלחם במכולת שלנו הוכפל הבוקר."]] },
    { who: 30, lang: "fa", at: "10:35", sentences: [["C1", "supports", "نانوایی محله قیمت تازه زده، درست دو برابر هفته‌ی پیش."]] },
    { who: 31, lang: "en", at: "11:15", sentences: [["C1", "supports", "Every bakery on my street has doubled its bread prices."]] },
  ],
};

const EXAMPLES = [BUS_STRIKE, MARKET_FIRE, POWER_CUT, LIBRARY_CLOSED, SCHOOL_PROTEST, BREAD_PRICES];
const IDS = new Set(EXAMPLES.map((e) => e.id));

export const isExample = (storyId: string) => IDS.has(storyId);

const hex = (n: number, length: number) => n.toString(16).padStart(length, "0");
const personId = (who: number) => `00000000-0000-4000-9000-${hex(who, 12)}`;
const accountId = (story: number, who: number) => `00000000-0000-4000-a000-${hex(story + 1, 6)}${hex(who, 6)}`;
const moment = (day: string, time: string) => `${day}T${time}:00.000Z`;

/** Put the example stories and their accounts in the demo's memory. */
export function addExamples(memory: MemoryStore): void {
  /** For each person, how many example stories they witnessed that ended up verified. */
  const verified = new Map<number, number>();

  EXAMPLES.forEach((example, index) => {
    const role = new Map(example.claims.map((c) => [c.id, c]));
    const members = example.accounts.map(({ who, lang, at, sentences }): StoryMember => {
      const id = accountId(index, who);
      const text = sentences.map(([, , sentence]) => sentence).join(" ");
      const stances = Object.fromEntries(sentences.map(([claimId, stance]) => [claimId, stance]));
      const createdAt = moment(example.day, at);
      memory.accounts.set(id, {
        contributorId: personId(who),
        uiLocale: lang,
        country: null,
        approxPlace: example.place,
        eventDate: example.day,
        rawText: text,
        approvedTitle: null,
        approvedText: text,
        polishedByAi: false,
        createdAt,
      });
      const report: FactCheckReport = {
        version: 1,
        checkedAt: createdAt,
        provider: PROVIDER,
        language: lang,
        eventSummary: example.summary,
        submissionKind: "first_hand",
        citedOutlets: [],
        citedUrls: [],
        safety: example.safety,
        event: { type: example.eventType, place: example.place, country: "other", date: example.day },
        claims: sentences.map(([claimId, stance, quote], i): Claim => ({
          id: `C${i + 1}`,
          text: stance === "differs" ? example.versions[claimId][0] : stance === "contradicts" ? `Not so: ${role.get(claimId)!.text}` : role.get(claimId)!.text,
          quote,
          role: role.get(claimId)!.role,
          basis: "witnessed",
          attributedTo: null,
          isStatement: false,
        })),
        droppedClaims: 0,
        sources: [],
        verdicts: [],
        outside: null,
        provisionalStatus: null,
        searches: 0,
      };
      memory.checks.set(id, {
        account_id: id,
        status: "done",
        attempts: 1,
        provider: PROVIDER,
        submission_kind: "first_hand",
        outside_result: null,
        story_status: null,
        report,
        error: null,
        created_at: createdAt,
        updated_at: createdAt,
      });
      memory.stories.placed.set(id, { storyId: example.id, stances });
      return {
        accountId: id,
        contributorId: personId(who),
        phoneConfirmed: true,
        contributorSince: moment("2026-12-01", "09:00"),
        savedAt: createdAt,
        kind: "first_hand",
        text,
        safety: example.safety,
        stances,
      };
    });

    const claims = example.claims.map((c) => ({ ...c, versions: example.versions[c.id] ?? [] }));
    const trust = new Map([...verified].map(([who, count]) => [personId(who), trustOf(count)]));
    const evaluation = evaluateStory(claims, members, trust);
    const last = members[members.length - 1].savedAt;
    const story: StoryRecord = {
      id: example.id,
      createdAt: members[0].savedAt,
      updatedAt: last,
      country: "other",
      eventType: example.eventType,
      place: example.place,
      eventDate: example.day,
      summary: example.summary,
      claims,
      status: "gathering",
      reasons: [],
      evaluation,
      check: null,
      checkState: "none",
      // As if all its checks were used, so an example never costs a real search.
      checksRun: CHECK_RULES.maxPerStory,
      checkStartedAt: null,
      article: null,
      takenDown: false,
      publishedAt: null,
      log: [],
    };

    if (example.checked) {
      const { at, sources, confirms, contradicts = {}, article, falseReport } = example.checked;
      const checkedAt = moment(example.day, at);
      const found = sources.map(
        (s, i): CheckedSource => ({ ...s, id: `S${i + 1}`, publishedAt: example.day, quotes: [], tier: "regional", origin: s.outlet }),
      );
      const ids = found.map((s) => s.id);
      const outlets = found.map((s) => s.origin);
      const checkClaims = toCheckClaims(sharedClaims(claims, evaluation, MAX_POINTS));
      const verdicts = checkClaims.map((c): ClaimVerdict => {
        const yes = confirms.includes(c.id);
        const correction = contradicts[c.id] ?? null;
        const result = yes ? "confirmed" : correction ? "contradicted" : "no_coverage";
        return {
          claimId: c.id,
          result,
          proposed: result,
          adjustedBecause: null,
          supportingSourceIds: yes ? ids : [],
          contradictingSourceIds: correction ? ids : [],
          supportingOrigins: yes ? outlets : [],
          contradictingOrigins: correction ? outlets : [],
          explanation: yes
            ? "The made-up example outlet reports the same."
            : correction
              ? "The made-up example outlet reports something else."
              : "The made-up example outlet does not mention this.",
          correction,
        };
      });
      const outside = outsideCheck(checkClaims, verdicts);
      story.check = { checkedAt, provider: PROVIDER, claims: checkClaims, sources: found, verdicts, outside, searches: 0 };
      story.checkState = "done";
      story.checkStartedAt = checkedAt;
      if (article) story.article = { ...article, writtenAt: checkedAt, outside: outside.result, problems: [], tries: 1 };
      if (falseReport) story.check.falseReport = { ...falseReport, writtenAt: checkedAt, problems: [], listedAt: checkedAt };
      story.updatedAt = checkedAt;
    }

    const decision = decide(story, evaluation, Date.parse(story.updatedAt));
    story.status = decision.status;
    story.reasons = decision.reasons;
    if (decision.publish) {
      story.publishedAt = story.updatedAt;
      story.log = [{ at: story.updatedAt, kind: "published" }];
    }
    memory.stories.stories.set(story.id, story);
    if (story.status === "verified") {
      for (const { who } of example.accounts) verified.set(who, (verified.get(who) ?? 0) + 1);
    }
  });
}
