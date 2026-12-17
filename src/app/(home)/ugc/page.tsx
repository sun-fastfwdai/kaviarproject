import { UgcPage, siteMeta } from "@/components/site/pages";

export const metadata = siteMeta("en", "ugc");
export default function Page() { return <UgcPage lang="en" />; }
