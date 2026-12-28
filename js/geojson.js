// =========================================================================
// ÁREAS EM GEOJSON (exportadas direto do GIS)
// Converte as camadas (rede, conjuntos e componentes) num SVG com os mesmos
// atributos dos fluxogramas desenhados à mão. Assim o resto do site (painel,
// telemetria, análises, manobra, minimapa, impressão) funciona sem mudanças.
//
// A topologia vem da geometria: trechos que compartilham vértices (ou cuja
// ponta encosta em outro trecho, até TOL_ENCAIXE_M) estão ligados; cada
// componente é encaixado no trecho mais próximo (até TOL_COMPONENTE_M).
// O resultado vai para o SVG em data-nos / data-no / data-trechos, e a
// RedeGeo (rede.js) faz o rastreamento de isolamento a partir das fontes.
// =========================================================================
import { escaparHtml } from './util.js';
import { MAPA_FUNDO, COMPONENTES_GEO, ZOOM } from './config.js';

const TOL_ENCAIXE_M = 0.5;       // ponta de trecho "quase" encostando em outro
const TOL_COMPONENTE_M = 10;     // distância máxima de um componente até a rede
const TOL_CONJUNTO_M = 8;        // trechos a até essa distância abastecem o conjunto
const BUSCA_CONJUNTO_M = 80;     // sem trecho perto: usa o mais próximo até essa distância
const MARGEM_M = 40;
const CELULA_M = 25;             // grade espacial para as buscas

// Nomes de campos aceitos (o primeiro que existir na feição é usado)
const CAMPOS_PADRAO = {
    diametro: ['diametro', 'diameter', 'DN', 'dn'],
    material: ['material'],
    sistema: ['tiposistema', 'sistema'],
    unidade: ['codunidade', 'unidade'],
    idTrecho: ['OBJECTID', 'objectid', 'id', 'fid'],
    conjunto: ['Conjunto', 'conjunto', 'nome', 'NOME'],
    imoveis: ['imoveis', 'COUNT_cod_cter_t'],
    setor: ['Setorização', 'Setorizacao', 'setorizacao', 'setor', 'SETOR'],      // conjuntos
    conexoes: ['Conexões', 'Conexoes', 'conexoes', 'CONEXOES'],                   // componentes
    idComponente: ['OBJECTID', 'objectid', 'id', 'fid'],                          // componentes
};

const att = v => escaparHtml(String(v ?? ''));
const txt = v => String(v ?? '').trim();
const num = (v, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString();

function campo(props, nomes) {
    for (const n of nomes) if (props[n] !== undefined && props[n] !== null && props[n] !== '') return props[n];
    return null;
}

async function buscarJson(url) {
    const res = await fetch(encodeURI(url), { cache: 'no-cache' });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
}

// Polígono / multipolígono -> lista de anéis
const aneis = g => !g ? [] : g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : [];
// Linha / multilinha -> lista de linhas
const linhas = g => !g ? [] : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];

function distSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0;
    t = Math.max(0, Math.min(1, t));
    const x = ax + t * dx, y = ay + t * dy;
    return { d: Math.hypot(px - x, py - y), t, x, y };
}

function dentroDoAnel(x, y, anel) {
    let dentro = false;
    for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
        const [xi, yi] = anel[i], [xj, yj] = anel[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) dentro = !dentro;
    }
    return dentro;
}

// Grade espacial de segmentos
class Grade {
    constructor() { this.c = new Map(); }
    _k(i, j) { return i + ',' + j; }
    inserir(seg) {
        const i0 = Math.floor(Math.min(seg.ax, seg.bx) / CELULA_M), i1 = Math.floor(Math.max(seg.ax, seg.bx) / CELULA_M);
        const j0 = Math.floor(Math.min(seg.ay, seg.by) / CELULA_M), j1 = Math.floor(Math.max(seg.ay, seg.by) / CELULA_M);
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
            const k = this._k(i, j);
            if (!this.c.has(k)) this.c.set(k, []);
            this.c.get(k).push(seg);
        }
    }
    perto(x, y, raio) {
        const vistos = new Set(), r = [];
        const i0 = Math.floor((x - raio) / CELULA_M), i1 = Math.floor((x + raio) / CELULA_M);
        const j0 = Math.floor((y - raio) / CELULA_M), j1 = Math.floor((y + raio) / CELULA_M);
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
            for (const s of this.c.get(this._k(i, j)) || []) if (!vistos.has(s)) { vistos.add(s); r.push(s); }
        }
        return r;
    }
}

