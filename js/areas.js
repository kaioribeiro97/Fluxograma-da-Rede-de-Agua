// =========================================================================
// TODAS AS ÁREAS: lê os SVGs sem exibi-los, para análises e para a tela inicial
// =========================================================================
import { AREAS } from './config.js';
import { criarRede } from './rede.js';
import { buscarSvgTexto, mapa } from './mapa.js';

const redes = new Map(); // area.id -> Rede

export async function redeDaArea(area) {
    // A área aberta usa a rede do SVG exibido (com geometria real)
    if (mapa.area && mapa.area.id === area.id && mapa.rede) return mapa.rede;
    if (redes.has(area.id)) return redes.get(area.id);
    const texto = await buscarSvgTexto(area);
    if (!texto) return null;
    const doc = new DOMParser().parseFromString(texto, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return null;
    const rede = criarRede(doc.documentElement);
    redes.set(area.id, rede);
    return rede;
}

export async function todasAsRedes() {
    const lista = await Promise.all(AREAS.map(async a => ({ area: a, rede: await redeDaArea(a) })));
    return lista.filter(x => x.rede);
}

export const areaPorId = id => AREAS.find(a => a.id === id);
