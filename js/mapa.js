// =========================================================================
// MAPA: carregamento do SVG, zoom, arraste e minimapa
// =========================================================================
import { ESCALA_INICIAL, ESCALA_MIN, ESCALA_MAX, LIMIAR_ARRASTO_PX, ZOOM } from './config.js';
import { criarRede, obterDadosElemento } from './rede.js';
import { geojsonParaSvg, vigiarMapaFundo, ajustarIcones } from './geojson.js';

const svgWrapper = document.getElementById('svg-wrapper');
const svgViewport = document.getElementById('svg-viewport');
const loadingContainer = document.getElementById('loading-container');
const loadingText = document.getElementById('loading-text');
const loaderEl = loadingContainer.querySelector('.loader');
const minimapa = document.getElementById('minimapa');
const miniImg = minimapa.querySelector('img');
const miniJanela = minimapa.querySelector('.janela');

export const mapa = {
    scale: ESCALA_INICIAL, tx: 0, ty: 0, escalaInicial: ESCALA_INICIAL,
    svg: null, rede: null, area: null, svgTexto: '',
};

let dragMoved = false;
let svgReqId = 0;
const ouvintesTransformacao = [];
export const foiArrasto = () => dragMoved;
export const aoTransformar = cb => ouvintesTransformacao.push(cb);

export function mostrarCarregamento(mensagem = 'Carregando...', comSpinner = true) {
    loadingText.innerText = mensagem;
    loaderEl.style.display = comSpinner ? '' : 'none';
    loadingContainer.style.display = 'flex';
    svgWrapper.style.opacity = '0';
}
export function ocultarCarregamento() {
    loadingContainer.style.display = 'none';
    svgWrapper.style.opacity = '1';
}

// --- ZOOM E PAN ---
let rafPendente = false;
export function updateTransform() {
    svgWrapper.style.transform = `translate(-50%, -50%) translate(${mapa.tx}px, ${mapa.ty}px) scale(${mapa.scale})`;
    if (!rafPendente) {
        rafPendente = true;
        requestAnimationFrame(() => {
            rafPendente = false;
            ajustarIcones(mapa.svg, mapa.scale, mapa.escalaInicial);
            atualizarEscala();
            atualizarMinimapa();
            ouvintesTransformacao.forEach(cb => cb());
        });
    }
}

// Limites do zoom: relativos ao desenho inteiro (SVG) ou em pixels por metro (GIS)
function limitesEscala() {
    const ini = mapa.escalaInicial || ESCALA_INICIAL;
    let max = Math.max(ESCALA_MAX, ini * (ZOOM.maxVezes || 40));
    if (mapa.svg && mapa.svg.getAttribute('data-topologia') === 'geo') {
        max = Math.max(ini * 2, (ZOOM.maxPxPorMetro || 40) / pixelsPorUnidadeBase(mapa.svg));
    }
    return { min: Math.min(ESCALA_MIN, ini * 0.5), max };
}
export const escalaMaxima = () => limitesEscala().max;

// Retângulo visível, em coordenadas do desenho
export function areaVisivel() {
    if (!mapa.svg) return null;
    const m = mapa.svg.getScreenCTM && mapa.svg.getScreenCTM();
    if (!m) return null;
    const inv = m.inverse(), r = svgViewport.getBoundingClientRect();
    const pt = (x, y) => new DOMPoint(x, y).matrixTransform(inv);
    const a = pt(r.left, r.top), b = pt(r.right, r.bottom);
    return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
}

// Barra de escala: comprimento "redondo" (1, 2 ou 5 × 10ⁿ m) com até ~110 px
const escalaEl = document.getElementById('escala-mapa');
export function atualizarEscala() {
    if (!escalaEl) return;
    const ppm = pixelsPorMetro();
    if (!ppm) return;
    const alvo = 110 / ppm;
    const pot = Math.pow(10, Math.floor(Math.log10(alvo)));
    const metros = [5, 2, 1].map(k => k * pot).find(v => v <= alvo) || pot;
    escalaEl.querySelector('.escala-barra').style.width = Math.round(metros * ppm) + 'px';
    escalaEl.querySelector('.escala-texto').textContent = metros >= 1000 ? `${(metros / 1000).toLocaleString('pt-BR')} km` : `${metros.toLocaleString('pt-BR')} m`;
    // 1 px de tela ≈ 0,2646 mm (96 dpi)
    const razao = 1 / (ppm * 0.00026458);
    const casas = Math.pow(10, Math.max(Math.floor(Math.log10(razao)) - 1, 0));
    escalaEl.querySelector('.escala-razao').textContent = '1:' + (Math.round(razao / casas) * casas).toLocaleString('pt-BR');
}

