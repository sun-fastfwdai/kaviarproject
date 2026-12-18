/**
 * Every word on the public pages, in one place. People skim: a heading says what they get, and one short line is the most anything
 * gets. Every public page is here in English and in Korean.
 */
export type Lang = "en" | "ko";
export type Who = "brands" | "agencies" | "creators";
export type Hue = "blue" | "yellow" | "pink" | "red";
/** The five things Kaviar does for a brand, in the order a product grows. */
export type OfferId = "test" | "growth" | "online" | "offline" | "brand";
export type CaseId = OfferId | "picked" | "handled" | "rights" | "seeding" | "ugc" | "cuts" | "orders" | "stock" | "sales";
/** The little example on each picture. Always labelled as an example. */
export type Card = { title: string; state: string; rows?: [string, string][]; chips?: string[]; num?: [number, string]; bars?: boolean };
export type Case = { id: CaseId; name: string; short: string; text: string; card: Card };
export type Step = { hue: Hue; name: string; text: string };

/** Each kind of visitor has one page, one sign-in and one sign-up: nobody is asked what they are. */
export const DOORS: Record<Who, { page: string; login: string; join: string }> = {
  brands: { page: "/for/brands", login: "/portal/login", join: "/portal/join" },
  agencies: { page: "/for/agencies", login: "/agency/login", join: "/agency/join" },
  creators: { page: "/for/creators", login: "/creator/login", join: "/creator/join" },
};
/** The public address of the site. */
export const SITE = "https://kaviarproject.com";
/** Two things worth a page of their own, linked from the home page. */
export type Topic = "ugc" | "retail";
export const TOPIC: Record<Topic, string> = { ugc: "/ugc", retail: "/online-retail" };
/** The same address in the reader's language. */
export const topicHref = (path: string, lang: Lang) => (lang === "ko" ? "/ko" : "") + path;
export const WHO: Who[] = ["brands", "agencies", "creators"];
export const HUE: Record<Who, Hue> = { brands: "red", agencies: "blue", creators: "pink" };

