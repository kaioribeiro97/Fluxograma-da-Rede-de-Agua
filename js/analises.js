// =========================================================================
// ANÁLISES: ranking do Fator de Pesquisa e balanço hídrico por setor
// =========================================================================
import { LIMIAR_FP, UNIDADES } from './config.js';
import { carregarDados, fpDoCodigo, codigosDeVazao } from './dados.js';
import { codigoMacro, estaDesativado } from './rede.js';
import { calcularBalanco } from './balanco.js';
import { todasAsRedes } from './areas.js';
import { abrirGaveta, fecharGaveta, definirSubtitulo, donoDaGaveta } from './gaveta.js';
import { mapa } from './mapa.js';
import { escaparHtml, fmtNum, baixarArquivo, linhaCsv, chave } from './util.js';

const DONO = 'analises';
let aba = 'ranking';
let escopo = 'area';
let soAlertas = false;
let geracao = 0;
let linhasAtuais = [];
let irPara = () => {};
let aoMudarVisibilidade = () => {};

export function configurarAnalises({ aoEscolherEquipamento, aoAbrirFechar }) {
    irPara = aoEscolherEquipamento;
    aoMudarVisibilidade = aoAbrirFechar;
}

export function abrirAnalises() {
    const corpo = abrirGaveta(DONO, {
        titulo: '📊 Análises',
        abas: [
            { id: 'ranking', rotulo: 'Ranking do Fator de Pesquisa', ativa: aba === 'ranking', aoClicar: () => { aba = 'ranking'; renderizar(); } },
            { id: 'balanco', rotulo: 'Balanço hídrico por setor', ativa: aba === 'balanco', aoClicar: () => { aba = 'balanco'; renderizar(); } },
        ],
        aoFechar: () => aoMudarVisibilidade(false),
    });
    corpo.innerHTML = '';
    aoMudarVisibilidade(true);
    renderizar();
}
export const fecharAnalises = () => fecharGaveta(DONO);

// Atualiza se estiver aberta (troca de área, novos dados)
export function atualizarAnalisesSeAbertas() {
    if (donoDaGaveta() === DONO) renderizar();
}

function filtrosHtml(opcoesEscopo) {
    return `
        <div class="filtros">
            <label>Abrangência:
                <select id="an-escopo">
                    ${opcoesEscopo.map(([v, r]) => `<option value="${v}" ${v === escopo ? 'selected' : ''}>${r}</option>`).join('')}
                </select>
            </label>
            ${aba === 'ranking' ? `<label><input type="checkbox" id="an-alertas" ${soAlertas ? 'checked' : ''}> Só FP ≥ ${fmtNum(LIMIAR_FP, 2)}</label>` : ''}
            <button class="botao" id="an-csv" title="Baixar a tabela em CSV">⬇️ CSV</button>
        </div>`;
}

async function renderizar() {
    const minha = ++geracao;
    const corpo = document.getElementById('gaveta-corpo');
    const opcoes = aba === 'ranking'
        ? [['area', `Área atual (${mapa.area ? mapa.area.nome : '—'})`], ['fluxogramas', 'Todos os fluxogramas'], ['banco', 'Todas as macros do banco']]
        : [['area', `Área atual (${mapa.area ? mapa.area.nome : '—'})`], ['fluxogramas', 'Todos os fluxogramas']];
    if (!opcoes.some(([v]) => v === escopo)) escopo = 'area';
    corpo.innerHTML = filtrosHtml(opcoes) + '<div id="an-conteudo"><p class="vazio">Calculando…</p></div>';
    corpo.querySelector('#an-escopo').addEventListener('change', e => { escopo = e.target.value; renderizar(); });
    const chk = corpo.querySelector('#an-alertas');
    if (chk) chk.addEventListener('change', e => { soAlertas = e.target.checked; renderizar(); });
    corpo.querySelector('#an-csv').addEventListener('click', exportarCsv);

    try { await carregarDados(); } catch (e) {
        corpo.querySelector('#an-conteudo').innerHTML = '<p class="vazio">Não foi possível carregar o arquivo de monitoramento.</p>';
        return;
    }
    const redes = await redesDoEscopo();
    if (minha !== geracao) return;
    if (aba === 'ranking') renderizarRanking(redes); else renderizarBalanco(redes);
}

async function redesDoEscopo() {
    if (escopo === 'area') return mapa.rede ? [{ area: mapa.area, rede: mapa.rede }] : [];
    return todasAsRedes();
}

