/**
 * Every word on the public pages, in one place. People skim: a heading says what they get, and one short line is the most anything
 * gets. Every public page is here in English and in Korean.
 */
export type Lang = "en" | "ko";
export type Who = "brands" | "agencies" | "creators";
export type Hue = "blue" | "yellow" | "pink" | "red";
/** The five things Kaviar does for a brand, in the order a product grows. */
export type OfferId = "test" | "growth" | "online" | "offline" | "brand";
export type CaseId = OfferId | "picked" | "handled" | "rights";
/** The little example on each picture. Always labelled as an example. */
export type Card = { title: string; state: string; rows?: [string, string][]; chips?: string[]; num?: [number, string]; bars?: boolean };
export type Case = { id: CaseId; name: string; short: string; text: string; card: Card };
export type Step = { hue: Hue; icon: string; name: string; text: string };

/** Each kind of visitor has one page, one sign-in and one sign-up: nobody is asked what they are. */
export const DOORS: Record<Who, { page: string; login: string; join: string }> = {
  brands: { page: "/for/brands", login: "/portal/login", join: "/portal/join" },
  agencies: { page: "/for/agencies", login: "/agency/login", join: "/agency/join" },
  creators: { page: "/for/creators", login: "/creator/login", join: "/creator/join" },
};
export const WHO: Who[] = ["brands", "agencies", "creators"];
export const HUE: Record<Who, Hue> = { brands: "red", agencies: "blue", creators: "pink" };

const en = {
  nav: { brands: "Brands", agencies: "Agencies", creators: "Creators", signIn: "Sign in", join: "Create account", call: "Book a call", menu: "Menu", close: "Close", how: "See how it works" },
  home: {
    title: "Kaviar: creator videos, ads and retail for brands", description: "Kaviar tests your product with creators, grows it with ads and gets it into stores. You approve every spend.",
    h1: ["We grow", "brands."], lead: "Creator videos, ads and retail, from one team.", typed: "finding your buyers",
    doors: { brands: "Sell in more places", agencies: "Creator videos for clients", creators: "Get products, make videos" },
    say: { text: "Kaviar tests your product with creators, grows it with ads and gets it into stores.", end: "You approve every spend." },
    ride: { hint: "Scroll to drive", start: "Follow one product.", stops: { brand: "We help make it.", test: "Creators film it.", growth: "The best video becomes the ad.", online: "It sells online.", offline: "It lands on shelves." }, end: "One team. Every shelf." },
    offers: "What we do", ways: "One Kaviar, three ways in.", film: "Made by creators",
    joined: [["Creators", " and ads,"], ["shops", " and stores."]],
    cta: ["Tell us what", "you sell."],
  },
  films: ["Unboxing", "First try", "Before and after", "Everyday use"],
  works: "Works with",
  offers: [
    { id: "test", name: "Market validation", short: "Creators test it first", text: "Creators make videos with your product. The best ones become ads.", card: { title: "Three videos · Example", state: "Testing", rows: [["Unboxing", "Trying"], ["Before and after", "Best so far"], ["Morning routine", "Trying"]] } },
    { id: "growth", name: "Growth strategy", short: "Spend where it pays", text: "See where the next dollar should go before you spend it.", card: { title: "Next week · Example", state: "Predicted", rows: [["Best video", "Spend more"], ["Old photo ad", "Stop"]], bars: true } },
    { id: "online", name: "Online retail", short: "12,000 online retailers", text: "12,000 online retailers can sell it. You ship when it sells.", card: { title: "Online retail", state: "Network", num: [12000, "online retailers"], chips: ["Listed", "Sold", "You ship"] } },
    { id: "offline", name: "Offline retail", short: "Onto real shelves", text: "We put your product in front of store buyers.", card: { title: "Store buyer · Example", state: "Talking", chips: ["Sample", "Meeting", "On the shelf"], rows: [["Shelf test", "6 stores"]] } },
    { id: "brand", name: "Build your brand", short: "From idea to launch", text: "Bring an idea. We help design it, make it and launch it.", card: { title: "New product · Example", state: "Making it", rows: [["Design", "Done"], ["Sample", "Approved"], ["Launch", "Next"]] } },
  ] as Case[],
  ways: {
    agencies: { for: "Several clients", line: "Creator videos, done for you.", list: ["Creators picked for you", "Usage rights included", "Every client on one screen"] },
    brands: { for: "Example campaign", line: "Nothing is spent until you say yes.", list: ["Tested by creators first", "Ads from your own photos", "Online shops and stores"], waiting: "Waiting for you", yes: "You said yes", spent: "spent", spend: "to spend" },
    creators: { for: "You and a phone", line: "Products sent to you.", list: ["Free to apply", "A brief that says what to film", "Everything in one place"] },
  },
  brands: {
    title: "Kaviar for brands", description: "Test your product with creators, grow it with ads, and sell it online and in stores.",
    h1: ["Sell more, in", "more places."], lead: "Whatever you sell, wherever you sell it.", typed: "getting to know your brand",
    log: ["Tested by creators", "Ads made", "You say yes", "Sold online", "On the shelf"],
    facts: [["Made for", "Any brand"], ["At", "Any stage"], ["Spends", "Only when you say yes"]],
    offers: ["Five ways", "to grow."],
    does: "Behind every ad", doing: [["Plan", "You see it first"], ["Control", "You approve the spend"], ["Reason", "Every ad has one"], ["Quality", "Checked before it runs"], ["Profit", "Profit, not clicks"], ["Proof", "Every ad matched to its orders"]],
    how: "How it works",
    steps: [
      { hue: "blue", icon: "nodes", name: "Tell us about your brand", text: "Your website is enough to start." },
      { hue: "yellow", icon: "ring", name: "Say yes to the plan", text: "You see the ads and the budget first." },
      { hue: "red", icon: "rocket", name: "Go live", text: "What loses money is paused." },
    ] as Step[],
    faq: "Questions",
    faqs: [
      ["Does it spend without asking?", "No. Every campaign waits for your yes."],
      ["Which brands is it for?", "Any brand, at any stage. All you need is a product or an idea."],
      ["Who owns the accounts and the data?", "You do. Leave any time."],
    ],
    cta: ["Start with", "your brand."],
  },
  foot: { line: "We grow brands.", privacy: "Privacy" },
  call: { title: "Book a call", thanks: "Thank you.", reply: "We reply by email to set up a time.", name: "Name", email: "Work email", brand: "Brand", store: "Website", more: "What do you want to sell more of?", send: "Send", sending: "Sending" },
};
export type Copy = typeof en;

