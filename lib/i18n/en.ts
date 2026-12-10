const en = {
  meta: {
    title: "People's Article",
    description: "First-hand accounts from people living the news, written up as articles.",
  },
  demo: {
    banner: "Demo version: no SMS is sent and nothing is kept. Sign in with any number and the code 000000.",
    draftNotice: "Demo: the AI assistant is not connected yet, so this \"draft\" is just your original text.",
  },
  nav: {
    home: "Home",
    login: "Sign in",
    logout: "Sign out",
    language: "Language",
    fakeNews: "Fake news",
    onReview: "On review",
    latest: "Latest",
  },
  home: {
    pilot: "Pilot: Israel and Iran. Hebrew, Persian and English.",
    privacyTitle: "How we protect you",
    privacy1: "We never store your phone number. We keep only a scrambled (hashed) copy to recognise you.",
    privacy2: "Your name is never shown. Published stories show only how many people reported them.",
    privacy3: "Do not include names, addresses or anything that could identify you or others.",
  },
  published: {
    title: "Published",
    empty: "Nothing has been published yet.",
    exampleBadge: "Example (demo only)",
    exampleHeadline: "Example headline",
    exampleBrief: "A short summary of the story appears here.",
    exampleBody:
      "Published stories show the article written from people's accounts, how many people reported it, and its label. This example is only shown in the demo.",
    witnesses: "{n} witnesses",
    labelCorroborated: "Witness-corroborated, no outside confirmation",
  },
  pages: {
    fakeNewsIntro: "Reports that our checks found to be false, or that reliable sources contradict.",
    onReviewIntro: "Stories people have reported that are still being checked. Nothing here is confirmed yet.",
    latestIntro: "The most recently published stories.",
    nothingYet: "Nothing here yet.",
  },
  login: {
    title: "Sign in with your phone",
    explain:
      "We send a one-time code by SMS. Foreign and virtual numbers are fine. We do not store your number.",
    phoneLabel: "Phone number, with country code",
    phonePlaceholder: "+972 50 123 4567",
    sendCode: "Send code",
    codeLabel: "6-digit code",
    verify: "Verify and continue",
    changeNumber: "Use a different number",
    sending: "Sending…",
    verifying: "Checking…",
    errors: {
      invalid_phone: "Please enter the full number starting with + and the country code.",
      invalid_code: "That code is not right or has expired. Please try again.",
      rate_limited: "Too many attempts. Please wait a few minutes and try again.",
      not_configured: "Sign-in is not set up yet on this server.",
      generic: "Something went wrong. Please try again.",
    },
  },
  write: {
    title: "Write your account",
    botWelcome:
      "Tell me what happened, in your own words and your own language. Include what you saw, where (city or area is enough) and when. Leave out names and anything that could identify you.",
    placeholder: "Write your account here…",
    signInNote: "Before the draft is made, you will be asked to sign in with your phone number.",
    countryLabel: "Country",
    countryNone: "Choose…",
    countries: { IL: "Israel", IR: "Iran" },
    placeLabel: "City or area (optional, keep it rough)",
    dateLabel: "When did it happen? (optional)",
    polish: "Turn into article draft",
    polishing: "Writing the draft…",
    draftIntro:
      "Here is an article draft. I only reworded what you wrote. Please check it carefully, edit anything that is wrong, then approve it.",
    draftTitleLabel: "Headline",
    draftBodyLabel: "Article draft",
    unclearTitle: "Things I was not sure about (I did not guess them):",
    factWarningTitle: "Please double-check: these numbers appear in the draft but not in your original text:",
    approve: "Approve and save",
    keepOriginal: "Save my original instead",
    startOver: "Start over",
    saving: "Saving…",
    saved:
      "Saved. Thank you. Your account is private and will be compared with others about the same event before anything is published.",
    writeAnother: "Write another account",
    tooLong: "Please keep one account under 10,000 characters.",
    tooShort: "Please write a little more so there is something to work with.",
    errors: {
      unauthorized: "Your session has ended. Please sign in again.",
      not_configured: "The writing assistant is not set up yet on this server.",
      refused: "The assistant could not work on this text. You can still save your original.",
      generic: "Something went wrong. Your text is still here; please try again.",
    },
  },
};

export default en;
export type Dictionary = typeof en;