export async function geojsonParaSvg(area) {
    const cfg = area.geojson;
    const campos = { ...CAMPOS_PADRAO, ...(cfg.campos || {}) };
    for (const k in campos) if (!Array.isArray(campos[k])) campos[k] = [campos[k]];

    const [rede, conjuntos, componentes] = await Promise.all([
        buscarJson(cfg.rede),
        cfg.conjuntos ? buscarJson(cfg.conjuntos).catch(e => { console.warn(e); return null; }) : null,
        cfg.componentes ? buscarJson(cfg.componentes).catch(e => { console.warn(e); return null; }) : null,
    ]);
    const fRede = (rede.features || []).filter(f => linhas(f.geometry).length);
    const fConj = conjuntos ? (conjuntos.features || []).filter(f => aneis(f.geometry).length) : [];
    const fComp = componentes ? (componentes.features || []).filter(f => f.geometry && f.geometry.type === 'Point') : [];

    // --- Projeção: graus -> metros (equiretangular local, suficiente para uma cidade)
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    const expandir = ([lon, lat]) => {
        if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    };
    fRede.forEach(f => linhas(f.geometry).forEach(l => l.forEach(expandir)));
    fConj.forEach(f => aneis(f.geometry).forEach(a => a.forEach(expandir)));
    fComp.forEach(f => expandir(f.geometry.coordinates));
    if (!isFinite(minLon)) throw new Error('GeoJSON sem geometrias');
    const kx = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180) * 111320, ky = 110574;
    const extW = (maxLon - minLon) * kx, extH = (maxLat - minLat) * ky;
    // Símbolos e textos crescem com a área, para continuarem legíveis com o desenho inteiro na tela
    const esc = Math.min(Math.max(Math.max(extW, extH) / 1300, 1), 4);
    const esq = MARGEM_M;
    const P = ([lon, lat]) => [(lon - minLon) * kx + esq, (maxLat - lat) * ky + MARGEM_M];
    const largura = extW + esq + MARGEM_M, altura = extH + 2 * MARGEM_M;

    // --- Nós: vértices com a mesma coordenada (arredondada a ~10 cm) são o mesmo nó
    const nos = new Map(); // chave -> id
    let proxNo = 0;
    const noDe = ([lon, lat]) => {
        const k = lon.toFixed(6) + ',' + lat.toFixed(6);
        if (!nos.has(k)) nos.set(k, 'n' + (proxNo++));
        return nos.get(k);
    };
    const novoNo = () => 'n' + (proxNo++);

    // --- Trechos
    const grade = new Grade();
    const trechos = [];
    fRede.forEach((f, idx) => {
        const p = f.properties || {};
        const idBase = campo(p, campos.idTrecho);
        linhas(f.geometry).forEach((l, parte) => {
            const pts = [], ids = [];
            l.forEach(c => {
                const id = noDe(c);
                if (ids[ids.length - 1] === id) return;
                ids.push(id); pts.push(P(c));
            });
            if (pts.length < 2) return;
            const t = {
                id: 'T' + (idBase ?? idx) + (parte ? '-' + parte : ''), props: p, pts, ids,
                insercoes: [], // { i, t, id }: nós a inserir no segmento i
                diametro: Number(campo(p, campos.diametro)) || null,
                sistema: String(campo(p, campos.sistema) ?? '').toUpperCase(),
            };
            trechos.push(t);
            for (let i = 0; i < pts.length - 1; i++) {
                grade.inserir({ t, i, ax: pts[i][0], ay: pts[i][1], bx: pts[i + 1][0], by: pts[i + 1][1] });
            }
        });
    });

    // Ponta de trecho encostando no meio de outro (sem vértice em comum): liga os dois
    trechos.forEach(t => {
        [0, t.pts.length - 1].forEach(iv => {
            const [x, y] = t.pts[iv], idNo = t.ids[iv];
            grade.perto(x, y, TOL_ENCAIXE_M).forEach(s => {
                if (s.t === t || s.t.ids.includes(idNo)) return;
                const r = distSeg(x, y, s.ax, s.ay, s.bx, s.by);
                if (r.d <= TOL_ENCAIXE_M && !s.t.insercoes.some(ins => ins.id === idNo)) s.t.insercoes.push({ i: s.i, t: r.t, id: idNo });
            });
        });
    });

    // --- Componentes: encaixa no trecho mais próximo
    const comps = fComp.map(f => {
        const [x, y] = P(f.geometry.coordinates);
        let melhor = null;
        grade.perto(x, y, TOL_COMPONENTE_M).forEach(s => {
            const r = distSeg(x, y, s.ax, s.ay, s.bx, s.by);
            if (r.d <= TOL_COMPONENTE_M && (!melhor || r.d < melhor.r.d)) melhor = { s, r };
        });
        const c = { props: f.properties || {}, x, y, no: null, trecho: null };
        if (melhor) {
            const { s, r } = melhor;
            c.x = r.x; c.y = r.y; c.trecho = s.t.id;
            const dA = Math.hypot(r.x - s.ax, r.y - s.ay), dB = Math.hypot(r.x - s.bx, r.y - s.by);
            if (dA < 0.3) c.no = s.t.ids[s.i];
            else if (dB < 0.3) c.no = s.t.ids[s.i + 1];
            else { c.no = novoNo(); s.t.insercoes.push({ i: s.i, t: r.t, id: c.no }); }
        }
        return c;
    });

    // Aplica as inserções: cada trecho vira a sequência ordenada de nós
    trechos.forEach(t => {
        const seq = [];
        for (let i = 0; i < t.ids.length; i++) {
            seq.push(t.ids[i]);
            t.insercoes.filter(ins => ins.i === i).sort((a, b) => a.t - b.t).forEach(ins => { if (seq[seq.length - 1] !== ins.id) seq.push(ins.id); });
        }
        t.nos = seq;
    });

    // --- Conjuntos: trechos de distribuição que passam dentro ou junto deles
    const ehAdutora = t => t.sistema === 'P' || /ADUTORA/.test(t.sistema);
    const conjs = fConj.map((f, idx) => {
        const p = f.properties || {};
        const an = aneis(f.geometry).map(a => a.map(P));
        const perto = new Map(); // trecho -> distância mínima
        const registrar = (t, d) => { if (!ehAdutora(t) && (!perto.has(t) || d < perto.get(t))) perto.set(t, d); };
        an.forEach(a => a.forEach(([x, y]) => {
            grade.perto(x, y, BUSCA_CONJUNTO_M).forEach(s => registrar(s.t, distSeg(x, y, s.ax, s.ay, s.bx, s.by).d));
        }));
        // Trechos com vértice dentro do polígono
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        an.forEach(a => a.forEach(([x, y]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }));
        trechos.forEach(t => {
            if (ehAdutora(t)) return;
            if (t.pts.some(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && an.some(a => dentroDoAnel(x, y, a)))) registrar(t, 0);
        });
        let lista = [...perto].filter(([, d]) => d <= TOL_CONJUNTO_M).map(([t]) => t);
        if (!lista.length && perto.size) lista = [[...perto].sort((a, b) => a[1] - b[1])[0][0]];
        const nome = String(campo(p, campos.conjunto) ?? `Conjunto ${idx + 1}`);
        return {
            id: 'C' + (campo(p, campos.idTrecho) ?? idx), props: p, aneis: an, nome,
            imoveis: campo(p, campos.imoveis), trechos: lista.map(t => t.id),
            setor: campo(p, campos.setor),
            cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, largura: x1 - x0,
        };
    });

    // Mapa de fundo: blocos Web Mercator posicionados pelas coordenadas dos cantos
    // (numa área do tamanho de uma cidade a diferença entre as projeções é desprezível)
    const fundo = blocosDoMapa(
        { lonO: minLon + (0 - esq) / kx, lonL: minLon + (largura - esq) / kx, latN: maxLat + MARGEM_M / ky, latS: maxLat - (altura - MARGEM_M) / ky },
        P);

    comps.forEach(c => { c.tipo = resolverComponente(c.props); });
    const icones = await carregarIcones([...new Set(comps.flatMap(c => [c.tipo.iconeAtual, c.tipo.icone]).filter(Boolean))]);

    const geo = [minLon, maxLat, kx, ky, esq, MARGEM_M].map(v => +v.toFixed(9)).join(' ');
    return montarSvg({ area, largura, altura, esc, trechos, conjs, comps, campos, fundo, icones, geo });
}

