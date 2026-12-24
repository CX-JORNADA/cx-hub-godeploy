// Tipos compartilhados pelas rotas: as dependências (reais no worker.ts, falsas nos testes) e o contexto da chamada.

import type { Banco } from "./banco";
import type { Config } from "./config";
import type { Relogio } from "./tempo";

export type Busca = (entrada: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type Ativos = { fetch(req: Request): Promise<Response> };

export type Dependencias = {
  db: Banco;
  cfg: Config;
  relogio: Relogio;
  fetch: Busca; // saídas: Metabase e rota dados (o Airflow e o Slack são da fila do app)
  ativos?: Ativos; // env.ASSETS: a tela (index.html e o JS/CSS do dist/)
  novoId?: () => string; // o id_atualizacao de cada edição (os testes passam um previsível)
};

export type Contexto = Dependencias & {
  req: Request;
  url: URL;
  agora: number; // hora da chamada, pelo relógio injetável
  usuario: string | null; // x-usuario-email, ou o x-godeploy-user-email do gateway, em minúsculas
  pelaTela: boolean; // a chamada veio da tela do backoffice-hub (o x-backoffice-hub-token conferiu): servidor/acesso.ts
  veDados: boolean; // lê as observações e a chave Pix abertas, e lê e edita os dados do cliente: a tela, ou o x-backoffice-dados-token
};
