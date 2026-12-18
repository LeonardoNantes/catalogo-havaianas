// ============================================================
// /api/catalogo — serve a MESMA página do catálogo (catalogo-base.html), só
// trocando o título de pré-visualização (og:title) pelo nome do vendedor
// dono desse link, antes de entregar pro navegador/WhatsApp.
// ============================================================
// Por quê isso existe: o WhatsApp (e similares) não executa o JavaScript
// da página pra montar o card de pré-visualização do link — ele só lê o
// HTML bruto que o servidor manda na hora. Então pra aparecer o nome do
// vendedor certo em "Havaianas 2026 - Fulano" a gente precisa descobrir
// quem é o vendedor e já devolver o texto pronto, antes da página chegar
// no WhatsApp. O catálogo em si (produtos, carrinho, etc) continua
// carregando do jeito de sempre, pelo app.js no navegador.
//
// Como funciona: o vercel.json manda a rota "/" pra cá (as outras rotas -
// style.css, app.js, imagens etc - continuam sendo servidas direto, sem
// passar por aqui). Essa função busca o conteúdo real da página pelo
// endereço "/catalogo-base.html".
//
// IMPORTANTE: não pode existir NENHUM arquivo chamado "index.html" na raiz
// do repositório. O Vercel serve "index.html" como arquivo estático direto
// pra "/" automaticamente, por cima de QUALQUER regra do vercel.json - ou
// seja, só o fato desse arquivo existir já faz o Vercel ignorar essa
// função inteira pra "/", mesmo com o rewrite configurado certinho (foi
// exatamente isso que aconteceu na primeira tentativa). Por isso o
// conteúdo real do catálogo mora em "/catalogo-base.html" (outro nome,
// sem esse efeito especial), e não em "/index.html".
//
// Depois descobre o vendedor do mesmo jeito que o app já faz
// (resolverVendedorId, em supabase-client.js: primeiro o parâmetro ?v=,
// senão o domínio antigo na tabela dominios_antigos) e troca o texto antes
// de responder.
//
// Se der qualquer erro (Supabase fora do ar, etc), cai pro
// catalogo-base.html original sem travar o catálogo pro cliente.
//
// Link de UM produto (18/12/2026, igual ao Ofertas da Semana):
// ?v=<slug>&item=<código>. Um card do Havaianas é uma COR: a prévia mostra
// a foto da cor, "Havaianas <coleção> - <cor>" no título e o preço da área
// do vendedor na descrição ("Vamos Negociar" se estiver em negociação).
// Com "&zero" (link sem preço) o preço não aparece. Se a cor não tiver
// mais nenhuma numeração no catálogo, cai na prévia normal.

const SUPABASE_URL = "https://eubbzefshftafjjcirna.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_GZ-duizLJSQSVcdYejzWGQ_wdNUu8vA";

const OG_DESC_PADRAO = "Facilite suas compras com o Catálogo Havaianas!";
const OG_IMAGEM_PADRAO = "https://catalogo-havaianas.vercel.app/assets/catalogo-capa-2026.jpg";

async function consultarSupabase(caminho) {
  const resposta = await fetch(`${SUPABASE_URL}/rest/v1/${caminho}`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
  });
  if (!resposta.ok) throw new Error(`Supabase respondeu ${resposta.status}`);
  return resposta.json();
}

async function buscarSlug(req, parametros) {
  const vParam = parametros.get("v");
  if (vParam) return String(vParam).trim();

  const dominio = req.headers.host;
  if (!dominio) return null;

  try {
    const linhas = await consultarSupabase(
      `dominios_antigos?dominio=eq.${encodeURIComponent(dominio)}&select=slug&limit=1`
    );
    return (linhas[0] && linhas[0].slug) || null;
  } catch (erro) {
    console.error("[Havaianas] /api/catalogo: erro ao resolver vendedor pelo domínio:", erro);
    return null;
  }
}

// Nome e área do vendedor na tabela "vendedores".
async function buscarVendedor(slug) {
  if (!slug) return null;
  try {
    const linhas = await consultarSupabase(
      `vendedores?slug=eq.${encodeURIComponent(slug)}&select=nome,area&limit=1`
    );
    return linhas[0] || null;
  } catch (erro) {
    console.error("[Havaianas] /api/catalogo: erro ao buscar o vendedor:", erro);
    return null;
  }
}

