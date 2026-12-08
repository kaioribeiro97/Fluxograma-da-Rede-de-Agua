// =========================================================================
// TELA INICIAL: mapa das regiões administrativas do DF
// =========================================================================
import { AREAS, MAPA_DF_URL, LIMIAR_FP } from './config.js';
import { carregarDados } from './dados.js';
import { todasAsRedes } from './areas.js';
import { calcularSituacoes } from './status.js';
import { svgNovo, escaparHtml, chave } from './util.js';

const alvoMapa = document.getElementById('mapa-df');
const lista = document.getElementById('lista-areas');
let desenhado = false;
let aoEscolher = () => {};

export function configurarInicio({ aoEscolherArea }) { aoEscolher = aoEscolherArea; }

export async function mostrarInicio() {
    document.body.classList.add('na-inicio');
    renderizarLista();
    if (!desenhado) await desenharMapa();
    atualizarIndicadores();
}
export function ocultarInicio() { document.body.classList.remove('na-inicio'); }

function realcar(id, ligado) {
    document.querySelectorAll(`[data-area="${id}"]`).forEach(e => e.classList.toggle('realce', ligado));
}

function ligarEscolha(el, id) {
    el.addEventListener('click', () => aoEscolher(id));
    el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); aoEscolher(id); } });
    el.addEventListener('pointerenter', () => realcar(id, true));
    el.addEventListener('pointerleave', () => realcar(id, false));
    el.addEventListener('focus', () => realcar(id, true));
    el.addEventListener('blur', () => realcar(id, false));
}

async function desenharMapa() {
    let geo;
    try {
        const res = await fetch(MAPA_DF_URL);
        geo = await res.json();
    } catch (e) {
        alvoMapa.innerHTML = '<p class="vazio">Não foi possível carregar o mapa do DF. Use a lista ao lado.</p>';
        return;
    }
    const svg = svgNovo('svg', { viewBox: geo.viewBox, role: 'img', 'aria-label': 'Mapa do Distrito Federal' });
    const grupoRas = svgNovo('g');
    const grupoRotulos = svgNovo('g');
    const areasPorRa = {};
    AREAS.forEach(a => { if (!a.ponto) (areasPorRa[a.ra] ||= []).push(a); });

    geo.ras.forEach(ra => {
        const path = svgNovo('path', { d: ra.d, class: 'ra' });
        const titulo = svgNovo('title');
        titulo.textContent = ra.nome;
        path.appendChild(titulo);
        const areas = areasPorRa[ra.id];
        if (areas) {
            const area = areas[0];
            path.classList.add('com-fluxograma');
            path.setAttribute('tabindex', '0');
            path.setAttribute('role', 'button');
            path.setAttribute('aria-label', `Abrir fluxograma: ${area.nome}`);
            path.dataset.area = area.id;
            titulo.textContent = `${ra.nome}: abrir fluxograma`;
            ligarEscolha(path, area.id);
        }
        grupoRas.appendChild(path);
        const rotulo = svgNovo('text', { x: ra.cx, y: ra.cy + 3, class: 'ra-rotulo' + (areas ? ' destaque' : '') });
        rotulo.textContent = areas ? areas[0].nome : ra.nome;
        if (areas || ['planaltina', 'gama', 'brazlandia', 'sobradinho', 'sao-sebastiao', 'paranoa', 'samambaia', 'santa-maria', 'ceilandia-norte', 'taguatinga-norte', 'lago-sul', 'lago-norte', 'jardim-botanico'].includes(ra.id)) {
            grupoRotulos.appendChild(rotulo);
        }
    });
    svg.appendChild(grupoRas);
    svg.appendChild(svgNovo('path', { d: geo.contorno, class: 'ra-contorno' }));
    svg.appendChild(grupoRotulos);

    // Sistemas que são só parte de uma RA: ponto na localização aproximada
    const p = geo.projecao;
    AREAS.filter(a => a.ponto).forEach(a => {
        const x = (a.ponto[0] * p.k - p.minx) * p.s, y = (-a.ponto[1] - p.miny) * p.s;
        const g = svgNovo('g', { class: 'ra-pino', tabindex: '0', role: 'button', 'aria-label': `Abrir fluxograma: ${a.nome}` });
        g.dataset.area = a.id;
        g.appendChild(svgNovo('circle', { cx: x, cy: y, r: 7 }));
        const t = svgNovo('text', { x: x + 11, y: y + 4, class: 'ra-rotulo destaque', 'text-anchor': 'start' });
        t.style.textAnchor = 'start';
        t.textContent = a.nome;
        g.appendChild(t);
        const titulo = svgNovo('title');
        titulo.textContent = `${a.nome}: abrir fluxograma`;
        g.appendChild(titulo);
        ligarEscolha(g, a.id);
        svg.appendChild(g);
    });

    alvoMapa.innerHTML = '';
    alvoMapa.appendChild(svg);
    desenhado = true;
}

function renderizarLista() {
    if (lista.childElementCount) return;
    AREAS.forEach(a => {
        const b = document.createElement('button');
        b.className = 'cartao-area';
        b.dataset.area = a.id;
        b.innerHTML = `
            <h3>${escaparHtml(a.nome)} <span class="ra-nome">${chave(nomeRa(a.ra)) !== chave(a.nome) ? 'RA ' + escaparHtml(nomeRa(a.ra)) : ''}</span></h3>
            <div class="cartao-indicadores" data-indicadores="${a.id}"><span class="indicador">Carregando…</span></div>`;
        ligarEscolha(b, a.id);
        lista.appendChild(b);
    });
}

const nomeRa = id => id.split('-').map(p => p[0].toUpperCase() + p.slice(1)).join(' ');

async function atualizarIndicadores() {
    let temDados = true;
    try { await carregarDados(); } catch (e) { temDados = false; }
    const redes = await todasAsRedes();
    redes.forEach(({ area, rede }) => {
        const alvo = lista.querySelector(`[data-indicadores="${area.id}"]`);
        if (!alvo) return;
        const equip = rede.interativos();
        const partes = [`<span class="indicador">${equip.length} equipamentos</span>`];
        if (temDados) {
            const sit = calcularSituacoes(rede);
            let alertas = 0, semDados = 0, monitorados = 0;
            sit.forEach(s => {
                if (s.tele.tipo !== 'sem-telemetria') monitorados++;
                if (s.fp && s.fp.fp >= LIMIAR_FP) alertas++;
                if (!s.desativado && s.tele.tipo === 'falha') semDados++;
            });
            partes.push(`<span class="indicador">${monitorados} com telemetria</span>`);
            if (alertas) partes.push(`<span class="indicador alerta">🚨 ${alertas} FP crítico</span>`);
            if (semDados) partes.push(`<span class="indicador sem-dados">⚠️ ${semDados} sem dados recentes</span>`);
        }
        alvo.innerHTML = partes.join('');
    });
}