const ko: Copy = {
  nav: { brands: "브랜드", agencies: "에이전시", creators: "크리에이터", signIn: "로그인", join: "가입하기", call: "상담 신청", menu: "메뉴", close: "닫기", how: "진행 방식" },
  home: {
    title: "Kaviar: 크리에이터 영상, 광고, 유통을 한 번에", description: "크리에이터와 함께 제품을 검증하고, 광고로 키우고, 매장까지 연결합니다. 모든 지출은 직접 승인합니다.",
    h1: ["브랜드를", "키웁니다."], lead: "크리에이터 영상, 광고, 유통까지 한 팀이 합니다.", typed: "고객을 찾는 중",
    doors: { brands: "더 많은 곳에서 판매", agencies: "고객사를 위한 크리에이터 영상", creators: "제품 받고 영상 만들기" },
    say: { text: "크리에이터와 함께 제품을 검증하고, 광고로 키우고, 매장까지 연결합니다.", end: "모든 지출은 직접 승인합니다." },
    ride: { hint: "스크롤하면 출발합니다", start: "제품 하나를 따라가 보세요.", stops: { brand: "함께 만들고", test: "크리에이터가 찍고", growth: "가장 좋은 영상이 광고가 되고", online: "온라인에서 팔리고", offline: "매장에 진열됩니다." }, end: "하나의 팀. 모든 매장." },
    offers: "하는 일", ways: "누구든, 바로 시작하세요.", film: "크리에이터가 만듭니다",
    joined: [["크리에이터", "와 광고,"], ["온라인", "과 매장."]],
    cta: ["무엇을", "파시나요?"],
  },
  films: ["언박싱", "첫 사용", "전후 비교", "일상 사용"],
  works: "연동",
  offers: [
    { id: "test", name: "시장 검증", short: "크리에이터가 먼저 테스트", text: "크리에이터가 제품 영상을 만듭니다. 반응이 좋은 영상은 광고가 됩니다.", card: { title: "영상 3개 · 예시", state: "테스트 중", rows: [["언박싱", "테스트"], ["전후 비교", "가장 좋음"], ["아침 루틴", "테스트"]] } },
    { id: "growth", name: "성장 전략", short: "되는 곳에만 지출", text: "쓰기 전에, 다음 예산이 어디로 가야 하는지 보여 드립니다.", card: { title: "다음 주 · 예시", state: "예측", rows: [["가장 좋은 영상", "더 지출"], ["오래된 사진 광고", "중단"]], bars: true } },
    { id: "online", name: "온라인 유통", short: "온라인 리테일러 12,000곳", text: "온라인 리테일러 12,000곳에서 판매합니다. 팔리면 그때 보내세요.", card: { title: "온라인 유통", state: "네트워크", num: [12000, "온라인 리테일러"], chips: ["등록", "판매", "발송"] } },
    { id: "offline", name: "오프라인 유통", short: "실제 매장 진열", text: "매장 바이어에게 제품을 직접 소개합니다.", card: { title: "매장 바이어 · 예시", state: "논의 중", chips: ["샘플", "미팅", "진열"], rows: [["매장 테스트", "6곳"]] } },
    { id: "brand", name: "브랜드 만들기", short: "아이디어부터 출시까지", text: "아이디어만 있으면 됩니다. 디자인, 생산, 출시를 함께합니다.", card: { title: "새 제품 · 예시", state: "생산 중", rows: [["디자인", "완료"], ["샘플", "승인"], ["출시", "다음"]] } },
  ],
  ways: {
    agencies: { for: "여러 고객사", line: "크리에이터 영상을 맡기세요.", list: ["맞는 크리에이터 선정", "사용권 포함", "모든 고객사를 한 화면에서"] },
    brands: { for: "예시 캠페인", line: "승인 전에는 지출되지 않습니다.", list: ["크리에이터가 먼저 검증", "내 제품 사진으로 만든 광고", "온라인과 매장 유통"], waiting: "승인 대기", yes: "승인 완료", spent: "지출", spend: "예정" },
    creators: { for: "휴대폰 하나면 충분", line: "제품을 보내 드립니다.", list: ["무료 지원", "무엇을 찍을지 알려 주는 브리프", "모든 진행을 한곳에서"] },
  },
  brands: {
    title: "브랜드를 위한 Kaviar", description: "크리에이터와 제품을 검증하고, 광고로 키우고, 온라인과 매장에서 판매하세요.",
    h1: ["더 많이,", "더 많은 곳에."], lead: "무엇을 팔든, 어디서 팔든.", typed: "브랜드를 알아보는 중",
    log: ["크리에이터 검증", "광고 제작", "직접 승인", "온라인 판매", "매장 진열"],
    facts: [["대상", "모든 브랜드"], ["단계", "어디서든 시작"], ["지출", "승인한 뒤에만"]],
    offers: ["성장하는", "다섯 가지 방법."],
    does: "모든 광고의 뒤에는", doing: [["계획", "먼저 보여 드림"], ["통제", "지출은 직접 승인"], ["근거", "광고마다 이유가 있음"], ["품질", "집행 전 검수"], ["이익", "클릭보다 이익"], ["증거", "광고마다 연결된 주문"]],
    how: "진행 방식",
    steps: [
      { hue: "blue", icon: "nodes", name: "브랜드 소개", text: "웹사이트만 있어도 시작할 수 있습니다." },
      { hue: "yellow", icon: "ring", name: "계획 승인", text: "광고와 예산을 먼저 확인하세요." },
      { hue: "red", icon: "rocket", name: "광고 시작", text: "손해 보는 광고는 멈춥니다." },
    ],
    faq: "자주 묻는 질문",
    faqs: [
      ["묻지 않고 지출하나요?", "아니요. 모든 캠페인은 승인을 기다립니다."],
      ["어떤 브랜드가 쓸 수 있나요?", "모든 브랜드입니다. 제품이나 아이디어만 있으면 됩니다."],
      ["계정과 데이터는 누구 것인가요?", "브랜드의 것입니다. 언제든 그만둘 수 있습니다."],
    ],
    cta: ["내 브랜드로", "시작하세요."],
  },
  foot: { line: "브랜드를 키웁니다.", privacy: "개인정보" },
  call: { title: "상담 신청", thanks: "감사합니다.", reply: "이메일로 일정을 안내해 드리겠습니다.", name: "이름", email: "업무용 이메일", brand: "브랜드", store: "웹사이트", more: "무엇을 더 팔고 싶으신가요?", send: "보내기", sending: "보내는 중" },
};
export const COPY: Record<Lang, Copy> = { en, ko };

