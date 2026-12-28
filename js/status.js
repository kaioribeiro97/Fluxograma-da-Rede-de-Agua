// =========================================================================
// STATUS VISUAL NO FLUXOGRAMA
//  - equipamentos sem dados recentes (cinza + contorno tracejado)
//  - alarme do Fator de Pesquisa (halo e ondas de radar)
//  - rota das conexões do equipamento clicado
//  - tooltip com os valores atuais ao passar o mouse
// =========================================================================
import { LIMIAR_FP, UNIDADES } from './config.js';
import { leiturasDoElemento, telemetria, fpDoElemento, dadosCarregados } from './dados.js';
import { obterDadosElemento, estaDesativado } from './rede.js';
import { svgNovo, caixaNaRaiz, escaparHtml, fmtNum, fmtDataHora } from './util.js';
import { mapa, pixelsPorUnidadeMarcas } from './mapa.js';

const tooltip = document.getElementById('tooltip');

// Situação calculada de cada equipamento do mapa atual
let situacoes = new Map();
export const situacaoDe = el => situacoes.get(el);

export function calcularSituacoes(rede) {
    const r = new Map();
    if (!rede || !dadosCarregados()) return r;
    rede.interativos().forEach(el => {
        const info = obterDadosElemento(el);
        const leituras = leiturasDoElemento(info);
        r.set(el, { info, leituras, tele: telemetria(leituras), fp: fpDoElemento(info), desativado: estaDesativado(el) });
    });
    return r;
}

// Aplica as marcas de status e de alarme no SVG exibido
export function aplicarStatusNoMapa() {
    const svg = mapa.svg;
    if (!svg) return;
    situacoes = calcularSituacoes(mapa.rede);

    const semDados = [], emAlerta = [];
    situacoes.forEach((s, el) => {
        el.classList.remove('equip-sem-dados', 'svg-fp-alerta');
        if (s.fp && s.fp.fp >= LIMIAR_FP) { el.classList.add('svg-fp-alerta'); emAlerta.push(el); }
        if (!s.desativado && (s.tele.tipo === 'falha' || s.tele.tipo === 'parcial')) {
            if (s.tele.tipo === 'falha') el.classList.add('equip-sem-dados');
            semDados.push({ el, parcial: s.tele.tipo === 'parcial' });
        }
    });
    desenharCamadaStatus(svg, semDados);
    desenharCamadaAlertas(svg, emAlerta);
    return { semDados: semDados.length, alertas: emAlerta.length };
}

// Áreas do GIS: a marca vai dentro do próprio ícone (tamanho fixo na tela em qualquer zoom).
// Medidas em unidades do ícone (o ícone tem 30). Devolve false se o elemento não tem ícone do GIS.
function marcaNoIcone(el, cls, criar, atras = false) {
    const ic = el.querySelector && el.querySelector('.geo-icone');
    if (!ic) return false;
    const g = svgNovo('g', { class: cls + ' marca-no-icone', 'pointer-events': 'none' });
    criar(g);
    if (atras) ic.insertBefore(g, ic.firstChild); else ic.appendChild(g);
    return true;
}
const limparNoIcone = (svg, cls) => svg.querySelectorAll('.marca-no-icone.' + cls).forEach(m => m.remove());

function camada(svg, id, antesDe) {
    svg.querySelectorAll('#' + id).forEach(c => c.remove());
    const g = svgNovo('g', { id, 'pointer-events': 'none' });
    const ref = antesDe && svg.querySelector('#' + antesDe);
    if (ref) svg.insertBefore(g, ref); else svg.appendChild(g);
    return g;
}

