/**
 * The outlets the outside check is allowed to search, and the news agencies
 * whose copies we recognise.
 *
 * STARTER LIST, to be reviewed: the approved outlet list is still an open
 * decision. Edit this file to add or remove outlets; nothing else needs to
 * change. Keep the total number of domains modest (around 60 at most), because
 * a very long list makes the search request too large.
 *
 * Tiers, roughly in order of weight (from the validation design):
 *   agency        international news agencies (their copies are traced back to them)
 *   international established international and national outlets
 *   regional      independent, local and exile media in and around the pilot countries
 *   monitor       human rights groups, unions and conflict or outage monitors
 *   state         government bodies and state-run media. Read with care: they only
 *                 count as evidence for what that government itself said, never
 *                 for whether an event it is a party to happened.
 */
export type OutletTier = "agency" | "international" | "regional" | "monitor" | "state";

export interface Outlet {
  /** Display name, also used as the "origin" of the outlet's own reporting. */
  name: string;
  /** Bare domains. Subdomains are included (parsi.euronews.com is Euronews). */
  domains: string[];
  tier: OutletTier;
  /**
   * Other ways the outlet is named in article text, in English, Persian and
   * Hebrew. Used to spot wire copies ("(AFP)", "به گزارش رویترز"), so this
   * matters most for news agencies.
   */
  aliases?: string[];
}

export const OUTLETS: Outlet[] = [
  // --- International news agencies ---
  {
    name: "AFP",
    domains: ["afp.com"],
    tier: "agency",
    aliases: ["AFP", "Agence France-Presse", "Agence France Presse", "خبرگزاری فرانسه", "فرانس‌پرس", "فرانس پرس", "סוכנות הידיעות הצרפתית", "אי-אף-פי"],
  },
  {
    name: "Reuters",
    domains: ["reuters.com"],
    tier: "agency",
    aliases: ["Reuters", "رویترز", "خبرگزاری رویترز", "רויטרס"],
  },
  {
    name: "AP",
    domains: ["apnews.com"],
    tier: "agency",
    aliases: ["AP", "Associated Press", "آسوشیتدپرس", "آسوشیتد پرس", "סוכנות הידיעות AP", "איי-פי"],
  },
  {
    name: "Anadolu",
    domains: ["aa.com.tr"],
    tier: "agency",
    aliases: ["Anadolu", "Anadolu Agency", "آناتولی", "خبرگزاری آناتولی", "אנדולו"],
  },
  { name: "dpa", domains: ["dpa.com"], tier: "agency", aliases: ["dpa", "Deutsche Presse-Agentur"] },

  // --- International and national outlets ---
  { name: "BBC", domains: ["bbc.com", "bbc.co.uk"], tier: "international", aliases: ["BBC", "بی‌بی‌سی", "بی بی سی", "BBC Persian"] },
  { name: "Al Jazeera", domains: ["aljazeera.com"], tier: "international" },
  { name: "France 24", domains: ["france24.com"], tier: "international" },
  { name: "Deutsche Welle", domains: ["dw.com"], tier: "international" },
  { name: "Euronews", domains: ["euronews.com"], tier: "international" },
  { name: "The Guardian", domains: ["theguardian.com"], tier: "international" },
  { name: "The New York Times", domains: ["nytimes.com"], tier: "international" },
  { name: "The Washington Post", domains: ["washingtonpost.com"], tier: "international" },
  { name: "Financial Times", domains: ["ft.com"], tier: "international" },
  { name: "Bloomberg", domains: ["bloomberg.com"], tier: "international" },
  { name: "CNN", domains: ["cnn.com"], tier: "international" },
  { name: "NPR", domains: ["npr.org"], tier: "international" },

  // --- Regional, local and exile media ---
  { name: "Iran International", domains: ["iranintl.com"], tier: "regional" },
  { name: "Radio Farda", domains: ["radiofarda.com"], tier: "regional" },
  { name: "IranWire", domains: ["iranwire.com"], tier: "regional" },
  { name: "Independent Persian", domains: ["independentpersian.com"], tier: "regional" },
  { name: "Zamaneh", domains: ["radiozamaneh.com"], tier: "regional" },
  { name: "The Times of Israel", domains: ["timesofisrael.com"], tier: "regional" },
  { name: "Haaretz", domains: ["haaretz.com", "haaretz.co.il"], tier: "regional" },
  { name: "Ynet", domains: ["ynetnews.com", "ynet.co.il"], tier: "regional" },
  { name: "The Jerusalem Post", domains: ["jpost.com"], tier: "regional" },
  { name: "Kan", domains: ["kan.org.il"], tier: "regional" },
  { name: "i24NEWS", domains: ["i24news.tv"], tier: "regional" },
  { name: "+972 Magazine", domains: ["972mag.com"], tier: "regional" },
  { name: "The National", domains: ["thenationalnews.com"], tier: "regional" },
  { name: "Gulf News", domains: ["gulfnews.com"], tier: "regional" },
  { name: "The New Arab", domains: ["newarab.com"], tier: "regional" },
  { name: "Al-Monitor", domains: ["al-monitor.com"], tier: "regional" },
  { name: "Middle East Eye", domains: ["middleeasteye.net"], tier: "regional" },
  { name: "Arab News", domains: ["arabnews.com"], tier: "regional" },
  { name: "gCaptain", domains: ["gcaptain.com"], tier: "regional" },
  { name: "Lloyd's List", domains: ["lloydslist.com"], tier: "regional" },

  // --- Rights groups, unions and monitors ---
  { name: "Human Rights Watch", domains: ["hrw.org"], tier: "monitor" },
  { name: "Amnesty International", domains: ["amnesty.org"], tier: "monitor" },
  { name: "HRANA", domains: ["hra-news.org", "en-hrana.org"], tier: "monitor" },
  { name: "Iran Human Rights", domains: ["iranhr.net"], tier: "monitor" },
  { name: "Hengaw", domains: ["hengaw.net"], tier: "monitor" },
  { name: "B'Tselem", domains: ["btselem.org"], tier: "monitor" },
  { name: "UN OCHA", domains: ["unocha.org", "ochaopt.org"], tier: "monitor" },
  { name: "ACLED", domains: ["acleddata.com"], tier: "monitor" },
  { name: "NetBlocks", domains: ["netblocks.org"], tier: "monitor" },
  { name: "UKMTO", domains: ["ukmto.org"], tier: "monitor" },

  // --- Government bodies and state media (statements only) ---
  { name: "IRNA", domains: ["irna.ir"], tier: "state", aliases: ["IRNA", "ایرنا"] },
  { name: "Tasnim", domains: ["tasnimnews.com"], tier: "state", aliases: ["Tasnim", "خبرگزاری تسنیم"] },
  { name: "Fars News", domains: ["farsnews.ir"], tier: "state", aliases: ["Fars News", "خبرگزاری فارس"] },
  { name: "Press TV", domains: ["presstv.ir"], tier: "state" },
  { name: "Government of Israel", domains: ["gov.il"], tier: "state" },
  { name: "Israel Defense Forces", domains: ["idf.il"], tier: "state" },
  { name: "US Central Command", domains: ["centcom.mil"], tier: "state" },
];

/** Every domain the outside check may search or open. */
export function allowedDomains(outlets: Outlet[] = OUTLETS): string[] {
  return [...new Set(outlets.flatMap((o) => o.domains))];
}
