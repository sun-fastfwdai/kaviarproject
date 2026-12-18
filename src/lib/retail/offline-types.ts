export type BriefKind = "brand" | "product";
export type BriefAudience = "brokers" | "buyers" | "both";
export type BrokerBrief = { id: string; kind: BriefKind; audience: BriefAudience; product: string; title: string; body: string; at: string };
export type OfflineFacts = {
  brand: string; currency: string; category: string | null; what: string | null; claims: string[];
  revenue90: number; orders90: number; spend90: number; roas: number | null; returning: number | null; newCustomers: number;
  products: { title: string; price: number | null; sold30: number }[];
  posts: number; views: number; likes: number;
  reviews: { store: number; amazon: number; tiktok: number; social: number };
};
