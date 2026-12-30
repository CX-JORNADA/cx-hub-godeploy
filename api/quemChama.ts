// Quem pediu a ação, para o X-On-Behalf-Of do bling-resender (o reenvio no Bling da Denavita, da Gobeaute e da BN Cachos, 2026-12-08).
// A mesma régua do backoffice (backoffice/servidor/acesso.ts): o x-usuario-email que quem chama manda (a Central de
// Tickets, com a pessoa na tela) e, sem ele, o e-mail que o gateway do GoDeploy põe (o login do navegador, ou o dono da
// gdk_ numa chamada de servidor, como a do Typebot). O bling-resender grava esse e-mail em todo log e o repassa ao Bling,
// então ele precisa ser de uma pessoa, e nunca é inventado aqui.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** O e-mail de quem chama, em minúsculas, ou `undefined` sem nenhum que valide como e-mail. */
export function emailDeQuemChama(headers: Headers): string | undefined {
  for (const nome of ["x-usuario-email", "x-godeploy-user-email"]) {
    const valor = (headers.get(nome) || "").trim().toLowerCase();
    if (EMAIL.test(valor)) return valor;
  }
  return undefined;
}