function desenharCamadaStatus(svg, itens) {
    const g = camada(svg, 'camada-status', 'camada-alertas');
    limparNoIcone(svg, 'mi-status');
    const kpx = pixelsPorUnidadeMarcas(svg);
    itens.forEach(({ el, parcial }) => {
        if (marcaNoIcone(el, 'mi-status', m => m.appendChild(svgNovo('rect', {
            class: 'mi-status-rect' + (parcial ? ' parcial' : ''), x: -19, y: -19, width: 38, height: 38, rx: 5,
            'stroke-width': 2.5, 'stroke-dasharray': '7 5' })))) return;
        const c = caixaNaRaiz(svg, el);
        if (!c) return;
        const folga = 3 / kpx;
        g.appendChild(svgNovo('rect', {
            class: 'status-marca' + (parcial ? ' parcial' : ''),
            x: c.minX - folga, y: c.minY - folga,
            width: c.maxX - c.minX + 2 * folga, height: c.maxY - c.minY + 2 * folga, rx: 2 / kpx,
        }));
    });
}

// Halo e ondas de radar em cada equipamento em alerta (camada própria, não bloqueia cliques)
function desenharCamadaAlertas(svg, elementos) {
    const g = camada(svg, 'camada-alertas');
    limparNoIcone(svg, 'mi-alerta');
    const kpx = pixelsPorUnidadeMarcas(svg);
    elementos.forEach(el => {
        if (marcaNoIcone(el, 'mi-alerta', m => {
            m.appendChild(svgNovo('circle', { class: 'fp-halo', r: 22 }));
            m.appendChild(svgNovo('circle', { class: 'mi-radar', r: 22, 'stroke-width': 3 }));
            m.appendChild(svgNovo('circle', { class: 'mi-radar r2', r: 22, 'stroke-width': 3 }));
        }, true)) return;
        const c = caixaNaRaiz(svg, el);
        if (!c) return;
        const cx = (c.minX + c.maxX) / 2, cy = (c.minY + c.maxY) / 2;
        const raio = Math.max(Math.max(c.maxX - c.minX, c.maxY - c.minY) / 2 * 1.1, 10 / kpx);
        const grupo = svgNovo('g', { transform: `translate(${cx} ${cy})` });
        grupo.appendChild(svgNovo('circle', { class: 'fp-halo', r: raio }));
        grupo.appendChild(svgNovo('circle', { class: 'fp-radar', r: raio }));
        grupo.appendChild(svgNovo('circle', { class: 'fp-radar r2', r: raio }));
        g.appendChild(grupo);
    });
}

// --- ROTA DAS CONEXÕES (equipamento clicado) ---
let rotaAtual = null; // equipamentos com moldura de rota (para redesenhar após o zoom)

// Áreas em GeoJSON: os ícones mudam de tamanho no zoom, então as marcas são redesenhadas
export function redesenharMarcas() {
    if (!mapa.svg) return;
    aplicarStatusNoMapa();
    if (rotaAtual && mapa.svg.querySelector('#camada-rota')) marcarRotaEquipamentos(rotaAtual);
}

export function removerDestaques() {
    rotaAtual = null;
    document.querySelectorAll('.highlight-blink, .search-highlight-target').forEach(el => {
        el.classList.remove('highlight-blink', 'search-highlight-target');
    });
    document.querySelectorAll('#camada-rota, .marca-no-icone.mi-rota').forEach(c => c.remove());
}

export function destacarConexoesEmCadeia(el) {
    if (!mapa.rede) return;
    const alcancados = mapa.rede.jusante([el]);
    const equipamentos = [];
    alcancados.forEach(found => {
        if (found === el) return;
        found.classList.add('highlight-blink');
        if (found.tagName.toLowerCase() === 'g') equipamentos.push(found);
    });
    marcarRotaEquipamentos(equipamentos);
}

