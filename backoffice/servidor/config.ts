// Configuração lida dos segredos do app (setAppSecret no GoDeploy). Segredo inválido não derruba o app: vira um
// "problema" no log (sem o valor) e a parte afetada fica desligada. A lista completa, com o motivo de cada um, está no
// .env.example.
//
// Adaptação do app cx-hub (fila única, backoffice/ORIGEM.md): o Airflow, o Slack, o LOTE_MAX e a chave do cron são os
// da fila do app (servidor/config.ts da raiz), que leva as edições à DAG. O backoffice só lê o Metabase e a rota dados.
// O BACKOFFICE_HUB_TOKEN é deste app: a tela do backoffice-hub chama este backend por ele. A CIFRA_CASO_KEY também: o
// CX Hub cifra com ela as observações e a chave Pix antes da fila, e o detalhe do caso as decifra (servidor/cifra.ts).

import { segredoDaCifraValido } from "../../servidor/cifra";

export type ConfigMetabase = { url: string; chave: string; banco: number };

// O app GoDeploy rota-dados-cxhub (o mesmo que o CX Hub usa para os dropdowns): x-form-data-token no app e a chave gdk_
// do gateway daquele app no Authorization (sem ela o gateway responde 302).
export type ConfigRotaDados = { url: string; token: string; chave: string | null };

export type Config = {
  metabase: ConfigMetabase | null;
  rotaDados: ConfigRotaDados | null;
  origemApp: string | null; // APP_ORIGIN: a origem pública, se a URL que o worker vê não for a do navegador
  admins: ReadonlySet<string>; // EMAILS_ADMIN, em minúsculas: quem edita o caso finalizado e o antigo
  // BACKOFFICE_HUB_TOKEN: o que a tela do app backoffice-hub manda em x-backoffice-hub-token. Só com ele o EMAILS_ADMIN
  // vale e a importação dos dados do cliente responde (servidor/acesso.ts).
  tokenDaTela: string | null;
  // BACKOFFICE_DADOS_TOKEN: o que a integração manda em x-backoffice-dados-token para ler os dados protegidos do caso
  // (servidor/acesso.ts). Não dá admin.
  tokenDosDados: string | null;
  // CIFRA_CASO_KEY (32 bytes em base64): o detalhe do caso decifra com ela as observações e a chave Pix, só para quem
  // manda um dos dois tokens, e os dados do cliente se guardam com ela. null quando falta ou não tem o formato.
  cifra: string | null;
  problemas: string[];
};

export type Segredos = Partial<Record<
  | "METABASE_URL" | "METABASE_API_KEY" | "METABASE_DATABASE_ID"
  | "FORM_DATA_API_URL" | "FORM_DATA_API_TOKEN" | "FORM_DATA_GODEPLOY_KEY" | "APP_ORIGIN" | "EMAILS_ADMIN"
  | "BACKOFFICE_HUB_TOKEN" | "BACKOFFICE_DADOS_TOKEN" | "CIFRA_CASO_KEY", string>>;

// Um token mais curto que isso se adivinha: o app o ignora (e avisa), e ninguém vira admin.
const TOKEN_MINIMO = 32;

const protocolo = (u: string) => {
  try {
    return new URL(u).protocol;
  } catch {
    return null;
  }
};