// Macros de cada rede: { codigo, el, area }
function macrosDasRedes(redes) {
    const vistos = new Set(), r = [];
    redes.forEach(({ area, rede }) => rede.interativos().forEach(el => {
        const cod = codigoMacro(el);
        if (!cod) return;
        const k = area.id + '|' + chave(cod);
        if (vistos.has(k)) return;
        vistos.add(k);
        r.push({ codigo: cod, el, area });
    }));
    return r;
}

// --- RANKING DO FATOR DE PESQUISA ---
function renderizarRanking(redes) {
    let itens;
    if (escopo === 'banco') {
        const localizacao = new Map();
        macrosDasRedes(redes.length ? redes : []).forEach(m => localizacao.set(chave(m.codigo), m));
        itens = codigosDeVazao().map(c => ({ codigo: c, area: localizacao.get(chave(c))?.area || null, fp: fpDoCodigo(c) }));
    } else {
        itens = macrosDasRedes(redes).map(m => ({ ...m, fp: fpDoCodigo(m.codigo), desativado: estaDesativado(m.el) }));
    }
    const semFp = itens.filter(i => !i.fp).length;
    itens = itens.filter(i => i.fp && (!soAlertas || i.fp.fp >= LIMIAR_FP)).sort((a, b) => b.fp.fp - a.fp.fp);
    linhasAtuais = itens.map((i, n) => ({
        tipo: 'ranking', posicao: n + 1, codigo: i.codigo, area: i.area ? i.area.nome : '',
        fp: i.fp.fp, media: i.fp.mediaGeral, minima: i.fp.mediaMinimas, areaId: i.area ? i.area.id : null,
    }));
    const alertas = itens.filter(i => i.fp.fp >= LIMIAR_FP).length;
    definirSubtitulo(`${itens.length} macros com dados · ${alertas} com FP ≥ ${fmtNum(LIMIAR_FP, 2)}`);

    const conteudo = document.getElementById('an-conteudo');
    if (!itens.length) {
        conteudo.innerHTML = `<p class="vazio">Nenhuma macro com dados de vazão suficientes para o cálculo${soAlertas ? ' acima do limiar' : ''}.</p>`;
        return;
    }
    const maxFp = Math.max(1, ...itens.map(i => i.fp.fp));
    conteudo.innerHTML = `
        <table class="tabela">
            <thead><tr><th>#</th><th>Macro</th><th class="num">FP</th><th class="num">Média</th><th class="num">Mín. noturna</th></tr></thead>
            <tbody>${linhasAtuais.map((l, idx) => {
                const alerta = l.fp >= LIMIAR_FP;
                return `<tr class="${l.areaId ? 'clicavel' : ''}" data-idx="${idx}" ${l.areaId ? 'tabindex="0"' : ''}>
                    <td>${l.posicao}</td>
                    <td><strong>${escaparHtml(l.codigo)}</strong><span class="sub">${escaparHtml(l.area || 'Fora dos fluxogramas')}</span></td>
                    <td class="num"><span class="fp-valor ${alerta ? 'alerta' : ''}">${fmtNum(l.fp, 3)}</span>
                        <div class="barra-fp ${alerta ? 'alerta' : ''}"><span style="width:${Math.min(100, l.fp / maxFp * 100)}%"></span><i class="limiar" style="left:${LIMIAR_FP / maxFp * 100}%"></i></div></td>
                    <td class="num">${fmtNum(l.media, 2)}</td>
                    <td class="num">${fmtNum(l.minima, 2)}</td>
                </tr>`;
            }).join('')}</tbody>
        </table>
        <p class="nota-metodo">FP = média das vazões mínimas noturnas (00h–06h) ÷ vazão média do período (${UNIDADES.vazao}). Quanto maior, maior a chance de vazamento: priorize a pesquisa acústica de cima para baixo.${semFp ? ` ${semFp} macro(s) sem dados suficientes não aparecem.` : ''}</p>`;
    ligarLinhas(conteudo);
}