// Aplica uma nova escala mantendo fixo o ponto (clientX, clientY) da tela
export function zoomAt(clientX, clientY, novaEscala) {
    const lim = limitesEscala();
    novaEscala = Math.min(Math.max(novaEscala, lim.min), lim.max);
    const r = svgViewport.getBoundingClientRect();
    const px = clientX - (r.left + r.width / 2);
    const py = clientY - (r.top + r.height / 2);
    const k = novaEscala / mapa.scale;
    mapa.tx = px - k * (px - mapa.tx);
    mapa.ty = py - k * (py - mapa.ty);
    mapa.scale = novaEscala;
    updateTransform();
}
// Zoom suave: a escala vai até o alvo em alguns quadros, mantendo o ponto sob o cursor.
// Vários cliques/rodadas seguidos acumulam no mesmo alvo.
let animZoom = null;
export function zoomSuave(clientX, clientY, fator) {
    const lim = limitesEscala();
    const base = animZoom ? animZoom.alvo : mapa.scale;
    const alvo = Math.min(Math.max(base * fator, lim.min), lim.max);
    if (animZoom) { Object.assign(animZoom, { alvo, x: clientX, y: clientY }); return; }
    if (Math.abs(alvo - mapa.scale) < 1e-9) return;
    animZoom = { alvo, x: clientX, y: clientY };
    const passo = () => {
        if (!animZoom) return;
        const { alvo: a, x, y } = animZoom;
        const r = Math.log(a / mapa.scale);
        if (Math.abs(r) < 0.004) { zoomAt(x, y, a); animZoom = null; return; }
        zoomAt(x, y, mapa.scale * Math.exp(r * 0.28));
        requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
}
const pararZoomSuave = () => { animZoom = null; };
function zoomCentro(fator) {
    const r = svgViewport.getBoundingClientRect();
    zoomSuave(r.left + r.width / 2, r.top + r.height / 2, fator);
}
export const zoomIn = () => zoomCentro(ZOOM.passoBotao || 1.8);
export const zoomOut = () => zoomCentro(1 / (ZOOM.passoBotao || 1.8));

// Enquadra o desenho inteiro na tela (com folga para a barra superior)
export function resetZoom() {
    pararZoomSuave();
    const w = svgWrapper.offsetWidth, h = svgWrapper.offsetHeight;
    const r = svgViewport.getBoundingClientRect();
    const topo = document.getElementById('top-controls').getBoundingClientRect().bottom - r.top;
    const altUtil = r.height - Math.max(topo, 0) - 24;
    if (w && h && r.width && altUtil > 0) {
        mapa.scale = Math.min(Math.max(Math.min((r.width - 32) / w, altUtil / h), 0.001), 1000);
        mapa.ty = Math.max(topo, 0) / 2;
    } else {
        mapa.scale = ESCALA_INICIAL;
        mapa.ty = 0;
    }
    mapa.tx = 0;
    mapa.escalaInicial = mapa.scale;
    updateTransform();
}

export function iniciarInteracoes({ aoClicar, aoPassar, aoSair }) {
    const pointers = new Map();
    let isDragging = false, dragOrigemX = 0, dragOrigemY = 0, startX = 0, startY = 0;
    let pinchDistInicial = 1, pinchEscalaInicial = 1;

    svgViewport.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 1) {
            isDragging = true; dragMoved = false;
            dragOrigemX = startX = e.clientX; dragOrigemY = startY = e.clientY;
            svgViewport.classList.add('dragging');
        } else if (pointers.size === 2) {
            pararZoomSuave();
            // Pinça: dois dedos fazem zoom e nunca contam como clique
            isDragging = false; dragMoved = true;
            const [a, b] = [...pointers.values()];
            pinchDistInicial = Math.hypot(a.x - b.x, a.y - b.y) || 1;
            pinchEscalaInicial = mapa.scale;
        }
    });

    window.addEventListener('pointermove', (e) => {
        if (!pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, pinchEscalaInicial * Math.hypot(a.x - b.x, a.y - b.y) / pinchDistInicial);
            return;
        }
        if (!isDragging) return;
        if (!dragMoved && Math.hypot(e.clientX - dragOrigemX, e.clientY - dragOrigemY) > LIMIAR_ARRASTO_PX) {
            dragMoved = true;
            aoSair && aoSair();
        }
        if (!dragMoved) return;
        mapa.tx += e.clientX - startX;
        mapa.ty += e.clientY - startY;
        startX = e.clientX; startY = e.clientY;
        updateTransform();
    });

    function terminarPonteiro(e) {
        pointers.delete(e.pointerId);
        if (pointers.size === 1) {
            // Sobrou um dedo depois da pinça: continua arrastando sem "pulo"
            const [p] = [...pointers.values()];
            startX = p.x; startY = p.y;
            isDragging = true; dragMoved = true;
        } else if (pointers.size === 0) {
            isDragging = false;
            svgViewport.classList.remove('dragging');
        }
    }
    window.addEventListener('pointerup', terminarPonteiro);
    window.addEventListener('pointercancel', terminarPonteiro);

    svgViewport.addEventListener('wheel', (e) => {
        e.preventDefault();
        let dy = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
        // Pinça no touchpad (chega com ctrlKey) e rolagem fina: zoom direto, acompanhando o gesto
        if (e.ctrlKey || Math.abs(dy) < 40) {
            pararZoomSuave();
            zoomAt(e.clientX, e.clientY, mapa.scale * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.003)));
            return;
        }
        // Roda do mouse: passos firmes e animados
        const passo = ZOOM.passoRoda || 1.35;
        const n = Math.max(-3, Math.min(3, -dy / 100));
        zoomSuave(e.clientX, e.clientY, Math.pow(passo, Math.abs(n) < 1 ? Math.sign(n) : n));
    }, { passive: false });

    // Duplo clique num ponto vazio: aproxima ali (com Shift, afasta)
    svgViewport.addEventListener('dblclick', (e) => {
        if (e.target.closest && e.target.closest('.interactive-element')) return;
        e.preventDefault();
        const f = ZOOM.passoBotao || 1.8;
        zoomSuave(e.clientX, e.clientY, e.shiftKey ? 1 / f : f);
    });

    // Teclado: + e − aproximam e afastam, 0 volta ao desenho inteiro
    window.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || !mapa.svg) return;
        const alvo = e.target;
        if (alvo && (alvo.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName))) return;
        if (document.body.classList.contains('na-inicio')) return;
        if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomIn(); }
        else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomOut(); }
        else if (e.key === '0') { e.preventDefault(); resetZoom(); }
    });

    // Clique e teclado nos equipamentos (delegação: vale para qualquer SVG carregado)
    svgWrapper.addEventListener('click', (e) => {
        const el = e.target.closest('.interactive-element');
        if (!el || dragMoved) return;
        e.stopPropagation();
        aoClicar(el);
    });
    svgWrapper.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const el = e.target.closest('.interactive-element');
        if (!el) return;
        e.preventDefault();
        dragMoved = false;
        aoClicar(el);
    });

    // Tooltip: só com mouse (no celular o painel já mostra os valores)
    svgWrapper.addEventListener('pointerover', (e) => {
        if (e.pointerType !== 'mouse' || pointers.size) return;
        const el = e.target.closest('.interactive-element');
        if (el) aoPassar(el, e);
    });
    svgWrapper.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' || pointers.size) return;
        const el = e.target.closest('.interactive-element');
        if (el) aoPassar(el, e, true); else aoSair();
    });
    svgWrapper.addEventListener('pointerleave', () => aoSair());

    iniciarMinimapa();
    window.addEventListener('resize', () => atualizarMinimapa());
}