// Acha a COR do código do link (mesmo que essa numeração tenha ficado
// oculta) e pega as numerações dessa cor que estão no catálogo da área.
// Foto: a mesma regra do aplicarFotoDoGrupo do supabase-client.js (a da
// menor numeração).
async function buscarProduto(area, codigo) {
  if (!/^\d+$/.test(codigo)) return null; // código Martins é sempre número
  // A chave pública só enxerga numeração com estoque (ativo). Se ela ficou
  // oculta na área do vendedor, a cor é descoberta pela mesma numeração em
  // outra área (segmento, coleção e cor são iguais em todas as áreas).
  const base = await consultarSupabase(
    `havaianas?codigo=eq.${codigo}&select=segmento,colecao,cor&limit=1`
  );
  if (!base[0]) return null;
  const { segmento, colecao, cor } = base[0];
  const irmaos = await consultarSupabase(
    `havaianas?area=eq.${encodeURIComponent(area)}&ativo=eq.true` +
      `&segmento=eq.${encodeURIComponent(segmento)}&colecao=eq.${encodeURIComponent(colecao)}` +
      `&cor=eq.${encodeURIComponent(cor)}&select=codigo,numeracao,preco,negociacao,imagem_url&order=ordem.asc`
  );
  if (!irmaos.length) return null;
  const primeiro = irmaos[0];
  const representante = irmaos.reduce(
    (menor, atual) => (parseInt(atual.numeracao, 10) < parseInt(menor.numeracao, 10) ? atual : menor),
    irmaos[0]
  );
  return {
    nome: `Havaianas ${colecao} - ${cor}`,
    preco: primeiro.preco,
    negociacao: !!primeiro.negociacao,
    foto_url:
      representante.imagem_url ||
      `${SUPABASE_URL}/storage/v1/object/public/produtos-havaianas/${representante.codigo}.jpg`,
  };
}

// 26.18 -> "R$ 26,18" (sem depender do idioma do servidor)
function formatarPreco(valor) {
  const [inteiro, centavos] = Number(valor).toFixed(2).split(".");
  return `R$ ${inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${centavos}`;
}

function escaparHtml(texto) {
  return String(texto)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

module.exports = async (req, res) => {
  try {
    const protocolo = req.headers["x-forwarded-proto"] || "https";
    const origem = `${protocolo}://${req.headers.host}`;
    const parametros = new URL(req.url, origem).searchParams;

    const [respostaHtml, slug] = await Promise.all([
      fetch(`${origem}/catalogo-base.html`),
      buscarSlug(req, parametros),
    ]);

    if (!respostaHtml.ok) {
      res.status(respostaHtml.status).send(await respostaHtml.text());
      return;
    }

    let html = await respostaHtml.text();
    const vendedor = await buscarVendedor(slug);

    let titulo = vendedor && vendedor.nome ? `Havaianas 2026 - ${vendedor.nome}` : "Havaianas 2026";
    let descricao = OG_DESC_PADRAO;
    let imagem = OG_IMAGEM_PADRAO;

    const codigoItem = (parametros.get("item") || "").trim();
    if (vendedor && codigoItem) {
      try {
        const produto = await buscarProduto(vendedor.area || "SC", codigoItem);
        if (produto) {
          const nomeCatalogo = titulo;
          titulo = produto.nome;
          if (parametros.has("zero")) descricao = `Veja no catálogo: ${nomeCatalogo}`;
          else if (produto.negociacao) descricao = `Vamos Negociar 💥 · ${nomeCatalogo}`;
          else descricao = `Por apenas: ${formatarPreco(produto.preco)} 💥 · ${nomeCatalogo}`;
          imagem = produto.foto_url;
        }
      } catch (erro) {
        console.error("[Havaianas] /api/catalogo: não consegui montar a prévia do produto:", erro);
      }
    }

    html = html
      .split("__OG_TITLE__").join(escaparHtml(titulo))
      .split("__OG_DESC__").join(escaparHtml(descricao))
      .split("__OG_IMAGE__").join(escaparHtml(imagem));

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.status(200).send(html);
  } catch (erro) {
    console.error("[Havaianas] /api/catalogo: erro geral, caindo pro catalogo-base.html original:", erro);
    res.redirect(307, "/catalogo-base.html");
  }
};