/** What an agency gets: creator videos, and nothing it would have to run itself. */
const agenciesEn = {
  title: "Kaviar for agencies", description: "Creator videos for your clients. Send a brief and we handle the creators, the shipping and the usage rights.",
  h1: ["Creator videos", "for your clients."], lead: "Send a brief. We handle the creators.", typed: "casting creators",
  log: ["Brief sent", "Creators picked", "Product shipped", "Videos checked", "Yours to use"],
  facts: [["For", "Agencies"], ["You get", "Creator videos"], ["Usage rights", "Included"]],
  get: ["What you", "get."],
  cases: [
    { id: "picked", name: "Creators who fit", short: "", text: "A shortlist for each client. You say yes or no.", card: { title: "Shortlist · Example", state: "Your yes", rows: [["Skincare, 18 to 24", "Yes"], ["Home cooking", "Yes"], ["Street fashion", "No"]] } },
    { id: "handled", name: "Everything handled", short: "", text: "Agreements, shipping and follow-ups.", card: { title: "One creator · Example", state: "On time", rows: [["Agreement", "Signed"], ["Product", "Delivered"], ["Video", "In review"]] } },
    { id: "rights", name: "Rights included", short: "", text: "Use the videos in ads, on social and in stores.", card: { title: "Where you can use it", state: "Included", rows: [["Ads", "Yes"], ["Social", "Yes"], ["In stores", "Yes"]] } },
  ] as Case[],
  how: "How it works",
  steps: [
    { hue: "blue", icon: "doc", name: "Send a brief", text: "The client, the product, the idea." },
    { hue: "yellow", icon: "video", name: "Creators film it", text: "We pick them, ship to them and check the work." },
    { hue: "red", icon: "check", name: "Use the videos", text: "The rights come with them." },
  ] as Step[],
  cta: ["Send your", "first brief."],
};
const agenciesKo: typeof agenciesEn = {
  title: "에이전시를 위한 Kaviar", description: "고객사를 위한 크리에이터 영상. 브리프만 보내면 크리에이터, 배송, 사용권까지 맡습니다.",
  h1: ["고객사를 위한", "크리에이터 영상."], lead: "브리프만 보내세요. 나머지는 저희가 합니다.", typed: "크리에이터를 찾는 중",
  log: ["브리프 전달", "크리에이터 선정", "제품 발송", "영상 검수", "바로 사용"],
  facts: [["대상", "에이전시"], ["결과물", "크리에이터 영상"], ["사용권", "포함"]],
  get: ["이렇게", "받습니다."],
  cases: [
    { id: "picked", name: "딱 맞는 크리에이터", short: "", text: "고객사마다 후보를 추려 드립니다. 고르기만 하세요.", card: { title: "후보 · 예시", state: "선택 대기", rows: [["스킨케어, 18~24세", "선택"], ["홈쿠킹", "선택"], ["스트리트 패션", "제외"]] } },
    { id: "handled", name: "진행은 저희가", short: "", text: "계약, 배송, 일정 관리까지 맡습니다.", card: { title: "크리에이터 · 예시", state: "일정대로", rows: [["계약", "서명"], ["제품", "도착"], ["영상", "검수 중"]] } },
    { id: "rights", name: "사용권 포함", short: "", text: "광고, 소셜, 매장에서 모두 쓸 수 있습니다.", card: { title: "사용할 수 있는 곳", state: "포함", rows: [["광고", "가능"], ["소셜", "가능"], ["매장", "가능"]] } },
  ],
  how: "진행 방식",
  steps: [
    { hue: "blue", icon: "doc", name: "브리프 전달", text: "고객사, 제품, 아이디어를 알려 주세요." },
    { hue: "yellow", icon: "video", name: "크리에이터 촬영", text: "선정, 배송, 검수까지 저희가 합니다." },
    { hue: "red", icon: "check", name: "영상 사용", text: "사용권이 함께 제공됩니다." },
  ],
  cta: ["첫 브리프를", "보내 보세요."],
};
export const AGENCIES: Record<Lang, typeof agenciesEn> = { en: agenciesEn, ko: agenciesKo };