const lonParaX = (lon, z) => (lon + 180) / 360 * 2 ** z;
const latParaY = (lat, z) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z; };
const xParaLon = (x, z) => x / 2 ** z * 360 - 180;
const yParaLat = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) * 180 / Math.PI;

const servidoresFundo = () => (MAPA_FUNDO && MAPA_FUNDO.servidores) || [];

function urlDoBloco(servidor, z, x, y) {
    const sub = servidor.subdominios || '';
    return servidor.url.replace('{s}', sub ? sub[(x + y) % sub.length] : '')
        .replace('{z}', z).replace('{x}', x).replace('{y}', y);
}

function blocosDoMapa(lim, P) {
    if (!servidoresFundo().length) return [];
    let z = MAPA_FUNDO.zoom || 17, x0, x1, y0, y1;
    for (;; z--) {
        x0 = Math.floor(lonParaX(lim.lonO, z)); x1 = Math.floor(lonParaX(lim.lonL, z));
        y0 = Math.floor(latParaY(lim.latN, z)); y1 = Math.floor(latParaY(lim.latS, z));
        if ((x1 - x0 + 1) * (y1 - y0 + 1) <= (MAPA_FUNDO.maxBlocos || 150) || z <= 10) break;
    }
    const blocos = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const [ax, ay] = P([xParaLon(x, z), yParaLat(y, z)]);
        const [bx, by] = P([xParaLon(x + 1, z), yParaLat(y + 1, z)]);
        blocos.push({ url: urlDoBloco(servidoresFundo()[0], z, x, y), z, bx: x, by: y, x: ax, y: ay, w: bx - ax, h: by - ay });
    }
    return blocos;
}

