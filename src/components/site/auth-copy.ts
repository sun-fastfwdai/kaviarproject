import type { Lang } from "./copy";

/** The words on the sign-in and sign-up forms, and on a campaign's application form. */
const en = {
  signIn: "Sign in", signingIn: "Signing in", create: "Create account", creating: "Creating your account", google: "Continue with Google",
  email: "Email", workEmail: "Work email", password: "Password", show: "Show password", hide: "Hide password", min: "At least 10 characters",
  name: "Your name", brandName: "Brand name", website: "Website", optional: "optional", agency: "Agency",
  newHere: "New here?", haveOne: "Have an account?", brandDoor: "Brand sign-in", agencyDoor: "Agency sign-in",
  brandJoin: "Create your brand account", join: "Join", agencyJoin: "Create your agency account", expired: "This invite has expired", add: "Add", addBrand: "Add brand", adding: "Adding", later: "Not now", yourBrands: "Your brands",
  codeAsk: "Email me a code", sending: "Sending", usePassword: "Use a password", codeTitle: "Enter your code", sentTo: "Sent to", code: "6-digit code", codeAgain: "Send a new code",
  creatorJoin: "Join as a creator", handle: "Instagram or TikTok", country: "Country", addressHint: "Street, city, postal code, country", joinFree: "Join free",
  held: "Request sent", heldText: "Kaviar reviews new accounts. You’ll get an email when you can sign in.",
  who: { brands: "Your brand’s dashboard", agencies: "Your clients", creators: "Your briefs and videos" },
  apply: { send: "Send application", sending: "Sending", sent: "Application sent", sentText: "If you are picked, we email you and send the product.", phone: "Phone", payment: "How you’d like to be paid", paymentHint: "PayPal, bank or other", address: "Where to send the product", timeline: "Can you make the dates?", yes: "Yes", no: "No", note: "Anything about the dates", agree: "I agree to these terms", more: "Join Kaviar", failed: "Couldn’t send the form.",
    inTitle: "You’re in", inText: "We emailed you a link to your portal. You sign in with a 6-digit code.", portal: "Open your portal", closed: "This campaign is closed", closedText: "It isn’t taking anyone else right now." },
  stop: { ask: "Stop these emails?", text: "We won’t write to this address again:", go: "Stop emails", going: "Stopping", done: "You won’t hear from us again", back: "Changed your mind? Reply to any of our emails.", bad: "This link doesn’t work", badText: "Reply “stop” to the email instead.", failed: "That didn’t work. Try again." },
};
export type AuthCopy = typeof en;
const ko: AuthCopy = {
  signIn: "로그인", signingIn: "로그인 중", create: "가입하기", creating: "계정 만드는 중", google: "Google로 계속하기",
  email: "이메일", workEmail: "업무용 이메일", password: "비밀번호", show: "비밀번호 표시", hide: "비밀번호 숨기기", min: "10자 이상",
  name: "이름", brandName: "브랜드 이름", website: "웹사이트", optional: "선택", agency: "에이전시",
  newHere: "처음이신가요?", haveOne: "이미 계정이 있나요?", brandDoor: "브랜드 로그인", agencyDoor: "에이전시 로그인",
  brandJoin: "브랜드 계정 만들기", join: "참여하기:", agencyJoin: "에이전시 계정 만들기", expired: "만료된 초대입니다", add: "추가:", addBrand: "브랜드 추가", adding: "추가 중", later: "나중에", yourBrands: "내 브랜드",
  codeAsk: "이메일로 코드 받기", sending: "보내는 중", usePassword: "비밀번호로 로그인", codeTitle: "코드를 입력하세요", sentTo: "보낸 주소:", code: "6자리 코드", codeAgain: "코드 다시 받기",
  creatorJoin: "크리에이터로 가입하기", handle: "Instagram 또는 TikTok", country: "국가", addressHint: "도로명, 도시, 우편번호, 국가", joinFree: "무료로 가입",
  held: "신청이 접수되었습니다", heldText: "Kaviar가 계정을 확인합니다. 승인되면 이메일로 알려 드리고, 그때 로그인할 수 있습니다.",
  who: { brands: "브랜드 대시보드", agencies: "내 고객사", creators: "브리프와 영상" },
  apply: { send: "지원서 보내기", sending: "보내는 중", sent: "지원이 완료되었습니다", sentText: "선정되면 이메일로 알리고 제품을 보내 드립니다.", phone: "전화번호", payment: "보수 받을 방법", paymentHint: "PayPal, 은행 계좌 등", address: "제품 받을 주소", timeline: "일정이 가능한가요?", yes: "네", no: "아니요", note: "일정 관련 메모", agree: "위 조건에 동의합니다", more: "Kaviar 가입하기", failed: "지원서를 보내지 못했습니다.",
    inTitle: "참여가 확정되었습니다", inText: "포털 링크를 이메일로 보냈습니다. 6자리 코드로 로그인합니다.", portal: "포털 열기", closed: "마감된 캠페인입니다", closedText: "지금은 더 이상 신청을 받지 않습니다." },
  stop: { ask: "이메일을 그만 받으시겠어요?", text: "이 주소로 더 이상 연락하지 않습니다:", go: "그만 받기", going: "처리 중", done: "더 이상 연락하지 않습니다", back: "마음이 바뀌면 받은 이메일에 답장해 주세요.", bad: "사용할 수 없는 링크입니다", badText: "받은 이메일에 “그만”이라고 답장해 주세요.", failed: "처리하지 못했습니다. 다시 시도하세요." },
};
export const AUTH: Record<Lang, AuthCopy> = { en, ko };