// --- CARREGAMENTO DO SVG ---
export async function carregarArea(area) {
    const reqId = ++svgReqId;
    mostrarCarregamento('Carregando mapa...');

    let svgData = await buscarSvgTexto(area);
    if (reqId !== svgReqId) return null; // o usuário trocou de área enquanto carregava

    if (svgData === null) {
        mostrarCarregamento('Erro ao carregar o mapa SVG.', false);
        return null;
    }

    svgWrapper.innerHTML = svgData;
    mapa.svg = svgWrapper.querySelector('svg');
    mapa.area = area;
    mapa.svgTexto = svgData;
    mapa.rede = criarRede(mapa.svg);
    vigiarMapaFundo(mapa.svg);

    // Teclado e leitores de tela
    mapa.svg.querySelectorAll('.interactive-element').forEach(el => {
        el.setAttribute('tabindex', '0');
        el.setAttribute('role', 'button');
        const nome = obterDadosElemento(el).nome;
        if (nome) el.setAttribute('aria-label', nome);
    });

    resetZoom();
    prepararMinimapa(svgData);
    ocultarCarregamento();
    return mapa.svg;
}

// Cache do texto dos SVGs (também usado pelas análises de todas as áreas)
const cacheSvg = new Map();
export async function buscarSvgTexto(area) {
    // Área exportada do GIS: o SVG é gerado aqui a partir das camadas GeoJSON
    if (area.geojson) {
        if (!cacheSvg.has(area.id)) {
            cacheSvg.set(area.id, geojsonParaSvg(area).catch(err => { console.error('Erro ao montar a área GeoJSON:', err); cacheSvg.delete(area.id); return null; }));
        }
        return cacheSvg.get(area.id);
    }
    if (cacheSvg.has(area.svg)) return cacheSvg.get(area.svg);
    // Tenta o nome como está e, se não existir, a variante com "_" no lugar dos espaços
    const candidatos = [area.svg];
    const alternativo = area.svg.replace(/ /g, '_');
    if (alternativo !== area.svg) candidatos.push(alternativo);
    for (const nome of candidatos) {
        try {
            const res = await fetch(encodeURI(nome), { cache: 'no-cache' });
            if (res.ok) {
                const texto = await res.text();
                cacheSvg.set(area.svg, texto);
                return texto;
            }
        } catch (err) { /* tenta o próximo candidato */ }
    }
    console.error('Erro ao carregar SVG:', candidatos.join(' | '));
    return null;
}

