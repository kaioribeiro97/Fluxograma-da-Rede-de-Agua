// =========================================================================
// PAINEL DE INFORMAÇÕES DO EQUIPAMENTO, GRÁFICOS E MODAIS
// =========================================================================
import { LIMIAR_FP, UNIDADES } from './config.js';
import { leiturasDoElemento, telemetria, calcularFP, obterTempos, carregarDados } from './dados.js';
import { obterDadosElemento, codigoMacro } from './rede.js';
import { calcularBalanco } from './balanco.js';
import { escaparHtml, fmtNum, fmtDataHora, fmtIso, corCss, baixarArquivo, nomeArquivo, linhaCsv } from './util.js';
import { mapa } from './mapa.js';

const panel = document.getElementById('info-panel');
const chartSection = document.getElementById('chart-section');
const chartModal = document.getElementById('chart-modal');
const imageModal = document.getElementById('image-modal');
const fpModal = document.getElementById('info-fp-modal');
const imgContainer = document.getElementById('image-container');
const imgElement = document.getElementById('item-imagem');
const fpContainer = document.getElementById('fator-pesquisa-container');
const leiturasContainer = document.getElementById('leituras-container');
const balancoContainer = document.getElementById('balanco-container');

let currentChart = null, expandedChart = null;
let graficoAtual = null;          // dados do gráfico exibido (para ampliar/baixar)
let graficoElemento = null;       // gráfico do equipamento (para voltar depois do balanço)
let htmlMemoriaCalculo = '';
let elementoAtual = null;
let reqId = 0;

export const elementoNoPainel = () => elementoAtual;

const CORES = { m: '#3b82f6', j: '#ef4444', v: '#22a35a', entrada: '#3b82f6', saidas: '#f59e0b', diferenca: '#a855f7' };
const ROTULOS_SERIE = { m: 'Montante', j: 'Jusante', v: 'Vazão' };

// Campos do cadastro (atributos data-* do SVG) mostrados no painel, na ordem desejada
const CAMPOS = [
    ['sistema', 'Sistema', '⚙️'], ['eta', 'ETA', '⚙️'],
    ['diametro', 'Diâmetro', '📏'],
    ['pressaoMontante', 'Pressão Montante (cadastro)', '⏱️'], ['pressaoJusante', 'Pressão Jusante (cadastro)', '⏱️'],
    ['daynight', 'Pressão Noturna', '🌙'],
    ['vazaoJusante', 'Vazão (cadastro)', '💧'], ['vazaoSaida', 'Vazão de Saída', '💧'],
    ['vazaoOperacional', 'Vazão Operacional', '💧'], ['vazaoProjeto', 'Vazão Projeto', '💧'],
    ['volumeTotal', 'Volume Total', '🛢️'], ['volumeOperacao', 'Volume Operação', '🛢️'],
    ['profundidade', 'Profundidade', '⏬'],
    ['ligacoes', 'Nº Ligações', '🔗'], ['dmc', 'DMC', '🧩'],
    // Válvulas de manobra (quando forem cadastradas no SVG)
    ['tipo', 'Tipo', '🔩'], ['estado', 'Estado', '🔩'], ['voltas', 'Nº de Voltas', '🔄'],
    ['localizacao', 'Localização', '📍'], ['ultimaManobra', 'Última Manobra', '🗓️'],
    ['material', 'Material', '🧱'], ['observacao', 'Observação', '📝'],
];

