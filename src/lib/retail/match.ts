/** Score a discovered store against one brand. Pure so the retailer page and tests share it. */

export type BrandFit = {
  name: string;
  category: string | null;
  identityCategory?: string | null;
  priceMin: number | null;
  priceMax: number | null;
};

export type RetailerFit = {
  name: string;
  categoryLabels: string[];
  productCategories: string[];
  carriesKbeauty: boolean | null;
  acceptsNewBrands: boolean | null;
  priceMin: number | null;
  priceMax: number | null;
  emails: string[];
  fsqEmail: string | null;
  instagram: string | null;
};

const BEAUTY = /beauty|skin|cosmetic|fragrance|makeup|k-?beauty|hair/i;

export function scoreBrandMatch(brand: BrandFit, place: RetailerFit): { score: number; why: string } {
  let score = 15;
  const why: string[] = [];
  const brandText = `${brand.category ?? ""} ${brand.identityCategory ?? ""} ${brand.name}`;
  const placeText = `${place.name} ${place.categoryLabels.join(" ")} ${place.productCategories.join(" ")}`;
  const brandBeauty = BEAUTY.test(brandText);
  const placeBeauty = BEAUTY.test(placeText);

  if (brandBeauty && placeBeauty) {
    score += 30;
    why.push("beauty category");
  } else if (brand.category && place.categoryLabels.some((label) => label.toLowerCase().includes(brand.category!.toLowerCase()))) {
    score += 20;
    why.push("category overlap");
  }

  if (brandBeauty && place.carriesKbeauty) {
    score += 20;
    why.push("carries K-beauty");
  }

  if (brand.priceMin != null && brand.priceMax != null && place.priceMin != null && place.priceMax != null) {
    const overlap = place.priceMin <= brand.priceMax && place.priceMax >= brand.priceMin;
    if (overlap) {
      score += 15;
      why.push("price range");
    }
  }

  if (place.acceptsNewBrands) {
    score += 10;
    why.push("accepts new brands");
  }
  if (place.emails.length || place.fsqEmail) {
    score += 8;
    why.push("has email");
  }
  if (place.instagram) {
    score += 2;
    why.push("Instagram");
  }

  return { score: Math.min(100, score), why: why.join(", ") || "listed store" };
}