// Ao aproximar, carrega blocos de nível maior só na parte visível, para o
// mapa de fundo continuar nítido. Chamado quando o zoom/arraste para.
//   pxPorMetro -> pixels de tela por metro no zoom atual
//   visivel    -> retângulo visível em coordenadas do desenho {x0, y0, x1, y1}
export function detalharMapaFundo(svg, pxPorMetro, visivel) {
    const grupo = svg && svg.querySelector('#geo-mapa-detalhe');
    const base = svg && svg.querySelector('#geo-mapa-fundo image[data-bloco]');
    if (!grupo || !base || !pxPorMetro || !visivel) return;
    if (svg.querySelector('#geo-mapa-fundo').style.display === 'none') return;
    const [minLon, maxLat, kx, ky, esq, margem] = (svg.getAttribute('data-geo') || '').split(' ').map(Number);
    if (!kx) return;
    const zBase = +base.dataset.bloco.split('/')[0];
    const lat = maxLat - (visivel.y0 + visivel.y1) / 2 / ky;
    // nível em que 1 pixel do bloco ≈ 1 pixel da tela
    const metrosPorPxZ0 = 156543.034 * Math.cos(lat * Math.PI / 180);
    const zMax = Math.min(ZOOM.zoomMaxFundo || 19, 19);
    let z = Math.min(Math.round(Math.log2(metrosPorPxZ0 * pxPorMetro * (window.devicePixelRatio > 1 ? 1.5 : 1))), zMax);
    if (z <= zBase) { grupo.replaceChildren(); return; }
    const lon = x => minLon + (x - esq) / kx, latDe = y => maxLat - (y - margem) / ky;
    const P = ([lo, la]) => [(lo - minLon) * kx + esq, (maxLat - la) * ky + margem];
    let x0, x1, y0, y1;
    for (; z > zBase; z--) {
        x0 = Math.floor(lonParaX(lon(visivel.x0), z)); x1 = Math.floor(lonParaX(lon(visivel.x1), z));
        y0 = Math.floor(latParaY(latDe(visivel.y0), z)); y1 = Math.floor(latParaY(latDe(visivel.y1), z));
        if ((x1 - x0 + 1) * (y1 - y0 + 1) <= (ZOOM.maxBlocosDetalhe || 120)) break;
    }
    if (z <= zBase) { grupo.replaceChildren(); return; }
    const servidor = servidoresFundo()[+(svg.dataset.servidorFundo || 0)] || servidoresFundo()[0];
    const existentes = new Map([...grupo.children].map(img => [img.dataset.bloco, img]));
    const novos = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const chave = `${z}/${x}/${y}`;
        if (existentes.has(chave)) { novos.push(existentes.get(chave)); existentes.delete(chave); continue; }
        const [ax, ay] = P([xParaLon(x, z), yParaLat(y, z)]);
        const [bx, by] = P([xParaLon(x + 1, z), yParaLat(y + 1, z)]);
        const img = document.createElementNS('http://www.w3.org/2000/svg', 'image');
        img.dataset.bloco = chave;
        img.setAttribute('x', num(ax, 2)); img.setAttribute('y', num(ay, 2));
        img.setAttribute('width', num(bx - ax + 0.05, 2)); img.setAttribute('height', num(by - ay + 0.05, 2));
        img.setAttribute('preserveAspectRatio', 'none');
        // O bloco só aparece depois de carregado: enquanto isso, fica o mapa base por baixo
        img.style.opacity = '0';
        img.addEventListener('load', () => { img.style.opacity = '1'; }, { once: true });
        img.addEventListener('error', () => img.remove(), { once: true });
        img.setAttribute('href', urlDoBloco(servidor, z, x, y));
        novos.push(img);
    }
    // Os blocos antigos ficam por baixo até os novos carregarem, e então saem
    const antigos = [...existentes.values()];
    grupo.replaceChildren(...antigos, ...novos);
    if (antigos.length) setTimeout(() => antigos.forEach(a => a.remove()), 1500);
}

// Troca de servidor: chamado depois que o SVG entra na página.
// Se vários blocos falharem (servidor fora do ar, bloqueado pela rede da
// empresa ou pedindo chave), passa todos para o próximo servidor da lista.
export function vigiarMapaFundo(svg) {
    const grupo = svg && svg.querySelector('#geo-mapa-fundo');
    if (!grupo) return;
    const servidores = servidoresFundo();
    const imagens = [...grupo.querySelectorAll('image[data-bloco]')];
    const limite = Math.min(3, imagens.length);
    let atual = 0, falhas = 0;
    grupo.addEventListener('error', () => {
        if (++falhas < limite) return;
        falhas = 0;
        atual++;
        if (atual >= servidores.length) {
            console.warn('Mapa de fundo indisponível em todos os servidores.');
            grupo.style.display = 'none';
            const a = svg.querySelector('#geo-atribuicao');
            if (a) a.style.display = 'none';
            return;
        }
        console.warn('Mapa de fundo: trocando para', servidores[atual].url);
        svg.dataset.servidorFundo = atual;
        svg.querySelectorAll('#geo-mapa-detalhe image').forEach(i => i.remove());
        imagens.forEach(img => {
            const [z, x, y] = img.dataset.bloco.split('/').map(Number);
            img.setAttribute('href', urlDoBloco(servidores[atual], z, x, y));
        });
        const a = svg.querySelector('#geo-atribuicao');
        if (a) a.textContent = servidores[atual].atribuicao || '';
    }, true);
}

// =========================================================================
// COMPONENTES: tipo (pelo modelo do GIS) e ícones SVG da pasta de componentes
// =========================================================================
const semAcento = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function resolverComponente(props) {
    const cfg = COMPONENTES_GEO || {};
    const cc = cfg.campos || {};
    const lista = v => (Array.isArray(v) ? v : v ? [v] : []);
    const grupo = campo(props, lista(cc.grupo)), subtipo = campo(props, lista(cc.subtipo));
    const tipos = cfg.tipos || {};
    const base = (grupo !== null && (tipos[`${grupo}/${subtipo}`] || tipos[String(grupo)])) || {};
    const t = { emLinha: true, ...base };

    const equipCampo = campo(props, ['equipamento', 'Equipamento']);
    if (equipCampo) {
        t.equipamento = String(equipCampo);
        const r = (cfg.iconesPorEquipamento || []).find(([re]) => re.test(t.equipamento));
        if (r) t.icone = r[1];
        if (/v[aá]lvula|registro|vma/i.test(t.equipamento) && !/redutora|vrp/i.test(t.equipamento)) t.iconeFechado = t.iconeFechado || 'VMA_Fechada';
    }
    if (!t.equipamento) t.equipamento = grupo !== null ? `Componente ${grupo}${subtipo !== null ? '/' + subtipo : ''}` : 'Componente';

    // Estado (válvulas): aberto/fechado pelo campo do GIS
    const estado = campo(props, ['estado', ...lista(cc.estado)]);
    t.fechado = !!t.iconeFechado && estado !== null && (cfg.valoresFechado || ['0']).includes(semAcento(estado));
    if (t.iconeFechado && estado !== null) t.estado = t.fechado ? 'Fechada' : 'Aberta';
    // Nos outros componentes, um texto (OPERANDO, DESATIVADO, PARADO…) vira o selo de situação do painel
    else if (estado !== null && !/^\d+$/.test(String(estado).trim())) t.situacao = String(estado).trim();
    t.iconeAtual = t.fechado ? t.iconeFechado : t.icone;

    const fonteCampo = campo(props, ['fonte']);
    if (fonteCampo !== null) t.fonte = /^(sim|s|true|1|yes)$/i.test(String(fonteCampo));
    else if (t.fonte === undefined) t.fonte = /reserv|capta/.test(semAcento(t.equipamento));

    t.codigo = campo(props, lista(cc.codigo)) ?? campo(props, ['nomenclatura']);
    return t;
}

