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
import { MAPA_FUNDO } from './config.js';

const TOL_ENCAIXE_M = 0.5;       // ponta de trecho "quase" encostando em outro
const TOL_COMPONENTE_M = 10;     // distância máxima de um componente até a rede
const TOL_CONJUNTO_M = 8;        // trechos a até essa distância abastecem o conjunto
const BUSCA_CONJUNTO_M = 80;     // sem trecho perto: usa o mais próximo até essa distância
const MARGEM_M = 40;
const CELULA_M = 25;             // grade espacial para as buscas
const LARGURA_LEGENDA = 270, ALTURA_LEGENDA = 250;

// Nomes de campos aceitos (o primeiro que existir na feição é usado)
const CAMPOS_PADRAO = {
    diametro: ['diametro', 'diameter', 'DN', 'dn'],
    material: ['material'],
    sistema: ['tiposistema', 'sistema'],
    unidade: ['codunidade', 'unidade'],
    idTrecho: ['OBJECTID', 'objectid', 'id', 'fid'],
    conjunto: ['Conjunto', 'conjunto', 'nome', 'NOME'],
    imoveis: ['imoveis', 'COUNT_cod_cter_t'],
};

const att = v => escaparHtml(String(v ?? ''));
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
    const esq = MARGEM_M + LARGURA_LEGENDA * esc;   // faixa à esquerda para a legenda
    const P = ([lon, lat]) => [(lon - minLon) * kx + esq, (maxLat - lat) * ky + MARGEM_M];
    const largura = extW + esq + MARGEM_M, altura = Math.max(extH + 2 * MARGEM_M, ALTURA_LEGENDA * esc + 2 * MARGEM_M);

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
            cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, largura: x1 - x0,
        };
    });

    // Mapa de fundo: blocos Web Mercator posicionados pelas coordenadas dos cantos
    // (numa área do tamanho de uma cidade a diferença entre as projeções é desprezível)
    const fundo = blocosDoMapa(
        { lonO: minLon + (0 - esq) / kx, lonL: minLon + (largura - esq) / kx, latN: maxLat + MARGEM_M / ky, latS: maxLat - (altura - MARGEM_M) / ky },
        P);

    return montarSvg({ area, largura, altura, esc, trechos, conjs, comps, campos, fundo });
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
        imagens.forEach(img => {
            const [z, x, y] = img.dataset.bloco.split('/').map(Number);
            img.setAttribute('href', urlDoBloco(servidores[atual], z, x, y));
        });
        const a = svg.querySelector('#geo-atribuicao');
        if (a) a.textContent = servidores[atual].atribuicao || '';
    }, true);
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
const caminhoLinha = pts => 'M' + pts.map(([x, y]) => num(x) + ' ' + num(y)).join('L');
const caminhoAneis = an => an.map(a => 'M' + a.map(([x, y]) => num(x) + ' ' + num(y)).join('L') + 'Z').join('');

