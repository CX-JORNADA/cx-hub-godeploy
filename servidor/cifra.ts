// A cifra das observações e da chave Pix do caso (contrato da DAG desde o PR #3262 do Airflow, 09/12/2026):
// "v1." + base64url(IV de 12 bytes + texto cifrado + tag de 16 bytes), AES-256-GCM. Só com a WebCrypto (o Worker não
// tem Buffer nem node:crypto); ela devolve o texto cifrado já com a tag no fim, então basta o IV na frente.
//
// Só este app tem a chave (o segredo CIFRA_CASO_KEY, 32 bytes em base64). A DAG, o dbt e o Metabase guardam a cifra e
// nunca a decifram: quem olha a gold ou a UI do Airflow vê "v1.…" e o tem_observacoes/tem_chave_pix. Quem cifra é o
// cliente da fila do CX Hub (cxhub/shared/lib/fila/client.ts), logo antes de entregar o caso ou a atualização; quem
// decifra é o detalhe do caso no backoffice, só na chamada da tela do backoffice-hub.
//
// O "v1." é a versão da chave: uma chave nova sairia como "v2.", e as cifras "v1." continuariam se lendo com a antiga.
// Perder a chave é perder o que está cifrado na gold (a planilha da marca continua com o texto em claro).

// ─── A régua da DAG (EM_CLARO em ingestion/cxhub/extract.py; CAMPOS_CIFRADOS e FORMATO_CIFRA em config/constants.py) ──

export const FORMATO_CIFRA = /^v1\.[A-Za-z0-9_-]{39,}$/;
/** O nome em claro de cada campo cifrado: em claro, a DAG (e a fila) recusa o item. */
export const EM_CLARO = { observacoes: "observacoes_cifradas", chave_pix: "chave_pix_cifrada" } as const;
export type CampoEmClaro = keyof typeof EM_CLARO;
export type CampoCifrado = (typeof EM_CLARO)[CampoEmClaro];
/** O teto de caracteres da cifra, por campo: uma chave Pix tem até 77 caracteres; as observações, uns 10 mil. */
export const TETO_DA_CIFRA: Record<CampoCifrado, number> = { chave_pix_cifrada: 1_000, observacoes_cifradas: 20_000 };

const PREFIXO = "v1.";
const IV = 12;
const TAG = 16;
const BYTES_DA_CHAVE = 32;

export class CifraErro extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CifraErro";
  }
}

// ─── base64 ─────────────────────────────────────────────────────────────────

// base64 ou base64url, com ou sem "=" (o segredo costuma sair do `openssl rand -base64 32`). null fora do alfabeto.
function bytesDoBase64(s: string): Uint8Array<ArrayBuffer> | null {
  const limpo = s.trim().replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*$/.test(limpo) || limpo.length % 4 === 1) return null;
  try {
    const bin = atob(limpo + "=".repeat((4 - (limpo.length % 4)) % 4));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ─── A chave ────────────────────────────────────────────────────────────────

/** O segredo é uma chave AES-256 (32 bytes em base64)? Sem importar: serve para a configuração e o /docs. */
export function segredoDaCifraValido(segredo: string | null | undefined): boolean {
  const bytes = bytesDoBase64(segredo ?? "");
  return Boolean(segredo?.trim()) && bytes !== null && bytes.length === BYTES_DA_CHAVE;
}

// A última chave importada: o segredo é um só, e importar a cada chamada custaria à toa.
let ultima: { segredo: string; chave: Promise<CryptoKey | null> } | null = null;

/** A chave do segredo, ou null quando ele falta ou não tem 32 bytes em base64. Nunca lança. */
export function chaveDaCifra(segredo: string | null | undefined): Promise<CryptoKey | null> {
  const s = (segredo ?? "").trim();
  if (!segredoDaCifraValido(s)) return Promise.resolve(null);
  if (ultima?.segredo !== s) {
    const chave = crypto.subtle
      .importKey("raw", bytesDoBase64(s)!, { name: "AES-GCM" }, false, ["encrypt", "decrypt"])
      .catch(() => null);
    ultima = { segredo: s, chave };
  }
  return ultima.chave;
}

// ─── Cifrar e decifrar ──────────────────────────────────────────────────────

const utf8 = new TextEncoder();

/** Quantos bytes de texto cabem numa cifra de até `teto` caracteres ("v1." + base64url sem "="). */
export const bytesQueCabem = (teto: number) => Math.floor(((teto - PREFIXO.length) * 3) / 4) - IV - TAG;

/**
 * O texto cortado para a cifra caber no teto do campo, sem partir um caractere. Só um texto fora do normal passa do
 * teto (as observações, de ~15 mil bytes; a chave Pix, de ~700): melhor guardar o começo do que recusar o caso inteiro.
 */
export function textoNoTeto(texto: string, campo: CampoCifrado): { texto: string; cortado: boolean } {
  const bytes = utf8.encode(texto);
  const max = bytesQueCabem(TETO_DA_CIFRA[campo]);
  if (bytes.length <= max) return { texto, cortado: false };
  let fim = max;
  while (fim > 0 && (bytes[fim] & 0xc0) === 0x80) fim--;
  return { texto: new TextDecoder().decode(bytes.subarray(0, fim)), cortado: true };
}

/** "v1." + base64url(IV + cifra + tag), com um IV novo a cada chamada. Texto vazio não se cifra (a DAG o recusaria). */
export async function cifrar(texto: string, chave: CryptoKey): Promise<string> {
  if (!texto) throw new CifraErro("texto vazio não se cifra: mande o campo vazio, que apaga");
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const corpo = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, chave, utf8.encode(texto)));
  const tudo = new Uint8Array(IV + corpo.length);
  tudo.set(iv);
  tudo.set(corpo, IV);
  return `${PREFIXO}${base64url(tudo)}`;
}

/**
 * O texto em claro. Lança `CifraErro` quando a cifra está fora do formato ou não confere com a chave: o GCM confere a
 * tag, então uma cifra alterada (ou de outra chave) nunca vira um texto errado em silêncio.
 */
export async function decifrar(cifra: string, chave: CryptoKey): Promise<string> {
  const s = cifra.trim();
  if (!FORMATO_CIFRA.test(s)) throw new CifraErro("fora do formato da cifra (v1.<base64url>)");
  const bytes = bytesDoBase64(s.slice(PREFIXO.length));
  if (!bytes || bytes.length < IV + TAG + 1) throw new CifraErro("cifra curta demais");
  try {
    const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, IV) }, chave, bytes.subarray(IV));
    return new TextDecoder("utf-8", { fatal: true }).decode(claro);
  } catch {
    throw new CifraErro("a cifra não confere com a chave (outra chave, ou a cifra foi alterada)");
  }
}