const cacheIcones = new Map(); // nome -> Promise<{ viewBox, conteudo } | null>
let contIcone = 0;

async function carregarIcones(nomes) {
    const pasta = (COMPONENTES_GEO && COMPONENTES_GEO.pastaIcones) || '';
    const r = new Map();
    await Promise.all(nomes.map(async nome => {
        if (!cacheIcones.has(nome)) cacheIcones.set(nome, buscarIcone(pasta + nome + '.svg'));
        const ic = await cacheIcones.get(nome);
        if (ic) r.set(nome, { ...ic, id: 'ic' + (contIcone++) });
    }));
    return r;
}

// Lê o SVG do ícone (Inkscape) e o limpa para virar um <symbol> dentro do desenho
async function buscarIcone(url) {
    try {
        const res = await fetch(encodeURI(url));
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const doc = new DOMParser().parseFromString(await res.text(), 'image/svg+xml');
        if (doc.querySelector('parsererror')) throw new Error('SVG inválido');
        const raiz = doc.documentElement;
        const viewBox = raiz.getAttribute('viewBox') || `0 0 ${parseFloat(raiz.getAttribute('width')) || 10} ${parseFloat(raiz.getAttribute('height')) || 10}`;
        raiz.querySelectorAll('metadata, title').forEach(e => e.remove());
        [...raiz.getElementsByTagName('*')].forEach(e => { if (e.prefix && e.prefix !== 'svg') e.remove(); }); // sodipodi:namedview etc.
        // IDs únicos por ícone (os arquivos do Inkscape repetem nomes de clipPath)
        const pref = 'i' + Math.random().toString(36).slice(2, 7) + '-';
        const ids = new Set([...raiz.querySelectorAll('[id]')].map(e => e.id));
        [...raiz.querySelectorAll('*')].forEach(e => {
            [...e.attributes].forEach(a => {
                if (a.prefix && a.prefix !== 'xlink') { e.removeAttributeNode(a); return; }
                let v = a.value;
                if (a.name === 'id') v = pref + v;
                else v = v.replace(/url\(#([^)]+)\)/g, (m, id) => ids.has(id) ? `url(#${pref}${id})` : m)
                          .replace(/^#(.+)$/, (m, id) => ids.has(id) ? '#' + pref + id : m);
                if (a.name === 'xlink:href') { e.removeAttributeNode(a); e.setAttribute('href', v); }
                else if (v !== a.value) e.setAttribute(a.name, v);
            });
        });
        const ser = new XMLSerializer();
        const conteudo = [...raiz.childNodes].filter(n => n.nodeType === 1).map(n => ser.serializeToString(n))
            .join('').replace(/ xmlns(:\w+)?="[^"]*"/g, '');
        return { viewBox, conteudo };
    } catch (e) {
        console.warn('Ícone não carregado:', url, e.message);
        return null;
    }
}

// Ícones com tamanho fixo na tela (em pixels), como num mapa do GIS: chamado a cada zoom.
//   escala        -> pixels de tela por unidade do desenho (o zoom atual)
//   escalaInicial -> a mesma medida com o desenho inteiro na tela
export function ajustarIcones(svg, escala, escalaInicial) {
    if (!svg || svg.getAttribute('data-topologia') !== 'geo' || !escala) return;
    const cfg = COMPONENTES_GEO || {};
    const tam = cfg.tamanho || 30;
    const aproximacao = escalaInicial ? escala / escalaInicial : 1;
    // Bem aproximado, cresce um pouco (no máximo +40%) para facilitar o toque
    const px = (cfg.tamanhoPx || 18) * Math.min(Math.max(Math.pow(aproximacao, 0.1), 1), 1.4);
    const s = num(px / tam / escala, 4);
    if (svg.dataset.escIcone === s) return;
    svg.dataset.escIcone = s;
    svg.querySelectorAll('.geo-icone').forEach(g => g.setAttribute('transform', `scale(${s})`));
    // Linhas da rede também com espessura em pixels (engrossam só um pouco ao aproximar)
    svg.style.setProperty('--u', num(Math.min(Math.max(Math.pow(aproximacao, 0.3), 1), 2.5) / escala, 5));
    // 1 pixel de tela em unidades do desenho (contornos das marcas de manobra, rota e alarme)
    svg.style.setProperty('--px', num(1 / escala, 5));
    // Nomes de válvulas, descargas etc. só aparecem bem aproximado
    svg.classList.toggle('geo-afastado', aproximacao < (cfg.zoomNomes || 4));
}

// =========================================================================
// DESENHO
// =========================================================================
const CORES = {
    adutora: '#0d3b8c', distribuicao: '#2f80ed', conjunto: '#e8edf3', conjuntoBorda: '#9aa7b6',
    rotulo: '#56606b', simbolo: '#ffffff', contorno: '#1f2933',
    equip: { reservatorio: '#1565c0', macro: '#00897b', vrp: '#6a1b9a', valvula: '#c62828', outro: '#455a64' },
};

const larguraTraco = d => !d ? 1.6 : d >= 250 ? 4.5 : d >= 150 ? 3.4 : d >= 100 ? 2.6 : 1.6;
// Espessura na tela, em pixels (usada no site; o atributo acima vale para minimapa e cópias)
const larguraTela = (d, adutora) => (adutora ? 3.2 : !d ? 1.2 : d >= 250 ? 2.8 : d >= 150 ? 2.2 : d >= 100 ? 1.7 : 1.2);
const caminhoLinha = pts => 'M' + pts.map(([x, y]) => num(x) + ' ' + num(y)).join('L');
const caminhoAneis = an => an.map(a => 'M' + a.map(([x, y]) => num(x) + ' ' + num(y)).join('L') + 'Z').join('');

function tipoSimbolo(equip) {
    const e = equip.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (/reserv|entrada|captac|fonte|elevat|booster|bomba/.test(e)) return 'reservatorio';
    if (/vrp/.test(e)) return 'vrp';
    if (/macro/.test(e)) return 'macro';
    if (/valv|regist|manobra/.test(e)) return 'valvula';
    return 'outro';
}

function simbolo(tipo) {
    const cor = CORES.equip[tipo];
    const borda = `stroke="${CORES.contorno}" stroke-width="1.6"`;
    switch (tipo) {
        case 'reservatorio':
            return `<rect x="-13" y="-13" width="26" height="26" rx="3" fill="${cor}" ${borda}/><path d="M-8 3 Q-4 -1 0 3 T8 3" fill="none" stroke="#fff" stroke-width="2"/>`;
        case 'macro':
            return `<circle r="11" fill="${cor}" ${borda}/><text y="4.5" text-anchor="middle" font-size="13" font-weight="700" fill="#fff" font-family="Inter, Arial, sans-serif">M</text>`;
        case 'vrp':
            return `<path d="M-13 -9 L0 0 L-13 9 Z M13 -9 L0 0 L13 9 Z" fill="${cor}" ${borda} stroke-linejoin="round"/><path d="M0 0 V-12 M-5 -12 H5" stroke="${CORES.contorno}" stroke-width="2"/>`;
        case 'valvula':
            return `<path d="M-10 -7 L0 0 L-10 7 Z M10 -7 L0 0 L10 7 Z" fill="${cor}" ${borda} stroke-linejoin="round"/>`;
        default:
            return `<circle r="9" fill="${cor}" ${borda}/>`;
    }
}

// Rótulo curto do conjunto: "… COND VALE DO AMANHECER CR 105" -> "CR 105"
function rotuloCurto(nome) {
    const m = nome.match(/\b(CR|QD|QUADRA|CONJ|CJ|CH|CHACARA|LOTE|LT)\s*[\w-]+$/i);
    if (m) return m[0];
    const partes = nome.split(/\s+/);
    return partes.slice(-2).join(' ');
}

function itensLegenda(comps, icones) {
    const itens = [
        ['linha', CORES.adutora, 4.5, 'Adutora'],
        ['linha', CORES.distribuicao, 2.4, 'Rede de distribuição'],
        ['area', CORES.conjunto, 0, 'Conjunto / ocupação'],
    ];
    const vistos = new Set();
    const add = (chave, item) => { if (!vistos.has(chave)) { vistos.add(chave); itens.push(item); } };
    comps.forEach(c => {
        const t = c.tipo;
        if (t.icone && icones.has(t.icone)) add('i:' + t.icone + t.equipamento, ['icone', t.icone, 0, t.equipamento + (t.iconeFechado ? ' (aberta)' : '')]);
        else add('s:' + t.equipamento, ['simbolo', tipoSimbolo(t.equipamento), 0, t.equipamento]);
        if (t.fechado && icones.has(t.iconeFechado)) add('f:' + t.iconeFechado, ['icone', t.iconeFechado, 0, t.equipamento + ' (fechada)']);
    });
    return itens;
}
// Legenda de cada área GeoJSON, mostrada no painel "Ver Legenda" da página
const legendas = new Map(); // area.id -> HTML
export const legendaDaArea = id => legendas.get(id) || '';

function legendaHtml(itens) {
    const pasta = (COMPONENTES_GEO && COMPONENTES_GEO.pastaIcones) || '';
    const amostra = ([tipo, cor, w]) => {
        if (tipo === 'linha') return `<svg viewBox="0 0 34 20" width="34" height="20"><line x1="2" y1="10" x2="32" y2="10" stroke="${cor}" stroke-width="${w}" stroke-linecap="round"/></svg>`;
        if (tipo === 'area') return `<svg viewBox="0 0 34 20" width="34" height="20"><rect x="3" y="2" width="28" height="16" fill="${CORES.conjunto}" stroke="${CORES.conjuntoBorda}"/></svg>`;
        if (tipo === 'icone') return `<img src="${att(encodeURI(pasta + cor + '.svg'))}" alt="" width="22" height="22">`;
        return `<svg viewBox="-16 -16 32 32" width="22" height="22">${simbolo(cor)}</svg>`;
    };
    return `<h3 class="legenda-geo-titulo">Legenda</h3><ul class="legenda-geo">${itens.map(it =>
        `<li><span class="amostra">${amostra(it)}</span><span>${att(it[3])}</span></li>`).join('')}</ul>`;
}

// Propriedades do GIS viram data-* (minúsculas, sem acento, "_" vira "-":
// pressao_montante -> data-pressao-montante, lido no painel como pressaoMontante)
const RESERVADOS = new Set(['no', 'nos', 'trecho-ref', 'trechos', 'fonte', 'topologia', 'conexoes', 'chave']);
function atributosDados(props) {
    const usados = new Set();
    return Object.entries(props).filter(([, v]) => v !== null && v !== undefined && v !== '' && typeof v !== 'object').map(([k, v]) => {
        const nome = k.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        if (!nome || RESERVADOS.has(nome) || usados.has(nome)) return '';
        usados.add(nome);
        return `data-${nome}="${att(v)}"`;
    }).filter(Boolean).join(' ');
}

function montarSvg({ area, largura, altura, esc, trechos, conjs, comps, campos, fundo, icones, geo }) {
    legendas.set(area.id, legendaHtml(itensLegenda(comps, icones)));
    const W = num(largura, 0), H = num(altura, 0);
    // Conexões pela geometria só quando a área pede (conexoes: 'geometria');
    // senão valem as conexões informadas no campo "conexoes" de cada componente
    const pelaGeometria = area.geojson.conexoes === 'geometria';
    const out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-topologia="geo"${pelaGeometria ? ' data-rede="geometria"' : ''} data-area="${att(area.id)}" data-esc="${num(esc, 3)}" data-geo="${geo}">`);
    if (icones.size) {
        out.push('<defs>');
        icones.forEach(ic => out.push(`<symbol id="${ic.id}" viewBox="${att(ic.viewBox)}">${ic.conteudo}</symbol>`));
        out.push('</defs>');
    }
    out.push(`<rect id="geo-fundo" width="${W}" height="${H}" fill="#fbfcfd"/>`);
    if (fundo.length) {
        // +0,3 m em cada bloco para não aparecer fresta entre eles
        out.push(`<g id="geo-mapa-fundo" opacity="${MAPA_FUNDO.opacidade ?? 0.85}" pointer-events="none">`);
        fundo.forEach(b => out.push(`<image href="${att(b.url)}" data-bloco="${b.z}/${b.bx}/${b.by}" x="${num(b.x, 2)}" y="${num(b.y, 2)}" width="${num(b.w + 0.3, 2)}" height="${num(b.h + 0.3, 2)}" preserveAspectRatio="none"/>`));
        out.push('</g>');
        // Blocos mais detalhados da parte visível, carregados ao aproximar (detalharMapaFundo)
        out.push(`<g id="geo-mapa-detalhe" opacity="${MAPA_FUNDO.opacidade ?? 0.85}" pointer-events="none"></g>`);
    }

    // Conjuntos (caixas de área: data-id + data-localidade)
    out.push('<g id="geo-conjuntos">');
    conjs.forEach(c => {
        out.push(`<path class="geo-conjunto" d="${caminhoAneis(c.aneis)}" fill="${CORES.conjunto}" stroke="${CORES.conjuntoBorda}" stroke-width="0.8" fill-rule="evenodd" data-id="${att(c.id)}" data-localidade="${att(c.nome)}" data-trechos="${att(c.trechos.join(' '))}"${txt(c.setor) ? ` data-chave="setor-${att(txt(c.setor))}" data-setorizacao="${att(txt(c.setor))}"` : ''}${c.imoveis !== null ? ` data-imoveis="${att(c.imoveis)}"` : ''}><title>${att(c.nome)}${c.imoveis !== null ? ` · ${att(c.imoveis)} imóveis` : ''}</title></path>`);
    });
    out.push('</g>');
    out.push(`<g id="geo-rotulos" pointer-events="none" font-family="Inter, Arial, sans-serif" fill="${CORES.rotulo}" text-anchor="middle">`);
    conjs.forEach(c => {
        if (c.largura < 18) return;
        out.push(`<text x="${num(c.cx)}" y="${num(c.cy + 3)}" font-size="${c.largura > 120 ? 11 : 8}">${att(rotuloCurto(c.nome))}</text>`);
    });
    out.push('</g>');

    // Rede: distribuição embaixo, adutora por cima
    out.push('<g id="geo-rede" fill="none" stroke-linecap="round" stroke-linejoin="round">');
    const ordenados = [...trechos].sort((a, b) => (a.sistema === 'P') - (b.sistema === 'P') || (a.diametro || 0) - (b.diametro || 0));
    ordenados.forEach(t => {
        const adutora = t.sistema === 'P' || /ADUTORA/.test(t.sistema);
        const p = t.props;
        const desc = [`Trecho ${t.id.slice(1)}`, t.diametro ? `DN ${t.diametro}` : '', campo(p, campos.material) || '',
            adutora ? `Adutora${campo(p, campos.unidade) ? ' ' + campo(p, campos.unidade) : ''}` : 'Distribuição'].filter(Boolean).join(' · ');
        out.push(`<path class="geo-trecho ${adutora ? 'geo-adutora' : 'geo-distribuicao'}" d="${caminhoLinha(t.pts)}" stroke="${adutora ? CORES.adutora : CORES.distribuicao}" stroke-width="${larguraTraco(t.diametro) + (adutora ? 1 : 0)}" style="--l:${larguraTela(t.diametro, adutora)}" data-trecho="${att(t.id)}" data-nos="${t.nos.join(' ')}"${t.diametro ? ` data-diametro="${t.diametro} mm"` : ''}><title>${att(desc)}</title></path>`);
    });
    out.push('</g>');

    // Componentes (equipamentos interativos)
    // Ligações informadas no GIS (campo "Conexões" dos componentes). Cada item pode ser:
    //   o código de um componente (VMA-1396977), a Setorização dos conjuntos (1)
    //   ou o OBJECTID de um componente (94). Nessa ordem de prioridade.
    const codigos = new Set(comps.map(c => txt(c.tipo.codigo)).filter(Boolean));
    const setores = new Set(conjs.map(c => txt(c.setor)).filter(Boolean));
    const objIds = new Set(comps.map(c => txt(campo(c.props, campos.idComponente))).filter(Boolean));
    const resolverConexao = tk => {
        const t = txt(tk);
        if (!t) return null;
        if (codigos.has(t)) return t;
        // Prefixos opcionais para tirar a dúvida quando o número existe nos dois: "S1" / "ID94"
        const comSetor = t.match(/^(?:setor(?:iza[cç][aã]o)?|s)\s*[:\-]?\s*(\S+)$/i);
        if (comSetor && setores.has(comSetor[1])) return 'setor-' + comSetor[1];
        const comId = t.match(/^(?:id|obj(?:ectid)?)\s*[:\-]?\s*(\S+)$/i);
        if (comId && objIds.has(comId[1])) return 'obj-' + comId[1];
        if (setores.has(t)) return 'setor-' + t;
        if (objIds.has(t)) return 'obj-' + t;
        return t;
    };

    out.push('<g id="geo-componentes" font-family="Inter, Arial, sans-serif">');
    const tam = (COMPONENTES_GEO && COMPONENTES_GEO.tamanho) || 30;
    // Os mais importantes por cima (válvulas e descargas embaixo)
    const ordem = c => (c.tipo.secundario ? 0 : 1);
    [...comps].sort((a, b) => ordem(a) - ordem(b)).forEach(c => {
        const t = c.tipo;
        const dados = { ...c.props, equipamento: t.equipamento };
        if (t.codigo) { dados.nomenclatura = t.codigo; dados.nome = `${t.equipamento} ${t.codigo}`; }
        else if (!dados.nome) dados.nome = t.equipamento;
        if (t.estado) dados.estado = t.estado;
        if (t.situacao && !dados.status) dados.status = t.situacao;
        // Nomes do Utility Network que o painel mostra com outro nome
        if (dados.diametro === undefined && Number(c.props.diameter) > 0) dados.diametro = `${c.props.diameter} mm`;
        if (dados.observacao === undefined && c.props.notes) dados.observacao = c.props.notes;
        const conexoesGis = campo(c.props, campos.conexoes);
        (campos.conexoes || []).forEach(k => delete dados[k]);
        const ligacoes = conexoesGis === null ? [] : String(conexoesGis).split(/[,;]/).map(resolverConexao).filter(Boolean);
        const objId = txt(campo(c.props, campos.idComponente));
        const extras = [objId ? ` data-chave="obj-${att(objId)}"` : '', ligacoes.length ? ` data-conexoes="${att(ligacoes.join(', '))}"` : '',c.no ? ` data-no="${c.no}"` : '', c.trecho ? ` data-trecho-ref="${att(c.trecho)}"` : '',
            t.fonte ? ' data-fonte="sim"' : '', t.emLinha ? '' : ' data-em-linha="nao"', t.fechado ? ' data-fechado-normal="sim"' : ''].join('');
        out.push(`<g class="interactive-element" transform="translate(${num(c.x)} ${num(c.y)})" ${atributosDados(dados)}${extras}>`);
        out.push(`<g class="geo-icone" transform="scale(${num(esc, 3)})">`);
        const ic = t.iconeAtual && icones.get(t.iconeAtual);
        out.push(`<circle class="geo-caixa" r="${tam / 2 + 2}" fill="#ffffff" fill-opacity="0.01"/>`);
        out.push(ic ? `<use href="#${ic.id}" x="${-tam / 2}" y="${-tam / 2}" width="${tam}" height="${tam}"/>` : simbolo(tipoSimbolo(t.equipamento)));
        if (t.codigo) out.push(`<text class="geo-rotulo-comp${t.secundario ? ' secundario' : ''}" x="${tam / 2 + 3}" y="${-tam / 2 + 2}" font-size="17" font-weight="600" fill="#1f2933" stroke="#ffffff" stroke-width="5" paint-order="stroke" stroke-linejoin="round">${att(t.codigo)}</text>`);
        out.push('</g></g>');
    });
    out.push('</g>');

    if (fundo.length && servidoresFundo()[0].atribuicao) {
        out.push(`<text id="geo-atribuicao" x="${num(largura - 10)}" y="${num(altura - 10)}" text-anchor="end" font-size="${num(10 * esc)}" font-family="Inter, Arial, sans-serif" fill="#3e4c59" stroke="#ffffff" stroke-width="${num(3 * esc)}" paint-order="stroke" pointer-events="none">${att(servidoresFundo()[0].atribuicao)}</text>`);
    }
    out.push('</svg>');
    return out.join('\n');
}