const creatorsEn = {
  title: "Kaviar for creators", description: "Get products, make videos. Apply to a campaign for free. If you are picked, we send the product.",
  h1: ["Get products.", "Make videos."], lead: "Apply for free. If you are picked, we send the product.", typed: "packing your product", join: "Join free",
  log: ["Apply", "Get picked", "Product arrives", "Film it", "Approved"],
  facts: [["To apply", "Free"], ["We send", "The product"], ["Pay", "On some campaigns"]],
  open: "Open campaigns", none: "Nothing open right now.", noneText: "Join, and briefs that fit you arrive by email.", apply: "Apply", gifted: "Free product", paid: "Product and pay",
  how: "How it works",
  steps: [
    { hue: "blue", icon: "hand", name: "Apply", text: "Free, and takes a minute." },
    { hue: "yellow", icon: "box", name: "Get the product", text: "We ship it if you are picked." },
    { hue: "red", icon: "video", name: "Film it", text: "The brief says what to show." },
  ] as Step[],
  cta: ["Ready", "to film?"],
};
const creatorsKo: typeof creatorsEn = {
  title: "크리에이터를 위한 Kaviar", description: "제품을 받고 영상을 만드세요. 지원은 무료이며, 선정되면 제품을 보내 드립니다.",
  h1: ["제품 받고", "영상 만들기."], lead: "지원은 무료입니다. 선정되면 제품을 보내 드립니다.", typed: "제품을 포장하는 중", join: "무료로 시작",
  log: ["지원", "선정", "제품 도착", "촬영", "승인"],
  facts: [["지원", "무료"], ["제공", "제품"], ["보수", "일부 캠페인"]],
  open: "모집 중인 캠페인", none: "지금은 모집 중인 캠페인이 없습니다.", noneText: "가입하면 맞는 브리프를 이메일로 보내 드립니다.", apply: "지원하기", gifted: "제품 제공", paid: "제품과 보수",
  how: "진행 방식",
  steps: [
    { hue: "blue", icon: "hand", name: "지원", text: "무료이고 1분이면 됩니다." },
    { hue: "yellow", icon: "box", name: "제품 받기", text: "선정되면 보내 드립니다." },
    { hue: "red", icon: "video", name: "촬영", text: "무엇을 보여 줄지 브리프에 있습니다." },
  ],
  cta: ["촬영할", "준비 되셨나요?"],
};
export const CREATORS: Record<Lang, typeof creatorsEn> = { en: creatorsEn, ko: creatorsKo };

export type AuthWho = Who | "all" | "team";
/** The big line beside a sign-in or sign-up form. */
export const authLine = (who: AuthWho, lang: Lang): string[] => (who === "brands" ? COPY[lang].brands.h1 : who === "agencies" ? AGENCIES[lang].h1 : who === "creators" ? CREATORS[lang].h1 : who === "team" ? ["Welcome", "back."] : COPY[lang].home.h1);