export function centralizarElemento(el, escala) {
    if (!el) return;
    // Aproxima ~3x em relação ao desenho inteiro (vale para desenhos grandes e pequenos)
    pararZoomSuave();
    if (!escala) escala = Math.min(Math.max(mapa.escalaInicial * 3, mapa.scale), escalaMaxima());
    const anterior = { s: mapa.scale, x: mapa.tx, y: mapa.ty };

    // 1) Mede a posição final SEM transição
    svgWrapper.style.transition = 'none';
    mapa.scale = escala;
    updateTransform();
    const vr = svgViewport.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    const alvoX = mapa.tx + ((vr.left + vr.width / 2) - (er.left + er.width / 2));
    // No celular o painel sobe pela parte de baixo: centraliza na faixa visível acima dele
    const fracaoY = window.matchMedia('(max-width: 760px)').matches ? 0.27 : 0.5;
    const alvoY = mapa.ty + ((vr.top + vr.height * fracaoY) - (er.top + er.height / 2));

    // 2) Volta ao estado anterior e anima até o destino
    mapa.scale = anterior.s; mapa.tx = anterior.x; mapa.ty = anterior.y;
    updateTransform();
    void svgWrapper.offsetWidth;
    svgWrapper.style.transition = 'transform 0.6s cubic-bezier(0.16, 1, 0.3, 1)';
    mapa.scale = escala; mapa.tx = alvoX; mapa.ty = alvoY;
    updateTransform();
    setTimeout(() => { svgWrapper.style.transition = 'opacity 0.3s'; atualizarMinimapa(); }, 650);
}

// Pixels de tela por unidade do desenho com o zoom em 1, sem depender da escala atual
function pixelsPorUnidadeBase(svg) {
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const w = svgWrapper.offsetWidth;
    return (vb && vb.width && w) ? w / vb.width : 1;
}
// Pixels de tela por metro, nas áreas do GIS (o desenho é em metros)
export function pixelsPorMetro() {
    if (!mapa.svg || mapa.svg.getAttribute('data-topologia') !== 'geo') return null;
    return mapa.scale * pixelsPorUnidadeBase(mapa.svg);
}

// Medida para as marcas (X da manobra, molduras, halos):
//   áreas do GIS -> pixels de tela no zoom atual (as marcas são redesenhadas quando o zoom para,
//                   então ficam do mesmo tamanho na tela, como os ícones)
//   SVGs         -> pixels com o zoom em 1 (as marcas crescem junto com o desenho)
export function pixelsPorUnidadeMarcas(svg) {
    const k = pixelsPorUnidade(svg);
    return svg && svg.getAttribute('data-topologia') === 'geo' ? k * mapa.scale : k;
}