// --- BALANÇO HÍDRICO ---
function renderizarBalanco(redes) {
    const itens = [];
    macrosDasRedes(redes).forEach(m => {
        const b = calcularBalanco(redesPorArea(redes, m.area.id), m.el);
        if (b && b.entrada && b.mediaEntrada !== null) itens.push({ ...m, b });
    });
    itens.sort((a, b) => (b.b.mediaDiferenca ?? -Infinity) - (a.b.mediaDiferenca ?? -Infinity));
    linhasAtuais = itens.map(i => ({
        tipo: 'balanco', codigo: i.codigo, area: i.area.nome, areaId: i.area.id,
        entrada: i.b.mediaEntrada, saidas: i.b.mediaSaidas, diferenca: i.b.mediaDiferenca,
        percentual: i.b.percentual, nSaidas: i.b.saidas.length,
        situacao: i.b.final ? 'Setor final' : (i.b.completo ? 'Completo' : 'Incompleto: ' + i.b.semDados.join(', ')),
    }));
    definirSubtitulo(`${itens.length} setores com macro de entrada medida (média do período, ${UNIDADES.vazao})`);

    const conteudo = document.getElementById('an-conteudo');
    if (!itens.length) {
        conteudo.innerHTML = '<p class="vazio">Nenhuma macro com dados de vazão nesta abrangência.</p>';
        return;
    }
    conteudo.innerHTML = `
        <table class="tabela">
            <thead><tr><th>Setor (macro de entrada)</th><th class="num">Entrada</th><th class="num">Saídas</th><th class="num">Consumo + perdas</th></tr></thead>
            <tbody>${linhasAtuais.map((l, idx) => `
                <tr class="clicavel" data-idx="${idx}" tabindex="0">
                    <td><strong>${escaparHtml(l.codigo)}</strong><span class="sub">${escaparHtml(l.area)} · ${l.nSaidas} saída(s) · ${escaparHtml(l.situacao)}</span></td>
                    <td class="num">${fmtNum(l.entrada, 2)}</td>
                    <td class="num">${l.nSaidas ? fmtNum(l.saidas, 2) : '—'}</td>
                    <td class="num"><strong>${fmtNum(l.diferenca, 2)}</strong>${l.percentual !== null ? `<span class="sub">${fmtNum(l.percentual * 100, 0)}% da entrada</span>` : ''}</td>
                </tr>`).join('')}</tbody>
        </table>
        <p class="nota-metodo">Setor = tudo o que fica a jusante da macro de entrada até as próximas macros (seguindo o <code>data-conexoes</code> do fluxograma). Consumo + perdas = entrada − soma das saídas, nas horas em que todas têm leitura. Setores "incompletos" têm macro de saída sem telemetria, então o valor fica superestimado. Clique numa linha para abrir a macro e ver o gráfico.</p>`;
    ligarLinhas(conteudo);
}

function redesPorArea(redes, areaId) {
    return redes.find(r => r.area.id === areaId).rede;
}

function ligarLinhas(conteudo) {
    conteudo.querySelectorAll('tr.clicavel').forEach(tr => {
        const ir = () => {
            const l = linhasAtuais[+tr.dataset.idx];
            if (l && l.areaId) irPara(l.areaId, l.codigo);
        };
        tr.addEventListener('click', ir);
        tr.addEventListener('keydown', e => { if (e.key === 'Enter') ir(); });
    });
}

function exportarCsv() {
    if (!linhasAtuais.length) return;
    let linhas;
    if (linhasAtuais[0].tipo === 'ranking') {
        linhas = [linhaCsv(['Posição', 'Macro', 'Área', 'Fator de Pesquisa', `Vazão média (${UNIDADES.vazao})`, `Mínima noturna média (${UNIDADES.vazao})`])]
            .concat(linhasAtuais.map(l => linhaCsv([l.posicao, l.codigo, l.area, round(l.fp, 3), round(l.media, 2), round(l.minima, 2)])));
    } else {
        linhas = [linhaCsv(['Macro de entrada', 'Área', `Entrada (${UNIDADES.vazao})`, `Saídas (${UNIDADES.vazao})`, `Consumo + perdas (${UNIDADES.vazao})`, '% da entrada', 'Nº saídas', 'Situação'])]
            .concat(linhasAtuais.map(l => linhaCsv([l.codigo, l.area, round(l.entrada, 2), round(l.saidas, 2), round(l.diferenca, 2), l.percentual === null ? '' : round(l.percentual * 100, 1), l.nSaidas, l.situacao])));
    }
    baixarArquivo(`${linhasAtuais[0].tipo === 'ranking' ? 'ranking_fator_pesquisa' : 'balanco_hidrico'}_${escopo}.csv`, linhas.join('\n') + '\n');
}

const round = (v, c) => (v === null || v === undefined ? '' : Math.round(v * 10 ** c) / 10 ** c);

