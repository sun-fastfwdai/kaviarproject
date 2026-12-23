/** Serializable online-retail figures. Sales and orders come from that brand's rows. Retailers start from the wireframe catalog. */

export type RetailerFigure = {
  id: string;
  name: string;
  website: string | null;
  category: string | null;
  channel: "online" | "offline";
  market: string | null;
  review: string | null;
  sales: number;
  status: "live" | "available" | "review";
};

export type OrderFigure = {
  id: string;
  number: string;
  retailer: string;
  orderedAt: string;
  units: number;
  total: number;
  status: "processing" | "edi" | "shipped" | "delivered";
};

export type InvoiceFigure = {
  id: string;
  channel: "online" | "store";
  description: string;
  amount: number;
  status: "paid" | "open" | "void";
  issuedAt: string;
};

export type DayFigure = { total: number };

export type RetailFigures = {
  products: number;
  sales30: number;
  salesPrev: number;
  units30: number;
  unitsPrev: number;
  orders30: number;
  ordersPrev: number;
  orderValue30: number;
  openOrders: number;
  awaiting: number;
  retailers: RetailerFigure[];
  orders: OrderFigure[];
  invoices: InvoiceFigure[];
  days: DayFigure[];
};