function statusOperacional(status) {
    const s = (status || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
    if (/FORA|INOPER|DESATIV|PARAD/.test(s)) return false;
    return /OPERA|NORMAL/.test(s);
}

function valorValido(v) {
    return v && !/^[-\s]*$/.test(v);
}

export function abrirPainel(el) {
    elementoAtual = el;
    const data = el.dataset;
    const info = obterDadosElemento(el);

    document.getElementById('item-nome').innerText = info.nome || info.equip || 'Componente';
    let displayId = info.vrp;
    if (info.macro) displayId = displayId ? `${displayId} / ${info.macro}` : info.macro;
    if (!displayId) displayId = info.id || 'N/A';
    document.getElementById('item-id').innerText = displayId;

    if (valorValido(data.imagem) && /^https?:|^[\w./-]+\.(jpe?g|png|webp|gif)$/i.test(data.imagem.trim())) {
        imgElement.src = data.imagem.trim();
        imgContainer.style.display = 'block';
    } else {
        imgContainer.style.display = 'none';
        imgElement.removeAttribute('src');
    }

    const statusEl = document.getElementById('item-status');
    if (data.status) {
        const ok = statusOperacional(data.status);
        statusEl.style.display = 'inline-block';
        statusEl.innerText = data.status;
        statusEl.style.background = ok ? 'rgba(46, 125, 50, 0.14)' : 'rgba(230, 81, 0, 0.14)';
        statusEl.style.color = ok ? 'var(--cor-ok)' : 'var(--cor-aviso)';
    } else {
        statusEl.style.display = 'none';
    }

    let html = '';
    for (const [campo, rotulo, icone] of CAMPOS) {
        if (valorValido(data[campo])) {
            html += `<div class="data-row"><div class="data-label">${icone} ${rotulo}</div><div class="data-value">${escaparHtml(data[campo])}</div></div>`;
        }
    }
    document.getElementById('campos-dinamicos').innerHTML = html;

    panel.classList.add('active');
    panel.setAttribute('aria-hidden', 'false');
    atualizarDadosDoPainel(el);
}

// Parte do painel que depende do arquivo de monitoramento
export async function atualizarDadosDoPainel(el) {
    const meu = ++reqId;
    fpContainer.innerHTML = '';
    leiturasContainer.innerHTML = '';
    balancoContainer.innerHTML = '';
    htmlMemoriaCalculo = '';
    try {
        await carregarDados();
    } catch (e) {
        if (meu !== reqId) return;
        leiturasContainer.innerHTML = '<div class="aviso-sem-dados">Não foi possível carregar o arquivo de monitoramento.</div>';
        chartSection.style.display = 'none';
        return;
    }
    if (meu !== reqId || el !== elementoAtual) return;

    const info = obterDadosElemento(el);
    const leituras = leiturasDoElemento(info);
    mostrarLeituras(leituras);

    const balanco = codigoMacro(el) && mapa.rede ? calcularBalanco(mapa.rede, el) : null;
    if (balanco && balanco.entrada) mostrarBalanco(balanco);

    if (leituras.v) {
        const r = calcularFP(leituras.v.valores);
        if (r) mostrarFatorPesquisa(r);
    }

    const tempos = obterTempos();
    const series = ['m', 'j', 'v'].filter(k => leituras[k]).map(k => ({
        rotulo: ROTULOS_SERIE[k], dados: leituras[k].valores, cor: CORES[k],
        eixo: k === 'v' && (leituras.m || leituras.j) ? 'y1' : 'y',
    }));
    if (series.length) {
        const titulo = [...new Set(Object.values(leituras).map(l => l.codigo))].join(' / ');
        const temPressao = !!(leituras.m || leituras.j);
        graficoElemento = {
            titulo, tempos, series,
            eixos: { y: temPressao ? `Pressão (${UNIDADES.pressao})` : `Vazão (${UNIDADES.vazao})`, y1: `Vazão (${UNIDADES.vazao})` },
        };
        mostrarGrafico(graficoElemento);
    } else {
        graficoElemento = graficoAtual = null;
        chartSection.style.display = 'none';
    }
}

function mostrarLeituras(leituras) {
    const t = telemetria(leituras);
    if (t.tipo === 'sem-telemetria') {
        leiturasContainer.innerHTML = '';
        return;
    }
    const blocos = ['m', 'j', 'v'].filter(k => t.ultimos[k]).map(k => {
        const u = t.ultimos[k];
        const un = k === 'v' ? UNIDADES.vazao : UNIDADES.pressao;
        return `<div class="leitura"><div class="rot">${ROTULOS_SERIE[k]}</div><div class="val">${fmtNum(u.valor, k === 'v' ? 2 : 1)} <small>${un}</small></div></div>`;
    }).join('');
    let aviso = '';
    if (t.tipo !== 'ok') {
        const quais = t.paradas.map(k => ROTULOS_SERIE[k].toLowerCase()).join(', ');
        aviso = `<div class="aviso-sem-dados">⚠️ ${t.tipo === 'falha' ? 'Sem dados recentes' : 'Sem dados recentes de ' + quais}: possível falha de comunicação ou de telemetria.</div>`;
    }
    leiturasContainer.innerHTML = `
        <div class="data-row">
            <div class="data-label">📡 Última leitura</div>
            <div class="leituras-grid">${blocos}</div>
            <div class="leitura-rodape">Em ${fmtDataHora(t.ultimo)} (média horária)</div>
            ${aviso}
        </div>`;
}

function mostrarBalanco(b) {
    const un = UNIDADES.vazao;
    let nota;
    if (b.final) nota = 'Setor final: não há outra macro a jusante, então toda a vazão de entrada é consumida (ou perdida) no setor.';
    else if (!b.completo) nota = `Balanço incompleto: sem dados de ${b.semDados.map(escaparHtml).join(', ')}.`;
    else nota = `Considera ${b.horas} h em que entrada e saídas têm leitura.`;
    const saidasTxt = b.saidas.length ? b.saidas.map(s => escaparHtml(s.codigo)).join(', ') : 'nenhuma';
    balancoContainer.innerHTML = `
        <div class="data-row" style="margin-top: 14px;">
            <div class="data-label">⚖️ Balanço hídrico do setor (média do período)</div>
            <div class="balanco-linhas">
                <span>Entrada (${escaparHtml(b.codigo)})</span><span class="num">${fmtNum(b.mediaEntrada, 2)} ${un}</span>
                <span>Saídas (${b.saidas.length})</span><span class="num">− ${fmtNum(b.mediaSaidas, 2)} ${un}</span>
                <span class="total">Consumo + perdas no setor</span><span class="num total">${fmtNum(b.mediaDiferenca, 2)} ${un}${b.percentual !== null ? ` (${fmtNum(b.percentual * 100, 0)}%)` : ''}</span>
            </div>
            <div class="balanco-nota">Macros de saída: ${saidasTxt}. ${nota}</div>
            ${b.saidas.length ? '<button class="link-btn" id="btn-grafico-balanco">Ver gráfico do balanço</button>' : ''}
        </div>`;
    const btn = document.getElementById('btn-grafico-balanco');
    if (btn) btn.addEventListener('click', () => abrirGraficoBalanco(b));
}

export function abrirGraficoBalanco(b) {
    const tempos = obterTempos();
    const somaSaidas = b.entrada.map((v, i) => (b.diferenca[i] === null ? null : v - b.diferenca[i]));
    abrirModalGrafico({
        titulo: `Balanço do setor ${b.codigo}`,
        tempos,
        series: [
            { rotulo: `Entrada (${b.codigo})`, dados: b.entrada, cor: CORES.entrada, eixo: 'y' },
            { rotulo: 'Soma das saídas', dados: somaSaidas, cor: CORES.saidas, eixo: 'y' },
            { rotulo: 'Consumo + perdas', dados: b.diferenca, cor: CORES.diferenca, eixo: 'y', preencher: true },
        ],
        eixos: { y: `Vazão (${UNIDADES.vazao})` },
    });
}

function mostrarFatorPesquisa(r) {
    const emAlerta = r.fp >= LIMIAR_FP;
    const corDestaque = emAlerta ? 'var(--cor-alerta)' : 'var(--primary-color)';
    const detalheDiasHtml = r.minimasPorDia
        .map(d => `<li>Dia ${escaparHtml(d.dia.split('-').reverse().join('/'))}: <strong>${fmtNum(d.valor, 2)}</strong></li>`).join('');

    htmlMemoriaCalculo = `
        <ul>
            <li><strong>Vazão Média Diária:</strong> ${fmtNum(r.mediaGeral, 2)}</li>
            <li><strong>Mínimas Noturnas (00h-06h):</strong><ul style="margin: 6px 0;">${detalheDiasHtml}</ul></li>
            <li><strong>Média das Mínimas Noturnas:</strong> ${fmtNum(r.mediaMinimas, 2)}</li>
        </ul>
        <div class="fp-result-line">
            Resultado: <strong class="final-value" style="color: ${corDestaque};">${fmtNum(r.fp, 3)}</strong>
            ${emAlerta ? `<div style="color: var(--cor-alerta); font-size: 0.85rem; font-weight: bold; margin-top: 8px;">⚠️ ALERTA: Fator de Pesquisa Crítico (≥ ${fmtNum(LIMIAR_FP, 2)})</div>` : ''}
        </div>`;

    fpContainer.innerHTML = emAlerta ? `
        <div class="data-row fator-pesquisa-row fp-alerta-box" style="margin-bottom: 20px;">
            <div class="data-label" style="color: var(--cor-alerta);">⚠️ Fator de Pesquisa <i class="info-icon" style="background-color: var(--cor-alerta);" data-acao="info-fp">i</i></div>
            <div class="data-value"><span>${fmtNum(r.fp, 3)}</span><span class="fp-badge-alerta">🚨 ALERTA CRÍTICO</span></div>
            <div class="fp-aviso-texto">Vazão noturna elevada em relação à média diária. Recomenda-se varredura acústica imediata para localização de vazamentos.</div>
        </div>` : `
        <div class="data-row fator-pesquisa-row" style="margin-bottom: 20px;">
            <div class="data-label">📊 Fator de Pesquisa <i class="info-icon" data-acao="info-fp">i</i></div>
            <div class="data-value">${fmtNum(r.fp, 3)}</div>
        </div>`;
    fpContainer.querySelector('[data-acao="info-fp"]').addEventListener('click', abrirModalInfoFP);
}

// --- GRÁFICOS ---
function mostrarGrafico(g) {
    graficoAtual = g;
    if (typeof Chart === 'undefined') { // biblioteca de gráficos não carregou (sem internet)
        chartSection.style.display = 'none';
        return;
    }
    renderizarCanvas('pressureChart', g, false);
    chartSection.style.display = 'block';
}

function renderizarCanvas(canvasId, g, isExpanded) {
    const ctx = document.getElementById(canvasId).getContext('2d');
    const textColor = corCss('--chart-text') || '#333';
    const gridColor = corCss('--chart-grid') || 'rgba(0,0,0,0.06)';
    const labels = g.tempos.map(fmtDataHora);
    const usaY1 = g.series.some(s => s.eixo === 'y1');

    const datasets = g.series.map(s => ({
        label: s.rotulo, data: s.dados, borderColor: s.cor, backgroundColor: s.cor + '18',
        borderWidth: isExpanded ? 2.5 : 2, pointRadius: isExpanded ? 2 : 0, tension: 0.3,
        fill: s.preencher !== undefined ? s.preencher : true, yAxisID: s.eixo || 'y', spanGaps: false,
    }));

    const scales = {
        x: { ticks: { maxTicksLimit: isExpanded ? 20 : 6, color: textColor, font: { size: 10 } }, grid: { color: gridColor } },
        y: { beginAtZero: true, position: 'left', ticks: { color: textColor }, grid: { color: gridColor }, title: { display: true, text: g.eixos.y, color: textColor, font: { weight: 'bold' } } },
    };
    if (usaY1) {
        scales.y1 = { beginAtZero: true, position: 'right', ticks: { color: CORES.v }, grid: { drawOnChartArea: false }, title: { display: true, text: g.eixos.y1, color: CORES.v, font: { weight: 'bold' } } };
    }
    const config = {
        type: 'line', data: { labels, datasets },
        options: {
            responsive: true, maintainAspectRatio: false, animation: { duration: isExpanded ? 300 : 0 },
            interaction: { intersect: false, mode: 'index' }, scales,
            plugins: {
                legend: { labels: { color: textColor }, position: 'bottom' },
                tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmtNum(c.parsed.y, 2)}` } },
            },
        },
    };
    if (isExpanded) {
        if (expandedChart) expandedChart.destroy();
        expandedChart = new Chart(ctx, config);
    } else {
        if (currentChart) currentChart.destroy();
        currentChart = new Chart(ctx, config);
    }
}

// Redesenha os gráficos abertos (ex.: troca de tema)
export function redesenharGraficos() {
    if (graficoAtual && chartSection.style.display !== 'none') renderizarCanvas('pressureChart', graficoAtual, false);
    if (expandedChart && graficoModal) renderizarCanvas('expandedChart', graficoModal, true);
}

let graficoModal = null;
export function abrirModalGrafico(g = graficoAtual) {
    if (!g || typeof Chart === 'undefined') return;
    graficoModal = g;
    document.getElementById('modal-title').innerText = `Histórico Detalhado: ${g.titulo}`;
    chartModal.style.display = 'flex';
    setTimeout(() => renderizarCanvas('expandedChart', g, true), 50);
}
export function fecharModalGrafico() {
    chartModal.style.display = 'none';
    if (expandedChart) { expandedChart.destroy(); expandedChart = null; }
    graficoModal = null;
}

export function baixarGrafico(fromModal = false) {
    const g = fromModal ? graficoModal : graficoAtual;
    if (!g) return;
    const canvas = document.getElementById(fromModal ? 'expandedChart' : 'pressureChart');
    const link = document.createElement('a');
    link.download = `grafico_${nomeArquivo(g.titulo)}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
}

export function baixarDadosCSV(fromModal = false) {
    const g = fromModal ? graficoModal : graficoAtual;
    if (!g) return;
    const linhas = [linhaCsv(['Data/Hora', ...g.series.map(s => s.rotulo)])];
    g.tempos.forEach((t, i) => linhas.push(linhaCsv([fmtIso(t), ...g.series.map(s => (s.dados[i] === null || s.dados[i] === undefined ? '' : Math.round(s.dados[i] * 100) / 100))])));
    baixarArquivo(`dados_${nomeArquivo(g.titulo)}.csv`, linhas.join('\n') + '\n');
}

export function abrirModalInfoFP() {
    document.getElementById('fp-modal-equip-name').innerText = document.getElementById('item-nome').innerText;
    document.getElementById('fp-memory-content').innerHTML = htmlMemoriaCalculo || '<p>Dados insuficientes.</p>';
    fpModal.style.display = 'flex';
}
export function fecharModalInfoFP() { fpModal.style.display = 'none'; }

export function abrirModalImagem() {
    const src = imgElement.getAttribute('src');
    if (!src) return;
    document.getElementById('expanded-image').src = src;
    imageModal.style.display = 'flex';
}
export function fecharModalImagem() { imageModal.style.display = 'none'; }

export function closePanel() {
    reqId++; // invalida dados que ainda estejam carregando
    elementoAtual = null;
    panel.classList.remove('active');
    panel.setAttribute('aria-hidden', 'true');
}

export function iniciarPainel() {
    document.getElementById('btn-fechar-painel').addEventListener('click', () => document.dispatchEvent(new CustomEvent('fechar-painel')));
    document.getElementById('btn-csv').addEventListener('click', () => baixarDadosCSV(false));
    document.getElementById('btn-png').addEventListener('click', () => baixarGrafico(false));
    document.getElementById('btn-ampliar').addEventListener('click', () => abrirModalGrafico());
    document.getElementById('btn-modal-csv').addEventListener('click', () => baixarDadosCSV(true));
    document.getElementById('btn-modal-png').addEventListener('click', () => baixarGrafico(true));
    document.getElementById('btn-fechar-modal-grafico').addEventListener('click', fecharModalGrafico);
    imgContainer.addEventListener('click', abrirModalImagem);
    imgElement.addEventListener('error', () => { imgContainer.style.display = 'none'; });

    chartModal.addEventListener('click', e => { if (e.target === chartModal) fecharModalGrafico(); });
    imageModal.addEventListener('click', e => { if (e.target === imageModal || e.target.classList.contains('close-image-modal')) fecharModalImagem(); });
    fpModal.addEventListener('click', e => { if (e.target === fpModal || e.target.classList.contains('close-fp-modal')) fecharModalInfoFP(); });
    [chartModal, fpModal, imageModal].forEach(m => { m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); });

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const vis = m => getComputedStyle(m).display !== 'none';
        if (vis(fpModal)) fecharModalInfoFP();
        else if (vis(imageModal)) fecharModalImagem();
        else if (vis(chartModal)) fecharModalGrafico();
        else if (panel.classList.contains('active')) document.dispatchEvent(new CustomEvent('fechar-painel'));
    });
}