// Pixels de tela por unidade do desenho (com o zoom em 1)
export function pixelsPorUnidade(svg) {
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const larguraPx = svg.getBoundingClientRect().width / mapa.scale;
    return (vb && vb.width && larguraPx) ? larguraPx / vb.width : 1;
}

// =========================================================================
// MINIMAPA: miniatura do desenho com a janela da parte visível
// =========================================================================
let miniUrl = null;
let miniGeo = null; // posição da miniatura dentro da caixa

function prepararMinimapa(svgTexto) {
    if (miniUrl) URL.revokeObjectURL(miniUrl);
    miniUrl = URL.createObjectURL(new Blob([svgTexto], { type: 'image/svg+xml' }));
    miniImg.onload = () => atualizarMinimapa();
    miniImg.src = miniUrl;
}

function calcularGeoMini() {
    const w = svgWrapper.offsetWidth, h = svgWrapper.offsetHeight;
    const cw = minimapa.clientWidth, ch = minimapa.clientHeight;
    if (!w || !h || !cw || !ch) return null;
    const k = Math.min(cw / w, ch / h) * 0.94;
    const iw = w * k, ih = h * k;
    return { left: (cw - iw) / 2, top: (ch - ih) / 2, w: iw, h: ih };
}

export function atualizarMinimapa() {
    if (!mapa.svg || minimapa.classList.contains('oculto') || !minimapa.offsetParent) return;
    miniGeo = calcularGeoMini();
    if (!miniGeo) return;
    Object.assign(miniImg.style, { left: miniGeo.left + 'px', top: miniGeo.top + 'px', width: miniGeo.w + 'px', height: miniGeo.h + 'px' });
    const sr = svgWrapper.getBoundingClientRect();
    const vr = svgViewport.getBoundingClientRect();
    if (!sr.width || !sr.height) return;
    const fx0 = Math.max(0, (vr.left - sr.left) / sr.width), fx1 = Math.min(1, (vr.right - sr.left) / sr.width);
    const fy0 = Math.max(0, (vr.top - sr.top) / sr.height), fy1 = Math.min(1, (vr.bottom - sr.top) / sr.height);
    const inteiro = fx0 <= 0 && fy0 <= 0 && fx1 >= 1 && fy1 >= 1;
    miniJanela.style.display = (fx1 <= fx0 || fy1 <= fy0 || inteiro) ? 'none' : 'block';
    Object.assign(miniJanela.style, {
        left: miniGeo.left + fx0 * miniGeo.w + 'px', top: miniGeo.top + fy0 * miniGeo.h + 'px',
        width: (fx1 - fx0) * miniGeo.w + 'px', height: (fy1 - fy0) * miniGeo.h + 'px',
    });
}

function iniciarMinimapa() {
    let arrastando = false;
    const irPara = (e) => {
        if (!miniGeo) return;
        const r = minimapa.getBoundingClientRect();
        const fx = (e.clientX - r.left - miniGeo.left) / miniGeo.w;
        const fy = (e.clientY - r.top - miniGeo.top) / miniGeo.h;
        const sr = svgWrapper.getBoundingClientRect();
        const vr = svgViewport.getBoundingClientRect();
        mapa.tx += (vr.left + vr.width / 2) - (sr.left + Math.min(Math.max(fx, 0), 1) * sr.width);
        mapa.ty += (vr.top + vr.height / 2) - (sr.top + Math.min(Math.max(fy, 0), 1) * sr.height);
        updateTransform();
    };
    minimapa.addEventListener('pointerdown', (e) => { arrastando = true; minimapa.setPointerCapture(e.pointerId); irPara(e); e.stopPropagation(); });
    minimapa.addEventListener('pointermove', (e) => { if (arrastando) irPara(e); });
    minimapa.addEventListener('pointerup', () => { arrastando = false; });
    minimapa.addEventListener('wheel', (e) => { e.preventDefault(); zoomCentro(Math.exp(-e.deltaY * 0.001)); }, { passive: false });
}

export function alternarMinimapa(mostrar) {
    minimapa.classList.toggle('oculto', !mostrar);
    if (mostrar) atualizarMinimapa();
}
