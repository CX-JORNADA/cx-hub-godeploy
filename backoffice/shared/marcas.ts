// As marcas do CX Hub e a sigla de cada uma na gold.fct_reenvio_reembolso_gobeaute. O filtro é pela sigla: a coluna
// `marca` tem acento e apóstrofo ("Barbour's", "Auá"). As siglas são as do SIGLA_DA_MARCA do CX Hub
// (shared/lib/airflow/gold.ts): Denavita é DV (a sigla da base consolidada, embora o pedido seja ...DN), Gobeaute, GB, e
// BN Cachos, BN (2026-12-22).

export const MARCAS = [
  { sigla: "LE", nome: "Lescent" },
  { sigla: "KO", nome: "Kokeshi" },
  { sigla: "BS", nome: "By Samia" },
  { sigla: "AU", nome: "Auá" },
  { sigla: "BB", nome: "Barbour's" },
  { sigla: "RT", nome: "Rituária" },
  { sigla: "AP", nome: "Ápice" },
  { sigla: "YE", nome: "Yenzah" },
  { sigla: "DV", nome: "Denavita" },
  { sigla: "GB", nome: "Gobeaute" },
  { sigla: "BN", nome: "BN Cachos" },
] as const;

export type Sigla = (typeof MARCAS)[number]["sigla"];

export const SIGLAS: ReadonlySet<string> = new Set(MARCAS.map(m => m.sigla));

// O final do número do pedido nas lojas em que ele não é a sigla da gold (SH433192DN, SH1885632KS, SH5001LC): quem
// filtra a partir do pedido manda esse final, e ele levava "Marca desconhecida: DN" (21/12/2026). Os finais são os do
// SIGLA_DO_GC_NA_LOJA (servidor/pedido.ts); nas outras marcas, o final já é a sigla.
const SIGLA_DO_FINAL_DO_PEDIDO: Readonly<Record<string, Sigla>> = { DN: "DV", KS: "KO", LC: "LE" };

/** A sigla da gold para o filtro: a própria sigla ou o final do pedido da loja. Fora disso, `null`. */
export function siglaDoFiltro(valor: string): Sigla | null {
  const v = valor.trim().toUpperCase();
  if (SIGLAS.has(v)) return v as Sigla;
  return SIGLA_DO_FINAL_DO_PEDIDO[v] ?? null;
}