function tipoSimbolo(equip) {
    const e = equip.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (/reserv|entrada|captac|fonte/.test(e)) return 'reservatorio';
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

function legenda(x, y, esc) {
    const itens = [
        ['linha', CORES.adutora, 4.5, 'Adutora'],
        ['linha', CORES.distribuicao, 2.4, 'Rede de distribuição'],
        ['area', CORES.conjunto, 0, 'Conjunto / ocupação'],
        ['reservatorio', '', 0, 'Reservatório / fonte'],
        ['macro', '', 0, 'Macromedidor'],
        ['vrp', '', 0, 'VRP'],
        ['valvula', '', 0, 'Válvula de manobra'],
    ];
    const alt = 30 + itens.length * 30;
    let s = `<g id="geo-legenda" transform="translate(${num(x)} ${num(y)}) scale(${num(esc, 2)})" pointer-events="none" font-family="Inter, Arial, sans-serif">
<rect width="250" height="${alt}" rx="8" fill="#ffffff" fill-opacity="0.92" stroke="#c5ced8"/>
<text x="14" y="24" font-size="15" font-weight="700" fill="#1f2933">Legenda (GeoJSON)</text>`;
    itens.forEach(([tipo, cor, w, txt], i) => {
        const cy = 50 + i * 30;
        if (tipo === 'linha') s += `<line x1="16" y1="${cy}" x2="48" y2="${cy}" stroke="${cor}" stroke-width="${w}" stroke-linecap="round"/>`;
        else if (tipo === 'area') s += `<rect x="18" y="${cy - 9}" width="28" height="18" fill="${CORES.conjunto}" stroke="${CORES.conjuntoBorda}"/>`;
        else s += `<g transform="translate(32 ${cy}) scale(0.8)">${simbolo(tipo)}</g>`;
        s += `<text x="60" y="${cy + 5}" font-size="13" fill="#1f2933">${att(txt)}</text>`;
    });
    return s + '</g>';
}

// Propriedades do GIS viram data-* (minúsculas, sem acento, "_" vira "-":
// pressao_montante -> data-pressao-montante, lido no painel como pressaoMontante)
const RESERVADOS = new Set(['no', 'nos', 'trecho-ref', 'trechos', 'fonte', 'topologia']);
function atributosDados(props) {
    const usados = new Set();
    return Object.entries(props).filter(([, v]) => v !== null && v !== undefined && v !== '' && typeof v !== 'object').map(([k, v]) => {
        const nome = k.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
        if (!nome || RESERVADOS.has(nome) || usados.has(nome)) return '';
        usados.add(nome);
        return `data-${nome}="${att(v)}"`;
    }).filter(Boolean).join(' ');
}

function montarSvg({ area, largura, altura, esc, trechos, conjs, comps, campos, fundo }) {
    const W = num(largura, 0), H = num(altura, 0);
    const out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-topologia="geo" data-area="${att(area.id)}">`);
    out.push(`<rect id="geo-fundo" width="${W}" height="${H}" fill="#fbfcfd"/>`);
    if (fundo.length) {
        // +0,3 m em cada bloco para não aparecer fresta entre eles
        out.push(`<g id="geo-mapa-fundo" opacity="${MAPA_FUNDO.opacidade ?? 0.85}" pointer-events="none">`);
        fundo.forEach(b => out.push(`<image href="${att(b.url)}" data-bloco="${b.z}/${b.bx}/${b.by}" x="${num(b.x, 2)}" y="${num(b.y, 2)}" width="${num(b.w + 0.3, 2)}" height="${num(b.h + 0.3, 2)}" preserveAspectRatio="none"/>`));
        out.push('</g>');
    }

    // Conjuntos (caixas de área: data-id + data-localidade)
    out.push('<g id="geo-conjuntos">');
    conjs.forEach(c => {
        out.push(`<path class="geo-conjunto" d="${caminhoAneis(c.aneis)}" fill="${CORES.conjunto}" stroke="${CORES.conjuntoBorda}" stroke-width="0.8" fill-rule="evenodd" data-id="${att(c.id)}" data-localidade="${att(c.nome)}" data-trechos="${att(c.trechos.join(' '))}"${c.imoveis !== null ? ` data-imoveis="${att(c.imoveis)}"` : ''}><title>${att(c.nome)}${c.imoveis !== null ? ` · ${att(c.imoveis)} imóveis` : ''}</title></path>`);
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
        out.push(`<path class="geo-trecho ${adutora ? 'geo-adutora' : 'geo-distribuicao'}" d="${caminhoLinha(t.pts)}" stroke="${adutora ? CORES.adutora : CORES.distribuicao}" stroke-width="${larguraTraco(t.diametro) + (adutora ? 1 : 0)}" data-trecho="${att(t.id)}" data-nos="${t.nos.join(' ')}"${t.diametro ? ` data-diametro="${t.diametro} mm"` : ''}><title>${att(desc)}</title></path>`);
    });
    out.push('</g>');

    // Componentes (equipamentos interativos)
    out.push('<g id="geo-componentes" font-family="Inter, Arial, sans-serif">');
    comps.forEach(c => {
        const p = c.props;
        const equip = String(p.equipamento ?? p.Equipamento ?? '');
        const tipo = tipoSimbolo(equip);
        const fonte = /^(sim|s|true|1|yes)$/i.test(String(p.fonte ?? '')) || (tipo === 'reservatorio' && p.fonte === undefined);
        const rotulo = p.nomenclatura || p.nome || '';
        out.push(`<g class="interactive-element" transform="translate(${num(c.x)} ${num(c.y)}) scale(${num(esc, 2)})" ${atributosDados(p)}${c.no ? ` data-no="${c.no}"` : ''}${c.trecho ? ` data-trecho-ref="${att(c.trecho)}"` : ''}${fonte ? ' data-fonte="sim"' : ''}>`);
        out.push(`<circle r="20" fill="#ffffff" fill-opacity="0.01"/>${simbolo(tipo)}`);
        if (rotulo) out.push(`<text x="17" y="-12" font-size="13" font-weight="600" fill="#1f2933" stroke="#ffffff" stroke-width="3.5" paint-order="stroke" stroke-linejoin="round">${att(rotulo)}</text>`);
        out.push('</g>');
    });
    out.push('</g>');

    out.push(legenda(MARGEM_M / 2, MARGEM_M, esc));
    if (fundo.length && servidoresFundo()[0].atribuicao) {
        out.push(`<text id="geo-atribuicao" x="${num(largura - 10)}" y="${num(altura - 10)}" text-anchor="end" font-size="${num(10 * esc)}" font-family="Inter, Arial, sans-serif" fill="#3e4c59" stroke="#ffffff" stroke-width="${num(3 * esc)}" paint-order="stroke" pointer-events="none">${att(servidoresFundo()[0].atribuicao)}</text>`);
    }
    out.push('</svg>');
    return out.join('\n');
}