/** What the server says when something is wrong, in Korean. Anything not here shows as it came. */
const SAID: Record<string, string> = {
  "Enter your email and password.": "이메일과 비밀번호를 입력하세요.",
  "Enter your username and password.": "사용자 이름과 비밀번호를 입력하세요.",
  "That email and password don’t match.": "이메일 또는 비밀번호가 맞지 않습니다.",
  "That username and password don’t match.": "사용자 이름 또는 비밀번호가 맞지 않습니다.",
  "Use a username, not an email.": "이메일이 아니라 사용자 이름을 입력하세요.",
  "Use a username: letters, numbers, dots or dashes.": "사용자 이름은 영문, 숫자, 점, 대시만 쓸 수 있습니다.",
  "That username is already used.": "이미 쓰이는 사용자 이름입니다.",
  "Add a username": "사용자 이름을 입력하세요.",
  "This account signs in with Google.": "Google로 로그인하는 계정입니다.",
  "Kaviar is reviewing this account. You’ll be able to sign in once it’s approved.": "Kaviar가 이 계정을 확인 중입니다. 승인되면 로그인할 수 있습니다.",
  "This is an agency account.": "에이전시 계정입니다.",
  "This is a brand account.": "브랜드 계정입니다.",
  "Check the form.": "입력한 내용을 확인하세요.",
  "Add your name": "이름을 입력하세요.",
  "Enter a valid email": "올바른 이메일을 입력하세요.",
  "Use at least 10 characters": "10자 이상 입력하세요.",
  "There’s already an account with this email. Sign in instead.": "이미 가입된 이메일입니다. 로그인하세요.",
  "This invite isn’t valid anymore. Create an account instead.": "만료된 초대입니다. 새로 가입하세요.",
  "This invite isn’t valid anymore. Ask Kaviar for a new link.": "만료된 초대입니다. 새 링크를 요청하세요.",
  "Add your brand’s name": "브랜드 이름을 입력하세요.",
  "Check the website, like brand.com": "웹사이트 주소를 확인하세요. 예: brand.com",
  "Enter your email.": "이메일을 입력하세요.",
  "Email codes aren’t switched on yet. Use your password.": "아직 이메일 코드를 쓸 수 없습니다. 비밀번호로 로그인하세요.",
  "The code couldn’t be sent. Try again.": "코드를 보내지 못했습니다. 다시 시도하세요.",
  "Enter the 6-digit code.": "6자리 코드를 입력하세요.",
  "That code isn’t right, or it has run out.": "코드가 틀렸거나 만료되었습니다.",
  "Add your Instagram or TikTok": "Instagram 또는 TikTok 계정을 입력하세요.",
  "Add your shipping address": "배송 주소를 입력하세요.",
  "You’re already on our list. Sign in instead.": "이미 등록된 이메일입니다. 로그인하세요.",
  "There’s no account for this Google email yet. Create one first.": "이 Google 이메일로 가입된 계정이 없습니다. 먼저 가입하세요.",
  "Agree to the terms to send the form.": "조건에 동의해야 보낼 수 있습니다.",
  "This form is not open.": "마감된 캠페인입니다.",
  "Add your name and email.": "이름과 이메일을 입력하세요.",
  "Add your handle.": "계정 이름을 입력하세요.",
  "This account signs in with a code we email you.": "이메일로 받은 코드로 로그인하는 계정입니다.",
};
export const said = (lang: Lang, text: string | undefined) => (text && lang === "ko" ? (SAID[text] ?? text) : text);