export function lerConfig(env: Segredos): Config {
  const problemas: string[] = [];

  let metabase: ConfigMetabase | null = null;
  const url = (env.METABASE_URL || "").trim().replace(/\/+$/, "");
  const chave = (env.METABASE_API_KEY || "").trim();
  const id = Number((env.METABASE_DATABASE_ID || "").trim());
  if (!url || !chave || !env.METABASE_DATABASE_ID?.trim()) problemas.push("METABASE_URL, METABASE_API_KEY ou METABASE_DATABASE_ID vazio: a lista responde 503");
  else if (protocolo(url) !== "https:" && protocolo(url) !== "http:") problemas.push("METABASE_URL não é uma URL http(s): a lista responde 503");
  else if (!Number.isInteger(id) || id <= 0) problemas.push("METABASE_DATABASE_ID não é um número: a lista responde 503");
  else metabase = { url, chave, banco: id };

  let rotaDados: ConfigRotaDados | null = null;
  const urlDados = (env.FORM_DATA_API_URL || "").trim().replace(/\/+$/, "");
  const tokenDados = (env.FORM_DATA_API_TOKEN || "").trim();
  if (!urlDados || !tokenDados) problemas.push("FORM_DATA_API_URL ou FORM_DATA_API_TOKEN vazio: sem a lista de motivos, o motivo não se edita");
  else if (protocolo(urlDados) !== "https:" && protocolo(urlDados) !== "http:") problemas.push("FORM_DATA_API_URL não é uma URL http(s): o motivo não se edita");
  else rotaDados = { url: urlDados, token: tokenDados, chave: (env.FORM_DATA_GODEPLOY_KEY || "").trim() || null };

  const origemApp = (env.APP_ORIGIN || "").trim().replace(/\/+$/, "") || null;

  // Separados por vírgula, ponto e vírgula, espaço ou quebra de linha. O que não for e-mail é ignorado (e avisado).
  const admins = new Set<string>();
  let foraDoFormato = 0;
  for (const parte of (env.EMAILS_ADMIN || "").split(/[\s,;]+/)) {
    const email = parte.trim().toLowerCase();
    if (!email) continue;
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) admins.add(email);
    else foraDoFormato++;
  }
  if (foraDoFormato) problemas.push(`EMAILS_ADMIN tem ${foraDoFormato} item(ns) que não são e-mail: ignorado(s)`);

  let tokenDaTela: string | null = (env.BACKOFFICE_HUB_TOKEN || "").trim() || null;
  if (tokenDaTela && tokenDaTela.length < TOKEN_MINIMO) {
    problemas.push(`BACKOFFICE_HUB_TOKEN tem menos de ${TOKEN_MINIMO} caracteres: ignorado (ninguém é admin, e a importação dos clientes fica desligada)`);
    tokenDaTela = null;
  }
  if (!tokenDaTela && admins.size) problemas.push("EMAILS_ADMIN sem BACKOFFICE_HUB_TOKEN: ninguém é admin (o papel só vale pela tela do backoffice-hub)");

  let tokenDosDados: string | null = (env.BACKOFFICE_DADOS_TOKEN || "").trim() || null;
  if (tokenDosDados && tokenDosDados.length < TOKEN_MINIMO) {
    problemas.push(`BACKOFFICE_DADOS_TOKEN tem menos de ${TOKEN_MINIMO} caracteres: ignorado (as integrações não leem os dados protegidos)`);
    tokenDosDados = null;
  }
  // O mesmo valor nos dois daria a quem integra o token da tela, e com ele o admin.
  if (tokenDosDados && tokenDosDados === (env.BACKOFFICE_HUB_TOKEN || "").trim()) {
    problemas.push("BACKOFFICE_DADOS_TOKEN igual ao BACKOFFICE_HUB_TOKEN: ignorado (gere outro valor)");
    tokenDosDados = null;
  }

  // A mesma chave cifra no CX Hub (cxhub/shared/lib/fila/client.ts): sem ela, nada é cifrado nem decifrado.
  const segredoDaCifra = (env.CIFRA_CASO_KEY || "").trim();
  const cifra = segredoDaCifraValido(segredoDaCifra) ? segredoDaCifra : null;
  if (!segredoDaCifra) problemas.push("CIFRA_CASO_KEY vazio: as observações e a chave Pix não vão à fila nem se leem no detalhe do caso");
  else if (!cifra) problemas.push("CIFRA_CASO_KEY não tem 32 bytes em base64: as observações e a chave Pix não vão à fila nem se leem no detalhe do caso");

  return { metabase, rotaDados, origemApp, admins, tokenDaTela, tokenDosDados, cifra, problemas };
}
