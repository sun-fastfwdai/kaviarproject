import { koreanFonts } from "@/components/site/fonts-ko";

export default function KoreanLayout({ children }: { children: React.ReactNode }) {
  return <div className={koreanFonts}>{children}</div>;
}