// Moldura fixa nos equipamentos da rota (os grupos <g> não mostram a cor aplicada a eles)
function marcarRotaEquipamentos(elementos) {
    const svg = mapa.svg;
    rotaAtual = elementos;
    if (!svg) return;
    svg.querySelectorAll('#camada-rota').forEach(c => c.remove());
    limparNoIcone(svg, 'mi-rota');
    if (!elementos.length) return;
    const kpx = pixelsPorUnidadeMarcas(svg);
    const g = svgNovo('g', { id: 'camada-rota', 'pointer-events': 'none' });
    elementos.forEach(el => {
        if (marcaNoIcone(el, 'mi-rota', m => m.appendChild(svgNovo('rect', {
            class: 'mi-rota-rect', x: -19, y: -19, width: 38, height: 38, rx: 6, 'stroke-width': 2.5 })))) return;
        const c = caixaNaRaiz(svg, el);
        if (!c) return;
        const w = c.maxX - c.minX, h = c.maxY - c.minY;
        const folga = Math.max(Math.max(w, h) * 0.03, 1.5 / kpx);
        g.appendChild(svgNovo('rect', {
            class: 'rota-marca', x: c.minX - folga, y: c.minY - folga,
            width: w + 2 * folga, height: h + 2 * folga, rx: Math.min(w, h) * 0.08 + folga * 0.5,
        }));
    });
    const status = svg.querySelector('#camada-status') || svg.querySelector('#camada-alertas');
    if (status) svg.insertBefore(g, status); else svg.appendChild(g);
}

// --- TOOLTIP ---
let tooltipEl = null;
export function mostrarTooltip(el, evento, soMover = false) {
    if (!soMover || tooltipEl !== el) {
        tooltipEl = el;
        tooltip.innerHTML = conteudoTooltip(el);
    }
    tooltip.style.display = 'block';
    const pad = 14;
    const r = tooltip.getBoundingClientRect();
    let x = evento.clientX + pad, y = evento.clientY + pad;
    if (x + r.width > window.innerWidth - 8) x = evento.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 8) y = evento.clientY - r.height - pad;
    tooltip.style.left = Math.max(8, x) + 'px';
    tooltip.style.top = Math.max(8, y) + 'px';
}
export function ocultarTooltip() {
    tooltipEl = null;
    tooltip.style.display = 'none';
}

function conteudoTooltip(el) {
    const s = situacoes.get(el) || { info: obterDadosElemento(el), leituras: {}, tele: { tipo: 'sem-telemetria' } };
    const { info, tele } = s;
    const codigo = [info.vrp, info.macro].filter(Boolean).join(' / ') || info.id;
    let html = `<div class="tt-titulo">${escaparHtml(codigo || info.nome)}</div>`;
    if (info.equip) html += `<div class="tt-tipo">${escaparHtml(info.equip)}${info.status ? ' · ' + escaparHtml(info.status) : ''}</div>`;

    const linhas = [];
    if (tele.ultimos) {
        if (tele.ultimos.m) linhas.push(['Montante', `${fmtNum(tele.ultimos.m.valor, 1)} ${UNIDADES.pressao}`]);
        if (tele.ultimos.j) linhas.push(['Jusante', `${fmtNum(tele.ultimos.j.valor, 1)} ${UNIDADES.pressao}`]);
        if (tele.ultimos.v) linhas.push(['Vazão', `${fmtNum(tele.ultimos.v.valor, 2)} ${UNIDADES.vazao}`]);
    }
    if (s.fp) linhas.push(['Fator de Pesquisa', fmtNum(s.fp.fp, 3)]);
    html += linhas.map(([a, b]) => `<div class="tt-linha"><span>${a}</span><span>${b}</span></div>`).join('');

    if (tele.tipo === 'sem-telemetria') {
        html += `<div class="tt-rodape">${dadosCarregados() ? 'Sem telemetria no banco de dados' : 'Carregando dados…'}</div>`;
    } else {
        html += `<div class="tt-rodape">Última leitura: ${fmtDataHora(tele.ultimo)}</div>`;
        if (tele.tipo !== 'ok' && !s.desativado) html += `<div class="tt-aviso">⚠️ Sem dados recentes (falha de comunicação ou telemetria)</div>`;
    }
    if (s.fp && s.fp.fp >= LIMIAR_FP) html += `<div class="tt-alerta">🚨 Fator de Pesquisa crítico</div>`;
    return html;
}