const en = {
  nav: { brands: "Brands", agencies: "Agencies", creators: "Creators", signIn: "Sign in", join: "Create account", call: "Book a call", menu: "Menu", close: "Close", how: "See how it works", more: "Learn more", ugc: "Creator videos", retail: "Online retail", what: "What we do", who: "Who it’s for", for: { brands: "For brands", agencies: "For agencies", creators: "For creators" }, amazonSellers: "For Amazon sellers" },
  home: {
    title: "Kaviar: creator videos, ads and retail for brands", description: "Creators film your product. AI turns each video into more ads. Online shops and stores sell it. You approve every spend.",
    h1: ["We grow", "brands."], lead: "Creator videos, ads and retail, from one team.", typed: "finding your buyers",
    pearls: [["Kaviar", "Small pearls, big value."], ["Creator videos", "Filmed by real people."], ["AI ads", "Ten from one video."], ["Online retail", "Sold in many shops."]],
    doors: { brands: "Sell in more places", agencies: "Creator videos for clients", creators: "Get products, make videos" },
    say: { text: "Creators film your product and post it. AI turns each video into more ads. Online shops and stores sell it.", end: "You approve every spend." },
    ride: { hint: "Scroll to drive", start: "Follow one product.", stops: { brand: "We help make it.", test: "Creators film it.", growth: "One video becomes ten ads.", online: "It sells online.", offline: "It lands on shelves." }, end: "One team. Every shelf." },
    offers: "What we do", ways: "One Kaviar, three ways in.", film: "Made by creators",
    online: { label: "Online syndication", title: ["List once.", "Sell everywhere."], facts: [["List once", "One sheet with all your products."], ["1,500 online retailers", "They sell it on their own sites."], ["You ship", "Only when it sells."]] },
    joined: [["Creators", " and ads,"], ["shops", " and stores."]],
    cta: ["Tell us what", "you sell."],
  },
  films: ["Unboxing", "First try", "Before and after", "Everyday use"],
  works: "Works with",
  offers: [
    { id: "test", name: "Market validation", short: "Creators test it first", text: "We send creators a brief and your product. They film it and post it, and AI turns the best video into more ads.", card: { title: "Three videos · Example", state: "Testing", rows: [["Unboxing", "Trying"], ["Before and after", "Best so far"], ["Morning routine", "Trying"]] } },
    { id: "growth", name: "Growth strategy", short: "Spend where it pays", text: "See where the next dollar should go before you spend it.", card: { title: "Next week · Example", state: "Predicted", rows: [["Best video", "Spend more"], ["Old photo ad", "Stop"]], bars: true } },
    { id: "online", name: "Online retail", short: "1,500 online retailers", text: "1,500 online retailers can sell it. You ship when it sells.", card: { title: "Online retail", state: "Network", num: [1500, "online retailers"], chips: ["Listed", "Sold", "You ship"] } },
    { id: "offline", name: "Offline retail", short: "Onto real shelves", text: "We put your product in front of store buyers.", card: { title: "Store buyer · Example", state: "Talking", chips: ["Sample", "Meeting", "On the shelf"], rows: [["Shelf test", "6 stores"]] } },
    { id: "brand", name: "Build your brand", short: "From idea to launch", text: "Bring an idea. We help design it, make it and launch it.", card: { title: "New product · Example", state: "Making it", rows: [["Design", "Done"], ["Sample", "Approved"], ["Launch", "Next"]] } },
  ] as Case[],
  ways: {
    agencies: { for: "Several clients", line: "Creator videos, done for you.", list: ["Creators picked for you", "Usage rights included", "Every client on one screen"] },
    brands: { for: "Example campaign", line: "Nothing is spent until you say yes.", list: ["Tested by creators first", "Ads from your own photos", "Online shops and stores"], waiting: "Waiting for you", yes: "You said yes", spent: "spent", spend: "to spend" },
    creators: { for: "You and a phone", line: "Products sent to you.", list: ["Free to apply", "A brief that says what to film", "Everything in one place"] },
  },
  brands: {
    title: "Kaviar for brands", description: "Creators film your product, AI makes the ads, and you sell online and in stores.",
    h1: ["Sell more, in", "more places."], lead: "Whatever you sell, wherever you sell it.", typed: "getting to know your brand",
    log: ["Filmed by creators", "AI makes the ads", "You say yes", "Sold online", "On the shelf"],
    facts: [["Made for", "Any brand"], ["At", "Any stage"], ["Spends", "Only when you say yes"]],
    offers: ["Five ways", "to grow."],
    does: "Behind every ad", doing: [["Plan", "You see it first"], ["Control", "You approve the spend"], ["Reason", "Every ad has one"], ["Quality", "Checked before it runs"], ["Profit", "Profit, not clicks"], ["Proof", "Every ad matched to its orders"]],
    how: "How it works",
    steps: [
      { hue: "blue", name: "Tell us about your brand", text: "Your website is enough to start." },
      { hue: "yellow", name: "Say yes to the plan", text: "You see the ads and the budget first." },
      { hue: "red", name: "Go live", text: "What loses money is paused." },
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
  nav: { brands: "브랜드", agencies: "에이전시", creators: "크리에이터", signIn: "로그인", join: "가입하기", call: "상담 신청", menu: "메뉴", close: "닫기", how: "진행 방식", more: "자세히 보기", ugc: "크리에이터 영상", retail: "온라인 유통", what: "하는 일", who: "대상", for: { brands: "브랜드", agencies: "에이전시", creators: "크리에이터 지원" }, amazonSellers: "For Amazon sellers" },
  home: {
    title: "Kaviar: 크리에이터 영상, 광고, 유통을 한 번에", description: "크리에이터가 제품을 촬영하고, AI가 영상 하나를 여러 광고로 만들고, 온라인과 매장에서 판매합니다. 모든 지출은 직접 승인합니다.",
    h1: ["브랜드를", "키웁니다."], lead: "크리에이터 영상, 광고, 유통까지 한 팀이 합니다.", typed: "고객을 찾는 중",
    pearls: [["Kaviar", "작은 알, 큰 가치."], ["크리에이터 영상", "진짜 사람이 찍습니다."], ["AI 광고", "영상 하나로 열 편."], ["온라인 유통", "수많은 매장에서 판매."]],
    doors: { brands: "더 많은 곳에서 판매", agencies: "고객사를 위한 크리에이터 영상", creators: "제품 받고 영상 만들기" },
    say: { text: "크리에이터가 제품을 촬영하고 직접 올립니다. AI가 영상 하나를 여러 광고로 만듭니다. 온라인과 매장에서 판매합니다.", end: "모든 지출은 직접 승인합니다." },
    ride: { hint: "스크롤하면 출발합니다", start: "제품 하나를 따라가 보세요.", stops: { brand: "함께 만들고", test: "크리에이터가 찍고", growth: "영상 하나가 광고 열 편이 되고", online: "온라인에서 팔리고", offline: "매장에 진열됩니다." }, end: "하나의 팀. 모든 매장." },
    offers: "하는 일", ways: "누구든, 바로 시작하세요.", film: "크리에이터가 만듭니다",
    online: { label: "온라인 유통", title: ["한 번 등록하고", "어디서나 판매."], facts: [["한 번만 등록", "제품 목록 하나면 됩니다."], ["온라인 리테일러 1,500곳", "각자의 사이트에서 판매합니다."], ["발송", "팔렸을 때만 보내세요."]] },
    joined: [["크리에이터", "와 광고,"], ["온라인", "과 매장."]],
    cta: ["무엇을", "파시나요?"],
  },
  films: ["언박싱", "첫 사용", "전후 비교", "일상 사용"],
  works: "연동",
  offers: [
    { id: "test", name: "시장 검증", short: "크리에이터가 먼저 테스트", text: "크리에이터에게 브리프와 제품을 보냅니다. 직접 촬영해 올리고, 가장 좋은 영상은 AI가 여러 광고로 만듭니다.", card: { title: "영상 3개 · 예시", state: "테스트 중", rows: [["언박싱", "테스트"], ["전후 비교", "가장 좋음"], ["아침 루틴", "테스트"]] } },
    { id: "growth", name: "성장 전략", short: "되는 곳에만 지출", text: "쓰기 전에, 다음 예산이 어디로 가야 하는지 보여 드립니다.", card: { title: "다음 주 · 예시", state: "예측", rows: [["가장 좋은 영상", "더 지출"], ["오래된 사진 광고", "중단"]], bars: true } },
    { id: "online", name: "온라인 유통", short: "온라인 리테일러 1,500곳", text: "온라인 리테일러 1,500곳에서 판매합니다. 팔리면 그때 보내세요.", card: { title: "온라인 유통", state: "네트워크", num: [1500, "온라인 리테일러"], chips: ["등록", "판매", "발송"] } },
    { id: "offline", name: "오프라인 유통", short: "실제 매장 진열", text: "매장 바이어에게 제품을 직접 소개합니다.", card: { title: "매장 바이어 · 예시", state: "논의 중", chips: ["샘플", "미팅", "진열"], rows: [["매장 테스트", "6곳"]] } },
    { id: "brand", name: "브랜드 만들기", short: "아이디어부터 출시까지", text: "아이디어만 있으면 됩니다. 디자인, 생산, 출시를 함께합니다.", card: { title: "새 제품 · 예시", state: "생산 중", rows: [["디자인", "완료"], ["샘플", "승인"], ["출시", "다음"]] } },
  ],
  ways: {
    agencies: { for: "여러 고객사", line: "크리에이터 영상을 맡기세요.", list: ["맞는 크리에이터 선정", "사용권 포함", "모든 고객사를 한 화면에서"] },
    brands: { for: "예시 캠페인", line: "승인 전에는 지출되지 않습니다.", list: ["크리에이터가 먼저 검증", "내 제품 사진으로 만든 광고", "온라인과 매장 유통"], waiting: "승인 대기", yes: "승인 완료", spent: "지출", spend: "예정" },
    creators: { for: "휴대폰 하나면 충분", line: "제품을 보내 드립니다.", list: ["무료 지원", "무엇을 찍을지 알려 주는 브리프", "모든 진행을 한곳에서"] },
  },
  brands: {
    title: "브랜드를 위한 Kaviar", description: "크리에이터가 촬영하고, AI가 광고를 만들고, 온라인과 매장에서 판매합니다.",
    h1: ["더 많이,", "더 많은 곳에."], lead: "무엇을 팔든, 어디서 팔든.", typed: "브랜드를 알아보는 중",
    log: ["크리에이터 촬영", "AI 광고 제작", "직접 승인", "온라인 판매", "매장 진열"],
    facts: [["대상", "모든 브랜드"], ["단계", "어디서든 시작"], ["지출", "승인한 뒤에만"]],
    offers: ["성장하는", "다섯 가지 방법."],
    does: "모든 광고의 뒤에는", doing: [["계획", "먼저 보여 드림"], ["통제", "지출은 직접 승인"], ["근거", "광고마다 이유가 있음"], ["품질", "집행 전 검수"], ["이익", "클릭보다 이익"], ["증거", "광고마다 연결된 주문"]],
    how: "진행 방식",
    steps: [
      { hue: "blue", name: "브랜드 소개", text: "웹사이트만 있어도 시작할 수 있습니다." },
      { hue: "yellow", name: "계획 승인", text: "광고와 예산을 먼저 확인하세요." },
      { hue: "red", name: "광고 시작", text: "손해 보는 광고는 멈춥니다." },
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
    { id: "rights", name: "Rights included", short: "", text: "Every creator signs an agreement. Use the videos in ads and on social.", card: { title: "Usage rights · Example", state: "Signed", rows: [["Ads", "Yes"], ["Social", "Yes"], ["AI versions", "Yes"]] } },
  ] as Case[],
  how: "How it works",
  steps: [
    { hue: "blue", name: "Send a brief", text: "The client, the product, the idea." },
    { hue: "yellow", name: "Creators film it", text: "We pick them, ship to them and check the work." },
    { hue: "red", name: "Use the videos", text: "The rights come with them." },
  ] as Step[],
  cross: ["New to creator videos?", "See how they work"],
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
    { id: "rights", name: "사용권 포함", short: "", text: "모든 크리에이터가 계약서에 서명합니다. 광고와 소셜에 쓰세요.", card: { title: "사용권 · 예시", state: "서명 완료", rows: [["광고", "가능"], ["소셜", "가능"], ["AI 버전", "가능"]] } },
  ],
  how: "진행 방식",
  steps: [
    { hue: "blue", name: "브리프 전달", text: "고객사, 제품, 아이디어를 알려 주세요." },
    { hue: "yellow", name: "크리에이터 촬영", text: "선정, 배송, 검수까지 저희가 합니다." },
    { hue: "red", name: "영상 사용", text: "사용권이 함께 제공됩니다." },
  ],
  cross: ["크리에이터 영상이 처음이신가요?", "진행 방식 보기"],
  cta: ["첫 브리프를", "보내 보세요."],
};
export const AGENCIES: Record<Lang, typeof agenciesEn> = { en: agenciesEn, ko: agenciesKo };

const creatorsEn = {
  title: "Kaviar for creators", description: "Get products, make videos. Apply to a campaign for free. If you are picked, we send the product.",
  h1: ["Get products.", "Make videos."], lead: "Apply for free. If you are picked, we send the product.", typed: "packing your product", join: "Join free",
  log: ["Brief arrives", "You sign", "Product arrives", "Film it", "Send it", "Post it"],
  facts: [["To apply", "Free"], ["We send", "The product"], ["Pay", "On some campaigns"]],
  open: "Open campaigns", none: "Nothing open right now.", noneText: "Join, and briefs that fit you arrive by email.", apply: "Apply", gifted: "Free product", paid: "Product and pay",
  how: "How it works",
  steps: [
    { hue: "blue", name: "Say yes to a brief", text: "Free to apply. You sign a short agreement." },
    { hue: "yellow", name: "Get the product", text: "We ship it if you are picked." },
    { hue: "red", name: "Film it, send it, post it", text: "The brief says what to show." },
  ] as Step[],
  faq: "Questions",
  faqs: [
    ["What does it cost me?", "Nothing. Joining is free, and so is the product."],
    ["Do I get paid?", "On some campaigns. It says so before you accept."],
    ["Where is my video used?", "On your own social media, and by the brand, including ads and versions edited with AI. The agreement says where, before you sign."],
  ],
  cross: ["Have a brand?", "Get creator videos"],
  cta: ["Ready", "to film?"],
};
const creatorsKo: typeof creatorsEn = {
  title: "크리에이터를 위한 Kaviar", description: "제품을 받고 영상을 만드세요. 지원은 무료이며, 선정되면 제품을 보내 드립니다.",
  h1: ["제품 받고", "영상 만들기."], lead: "지원은 무료입니다. 선정되면 제품을 보내 드립니다.", typed: "제품을 포장하는 중", join: "무료로 시작",
  log: ["브리프 도착", "서명", "제품 도착", "촬영", "영상 전달", "업로드"],
  facts: [["지원", "무료"], ["제공", "제품"], ["보수", "일부 캠페인"]],
  open: "모집 중인 캠페인", none: "지금은 모집 중인 캠페인이 없습니다.", noneText: "가입하면 맞는 브리프를 이메일로 보내 드립니다.", apply: "지원하기", gifted: "제품 제공", paid: "제품과 보수",
  how: "진행 방식",
  steps: [
    { hue: "blue", name: "브리프 수락", text: "지원은 무료입니다. 짧은 계약서에 서명합니다." },
    { hue: "yellow", name: "제품 받기", text: "선정되면 보내 드립니다." },
    { hue: "red", name: "촬영하고, 보내고, 올리기", text: "무엇을 보여 줄지 브리프에 있습니다." },
  ],
  faq: "자주 묻는 질문",
  faqs: [
    ["비용이 드나요?", "아니요. 가입도 제품도 무료입니다."],
    ["보수를 받나요?", "일부 캠페인에서 지급합니다. 수락하기 전에 알 수 있습니다."],
    ["제 영상은 어디에 쓰이나요?", "본인의 소셜 계정과 브랜드에서 쓰입니다. 광고와 AI로 편집한 버전도 포함됩니다. 어디에 쓰이는지 서명하기 전에 확인할 수 있습니다."],
  ],
  cross: ["브랜드이신가요?", "크리에이터 영상 받기"],
  cta: ["촬영할", "준비 되셨나요?"],
};
export const CREATORS: Record<Lang, typeof creatorsEn> = { en: creatorsEn, ko: creatorsKo };

/**
 * What other platforms charge: the layout and companies are Sun's table, each cell read on the company's own pricing page on 18 December
 * 2026. sideshift.app/plans/brands: a plan, $210 a month billed yearly, brands set creators' pay, AI tools included. insense.pro/pricing:
 * from $100 a video, with a plan from $500 a month. useclip.com/pricing: from $124, variations $60 each. usetwirl.com/pricing in dollars:
 * from $325 (at 60 videos; $440 at ten), posting on request, variations $80 each. Read them again before changing a cell, and never
 * write that a company has no service it sells.
 */
export type RivalId = "sideshift" | "insense" | "clip" | "twirl";
export const RIVALS: { id: RivalId; name: string; price: string }[] = [
  { id: "sideshift", name: "SideShift", price: "$210" }, { id: "insense", name: "Insense", price: "$100+" }, { id: "clip", name: "Clip", price: "$124+" }, { id: "twirl", name: "Twirl", price: "$325+" },
];
/** How seeding, creator videos and ad variations work. The price and the number of variations are from Sun's own page. */
const ugcEn = {
  title: "Creator videos: seeding, UGC and AI ad variations · Kaviar", description: "U.S. creators film your product and post it on their own social media. Usage rights are signed, and AI turns each video into ten or more ads.",
  h1: ["Real creators.", "Real videos."], lead: "Creators film your product and post it. You get the rights, and AI turns each video into more ads.", typed: "matching creators",
  log: ["Brief sent", "Creator signs", "Video filmed", "Sent to us", "Posted on social", "AI makes the ads"],
  facts: [["A video", "$60"], ["Usage rights", "Signed"], ["Posting", "Included"], ["AI variations", "Included"]],
  flow: ["From brief", "to ads."],
  moments: [
    ["We send a brief", "What to film, shot by shot."],
    ["A creator signs", "The agreement gives the usage rights. We ship your product."],
    ["They film it", "At home, in their own words."],
    ["They send it to us", "We check every video."],
    ["They post it", "On their own social media."],
    ["AI makes more ads", "New openings and messages, all from the original video."],
  ],
  cross: ["Do you make videos?", "Join as a creator"],
  parts: ["Three things", "you get."],
  cases: [
    { id: "seeding", name: "Seeding", short: "", text: "Creators who fit your brand try your product and post about it on their own account.", card: { title: "One creator · Example", state: "Filming", rows: [["Match", "Skincare, 25 to 34"], ["Product", "Delivered"], ["Post", "Next"]] } },
    { id: "ugc", name: "UGC videos", short: "", text: "The original video, filmed to your brief, with signed rights to use it in ads and on social.", card: { title: "Your brief · Example", state: "Checked", rows: [["Opens with", "The problem"], ["Length", "30 seconds"], ["Usage rights", "Signed"]] } },
    { id: "cuts", name: "AI ad variations", short: "", text: "AI edits the original into new ads. The best one gets the budget.", card: { title: "One video · Example", state: "Testing", rows: [["Before and after", "Best so far"], ["Dry skin", "Trying"], ["Sale", "Stopped"]] } },
  ] as Case[],
  cuts: ["One video in.", "Ten ads out."], cutsNote: "Made with AI · Example",
  price: { label: "What it costs", num: "$60", per: "a video", list: ["A creator matched to your brand", "Signed usage rights", "Posted on the creator’s own social media", "10+ AI ad variations"] },
  compare: {
    title: "How we compare", rows: ["Creator UGC", "Creator social posting", "AI ad creation and variations"], ours: ["a video", "Free", "Included"],
    cells: {
      sideshift: ["a month, billed yearly, plus creator pay", "You set the pay", "AI tools in the plan"], insense: ["a video, plus a plan from $500 a month", "Not listed", "Not listed"],
      clip: ["a video", "Not listed", "Variations, $60 each"], twirl: ["a video", "On request", "Variations, $80 each"],
    },
    note: "Starting prices from each company’s own pricing page, 18 December 2026. Prices change, and what is included differs.",
  },
  cta: ["Send us", "your product."],
};
const ugcKo: typeof ugcEn = {
  title: "크리에이터 영상: 시딩, UGC, AI 광고 · Kaviar", description: "미국 크리에이터가 제품을 촬영하고 자신의 소셜 계정에 올립니다. 사용권 계약이 포함되며, AI가 영상 하나로 열 편이 넘는 광고를 만듭니다.",
  h1: ["진짜 크리에이터.", "진짜 영상."], lead: "크리에이터가 제품을 촬영하고 직접 올립니다. 사용권은 브랜드가 받고, AI가 여러 광고로 만듭니다.", typed: "크리에이터를 찾는 중",
  log: ["브리프 전달", "계약 서명", "영상 촬영", "영상 전달", "소셜 업로드", "AI 광고 제작"],
  facts: [["영상 하나", "$60"], ["사용권", "서명 완료"], ["소셜 업로드", "포함"], ["AI 변형", "포함"]],
  flow: ["브리프에서", "광고까지."],
  moments: [
    ["브리프를 보냅니다", "무엇을 찍을지, 장면별로."],
    ["크리에이터가 서명합니다", "계약서에 사용권이 포함됩니다. 제품도 보내 드립니다."],
    ["촬영합니다", "집에서, 평소 말투로."],
    ["영상을 보내옵니다", "모든 영상은 저희가 검수합니다."],
    ["직접 올립니다", "크리에이터 본인의 소셜 계정에."],
    ["AI가 광고를 더 만듭니다", "원본 영상으로 첫 장면과 메시지를 새로 만듭니다."],
  ],
  cross: ["영상을 만드시나요?", "크리에이터로 참여하기"],
  parts: ["이렇게", "받습니다."],
  cases: [
    { id: "seeding", name: "시딩", short: "", text: "브랜드와 맞는 크리에이터가 제품을 써 보고 자기 계정에 올립니다.", card: { title: "크리에이터 · 예시", state: "촬영 중", rows: [["매칭", "스킨케어, 25~34세"], ["제품", "도착"], ["업로드", "다음"]] } },
    { id: "ugc", name: "UGC 영상", short: "", text: "브리프에 맞춰 촬영한 원본 영상입니다. 광고와 소셜에 쓸 수 있는 사용권이 포함됩니다.", card: { title: "브리프 · 예시", state: "검수 완료", rows: [["시작", "고민"], ["길이", "30초"], ["사용권", "서명 완료"]] } },
    { id: "cuts", name: "AI 광고 변형", short: "", text: "AI가 원본을 새로운 광고로 편집합니다. 가장 좋은 광고에 예산을 씁니다.", card: { title: "영상 하나 · 예시", state: "테스트 중", rows: [["전후 비교", "가장 좋음"], ["건조한 피부", "테스트"], ["할인", "중단"]] } },
  ],
  cuts: ["영상 하나로", "광고 열 편."], cutsNote: "AI 제작 · 예시",
  price: { label: "비용", num: "$60", per: "영상 하나", list: ["브랜드에 맞는 크리에이터", "서명된 사용권", "크리에이터 본인의 소셜 계정에 업로드", "AI 광고 변형 10편 이상"] },
  compare: {
    title: "가격 비교", rows: ["크리에이터 UGC", "크리에이터 소셜 업로드", "AI 광고 제작과 변형"], ours: ["영상 하나", "무료", "포함"],
    cells: {
      sideshift: ["월 요금(연간 결제), 크리에이터 보수 별도", "보수는 직접 결정", "요금제에 AI 도구 포함"], insense: ["영상 하나, 월 $500부터 요금제 별도", "표시 없음", "표시 없음"],
      clip: ["영상 하나", "표시 없음", "변형 개당 $60"], twirl: ["영상 하나", "요청 시", "변형 개당 $80"],
    },
    note: "2026년 12월 18일, 각 회사의 요금 페이지에 표시된 시작 가격입니다. 가격은 바뀔 수 있고 포함 항목은 서로 다릅니다.",
  },
  cta: ["제품을", "보내 주세요."],
};
export const UGC: Record<Lang, typeof ugcEn> = { en: ugcEn, ko: ugcKo };

/** Online retail: one list of products, sold by many online shops, shipped by the brand. */
const retailEn = {
  title: "Online retail: list once, sell everywhere · Kaviar", description: "1,500 online retailers can sell your product. Send one linesheet, and ship when it sells.",
  h1: ["List once.", "Sell everywhere."], lead: "1,500 online retailers can sell your product. You ship when it sells.", typed: "opening new shops",
  log: ["Linesheet in", "Checked", "Listed", "Sold", "Shipped"],
  facts: [["Retailers", "1,500 online"], ["You send", "One linesheet"], ["Your stock", "Stays with you"]],
  many: ["One product.", "Many shops."], count: "online retailers",
  how: "How it works",
  steps: [
    { hue: "blue", name: "Send your linesheet", text: "Products, prices and pictures, in one file." },
    { hue: "yellow", name: "We apply for you", text: "We check it, then send it to retailers." },
    { hue: "red", name: "You ship", text: "An order comes in. You send the parcel." },
  ] as Step[],
  parts: ["All in", "one place."],
  cases: [
    { id: "orders", name: "Orders", short: "", text: "Which shop sold it, and what to ship.", card: { title: "New order · Example", state: "To ship", rows: [["Shop", "Online retailer"], ["Product", "Glow serum"], ["Quantity", "2"]] } },
    { id: "stock", name: "Stock", short: "", text: "What is listed online, and how much is left.", card: { title: "Your stock · Example", state: "Listed", rows: [["Glow serum", "120"], ["Cream", "64"], ["Lip tint", "Low"]] } },
    { id: "sales", name: "Sales", short: "", text: "Sales by shop, and your invoices.", card: { title: "This month · Example", state: "Selling", bars: true, rows: [["Best shop", "Beauty"], ["Invoice", "Ready"]] } },
  ] as Case[],
  faq: "Questions",
  faqs: [
    ["Do I need my own online store?", "No. A linesheet is enough."],
    ["Do I send stock to the retailers?", "No. It stays with you until a shopper buys."],
    ["Can something go live without a check?", "No. We check your profile and products first."],
  ],
  cta: ["Put it in", "more shops."],
};
const retailKo: typeof retailEn = {
  title: "온라인 유통: 한 번 등록하고 어디서나 판매 · Kaviar", description: "온라인 리테일러 1,500곳에서 제품을 판매할 수 있습니다. 제품 목록 하나만 보내고, 팔리면 발송하세요.",
  h1: ["한 번 등록하고", "어디서나 판매."], lead: "온라인 리테일러 1,500곳에서 판매합니다. 팔리면 그때 보내세요.", typed: "새 매장을 여는 중",
  log: ["제품 목록 전달", "검수", "등록", "판매", "발송"],
  facts: [["리테일러", "온라인 1,500곳"], ["보낼 것", "제품 목록 하나"], ["재고", "직접 보관"]],
  many: ["제품 하나.", "수많은 매장."], count: "온라인 리테일러",
  how: "진행 방식",
  steps: [
    { hue: "blue", name: "제품 목록 보내기", text: "제품, 가격, 사진을 파일 하나로." },
    { hue: "yellow", name: "입점 신청은 저희가", text: "검수한 뒤 리테일러에게 보냅니다." },
    { hue: "red", name: "발송하기", text: "주문이 들어오면 제품을 보내세요." },
  ],
  parts: ["모든 것을", "한곳에서."],
  cases: [
    { id: "orders", name: "주문", short: "", text: "어디서 팔렸는지, 무엇을 보낼지 보여 드립니다.", card: { title: "새 주문 · 예시", state: "발송 대기", rows: [["판매처", "온라인 리테일러"], ["제품", "글로우 세럼"], ["수량", "2"]] } },
    { id: "stock", name: "재고", short: "", text: "온라인에 등록된 제품과 남은 수량.", card: { title: "재고 · 예시", state: "등록됨", rows: [["글로우 세럼", "120"], ["크림", "64"], ["립 틴트", "부족"]] } },
    { id: "sales", name: "매출", short: "", text: "판매처별 매출과 청구서.", card: { title: "이번 달 · 예시", state: "판매 중", bars: true, rows: [["가장 잘 팔린 곳", "뷰티"], ["청구서", "준비됨"]] } },
  ],
  faq: "자주 묻는 질문",
  faqs: [
    ["온라인 스토어가 있어야 하나요?", "아니요. 제품 목록만 있으면 됩니다."],
    ["리테일러에게 재고를 보내나요?", "아니요. 팔릴 때까지 직접 보관합니다."],
    ["검수 없이 등록될 수 있나요?", "아니요. 브랜드 정보와 제품을 먼저 확인합니다."],
  ],
  cta: ["더 많은 매장에", "입점하세요."],
};
export const RETAIL: Record<Lang, typeof retailEn> = { en: retailEn, ko: retailKo };

export type AuthWho = Who | "all" | "team";
/** The big line beside a sign-in or sign-up form. */
export const authLine = (who: AuthWho, lang: Lang): string[] => (who === "brands" ? COPY[lang].brands.h1 : who === "agencies" ? AGENCIES[lang].h1 : who === "creators" ? CREATORS[lang].h1 : who === "team" ? ["Welcome", "back."] : COPY[lang].home.h1);
