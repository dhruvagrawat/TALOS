export type WorldStats = {
  roadsKm: number;
  signals: number;
  lamps: number;
  buildings: number;
  flyoverWays: number;
  metroLines: number;
  metroStations: number;
  trees: number;
  /** Routable road network by OSM class, from the compiled graph (null without a compiled world). */
  network?: { totalKm: number; byClass: { cls: string; km: number }[] } | null;
};

export type DocNavItem = { slug: string; title: string; group: string };
export type DocPage = { slug: string; file: string; title: string; description: string; html: string; toc: { id: string; text: string; level: number }[]; group: string };

export type PageData = {
  route: string;
  stats: WorldStats;
  docsNav: DocNavItem[];
  doc?: DocPage;
};
