// =========================================================================
// DADOS DE MONITORAMENTO (arquivo único monitoramento.json)
// =========================================================================
import { DADOS_URLS, DADOS_TTL_MS, JANELA_NOTURNA, LIMIAR_SEM_DADOS_H, DADOS_ATRASADOS_H } from './config.js';
import { chave, lerDataLocal, chaveDia } from './util.js';

let dados = null;          // conteúdo do JSON
let tempos = [];           // Date de cada posição das séries
let carregadoEm = 0;
let promessa = null;
let urlUsada = '';

async function buscarPrimeiroDisponivel() {
    let ultimoErro = null;
    for (const url of DADOS_URLS) {
        try {
            const res = await fetch(url, { cache: 'no-cache' });
            if (!res.ok) throw new Error(`${res.status} em ${url}`);
            const json = await res.json();
            if (!json || !json.series) throw new Error(`Formato inesperado em ${url}`);
            urlUsada = url;
            return json;
        } catch (e) { ultimoErro = e; }
    }
    throw ultimoErro || new Error('Nenhum arquivo de dados disponível');
}

function preparar(json) {
    const inicio = lerDataLocal(json.inicio);
    const passo = (json.passo_min || 60) * 60000;
    tempos = Array.from({ length: json.n }, (_, i) => new Date(inicio.getTime() + i * passo));
    // Índice com chaves normalizadas (busca sem diferenciar acentos/maiúsculas)
    const series = {}, tags = {};
    for (const [k, v] of Object.entries(json.series)) series[chave(k)] = v;
    for (const [k, v] of Object.entries(json.tags || {})) tags[chave(k)] = chave(v);
    json._series = series;
    json._tags = tags;
    json._geradoEm = lerDataLocal(json.gerado_em);
    json._fim = tempos[tempos.length - 1] || null;
    return json;
}

export function carregarDados(forcar = false) {
    if (dados && !forcar && Date.now() - carregadoEm < DADOS_TTL_MS) return Promise.resolve(dados);
    if (promessa) return promessa;
    promessa = buscarPrimeiroDisponivel()
        .then(json => {
            dados = preparar(json);
            carregadoEm = Date.now();
            document.dispatchEvent(new CustomEvent('dados-atualizados', { detail: dados }));
            return dados;
        })
        .catch(err => {
            if (dados) return dados; // usa a última leitura boa, se houver
            throw err;
        })
        .finally(() => { promessa = null; });
    return promessa;
}

export const obterTempos = () => tempos;
export const dadosCarregados = () => dados;
export const origemDados = () => urlUsada;

// Situação do arquivo: data dos dados, data de geração e se está atrasado
export function situacaoArquivo() {
    if (!dados) return null;
    const idadeH = dados._geradoEm ? (Date.now() - dados._geradoEm.getTime()) / 3600000 : Infinity;
    return { geradoEm: dados._geradoEm, fim: dados._fim, atrasado: idadeH > DADOS_ATRASADOS_H, idadeH };
}

export function obterSerie(codigo) {
    if (!dados || !codigo) return null;
    const k = chave(codigo);
    return dados._series[k] || dados._series[dados._tags[k]] || null;
}

// Códigos de telemetria possíveis de um equipamento do SVG (aceita nomes compostos "A/B")
export function codigosDoElemento(info) {
    const cods = [];
    [info.vrp || info.id, info.macro].forEach(txt => {
        (txt || '').split('/').map(s => s.trim()).filter(Boolean).forEach(c => { if (!cods.includes(c)) cods.push(c); });
    });
    return cods;
}

// Séries ligadas ao equipamento: { m, j, v } cada uma { codigo, valores }
export function leiturasDoElemento(info) {
    const r = {};
    for (const cod of codigosDoElemento(info)) {
        const s = obterSerie(cod);
        if (!s) continue;
        for (const k of ['m', 'j', 'v']) if (s[k] && !r[k]) r[k] = { codigo: cod, valores: s[k] };
    }
    return r;
}

export function ultimoIndice(valores) {
    for (let i = valores.length - 1; i >= 0; i--) if (valores[i] !== null && valores[i] !== undefined) return i;
    return -1;
}

// Situação da telemetria do equipamento
//   tipo: 'sem-telemetria' (nada no banco), 'ok', 'parcial' (alguma grandeza parou) ou 'falha' (todas pararam)
export function telemetria(leituras) {
    const chaves = Object.keys(leituras);
    if (!chaves.length || !tempos.length) return { tipo: 'sem-telemetria', ultimo: null, paradas: [] };
    const fimIdx = tempos.length - 1;
    let maior = -1;
    const paradas = [];
    const ultimos = {};
    for (const k of chaves) {
        const i = ultimoIndice(leituras[k].valores);
        ultimos[k] = i >= 0 ? { valor: leituras[k].valores[i], tempo: tempos[i] } : null;
        if (i > maior) maior = i;
        if (i < 0 || (fimIdx - i) * (dados.passo_min || 60) / 60 >= LIMIAR_SEM_DADOS_H) paradas.push(k);
    }
    const tipo = paradas.length === 0 ? 'ok' : (paradas.length === chaves.length ? 'falha' : 'parcial');
    return { tipo, ultimo: maior >= 0 ? tempos[maior] : null, paradas, ultimos };
}

// --- FATOR DE PESQUISA ---
// valores: série de vazão alinhada com obterTempos()
export function calcularFP(valores) {
    if (!valores || !tempos.length) return null;
    let soma = 0, n = 0;
    const noturnasPorDia = {};
    valores.forEach((valor, i) => {
        if (valor === null || valor === undefined) return;
        soma += valor; n++;
        const t = tempos[i];
        const hora = t.getHours();
        if (hora >= JANELA_NOTURNA.inicio && hora <= JANELA_NOTURNA.fim) {
            const dia = chaveDia(t);
            (noturnasPorDia[dia] ||= []).push(valor);
        }
    });
    if (!n) return null;
    const mediaGeral = soma / n;
    const dias = Object.keys(noturnasPorDia).sort();
    if (!dias.length || !(mediaGeral > 0)) return null;
    const minimasPorDia = dias.map(dia => ({ dia, valor: Math.min(...noturnasPorDia[dia]) }));
    const mediaMinimas = minimasPorDia.reduce((a, d) => a + d.valor, 0) / minimasPorDia.length;
    return { mediaGeral, minimasPorDia, mediaMinimas, fp: mediaMinimas / mediaGeral };
}

// FP de todas as séries de vazão do arquivo (cache por carga)
let cacheFP = null, cacheFPde = null;
export function todosOsFP() {
    if (!dados) return {};
    if (cacheFPde === dados) return cacheFP;
    cacheFP = {};
    for (const [k, s] of Object.entries(dados._series)) {
        if (!s.v) continue;
        const r = calcularFP(s.v);
        if (r) cacheFP[k] = r;
    }
    cacheFPde = dados;
    return cacheFP;
}

export function fpDoCodigo(codigo) {
    const todos = todosOsFP();
    const k = chave(codigo);
    return todos[k] || (dados && todos[dados._tags[k]]) || null;
}

// Maior FP entre os códigos do equipamento
export function fpDoElemento(info) {
    let melhor = null;
    for (const c of codigosDoElemento(info)) {
        const r = fpDoCodigo(c);
        if (r && (!melhor || r.fp > melhor.fp)) melhor = { ...r, codigo: c };
    }
    return melhor;
}

// Todos os códigos de vazão do arquivo (para o ranking "todo o banco")
export function codigosDeVazao() {
    if (!dados) return [];
    return Object.keys(dados.series).filter(k => dados.series[k].v);
}
